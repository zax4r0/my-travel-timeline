import { planSmartLegCamera, sampleMidpointRail, type SmartLegPlan } from './cameraZoomPlanner'
import { isValidLatLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple } from './types'

export const TILE_SIZE = 256
const MAX_LAT = 82
export const MIN_ZOOM = 1.8
export const MAX_ZOOM = 17.2

export function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return v === Infinity ? max : min
  return v < min ? min : v > max ? max : v
}
export function clampLat(lat: number): number {
  return clamp(lat, -MAX_LAT, MAX_LAT)
}
export function latToWorldY(lat: number, scale: number): number {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale
}
export function lngToWorldX(lng: number, scale: number): number {
  return ((lng + 180) / 360) * scale
}
function latToNormY(lat: number): number {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180)
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)
}
function normYToLat(ny: number): number {
  const n = Math.PI - 2 * Math.PI * clamp(ny, 0.005, 0.995)
  return clampLat((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))))
}
function lngToNormX(lng: number): number {
  return (lng + 180) / 360
}
function normXToLng(nx: number): number {
  return (((nx % 1) + 1) % 1) * 360 - 180
}
function wrapLng180(lng: number): number {
  if (!Number.isFinite(lng)) return 0
  return ((((lng + 180) % 360) + 360) % 360) - 180
}
function wrapLngNear(lng: number, ref: number): number {
  if (!Number.isFinite(lng) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((lng - ref + 180) % 360) + 360) % 360) - 180)
}
function wrapNormXNear(x: number, ref: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((x - ref + 0.5) % 1) + 1) % 1) - 0.5)
}

/**
 * Exact analytical Critically-Damped Spring Damper (preserves C1 velocity, zero overshoot).
 */
function smoothDamp(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  maxSpeed: number,
  dt: number,
): [number, number] {
  const st = Math.max(0.08, smoothTime)
  const omega = 2 / st
  const x = omega * dt
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const maxChange = maxSpeed * st
  const change = clamp(current - target, -maxChange, maxChange)
  const temp = (velocity + omega * change) * dt
  let nextVel = (velocity - omega * temp) * exp
  let nextVal = current - change + (change + temp) * exp
  if (target - current > 0 === nextVal > target) {
    nextVal = target
    nextVel = 0
  }
  return [nextVal, nextVel]
}

/** Compute zero-NaN camera fit for a bounding box inside a padded reel viewport. */
export function fitBBoxTarget(
  bbox: [number, number, number, number],
  viewportW: number,
  viewportH: number,
  maxZoom: number,
): CameraTarget {
  const [minLat, minLng, maxLat, maxLng] = bbox
  if (
    !isValidLatLng(minLat, wrapLng180(minLng)) ||
    !isValidLatLng(maxLat, wrapLng180(maxLng)) ||
    !Number.isFinite(minLng) ||
    !Number.isFinite(maxLng) ||
    Math.abs(maxLng - minLng) > 360
  ) {
    return { centerLat: 24, centerLon: 20, zoom: 2.5 }
  }

  let rawSpan = Math.abs(maxLng - minLng)
  let midLng = (minLng + maxLng) * 0.5
  if (rawSpan > 180 && minLng >= -180 && maxLng <= 180) {
    const low = Math.min(minLng, maxLng)
    const high = Math.max(minLng, maxLng)
    const wrappedSpan = 360 - (high - low)
    if (wrappedSpan < rawSpan) {
      rawSpan = wrappedSpan
      midLng = high + wrappedSpan * 0.5
    }
  }

  const lngSpan = Math.max(0.06, rawSpan)
  const centerLat = clampLat((minLat + maxLat) * 0.5)
  const centerLon = wrapLng180(midLng)

  const aspect = viewportW / Math.max(1, viewportH)
  const availW = Math.max(120, viewportW * (aspect < 0.72 ? 0.8 : aspect > 1.15 ? 0.78 : 0.76))
  const availH = Math.max(140, viewportH * (aspect < 0.72 ? 0.61 : aspect > 1.15 ? 0.65 : 0.6))
  const zLng = Math.log2((availW * 360) / (TILE_SIZE * lngSpan))
  const y1 = latToWorldY(maxLat, 1)
  const y2 = latToWorldY(minLat, 1)
  const zLat = Math.log2(availH / (TILE_SIZE * Math.max(1e-5, Math.abs(y2 - y1))))
  const zoom = clamp(Math.min(zLng, zLat), MIN_ZOOM + 0.1, maxZoom)

  return { centerLat, centerLon, zoom }
}

