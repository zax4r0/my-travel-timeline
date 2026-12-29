import { NEON_COLORS } from './data'
import { formatLegLabel } from './geocoder'
import { haversineKm } from './geometry'
import { matchGazetteer, matchNearestAirport } from './placeGazetteer'
import type { LatLngTuple, TransportType, TravelLeg, TravelMode } from './types'

export interface RawSegment {
  id: string
  startMs: number
  endMs: number
  date: string
  month: string
  coords: LatLngTuple[]
  km: number
  rawType: string
  isPathOnly: boolean
  hintStart?: string
  hintEnd?: string
}

export interface CuratedTimelineResult {
  legs: TravelLeg[]
  defaultAutoHidePatterns: Record<string, boolean>
  skippedSpikes: number
}

function resolveTransport(
  rawType: string,
  km: number,
  startMs: number,
  endMs: number,
  bothAirports: boolean,
): { mode: TravelMode; transport: TransportType; prefix: string; isMicroWalk: boolean } {
  const u = rawType.toUpperCase()
  const durHrs = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? (endMs - startMs) / 3600000 : NaN
  const impliedKmh = Number.isFinite(durHrs) && durHrs > 0.08 ? km / durHrs : NaN
  const isFlight =
    u.includes('FLY') ||
    (bothAirports && km > 60) ||
    (Number.isFinite(impliedKmh) && impliedKmh > 230 && km > 80) ||
    (!Number.isFinite(impliedKmh) && km > 1500)

  if (isFlight) return { mode: 'FLYING', transport: 'flight', prefix: 'Flight', isMicroWalk: false }
  if (u.includes('BUS')) {
    const hr = Number.isFinite(startMs) ? new Date(startMs).getHours() : 12
    return { mode: 'GROUND', transport: 'bus', prefix: km >= 180 && (hr >= 19 || hr <= 6) ? 'Sleeper Bus' : 'Bus', isMicroWalk: false }
  }
  if (u.includes('TRAIN') || u.includes('SUBWAY') || u.includes('TRAM') || u.includes('RAIL')) return { mode: 'GROUND', transport: 'train', prefix: 'Train', isMicroWalk: false }
  if (u.includes('FERRY') || u.includes('BOAT') || u.includes('SAIL')) return { mode: 'GROUND', transport: 'ferry', prefix: 'Ferry', isMicroWalk: false }
  if (u.includes('MOTORCYCL')) return { mode: 'GROUND', transport: 'motorcycle', prefix: 'Ride', isMicroWalk: false }
  if (u.includes('CYCL')) return { mode: 'GROUND', transport: 'bike', prefix: 'Cycle', isMicroWalk: km < 10 }
  if (u.includes('RUN')) return { mode: 'GROUND', transport: 'run', prefix: 'Run', isMicroWalk: km < 8 }
  if (u.includes('WALK')) return { mode: 'GROUND', transport: 'walk', prefix: 'Walk', isMicroWalk: km < 8 }
  return { mode: 'GROUND', transport: 'car', prefix: 'Drive', isMicroWalk: false }
}

/**
 * Deduplicate overlapping `timelinePath` and `activity` segments and remove
 * near-duplicate back-to-back segments. Splices rich GPS curves into activities.
 */
export function mergeOverlappingSegments(raw: RawSegment[]): RawSegment[] {
  const activities = raw.filter((s) => !s.isPathOnly)
  const paths = raw.filter((s) => s.isPathOnly)
  const absorbedPaths = new Set<string>()

  for (const act of activities) {
    if (!Number.isFinite(act.startMs) || !Number.isFinite(act.endMs)) continue
    for (const p of paths) {
      if (absorbedPaths.has(p.id) || !Number.isFinite(p.startMs) || !Number.isFinite(p.endMs)) {
        continue
      }
      const overlap = Math.min(act.endMs, p.endMs) - Math.max(act.startMs, p.startMs)
      const minDur = Math.max(60000, Math.min(act.endMs - act.startMs, p.endMs - p.startMs))
      if (overlap > minDur * 0.45) {
        if (p.coords.length > act.coords.length) act.coords = p.coords
        absorbedPaths.add(p.id)
      }
    }
  }

  const combined = [...activities, ...paths.filter((p) => !absorbedPaths.has(p.id))].sort((a, b) =>
    a.date !== b.date ? a.date.localeCompare(b.date) : a.startMs - b.startMs,
  )

  // Drop exact/near-duplicate adjacent segments within 2 min & 0.5 km
  const deduped: RawSegment[] = []
  for (const seg of combined) {
    const prev = deduped[deduped.length - 1]
    if (
      prev &&
      Number.isFinite(seg.startMs) &&
      Number.isFinite(prev.startMs) &&
      Math.abs(seg.startMs - prev.startMs) < 120000 &&
      haversineKm(seg.coords[0], prev.coords[0]) < 0.5 &&
      haversineKm(seg.coords[seg.coords.length - 1], prev.coords[prev.coords.length - 1]) < 0.5
    ) {
      if (seg.coords.length > prev.coords.length) deduped[deduped.length - 1] = seg
      continue
    }
    deduped.push(seg)
  }
  return deduped
}

