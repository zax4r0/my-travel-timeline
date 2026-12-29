import {
  clamp,
  fitBBoxTarget,
  latToWorldY,
  lngToWorldX,
  MAX_ZOOM,
  MIN_ZOOM,
  TILE_SIZE,
} from './camera'
import { planSmartLegCamera } from './cameraZoomPlanner'
import { cinemaEase, sampleAtProgress } from './geometry'
import type { CameraTarget, CompiledLeg, ZoomKeyframe } from './types'

/** Global zoom-speed envelope at 1× playback (zoom levels per second). */
export const MIN_ZOOM_SPEED = 0.25
export const MAX_ZOOM_SPEED = 2.25
const BAKE_HZ = 20

export interface PrecomputedCameraKeyframe {
  lat: number
  lng: number
  zoom: number
  startTime: number
  duration: number
}

export interface PrecomputedCameraTrack {
  keyframes: PrecomputedCameraKeyframe[]
  totalDuration: number
  bakeHz: number
  zoomSamples: Float32Array
  nxSamples: Float32Array
  nySamples: Float32Array
}

function latToNormY(lat: number): number {
  return latToWorldY(clamp(lat, -82, 82), 1)
}
function normYToLat(ny: number): number {
  const n = Math.PI - 2 * Math.PI * clamp(ny, 0.005, 0.995)
  return clamp((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), -82, 82)
}
function lngToNormX(lng: number): number {
  return lngToWorldX(lng, 1)
}
function normXToLng(nx: number): number {
  return (((nx % 1) + 1) % 1) * 360 - 180
}
function wrapNormXNear(x: number, ref: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((x - ref + 0.5) % 1) + 1) % 1) - 0.5)
}

function findLegIndex(legs: CompiledLeg[], t: number): number {
  let idx = 0
  for (let i = 0; i < legs.length; i++) {
    if (t >= legs[i].startTime) idx = i
    else break
  }
  return idx
}

/**
 * Shared leg progress curve used by BOTH `useTimelinePlayback` and `cameraDirector`
 * so the pre-baked drone camera track and the live tracer are 100% locked frame-for-frame.
 */
export function legEaseProgress(legs: CompiledLeg[], legIdx: number, rawProg: number): number {
  const leg = legs[legIdx]
  if (!leg) return clamp(rawProg, 0, 1)
  const prevLeg = legIdx > 0 ? legs[legIdx - 1] : null
  const scaleJump = !prevLeg || prevLeg.mode !== leg.mode || (prevLeg.km < 120 && leg.km > 250)
  const hold = scaleJump
    ? leg.mode === 'FLYING' && leg.km > 1000
      ? 0.14
      : leg.mode === 'FLYING' || leg.km > 250
        ? 0.1
        : 0
    : 0
  return rawProg <= hold ? 0 : cinemaEase((rawProg - hold) / (1 - hold))
}

/** Fast structural signature so `cameraTrackRef` ALWAYS invalidates on ANY parameter change. */
export function computeTrackSignature(
  legs: CompiledLeg[],
  vw: number,
  vh: number,
  manualKeyframes: ZoomKeyframe[] = [],
  overviewMode = false,
): string {
  let h = legs.length ^ (overviewMode ? 0x55aa : 0)
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i]
    const s = l.dense[0]
    const e = l.dense[l.dense.length - 1]
    const modeBit = l.mode === 'FLYING' ? 1 : l.transport === 'train' ? 2 : 3
    const loopBit = l.patternHint ? 17 : 0
    const spotBit = l.spot ? 31 : 0
    h = Math.imul(
      h ^
        (l.id.length * 13 +
          modeBit * 7 +
          loopBit +
          spotBit +
          l.dense.length +
          Math.round(l.startTime * 100) +
          Math.round(l.duration * 100) +
          Math.round(l.km * 10)),
      16777619,
    )
    if (l.bbox) {
      h = Math.imul(
        h ^
          Math.round(l.bbox[0] * 1000) ^
          Math.round(l.bbox[1] * 1000) ^
          Math.round(l.bbox[2] * 1000) ^
          Math.round(l.bbox[3] * 1000),
        16777619,
      )
    }
    if (s) h = Math.imul(h ^ Math.round(s[0] * 1000) ^ Math.round(s[1] * 1000), 16777619)
    if (e) h = Math.imul(h ^ Math.round(e[0] * 1000) ^ Math.round(e[1] * 1000), 16777619)
  }
  for (let i = 0; i < manualKeyframes.length; i++) {
    const kf = manualKeyframes[i]
    h = Math.imul(
      h ^ Math.round(kf.u * 1000) ^ Math.round(kf.zoom * 1000) ^ kf.legId.length,
      16777619,
    )
  }
  return `${legs.length}|${manualKeyframes.length}|${overviewMode ? 1 : 0}|${Math.round(vw)}x${Math.round(vh)}|${h >>> 0}`
}

