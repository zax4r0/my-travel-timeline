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

async function fetchWeatherPoint(
  lat: number,
  lng: number,
  date: string,
  signal?: AbortSignal,
): Promise<TripWeather | null> {
  if (!isValidIsoDate(date)) return null
  const rLat = Math.round(lat * 4) / 4
  const rLng = Math.round(lng * 4) / 4
  const key = `${rLat},${rLng},${date}`
  if (weatherCache.has(key)) return weatherCache.get(key) ?? null

  // Dates older than 5 days come from Open-Meteo Historical Archive; recent dates use Forecast
  const targetMs = Date.parse(`${date}T12:00:00Z`)
  const nowMs = Date.now()
  if (!Number.isFinite(targetMs) || targetMs > nowMs + 86_400_000) {
    weatherCache.set(key, null)
    return null
  }
  const ageDays = (nowMs - targetMs) / 86_400_000
  const endpoint =
    ageDays > 5
      ? `https://archive-api.open-meteo.com/v1/archive?latitude=${rLat}&longitude=${rLng}&start_date=${date}&end_date=${date}&daily=weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max&timezone=auto`
      : `https://api.open-meteo.com/v1/forecast?latitude=${rLat}&longitude=${rLng}&start_date=${date}&end_date=${date}&daily=weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max&timezone=auto`

  try {
    const res = await fetch(endpoint, { signal })
    if (!res.ok) {
      weatherCache.set(key, null)
      return null
    }
    const data = (await res.json()) as {
      daily?: {
        weather_code?: number[]
        temperature_2m_max?: number[]
        temperature_2m_min?: number[]
        wind_speed_10m_max?: number[]
      }
    }
    const code = data.daily?.weather_code?.[0]
    const tmax = data.daily?.temperature_2m_max?.[0]
    const tmin = data.daily?.temperature_2m_min?.[0]
    const wind = data.daily?.wind_speed_10m_max?.[0]
    if (typeof tmax !== 'number' || !Number.isFinite(tmax)) {
      weatherCache.set(key, null)
      return null
    }
    const decoded = decodeWmoWeather(typeof code === 'number' ? code : 0)
    const weather: TripWeather = {
      tempC: Math.round(tmax),
      tempMinC: typeof tmin === 'number' && Number.isFinite(tmin) ? Math.round(tmin) : Math.round(tmax - 5),
      windKmh: typeof wind === 'number' && Number.isFinite(wind) ? Math.round(wind) : 10,
      code: typeof code === 'number' ? code : 0,
      condition: decoded.condition,
      icon: decoded.icon,
    }
    weatherCache.set(key, weather)
    return weather
  } catch {
    return null
  }
}

/**
 * Enrich visible / flight legs with real historical weather data from Open-Meteo
 * for the exact travel date & destination coordinates. Runs in bounded batches of 5
 * with deduplicated location-date caching so repeated days are instant.
 */
export async function enrichLegsWithWeather(
  legs: TravelLeg[],
  priorityLegIds: Set<string>,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ legs: TravelLeg[]; updatedCount: number }> {
  const candidates = legs.filter(
    (leg) =>
      !leg.weather &&
      leg.coords.length >= 2 &&
      isValidIsoDate(leg.date) &&
      (priorityLegIds.has(leg.id) || leg.mode === 'FLYING'),
  )
  if (candidates.length === 0) return { legs, updatedCount: 0 }

  // Deduplicate unique (lat, lng, date) queries first
  const uniqueTasks = new Map<string, { lat: number; lng: number; date: string }>()
  for (const leg of candidates) {
    // Use arrival airport for flights and midpoint/arrival for ground trips
    const pt = leg.mode === 'FLYING' ? leg.coords[leg.coords.length - 1] : leg.coords[Math.floor(leg.coords.length / 2)]
    const rLat = Math.round(pt[0] * 4) / 4
    const rLng = Math.round(pt[1] * 4) / 4
    const key = `${rLat},${rLng},${leg.date}`
    if (!uniqueTasks.has(key)) uniqueTasks.set(key, { lat: rLat, lng: rLng, date: leg.date })
  }

  const tasks = Array.from(uniqueTasks.entries()).slice(0, 80)
  const results = new Map<string, TripWeather>()
  let done = 0
  let cursor = 0
  onProgress?.(0, tasks.length)

  const workers = Array.from({ length: Math.min(5, tasks.length) }, async () => {
    while (cursor < tasks.length && !signal?.aborted) {
      const pair = tasks[cursor++]
      if (!pair) break
      const [key, item] = pair
      const w = await fetchWeatherPoint(item.lat, item.lng, item.date, signal)
      if (w) results.set(key, w)
      done++
      onProgress?.(done, tasks.length)
    }
  })
  await Promise.all(workers)

  if (results.size === 0) return { legs, updatedCount: 0 }

  let updatedCount = 0
  const nextLegs = legs.map((leg) => {
    if (leg.weather || leg.coords.length < 2) return leg
    const pt = leg.mode === 'FLYING' ? leg.coords[leg.coords.length - 1] : leg.coords[Math.floor(leg.coords.length / 2)]
    const key = `${Math.round(pt[0] * 4) / 4},${Math.round(pt[1] * 4) / 4},${leg.date}`
    const w = results.get(key)
    if (!w) return leg
    updatedCount++
    return { ...leg, weather: w }
  })

  return { legs: nextLegs, updatedCount }
}
