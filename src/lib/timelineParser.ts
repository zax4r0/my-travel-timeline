import { geoBucketKey } from './geocoder'
import { haversineKm, isValidLatLng, sanitizeAndDedupe } from './geometry'
import { curateTimelineLegs, type CuratedTimelineResult, type RawSegment } from './smartCurator'
import type { LatLngTuple } from './types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LAT_LNG_RE = /^(?:geo:)?\s*(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)\s*°?\s*$/i
const ISO_HOUR_RE = /T(\d{2}):/

function parseLatLngStr(str: unknown): LatLngTuple | null {
  if (typeof str !== 'string') return null
  const m = LAT_LNG_RE.exec(str.trim())
  if (!m) return null
  const lat = Number(m[1])
  const lng = Number(m[2])
  return isValidLatLng(lat, lng) ? [lat, lng] : null
}

function parseE7Coord(latE7: unknown, lngE7: unknown): LatLngTuple | null {
  if (
    typeof latE7 !== 'number' ||
    typeof lngE7 !== 'number' ||
    !Number.isFinite(latE7) ||
    !Number.isFinite(lngE7)
  ) {
    return null
  }
  const lat = latE7 / 1e7
  const lng = lngE7 / 1e7
  return isValidLatLng(lat, lng) ? [lat, lng] : null
}

function parseTimestamp(isoVal: unknown, msVal: unknown): { iso?: string; ms: number } {
  if (typeof isoVal === 'string' && isoVal.trim()) {
    const ms = new Date(isoVal).getTime()
    if (Number.isFinite(ms)) return { iso: isoVal.trim(), ms }
  }
  if (msVal !== undefined && msVal !== null && msVal !== '') {
    const num = typeof msVal === 'number' ? msVal : Number(msVal)
    if (Number.isFinite(num)) {
      return { iso: new Date(num).toISOString(), ms: num }
    }
  }
  return { ms: NaN }
}

function extractIsoHour(iso: string | undefined): number | undefined {
  if (!iso) return undefined
  const m = ISO_HOUR_RE.exec(iso)
  if (!m) return undefined
  const hr = Number(m[1])
  return hr >= 0 && hr <= 23 ? hr : undefined
}

function deriveMonthFromDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(date)
  if (!m) return 'Unknown'
  const monthIdx = Number(m[2]) - 1
  return monthIdx >= 0 && monthIdx < 12 ? `${MONTHS[monthIdx]} ${m[1]}` : 'Unknown'
}

function extractPlaceLabel(
  name: unknown,
  address: unknown,
  semanticType: unknown,
): string | undefined {
  if (typeof name === 'string' && name.trim()) return name.trim()
  const sem = String(semanticType || '').toUpperCase()
  if (sem.includes('HOME')) return 'Home'
  if (sem.includes('WORK')) return 'Work'
  if (typeof address === 'string' && address.trim()) {
    const parts = address
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length >= 4) return parts[parts.length - 3] || parts[0]
    if (parts.length === 3) {
      // "Street, City, Country" -> pick the middle city segment unless it's purely numeric/postcode
      return /^\d[\d\s-]*$/.test(parts[1]) ? parts[0] : parts[1]
    }
    return parts[0]
  }
  return undefined
}

interface LegacyActivitySegment {
  startLocation?: { latitudeE7?: unknown; longitudeE7?: unknown }
  endLocation?: { latitudeE7?: unknown; longitudeE7?: unknown }
  duration?: {
    startTimestamp?: unknown
    startTimestampMs?: unknown
    endTimestamp?: unknown
    endTimestampMs?: unknown
  }
  distance?: unknown
  activityType?: unknown
  simplifiedRawPath?: { points?: unknown }
  waypointPath?: { waypoints?: unknown }
}

interface LegacyPlaceLocation {
  latitudeE7?: unknown
  longitudeE7?: unknown
  name?: unknown
  address?: unknown
  semanticType?: unknown
}

interface LegacyTimelineObject {
  placeVisit?: { location?: LegacyPlaceLocation }
  activitySegment?: LegacyActivitySegment
}

interface SemanticSegment {
  startTime?: unknown
  startTimestampMs?: unknown
  endTime?: unknown
  endTimestampMs?: unknown
  visit?: {
    topCandidate?: {
      placeLocation?: { latLng?: unknown }
      semanticType?: unknown
      name?: unknown
      address?: unknown
    }
  }
  activity?: {
    start?: { latLng?: unknown }
    end?: { latLng?: unknown }
    distanceMeters?: unknown
    topCandidate?: { type?: unknown }
  }
  timelinePath?: unknown
}