function isBoxComfortablyVisible(
  bbox: [number, number, number, number],
  lat: number,
  lng: number,
  zoom: number,
  viewportW: number,
  viewportH: number,
): boolean {
  const scale = TILE_SIZE * Math.pow(2, zoom)
  const cx = viewportW * 0.5
  const cy = viewportH * 0.5
  const cwx = lngToWorldX(lng, scale)
  const cwy = latToWorldY(lat, scale)

  const rawSpan = bbox[3] - bbox[1]
  const loLng = wrapLngNear(bbox[1], lng)
  const hiLng =
    Math.abs(rawSpan) > 180 && bbox[1] >= -180 && bbox[3] <= 180
      ? wrapLngNear(bbox[3], loLng)
      : loLng + rawSpan
  const x1 = cx + (lngToWorldX(loLng, scale) - cwx)
  const x2 = cx + (lngToWorldX(hiLng, scale) - cwx)
  const y1 = cy + (latToWorldY(bbox[2], scale) - cwy)
  const y2 = cy + (latToWorldY(bbox[0], scale) - cwy)

  const padX = Math.max(20, viewportW * 0.07)
  const padTop = Math.max(96, viewportH * 0.16)
  const padBot = Math.max(52, viewportH * 0.09)
  return (
    Math.min(x1, x2) >= padX &&
    Math.max(x1, x2) <= viewportW - padX &&
    Math.min(y1, y2) >= padTop &&
    Math.max(y1, y2) <= viewportH - padBot
  )
}

/**
 * Cinema-grade Critically-Damped Spring Camera Controller in Normalized Web Mercator Space.
 *
 * Eliminates abrupt camera jumps:
 *  - Continuous C1 velocity across leg transitions (smooth drone-gimbal acceleration & deceleration)
 *  - Interpolates in scale-invariant Mercator `(nx, ny)` so panning + zooming never whips
 *  - Generous steady-camera deadzone keeps framing calm across nearby legs
 *  - Subtle live-tip tracking gently breathes with long journeys
 */
export class NativeCameraController {
  public lat: number
  public lng: number
  public zoom: number

  private nx: number
  private ny: number
  private velX = 0
  private velY = 0
  private velZ = 0

  private targetNX: number
  private targetNY: number
  private targetZoom: number
  private baseTargetNX: number
  private baseTargetNY: number
  private baseTargetZoom: number
  private activePlan: SmartLegPlan | null = null

  private smoothTimePos = 0.42
  private smoothTimeZoom = 0.72
  private maxPosSpeed = 1.25
  private maxZoomSpeed = 2.2
  private autoMoving = false

  constructor(initialLat = 24, initialLng = 20, initialZoom = 2.5) {
    this.lat = initialLat
    this.lng = initialLng
    this.zoom = this.targetZoom = this.baseTargetZoom = initialZoom
    this.nx = this.targetNX = this.baseTargetNX = lngToNormX(initialLng)
    this.ny = this.targetNY = this.baseTargetNY = latToNormY(initialLat)
  }

  public isAnimating(): boolean {
    return this.autoMoving
  }
  public isFastZooming(): boolean {
    return (
      this.autoMoving && Math.abs(this.velZ) > 1.45 && Math.abs(this.targetZoom - this.zoom) > 0.6
    )
  }
  public snapTo(target: CameraTarget): void {
    this.lat = clampLat(target.centerLat)
    this.lng = wrapLng180(target.centerLon)
    this.zoom = this.targetZoom = this.baseTargetZoom = clamp(target.zoom, MIN_ZOOM, MAX_ZOOM)
    this.nx = this.targetNX = this.baseTargetNX = lngToNormX(this.lng)
    this.ny = this.targetNY = this.baseTargetNY = latToNormY(this.lat)
    this.velX = this.velY = this.velZ = 0
    this.autoMoving = false
  }

  private setSmoothTarget(
    target: CameraTarget,
    smoothTimePos: number,
    smoothTimeZoom: number,
    maxZoomSpeed: number,
    maxPosSpeed = 1.35,
  ): void {
    const tx = wrapNormXNear(lngToNormX(target.centerLon), this.nx)

    this.targetNX = this.baseTargetNX = tx
    this.targetNY = this.baseTargetNY = latToNormY(target.centerLat)
    this.targetZoom = this.baseTargetZoom = clamp(target.zoom, MIN_ZOOM, MAX_ZOOM)
    this.smoothTimePos = smoothTimePos
    this.smoothTimeZoom = smoothTimeZoom
    this.maxPosSpeed = maxPosSpeed
    this.maxZoomSpeed = maxZoomSpeed
    this.autoMoving = true
  }

