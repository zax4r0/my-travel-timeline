import type { LatLngTuple, TravelLeg } from './types'

const GEO_CACHE_KEY = 'travelTimeline_geoCache_v1'
const CONCURRENCY = 6

export interface ResolvedPlace {
  city: string
  locality: string
}

/** Round lat/lng to ~2.5 km grid so nearby visits share one cached geocode lookup. */
export function geoBucketKey(coord: LatLngTuple): string {
  const lat = (Math.round(coord[0] * 40) / 40).toFixed(2)
  const lng = (Math.round(coord[1] * 40) / 40).toFixed(2)
  return `${lat},${lng}`
}

/** Format a clean "Mode: From → To" label from resolved endpoints. */
export function formatLegLabel(
  prefix: string,
  fromName: string | undefined,
  toName: string | undefined,
): string {
  const a = fromName?.trim()
  const b = toName?.trim()
  if (a && b) {
    return a.toLowerCase() === b.toLowerCase() ? `${prefix}: ${a} Loop` : `${prefix}: ${a} → ${b}`
  }
  if (a) return `${prefix}: ${a}`
  if (b) return `${prefix}: ${b}`
  return prefix
}

function loadGeoCache(): Map<string, ResolvedPlace> {
  const map = new Map<string, ResolvedPlace>()
  if (typeof window === 'undefined') return map
  try {
    const raw = window.localStorage.getItem(GEO_CACHE_KEY)
    if (!raw) return map
    const parsed = JSON.parse(raw) as Record<string, ResolvedPlace>
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.city === 'string') map.set(k, v)
    }
  } catch {
    // Ignore storage errors
  }
  return map
}

function saveGeoCache(cache: Map<string, ResolvedPlace>): void {
  if (typeof window === 'undefined') return
  try {
    const obj: Record<string, ResolvedPlace> = {}
    let count = 0
    for (const [k, v] of cache.entries()) {
      obj[k] = v
      if (++count >= 1200) break
    }
    window.localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore quota errors
  }
}

async function fetchPlaceName(
  lat: number,
  lng: number,
  signal: AbortSignal,
): Promise<ResolvedPlace | null> {
  try {
    const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&localityLanguage=en`
    const res = await fetch(url, { signal })
    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>
      const city = String(
        data.city || data.locality || data.principalSubdivision || data.countryName || '',
      ).trim()
      const locality = String(
        data.locality || data.city || data.principalSubdivision || '',
      ).trim()
      if (city || locality) return { city: city || locality, locality: locality || city }
    }
  } catch {
    if (signal.aborted) return null
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&zoom=14`
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as { address?: Record<string, string> }
    const addr = data.address || {}
    const city = String(addr.city || addr.town || addr.village || addr.state || '').trim()
    const locality = String(
      addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || city,
    ).trim()
    if (!city && !locality) return null
    return { city: city || locality, locality: locality || city }
  } catch {
    return null
  }
}

function applyResolvedPlaces(legs: TravelLeg[], cache: Map<string, ResolvedPlace>): TravelLeg[] {
  return legs.map((leg) => {
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (!s || !e) return leg

    const pStart = cache.get(geoBucketKey(s))
    const pEnd = cache.get(geoBucketKey(e))
    if (!pStart && !pEnd) return leg

    const sameCity =
      pStart &&
      pEnd &&
      pStart.city &&
      pEnd.city &&
      pStart.city.toLowerCase() === pEnd.city.toLowerCase()

    const startName = leg.cityStart || (sameCity ? pStart?.locality || pStart?.city : pStart?.city)
    const endName = leg.cityEnd || (sameCity ? pEnd?.locality || pEnd?.city : pEnd?.city)
    const prefix = leg.activityPrefix || (leg.mode === 'FLYING' ? 'Flight' : 'Drive')

    return {
      ...leg,
      cityStart: startName || leg.cityStart,
      cityEnd: endName || leg.cityEnd,
      label: formatLegLabel(prefix, startName, endName),
    }
  })
}

/**
 * Priority-queue reverse geocoder: resolves visible headline trips FIRST so the
 * Trip Breakdown & map labels show real "From → To" city names in <300ms, then
 * fills in hidden/local legs in the background.
 */
export async function enrichLegsWithPlaceNames(
  legs: TravelLeg[],
  onUpdate: (updatedLegs: TravelLeg[]) => void,
  signal: AbortSignal,
): Promise<void> {
  const cache = loadGeoCache()

  let hasCachedHit = false
  const priorityMissing = new Map<string, LatLngTuple>()
  const secondaryMissing = new Map<string, LatLngTuple>()

  const enqueue = (coord: LatLngTuple, isHeadline: boolean) => {
    const k = geoBucketKey(coord)
    if (cache.has(k)) {
      hasCachedHit = true
      return
    }
    if (isHeadline) {
      priorityMissing.set(k, coord)
      secondaryMissing.delete(k)
    } else if (!priorityMissing.has(k) && !secondaryMissing.has(k)) {
      secondaryMissing.set(k, coord)
    }
  }

  const needsName = (v?: string) => !v || v.includes('°')
  for (const leg of legs) {
    const isHeadline = !leg.patternHint
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (s && needsName(leg.cityStart)) enqueue(s, isHeadline)
    if (e && needsName(leg.cityEnd)) enqueue(e, isHeadline)
  }

  if (hasCachedHit && !signal.aborted) {
    onUpdate(applyResolvedPlaces(legs, cache))
  }

  const pending = [...priorityMissing.entries(), ...secondaryMissing.entries()]
  if (pending.length === 0) return

  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    if (signal.aborted) return
    const batch = pending.slice(i, i + CONCURRENCY)
    const results = await Promise.all(
      batch.map(async ([key, coord]) => {
        const place = await fetchPlaceName(coord[0], coord[1], signal)
        return [key, place] as const
      }),
    )
    if (signal.aborted) return

    let added = false
    for (const [key, place] of results) {
      if (place) {
        cache.set(key, place)
        added = true
      }
    }
    if (added) {
      saveGeoCache(cache)
      onUpdate(applyResolvedPlaces(legs, cache))
    }
  }
}
