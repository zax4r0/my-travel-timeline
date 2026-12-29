import type { LatLngTuple } from './types'

const EARTH_RADIUS_KM = 6371
const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

/** Normalize any finite longitude into [-180, 180]. */
export function normalizeLng(lng: number): number {
  if (!Number.isFinite(lng)) return 0
  const wrapped = (((lng % 360) + 540) % 360) - 180
  return wrapped === -180 && lng > 0 ? 180 : wrapped
}

/** Validate a latitude/longitude pair allowing unwrapped continuous finite longitudes. */
export function isValidContinuousLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90
}

/** Strictly validate a latitude/longitude pair so NaN/Infinity never enters geometry. */
export function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  )
}

/** Unwrap longitude delta into [-180, 180] in O(1) so lines never slash across the globe. */
export function unwrapDeltaLng(dlng: number): number {
  if (!Number.isFinite(dlng)) return 0
  let d = dlng % 360
  if (d > 180) d -= 360
  else if (d < -180) d += 360
  return d
}

/** Haversine distance in kilometers with explicit clamping and antimeridian handling. */
export function haversineKm(a: LatLngTuple, b: LatLngTuple): number {
  if (
    !a ||
    !b ||
    !isValidContinuousLatLng(a[0], a[1]) ||
    !isValidContinuousLatLng(b[0], b[1])
  ) {
    return 0
  }
  const dLat = (b[0] - a[0]) * DEG_TO_RAD
  const dLon = unwrapDeltaLng(b[1] - a[1]) * DEG_TO_RAD
  const sinLat = Math.sin(dLat / 2)
  const sinLon = Math.sin(dLon / 2)
  const h =
    sinLat * sinLat +
    Math.cos(a[0] * DEG_TO_RAD) * Math.cos(b[0] * DEG_TO_RAD) * sinLon * sinLon
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.max(0, Math.sqrt(h))))
}

/**
 * Drop invalid coordinates, deduplicate consecutive points closer than 1e-5 deg,
 * and unwrap longitudes continuously relative to the previous point.
 */
export function sanitizeAndDedupe(points: LatLngTuple[]): LatLngTuple[] {
  const out: LatLngTuple[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (!Array.isArray(p) || !isValidContinuousLatLng(p[0], p[1])) continue
    if (out.length === 0) {
      out.push([p[0], normalizeLng(p[1])])
    } else {
      const prev = out[out.length - 1]
      const dlng = unwrapDeltaLng(p[1] - prev[1])
      if (Math.abs(p[0] - prev[0]) >= 1e-5 || Math.abs(dlng) >= 1e-5) {
        out.push([p[0], prev[1] + dlng])
      }
    }
  }
  return out
}

/**
 * Spherical Linear Interpolation (SLERP) great-circle points between p1 and p2.
 * Guards zero angular distance and antipodal points with a clean linear fallback.
 */
export function interpolateSLERP(
  p1: LatLngTuple,
  p2: LatLngTuple,
  steps: number,
): LatLngTuple[] {
  if (!isValidContinuousLatLng(p1[0], p1[1]) || !isValidContinuousLatLng(p2[0], p2[1])) {
    return []
  }
  const nSteps = Number.isFinite(steps) ? Math.floor(steps) : 0
  if (nSteps <= 0) return [[p1[0], p1[1]]]

  const linearFallback = (): LatLngTuple[] => {
    const arr: LatLngTuple[] = []
    const dlng = unwrapDeltaLng(p2[1] - p1[1])
    for (let i = 0; i <= nSteps; i++) {
      const t = i / nSteps
      arr.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + dlng * t])
    }
    return arr
  }

  const lat1 = p1[0] * DEG_TO_RAD
  const lon1 = p1[1] * DEG_TO_RAD
  const lat2 = p2[0] * DEG_TO_RAD
  const lon2 = (p1[1] + unwrapDeltaLng(p2[1] - p1[1])) * DEG_TO_RAD

  const sinDLat = Math.sin((lat2 - lat1) / 2)
  const sinDLon = Math.sin((lon2 - lon1) / 2)
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon
  const d = 2 * Math.asin(Math.min(1, Math.max(0, Math.sqrt(h))))
  const sinD = Math.sin(d)

  if (d < 1e-6 || !Number.isFinite(d) || Math.abs(sinD) < 1e-9) {
    return linearFallback()
  }

  const pts: LatLngTuple[] = []
  let prevLon = p1[1]
  for (let i = 0; i <= nSteps; i++) {
    const f = i / nSteps
    const A = Math.sin((1 - f) * d) / sinD
    const B = Math.sin(f * d) / sinD
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2)
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2)
    const z = A * Math.sin(lat1) + B * Math.sin(lat2)
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD_TO_DEG
    let lon = Math.atan2(y, x) * RAD_TO_DEG
    if (i > 0) lon = prevLon + unwrapDeltaLng(lon - prevLon)
    else lon = p1[1] + unwrapDeltaLng(lon - p1[1])
    prevLon = lon
    if (Number.isFinite(lat) && Number.isFinite(lon)) pts.push([lat, lon])
  }
  return pts.length >= 2 ? pts : linearFallback()
}

