import { clamp, fitBBoxTarget } from './camera'
import { haversineKm, sampleAtProgress, unwrapDeltaLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple, TransportType } from './types'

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
 * Aspect-ratio & viewport-scale zoom offset:
 *  - Narrow portrait (`9:16`) pulls back slightly on East-West routes so both endpoints & labels stay framed
 *  - Wide landscape (`full`) zooms slightly deeper to fill the widescreen frame with crisp streets & buildings
 */
function aspectZoomAdjustment(
  viewportW: number,
  viewportH: number,
  bbox?: [number, number, number, number],
): number {
  const safeW = Math.max(240, viewportW)
  const safeH = Math.max(240, viewportH)
  const aspect = safeW / safeH
  const minDim = Math.min(safeW, safeH)
  // Scale gently with actual viewport pixel budget + landscape vs portrait shape
  let adj = clamp(Math.log2(minDim / 520) * 0.38, -0.45, 0.45)
  adj += clamp(Math.log2(aspect) * 0.34, -0.42, 0.45)

  if (bbox) {
    const latSpan = Math.max(0.02, Math.abs(bbox[2] - bbox[0]))
    const cosLat = Math.max(0.25, Math.cos((((bbox[0] + bbox[2]) * 0.5) * Math.PI) / 180))
    const lngSpan = Math.max(0.02, Math.abs(bbox[3] - bbox[1]) * cosLat)
    const routeAspect = lngSpan / latSpan
    // East-West route inside tall 9:16 portrait needs breathing room; North-South route fits deeper
    if (aspect < 0.78 && routeAspect > 1.25) adj -= 0.28
    else if (aspect < 0.78 && routeAspect < 0.75) adj += 0.18
    // North-South route inside wide landscape needs slight vertical headroom
    else if (aspect > 1.2 && routeAspect < 0.7) adj -= 0.22
  }
  return clamp(adj, -0.75, 0.75)
}

/**
 * Continuous logarithmic zoom ceiling tailored by distance, transport mode (flight vs train vs road),
 * tourist landmark presence & viewport aspect ratio:
 *  - Flight: widest overview across countries/continents
 *  - Train:  medium-wide regional corridor framing
 *  - Road:   closer ground detail to follow highways, curves & towns
 */
export function distanceIdealZoom(
  km: number,
  isFlight: boolean,
  hasTouristSpot = false,
  viewportW = 540,
  viewportH = 960,
  bbox?: [number, number, number, number],
  transport?: TransportType,
): number {
  const safeKm = Math.max(0.8, km)
  const isTrain = !isFlight && transport === 'train'
  const aspectAdj = aspectZoomAdjustment(viewportW, viewportH, bbox)
  const modeOffset = isFlight ? -0.25 : isTrain ? -0.32 : 0
  const spotBoost = hasTouristSpot ? 1.05 : 0
  const raw = 14.55 - Math.log2(safeKm) * (isFlight ? 0.84 : isTrain ? 0.86 : 0.8) + modeOffset + spotBoost + aspectAdj
  const minZ = isFlight ? 3.0 : isTrain ? 4.2 : 5.0
  const maxZ = isFlight ? 6.8 : isTrain ? (hasTouristSpot ? 15.8 : 11.8) : hasTouristSpot ? 17.0 : 15.9
  return clamp(raw, minZ, maxZ)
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
  const isTrain = !isFlight && leg.transport === 'train'
  const isLongTrack = isFlight || (isTrain ? leg.km > 110 : leg.km > 160)

  const cluster = analyzeLocalCluster(legs, legIdx)
  const aspect = viewportW / Math.max(1, viewportH)
  let idealMaxZ = distanceIdealZoom(leg.km, isFlight, Boolean(leg.spot), viewportW, viewportH, leg.bbox, leg.transport)
  let framingBox: [number, number, number, number] = leg.bbox

  if (!isFlight && cluster.count >= 2) {
    if (cluster.spanKm < 32) {
      framingBox = [
        leg.bbox[0] * 0.55 + cluster.bbox[0] * 0.45,
        leg.bbox[1] * 0.55 + cluster.bbox[1] * 0.45,
        leg.bbox[2] * 0.55 + cluster.bbox[2] * 0.45,
        leg.bbox[3] * 0.55 + cluster.bbox[3] * 0.45,
      ]
      idealMaxZ = Math.min(idealMaxZ, distanceIdealZoom(Math.max(5, cluster.spanKm * 0.7), false, false, viewportW, viewportH, framingBox) + 0.45)
    } else if (cluster.spanKm < 280 && leg.duration < 2.6) {
      framingBox = [
        leg.bbox[0] * 0.72 + cluster.bbox[0] * 0.28,
        leg.bbox[1] * 0.72 + cluster.bbox[1] * 0.28,
        leg.bbox[2] * 0.72 + cluster.bbox[2] * 0.28,
        leg.bbox[3] * 0.72 + cluster.bbox[3] * 0.28,
      ]
      idealMaxZ = Math.min(idealMaxZ, distanceIdealZoom(cluster.spanKm * 0.62, false, false, viewportW, viewportH, framingBox))
    }
  }

  if (nextLeg && nextLeg.mode === 'FLYING' && nextLeg.km > 1000 && leg.duration < 1.5) {
    idealMaxZ = Math.min(idealMaxZ, aspect < 0.75 ? 8.0 : 8.6)
  }

  // Smart consecutive-chain lookahead: when back-to-back flights, trains, or roads share a
  // continuous path, blend their bounds so zoom scales dynamically without in/out whipping.
  if (nextLeg && nextLeg.mode === leg.mode && nextLeg.transport === leg.transport) {
    const endPt = leg.dense[leg.dense.length - 1]
    const nextStart = nextLeg.dense[0]
    const gapKm = endPt && nextStart ? haversineKm(endPt, nextStart) : Infinity
    const chainBox = mergeTwoBBoxes(framingBox, nextLeg.bbox)
    const chainSpanKm = haversineKm([chainBox[0], chainBox[1]], [chainBox[2], chainBox[3]])
    const maxChainKm = isFlight ? 9500 : isTrain ? 1400 : 850
    if (gapKm < (isFlight ? 120 : 60) && chainSpanKm <= maxChainKm) {
      const w = isFlight ? 0.45 : 0.35
      framingBox = [
        framingBox[0] * (1 - w) + chainBox[0] * w,
        framingBox[1] * (1 - w) + chainBox[1] * w,
        framingBox[2] * (1 - w) + chainBox[2] * w,
        framingBox[3] * (1 - w) + chainBox[3] * w,
      ]
    }
  }

  // Fit EXACT node-to-node bounds cleanly inside viewport — not too zoomed out, not too zoomed in!
  const fit = fitBBoxTarget(framingBox, viewportW, viewportH, idealMaxZ)

  // Keep zoom steady from node to node (zero artificial zoom-out before or zoom-in after flights)
  const cruisePull = 0
  let landingZoom = fit.zoom
  if (leg.spot && !isFlight) {
    const spotTarget = aspect > 1.15 ? 16.9 : aspect < 0.75 ? 16.2 : 16.5
    landingZoom = clamp(Math.max(fit.zoom + 1.0, spotTarget - 0.5), fit.zoom, spotTarget)
  }

  return {
    initialTarget: fit,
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
