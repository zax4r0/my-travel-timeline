import { clamp, fitBBoxTarget } from './camera'
import { haversineKm, sampleAtProgress, unwrapDeltaLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple } from './types'

export interface SmartLegPlan {
  initialTarget: CameraTarget
  cruiseZoom: number
  cruisePull: number
  landingZoom: number
  anchorLat: number
  anchorLng: number
  isLongTrack: boolean
  clusterCount: number
  /** ~40–60 km spaced stepping-stone camera rail waypoints for silky eased long pans. */
  midpointRail: LatLngTuple[]
}

/**
 * Continuous logarithmic zoom ceiling based on trip distance & transport mode.
 * Zooms in deeply on scenic local/city legs so roads & neighborhoods look crisp:
 *   5 km -> ~12.4 | 25 km -> ~10.8 | 50 km -> ~10.0 | 100 km -> ~9.3 | 400 km -> ~7.8 | 4,000 km -> ~4.9
 */
export function distanceIdealZoom(km: number, isFlight: boolean): number {
  const safeKm = Math.max(1.0, km)
  const raw = 13.75 - Math.log2(safeKm) * 0.72 - (isFlight ? 0.45 : 0)
  return clamp(raw, isFlight ? 4.0 : 5.8, isFlight ? 7.4 : 12.6)
}

function legCenter(leg: CompiledLeg): [number, number] {
  return [(leg.bbox[0] + leg.bbox[2]) * 0.5, (leg.bbox[1] + leg.bbox[3]) * 0.5]
}

function mergeTwoBBoxes(
  a: [number, number, number, number],
  b: [number, number, number, number],
): [number, number, number, number] {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ]
}

/**
 * Build smart ~40–60 km spaced stepping-stone midpoint waypoints along a leg.
 * For long routes & flights, gently biases midpoints toward nearby cluster centers
 * (within 40–60 km) so the camera glides along a smooth, organic spline rail rather
 * than making rigid linear jumps across large distances.
 */
function buildMidpointRail(
  leg: CompiledLeg,
  legs: CompiledLeg[],
  legIdx: number,
): LatLngTuple[] {
  const dense = leg.dense
  if (dense.length < 2) return dense

  // Choose ~50 km stepping-stone spacing (bounded to 3..14 clean rail waypoints)
  const stepKm = leg.mode === 'FLYING' ? clamp(leg.km / 10, 50, 380) : 50
  const count = clamp(Math.round(leg.km / stepKm) + 1, 3, 14)

  // Collect neighboring cluster hubs within ~40–65 km of the corridor for subtle magnetic easing
  const nearbyHubs: LatLngTuple[] = []
  const lo = Math.max(0, legIdx - 5)
  const hi = Math.min(legs.length - 1, legIdx + 5)
  for (let i = lo; i <= hi; i++) {
    if (i === legIdx) continue
    const c = legCenter(legs[i])
    nearbyHubs.push(c)
  }

  const rail: LatLngTuple[] = []
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1)
    const { tip } = sampleAtProgress(dense, leg.cum, leg.geoLen, f)
    let lat = tip[0]
    let lng = tip[1]

    // Gently attract interior stepping stones toward nearby cluster hubs (~40–60 km band)
    if (i > 0 && i < count - 1 && nearbyHubs.length > 0) {
      let bestHub: LatLngTuple | null = null
      let bestDist = 65
      for (let h = 0; h < nearbyHubs.length; h++) {
        const d = haversineKm([lat, lng], nearbyHubs[h])
        if (d < bestDist && d > 4) {
          bestDist = d
          bestHub = nearbyHubs[h]
        }
      }
      if (bestHub) {
        const pull = 0.22 * (1 - bestDist / 65)
        lat += (bestHub[0] - lat) * pull
        lng += unwrapDeltaLng(bestHub[1] - lng) * pull
      }
    }
    rail.push([lat, lng])
  }
  return rail
}

/**
 * Evaluate a C1-smooth Catmull-Rom spline along the ~40–60 km stepping-stone camera rail
 * so long pans accelerate, curve through midpoints, and decelerate with cinema-dolly flow.
 */
export function sampleMidpointRail(rail: LatLngTuple[], t: number): LatLngTuple {
  const n = rail.length
  if (n === 0) return [0, 0]
  if (n === 1) return rail[0]
  const u = clamp(t, 0, 1) * (n - 1)
  const i = Math.min(n - 2, Math.floor(u))
  const s = u - i

  const p0 = rail[Math.max(0, i - 1)]
  const p1 = rail[i]
  const p2 = rail[i + 1]
  const p3 = rail[Math.min(n - 1, i + 2)]

  // Unwrap longitudes relative to p1 so antimeridian crossings stay seamless
  const l1 = p1[1]
  const l0 = l1 + unwrapDeltaLng(p0[1] - l1)
  const l2 = l1 + unwrapDeltaLng(p2[1] - l1)
  const l3 = l2 + unwrapDeltaLng(p3[1] - l2)

  const catmull = (a: number, b: number, c: number, d: number) => {
    const s2 = s * s
    const s3 = s2 * s
    return (
      0.5 *
      (2 * b +
        (-a + c) * s +
        (2 * a - 5 * b + 4 * c - d) * s2 +
        (-a + 3 * b - 3 * c + d) * s3)
    )
  }

  return [catmull(p0[0], p1[0], p2[0], p3[0]), catmull(l0, l1, l2, l3)]
}