function extractLegacyPathCoords(act: LegacyActivitySegment): LatLngTuple[] {
  const rawPts = act.simplifiedRawPath?.points
  if (Array.isArray(rawPts) && rawPts.length >= 2) {
    const parsed = rawPts
      .map((p: unknown) =>
        p && typeof p === 'object'
          ? parseLatLngStr((p as Record<string, unknown>).latLng) ||
            parseE7Coord((p as Record<string, unknown>).latE7, (p as Record<string, unknown>).lngE7)
          : null,
      )
      .filter((p): p is LatLngTuple => p !== null)
    if (parsed.length >= 2) return parsed
  }

  const waypoints = act.waypointPath?.waypoints
  if (Array.isArray(waypoints) && waypoints.length >= 2) {
    const parsed = waypoints
      .map((p: unknown) =>
        p && typeof p === 'object'
          ? parseE7Coord((p as Record<string, unknown>).latE7, (p as Record<string, unknown>).lngE7)
          : null,
      )
      .filter((p): p is LatLngTuple => p !== null)
    if (parsed.length >= 2) return parsed
  }

  return []
}

/**
 * Filter multipath & cell-tower zig-zag spikes inside multi-point timelinePath arrays.
 * Removes vertices that jump far off-axis and immediately snap back (sawtooth glitches).
 */
function despikePath(pts: LatLngTuple[]): LatLngTuple[] {
  if (pts.length < 3) return pts
  let current = pts
  for (let pass = 0; pass < 2; pass++) {
    const out: LatLngTuple[] = [current[0]]
    for (let i = 1; i < current.length - 1; i++) {
      const prev = out[out.length - 1]
      const curr = current[i]
      const next = current[i + 1]
      const dPrev = haversineKm(prev, curr)
      const dNext = haversineKm(curr, next)
      const dSkip = haversineKm(prev, next)
      // Drop sudden off-axis spikes & sharp sawtooth ping-pongs (> 3 km detour snapping back)
      if (dPrev > 3 && dNext > 3 && dSkip < Math.min(dPrev, dNext) * 0.45) continue
      out.push(curr)
    }
    out.push(current[current.length - 1])
    current = out
    if (current.length < 3) break
  }
  return current
}

/**
 * Client-side Google Maps Timeline.json parser (`semanticSegments` & legacy `timelineObjects`).
 *
 * Pipeline:
 *  1. Extract embedded visits (`placeVisit`, `INFERRED_HOME`, `INFERRED_WORK`).
 *  2. Sanitize coords, filter stationary jitter (< 50 m), and reject GPS teleport spikes (> 1,200 km/h).
 *  3. Run `curateTimelineLegs()` to merge overlapping paths, match airports/cities in 0ms,
 *     auto-select nice headline trips ON, and auto-hide daily commutes & short local errands.
 */
