import { formatLegLabel } from './geocoder'
import { haversineKm, isValidLatLng, normalizeLng } from './geometry'
import { MAX_ROAD_BRIDGE_KM } from './routeCompiler'
import type { LatLngTuple, TravelLeg } from './types'

const ROAD_CACHE_KEY = 'travelTimeline_roadCache_v2'
const MAX_ROAD_CACHE = 180
const MAX_VISIBLE_TASKS = 32
const CONCURRENCY = 2
const MAX_VERTS = 110
const OSRM_MIN_INTERVAL_MS = 350
const OSRM_TIMEOUT_MS = 7000
const OSRM_MAX_BACKOFF_MS = 20_000
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export type RoadCacheEntry = { type: 'road'; pts: LatLngTuple[] } | { type: 'noroute' }

function sanitizePoint(p: LatLngTuple | undefined | null): LatLngTuple | null {
  if (!Array.isArray(p) || p.length < 2) return null
  if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null
  const lng = normalizeLng(p[1])
  if (!isValidLatLng(p[0], lng)) return null
  return [p[0], lng]
}

/** Round a coordinate pair (and optional interior waypoints) to ~1.1 km grid. */
export function roadRouteKey(a: LatLngTuple, b: LatLngTuple, mids?: LatLngTuple[]): string {
  const r = (v: number) => {
    const n = Math.round(v * 100) / 100
    return (n === 0 ? 0 : n).toFixed(2)
  }
  const fmt = (p: LatLngTuple) => {
    const lng = normalizeLng(Math.round(normalizeLng(p[1]) * 100) / 100)
    return `${r(p[0])},${r(lng === 180 ? -180 : lng)}`
  }
  if (mids && mids.length > 0) {
    return [a, ...mids, b].map(fmt).join('|')
  }
  return `${fmt(a)}|${fmt(b)}`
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
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue
      const entry = v as { type?: unknown; pts?: unknown }
      if (entry.type === 'noroute') {
        map.set(k, { type: 'noroute' })
        continue
      }
      if (entry.type === 'road' && Array.isArray(entry.pts) && entry.pts.length >= 2) {
        const cleanPts: LatLngTuple[] = []
        let allValid = true
        for (const rawPt of entry.pts) {
          const sp = sanitizePoint(rawPt as LatLngTuple)
          if (!sp) {
            allValid = false
            break
          }
          cleanPts.push(sp)
        }
        if (allValid && cleanPts.length >= 2) {
          map.set(k, { type: 'road', pts: cleanPts })
        }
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
    const entries = Array.from(cache.entries())
    const newest = entries.length > MAX_ROAD_CACHE ? entries.slice(-MAX_ROAD_CACHE) : entries
    const obj: Record<string, RoadCacheEntry> = {}
    for (const [k, v] of newest) {
      if (!UNSAFE_KEYS.has(k)) obj[k] = v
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
  const clean: LatLngTuple[] = []
  for (const c of coords) {
    const sp = sanitizePoint(c)
    if (sp) clean.push(sp)
  }
  if (clean.length <= 2) return clean
  if (clean.length <= 6) return clean
  const out: LatLngTuple[] = [clean[0]]
  const step = (clean.length - 1) / 5
  for (let i = 1; i < 5; i++) {
    const candidate = clean[Math.round(i * step)]
    if (haversineKm(out[out.length - 1], candidate) >= 2.0) {
      out.push(candidate)
    }
  }
  out.push(clean[clean.length - 1])
  return out
}

function waypointKeys(waypoints: LatLngTuple[]): { fwdKey: string; revKey: string } {
  const s = waypoints[0]
  const e = waypoints[waypoints.length - 1]
  const mids = waypoints.length > 2 ? waypoints.slice(1, -1) : undefined
  const revMids = mids ? [...mids].reverse() : undefined
  return {
    fwdKey: roadRouteKey(s, e, mids),
    revKey: roadRouteKey(e, s, revMids),
  }
}

let lastOsrmAt = 0
let osrmBackoffUntil = 0
let osrmBackoffCount = 0
let osrmSlotChain: Promise<void> = Promise.resolve()

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted)
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(!signal.aborted)
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function acquireOsrmSlot(signal: AbortSignal): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const waitMs = Math.max(lastOsrmAt + OSRM_MIN_INTERVAL_MS, osrmBackoffUntil) - Date.now()
    const ok = await waitWithAbort(waitMs, signal)
    if (!ok) return false
    lastOsrmAt = Date.now()
    return true
  }
  const next = osrmSlotChain.then(run, run)
  osrmSlotChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const sec = Number(header)
    if (Number.isFinite(sec) && sec > 0) return Math.min(OSRM_MAX_BACKOFF_MS, sec * 1000)
  }
  return Math.min(OSRM_MAX_BACKOFF_MS, 1500 * Math.pow(2, Math.min(attempt, 4)))
}