  public choreographLeg(
    legs: CompiledLeg[],
    legIdx: number,
    viewportW: number,
    viewportH: number,
    speed: number,
    forceSnap = false,
  ): CameraTarget | null {
    const leg = legs[legIdx]
    if (!leg) return null

    const plan = planSmartLegCamera(legs, legIdx, viewportW, viewportH)
    this.activePlan = plan

    if (forceSnap) {
      this.snapTo(plan.initialTarget)
      return plan.initialTarget
    }

    const spd = Math.max(0.5, speed)
    // Stay steady only if already nicely framed at a close-enough zoom; otherwise swoop in cinematically
    if (
      !plan.isLongTrack &&
      isBoxComfortablyVisible(leg.bbox, this.lat, this.lng, this.zoom, viewportW, viewportH) &&
      Math.abs(plan.cruiseZoom - this.zoom) < (plan.clusterCount >= 3 ? 0.95 : 0.75)
    ) {
      this.baseTargetNX = lngToNormX(plan.anchorLng)
      this.baseTargetNY = latToNormY(plan.anchorLat)
      this.baseTargetZoom = plan.cruiseZoom
      return null
    }

    const isFlight = leg.mode === 'FLYING'
    const target = plan.initialTarget
    // Pre-calculate exact transition speed from the zoom & world delta so zoom finishes
    // crisply before the moving tracer can ever approach a viewport edge.
    const zoomDelta = Math.abs(target.zoom - this.zoom)
    const zoomTime = clamp((zoomDelta > 2.2 ? 0.28 : isFlight ? 0.45 : 0.65) / spd, 0.16, 1.1)
    const posTime = clamp((zoomDelta > 2.2 ? 0.34 : isFlight ? 0.56 : 0.64) / spd, 0.18, 1.25)
    const maxZSpd = clamp((zoomDelta > 2.2 ? 16.0 : isFlight ? 7.5 : 3.0) * spd, 1.5, 22.0)
    const maxPSpd = clamp((zoomDelta > 2.2 ? 6.0 : isFlight ? 2.6 : 1.5) * spd, 0.8, 8.0)

    this.setSmoothTarget(target, posTime, zoomTime, maxZSpd, maxPSpd)
    this.baseTargetNX = lngToNormX(plan.anchorLng)
    this.baseTargetNY = latToNormY(plan.anchorLat)
    this.baseTargetZoom = plan.cruiseZoom
    return target
  }

