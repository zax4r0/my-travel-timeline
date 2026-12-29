import { clamp } from './camera'
import type { TripWeather, WeatherIconKind } from './types'

export interface AtmosphereState {
  /** [spring, summer, autumn, winter] normalized seasonal blend weights. */
  season: [number, number, number, number]
  /** 0..1 atmospheric wetness / storm overcast darkening on terrain. */
  wetness: number
  /** 0 = deep night, 0.5 = golden-hour dusk/dawn, 1 = bright daylight. */
  daylight: number
  /** 0..1 warm low-sun golden hour glow. */
  goldenHour: number
  /** Smoothly interpolated intensities (0..1) for each in-map weather phenomenon. */
  rain: number
  snow: number
  clouds: number
  fog: number
  storm: number
  sun: number
  windKmh: number
}

interface DropParticle {
  x: number
  y: number
  speed: number
  size: number
  phase: number
}

interface CloudPuff {
  x: number
  y: number
  rx: number
  ry: number
  speed: number
  alpha: number
}

interface StarPoint {
  x: number
  y: number
  size: number
  phase: number
}

function parseMonthIndex(dateStr?: string): number | null {
  if (!dateStr) return null
  const m = /^(\d{4})-(\d{2})/.exec(dateStr)
  if (!m) return null
  const month = parseInt(m[2], 10)
  return month >= 1 && month <= 12 ? month : null
}

/**
 * Compute target astronomical/meteorological season weights `[spring, summer, autumn, winter]`
 * from the timeline date, geographic latitude (Northern vs Southern hemisphere + tropics),
 * and real Open-Meteo temperature / snow data when available.
 */
export function computeTargetAtmosphere(
  dateStr: string | undefined,
  lat: number,
  weather: TripWeather | null | undefined,
  enabled: boolean,
  startHour?: number,
): AtmosphereState {
  const zero: AtmosphereState = {
    season: [0, 0, 0, 0],
    wetness: 0,
    daylight: 1,
    goldenHour: 0,
    rain: 0,
    snow: 0,
    clouds: 0,
    fog: 0,
    storm: 0,
    sun: 0,
    windKmh: 12,
  }
  if (!enabled) return zero

  const absLat = Math.abs(lat)
  const rawMonth = parseMonthIndex(dateStr) ?? 6
  // Flip seasons in Southern Hemisphere
  const hemiMonth = lat < 0 ? ((rawMonth + 5) % 12) + 1 : rawMonth

  // Tropical wet season: Jun-Sep in Northern Hemisphere, Dec-Mar in Southern Hemisphere
  const isTropWet = lat < 0 ? rawMonth >= 12 || rawMonth <= 3 : rawMonth >= 6 && rawMonth <= 9
  const tropSpring = isTropWet ? 0.72 : 0.25
  const tropSummer = isTropWet ? 0.28 : 0.75

  // Temperate & high latitudes: smooth circular seasonal cycle
  const rad = ((hemiMonth - 1) / 12) * Math.PI * 2
  const latScale = clamp((absLat - 18) / 22, 0.35, 1)
  const tempWinter = Math.max(0, Math.cos(rad)) * latScale
  const tempSpring = Math.max(0, Math.sin(rad))
  const tempSummer = Math.max(0, -Math.cos(rad))
  const tempAutumn = Math.max(0, -Math.sin(rad)) * latScale

  // Smooth blend across 18°–28° so crossing the tropic never pops abruptly
  const tBlend = clamp((absLat - 18) / 10, 0, 1)
  const smoothBlend = tBlend * tBlend * (3 - 2 * tBlend)
  const spring = tropSpring * (1 - smoothBlend) + tempSpring * smoothBlend
  let summer = tropSummer * (1 - smoothBlend) + tempSummer * smoothBlend
  const autumn = tempAutumn * smoothBlend
  let winter = tempWinter * smoothBlend

  let wetness = 0
  let rain = 0
  let snow = 0
  let clouds = 0
  let fog = 0
  let storm = 0
  let sun = 0
  const windKmh = weather?.windKmh ?? 14
  const hr = weather?.localHour ?? startHour ?? 13
  const isNight = weather?.isDay !== undefined ? !weather.isDay : hr < 6 || hr >= 20
  const isGolden = !isNight && ((hr >= 6 && hr <= 8) || (hr >= 17 && hr <= 19))
  const daylight = isNight ? 0.22 : isGolden ? 0.72 : 1
  const goldenHour = isGolden ? 0.85 : 0

  if (weather) {
    const icon: WeatherIconKind = weather.icon
    const cloudFrac = weather.cloudCover !== undefined ? clamp(weather.cloudCover / 100, 0, 1) : 0.4
    const precipBoost = weather.precipMm !== undefined ? clamp(weather.precipMm / 4, 0, 1) : 0.78
    const hasMeasurablePrecip = weather.precipMm !== undefined && precipBoost > 0.35

    if (icon === 'snow' || (weather.tempC <= 0 && hasMeasurablePrecip)) {
      winter = Math.max(winter, icon === 'snow' ? 0.95 : 0.65)
      snow = icon === 'snow' ? Math.max(0.75, precipBoost) : 0.28
      clouds = Math.max(0.5, cloudFrac)
    } else if (icon === 'storm') {
      storm = 0.95
      rain = Math.max(0.82, precipBoost)
      clouds = Math.max(0.85, cloudFrac)
      wetness = 0.82
    } else if (icon === 'rain') {
      rain = Math.max(0.35, precipBoost)
      clouds = Math.max(0.65, cloudFrac)
      wetness = 0.55 + rain * 0.22
    } else if (icon === 'fog') {
      fog = 0.85
      clouds = Math.max(0.45, cloudFrac)
      wetness = 0.25
    } else if (icon === 'cloudy') {
      clouds = Math.max(0.68, cloudFrac)
      wetness = 0.2
    } else if (icon === 'partly-cloudy') {
      clouds = Math.max(0.35, cloudFrac * 0.7)
      sun = isNight ? 0 : 0.38
    } else {
      clouds = cloudFrac * 0.25
      sun = isNight ? 0 : 0.68
    }
    if (weather.tempC >= 30) {
      summer = Math.max(summer, 0.82)
      winter *= 0.2
    }
  } else {
    if (absLat <= 22 && isTropWet) {
      clouds = 0.32
      wetness = 0.22
    } else if (winter > 0.6) {
      clouds = 0.22
    } else if (!isNight) {
      sun = 0.28
    }
  }

  const sum = spring + summer + autumn + winter
  const season: [number, number, number, number] =
    sum > 0.001 ? [spring / sum, summer / sum, autumn / sum, winter / sum] : [0, 0, 0, 0]

  return { season, wetness, daylight, goldenHour, rain, snow, clouds, fog, storm, sun, windKmh }
}

