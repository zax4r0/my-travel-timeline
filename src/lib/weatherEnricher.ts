import { isValidLatLng, normalizeLng } from './geometry'
import type { TravelLeg, TripWeather, WeatherIconKind } from './types'

const MAX_WEATHER_CACHE = 400
const CONCURRENCY = 3
const MAX_BACKOFF_MS = 30_000

const weatherCache = new Map<string, TripWeather | null>()
let weatherBackoffUntil = 0
let weatherBackoffCount = 0

function cacheGet(key: string): TripWeather | null | undefined {
  if (!weatherCache.has(key)) return undefined
  const val = weatherCache.get(key) ?? null
  weatherCache.delete(key)
  weatherCache.set(key, val)
  return val
}

function cacheSet(key: string, value: TripWeather | null): void {
  weatherCache.delete(key)
  weatherCache.set(key, value)
  while (weatherCache.size > MAX_WEATHER_CACHE) {
    const oldest = weatherCache.keys().next().value
    if (oldest === undefined) break
    weatherCache.delete(oldest)
  }
}

function decodeWmoWeather(code: number | undefined): { condition: string; icon: WeatherIconKind } {
  if (typeof code !== 'number' || !Number.isFinite(code) || code < 0) {
    return { condition: 'Unknown', icon: 'cloudy' }
  }
  if (code === 0) return { condition: 'Clear', icon: 'clear' }
  if (code === 1 || code === 2) return { condition: 'Partly Cloudy', icon: 'partly-cloudy' }
  if (code === 3) return { condition: 'Overcast', icon: 'cloudy' }
  if (code === 45 || code === 48) return { condition: 'Foggy', icon: 'fog' }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { condition: code >= 63 ? 'Heavy Rain' : 'Rain', icon: 'rain' }
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'Snow', icon: 'snow' }
  }
  if (code >= 95 && code <= 99) return { condition: 'Thunderstorm', icon: 'storm' }
  return { condition: 'Unknown', icon: 'cloudy' }
}

function isValidIsoDate(dateStr: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

function inferTripHour(leg: TravelLeg): number {
  if (
    typeof leg.startHour === 'number' &&
    Number.isFinite(leg.startHour) &&
    leg.startHour >= 0 &&
    leg.startHour <= 23
  ) {
    return leg.startHour
  }
  const lower = `${leg.activityPrefix || ''} ${leg.label}`.toLowerCase()
  if (lower.includes('sleeper')) return 22
  if (leg.mode === 'FLYING' && leg.km > 2500) return 4
  return 13
}

function bucketPoint(lat: number, lng: number): { rLat: number; rLng: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const normLng = normalizeLng(lng)
  if (!isValidLatLng(lat, normLng)) return null
  return {
    rLat: Math.max(-90, Math.min(90, Math.round(lat * 4) / 4)),
    rLng: normalizeLng(Math.round(normLng * 4) / 4),
  }
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal?.aborted)
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(!signal?.aborted)
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const sec = Number(header)
    if (Number.isFinite(sec) && sec > 0) return Math.min(MAX_BACKOFF_MS, sec * 1000)
  }
  return Math.min(MAX_BACKOFF_MS, 2000 * Math.pow(2, Math.min(attempt, 4)))
}

interface OpenMeteoHourlyResponse {
  hourly?: {
    weather_code?: Array<number | null>
    temperature_2m?: Array<number | null>
    precipitation?: Array<number | null>
    cloud_cover?: Array<number | null>
    wind_speed_10m?: Array<number | null>
    is_day?: Array<number | null>
  }
}

type FetchAttemptResult =
  | { kind: 'ok'; weather: TripWeather }
  | { kind: 'empty' }
  | { kind: 'bad-request' }
  | { kind: 'transient' }