/** Infer Home & Work anchors from explicit semantic types or top recurring hubs. */
function inferHomeWorkAnchors(
  segs: RawSegment[],
  explicitHome: LatLngTuple | null,
  explicitWork: LatLngTuple | null,
): { home: LatLngTuple | null; work: LatLngTuple | null } {
  let home = explicitHome
  let work = explicitWork
  if (home && work) return { home, work }

  const hubs = new Map<string, { coord: LatLngTuple; count: number; night: number; day: number }>()
  const addPoint = (c: LatLngTuple, ms: number) => {
    const key = `${(Math.round(c[0] * 100) / 100).toFixed(2)},${(Math.round(c[1] * 100) / 100).toFixed(2)}`
    let entry = hubs.get(key)
    if (!entry) {
      entry = { coord: c, count: 0, night: 0, day: 0 }
      hubs.set(key, entry)
    }
    entry.count++
    if (Number.isFinite(ms)) {
      const hr = new Date(ms).getHours()
      if (hr >= 20 || hr <= 7) entry.night++
      else if (hr >= 9 && hr <= 18) entry.day++
    }
  }

  for (const s of segs) {
    if (s.km < 30) {
      addPoint(s.coords[0], s.startMs)
      addPoint(s.coords[s.coords.length - 1], s.endMs)
    }
  }

  const ranked = Array.from(hubs.values()).sort((a, b) => b.count - a.count)
  if (!home && ranked.length > 0 && ranked[0].count >= 4) home = ranked[0].coord
  if (!work && ranked.length > 1) {
    const candidate = ranked.find(
      (r) => r.count >= 4 && (!home || haversineKm(r.coord, home) >= 1.2),
    )
    if (candidate) work = candidate.coord
  }
  return { home, work }
}

/**
 * Super-Smart Timeline Curation Algorithm:
 *  1. Merges overlapping GPS paths into activities & removes duplicate segments.
 *  2. Auto-infers Home/Work & auto-hides daily commutes (`commute-hw`).
 *  3. Detects & auto-hides **closed loops & round-trips** using displacement ratio
 *     (`crowFliesKm < 2.5 km` or `crowFliesKm / pathKm < 0.28` for ground trips < 90 km).
 *  4. Detects & auto-hides **multi-hop destination local loops** (2+ short ground hops < 35 km
 *     clustered inside the same ~25 km region, e.g., North Goa coastal drives).
 *  5. Detects & auto-hides **repeated short ping-pong corridors** (3+ repeats < 55 km).
 *  6. Auto-hides micro-walks/cycles and short local errands (< 18 km).
 *  7. ALWAYS preserves headline trips ON: flights, inter-city buses/trains/drives, and
 *     airport transfers on flight days!
 */