export function parseTimelineJSON(json: Record<string, unknown>): CuratedTimelineResult {
  const rawSegments: RawSegment[] = []
  const embeddedPlaces = new Map<string, string>()
  let explicitHome: LatLngTuple | null = null
  let explicitWork: LatLngTuple | null = null
  let skippedSpikes = 0

  const pushRaw = (
    id: string,
    startInfo: { iso?: string; ms: number },
    endInfo: { iso?: string; ms: number },
    coords: LatLngTuple[],
    kmHint: number,
    rawType: string,
    isPathOnly: boolean,
    hintStart?: string,
    hintEnd?: string,
  ) => {
    const clean = sanitizeAndDedupe(coords)
    if (clean.length < 2) return

    let km = Number.isFinite(kmHint) && kmHint > 0 ? kmHint : 0
    if (km <= 0) {
      for (let i = 1; i < clean.length; i++) km += haversineKm(clean[i - 1], clean[i])
    }
    if (km < 0.05) return

    const startMs = startInfo.ms
    const endMs = endInfo.ms
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const hrs = (endMs - startMs) / 3600000
      if (hrs > 0.001 && km / hrs > 1200) {
        skippedSpikes++
        return
      }
    }

    const date = Number.isFinite(startMs) && startInfo.iso ? startInfo.iso.slice(0, 10) : 'Unknown'
    const month = deriveMonthFromDate(date)

    const sKey = geoBucketKey(clean[0])
    const eKey = geoBucketKey(clean[clean.length - 1])

    rawSegments.push({
      id,
      startMs,
      endMs,
      localHour: extractIsoHour(startInfo.iso),
      endLocalHour: extractIsoHour(endInfo.iso),
      date,
      month,
      coords: clean,
      km,
      rawType,
      isPathOnly,
      hintStart: hintStart || embeddedPlaces.get(sKey),
      hintEnd: hintEnd || embeddedPlaces.get(eKey),
    })
  }

  if (Array.isArray(json.semanticSegments)) {
    const segs = json.semanticSegments as SemanticSegment[]
    for (const seg of segs) {
      if (!seg?.visit) continue
      const coord = parseLatLngStr(seg.visit.topCandidate?.placeLocation?.latLng)
      const semType = String(seg.visit.topCandidate?.semanticType || '').toUpperCase()
      if (coord && semType.includes('HOME')) explicitHome = coord
      if (coord && semType.includes('WORK')) explicitWork = coord
      const place = extractPlaceLabel(
        seg.visit.topCandidate?.name,
        seg.visit.topCandidate?.address,
        seg.visit.topCandidate?.semanticType,
      )
      if (coord && place) embeddedPlaces.set(geoBucketKey(coord), place)
    }

    segs.forEach((seg, i) => {
      if (!seg || typeof seg !== 'object') return
      const startInfo = parseTimestamp(seg.startTime, seg.startTimestampMs)
      const endInfo = parseTimestamp(seg.endTime, seg.endTimestampMs)
      if (seg.activity) {
        const s = parseLatLngStr(seg.activity.start?.latLng)
        const e = parseLatLngStr(seg.activity.end?.latLng)
        if (s && e) {
          pushRaw(
            `up-a-${i}`,
            startInfo,
            endInfo,
            [s, e],
            Number(seg.activity.distanceMeters || 0) / 1000,
            String(seg.activity.topCandidate?.type || ''),
            false,
          )
        }
      } else if (Array.isArray(seg.timelinePath) && seg.timelinePath.length >= 2) {
        const rawPts = seg.timelinePath
          .map((x: unknown) =>
            x && typeof x === 'object'
              ? parseLatLngStr((x as Record<string, unknown>).point)
              : null,
          )
          .filter((p): p is LatLngTuple => p !== null)
        pushRaw(`up-p-${i}`, startInfo, endInfo, despikePath(rawPts), 0, '', true)
      }
    })
  } else if (Array.isArray(json.timelineObjects)) {
    const objs = json.timelineObjects as LegacyTimelineObject[]
    for (const obj of objs) {
      const loc = obj?.placeVisit?.location
      if (!loc) continue
      const coord = parseE7Coord(loc.latitudeE7, loc.longitudeE7)
      if (!coord) continue
      const semType = String(loc.semanticType || '').toUpperCase()
      if (semType.includes('HOME')) explicitHome = coord
      if (semType.includes('WORK')) explicitWork = coord
      const place = extractPlaceLabel(loc.name, loc.address, loc.semanticType)
      if (place) embeddedPlaces.set(geoBucketKey(coord), place)
    }

    objs.forEach((obj, i) => {
      const act = obj?.activitySegment
      if (!act?.startLocation || !act?.endLocation) return
      const s = parseE7Coord(act.startLocation.latitudeE7, act.startLocation.longitudeE7)
      const e = parseE7Coord(act.endLocation.latitudeE7, act.endLocation.longitudeE7)
      if (!s || !e) return

      const pathPts = extractLegacyPathCoords(act)
      const coords: LatLngTuple[] = pathPts.length >= 2 ? [s, ...pathPts, e] : [s, e]

      const startInfo = parseTimestamp(act.duration?.startTimestamp, act.duration?.startTimestampMs)
      const endInfo = parseTimestamp(act.duration?.endTimestamp, act.duration?.endTimestampMs)

      const prevVisit = objs[i - 1]?.placeVisit?.location
      const nextVisit = objs[i + 1]?.placeVisit?.location
      pushRaw(
        `up-o-${i}`,
        startInfo,
        endInfo,
        despikePath(coords),
        Number(act.distance || 0) / 1000,
        String(act.activityType || ''),
        false,
        prevVisit
          ? extractPlaceLabel(prevVisit.name, prevVisit.address, prevVisit.semanticType)
          : undefined,
        nextVisit
          ? extractPlaceLabel(nextVisit.name, nextVisit.address, nextVisit.semanticType)
          : undefined,
      )
    })
  } else if (Array.isArray(json.locations)) {
    throw new Error(
      'Records.json contains raw GPS pings rather than trip segments. Please export Google Maps Timeline.json (on-device export) or a Semantic Location History file.',
    )
  } else {
    throw new Error('Unsupported format. Upload Google Maps Timeline.json')
  }

  return curateTimelineLegs(rawSegments, explicitHome, explicitWork, skippedSpikes)
}
