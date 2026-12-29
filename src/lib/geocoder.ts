import { isValidLatLng, normalizeLng } from './geometry'
import type { LatLngTuple, TravelLeg } from './types'

const GEO_CACHE_KEY = 'travelTimeline_geoCache_v1'
const MAX_GEO_CACHE = 1200
const CONCURRENCY = 6
const NOMINATIM_MIN_INTERVAL_MS = 1100
const NOMINATIM_MAX_BACKOFF_MS = 30_000

export interface ResolvedPlace {
  city: string
  locality: string
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function getAcceptLanguage(): string {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.language === 'string' &&
    navigator.language.trim()
  ) {
    return navigator.language.trim()
  }
  return 'en'
}

/** Round a coordinate onto the ~2.8 km grid (`0.025°`) with normalized longitude. */
function bucketCoords(coord: LatLngTuple): { lat: number; lng: number } | null {
  if (!coord || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) return null
  const normLng = normalizeLng(coord[1])
  if (!isValidLatLng(coord[0], normLng)) return null
  const rawLat = Math.max(-90, Math.min(90, Math.round(coord[0] * 40) / 40))
  const rawLng = normalizeLng(Math.round(normLng * 40) / 40)
  return {
    lat: rawLat === 0 ? 0 : rawLat,
    lng: rawLng === 0 ? 0 : rawLng === 180 ? -180 : rawLng,
  }
}

/** Round lat/lng to ~2.8 km grid so nearby visits share one cached geocode lookup. */
export function geoBucketKey(coord: LatLngTuple): string {
  const b = bucketCoords(coord)
  if (!b) return 'invalid'
  return `${b.lat.toFixed(3)},${b.lng.toFixed(3)}`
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
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue
      const rec = v as { city?: unknown; locality?: unknown }
      if (typeof rec.city !== 'string' || typeof rec.locality !== 'string') continue
      const city = rec.city.trim()
      const locality = rec.locality.trim()
      if (!city && !locality) continue
      map.set(k, { city: city || locality, locality: locality || city })
    }
  } catch {
    // Ignore storage errors
  }
  return map
}

function touchCache(cache: Map<string, ResolvedPlace>, key: string, value: ResolvedPlace): void {
  cache.delete(key)
  cache.set(key, value)
}

function saveGeoCache(cache: Map<string, ResolvedPlace>): void {
  if (typeof window === 'undefined') return
  try {
    const entries = Array.from(cache.entries())
    const newest = entries.length > MAX_GEO_CACHE ? entries.slice(-MAX_GEO_CACHE) : entries
    const obj: Record<string, ResolvedPlace> = {}
    for (const [k, v] of newest) {
      if (!UNSAFE_KEYS.has(k)) obj[k] = v
    }
    window.localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore quota errors
  }
}

let nominatimChain: Promise<void> = Promise.resolve()
let lastNominatimAt = 0
let nominatimBackoffUntil = 0
let nominatimBackoffCount = 0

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

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const seconds = Number(header)
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(NOMINATIM_MAX_BACKOFF_MS, seconds * 1000)
    }
    const dateMs = Date.parse(header)
    if (Number.isFinite(dateMs)) {
      return Math.min(
        NOMINATIM_MAX_BACKOFF_MS,
        Math.max(NOMINATIM_MIN_INTERVAL_MS, dateMs - Date.now()),
      )
    }
  }
  return Math.min(NOMINATIM_MAX_BACKOFF_MS, 2000 * Math.pow(2, Math.min(attempt, 4)))
}

function fetchNominatimSerial(
  bLat: number,
  bLng: number,
  lang: string,
  signal: AbortSignal,
): Promise<ResolvedPlace | null> {
  const run = async (): Promise<ResolvedPlace | null> => {
    if (signal.aborted) return null
    const now = Date.now()
    const waitMs =
      Math.max(lastNominatimAt + NOMINATIM_MIN_INTERVAL_MS, nominatimBackoffUntil) - now
    const ok = await waitWithAbort(waitMs, signal)
    if (!ok) return null

    lastNominatimAt = Date.now()
    try {
      const url =
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${bLat.toFixed(3)}&lon=${bLng.toFixed(3)}` +
        `&zoom=14&accept-language=${encodeURIComponent(lang)}`
      const res = await fetch(url, {
        signal,
        headers: { Accept: 'application/json', 'Accept-Language': lang },
      })
      if (res.status === 429 || res.status === 503) {
        const delay = parseRetryAfterMs(res.headers.get('Retry-After'), nominatimBackoffCount++)
        nominatimBackoffUntil = Math.max(nominatimBackoffUntil, Date.now() + delay)
        return null
      }
      if (!res.ok) return null
      nominatimBackoffCount = 0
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

  const next = nominatimChain.then(run, run)
  nominatimChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

async function fetchPlaceName(
  lat: number,
  lng: number,
  signal: AbortSignal,
): Promise<ResolvedPlace | null> {
  const bucket = bucketCoords([lat, lng])
  if (!bucket) return null
  const lang = getAcceptLanguage()
  const primaryLang = lang.split('-')[0] || 'en'

  try {
    const url =
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${bucket.lat.toFixed(3)}` +
      `&longitude=${bucket.lng.toFixed(3)}&localityLanguage=${encodeURIComponent(primaryLang)}`
    const res = await fetch(url, { signal, headers: { 'Accept-Language': lang } })
    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>
      const city = String(
        data.city || data.locality || data.principalSubdivision || data.countryName || '',
      ).trim()
      const locality = String(data.locality || data.city || data.principalSubdivision || '').trim()
      if (city || locality) return { city: city || locality, locality: locality || city }
    }
  } catch {
    if (signal.aborted) return null
  }

  if (signal.aborted) return null
  return fetchNominatimSerial(bucket.lat, bucket.lng, lang, signal)
}