  /**
   * Continuously track the moving vehicle/plane along its ~40–60 km stepping-stone
   * Catmull-Rom midpoint rail, with pan & zoom response dynamically coupled to `speed`
   * so 0.5x, 1x, 2x, and 4x all feel locked hand-in-hand.
   */
  public trackLiveTip(tip: LatLngTuple, leg: CompiledLeg, easedProgress: number, speed = 1): void {
    const spd = clamp(speed, 0.4, 4.5)
    const tipX = wrapNormXNear(lngToNormX(tip[1]), this.nx)
    const tipY = latToNormY(tip[0])

    const plan = this.activePlan
    const isLong = plan ? plan.isLongTrack : leg.mode === 'FLYING' || leg.km > 160

    // Sample the ~40–60 km Catmull-Rom stepping-stone camera rail slightly ahead of the tip
    const leadT = clamp(easedProgress + Math.sin(Math.PI * easedProgress) * 0.08, 0, 1)
    const railPt =
      plan && plan.midpointRail.length >= 2 ? sampleMidpointRail(plan.midpointRail, leadT) : tip
    const railX = wrapNormXNear(lngToNormX(railPt[1]), this.nx)
    const railY = latToNormY(railPt[0])

    if (isLong) {
      // Keep zoom locked strictly to the exact node-to-node bbox fit — zero zoom-out/zoom-in whips
      const anchorX = wrapNormXNear(this.baseTargetNX, this.nx)
      const tipShare = leg.mode === 'FLYING' ? 0.12 : 0.22
      const railShare = leg.mode === 'FLYING' ? 0.08 : 0.16
      const aShare = 1 - tipShare - railShare
      // Ramp drift gently from 0 once the line begins moving so zero step-jump happens on frame 1
      const driftScale = easedProgress > 0 ? Math.min(1, easedProgress * 4) : 0
      this.targetNX =
        anchorX * (1 - driftScale * (1 - aShare)) +
        (railX * railShare + tipX * tipShare) * driftScale
      this.targetNY =
        this.baseTargetNY * (1 - driftScale * (1 - aShare)) +
        (railY * railShare + tipY * tipShare) * driftScale
      this.targetZoom = this.baseTargetZoom
      this.autoMoving = true
      return
    }

    // Short/medium ground legs: steady constant zoom (zero in/out breathing wobble while moving)
    const baseX = wrapNormXNear(this.baseTargetNX, tipX)
    const tipWeight = plan && plan.clusterCount >= 3 ? 0.42 : 0.55
    const followX = railX * 0.45 + tipX * 0.55
    const followY = railY * 0.45 + tipY * 0.55
    const desiredX = baseX * (1 - tipWeight) + followX * tipWeight
    const desiredY = this.baseTargetNY * (1 - tipWeight) + followY * tipWeight
    this.targetZoom = clamp(plan ? plan.cruiseZoom : this.baseTargetZoom, MIN_ZOOM, MAX_ZOOM)
    this.smoothTimePos = clamp(0.52 / spd, 0.18, 0.95)
    this.smoothTimeZoom = clamp(1.18 / spd, 0.42, 2.0)
    this.maxPosSpeed = clamp(1.15 * spd, 0.48, 3.2)
    this.maxZoomSpeed = clamp(1.05 * spd, 0.45, 1.8)
    if (Math.hypot(desiredX - this.targetNX, desiredY - this.targetNY) > 1e-5) {
      this.targetNX = desiredX
      this.targetNY = desiredY
      this.autoMoving = true
    }
  }

  public choreographFinale(
    bbox: [number, number, number, number],
    viewportW: number,
    viewportH: number,
  ): CameraTarget {
    const fit = fitBBoxTarget(bbox, viewportW, viewportH, 10.2)
    this.setSmoothTarget(fit, 0.52, 0.6, 2.8, 1.8)
    return fit
  }

  /**
   * Pure deterministic critically-damped spring step.
   * Zero reactive per-frame bounds nudging or zoom pumping — all safe framing is
   * pre-calculated once per leg inside `planSmartLegCamera()`.
   */
  public step(
    dt: number,
    allowStep: boolean,
    _activeTip?: LatLngTuple | null,
    _viewportW = 0,
    _viewportH = 0,
  ): boolean {
    if (!allowStep || !this.autoMoving || !(dt > 0) || !Number.isFinite(dt)) return false
    // Pure analytical critically-damped spring: zoom leads naturally on large zoom-outs
    // without reactive per-frame bounds nudging or artificial pan stalls.
    const [nextNX, nextVX] = smoothDamp(
      this.nx,
      this.targetNX,
      this.velX,
      this.smoothTimePos,
      this.maxPosSpeed,
      dt,
    )
    const [nextNY, nextVY] = smoothDamp(
      this.ny,
      this.targetNY,
      this.velY,
      this.smoothTimePos,
      this.maxPosSpeed,
      dt,
    )
    const [nextZ, nextVZ] = smoothDamp(
      this.zoom,
      this.targetZoom,
      this.velZ,
      this.smoothTimeZoom,
      this.maxZoomSpeed,
      dt,
    )
    this.nx = nextNX
    this.ny = nextNY
    this.zoom = clamp(nextZ, MIN_ZOOM, MAX_ZOOM)
    this.velX = nextVX
    this.velY = nextVY
    this.velZ = nextVZ
    this.lat = normYToLat(this.ny)
    this.lng = normXToLng(this.nx)

    const settled =
      Math.hypot(this.targetNX - this.nx, this.targetNY - this.ny) < 1e-5 &&
      Math.abs(this.targetZoom - this.zoom) < 0.002 &&
      Math.hypot(this.velX, this.velY) < 1e-4 &&
      Math.abs(this.velZ) < 0.01
    if (settled) {
      this.nx = ((this.targetNX % 1) + 1) % 1
      this.ny = this.targetNY
      this.zoom = this.targetZoom
      this.velX = this.velY = this.velZ = 0
      this.lat = normYToLat(this.ny)
      this.lng = normXToLng(this.nx)
      this.autoMoving = false
    }
    return true
  }
}