function sampleTipAtTime(
  legs: CompiledLeg[],
  t: number,
): { legIdx: number; lat: number; lng: number } {
  const idx = findLegIndex(legs, t)
  const leg = legs[idx]
  if (!leg || leg.dense.length === 0) return { legIdx: idx, lat: 20, lng: 0 }
  const u = leg.duration > 0 ? clamp((t - leg.startTime) / leg.duration, 0, 1) : 1
  const { tip } = sampleAtProgress(leg.dense, leg.cum, leg.geoLen, legEaseProgress(legs, idx, u))
  return { legIdx: idx, lat: tip[0], lng: tip[1] }
}

/** Smooth a Float32Array in-place with symmetric weighted box passes (zero lag, zero overshoot). */
function smoothArray(arr: Float32Array, passes: number): void {
  const n = arr.length
  if (n < 3) return
  for (let p = 0; p < passes; p++) {
    const prev = Float32Array.from(arr)
    for (let i = 1; i < n - 1; i++) {
      arr[i] = prev[i - 1] * 0.25 + prev[i] * 0.5 + prev[i + 1] * 0.25
    }
  }
}

/**
 * True Pre-Calculated "Drone Pilot" Camera Director.
 *
 * Directly follows the actual tracer trajectory `tip(t)` slightly ahead (`+0.35s` look-ahead)
 * while respecting a smooth global zoom-speed limit (`MAX_ZOOM_SPEED`).
 * Ends with a **hard mathematical safe-frame guarantee pass** baked at `t = 0`:
 *   - ZERO runtime jitter or spring fighting.
 *   - ZERO chance of the moving tracer ever leaving the visible viewport bounds.
 */
