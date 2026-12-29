import { planSmartLegCamera, sampleMidpointRail, type SmartLegPlan } from './cameraZoomPlanner'
import { isValidLatLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple } from './types'

export const TILE_SIZE = 256
const MAX_LAT = 82
export const MIN_ZOOM = 1.8
export const MAX_ZOOM = 15.5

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

  const availW = Math.max(120, viewportW * 0.76)
  const availH = Math.max(140, viewportH * 0.58)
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

    const isLongFlight = leg.mode === 'FLYING' && leg.km > 1200
    // Scale camera pan & zoom dynamics directly hand-in-hand with playback speed (0.5x..4x)
    const posTime = clamp((plan.isLongTrack ? 0.48 : 0.68) / spd, 0.14, 1.35)
    const zoomTime = clamp((isLongFlight ? 0.88 : 0.94) / spd, 0.22, 1.75)
    const maxZSpd = clamp((isLongFlight ? 2.1 : 1.55) * spd, 0.75, 5.2)
    const maxPSpd = clamp((plan.isLongTrack ? 1.85 : 1.05) * spd, 0.45, 5.5)

    this.setSmoothTarget(plan.initialTarget, posTime, zoomTime, maxZSpd, maxPSpd)
    this.baseTargetNX = lngToNormX(plan.anchorLng)
    this.baseTargetNY = latToNormY(plan.anchorLat)
    this.baseTargetZoom = plan.cruiseZoom
    return plan.initialTarget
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
      // Blend 62% smooth ~50 km midpoint spline rail + 38% live tip for ultra-clean long pans
      this.targetNX = railX * 0.62 + tipX * 0.38
      this.targetNY = railY * 0.62 + tipY * 0.38

      // Dynamic takeoff -> cruise altitude pullback -> smooth descent into arrival city zoom
      const baseZ = plan ? plan.cruiseZoom : this.baseTargetZoom
      const pull = plan ? plan.cruisePull : leg.mode === 'FLYING' && leg.km > 900 ? 0.65 : 0
      const landZ = plan ? plan.landingZoom : baseZ
      const archZoom = baseZ - Math.sin(Math.PI * easedProgress) * pull
      const approachBlend = clamp((easedProgress - 0.62) / 0.38, 0, 1)
      const smoothApproach = approachBlend * approachBlend * (3 - 2 * approachBlend)
      this.targetZoom = clamp(archZoom * (1 - smoothApproach) + landZ * smoothApproach, MIN_ZOOM, MAX_ZOOM)

      this.smoothTimePos = clamp(0.36 / spd, 0.11, 0.72)
      this.smoothTimeZoom = clamp(0.82 / spd, 0.2, 1.55)
      this.maxPosSpeed = clamp(2.1 * spd, 0.8, 6.2)
      this.maxZoomSpeed = clamp(2.0 * spd, 0.8, 5.2)
      this.autoMoving = true
      return
    }

    // Shorter ground legs & tight clusters: blend midpoint rail + live tip + cluster anchor
    let baseX = this.baseTargetNX
    if (baseX - tipX > 0.5) baseX -= 1
    else if (baseX - tipX < -0.5) baseX += 1
    const tipWeight = plan && plan.clusterCount >= 3 ? 0.48 : 0.62
    const followX = railX * 0.45 + tipX * 0.55
    const followY = railY * 0.45 + tipY * 0.55
    const desiredX = baseX * (1 - tipWeight) + followX * tipWeight
    const desiredY = this.baseTargetNY * (1 - tipWeight) + followY * tipWeight
    const zoomBreath = Math.sin(Math.PI * easedProgress) * 0.28
    this.targetZoom = clamp((plan ? plan.cruiseZoom : this.baseTargetZoom) + zoomBreath, MIN_ZOOM, MAX_ZOOM)
    this.smoothTimePos = clamp(0.46 / spd, 0.14, 0.85)
    this.smoothTimeZoom = clamp(0.88 / spd, 0.22, 1.6)
    this.maxPosSpeed = clamp(1.35 * spd, 0.55, 4.5)
    this.maxZoomSpeed = clamp(1.6 * spd, 0.7, 4.2)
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
   * Hard safe-frame viewport guard: if a fast flight or rapid zoom ever pushes the live
   * moving tip outside the comfortable safe box, smoothly pull camera (nx, ny) right along
   * with it so the vehicle/plane NEVER disappears off-screen.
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

    const padX = Math.max(28, viewportW * 0.16)
    const padTop = Math.max(115, viewportH * 0.2)
    const padBot = Math.max(66, viewportH * 0.14)

    let corrPxX = 0
    let corrPxY = 0
    if (sx < padX) corrPxX = sx - padX
    else if (sx > viewportW - padX) corrPxX = sx - (viewportW - padX)

    if (sy < padTop) corrPxY = sy - padTop
    else if (sy > viewportH - padBot) corrPxY = sy - (viewportH - padBot)

    if (corrPxX !== 0 || corrPxY !== 0) {
      // Soft cinema bumper inside safe margin (0.35 blend) + hard outer edge guarantee (no jolts!)
      const edgeX = Math.max(12, viewportW * 0.06)
      const edgeTop = Math.max(76, viewportH * 0.12)
      const edgeBot = Math.max(42, viewportH * 0.08)
      const hardX = sx < edgeX || sx > viewportW - edgeX
      const hardY = sy < edgeTop || sy > viewportH - edgeBot
      this.nx += (corrPxX * (hardX ? 1 : 0.35)) / scale
      this.ny = clamp(this.ny + (corrPxY * (hardY ? 1 : 0.35)) / scale, 0.01, 0.99)
      this.lat = normYToLat(this.ny)
      this.lng = normXToLng(this.nx)
    }
  }

  public step(dt: number, allowStep: boolean, activeTip?: LatLngTuple | null, viewportW = 0, viewportH = 0): boolean {
    if (!allowStep || (!this.autoMoving && !activeTip) || dt <= 0) return false
    if (this.autoMoving) {
      const [nextNX, nextVX] = smoothDamp(this.nx, this.targetNX, this.velX, this.smoothTimePos, this.maxPosSpeed, dt)
      const [nextNY, nextVY] = smoothDamp(this.ny, this.targetNY, this.velY, this.smoothTimePos, this.maxPosSpeed, dt)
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
    }
    if (activeTip) this.keepTipInSafeFrame(activeTip, viewportW, viewportH)
    return true
  }
}
