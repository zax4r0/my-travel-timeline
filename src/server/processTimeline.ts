import { createServerFn } from '@tanstack/react-start'
import { formatLegLabel, geoBucketKey, type ResolvedPlace } from '../lib/geocoder'
import { haversineKm, isValidLatLng } from '../lib/geometry'
import { roadRouteKey, type RoadCacheEntry } from '../lib/roadRouter'
import { parseTimelineJSON } from '../lib/timelineParser'
import type { LatLngTuple, TravelLeg } from '../lib/types'

export interface ServerProcessResponse {
  legs: TravelLeg[]
  defaultAutoHidePatterns: Record<string, boolean>
  roadCacheEntries: Array<[string, RoadCacheEntry]>
  skippedSpikes: number
  processedOnServer: boolean
}

// Warm server-side caches across requests in the same Bun/Node process
const serverGeoCache = new Map<string, ResolvedPlace>()
const serverRoadCache = new Map<string, RoadCacheEntry>()

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response | null> {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  try {
    return await fetch(url, { signal: ac.signal, headers: { Accept: 'application/json' } })
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

async function serverReverseGeocode(lat: number, lng: number): Promise<ResolvedPlace | null> {
  const res = await fetchWithTimeout(
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&localityLanguage=en`,
    2500,
  )
  if (!res || !res.ok) return null
  try {
    const data = (await res.json()) as Record<string, unknown>
    const city = String(
      data.city || data.locality || data.principalSubdivision || data.countryName || '',
    ).trim()
    const locality = String(data.locality || data.city || data.principalSubdivision || '').trim()
    if (!city && !locality) return null
    return { city: city || locality, locality: locality || city }
  } catch {
    return null
  }
}

async function serverFetchOsrmRoad(waypoints: LatLngTuple[]): Promise<RoadCacheEntry | null> {
  if (waypoints.length < 2) return null
  const coordStr = waypoints.map((p) => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(';')
  const res = await fetchWithTimeout(
    `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson`,
    3500,
  )
  if (!res) return null
  if (res.status === 400) return { type: 'noroute' }
  if (!res.ok) return null
  try {
    const data = (await res.json()) as {
      code?: string
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>
    }
    if (data.code === 'NoRoute' || data.code === 'NoSegment') return { type: 'noroute' }
    const rawCoords = data.routes?.[0]?.geometry?.coordinates
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) return null
    const pts: LatLngTuple[] = []
    for (let i = 0; i < rawCoords.length; i++) {
      const [lng, lat] = rawCoords[i]
      if (isValidLatLng(lat, lng)) pts.push([lat, lng])
    }
    if (pts.length < 2) return null
    if (pts.length <= 100) return { type: 'road', pts }
    const out: LatLngTuple[] = [pts[0]]
    const step = (pts.length - 1) / 99
    for (let i = 1; i < 99; i++) out.push(pts[Math.round(i * step)])
    out.push(pts[pts.length - 1])
    return { type: 'road', pts: out }
  } catch {
    return null
  }
}

function hasSparseGaps(leg: TravelLeg): boolean {
  if (leg.mode !== 'GROUND' || leg.coords.length < 2) return false
  const crow = haversineKm(leg.coords[0], leg.coords[leg.coords.length - 1])
  if (crow < 1.0 || crow > 2200) return false
  if (leg.coords.length <= 5) return true
  for (let i = 1; i < leg.coords.length; i++) {
    if (haversineKm(leg.coords[i - 1], leg.coords[i]) > 2.5) return true
  }
  return false
}

function pickWaypoints(coords: LatLngTuple[]): LatLngTuple[] {
  if (coords.length <= 6) return coords
  const out: LatLngTuple[] = [coords[0]]
  const step = (coords.length - 1) / 5
  for (let i = 1; i < 5; i++) {
    const c = coords[Math.round(i * step)]
    if (haversineKm(out[out.length - 1], c) >= 2.0) out.push(c)
  }
  out.push(coords[coords.length - 1])
  return out
}

/**
 * TanStack Start Server Function:
 * Offloads heavy Timeline.json parsing, GPS despiking, smart loop/commute curation,
 * priority reverse geocoding, and OSRM real-road tracing to the server so the
 * browser UI stays 100% responsive and gets ready-to-render data in one round-trip.
 */
export const processTimelineFn = createServerFn({ method: 'POST' })
  .validator((input: { rawJsonText: string }) => {
    if (!input || typeof input.rawJsonText !== 'string') {
      throw new Error('Missing Timeline.json payload')
    }
    return input
  })
  .handler(async ({ data }): Promise<ServerProcessResponse> => {
    const parsedJson = JSON.parse(data.rawJsonText) as Record<string, unknown>
    const { legs, defaultAutoHidePatterns, skippedSpikes } = parseTimelineJSON(parsedJson)

    // 1. Collect priority headline coordinates for server-side reverse geocoding (capped for fast response)
    const missingGeo = new Map<string, LatLngTuple>()
    const headlineLegs: TravelLeg[] = []
    for (const leg of legs) {
      if (!leg.patternHint) headlineLegs.push(leg)
      if (missingGeo.size >= 36) continue
      const s = leg.coords[0]
      const e = leg.coords[leg.coords.length - 1]
      if (!leg.patternHint) {
        if (s && !leg.cityStart && !serverGeoCache.has(geoBucketKey(s))) missingGeo.set(geoBucketKey(s), s)
        if (e && !leg.cityEnd && !serverGeoCache.has(geoBucketKey(e))) missingGeo.set(geoBucketKey(e), e)
      }
    }

    // 2. Collect priority sparse headline ground legs & continuity bridges for OSRM road tracing
    const missingRoads = new Map<string, LatLngTuple[]>()
    const queueRoad = (pts: LatLngTuple[]) => {
      if (missingRoads.size >= 28) return
      const s = pts[0]
      const e = pts[pts.length - 1]
      const fk = roadRouteKey(s, e)
      const rk = roadRouteKey(e, s)
      if (!serverRoadCache.has(fk) && !serverRoadCache.has(rk) && !missingRoads.has(rk)) {
        missingRoads.set(fk, pts)
      }
    }
    for (const leg of headlineLegs) {
      if (hasSparseGaps(leg)) queueRoad(pickWaypoints(leg.coords))
    }
    for (let i = 1; i < headlineLegs.length; i++) {
      const a = headlineLegs[i - 1].coords[headlineLegs[i - 1].coords.length - 1]
      const b = headlineLegs[i].coords[0]
      const g = haversineKm(a, b)
      if (g >= 1.5 && g <= 950) queueRoad([a, b])
    }

    // 3. Execute server-side geocoding & OSRM road lookups concurrently in bounded batches
    const geoList = Array.from(missingGeo.entries())
    const roadList = Array.from(missingRoads.entries())

    await Promise.all([
      (async () => {
        for (let i = 0; i < geoList.length; i += 6) {
          const res = await Promise.all(
            geoList.slice(i, i + 6).map(async ([k, c]) => [k, await serverReverseGeocode(c[0], c[1])] as const),
          )
          for (const [k, place] of res) if (place) serverGeoCache.set(k, place)
        }
      })(),
      (async () => {
        for (let i = 0; i < roadList.length; i += 4) {
          const res = await Promise.all(
            roadList.slice(i, i + 4).map(async ([k, pts]) => [k, await serverFetchOsrmRoad(pts)] as const),
          )
          for (const [k, entry] of res) if (entry) serverRoadCache.set(k, entry)
        }
      })(),
    ])

    // 4. Apply resolved server place names & real roads onto legs
    const enrichedLegs = legs.map((leg) => {
      let next = leg
      const s = leg.coords[0]
      const e = leg.coords[leg.coords.length - 1]
      if (s && e) {
        const ps = serverGeoCache.get(geoBucketKey(s))
        const pe = serverGeoCache.get(geoBucketKey(e))
        if (ps || pe) {
          const same = ps && pe && ps.city.toLowerCase() === pe.city.toLowerCase()
          const sName = leg.cityStart || (same ? ps?.locality || ps?.city : ps?.city)
          const eName = leg.cityEnd || (same ? pe?.locality || pe?.city : pe?.city)
          const prefix = leg.activityPrefix || (leg.mode === 'FLYING' ? 'Flight' : 'Drive')
          next = { ...next, cityStart: sName, cityEnd: eName, label: formatLegLabel(prefix, sName, eName) }
        }

        if (hasSparseGaps(next)) {
          const fwd = serverRoadCache.get(roadRouteKey(s, e))
          const rev = !fwd ? serverRoadCache.get(roadRouteKey(e, s)) : undefined
          const hit = fwd || rev
          if (hit?.type === 'road') {
            const roadPts = fwd ? hit.pts : [...hit.pts].reverse()
            next = { ...next, coords: [s, ...roadPts.slice(1, -1), e] }
          } else if (hit?.type === 'noroute' && next.km > 80) {
            next = { ...next, mode: 'FLYING', activityPrefix: 'Flight' }
          }
        }
      }
      return next
    })

    // Return relevant road cache entries for continuity bridges on the client
    const roadCacheEntries: Array<[string, RoadCacheEntry]> = []
    for (const [k, v] of serverRoadCache.entries()) {
      roadCacheEntries.push([k, v])
      if (roadCacheEntries.length >= 160) break
    }

    return {
      legs: enrichedLegs,
      defaultAutoHidePatterns,
      roadCacheEntries,
      skippedSpikes,
      processedOnServer: true,
    }
  })