export function curateTimelineLegs(
  rawSegments: RawSegment[],
  explicitHome: LatLngTuple | null,
  explicitWork: LatLngTuple | null,
  skippedSpikes: number,
): CuratedTimelineResult {
  const merged = mergeOverlappingSegments(rawSegments)
  const { home, work } = inferHomeWorkAnchors(merged, explicitHome, explicitWork)

  // Track flight dates so airport transfers stay ON as headline legs
  const flightDates = new Set<string>()
  // Track regional cluster density for short ground hops to spot multi-hop destination loops
  const regionHopCounts = new Map<string, number>()
  // Track short bidirectional corridor repeat counts to catch ping-pong loops
  const shortCorridorCounts = new Map<string, number>()

  const corridorKeyOf = (a: LatLngTuple, b: LatLngTuple): string => {
    const r = (v: number) => (Math.round(v * 25) / 25).toFixed(2)
    const p1 = `${r(a[0])},${r(a[1])}`
    const p2 = `${r(b[0])},${r(b[1])}`
    return p1 < p2 ? `${p1}|${p2}` : `${p2}|${p1}`
  }

  const regionKeyOf = (pt: LatLngTuple): string =>
    `${(Math.round(pt[0] * 4) / 4).toFixed(2)},${(Math.round(pt[1] * 4) / 4).toFixed(2)}`

  for (const s of merged) {
    const sg = matchGazetteer(s.coords[0])
    const eg = matchGazetteer(s.coords[s.coords.length - 1])
    const { mode } = resolveTransport(
      s.rawType,
      s.km,
      s.startMs,
      s.endMs,
      Boolean(sg?.isAirport && eg?.isAirport),
    )
    if (mode === 'FLYING') {
      flightDates.add(s.date)
      continue
    }
    if (s.km < 38) {
      const rk = regionKeyOf(s.coords[0])
      regionHopCounts.set(rk, (regionHopCounts.get(rk) || 0) + 1)
    }
    if (s.km < 55) {
      const ck = corridorKeyOf(s.coords[0], s.coords[s.coords.length - 1])
      shortCorridorCounts.set(ck, (shortCorridorCounts.get(ck) || 0) + 1)
    }
  }

  const defaultAutoHidePatterns: Record<string, boolean> = {}
  let neonIdx = 0

  const isNearFlightDate = (dateStr: string): boolean => {
    if (flightDates.has(dateStr)) return true
    const ms = Date.parse(`${dateStr}T12:00:00Z`)
    if (!Number.isFinite(ms)) return false
    const prev = new Date(ms - 86_400_000).toISOString().slice(0, 10)
    const next = new Date(ms + 86_400_000).toISOString().slice(0, 10)
    return flightDates.has(prev) || flightDates.has(next)
  }

  const legs: TravelLeg[] = []
  for (let segIdx = 0; segIdx < merged.length; segIdx++) {
    const seg = merged[segIdx]
    let coords = seg.coords
    let startPt = coords[0]
    let endPt = coords[coords.length - 1]
    const startGaz = matchGazetteer(startPt)
    const endGaz = matchGazetteer(endPt)
    const { mode, transport, prefix, isMicroWalk } = resolveTransport(
      seg.rawType,
      seg.km,
      seg.startMs,
      seg.endMs,
      Boolean(startGaz?.isAirport && endGaz?.isAirport),
    )

    // Always snap FLYING legs cleanly Airport -> Airport; recover missing departure on airplane-mode loops
    let snappedStartAirport = startGaz?.isAirport ? startGaz : null
    let snappedEndAirport = endGaz?.isAirport ? endGaz : null
    let legKm = seg.km
    if (mode === 'FLYING') {
      if (legKm > 80 && haversineKm(startPt, endPt) < legKm * 0.25) {
        const minGap = Math.max(80, legKm * 0.35)
        for (let j = legs.length - 1; j >= 0; j--) {
          const prevEnd = legs[j].coords[legs[j].coords.length - 1]
          if (prevEnd && haversineKm(prevEnd, endPt) >= minGap) {
            startPt = prevEnd
            snappedStartAirport = null
            break
          }
        }
      }
      const nearS = snappedStartAirport ?? matchNearestAirport(startPt, 120)
      const nearE = snappedEndAirport ?? matchNearestAirport(endPt, 120)
      if (nearS && (!nearE || nearS.label !== nearE.label)) {
        snappedStartAirport = nearS
        startPt = [nearS.lat, nearS.lng]
      }
      if (nearE && (!snappedStartAirport || nearE.label !== snappedStartAirport.label)) {
        snappedEndAirport = nearE
        endPt = [nearE.lat, nearE.lng]
      }
      coords = [startPt, endPt]
      const airKm = Math.round(haversineKm(startPt, endPt))
      if (airKm > 20) legKm = airKm
    }

    const nearHomeStart = home !== null && haversineKm(startPt, home) <= 1.2
    const nearHomeEnd = home !== null && haversineKm(endPt, home) <= 1.2
    const nearWorkStart = work !== null && haversineKm(startPt, work) <= 1.2
    const nearWorkEnd = work !== null && haversineKm(endPt, work) <= 1.2

    const crowFliesKm = haversineKm(startPt, endPt)
    const displacementRatio = legKm > 0.5 ? crowFliesKm / legKm : 1

    const isAirportTransfer =
      mode === 'GROUND' &&
      legKm < 110 &&
      (startGaz?.isAirport || endGaz?.isAirport) &&
      isNearFlightDate(seg.date)

    const isCommute =
      mode === 'GROUND' &&
      seg.km < 35 &&
      ((nearHomeStart && nearWorkEnd) || (nearWorkStart && nearHomeEnd))

    // Closed loop / round-trip (starts & ends nearby OR drives in a loop with low straightness)
    const isClosedLoop =
      mode === 'GROUND' &&
      !isAirportTransfer &&
      seg.km < 90 &&
      (crowFliesKm < 2.5 || (seg.km >= 3 && displacementRatio < 0.28))

    // Multi-hop local loop cluster in a visited region (e.g., 3+ short hops in Goa)
    const regionKey = regionKeyOf(startPt)
    const isAwayFromHome = !home || haversineKm(startPt, home) > 35
    const isDestinationLoop =
      mode === 'GROUND' &&
      !isAirportTransfer &&
      !isCommute &&
      isAwayFromHome &&
      seg.km < 35 &&
      crowFliesKm < 22 &&
      (regionHopCounts.get(regionKey) || 0) >= 2

    // Repeated ping-pong shuttle on a short corridor (3+ repeats < 55 km)
    const isShortPingPong =
      mode === 'GROUND' &&
      !isAirportTransfer &&
      !isCommute &&
      seg.km < 55 &&
      (shortCorridorCounts.get(corridorKeyOf(startPt, endPt)) || 0) >= 3

    const isShortLocal =
      mode === 'GROUND' &&
      !isCommute &&
      !isAirportTransfer &&
      !isClosedLoop &&
      !isDestinationLoop &&
      !isShortPingPong &&
      (isMicroWalk || seg.km < 18)

    const resolveEndpoint = (hint: string | undefined, gaz: ReturnType<typeof matchGazetteer>, nearHome: boolean, nearWork: boolean): string | undefined =>
      gaz?.isAirport ? gaz.label : hint || (nearHome ? 'Home' : nearWork ? 'Work' : gaz?.label)

    const startName = resolveEndpoint(seg.hintStart, snappedStartAirport ?? startGaz, nearHomeStart, nearWorkStart)
    const endName = resolveEndpoint(seg.hintEnd, snappedEndAirport ?? endGaz, nearHomeEnd, nearWorkEnd)

    let finalPrefix = prefix
    let patternHint: string | undefined
    let patternLabel: string | undefined

    if (isCommute) {
      finalPrefix = 'Commute'
      patternHint = 'commute-hw'
      patternLabel = 'Home ⇄ Work Commutes'
      defaultAutoHidePatterns[patternHint] = true
    } else if (isClosedLoop) {
      finalPrefix = 'Loop'
      patternHint = 'closed-loops'
      patternLabel = 'Closed Loops & Round-Trips'
      defaultAutoHidePatterns[patternHint] = true
    } else if (isDestinationLoop) {
      const regionCity = startGaz?.city || endGaz?.city || 'Local'
      finalPrefix = `${regionCity} Loop`
      patternHint = `dest-loops-${regionCity.toLowerCase().replace(/\s+/g, '-')}`
      patternLabel = `${regionCity} Local Loops`
      defaultAutoHidePatterns[patternHint] = true
    } else if (isShortPingPong) {
      patternHint = `pingpong-${corridorKeyOf(startPt, endPt)}`
      patternLabel =
        startName && endName ? `Repeated Shuttle: ${startName} ⇄ ${endName}` : 'Repeated Short Shuttles'
      defaultAutoHidePatterns[patternHint] = true
    } else if (isMicroWalk) {
      patternHint = 'micro-walks'
      patternLabel = 'Short Walks & Cycles'
      defaultAutoHidePatterns[patternHint] = true
    } else if (isShortLocal) {
      patternHint = 'local-short'
      patternLabel = 'Short Local Rides (< 18 km)'
      defaultAutoHidePatterns[patternHint] = true
    }

    const isAutoHidden = patternHint !== undefined
    const color = isAutoHidden ? '#64748b' : NEON_COLORS[neonIdx++ % NEON_COLORS.length]

    const fallbackStart = `${startPt[0].toFixed(2)}°, ${startPt[1].toFixed(2)}°`
    const fallbackEnd = `${endPt[0].toFixed(2)}°, ${endPt[1].toFixed(2)}°`
    const label =
      startName || endName
        ? formatLegLabel(finalPrefix, startName || fallbackStart, endName || fallbackEnd)
        : `${finalPrefix}: ${fallbackStart} → ${fallbackEnd}`

    legs.push({
      id: seg.id,
      date: seg.date,
      month: seg.month,
      startMs: Number.isFinite(seg.startMs) ? seg.startMs : undefined,
      endMs: Number.isFinite(seg.endMs) ? seg.endMs : undefined,
      startHour: Number.isFinite(seg.startMs) ? new Date(seg.startMs).getHours() : undefined,
      label,
      activityPrefix: finalPrefix,
      coords,
      km: legKm,
      source: 'GPS',
      mode,
      transport,
      cityStart: startName,
      cityEnd: endName,
      color,
      patternHint,
      patternLabel,
    })
  }

  return { legs, defaultAutoHidePatterns, skippedSpikes }
}