/**
 * Stateful 120 FPS Weather, Day/Night & Season Atmosphere Controller.
 */
export class MapAtmosphereController {
  public current: AtmosphereState = {
    season: [0, 0, 0, 0],
    wetness: 0,
    daylight: 1,
    goldenHour: 0,
    rain: 0,
    snow: 0,
    clouds: 0,
    fog: 0,
    storm: 0,
    sun: 0,
    windKmh: 12,
  }
  private drops: DropParticle[] = []
  private puffs: CloudPuff[] = []
  private stars: StarPoint[] = []
  private time = 0

  constructor() {
    for (let i = 0; i < 110; i++) {
      this.drops.push({
        x: Math.random(),
        y: Math.random(),
        speed: 0.55 + Math.random() * 0.75,
        size: 0.65 + Math.random() * 0.9,
        phase: Math.random() * Math.PI * 2,
      })
    }
    for (let i = 0; i < 24; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random() * 0.32,
        size: 0.9 + (0.65 + Math.random() * 0.9) * 0.5,
        phase: Math.random() * Math.PI * 2,
      })
    }
    for (let i = 0; i < 14; i++) {
      this.puffs.push({
        x: Math.random(),
        y: 0.08 + Math.random() * 0.84,
        rx: 0.16 + Math.random() * 0.22,
        ry: 0.07 + Math.random() * 0.1,
        speed: 0.012 + Math.random() * 0.018,
        alpha: 0.06 + Math.random() * 0.08,
      })
    }
  }

  public step(target: AtmosphereState, dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0
    this.time += safeDt
    const k = safeDt > 0 ? 1 - Math.exp(-safeDt * 2.8) : 1
    const c = this.current
    for (let i = 0; i < 4; i++) c.season[i] += (target.season[i] - c.season[i]) * k
    c.wetness += (target.wetness - c.wetness) * k
    c.daylight += (target.daylight - c.daylight) * k
    c.goldenHour += (target.goldenHour - c.goldenHour) * k
    c.rain += (target.rain - c.rain) * k
    c.snow += (target.snow - c.snow) * k
    c.clouds += (target.clouds - c.clouds) * k
    c.fog += (target.fog - c.fog) * k
    c.storm += (target.storm - c.storm) * k
    c.sun += (target.sun - c.sun) * k
    c.windKmh += (target.windKmh - c.windKmh) * k

    const windFactor = clamp(c.windKmh / 24, 0.4, 2.2)
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i]
      p.x += p.speed * windFactor * safeDt
      if (p.x - p.rx > 1.15) p.x = -p.rx - 0.1
    }
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i]
      if (c.rain > 0.04) {
        d.y += d.speed * 1.35 * safeDt
        d.x += d.speed * 0.24 * windFactor * safeDt
      } else if (c.snow > 0.04) {
        d.y += d.speed * 0.22 * safeDt
        d.x += (Math.sin(this.time * 1.8 + d.phase) * 0.05 + 0.03 * windFactor) * safeDt
      }
      if (d.y > 1.05) {
        d.y = -0.05
        d.x = Math.random()
      }
      if (d.x > 1.05) d.x -= 1.1
      if (d.x < -0.05) d.x += 1.1
    }
  }

  /** Render live in-map atmospheric weather directly onto the HiDPI overlay canvas. */
  public drawOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, fade = 1): void {
    const c = this.current
    if (fade <= 0.02) return
    ctx.save()

    // 1. Warm clear-sky solar corner glint OR golden-hour sunset glow
    if (c.sun > 0.05 || c.goldenHour > 0.05) {
      const strength = Math.max(c.sun * 0.15, c.goldenHour * 0.22) * fade
      const g = ctx.createRadialGradient(
        w * 0.86,
        h * 0.14,
        8,
        w * 0.86,
        h * 0.14,
        Math.max(w, h) * 0.62,
      )
      g.addColorStop(
        0,
        c.goldenHour > 0.3 ? `rgba(251, 146, 60, ${strength})` : `rgba(255, 224, 150, ${strength})`,
      )
      g.addColorStop(0.5, `rgba(255, 192, 110, ${strength * 0.34})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }

    // 1b. Subtle night-flight moonlight & twilight starlight shimmer
    if (c.daylight < 0.55) {
      const nightA = clamp((0.55 - c.daylight) / 0.35, 0, 1) * fade
      ctx.fillStyle = `rgba(226, 232, 240, ${0.42 * nightA})`
      for (let i = 0; i < this.stars.length; i++) {
        const s = this.stars[i]
        const twinkle = 0.5 + 0.5 * Math.sin(this.time * 2.5 + s.phase)
        ctx.globalAlpha = twinkle * 0.45 * nightA
        ctx.beginPath()
        ctx.arc(s.x * w, s.y * h, s.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    }

    // 2. Drifting volumetric cloud wisps across terrain (gorgeous under/around flying airplanes)
    if (c.clouds > 0.04) {
      for (let i = 0; i < this.puffs.length; i++) {
        const p = this.puffs[i]
        const px = p.x * w
        const py = p.y * h
        const rad = p.rx * w
        const g = ctx.createRadialGradient(px, py, rad * 0.1, px, py, rad)
        const tint = c.storm > 0.4 ? '148, 163, 184' : '226, 232, 240'
        g.addColorStop(0, `rgba(${tint}, ${p.alpha * c.clouds * 1.45 * fade})`)
        g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.ellipse(px, py, rad, p.ry * h, 0, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    // 3. Layered atmospheric fog / mist
    if (c.fog > 0.04) {
      const fg = ctx.createLinearGradient(0, h * 0.2, 0, h)
      fg.addColorStop(0, `rgba(203, 213, 225, ${0.06 * c.fog * fade})`)
      fg.addColorStop(0.55, `rgba(203, 213, 225, ${0.22 * c.fog * fade})`)
      fg.addColorStop(1, `rgba(148, 163, 184, ${0.14 * c.fog * fade})`)
      ctx.fillStyle = fg
      ctx.fillRect(0, 0, w, h)
    }

    // 4. Wind-angled rain streaks + subtle storm lightning flicker
    if (c.rain > 0.04) {
      const windTilt = clamp(c.windKmh / 28, 0.35, 1.8) * 7
      ctx.strokeStyle = `rgba(186, 230, 253, ${0.34 * c.rain * fade})`
      ctx.lineWidth = 1.05
      ctx.lineCap = 'round'
      ctx.beginPath()
      const activeCount = Math.floor(this.drops.length * clamp(c.rain, 0.25, 1))
      for (let i = 0; i < activeCount; i++) {
        const d = this.drops[i]
        const x = d.x * w
        const y = d.y * h
        const len = 11 + d.size * 10
        ctx.moveTo(x, y)
        ctx.lineTo(x + windTilt, y + len)
      }
      ctx.stroke()

      if (c.storm > 0.4) {
        const flashWave = Math.sin(this.time * 4.7) * Math.sin(this.time * 13.3)
        if (flashWave > 0.91) {
          ctx.fillStyle = `rgba(224, 242, 254, ${(flashWave - 0.91) * 1.6 * c.storm * fade})`
          ctx.fillRect(0, 0, w, h)
        }
      }
    }

    // 5. Multi-depth drifting winter snowflakes + subtle frost vignette
    if (c.snow > 0.04) {
      ctx.fillStyle = `rgba(241, 245, 249, ${0.78 * c.snow * fade})`
      const activeCount = Math.floor(this.drops.length * clamp(c.snow, 0.3, 1))
      for (let i = 0; i < activeCount; i++) {
        const d = this.drops[i]
        ctx.beginPath()
        ctx.arc(d.x * w, d.y * h, 1.1 + d.size * 1.7, 0, Math.PI * 2)
        ctx.fill()
      }
      const frost = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.35,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72,
      )
      frost.addColorStop(0, 'rgba(0,0,0,0)')
      frost.addColorStop(1, `rgba(186, 230, 253, ${0.14 * c.snow * fade})`)
      ctx.fillStyle = frost
      ctx.fillRect(0, 0, w, h)
    }

    ctx.restore()
  }
}
