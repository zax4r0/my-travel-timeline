import { haversineKm, isValidLatLng } from './geometry'
import type { LatLngTuple, TravelLeg } from './types'

const ROAD_CACHE_KEY = 'travelTimeline_roadCache_v2'
const CONCURRENCY = 3
const MAX_VERTS = 110

export type RoadCacheEntry = { type: 'road'; pts: LatLngTuple[] } | { type: 'noroute' }

/** Round a coordinate pair to ~1.1 km grid so repeated trips share 1 cached highway path. */
export function roadRouteKey(a: LatLngTuple, b: LatLngTuple): string {
  const r = (v: number) => (Math.round(v * 100) / 100).toFixed(2)
  return `${r(a[0])},${r(a[1])}|${r(b[0])},${r(b[1])}`
}

function downsampleRoad(pts: LatLngTuple[], maxPts = MAX_VERTS): LatLngTuple[] {
  if (pts.length <= maxPts) return pts
  const out: LatLngTuple[] = [pts[0]]
  const step = (pts.length - 1) / (maxPts - 1)
  for (let i = 1; i < maxPts - 1; i++) {
    out.push(pts[Math.round(i * step)])
  }
  out.push(pts[pts.length - 1])
  return out
}

export function loadRoadCache(): Map<string, RoadCacheEntry> {
  const map = new Map<string, RoadCacheEntry>()
  if (typeof window === 'undefined') return map
  try {
    const raw = window.localStorage.getItem(ROAD_CACHE_KEY)
    if (!raw) return map
    const parsed = JSON.parse(raw) as Record<string, RoadCacheEntry>
    for (const [k, v] of Object.entries(parsed)) {
      if (v && (v.type === 'noroute' || (v.type === 'road' && Array.isArray(v.pts) && v.pts.length >= 2))) {
        map.set(k, v)
      }
    }
  } catch {
    // Ignore storage errors
  }
  return map
}

