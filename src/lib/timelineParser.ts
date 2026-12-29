import { geoBucketKey } from './geocoder'
import { haversineKm, isValidLatLng, sanitizeAndDedupe } from './geometry'
import { curateTimelineLegs, type CuratedTimelineResult, type RawSegment } from './smartCurator'
import type { LatLngTuple } from './types'

function parseLatLngStr(str: unknown): LatLngTuple | null {
  if (typeof str !== 'string') return null
  const parts = str
    .replace(/°/g, '')
    .trim()
    .split(',')
    .map((s) => parseFloat(s.trim()))
  return parts.length === 2 && isValidLatLng(parts[0], parts[1])
    ? [parts[0], parts[1]]
    : null
}

function extractPlaceLabel(name: unknown, address: unknown, semanticType: unknown): string | undefined {
  if (typeof name === 'string' && name.trim()) return name.trim()
  const sem = String(semanticType || '').toUpperCase()
  if (sem.includes('HOME')) return 'Home'
  if (sem.includes('WORK')) return 'Work'
  if (typeof address === 'string' && address.trim()) {
    const parts = address
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length >= 2) return parts[parts.length - 3] || parts[0]
    return parts[0]
  }
  return undefined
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
    startIso: string | undefined,
    endIso: string | undefined,
    coords: LatLngTuple[],
    kmHint: number,
    rawType: string,
    isPathOnly: boolean,
    hintStart?: string,
    hintEnd?: string,
  ) => {
    const clean = sanitizeAndDedupe(coords)
    if (clean.length < 2) return

    let km = kmHint > 0 ? kmHint : 0
    if (km <= 0) {
      for (let i = 1; i < clean.length; i++) km += haversineKm(clean[i - 1], clean[i])
    }
    if (km < 0.05) return

    const startMs = startIso ? new Date(startIso).getTime() : NaN
    const endMs = endIso ? new Date(endIso).getTime() : NaN
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const hrs = (endMs - startMs) / 3600000
      if (hrs > 0.001 && km / hrs > 1200) {
        skippedSpikes++
        return
      }
    }

    const date = Number.isFinite(startMs) && startIso ? startIso.slice(0, 10) : 'Unknown'
    const month = Number.isFinite(startMs)
      ? new Date(startMs).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
      : 'Unknown'

    const sKey = geoBucketKey(clean[0])
    const eKey = geoBucketKey(clean[clean.length - 1])

    rawSegments.push({
      id,
      startMs,
      endMs,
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
    const segs = json.semanticSegments as Array<Record<string, any>>
    for (const seg of segs) {
      if (!seg.visit) continue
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
      if (seg.activity) {
        const s = parseLatLngStr(seg.activity.start?.latLng)
        const e = parseLatLngStr(seg.activity.end?.latLng)
        if (s && e) {
          pushRaw(
            `up-a-${i}`,
            seg.startTime,
            seg.endTime,
            [s, e],
            Number(seg.activity.distanceMeters || 0) / 1000,
            String(seg.activity.topCandidate?.type || ''),
            false,
          )
        }
      } else if (Array.isArray(seg.timelinePath) && seg.timelinePath.length >= 2) {
        const rawPts = seg.timelinePath
          .map((x: Record<string, unknown>) => parseLatLngStr(x.point))
          .filter((p): p is LatLngTuple => p !== null)
        pushRaw(`up-p-${i}`, seg.startTime, seg.endTime, despikePath(rawPts), 0, '', true)
      }
    })
  } else if (Array.isArray(json.timelineObjects)) {
    const objs = json.timelineObjects as Array<Record<string, any>>
    for (const obj of objs) {
      const loc = obj.placeVisit?.location
      if (!loc || typeof loc.latitudeE7 !== 'number' || typeof loc.longitudeE7 !== 'number') continue
      const coord: LatLngTuple = [loc.latitudeE7 / 1e7, loc.longitudeE7 / 1e7]
      const semType = String(loc.semanticType || '').toUpperCase()
      if (semType.includes('HOME')) explicitHome = coord
      if (semType.includes('WORK')) explicitWork = coord
      const place = extractPlaceLabel(loc.name, loc.address, loc.semanticType)
      if (place) embeddedPlaces.set(geoBucketKey(coord), place)
    }

    objs.forEach((obj, i) => {
      const act = obj.activitySegment
      if (!act?.startLocation || !act?.endLocation) return
      const s: LatLngTuple = [act.startLocation.latitudeE7 / 1e7, act.startLocation.longitudeE7 / 1e7]
      const e: LatLngTuple = [act.endLocation.latitudeE7 / 1e7, act.endLocation.longitudeE7 / 1e7]
      const prevVisit = objs[i - 1]?.placeVisit?.location
      const nextVisit = objs[i + 1]?.placeVisit?.location
      pushRaw(
        `up-o-${i}`,
        act.duration?.startTimestamp,
        act.duration?.endTimestamp,
        [s, e],
        Number(act.distance || 0) / 1000,
        String(act.activityType || ''),
        false,
        prevVisit ? extractPlaceLabel(prevVisit.name, prevVisit.address, prevVisit.semanticType) : undefined,
        nextVisit ? extractPlaceLabel(nextVisit.name, nextVisit.address, nextVisit.semanticType) : undefined,
      )
    })
  } else {
    throw new Error('Unsupported format. Upload Google Maps Timeline.json')
  }

  return curateTimelineLegs(rawSegments, explicitHome, explicitWork, skippedSpikes)
}
