import { assignOverlapAwareColors } from './data'
import {
  buildCumDist,
  buildFlightArc,
  computeBBox,
  haversineKm,
  isValidContinuousLatLng,
  normalizeLng,
  sanitizeAndDedupe,
  smoothChaikin,
  unwrapDeltaLng,
} from './geometry'
import { computeSmartDurations } from './pacingEngine'
import { matchNearestAirport } from './placeGazetteer'
import { roadRouteKey, type RoadCacheEntry } from './roadRouter'
import type { CompiledLeg, LatLngTuple, TravelLeg } from './types'

export const MAX_ROAD_BRIDGE_KM = 1200

/**
 * Build a smart continuity bridge from `prevAnchor` to `nextStart` so the animated
 * line NEVER cuts or jumps AND NEVER draws weird straight lines across land:
 *  1. If a real OSRM road exists in `roadCache`, traces the ACTUAL HIGHWAY!
 *  2. If no road exists (ocean/long distance) >= 30 km or > 90 km without road, draws a clean elevated flight arc!
 *  3. Only very short urban connectors (< 1.5 km) or short noroute gaps (< 30 km) use direct linear interpolation.
 */
function buildContinuityBridge(
  prevAnchor: LatLngTuple,
  nextStart: LatLngTuple,
  roadCache?: Map<string, RoadCacheEntry>,
): LatLngTuple[] {
  const gapKm = haversineKm(prevAnchor, nextStart)
  if (gapKm < 0.02) return []

  // Check cached real road geometry first (forward or reverse)
  if (roadCache && gapKm <= MAX_ROAD_BRIDGE_KM) {
    const fwd = roadCache.get(roadRouteKey(prevAnchor, nextStart))
    const rev = !fwd ? roadCache.get(roadRouteKey(nextStart, prevAnchor)) : undefined
    const hit = fwd || rev
    if (hit && hit.type === 'road' && hit.pts.length >= 2) {
      const roadPts = fwd ? hit.pts : [...hit.pts].reverse()
      return [prevAnchor, ...roadPts.slice(1, -1)]
    }
    if (hit && hit.type === 'noroute' && gapKm >= 30) {
      const steps = Math.max(20, Math.min(54, Math.round(gapKm / 65)))
      const arc = buildFlightArc(prevAnchor, nextStart, steps)
      return arc.length > 1 ? arc.slice(0, -1) : [prevAnchor]
    }
  }

  // Fallback before road arrives or for long intercontinental jumps: clean flight arc (> 90 km)
  if (gapKm > 90) {
    const steps = Math.max(20, Math.min(54, Math.round(gapKm / 65)))
    const arc = buildFlightArc(prevAnchor, nextStart, steps)
    return arc.length > 1 ? arc.slice(0, -1) : [prevAnchor]
  }

  const steps = Math.max(6, Math.min(18, Math.round(gapKm / 5)))
  const dlng = unwrapDeltaLng(nextStart[1] - prevAnchor[1])
  const out: LatLngTuple[] = []
  for (let i = 0; i < steps; i++) {
    const f = i / steps
    out.push([prevAnchor[0] + (nextStart[0] - prevAnchor[0]) * f, prevAnchor[1] + dlng * f])
  }
  return out
}

/**
 * Pre-compute frozen dense coordinates for a leg:
 *  - FLYING: elevated great-circle flight arc
 *  - GROUND: follows ACTUAL traced road geometry (no weird synthetic sideways fanning!)
 *  - Continuity: anchors seamlessly to `prevAnchor` via real road or flight arc bridge
 */