function saveRoadCache(cache: Map<string, RoadCacheEntry>): void {
  if (typeof window === 'undefined') return
  try {
    const obj: Record<string, RoadCacheEntry> = {}
    let count = 0
    for (const [k, v] of cache.entries()) {
      obj[k] = v
      if (++count >= 180) break
    }
    window.localStorage.setItem(ROAD_CACHE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore quota errors
  }
}

/**
 * Sample up to 6 clean anchor waypoints from a sparse GPS track so OSRM follows
 * the actual corridor taken while filling in all missing road geometry between pings.
 */
function pickWaypoints(coords: LatLngTuple[]): LatLngTuple[] {
  if (coords.length <= 2) return coords
  if (coords.length <= 6) return coords
  const out: LatLngTuple[] = [coords[0]]
  const step = (coords.length - 1) / 5
  for (let i = 1; i < 5; i++) {
    const candidate = coords[Math.round(i * step)]
    if (haversineKm(out[out.length - 1], candidate) >= 2.0) {
      out.push(candidate)
    }
  }
  out.push(coords[coords.length - 1])
  return out
}

/**
 * Fetch actual driving highway/road geometry from OSRM (CORS-enabled, no API key).
 * Returns `{ type: 'noroute' }` when no land road exists (e.g., across open ocean)
 * so the renderer can use a clean airplane arc instead of a straight line!
 */
async function fetchOsrmRoad(
  waypoints: LatLngTuple[],
  signal: AbortSignal,
): Promise<RoadCacheEntry | null> {
  if (waypoints.length < 2) return null
  try {
    const coordStr = waypoints.map((p) => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(';')
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson`
    const res = await fetch(url, { signal })
    if (!res.ok) {
      if (res.status === 400) return { type: 'noroute' }
      return null
    }
    const data = (await res.json()) as {
      code?: string
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>
    }
    if (data.code === 'NoRoute' || data.code === 'NoSegment') {
      return { type: 'noroute' }
    }
    const rawCoords = data.routes?.[0]?.geometry?.coordinates
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) return null

    const latLngs: LatLngTuple[] = []
    for (let i = 0; i < rawCoords.length; i++) {
      const [lng, lat] = rawCoords[i]
      if (isValidLatLng(lat, lng)) latLngs.push([lat, lng])
    }
    if (latLngs.length < 2) return null
    return { type: 'road', pts: downsampleRoad(latLngs) }
  } catch {
    return null
  }
}

/** True if a ground leg has sparse straight-line gaps (> 2.5 km between consecutive points). */
function hasSparseRoadGaps(leg: TravelLeg): boolean {
  if (leg.mode !== 'GROUND') return false
  const pts = leg.coords
  if (pts.length < 2) return false
  const crow = haversineKm(pts[0], pts[pts.length - 1])
  if (crow < 1.0 || crow > 2200) return false
  if (pts.length <= 5) return true
  let maxGap = 0
  for (let i = 1; i < pts.length; i++) {
    const g = haversineKm(pts[i - 1], pts[i])
    if (g > maxGap) maxGap = g
  }
  return maxGap > 2.5
}

/** Apply cached OSRM road paths to matching sparse ground legs (or upgrade NoRoute ocean jumps to FLYING). */
function applyCachedRoads(legs: TravelLeg[], cache: Map<string, RoadCacheEntry>): TravelLeg[] {
  let changed = false
  const next = legs.map((leg) => {
    if (!hasSparseRoadGaps(leg)) return leg
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    const fwd = cache.get(roadRouteKey(s, e))
    const rev = !fwd ? cache.get(roadRouteKey(e, s)) : undefined
    const hit = fwd || rev
    if (!hit) return leg

    if (hit.type === 'noroute') {
      if (leg.km > 80) {
        changed = true
        return { ...leg, mode: 'FLYING' as const, activityPrefix: 'Flight' }
      }
      return leg
    }

    const roadPts = fwd ? hit.pts : [...hit.pts].reverse()
    changed = true
    return { ...leg, coords: [s, ...roadPts.slice(1, -1), e] }
  })
  return changed ? next : legs
}

/**
 * Smart Road-Tracing Engine:
 *  1. Traces actual highway/road geometry for EVERY sparse ground leg (even 8–15 pt GPS tracks with gaps).
 *  2. Also traces actual roads for missing continuity bridges between consecutive headline legs
 *     so there are ZERO straight-line jumps across land.
 *  3. If no road exists (e.g., sea crossing), upgrades long jumps to clean airplane arcs.
 */
export async function enrichGroundLegsWithRoads(
  initialLegs: TravelLeg[],
  onApply: (updater: (current: TravelLeg[]) => TravelLeg[]) => void,
  onBridgeCacheUpdate: (cache: Map<string, RoadCacheEntry>) => void,
  signal: AbortSignal,
): Promise<void> {
  const cache = loadRoadCache()
  const priorityTasks = new Map<string, LatLngTuple[]>()
  const secondaryTasks = new Map<string, LatLngTuple[]>()
  let hasCachedHit = false

  const enqueueRoute = (waypoints: LatLngTuple[], isPriority: boolean) => {
    const s = waypoints[0]
    const e = waypoints[waypoints.length - 1]
    const fwdKey = roadRouteKey(s, e)
    const revKey = roadRouteKey(e, s)
    if (cache.has(fwdKey) || cache.has(revKey)) {
      hasCachedHit = true
      return
    }
    if (isPriority) {
      if (!priorityTasks.has(revKey)) priorityTasks.set(fwdKey, waypoints)
      secondaryTasks.delete(fwdKey)
      secondaryTasks.delete(revKey)
    } else if (
      !priorityTasks.has(fwdKey) &&
      !priorityTasks.has(revKey) &&
      !secondaryTasks.has(revKey)
    ) {
      secondaryTasks.set(fwdKey, waypoints)
    }
  }

  // 1. Queue all sparse ground legs (headline legs first!)
  const headlines: TravelLeg[] = []
  for (const leg of initialLegs) {
    const isHeadline = !leg.patternHint
    if (isHeadline) headlines.push(leg)
    if (hasSparseRoadGaps(leg)) {
      enqueueRoute(pickWaypoints(leg.coords), isHeadline)
    }
  }

  // 2. Queue missing continuity bridges between consecutive headline legs (1.5 km – 950 km)
  for (let i = 1; i < headlines.length; i++) {
    const prevEnd = headlines[i - 1].coords[headlines[i - 1].coords.length - 1]
    const nextStart = headlines[i].coords[0]
    const gap = haversineKm(prevEnd, nextStart)
    if (gap >= 1.5 && gap <= 950) {
      enqueueRoute([prevEnd, nextStart], true)
    }
  }

  if (hasCachedHit && !signal.aborted) {
    onApply((curr) => applyCachedRoads(curr, cache))
    onBridgeCacheUpdate(new Map(cache))
  }

  const pending = [
    ...priorityTasks.entries(),
    ...Array.from(secondaryTasks.entries()).slice(0, 32),
  ]
  if (pending.length === 0) return

  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    if (signal.aborted) return
    const batch = pending.slice(i, i + CONCURRENCY)
    const results = await Promise.all(
      batch.map(async ([key, waypoints]) => {
        const entry = await fetchOsrmRoad(waypoints, signal)
        return [key, entry] as const
      }),
    )
    if (signal.aborted) return

    let added = false
    for (const [key, entry] of results) {
      if (entry) {
        cache.set(key, entry)
        added = true
      }
    }
    if (added) {
      saveRoadCache(cache)
      onApply((curr) => applyCachedRoads(curr, cache))
      onBridgeCacheUpdate(new Map(cache))
    }
  }
}

/**
 * Live reactive road-gap filler: whenever the visible leg list changes (e.g., after toggling
 * legs ON/OFF, moving the Min Distance slider, or restoring saved data), traces ACTUAL OSRM
 * highways for every uncached visible ground leg AND every consecutive bridge gap (1.5–1,800 km)
 * so land gaps NEVER fall back to fake flying arcs!
 */
export async function traceVisibleRoadGaps(
  visibleLegs: TravelLeg[],
  existingCache: Map<string, RoadCacheEntry>,
  onApply: (updater: (current: TravelLeg[]) => TravelLeg[]) => void,
  onBridgeCacheUpdate: (cache: Map<string, RoadCacheEntry>) => void,
  signal: AbortSignal,
): Promise<void> {
  if (visibleLegs.length === 0) return
  const cache = new Map(existingCache)
  const tasks = new Map<string, LatLngTuple[]>()

  const queue = (pts: LatLngTuple[]) => {
    const s = pts[0]
    const e = pts[pts.length - 1]
    const fk = roadRouteKey(s, e)
    const rk = roadRouteKey(e, s)
    if (cache.has(fk) || cache.has(rk) || tasks.has(rk)) return
    tasks.set(fk, pts)
  }

  for (let i = 0; i < visibleLegs.length; i++) {
    const leg = visibleLegs[i]
    if (hasSparseRoadGaps(leg)) queue(pickWaypoints(leg.coords))
    if (i > 0) {
      const prevEnd = visibleLegs[i - 1].coords[visibleLegs[i - 1].coords.length - 1]
      const nextStart = leg.coords[0]
      const gap = haversineKm(prevEnd, nextStart)
      if (gap >= 1.5 && gap <= 1800) queue([prevEnd, nextStart])
    }
  }

  const list = Array.from(tasks.entries())
  if (list.length === 0) return

  for (let i = 0; i < list.length; i += CONCURRENCY) {
    if (signal.aborted) return
    const batch = list.slice(i, i + CONCURRENCY)
    const results = await Promise.all(
      batch.map(async ([k, pts]) => [k, await fetchOsrmRoad(pts, signal)] as const),
    )
    if (signal.aborted) return
    let added = false
    for (const [k, entry] of results) {
      if (entry) {
        cache.set(k, entry)
        added = true
      }
    }
    if (added) {
      saveRoadCache(cache)
      onApply((curr) => applyCachedRoads(curr, cache))
      onBridgeCacheUpdate(new Map(cache))
    }
  }
}