async function queryOpenMeteo(
  base: string,
  rLat: number,
  rLng: number,
  date: string,
  clampedHr: number,
  signal?: AbortSignal,
): Promise<FetchAttemptResult> {
  const waitMs = weatherBackoffUntil - Date.now()
  if (waitMs > 0) {
    const ok = await waitWithAbort(waitMs, signal)
    if (!ok) return { kind: 'transient' }
  }

  const endpoint = `${base}?latitude=${rLat}&longitude=${rLng}&start_date=${date}&end_date=${date}&hourly=weather_code,temperature_2m,precipitation,cloud_cover,wind_speed_10m,is_day&timezone=auto`
  try {
    const res = await fetch(endpoint, { signal })
    if (res.status === 429 || res.status >= 500) {
      const delay = parseRetryAfterMs(res.headers.get('Retry-After'), weatherBackoffCount++)
      weatherBackoffUntil = Math.max(weatherBackoffUntil, Date.now() + delay)
      return { kind: 'transient' }
    }
    if (res.status === 400) return { kind: 'bad-request' }
    if (!res.ok) return { kind: 'transient' }
    weatherBackoffCount = 0

    const data = (await res.json()) as OpenMeteoHourlyResponse
    const h = data.hourly
    const temps = h?.temperature_2m
    if (!Array.isArray(temps) || temps.length === 0) return { kind: 'empty' }

    const idx = Math.max(0, Math.min(clampedHr, temps.length - 1))
    const temp = temps[idx]
    if (typeof temp !== 'number' || !Number.isFinite(temp)) return { kind: 'empty' }

    let minTemp = temp
    for (let i = 0; i < temps.length; i++) {
      const v = temps[i]
      if (typeof v === 'number' && Number.isFinite(v) && v < minTemp) minTemp = v
    }

    const rawCode = h?.weather_code?.[idx]
    const code = typeof rawCode === 'number' && Number.isFinite(rawCode) ? rawCode : -1
    const rawWind = h?.wind_speed_10m?.[idx]
    const windKmh =
      typeof rawWind === 'number' && Number.isFinite(rawWind) ? Math.round(rawWind) : 0
    const rawPrecip = h?.precipitation?.[idx]
    const precipMm =
      typeof rawPrecip === 'number' && Number.isFinite(rawPrecip)
        ? Math.round(rawPrecip * 10) / 10
        : undefined
    const rawClouds = h?.cloud_cover?.[idx]
    const cloudCover =
      typeof rawClouds === 'number' && Number.isFinite(rawClouds)
        ? Math.round(rawClouds)
        : undefined
    const rawIsDay = h?.is_day?.[idx]
    const isDay =
      typeof rawIsDay === 'number' && Number.isFinite(rawIsDay) ? rawIsDay === 1 : undefined
    const decoded = decodeWmoWeather(code >= 0 ? code : undefined)

    const weather: TripWeather = {
      tempC: Math.round(temp),
      tempMinC: Math.round(minTemp),
      windKmh,
      code,
      condition: decoded.condition,
      icon: decoded.icon,
      localHour: clampedHr,
      ...(precipMm !== undefined ? { precipMm } : {}),
      ...(cloudCover !== undefined ? { cloudCover } : {}),
      ...(isDay !== undefined ? { isDay } : {}),
    }
    return { kind: 'ok', weather }
  } catch {
    return { kind: 'transient' }
  }
}