/**
 * Cinematic arched flight curve combining true great-circle SLERP with a graceful
 * smooth parabolic lift (`sin(pi * t)`) perpendicular to the flight chord so short
 * and medium flights also sweep in a visually striking arc rather than a flat line.
 */
export function buildFlightArc(
  p1: LatLngTuple,
  p2: LatLngTuple,
  steps: number,
): LatLngTuple[] {
  const base = interpolateSLERP(p1, p2, steps)
  if (base.length < 3) return base

  const dlng = unwrapDeltaLng(p2[1] - p1[1])
  const dlat = p2[0] - p1[0]
  const avgLat = (p1[0] + p2[0]) * 0.5
  const avgLatRad = avgLat * DEG_TO_RAD
  const cosLat = Math.max(0.2, Math.cos(avgLatRad))
  const dx = dlng * cosLat
  const dy = dlat
  const chordDeg = Math.hypot(dx, dy)
  if (chordDeg < 0.05) return base

  // Graceful arc bow proportional to chord length, always arching poleward
  let nx = -dy / chordDeg
  let ny = dx / chordDeg
  if ((avgLat >= 0 && ny < 0) || (avgLat < 0 && ny > 0)) {
    nx = -nx
    ny = -ny
  }
  const liftDeg = Math.min(4.8, Math.max(0.22, chordDeg * 0.14))

  const n = base.length - 1
  return base.map((pt, i) => {
    const t = i / n
    const bow = Math.sin(Math.PI * t) * liftDeg
    return [
      Math.max(-82, Math.min(82, pt[0] + ny * bow)),
      pt[1] + (nx * bow) / cosLat,
    ]
  })
}

/**
 * Latitude-aspect-corrected quadratic Bézier fan curve for repeated ground corridors.
 * Uses cos(avgLat) so visual arc curvature stays uniform across latitudes.
 */
export function buildFannedCurve(
  p1: LatLngTuple,
  p2: LatLngTuple,
  fanOffsetDeg: number,
  steps = 36,
): LatLngTuple[] {
  if (!isValidContinuousLatLng(p1[0], p1[1]) || !isValidContinuousLatLng(p2[0], p2[1])) {
    return []
  }
  const nSteps = Number.isFinite(steps) ? Math.floor(steps) : 0
  if (nSteps <= 0) return [[p1[0], p1[1]]]

  const dlng = unwrapDeltaLng(p2[1] - p1[1])
  const avgLatRad = ((p1[0] + p2[0]) * 0.5) * DEG_TO_RAD
  const cosLat = Math.max(0.15, Math.cos(avgLatRad))

  const dx = dlng * cosLat
  const dy = p2[0] - p1[0]
  const len = Math.hypot(dx, dy)

  if (len < 1e-5 || !Number.isFinite(fanOffsetDeg) || Math.abs(fanOffsetDeg) < 1e-6) {
    const lin: LatLngTuple[] = []
    for (let i = 0; i <= nSteps; i++) {
      const t = i / nSteps
      lin.push([p1[0] + dy * t, p1[1] + dlng * t])
    }
    return lin
  }

  const midLat = (p1[0] + p2[0]) * 0.5
  const midLng = p1[1] + dlng * 0.5
  const nx = -dy / len
  const ny = dx / len
  const cLat = midLat + ny * fanOffsetDeg
  const cLng = midLng + (nx * fanOffsetDeg) / cosLat

  const pts: LatLngTuple[] = []
  for (let i = 0; i <= nSteps; i++) {
    const t = i / nSteps
    const u = 1 - t
    pts.push([
      u * u * p1[0] + 2 * u * t * cLat + t * t * p2[0],
      u * u * p1[1] + 2 * u * t * cLng + t * t * (p1[1] + dlng),
    ])
  }
  return pts
}

/**
 * Chaikin corner-cutting curve smoothing for jagged multi-point GPS paths.
 * Preserves exact start & end anchor coordinates.
 */
export function smoothChaikin(coords: LatLngTuple[], iterations = 2): LatLngTuple[] {
  if (coords.length < 3) return coords
  let current = coords
  for (let iter = 0; iter < iterations; iter++) {
    const next: LatLngTuple[] = [current[0]]
    for (let i = 0; i < current.length - 1; i++) {
      const a = current[i]
      const b = current[i + 1]
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
      next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    next.push(current[current.length - 1])
    current = next
  }
  return current
}

export function buildCumDist(coords: LatLngTuple[]): Float64Array {
  const cum = new Float64Array(coords.length)
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1] + haversineKm(coords[i - 1], coords[i])
  }
  return cum
}