function hasResolvedName(value?: string): boolean {
  return Boolean(value && value.trim() && !value.includes('°'))
}

function applyResolvedPlaces(legs: TravelLeg[], cache: Map<string, ResolvedPlace>): TravelLeg[] {
  let changed = false
  const next = legs.map((leg) => {
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (!s || !e) return leg

    const sKey = geoBucketKey(s)
    const eKey = geoBucketKey(e)
    const pStart = sKey !== 'invalid' ? cache.get(sKey) : undefined
    const pEnd = eKey !== 'invalid' ? cache.get(eKey) : undefined
    if (!pStart && !pEnd) return leg

    const sameCity =
      pStart &&
      pEnd &&
      pStart.city &&
      pEnd.city &&
      pStart.city.toLowerCase() === pEnd.city.toLowerCase()

    const startName = hasResolvedName(leg.cityStart)
      ? leg.cityStart
      : sameCity
        ? pStart?.locality || pStart?.city
        : pStart?.city
    const endName = hasResolvedName(leg.cityEnd)
      ? leg.cityEnd
      : sameCity
        ? pEnd?.locality || pEnd?.city
        : pEnd?.city
    const nextCityStart = startName || leg.cityStart
    const nextCityEnd = endName || leg.cityEnd
    const prefix = leg.activityPrefix || (leg.mode === 'FLYING' ? 'Flight' : 'Drive')
    const nextLabel = formatLegLabel(prefix, startName, endName)

    if (nextCityStart === leg.cityStart && nextCityEnd === leg.cityEnd && nextLabel === leg.label) {
      return leg
    }
    changed = true
    return {
      ...leg,
      cityStart: nextCityStart,
      cityEnd: nextCityEnd,
      label: nextLabel,
    }
  })
  return changed ? next : legs
}

/**
 * Priority-queue reverse geocoder: resolves visible headline trips FIRST so the
 * Trip Breakdown & map labels show real "From → To" city names quickly, then
 * fills in hidden/local legs in the background using functional state updates.
 */
export async function enrichLegsWithPlaceNames(
  legs: TravelLeg[],
  onUpdate: (updater: (curr: TravelLeg[]) => TravelLeg[]) => void,
  signal: AbortSignal,
): Promise<void> {
  const cache = loadGeoCache()

  let hasCachedHit = false
  const priorityMissing = new Map<string, LatLngTuple>()
  const secondaryMissing = new Map<string, LatLngTuple>()

  const enqueue = (coord: LatLngTuple, isHeadline: boolean) => {
    const b = bucketCoords(coord)
    if (!b) return
    const k = `${b.lat.toFixed(3)},${b.lng.toFixed(3)}`
    const cached = cache.get(k)
    if (cached) {
      touchCache(cache, k, cached)
      hasCachedHit = true
      return
    }
    if (isHeadline) {
      priorityMissing.set(k, [b.lat, b.lng])
      secondaryMissing.delete(k)
    } else if (!priorityMissing.has(k) && !secondaryMissing.has(k)) {
      secondaryMissing.set(k, [b.lat, b.lng])
    }
  }

  for (const leg of legs) {
    const isHeadline = !leg.patternHint
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (s && !hasResolvedName(leg.cityStart)) enqueue(s, isHeadline)
    if (e && !hasResolvedName(leg.cityEnd)) enqueue(e, isHeadline)
  }

  if (hasCachedHit && !signal.aborted) {
    saveGeoCache(cache)
    onUpdate((curr) => applyResolvedPlaces(curr, cache))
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
        touchCache(cache, key, place)
        added = true
      }
    }
    if (added) {
      saveGeoCache(cache)
      onUpdate((curr) => applyResolvedPlaces(curr, cache))
    }
  }
}