async function fetchHourlyWeatherPoint(
  lat: number,
  lng: number,
  date: string,
  hour: number,
  signal?: AbortSignal,
): Promise<TripWeather | null> {
  if (!isValidIsoDate(date)) return null
  const pt = bucketPoint(lat, lng)
  if (!pt) return null
  const clampedHr = Math.max(0, Math.min(23, Math.round(hour)))
  const key = `${pt.rLat},${pt.rLng},${date},h${clampedHr}`
  const cached = cacheGet(key)
  if (cached !== undefined) return cached

  const targetMs = Date.parse(`${date}T12:00:00Z`)
  const nowMs = Date.now()
  if (!Number.isFinite(targetMs) || targetMs > nowMs + 86_400_000) {
    cacheSet(key, null)
    return null
  }
  const ageDays = (nowMs - targetMs) / 86_400_000
  const archiveUrl = 'https://archive-api.open-meteo.com/v1/archive'
  const forecastUrl = 'https://api.open-meteo.com/v1/forecast'

  if (ageDays > 5) {
    const primary = await queryOpenMeteo(archiveUrl, pt.rLat, pt.rLng, date, clampedHr, signal)
    if (primary.kind === 'ok') {
      cacheSet(key, primary.weather)
      return primary.weather
    }
    // Archive API lags ~5–10 days; fall back to forecast API for recent dates
    if (
      ageDays <= 14 &&
      (primary.kind === 'empty' || primary.kind === 'bad-request') &&
      !signal?.aborted
    ) {
      const fb = await queryOpenMeteo(forecastUrl, pt.rLat, pt.rLng, date, clampedHr, signal)
      if (fb.kind === 'ok') {
        cacheSet(key, fb.weather)
        return fb.weather
      }
      if (fb.kind === 'bad-request') cacheSet(key, null)
      return null
    }
    if (primary.kind === 'bad-request') cacheSet(key, null)
    return null
  }

  const res = await queryOpenMeteo(forecastUrl, pt.rLat, pt.rLng, date, clampedHr, signal)
  if (res.kind === 'ok') {
    cacheSet(key, res.weather)
    return res.weather
  }
  if (res.kind === 'bad-request') cacheSet(key, null)
  return null
}

/**
 * Enrich visible & flight legs with exact hourly historical weather from Open-Meteo
 * (temperature, precipitation mm, cloud cover %, wind speed, and day/night lighting).
 */
export async function enrichLegsWithWeather(
  legs: TravelLeg[],
  priorityLegIds: Set<string>,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ legs: TravelLeg[]; updatedCount: number }> {
  const candidates = legs.filter(
    (leg) =>
      (!leg.weather || leg.weather.cloudCover === undefined) &&
      leg.coords.length >= 2 &&
      isValidIsoDate(leg.date) &&
      (priorityLegIds.has(leg.id) || leg.mode === 'FLYING'),
  )
  if (candidates.length === 0) return { legs, updatedCount: 0 }

  const uniqueTasks = new Map<string, { lat: number; lng: number; date: string; hour: number }>()
  for (const leg of candidates) {
    const rawPt =
      leg.mode === 'FLYING'
        ? leg.coords[leg.coords.length - 1]
        : leg.coords[Math.floor(leg.coords.length / 2)]
    const pt = bucketPoint(rawPt[0], rawPt[1])
    if (!pt) continue
    const hour = inferTripHour(leg)
    const key = `${pt.rLat},${pt.rLng},${leg.date},h${hour}`
    if (!uniqueTasks.has(key))
      uniqueTasks.set(key, { lat: pt.rLat, lng: pt.rLng, date: leg.date, hour })
  }

  const tasks = Array.from(uniqueTasks.entries()).slice(0, 72)
  const results = new Map<string, TripWeather>()
  let done = 0
  let cursor = 0
  onProgress?.(0, tasks.length)

  const workers = Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, async () => {
    while (cursor < tasks.length && !signal?.aborted) {
      const pair = tasks[cursor++]
      if (!pair) break
      const [key, item] = pair
      const w = await fetchHourlyWeatherPoint(item.lat, item.lng, item.date, item.hour, signal)
      if (w) results.set(key, w)
      done++
      onProgress?.(done, tasks.length)
    }
  })
  await Promise.all(workers)

  if (results.size === 0) return { legs, updatedCount: 0 }

  let updatedCount = 0
  const nextLegs = legs.map((leg) => {
    if ((leg.weather && leg.weather.cloudCover !== undefined) || leg.coords.length < 2) return leg
    const rawPt =
      leg.mode === 'FLYING'
        ? leg.coords[leg.coords.length - 1]
        : leg.coords[Math.floor(leg.coords.length / 2)]
    const pt = bucketPoint(rawPt[0], rawPt[1])
    if (!pt) return leg
    const hour = inferTripHour(leg)
    const key = `${pt.rLat},${pt.rLng},${leg.date},h${hour}`
    const w = results.get(key)
    if (!w) return leg
    updatedCount++
    return { ...leg, weather: w }
  })

  return { legs: nextLegs, updatedCount }
}