function analyzeLocalCluster(
  legs: CompiledLeg[],
  legIdx: number,
): { count: number; spanKm: number; bbox: [number, number, number, number] } {
  const base = legs[legIdx]
  let bbox: [number, number, number, number] = [...base.bbox]
  let count = 1
  if (base.mode === 'FLYING' && base.km > 500) return { count: 1, spanKm: base.km, bbox }

  const baseCenter = legCenter(base)
  const clusterRadiusKm = base.km < 30 ? 55 : 280

  for (const dir of [-1, 1] as const) {
    for (let step = 1; step <= 4; step++) {
      const idx = legIdx + dir * step
      if (idx < 0 || idx >= legs.length) break
      const cand = legs[idx]
      if (cand.mode === 'FLYING' && cand.km > 400) break
      const dist = haversineKm(baseCenter, legCenter(cand))
      if (dist > clusterRadiusKm || cand.km > clusterRadiusKm * 1.4) break
      bbox = mergeTwoBBoxes(bbox, cand.bbox)
      count++
    }
  }

  return { count, spanKm: haversineKm([bbox[0], bbox[1]], [bbox[2], bbox[3]]), bbox }
}

/**
 * Smart Distance + ~40–60 km Cluster Stepping-Stone Camera Choreography Planner.
 */
export function planSmartLegCamera(
  legs: CompiledLeg[],
  legIdx: number,
  viewportW: number,
  viewportH: number,
): SmartLegPlan {
  const leg = legs[legIdx]
  const nextLeg = legs[legIdx + 1]
  const isFlight = leg.mode === 'FLYING'
  const isLongTrack = isFlight || leg.km > 160

  const cluster = analyzeLocalCluster(legs, legIdx)
  let idealMaxZ = distanceIdealZoom(leg.km, isFlight)
  let framingBox: [number, number, number, number] = leg.bbox

  if (!isFlight && cluster.count >= 2) {
    if (cluster.spanKm < 32) {
      framingBox = [
        leg.bbox[0] * 0.55 + cluster.bbox[0] * 0.45,
        leg.bbox[1] * 0.55 + cluster.bbox[1] * 0.45,
        leg.bbox[2] * 0.55 + cluster.bbox[2] * 0.45,
        leg.bbox[3] * 0.55 + cluster.bbox[3] * 0.45,
      ]
      idealMaxZ = Math.min(idealMaxZ, distanceIdealZoom(Math.max(5, cluster.spanKm * 0.7), false) + 0.45)
    } else if (cluster.spanKm < 280 && leg.duration < 2.6) {
      framingBox = [
        leg.bbox[0] * 0.72 + cluster.bbox[0] * 0.28,
        leg.bbox[1] * 0.72 + cluster.bbox[1] * 0.28,
        leg.bbox[2] * 0.72 + cluster.bbox[2] * 0.28,
        leg.bbox[3] * 0.72 + cluster.bbox[3] * 0.28,
      ]
      idealMaxZ = Math.min(idealMaxZ, distanceIdealZoom(cluster.spanKm * 0.62, false))
    }
  }

  if (nextLeg && nextLeg.mode === 'FLYING' && nextLeg.km > 1000 && leg.duration < 1.5) {
    idealMaxZ = Math.min(idealMaxZ, 8.4)
  }

  const fit = fitBBoxTarget(framingBox, viewportW, viewportH, idealMaxZ)
  const cruisePull =
    isFlight && leg.km > 500
      ? clamp(Math.log2(leg.km / 360) * 0.38, 0.38, 1.32)
      : leg.km > 220
        ? 0.28
        : 0

  let landingZoom = fit.zoom
  if (isLongTrack && nextLeg) {
    const nextIdeal = distanceIdealZoom(nextLeg.km, nextLeg.mode === 'FLYING')
    const nextFit = fitBBoxTarget(nextLeg.bbox, viewportW, viewportH, nextIdeal)
    landingZoom = clamp(fit.zoom * 0.42 + nextFit.zoom * 0.58, fit.zoom - 0.4, fit.zoom + 2.4)
  } else if (isFlight) {
    landingZoom = clamp(fit.zoom + 0.85, fit.zoom, 9.2)
  }

  const startPt = leg.dense[0]
  const initialTarget: CameraTarget =
    isLongTrack && startPt
      ? {
          centerLat: startPt[0] * 0.8 + fit.centerLat * 0.2,
          centerLon: startPt[1] * 0.8 + fit.centerLon * 0.2,
          zoom: clamp(fit.zoom + (isFlight && leg.km > 800 ? 0.9 : 0.35), 2.4, 12.4),
        }
      : fit

  return {
    initialTarget,
    cruiseZoom: fit.zoom,
    cruisePull,
    landingZoom,
    anchorLat: fit.centerLat,
    anchorLng: fit.centerLon,
    isLongTrack,
    clusterCount: cluster.count,
    midpointRail: buildMidpointRail(leg, legs, legIdx),
  }
}