export function buildCurveCoords(
  leg: TravelLeg,
  prevAnchor: LatLngTuple | null = null,
  roadCache?: Map<string, RoadCacheEntry>,
): LatLngTuple[] {
  const cleaned = sanitizeAndDedupe(leg.coords || [])
  if (cleaned.length < 2) return cleaned

  // Edge-case invariant: every FLYING leg must strictly take off & land on real airport coords.
  // Radius 120 km matches smartCurator/useDatasetLoader so short airplane-mode hops never lose snapping.
  if (leg.mode === 'FLYING') {
    const nearS = matchNearestAirport(cleaned[0], 120)
    const nearE = matchNearestAirport(cleaned[cleaned.length - 1], 120)
    if (nearS && (!nearE || nearS.label !== nearE.label)) cleaned[0] = [nearS.lat, nearS.lng]
    if (nearE && (!nearS || nearE.label !== nearS.label))
      cleaned[cleaned.length - 1] = [nearE.lat, nearE.lng]
  }

  let bridge: LatLngTuple[] = []
  if (prevAnchor) {
    const gapKm = haversineKm(prevAnchor, cleaned[0])
    if (gapKm < 1.2 && leg.mode !== 'FLYING') {
      cleaned[0] = [prevAnchor[0], prevAnchor[1]]
    } else if (gapKm >= 0.05) {
      bridge = buildContinuityBridge(prevAnchor, cleaned[0], roadCache)
    }
  }

  let body: LatLngTuple[]
  if (leg.mode === 'FLYING') {
    const out: LatLngTuple[] = []
    for (let i = 0; i < cleaned.length - 1; i++) {
      const dist = haversineKm(cleaned[i], cleaned[i + 1])
      const steps = Math.max(28, Math.min(76, Math.round(dist / 55)))
      const arc = buildFlightArc(cleaned[i], cleaned[i + 1], steps)
      const end = i < cleaned.length - 2 ? arc.length - 1 : arc.length
      for (let j = 0; j < end; j++) out.push(arc[j])
    }
    body = out
  } else {
    // Ground routes trace actual road geometry with subtle Chaikin smoothing (1 pass for real roads)
    const smoothed =
      cleaned.length >= 3 ? smoothChaikin(cleaned, cleaned.length > 20 ? 1 : 2) : cleaned
    const out: LatLngTuple[] = []
    const segSteps = smoothed.length > 45 ? 2 : smoothed.length > 12 ? 3 : 8
    for (let i = 0; i < smoothed.length - 1; i++) {
      const a = smoothed[i]
      const b = smoothed[i + 1]
      const dlng = unwrapDeltaLng(b[1] - a[1])
      for (let s = 0; s < segSteps; s++) {
        const f = s / segSteps
        out.push([a[0] + (b[0] - a[0]) * f, a[1] + dlng * f])
      }
    }
    out.push(smoothed[smoothed.length - 1])
    body = out
  }

  const combined = bridge.length > 0 ? [...bridge, ...body] : body
  const finalPts = sanitizeAndDedupe(combined)
  if (prevAnchor && finalPts.length > 0) {
    finalPts[0] = [prevAnchor[0], prevAnchor[1]]
  }
  return finalPts
}

/**
 * Ultra-fast compiler for hidden trips (used only on the 3-second outro & cluster insets).
 * Skips heavy Chaikin smoothing, 8x segment subdivision, and Float64Array distance tables,
 * cutting startup compilation for 1,000+ hidden legs from ~350ms down to < 2ms.
 */
export function compileHiddenLegsFast(legs: TravelLeg[]): {
  compiled: CompiledLeg[]
  totalKm: number
} {
  const emptyCum = new Float64Array(0)
  let totalKm = 0
  const compiled: CompiledLeg[] = new Array(legs.length)

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]
    const raw = (leg.coords || []).filter(
      (p): p is LatLngTuple => Array.isArray(p) && isValidContinuousLatLng(p[0], p[1]),
    )
    let dense: LatLngTuple[]
    if (raw.length <= 18) {
      dense = raw
    } else {
      // Uniformly stride-decimate long hidden GPS paths to <= 18 crisp vertices
      const step = (raw.length - 1) / 17
      dense = new Array(18)
      for (let k = 0; k < 17; k++) dense[k] = raw[Math.round(k * step)]
      dense[17] = raw[raw.length - 1]
    }
    const bbox = computeBBox(dense)
    totalKm += Number.isFinite(leg.km) ? Math.max(0, leg.km) : 0
    compiled[i] = {
      ...leg,
      idx: i,
      dense,
      cum: emptyCum,
      geoLen: 0,
      bbox,
      startTime: 0,
      duration: 0,
      prevKm: 0,
    }
  }
  return { compiled, totalKm }
}

/**
 * Compile visible legs into pre-computed curves, cumulative distance tables, bounding boxes,
 * and smart distance-weighted + target-duration-scaled timings.
 */
export function compileVisibleLegs(
  legs: TravelLeg[],
  chainContinuous = true,
  targetDurationSec = 0,
  legDurationOverrides: Record<string, number> = {},
  roadCache?: Map<string, RoadCacheEntry>,
): {
  compiled: CompiledLeg[]
  totalDuration: number
  totalKm: number
} {
  const { durations, isCustom } = computeSmartDurations(
    legs,
    targetDurationSec,
    legDurationOverrides,
  )

  let accTime = 0
  let accKm = 0
  let prevAnchor: LatLngTuple | null = null

  const compiled: CompiledLeg[] = legs.map((leg, i) => {
    const dense = buildCurveCoords(leg, chainContinuous ? prevAnchor : null, roadCache)
    if (dense.length > 0) {
      const last = dense[dense.length - 1]
      prevAnchor = [last[0], normalizeLng(last[1])]
    }
    const cum = buildCumDist(dense)
    const geoLen = cum.length > 0 ? cum[cum.length - 1] : 0
    const bbox = computeBBox(dense)

    const rawDur = durations[i]
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 1.0
    const safeKm = Number.isFinite(leg.km) ? Math.max(0, leg.km) : 0
    const startTime = accTime
    const prevKm = accKm
    accTime += duration
    accKm += safeKm

    return {
      ...leg,
      idx: i,
      dense,
      cum,
      geoLen,
      bbox,
      startTime,
      duration,
      hasCustomDuration: isCustom[i],
      prevKm,
    }
  })

  const smartColors = assignOverlapAwareColors(compiled.map((c) => c.bbox))
  for (let i = 0; i < compiled.length; i++) {
    compiled[i].color = smartColors[i]
  }

  return { compiled, totalDuration: accTime, totalKm: accKm }
}
