import type { TravelLeg, TripWeather, WeatherIconKind } from './types'

const weatherCache = new Map<string, TripWeather | null>()

function decodeWmoWeather(code: number): { condition: string; icon: WeatherIconKind } {
  if (code === 0) return { condition: 'Clear', icon: 'clear' }
  if (code <= 2) return { condition: 'Partly Cloudy', icon: 'partly-cloudy' }
  if (code === 3) return { condition: 'Overcast', icon: 'cloudy' }
  if (code === 45 || code === 48) return { condition: 'Foggy', icon: 'fog' }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { condition: code >= 63 ? 'Heavy Rain' : 'Rain', icon: 'rain' }
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'Snow', icon: 'snow' }
  }
  if (code >= 95) return { condition: 'Thunderstorm', icon: 'storm' }
  return { condition: 'Clear', icon: 'clear' }
}

function isValidIsoDate(dateStr: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
}

function inferTripHour(leg: TravelLeg): number {
  if (typeof leg.startHour === 'number' && leg.startHour >= 0 && leg.startHour <= 23) {
    return leg.startHour
  }
  const lower = `${leg.activityPrefix || ''} ${leg.label}`.toLowerCase()
  if (lower.includes('sleeper')) return 22
  if (leg.mode === 'FLYING' && leg.km > 2500) return 4
  return 13
}

async function fetchHourlyWeatherPoint(
  lat: number,
  lng: number,
  date: string,
  hour: number,
  signal?: AbortSignal,
): Promise<TripWeather | null> {
  if (!isValidIsoDate(date)) return null
  const rLat = Math.round(lat * 4) / 4
  const rLng = Math.round(lng * 4) / 4
  const clampedHr = Math.max(0, Math.min(23, Math.round(hour)))
  const key = `${rLat},${rLng},${date},h${clampedHr}`
  if (weatherCache.has(key)) return weatherCache.get(key) ?? null

  const targetMs = Date.parse(`${date}T12:00:00Z`)
  const nowMs = Date.now()
  if (!Number.isFinite(targetMs) || targetMs > nowMs + 86_400_000) {
    weatherCache.set(key, null)
    return null
  }
  const ageDays = (nowMs - targetMs) / 86_400_000
  const base = ageDays > 5 ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast'
  const endpoint = `${base}?latitude=${rLat}&longitude=${rLng}&start_date=${date}&end_date=${date}&hourly=weather_code,temperature_2m,precipitation,cloud_cover,wind_speed_10m,is_day&timezone=auto`

  try {
    const res = await fetch(endpoint, { signal })
    if (!res.ok) {
      weatherCache.set(key, null)
      return null
    }
    const data = (await res.json()) as {
      hourly?: {
        weather_code?: number[]
        temperature_2m?: number[]
        precipitation?: number[]
        cloud_cover?: number[]
        wind_speed_10m?: number[]
        is_day?: number[]
      }
    }
    const h = data.hourly
    const idx = Math.min(clampedHr, (h?.temperature_2m?.length ?? 1) - 1)
    const temp = h?.temperature_2m?.[idx]
    if (typeof temp !== 'number' || !Number.isFinite(temp)) {
      weatherCache.set(key, null)
      return null
    }
    const code = h?.weather_code?.[idx] ?? 0
    const wind = h?.wind_speed_10m?.[idx] ?? 10
    const precip = h?.precipitation?.[idx] ?? 0
    const clouds = h?.cloud_cover?.[idx] ?? 20
    const isDayVal = h?.is_day?.[idx]
    const isDay = typeof isDayVal === 'number' ? isDayVal === 1 : clampedHr >= 6 && clampedHr <= 19
    const decoded = decodeWmoWeather(code)

    const weather: TripWeather = {
      tempC: Math.round(temp),
      tempMinC: Math.round(temp - 4),
      windKmh: Math.round(wind),
      code,
      condition: decoded.condition,
      icon: decoded.icon,
      precipMm: Math.round(precip * 10) / 10,
      cloudCover: Math.round(clouds),
      isDay,
      localHour: clampedHr,
    }
    weatherCache.set(key, weather)
    return weather
  } catch {
    return null
  }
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
    const pt = leg.mode === 'FLYING' ? leg.coords[leg.coords.length - 1] : leg.coords[Math.floor(leg.coords.length / 2)]
    const rLat = Math.round(pt[0] * 4) / 4
    const rLng = Math.round(pt[1] * 4) / 4
    const hour = inferTripHour(leg)
    const key = `${rLat},${rLng},${leg.date},h${hour}`
    if (!uniqueTasks.has(key)) uniqueTasks.set(key, { lat: rLat, lng: rLng, date: leg.date, hour })
  }

  const tasks = Array.from(uniqueTasks.entries()).slice(0, 72)
  const results = new Map<string, TripWeather>()
  let done = 0
  let cursor = 0
  onProgress?.(0, tasks.length)

  const workers = Array.from({ length: Math.min(5, tasks.length) }, async () => {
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
    const pt = leg.mode === 'FLYING' ? leg.coords[leg.coords.length - 1] : leg.coords[Math.floor(leg.coords.length / 2)]
    const hour = inferTripHour(leg)
    const key = `${Math.round(pt[0] * 4) / 4},${Math.round(pt[1] * 4) / 4},${leg.date},h${hour}`
    const w = results.get(key)
    if (!w) return leg
    updatedCount++
    return { ...leg, weather: w }
  })

  return { legs: nextLegs, updatedCount }
}
