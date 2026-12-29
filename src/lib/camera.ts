import { isValidLatLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple } from './types'

export const TILE_SIZE = 256
const MAX_LAT = 82
export const MIN_ZOOM = 1.8
export const MAX_ZOOM = 15.5

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

export function clampLat(lat: number): number {
  return clamp(lat, -MAX_LAT, MAX_LAT)
}

/** Native Web Mercator: latitude -> world pixel Y at given scale (TILE_SIZE * 2^zoom). */
export function latToWorldY(lat: number, scale: number): number {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale
}

/** Native Web Mercator: longitude -> world pixel X at given scale. */
export function lngToWorldX(lng: number, scale: number): number {
  return ((lng + 180) / 360) * scale
}

/** Normalized Mercator [0..1] helpers for scale-invariant camera interpolation. */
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
  const wrapped = ((nx % 1) + 1) % 1
  return wrapped * 360 - 180
}

/**
 * Exact analytical Critically-Damped Spring Damper (Game Programming Gems 4).
 *
 * Unlike 1st-order `exp` lerp (which starts with infinite acceleration = jarring jump),
 * a critically-damped spring preserves continuous C1 velocity across every leg transition,
 * accelerates smoothly from rest, and settles cleanly with ZERO overshoot at 60/120/144 Hz.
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

  let change = current - target
  const maxChange = maxSpeed * st
  change = clamp(change, -maxChange, maxChange)
  const clampedTarget = current - change

  const temp = (velocity + omega * change) * dt
  let nextVel = (velocity - omega * temp) * exp
  let nextVal = clampedTarget + (change + temp) * exp

  // Prevent numerical overshoot past target
  if ((target - current > 0) === (nextVal > target)) {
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
  if (!isValidLatLng(minLat, minLng) || !isValidLatLng(maxLat, maxLng)) {
    return { centerLat: 24, centerLon: 20, zoom: 2.5 }
  }

  const lngSpan = Math.max(0.06, Math.abs(maxLng - minLng))
  const centerLat = clampLat((minLat + maxLat) * 0.5)
  const centerLon = clamp((minLng + maxLng) * 0.5, -180, 180)

  const availW = Math.max(120, viewportW * 0.68)
  const availH = Math.max(140, viewportH * 0.52)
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

  private smoothTimePos = 0.72
  private smoothTimeZoom = 0.85
  private maxZoomSpeed = 1.85
  private autoMoving = false

  constructor(initialLat = 24, initialLng = 20, initialZoom = 2.5) {
    this.lat = initialLat
    this.lng = initialLng
    this.zoom = this.targetZoom = initialZoom
    this.nx = this.targetNX = this.baseTargetNX = lngToNormX(initialLng)
    this.ny = this.targetNY = this.baseTargetNY = latToNormY(initialLat)
  }

  public isAnimating(): boolean {
    return this.autoMoving
  }

  public isFastZooming(): boolean {
    return this.autoMoving && Math.abs(this.velZ) > 1.35 && Math.abs(this.targetZoom - this.zoom) > 0.55
  }

  public snapTo(target: CameraTarget): void {
    this.lat = clampLat(target.centerLat)
    this.lng = clamp(target.centerLon, -180, 180)
    this.zoom = this.targetZoom = clamp(target.zoom, MIN_ZOOM, MAX_ZOOM)
    this.nx = this.targetNX = this.baseTargetNX = lngToNormX(this.lng)
    this.ny = this.targetNY = this.baseTargetNY = latToNormY(this.lat)
    this.velX = 0
    this.velY = 0
    this.velZ = 0
    this.autoMoving = false
  }

  private setSmoothTarget(
    target: CameraTarget,
    smoothTimePos: number,
    smoothTimeZoom: number,
    maxZoomSpeed: number,
  ): void {
    let tx = lngToNormX(target.centerLon)
    // Choose shortest horizontal path across antimeridian
    if (tx - this.nx > 0.5) tx -= 1
    else if (tx - this.nx < -0.5) tx += 1

    this.targetNX = this.baseTargetNX = tx
    this.targetNY = this.baseTargetNY = latToNormY(target.centerLat)
    this.targetZoom = clamp(target.zoom, MIN_ZOOM, MAX_ZOOM)
    this.smoothTimePos = smoothTimePos
    this.smoothTimeZoom = smoothTimeZoom
    this.maxZoomSpeed = maxZoomSpeed
    this.autoMoving = true
  }

  public choreographLeg(
    leg: CompiledLeg,
    viewportW: number,
    viewportH: number,
    speed: number,
    forceSnap = false,
    nextLeg?: CompiledLeg,
  ): CameraTarget | null {
    const isLongFlight = leg.mode === 'FLYING' && leg.km > 1500
    let maxZoom = isLongFlight ? 4.3 : leg.km < 30 ? 8.8 : leg.km < 150 ? 7.4 : 6.4
    let framingBox: [number, number, number, number] = leg.bbox

    // Look-ahead anti-yo-yo framing: if this leg is brief and the next leg is nearby,
    // frame both together smoothly instead of zooming in and immediately whipping back out
    if (nextLeg && leg.duration < 1.8) {
      const merged: [number, number, number, number] = [
        Math.min(leg.bbox[0], nextLeg.bbox[0]),
        Math.min(leg.bbox[1], nextLeg.bbox[1]),
        Math.max(leg.bbox[2], nextLeg.bbox[2]),
        Math.max(leg.bbox[3], nextLeg.bbox[3]),
      ]
      const span = Math.max(merged[2] - merged[0], merged[3] - merged[1])
      if (span < 16) {
        framingBox = merged
      } else if (nextLeg.mode === 'FLYING' && nextLeg.km > 1200) {
        // Poised pre-flight cap: avoid diving too close right before an intercontinental leg
        maxZoom = Math.min(maxZoom, 6.2)
      }
    }

    const fit = fitBBoxTarget(framingBox, viewportW, viewportH, maxZoom)

    if (forceSnap) {
      this.snapTo(fit)
      return fit
    }

    // Generous steady-camera deadzone: stay calm when the next leg is already framed
    if (
      isBoxComfortablyVisible(leg.bbox, this.lat, this.lng, this.zoom, viewportW, viewportH) &&
      Math.abs(fit.zoom - this.zoom) < 1.25
    ) {
      return null
    }

    const spd = Math.max(0.5, speed)
    // Steady cinematic smoothTimes scaled gently for faster playback speeds
    const posTime = clamp((isLongFlight ? 0.95 : 0.78) / Math.sqrt(spd), 0.34, 1.18)
    const zoomTime = clamp((isLongFlight ? 1.05 : 0.9) / Math.sqrt(spd), 0.38, 1.28)
    const maxZSpd = clamp(1.65 * Math.sqrt(spd), 1.35, 3.0)

    this.setSmoothTarget(fit, posTime, zoomTime, maxZSpd)
    return fit
  }

  /** Subtly nudge the camera target toward the live moving tip (10% blend) while playing. */
  public nudgeTowardTip(tip: LatLngTuple): void {
    let tipX = lngToNormX(tip[1])
    if (tipX - this.baseTargetNX > 0.5) tipX -= 1
    else if (tipX - this.baseTargetNX < -0.5) tipX += 1
    const tipY = latToNormY(tip[0])
    const desiredX = this.baseTargetNX * 0.9 + tipX * 0.1
    const desiredY = this.baseTargetNY * 0.9 + tipY * 0.1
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
    this.setSmoothTarget(fit, 0.55, 0.62, 2.8)
    return fit
  }

  public step(dt: number, allowStep: boolean): boolean {
    if (!allowStep || !this.autoMoving || dt <= 0) return false

    const [nextNX, nextVX] = smoothDamp(this.nx, this.targetNX, this.velX, this.smoothTimePos, 0.42, dt)
    const [nextNY, nextVY] = smoothDamp(this.ny, this.targetNY, this.velY, this.smoothTimePos, 0.42, dt)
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
