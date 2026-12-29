import { planSmartLegCamera, sampleMidpointRail, type SmartLegPlan } from './cameraZoomPlanner'
import { isValidLatLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple } from './types'

export const TILE_SIZE = 256
const MAX_LAT = 82
export const MIN_ZOOM = 1.8
export const MAX_ZOOM = 17.2

export function clamp(v: number, min: number, max: number): number { return v < min ? min : v > max ? max : v }
export function clampLat(lat: number): number { return clamp(lat, -MAX_LAT, MAX_LAT) }
export function latToWorldY(lat: number, scale: number): number {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale
}
export function lngToWorldX(lng: number, scale: number): number { return ((lng + 180) / 360) * scale }
function latToNormY(lat: number): number {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180)
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)
}
function normYToLat(ny: number): number {
  const n = Math.PI - 2 * Math.PI * clamp(ny, 0.005, 0.995)
  return clampLat((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))))
}
function lngToNormX(lng: number): number { return (lng + 180) / 360 }
function normXToLng(nx: number): number { return (((nx % 1) + 1) % 1) * 360 - 180 }

/**
 * Exact analytical Critically-Damped Spring Damper (preserves C1 velocity, zero overshoot).
 */
function smoothDamp(
  current: number, target: number, velocity: number, smoothTime: number, maxSpeed: number, dt: number,
): [number, number] {
  const st = Math.max(0.08, smoothTime)
  const omega = 2 / st
  const x = omega * dt
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const maxChange = maxSpeed * st
  const change = clamp(current - target, -maxChange, maxChange)
  const temp = (velocity + omega * change) * dt
  let nextVel = (velocity - omega * temp) * exp
  let nextVal = (current - change) + (change + temp) * exp
  if ((target - current > 0) === (nextVal > target)) { nextVal = target; nextVel = 0 }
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
  if (!isValidLatLng(minLat, minLng) || !isValidLatLng(maxLat, maxLng)) {
    return { centerLat: 24, centerLon: 20, zoom: 2.5 }
  }

  const lngSpan = Math.max(0.06, Math.abs(maxLng - minLng))
  const centerLat = clampLat((minLat + maxLat) * 0.5)
  const centerLon = clamp((minLng + maxLng) * 0.5, -180, 180)

  const aspect = viewportW / Math.max(1, viewportH)
  const availW = Math.max(120, viewportW * (aspect < 0.72 ? 0.80 : aspect > 1.15 ? 0.78 : 0.76))
  const availH = Math.max(140, viewportH * (aspect < 0.72 ? 0.61 : aspect > 1.15 ? 0.65 : 0.60))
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

  const x1 = cx + (lngToWorldX(bbox[1], scale) - cwx)
  const x2 = cx + (lngToWorldX(bbox[3], scale) - cwx)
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

  public isAnimating(): boolean { return this.autoMoving }
  public isFastZooming(): boolean {
    return this.autoMoving && Math.abs(this.velZ) > 1.45 && Math.abs(this.targetZoom - this.zoom) > 0.6
  }
  public snapTo(target: CameraTarget): void {
    this.lat = clampLat(target.centerLat)
    this.lng = clamp(target.centerLon, -180, 180)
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
    let tx = lngToNormX(target.centerLon)
    if (tx - this.nx > 0.5) tx -= 1
    else if (tx - this.nx < -0.5) tx += 1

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
    const posTime = clamp((isFlight ? 0.85 : plan.isLongTrack ? 0.78 : 0.72) / spd, 0.34, 1.5)
    const zoomTime = clamp((isFlight ? 0.92 : plan.isLongTrack ? 0.92 : 0.85) / spd, 0.36, 1.65)
    const maxZSpd = clamp((isFlight ? 1.8 : 1.4) * spd, 0.55, 2.4)
    const maxPSpd = clamp((isFlight ? 1.35 : plan.isLongTrack ? 1.2 : 0.95) * spd, 0.45, 2.2)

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
    let tipX = lngToNormX(tip[1])
    if (tipX - this.nx > 0.5) tipX -= 1
    else if (tipX - this.nx < -0.5) tipX += 1
    const tipY = latToNormY(tip[0])

    const plan = this.activePlan
    const isLong = plan ? plan.isLongTrack : leg.mode === 'FLYING' || leg.km > 160

    // Sample the ~40–60 km Catmull-Rom stepping-stone camera rail slightly ahead of the tip
    const leadT = clamp(easedProgress + Math.sin(Math.PI * easedProgress) * 0.08, 0, 1)
    const railPt = plan && plan.midpointRail.length >= 2 ? sampleMidpointRail(plan.midpointRail, leadT) : tip
    let railX = lngToNormX(railPt[1])
    if (railX - this.nx > 0.5) railX -= 1
    else if (railX - this.nx < -0.5) railX += 1
    const railY = latToNormY(railPt[0])

    if (isLong) {
      // Keep zoom locked strictly to the exact node-to-node bbox fit — zero zoom-out/zoom-in whips
      let anchorX = this.baseTargetNX
      if (anchorX - this.nx > 0.5) anchorX -= 1
      else if (anchorX - this.nx < -0.5) anchorX += 1
      const tipShare = leg.mode === 'FLYING' ? 0.14 : 0.24
      const railShare = leg.mode === 'FLYING' ? 0.1 : 0.18
      const aShare = 1 - tipShare - railShare
      this.targetNX = anchorX * aShare + railX * railShare + tipX * tipShare
      this.targetNY = this.baseTargetNY * aShare + railY * railShare + tipY * tipShare
      this.targetZoom = this.baseTargetZoom
      this.smoothTimePos = clamp((leg.mode === 'FLYING' ? 0.85 : 0.65) / spd, 0.28, 1.45)
      this.smoothTimeZoom = clamp(0.92 / spd, 0.36, 1.65)
      this.maxPosSpeed = clamp((leg.mode === 'FLYING' ? 1.25 : 1.4) * spd, 0.5, 2.6)
      this.maxZoomSpeed = clamp(1.4 * spd, 0.5, 2.2)
      this.autoMoving = true
      return
    }

    // Short/medium ground legs: steady constant zoom (zero in/out breathing wobble while moving)
    let baseX = this.baseTargetNX
    if (baseX - tipX > 0.5) baseX -= 1
    else if (baseX - tipX < -0.5) baseX += 1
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
   * Gentle safe-frame guard: feeds corrections into the spring target ONLY when the camera
   * is not mid-transition — never mutates `this.nx`/`this.ny` directly outside `smoothDamp`,
   * which previously fought the spring velocity and caused high-frequency shake/jitter.
   */
  private keepTipInSafeFrame(tip: LatLngTuple, viewportW: number, viewportH: number): void {
    if (viewportW < 80 || viewportH < 80) return
    const scale = TILE_SIZE * Math.pow(2, this.zoom)
    let tipX = lngToNormX(tip[1])
    if (tipX - this.nx > 0.5) tipX -= 1
    else if (tipX - this.nx < -0.5) tipX += 1
    const tipY = latToNormY(tip[0])
    const sx = viewportW * 0.5 + (tipX - this.nx) * scale
    const sy = viewportH * 0.5 + (tipY - this.ny) * scale
    const padX = Math.max(28, viewportW * 0.14)
    const padTop = Math.max(115, viewportH * 0.19)
    const padBot = Math.max(66, viewportH * 0.13)
    const corrPxX = sx < padX ? sx - padX : sx > viewportW - padX ? sx - (viewportW - padX) : 0
    const corrPxY = sy < padTop ? sy - padTop : sy > viewportH - padBot ? sy - (viewportH - padBot) : 0
    if (corrPxX !== 0 || corrPxY !== 0) {
      this.targetNX = this.nx + (corrPxX * 0.55) / scale
      this.targetNY = clamp(this.ny + (corrPxY * 0.55) / scale, 0.01, 0.99)
      this.autoMoving = true
    }
  }

  public step(dt: number, allowStep: boolean, activeTip?: LatLngTuple | null, viewportW = 0, viewportH = 0): boolean {
    if (!allowStep || (!this.autoMoving && !activeTip) || dt <= 0) return false
    if (this.autoMoving) {
      // Scale-synchronized panning: when zooming out from a tight city to a wide flight,
      // softly damp horizontal pan speed until zoom catches up so screen velocity never spikes.
      const zoomLag = this.zoom - this.targetZoom
      const effPosSmooth =
        zoomLag > 0.65 ? this.smoothTimePos * clamp(1 + zoomLag * 0.28, 1, 2.8) : this.smoothTimePos
      const effMaxPos =
        zoomLag > 0.65 ? this.maxPosSpeed / clamp(1 + zoomLag * 0.35, 1, 3.2) : this.maxPosSpeed

      const [nextNX, nextVX] = smoothDamp(this.nx, this.targetNX, this.velX, effPosSmooth, effMaxPos, dt)
      const [nextNY, nextVY] = smoothDamp(this.ny, this.targetNY, this.velY, effPosSmooth, effMaxPos, dt)
      const [nextZ, nextVZ] = smoothDamp(this.zoom, this.targetZoom, this.velZ, this.smoothTimeZoom, this.maxZoomSpeed, dt)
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
    } else if (activeTip) {
      this.keepTipInSafeFrame(activeTip, viewportW, viewportH)
    }
    return true
  }
}