export function precomputeCameraTrack(
  legs: CompiledLeg[],
  viewportW: number,
  viewportH: number,
  manualKeyframes: ZoomKeyframe[] = [],
  overviewMode = false,
): PrecomputedCameraTrack {
  // Defensive viewport & input guards (protects against collapsed/hidden flex containers or NaN props)
  const safeW = Number.isFinite(viewportW) && viewportW > 40 ? viewportW : 360
  const safeH = Number.isFinite(viewportH) && viewportH > 40 ? viewportH : 640
  const safeManual = Array.isArray(manualKeyframes) ? manualKeyframes : []
  const keyframes: PrecomputedCameraKeyframe[] = []
  let totalDuration = 0
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]
    const plan = planSmartLegCamera(legs, i, safeW, safeH)
    // In Map View (overviewMode), keep normal drives/flights calm while letting loops zoom in closer
    const chordKm =
      leg.dense.length >= 2
        ? Math.max(
            0.15,
            Math.hypot(
              (leg.dense[leg.dense.length - 1][0] - leg.dense[0][0]) * 111,
              (leg.dense[leg.dense.length - 1][1] - leg.dense[0][1]) * 100,
            ),
          )
        : Math.max(0.15, leg.km)
    const isLoop =
      leg.patternHint === 'closed-loops' ||
      Boolean(leg.patternHint?.startsWith('dest-loops-')) ||
      (leg.mode !== 'FLYING' && chordKm < 3.0 && leg.km >= 1.2) ||
      leg.km / chordKm >= (leg.mode === 'FLYING' ? 1.55 : 1.65)
    const capZ = overviewMode
      ? leg.mode === 'FLYING'
        ? isLoop
          ? 6.4
          : 4.4
        : isLoop
          ? 9.6
          : 7.2
      : MAX_ZOOM
    const safe = fitBBoxTarget(leg.bbox, safeW, safeH, Math.min(plan.cruiseZoom, capZ))
    const rawZ = Math.min(plan.cruiseZoom, safe.zoom, capZ)
    keyframes.push({
      lat: clamp(Number.isFinite(plan.anchorLat) ? plan.anchorLat : 20, -82, 82),
      lng: clamp(Number.isFinite(plan.anchorLng) ? plan.anchorLng : 0, -180, 180),
      zoom: clamp(Number.isFinite(rawZ) ? rawZ : 5, MIN_ZOOM, MAX_ZOOM),
      startTime: Number.isFinite(leg.startTime) ? leg.startTime : 0,
      duration: Number.isFinite(leg.duration) && leg.duration > 0 ? leg.duration : 1,
    })
    totalDuration = Math.max(totalDuration, keyframes[i].startTime + keyframes[i].duration)
  }

  const sampleCount = Math.max(2, Math.ceil(totalDuration * BAKE_HZ) + 1)
  const zoomSamples = new Float32Array(sampleCount)
  const nxSamples = new Float32Array(sampleCount)
  const nySamples = new Float32Array(sampleCount)
  const tipNX = new Float32Array(sampleCount)
  const tipNY = new Float32Array(sampleCount)

  if (keyframes.length === 0) {
    return { keyframes, totalDuration, bakeHz: BAKE_HZ, zoomSamples, nxSamples, nySamples }
  }

  // 1. Sample exact tracer coordinates (unwrapped continuously) & desired leg zooms
  for (let s = 0; s < sampleCount; s++) {
    const t = s / BAKE_HZ
    const tipNow = sampleTipAtTime(legs, t)
    const tipAhead = sampleTipAtTime(legs, Math.min(totalDuration, t + 0.35))

    let xNow = lngToNormX(tipNow.lng)
    if (s > 0) {
      xNow = wrapNormXNear(xNow, tipNX[s - 1])
    }
    tipNX[s] = xNow
    tipNY[s] = latToNormY(tipNow.lat)

    // Predictive drone center: mostly tracks slightly ahead of the tracer, softly leaning into leg center
    const xAhead = wrapNormXNear(lngToNormX(tipAhead.lng), xNow)
    const yAhead = latToNormY(tipAhead.lat)

    const kf = keyframes[tipNow.legIdx]
    const xCenter = wrapNormXNear(lngToNormX(kf.lng), xNow)
    const yCenter = latToNormY(kf.lat)

    // Flights use flat takeoff & landing close-up holds so airport climb, approach & go-around
    // patterns are actually visible instead of staying zoomed out at cruise altitude.
    const leg = legs[tipNow.legIdx]
    let desiredZoom = kf.zoom
    let centerW = leg.mode === 'FLYING' ? 0.42 : 0.24
    if (!overviewMode && leg.mode === 'FLYING' && leg.km >= 180 && leg.duration >= 3.0) {
      const u = clamp((t - leg.startTime) / leg.duration, 0, 1)
      const holdWin = 0.14
      const rampWin = 0.2
      let closeAmt = 0
      if (u <= holdWin) closeAmt = 1
      else if (u < holdWin + rampWin)
        closeAmt = 0.5 * (1 + Math.cos(Math.PI * ((u - holdWin) / rampWin)))
      else if (u >= 1 - holdWin) closeAmt = 1
      else if (u > 1 - holdWin - rampWin)
        closeAmt = 0.5 * (1 + Math.cos(Math.PI * ((1 - holdWin - u) / rampWin)))

      if (closeAmt > 0) {
        const targetCloseZ = Math.min(13.0, Math.max(11.4, kf.zoom + 4.8))
        desiredZoom = kf.zoom + (targetCloseZ - kf.zoom) * closeAmt
        // Lock camera directly onto the plane during takeoff/landing holds
        centerW = 0.42 * (1 - closeAmt)
      }
    }
    nxSamples[s] = xAhead * (1 - centerW) + xCenter * centerW
    nySamples[s] = yAhead * (1 - centerW) + yCenter * centerW
    zoomSamples[s] = desiredZoom
  }

  // 1b. Blend user manual zoom-only keyframes smoothly into the auto curve before stabilization
  if (safeManual.length > 0) {
    const legMap = new Map<string, CompiledLeg>()
    for (let i = 0; i < legs.length; i++) legMap.set(legs[i].id, legs[i])
    const resolved = safeManual
      .map((kf) => {
        if (
          !kf ||
          typeof kf.legId !== 'string' ||
          !Number.isFinite(kf.zoom) ||
          !Number.isFinite(kf.u)
        )
          return null
        const leg = legMap.get(kf.legId)
        if (!leg || leg.duration <= 0) return null
        const tKf = leg.startTime + clamp(kf.u, 0, 1) * leg.duration
        return { s: Math.round(tKf * BAKE_HZ), zoom: clamp(kf.zoom, MIN_ZOOM, MAX_ZOOM) }
      })
      .filter((x): x is { s: number; zoom: number } => x !== null)
      .sort((a, b) => a.s - b.s)

    const blendHalf = Math.round(1.8 * BAKE_HZ)
    for (const r of resolved) {
      const lo = Math.max(0, r.s - blendHalf)
      const hi = Math.min(sampleCount - 1, r.s + blendHalf)
      for (let s = lo; s <= hi; s++) {
        const dist = Math.abs(s - r.s) / Math.max(1, blendHalf)
        const w = 0.5 * (1 + Math.cos(Math.PI * dist))
        zoomSamples[s] = zoomSamples[s] * (1 - w) + r.zoom * w
      }
    }
  }

  // 2. Gentle smooth + hard two-pass slope limiter (|dz/dt| <= MAX_ZOOM_SPEED) preserving takeoff/landing & manual holds
  const maxStep = MAX_ZOOM_SPEED / BAKE_HZ
  smoothArray(zoomSamples, 3)
  for (let s = 1; s < sampleCount; s++) {
    const dz = zoomSamples[s] - zoomSamples[s - 1]
    if (Math.abs(dz) > maxStep) zoomSamples[s] = zoomSamples[s - 1] + Math.sign(dz) * maxStep
  }
  for (let s = sampleCount - 2; s >= 0; s--) {
    const dz = zoomSamples[s] - zoomSamples[s + 1]
    if (Math.abs(dz) > maxStep) zoomSamples[s] = zoomSamples[s + 1] + Math.sign(dz) * maxStep
  }
  smoothArray(zoomSamples, 2)

  // 3. Smooth camera pan gently (no jitter, pure drone dolly)
  smoothArray(nxSamples, 10)
  smoothArray(nySamples, 10)

  // 4. Hard pre-calculated safe-frame guarantee pass: EVERY tracer sample stays comfortably inside view!
  const padX = Math.max(36, viewportW * 0.16)
  const padTop = Math.max(124, viewportH * 0.19)
  const padBot = Math.max(84, viewportH * 0.16)
  const halfW = Math.max(40, viewportW * 0.5 - padX)
  const halfTop = Math.max(40, viewportH * 0.5 - padTop)
  const halfBot = Math.max(40, viewportH * 0.5 - padBot)

  const clampSamples = () => {
    for (let s = 0; s < sampleCount; s++) {
      const scale = TILE_SIZE * Math.pow(2, zoomSamples[s])
      const maxDX = halfW / scale
      const maxDYTop = halfTop / scale
      const maxDYBot = halfBot / scale

      const dx = tipNX[s] - nxSamples[s]
      if (dx > maxDX) nxSamples[s] = tipNX[s] - maxDX
      else if (dx < -maxDX) nxSamples[s] = tipNX[s] + maxDX

      const dy = tipNY[s] - nySamples[s]
      if (dy > maxDYBot) nySamples[s] = tipNY[s] - maxDYBot
      else if (dy < -maxDYTop) nySamples[s] = tipNY[s] + maxDYTop
    }
  }
  clampSamples()
  smoothArray(nxSamples, 2)
  smoothArray(nySamples, 2)
  // Re-clamp after final smooth so sharp go-around/loop corners never escape viewport bounds
  clampSamples()

  return { keyframes, totalDuration, bakeHz: BAKE_HZ, zoomSamples, nxSamples, nySamples }
}

/** Sample the pre-baked drone-pilot camera pose at time `t`. */
export function samplePredictiveCamera(
  track: PrecomputedCameraTrack,
  t: number,
): CameraTarget | null {
  const { keyframes, zoomSamples, nxSamples, nySamples, bakeHz } = track
  if (keyframes.length === 0) return null
  if (keyframes.length === 1) {
    return { centerLat: keyframes[0].lat, centerLon: keyframes[0].lng, zoom: keyframes[0].zoom }
  }
  const f = clamp(t * bakeHz, 0, zoomSamples.length - 1)
  const i0 = Math.floor(f)
  const i1 = Math.min(zoomSamples.length - 1, i0 + 1)
  const frac = f - i0
  const zoom = zoomSamples[i0] + (zoomSamples[i1] - zoomSamples[i0]) * frac
  const nx = nxSamples[i0] + (nxSamples[i1] - nxSamples[i0]) * frac
  const ny = nySamples[i0] + (nySamples[i1] - nySamples[i0]) * frac
  return {
    centerLat: normYToLat(ny),
    centerLon: normXToLng(nx),
    zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM),
  }
}