export function computeBBox(coords: LatLngTuple[]): [number, number, number, number] {
  let minLat = Infinity
  let minLon = Infinity
  let maxLat = -Infinity
  let maxLon = -Infinity
  for (let i = 0; i < coords.length; i++) {
    const [lat, lon] = coords[i]
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
  }
  if (!Number.isFinite(minLat)) return [0, 0, 0, 0]
  return [minLat, minLon, maxLat, maxLon]
}

export function mergeBBoxes(
  boxes: Array<[number, number, number, number]>,
): [number, number, number, number] {
  let minLat = Infinity
  let maxLat = -Infinity
  let fullWrap = false
  const intervals: Array<[number, number]> = []

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    if (
      !Number.isFinite(b[0]) ||
      !Number.isFinite(b[1]) ||
      !Number.isFinite(b[2]) ||
      !Number.isFinite(b[3])
    ) {
      continue
    }
    if (b[0] < minLat) minLat = b[0]
    if (b[2] > maxLat) maxLat = b[2]

    if (fullWrap) continue
    const span = b[3] - b[1]
    if (span >= 360) {
      fullWrap = true
      continue
    }
    const safeSpan = Math.max(0, span)
    const start = (((b[1] % 360) + 540) % 360) - 180
    if (start + safeSpan <= 180) {
      intervals.push([start, start + safeSpan])
    } else {
      intervals.push([start, 180])
      intervals.push([-180, start + safeSpan - 360])
    }
  }

  if (!Number.isFinite(minLat)) return [20, 15, 20, 15]
  if (fullWrap || intervals.length === 0) return [minLat, -180, maxLat, 180]

  intervals.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = [intervals[0]]
  for (let i = 1; i < intervals.length; i++) {
    const cur = intervals[i]
    const last = merged[merged.length - 1]
    if (cur[0] <= last[1]) {
      if (cur[1] > last[1]) last[1] = cur[1]
    } else {
      merged.push(cur)
    }
  }

  // Pick the complement of the largest empty gap around the 360° longitude circle
  let maxGap = merged[0][0] + 360 - merged[merged.length - 1][1]
  let bestStart = merged[0][0]
  let bestEnd = merged[merged.length - 1][1]

  for (let i = 0; i < merged.length - 1; i++) {
    const gap = merged[i + 1][0] - merged[i][1]
    if (gap > maxGap) {
      maxGap = gap
      bestStart = merged[i + 1][0]
      bestEnd = merged[i][1] + 360
    }
  }

  if (maxGap <= 0) return [minLat, -180, maxLat, 180]
  return [minLat, bestStart, maxLat, bestEnd]
}

/**
 * O(log n) binary-search arc-length lookup along a compiled route.
 */
export function sampleAtProgress(
  dense: LatLngTuple[],
  cum: Float64Array,
  geoLen: number,
  prog: number,
): { lastFullIdx: number; tip: LatLngTuple } {
  const n = dense.length
  if (n === 0) return { lastFullIdx: 0, tip: [0, 0] }
  if (n === 1 || prog <= 0 || geoLen <= 0) return { lastFullIdx: 0, tip: dense[0] }
  if (prog >= 1) return { lastFullIdx: n - 1, tip: dense[n - 1] }

  const target = prog * geoLen
  let lo = 0
  let hi = n - 1
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= target) lo = mid
    else hi = mid
  }

  const d0 = cum[lo]
  const seg = cum[hi] - d0
  const f = seg > 1e-9 ? (target - d0) / seg : 0
  const p0 = dense[lo]
  const p1 = dense[hi]
  return {
    lastFullIdx: lo,
    tip: [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f],
  }
}

/** C2-continuous quintic smootherstep easing for silky fades and transitions. */
export function smootherstep(t: number): number {
  if (!Number.isFinite(t)) return 0
  const x = Math.max(0, Math.min(1, t))
  return x * x * x * (x * (x * 6 - 15) + 10)
}

/**
 * Documentary "Start → Steady Glide → Stop" easing with subtle node breath pauses.
 *  - First 8% holds gently on the departure node while the camera eases smoothly.
 *  - Middle 84% accelerates gently from near-rest, cruises steadily, and decelerates cleanly.
 *  - Final 8% pauses softly on the arrival node so every stop registers cleanly.
 */
export function cinemaEase(t: number): number {
  if (!Number.isFinite(t)) return 0
  const hold = 0.08
  if (t <= hold) return 0
  if (t >= 1 - hold) return 1
  const x = (t - hold) / (1 - hold * 2)
  const s = x * x * (3 - 2 * x)
  return x * 0.22 + s * 0.78
}

export function formatKm(km: number): string {
  const safe = Number.isFinite(km) ? km : 0
  return `${Math.round(safe).toLocaleString('en-US')} km`
}