/**
 * Fetch actual driving highway/road geometry from OSRM (CORS-enabled, no API key).
 * Returns `{ type: 'noroute' }` ONLY when `res.ok && data.code === 'NoRoute'`.
 */
async function fetchOsrmRoad(
  waypoints: LatLngTuple[],
  signal: AbortSignal,
): Promise<RoadCacheEntry | null> {
  const validWps: LatLngTuple[] = []
  for (const wp of waypoints) {
    const sp = sanitizePoint(wp)
    if (sp) validWps.push(sp)
  }
  if (validWps.length < 2) return null

  const gotSlot = await acquireOsrmSlot(signal)
  if (!gotSlot || signal.aborted) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS)
  const onOuterAbort = () => controller.abort()
  signal.addEventListener('abort', onOuterAbort, { once: true })

  try {
    const coordStr = validWps.map((p) => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(';')
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson`
    const res = await fetch(url, { signal: controller.signal })
    if (res.status === 429 || res.status === 503) {
      const delay = parseRetryAfterMs(res.headers.get('Retry-After'), osrmBackoffCount++)
      osrmBackoffUntil = Math.max(osrmBackoffUntil, Date.now() + delay)
      return null
    }
    if (!res.ok) return null
    osrmBackoffCount = 0

    const data = (await res.json()) as {
      code?: string
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>
    }
    if (data.code === 'NoRoute') {
      return { type: 'noroute' }
    }
    if (data.code && data.code !== 'Ok') {
      return null
    }
    const rawCoords = data.routes?.[0]?.geometry?.coordinates
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) return null

    const latLngs: LatLngTuple[] = []
    for (let i = 0; i < rawCoords.length; i++) {
      const pair = rawCoords[i]
      if (!Array.isArray(pair) || pair.length < 2) continue
      const [rawLng, rawLat] = pair
      const sp = sanitizePoint([rawLat, rawLng])
      if (sp) latLngs.push(sp)
    }
    if (latLngs.length < 2) return null
    return { type: 'road', pts: downsampleRoad(latLngs) }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onOuterAbort)
  }
}

function isFerryLeg(leg: TravelLeg): boolean {
  if (leg.transport === 'ferry') return true
  return /\bferry\b|\bboat\b|\bship\b|\bcruise\b/i.test(`${leg.activityPrefix || ''} ${leg.label}`)
}

/** True if a ground leg has sparse straight-line gaps exceeding the scaled vertex spacing. */
function hasSparseRoadGaps(leg: TravelLeg): boolean {
  if (leg.mode !== 'GROUND') return false
  const pts = leg.coords
  if (pts.length < 2) return false
  const s = sanitizePoint(pts[0])
  const e = sanitizePoint(pts[pts.length - 1])
  if (!s || !e) return false
  const crow = haversineKm(s, e)
  if (crow < 1.0 || crow > 2200) return false
  if (pts.length <= 5) return true
  const approxKm = Number.isFinite(leg.km) && leg.km > 0 ? leg.km : crow
  const gapThresholdKm = Math.max(2.5, (approxKm / MAX_VERTS) * 1.6)
  let maxGap = 0
  for (let i = 1; i < pts.length; i++) {
    const g = haversineKm(pts[i - 1], pts[i])
    if (g > maxGap) maxGap = g
  }
  return maxGap > gapThresholdKm
}

/** Apply cached OSRM road paths to matching sparse ground legs (preserving ferries). */
function applyCachedRoads(legs: TravelLeg[], cache: Map<string, RoadCacheEntry>): TravelLeg[] {
  let changed = false
  const next = legs.map((leg) => {
    if (!hasSparseRoadGaps(leg)) return leg
    const wps = pickWaypoints(leg.coords)
    if (wps.length < 2) return leg
    const s = wps[0]
    const e = wps[wps.length - 1]
    const { fwdKey, revKey } = waypointKeys(wps)
    const fwd = cache.get(fwdKey)
    const rev = !fwd ? cache.get(revKey) : undefined
    const hit = fwd || rev
    if (!hit) return leg

    if (hit.type === 'noroute') {
      if (leg.km > 80 && !isFerryLeg(leg)) {
        changed = true
        return {
          ...leg,
          mode: 'FLYING' as const,
          transport: 'flight' as const,
          activityPrefix: 'Flight',
          label: formatLegLabel('Flight', leg.cityStart, leg.cityEnd),
        }
      }
      return leg
    }

    const roadPts = fwd ? hit.pts : [...hit.pts].reverse()
    const nextCoords: LatLngTuple[] = [s, ...roadPts.slice(1, -1), e]
    if (
      nextCoords.length === leg.coords.length &&
      nextCoords.every(
        (p, idx) =>
          Math.abs(p[0] - leg.coords[idx][0]) < 1e-5 &&
          Math.abs(p[1] - leg.coords[idx][1]) < 1e-5,
      )
    ) {
      return leg
    }
    changed = true
    return { ...leg, coords: nextCoords }
  })
  return changed ? next : legs
}

/**
 * Smart Road-Tracing Engine:
 *  1. Traces actual highway/road geometry for EVERY sparse ground leg (headline legs first).
 *  2. Also traces actual roads for missing continuity bridges between consecutive headline legs
 *     up to `MAX_ROAD_BRIDGE_KM` so there are no straight-line jumps across land.
 *  3. If no road exists (e.g., sea crossing), upgrades long non-ferry jumps to clean flight arcs.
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
    if (waypoints.length < 2) return
    const { fwdKey, revKey } = waypointKeys(waypoints)
    const cached = cache.get(fwdKey) ?? cache.get(revKey)
    if (cached) {
      const ck = cache.has(fwdKey) ? fwdKey : revKey
      cache.delete(ck)
      cache.set(ck, cached)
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

  // 2. Queue missing continuity bridges between consecutive headline legs (1.5 km – MAX_ROAD_BRIDGE_KM)
  for (let i = 1; i < headlines.length; i++) {
    const prevEnd = sanitizePoint(headlines[i - 1].coords[headlines[i - 1].coords.length - 1])
    const nextStart = sanitizePoint(headlines[i].coords[0])
    if (!prevEnd || !nextStart) continue
    const gap = haversineKm(prevEnd, nextStart)
    if (gap >= 1.5 && gap <= MAX_ROAD_BRIDGE_KM) {
      enqueueRoute([prevEnd, nextStart], true)
    }
  }

  if (hasCachedHit && !signal.aborted) {
    onApply((curr) => applyCachedRoads(curr, cache))
    onBridgeCacheUpdate(new Map(cache))
  }

  const pending = [
    ...priorityTasks.entries(),
    ...Array.from(secondaryTasks.entries()).slice(0, MAX_VISIBLE_TASKS),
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
        cache.delete(key)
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
 * legs ON/OFF, moving the Min Distance slider, or restoring saved data), traces actual OSRM
 * highways for uncached visible ground legs and consecutive bridge gaps (1.5–MAX_ROAD_BRIDGE_KM).
 */
export async function traceVisibleRoadGaps(
  visibleLegs: TravelLeg[],
  existingCache: Map<string, RoadCacheEntry>,
  onApply: (updater: (current: TravelLeg[]) => TravelLeg[]) => void,
  onBridgeCacheUpdate: (cache: Map<string, RoadCacheEntry>) => void,
  signal: AbortSignal,
): Promise<void> {
  if (visibleLegs.length === 0) return
  const cache = loadRoadCache()
  for (const [k, v] of existingCache.entries()) {
    if (!cache.has(k)) cache.set(k, v)
  }
  const tasks = new Map<string, LatLngTuple[]>()

  const queue = (pts: LatLngTuple[]) => {
    if (pts.length < 2) return
    const { fwdKey, revKey } = waypointKeys(pts)
    if (cache.has(fwdKey) || cache.has(revKey) || tasks.has(revKey)) return
    tasks.set(fwdKey, pts)
  }

  for (let i = 0; i < visibleLegs.length; i++) {
    const leg = visibleLegs[i]
    if (hasSparseRoadGaps(leg)) queue(pickWaypoints(leg.coords))
    if (i > 0) {
      const prevEnd = sanitizePoint(visibleLegs[i - 1].coords[visibleLegs[i - 1].coords.length - 1])
      const nextStart = sanitizePoint(leg.coords[0])
      if (!prevEnd || !nextStart) continue
      const gap = haversineKm(prevEnd, nextStart)
      if (gap >= 1.5 && gap <= MAX_ROAD_BRIDGE_KM) queue([prevEnd, nextStart])
    }
  }

  const list = Array.from(tasks.entries()).slice(0, MAX_VISIBLE_TASKS)
  if (list.length === 0) return

  for (let i = 0; i < list.length; i += CONCURRENCY) {
    if (signal.aborted) return
    const batch = list.slice(i, i + CONCURRENCY)
    const results = await Promise.all(
      batch.map(async ([k, pts]) => [k, await fetchOsrmRoad(pts, signal)] as const),
    )
    if (signal.aborted) return
    let added = false
    const newlyAdded: Array<[string, RoadCacheEntry]> = []
    for (const [k, entry] of results) {
      if (entry) {
        cache.delete(k)
        cache.set(k, entry)
        newlyAdded.push([k, entry])
        added = true
      }
    }
    if (added) {
      const merged = loadRoadCache()
      for (const [k, v] of newlyAdded) {
        merged.delete(k)
        merged.set(k, v)
      }
      saveRoadCache(merged)
      onApply((curr) => applyCachedRoads(curr, merged))
      onBridgeCacheUpdate(new Map(merged))
    }
  }
}
