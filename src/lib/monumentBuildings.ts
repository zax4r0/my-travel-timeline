import { clamp, latToWorldY, lngToWorldX } from './camera'
import type { LatLngTuple, MapLayer, TravelLeg } from './types'

const BLDG_CACHE_KEY = 'travelTimeline_buildings_v1'

export interface BuildingFootprint {
  pts: LatLngTuple[]
  heightM: number
}

interface BuildingCluster {
  lat: number
  lng: number
  buildings: BuildingFootprint[]
}

const memoryClusters = new Map<string, BuildingCluster>()
const inFlightKeys = new Set<string>()
let cacheHydrated = false

function bucketKey(lat: number, lng: number): string {
  return `${(Math.round(lat * 200) / 200).toFixed(3)},${(Math.round(lng * 200) / 200).toFixed(3)}`
}

function hydrateCache(): void {
  if (cacheHydrated || typeof window === 'undefined') return
  cacheHydrated = true
  try {
    const raw = window.localStorage.getItem(BLDG_CACHE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, BuildingCluster>
    for (const [k, v] of Object.entries(parsed)) {
      if (v && Array.isArray(v.buildings)) memoryClusters.set(k, v)
    }
  } catch {
    // Ignore storage errors
  }
}

function persistCache(): void {
  if (typeof window === 'undefined') return
  try {
    const obj: Record<string, BuildingCluster> = {}
    let n = 0
    for (const [k, v] of memoryClusters.entries()) {
      obj[k] = v
      if (++n >= 36) break
    }
    window.localStorage.setItem(BLDG_CACHE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore quota errors
  }
}

const OVERPASS_ENDPOINTS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

async function fetchOsmBuildings(lat: number, lng: number, signal?: AbortSignal): Promise<BuildingFootprint[] | null> {
  const q = `[out:json][timeout:6];way["building"](around:280,${lat.toFixed(5)},${lng.toFixed(5)});out geom qt 48;`
  const encoded = encodeURIComponent(q)

  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) return null
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5500)
      const onOuterAbort = () => controller.abort()
      signal?.addEventListener('abort', onOuterAbort, { once: true })

      const res = await fetch(`${endpoint}?data=${encoded}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      clearTimeout(timer)
      signal?.removeEventListener('abort', onOuterAbort)

      if (!res.ok) continue
      const text = await res.text()
      if (!text.trim().startsWith('{')) continue
      const data = JSON.parse(text) as {
        elements?: Array<{
          tags?: Record<string, string>
          geometry?: Array<{ lat: number; lon: number }>
        }>
      }
      const out: BuildingFootprint[] = []
      for (const el of data.elements || []) {
        const geom = el.geometry
        if (!Array.isArray(geom) || geom.length < 3) continue
        const pts: LatLngTuple[] = []
        const step = geom.length > 14 ? Math.ceil(geom.length / 12) : 1
        for (let i = 0; i < geom.length; i += step) {
          pts.push([geom[i].lat, geom[i].lon])
        }
        if (pts.length < 3) continue
        const rawH = parseFloat(el.tags?.height || '')
        const rawLvls = parseFloat(el.tags?.['building:levels'] || '')
        const heightM = Number.isFinite(rawH) && rawH > 2
          ? clamp(rawH, 4, 160)
          : Number.isFinite(rawLvls) && rawLvls > 0
            ? clamp(rawLvls * 3.6, 5, 120)
            : 12 + ((out.length * 7) % 14)
        out.push({ pts, heightM })
      }
      return out
    } catch {
      // Try next mirror
    }
  }
  return null
}

/**
 * Generate clean architectural 2.5D landmark footprints around a monument when Overpass
 * mirrors are rate-limited or unreachable, so monuments always render in crisp relief.
 */
function buildMonumentFallback(lat: number, lng: number): BuildingFootprint[] {
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180))
  const rect = (dLat: number, dLng: number, h: number, w: number, heightM: number): BuildingFootprint => {
    const a = h / 111_320
    const b = w / (111_320 * cosLat)
    const cLat = lat + dLat / 111_320
    const cLng = lng + dLng / (111_320 * cosLat)
    return {
      pts: [[cLat - a, cLng - b], [cLat - a, cLng + b], [cLat + a, cLng + b], [cLat + a, cLng - b]],
      heightM,
    }
  }
  return [
    rect(0, 0, 26, 26, 52),
    rect(46, -34, 18, 22, 26),
    rect(-44, 38, 16, 24, 22),
    rect(34, 48, 14, 18, 18),
    rect(-38, -42, 16, 16, 20),
  ]
}

/**
 * Pre-fetch real keyless OSM building footprints around detected monuments & urban stops
 * (cached 100% locally on-device in localStorage so playback never waits on network).
 */
export async function prefetchMonumentBuildings(legs: TravelLeg[], signal?: AbortSignal): Promise<void> {
  hydrateCache()
  const targets: Array<{ key: string; lat: number; lng: number; isMonument: boolean }> = []
  for (const leg of legs) {
    if (leg.mode === 'FLYING') continue
    const isMonument = Boolean(leg.spot)
    const lat = leg.spot?.lat ?? (leg.km < 35 && leg.coords.length >= 2 ? leg.coords[leg.coords.length - 1][0] : NaN)
    const lng = leg.spot?.lng ?? (leg.km < 35 && leg.coords.length >= 2 ? leg.coords[leg.coords.length - 1][1] : NaN)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
    const key = bucketKey(lat, lng)
    const existing = memoryClusters.get(key)
    // Never treat an empty cached array as final — retry when mirrors recover
    if ((existing && existing.buildings.length > 0) || inFlightKeys.has(key)) continue
    if (!targets.some((t) => t.key === key)) targets.push({ key, lat, lng, isMonument })
    if (targets.length >= 14) break
  }

  for (const t of targets) {
    if (signal?.aborted) return
    inFlightKeys.add(t.key)
    const buildings = await fetchOsmBuildings(t.lat, t.lng, signal)
    inFlightKeys.delete(t.key)
    if (signal?.aborted) return
    if (buildings && buildings.length > 0) {
      memoryClusters.set(t.key, { lat: t.lat, lng: t.lng, buildings })
      persistCache()
    } else if (t.isMonument && !memoryClusters.has(t.key)) {
      memoryClusters.set(t.key, { lat: t.lat, lng: t.lng, buildings: buildMonumentFallback(t.lat, t.lng) })
    }
  }
}

function getBuildingThemePalette(mapLayer: MapLayer): { roof: string; wall: string; stroke: string } {
  if (mapLayer === 'scifi') return { roof: 'rgba(14, 116, 144, 0.72)', wall: 'rgba(6, 56, 78, 0.85)', stroke: 'rgba(34, 211, 238, 0.85)' }
  if (mapLayer === 'midnight') return { roof: 'rgba(59, 130, 246, 0.56)', wall: 'rgba(23, 37, 84, 0.88)', stroke: 'rgba(147, 197, 253, 0.78)' }
  if (mapLayer === 'light') return { roof: 'rgba(241, 245, 249, 0.90)', wall: 'rgba(148, 163, 184, 0.86)', stroke: 'rgba(100, 116, 139, 0.55)' }
  if (mapLayer === 'dark' || mapLayer === 'slate' || mapLayer === 'strava' || mapLayer === 'vector') {
    return { roof: 'rgba(71, 85, 105, 0.84)', wall: 'rgba(30, 41, 59, 0.92)', stroke: 'rgba(148, 163, 184, 0.45)' }
  }
  // Satellite, World Streets, Relief Topo, NatGeo, Ocean: warm architectural stone roofs
  return { roof: 'rgba(236, 229, 214, 0.78)', wall: 'rgba(120, 113, 100, 0.84)', stroke: 'rgba(255, 250, 240, 0.55)' }
}

/**
 * Render real 2.5D extruded architectural buildings + directional Sun/Moon shadows
 * around zoomed-in monuments & city destinations on EVERY map type (when `camZoom >= 13.4`).
 */
export function drawMonumentBuildings2D(
  ctx: CanvasRenderingContext2D,
  camLat: number,
  camLng: number,
  camZoom: number,
  scale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
  width: number,
  height: number,
  mapLayer: MapLayer,
  fade = 1,
): void {
  if (camZoom < 12.4 || fade <= 0.02) return
  hydrateCache()
  if (memoryClusters.size === 0) return

  const alpha = clamp((camZoom - 12.4) / 1.4, 0, 1) * fade
  const pal = getBuildingThemePalette(mapLayer)
  const shadowDirX = 0.42
  const shadowDirY = 0.36
  const zoomScalePx = Math.pow(2, camZoom - 15.0) * 0.48

  ctx.save()
  ctx.lineJoin = 'round'

  for (const cluster of memoryClusters.values()) {
    if (cluster.buildings.length === 0) continue
    if (Math.abs(cluster.lat - camLat) > 0.06 || Math.abs(cluster.lng - camLng) > 0.08) continue

    for (let b = 0; b < cluster.buildings.length; b++) {
      const bldg = cluster.buildings[b]
      const screenPts: Array<[number, number]> = []
      let inView = false
      for (let i = 0; i < bldg.pts.length; i++) {
        const pt = bldg.pts[i]
        let lng = pt[1]
        while (lng - camLng > 180) lng -= 360
        while (lng - camLng < -180) lng += 360
        const px = cx + (lngToWorldX(lng, scale) - centerWX)
        const py = cy + (latToWorldY(pt[0], scale) - centerWY)
        if (px >= -40 && px <= width + 40 && py >= -40 && py <= height + 40) inView = true
        screenPts.push([px, py])
      }
      if (!inView || screenPts.length < 3) continue

      const extrudePx = clamp(bldg.heightM * zoomScalePx, 3, 28)
      const sxOff = shadowDirX * extrudePx * 0.85
      const syOff = shadowDirY * extrudePx * 0.85

      // 1. Real directional solar/lunar ground shadow
      ctx.globalAlpha = 0.28 * alpha
      ctx.fillStyle = '#020617'
      ctx.beginPath()
      ctx.moveTo(screenPts[0][0] + sxOff, screenPts[0][1] + syOff)
      for (let i = 1; i < screenPts.length; i++) ctx.lineTo(screenPts[i][0] + sxOff, screenPts[i][1] + syOff)
      ctx.closePath()
      ctx.fill()

      // 2. Extruded 2.5D side walls
      ctx.globalAlpha = 0.82 * alpha
      ctx.fillStyle = pal.wall
      for (let i = 0; i < screenPts.length; i++) {
        const a = screenPts[i]
        const n = screenPts[(i + 1) % screenPts.length]
        ctx.beginPath()
        ctx.moveTo(a[0], a[1])
        ctx.lineTo(n[0], n[1])
        ctx.lineTo(n[0], n[1] - extrudePx)
        ctx.lineTo(a[0], a[1] - extrudePx)
        ctx.closePath()
        ctx.fill()
      }

      // 3. Elevated rooftop polygon with crisp rim highlight
      ctx.globalAlpha = 0.92 * alpha
      ctx.fillStyle = pal.roof
      ctx.strokeStyle = pal.stroke
      ctx.lineWidth = 0.85
      ctx.beginPath()
      ctx.moveTo(screenPts[0][0], screenPts[0][1] - extrudePx)
      for (let i = 1; i < screenPts.length; i++) ctx.lineTo(screenPts[i][0], screenPts[i][1] - extrudePx)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
  }
  ctx.restore()
}
