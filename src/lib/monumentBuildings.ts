import { clamp, latToWorldY, lngToWorldX } from './camera'
import { isValidLatLng, normalizeLng, unwrapDeltaLng } from './geometry'
import type { LatLngTuple, MapLayer, TravelLeg } from './types'

const BLDG_CACHE_KEY = 'travelTimeline_buildings_v1'
const MAX_CLUSTER_CACHE = 36
const OVERPASS_MIN_INTERVAL_MS = 450
const OVERPASS_MAX_BACKOFF_MS = 30_000
const RETRY_COOLDOWN_MS = 60_000
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export interface BuildingFootprint {
  pts: LatLngTuple[]
  heightM: number
}

interface BuildingCluster {
  lat: number
  lng: number
  buildings: BuildingFootprint[]
  isFallback?: boolean
}

const memoryClusters = new Map<string, BuildingCluster>()
const retryAfterByKey = new Map<string, number>()
const inFlightKeys = new Set<string>()
let cacheHydrated = false
let lastOverpassAt = 0
let overpassBackoffUntil = 0
let overpassBackoffCount = 0

function snapBucket(lat: number, lng: number): { bLat: number; bLng: number; key: string } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const normLng = normalizeLng(lng)
  if (!isValidLatLng(lat, normLng)) return null
  const bLat = Math.max(-90, Math.min(90, Math.round(lat * 200) / 200))
  const bLng = normalizeLng(Math.round(normLng * 200) / 200)
  return { bLat, bLng, key: `${bLat.toFixed(3)},${bLng.toFixed(3)}` }
}

function hydrateCache(): void {
  if (cacheHydrated || typeof window === 'undefined') return
  cacheHydrated = true
  try {
    const raw = window.localStorage.getItem(BLDG_CACHE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue
      const c = v as { lat?: unknown; lng?: unknown; buildings?: unknown; isFallback?: unknown }
      if (c.isFallback) continue
      if (typeof c.lat !== 'number' || typeof c.lng !== 'number') continue
      const normLng = normalizeLng(c.lng)
      if (!isValidLatLng(c.lat, normLng) || !Array.isArray(c.buildings)) continue

      const validBuildings: BuildingFootprint[] = []
      for (const rawB of c.buildings) {
        if (!rawB || typeof rawB !== 'object') continue
        const b = rawB as { pts?: unknown; heightM?: unknown }
        if (!Array.isArray(b.pts) || b.pts.length < 3) continue
        if (typeof b.heightM !== 'number' || !Number.isFinite(b.heightM) || b.heightM <= 0) continue
        const pts: LatLngTuple[] = []
        let ok = true
        for (const p of b.pts) {
          if (
            !Array.isArray(p) ||
            p.length < 2 ||
            !Number.isFinite(p[0]) ||
            !Number.isFinite(p[1])
          ) {
            ok = false
            break
          }
          const plng = normalizeLng(p[1])
          if (!isValidLatLng(p[0], plng)) {
            ok = false
            break
          }
          pts.push([p[0], plng])
        }
        if (ok && pts.length >= 3) validBuildings.push({ pts, heightM: clamp(b.heightM, 3, 250) })
      }
      if (validBuildings.length > 0) {
        memoryClusters.set(k, { lat: c.lat, lng: normLng, buildings: validBuildings })
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function persistCache(): void {
  if (typeof window === 'undefined') return
  try {
    const entries = Array.from(memoryClusters.entries()).filter(
      ([k, v]) => !UNSAFE_KEYS.has(k) && !v.isFallback && v.buildings.length > 0,
    )
    const newest = entries.length > MAX_CLUSTER_CACHE ? entries.slice(-MAX_CLUSTER_CACHE) : entries
    const obj: Record<string, BuildingCluster> = {}
    for (const [k, v] of newest) {
      obj[k] = v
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
    if (Number.isFinite(sec) && sec > 0) return Math.min(OVERPASS_MAX_BACKOFF_MS, sec * 1000)
  }
  return Math.min(OVERPASS_MAX_BACKOFF_MS, 2000 * Math.pow(2, Math.min(attempt, 4)))
}

function parseHeightMeters(raw?: string): number | null {
  if (!raw) return null
  const trimmed = raw.trim().toLowerCase()
  const num = parseFloat(trimmed)
  if (!Number.isFinite(num) || num <= 0) return null
  if (trimmed.includes("'") || /\b(ft|feet|foot)\b/.test(trimmed)) {
    return num * 0.3048
  }
  return num
}

async function fetchOsmBuildings(
  bucketLat: number,
  bucketLng: number,
  signal?: AbortSignal,
): Promise<BuildingFootprint[] | null> {
  const q = `[out:json][timeout:6];way["building"](around:280,${bucketLat.toFixed(3)},${bucketLng.toFixed(3)});out geom qt 48;`
  const encoded = encodeURIComponent(q)

  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) return null
    const waitMs =
      Math.max(lastOverpassAt + OVERPASS_MIN_INTERVAL_MS, overpassBackoffUntil) - Date.now()
    if (waitMs > 0) {
      const ok = await waitWithAbort(waitMs, signal)
      if (!ok) return null
    }
    lastOverpassAt = Date.now()

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5500)
    const onOuterAbort = () => controller.abort()
    signal?.addEventListener('abort', onOuterAbort, { once: true })

    try {
      const res = await fetch(`${endpoint}?data=${encoded}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })

      if (res.status === 429 || res.status === 503) {
        const delay = parseRetryAfterMs(res.headers.get('Retry-After'), overpassBackoffCount++)
        overpassBackoffUntil = Math.max(overpassBackoffUntil, Date.now() + delay)
        continue
      }
      if (!res.ok) continue
      overpassBackoffCount = 0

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
          const g = geom[i]
          if (!g || !Number.isFinite(g.lat) || !Number.isFinite(g.lon)) continue
          const lng = normalizeLng(g.lon)
          if (isValidLatLng(g.lat, lng)) pts.push([g.lat, lng])
        }
        if (pts.length < 3) continue
        const rawH = parseHeightMeters(el.tags?.height)
        const rawLvls = parseFloat(el.tags?.['building:levels'] || '')
        const heightM =
          rawH !== null && rawH > 2
            ? clamp(rawH, 4, 160)
            : Number.isFinite(rawLvls) && rawLvls > 0
              ? clamp(rawLvls * 3.6, 5, 120)
              : 12 + ((out.length * 7) % 14)
        out.push({ pts, heightM })
      }
      return out
    } catch {
      // Try next mirror
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onOuterAbort)
    }
  }
  return null
}

/**
 * Pre-fetch real keyless OSM building footprints around detected monuments & urban stops
 * (cached locally in localStorage so playback never waits on network).
 */
export async function prefetchMonumentBuildings(
  legs: TravelLeg[],
  signal?: AbortSignal,
): Promise<void> {
  hydrateCache()
  const now = Date.now()
  const targets: Array<{ key: string; lat: number; lng: number }> = []
  for (const leg of legs) {
    if (leg.mode === 'FLYING') continue
    const lat =
      leg.spot?.lat ??
      (leg.km < 35 && leg.coords.length >= 2 ? leg.coords[leg.coords.length - 1][0] : NaN)
    const lng =
      leg.spot?.lng ??
      (leg.km < 35 && leg.coords.length >= 2 ? leg.coords[leg.coords.length - 1][1] : NaN)
    const bucket = snapBucket(lat, lng)
    if (!bucket) continue
    const existing = memoryClusters.get(bucket.key)
    const retryAfter = retryAfterByKey.get(bucket.key) ?? 0
    if (
      (existing && !existing.isFallback && existing.buildings.length > 0) ||
      inFlightKeys.has(bucket.key) ||
      now < retryAfter
    ) {
      continue
    }
    if (!targets.some((t) => t.key === bucket.key)) {
      targets.push({ key: bucket.key, lat: bucket.bLat, lng: bucket.bLng })
    }
    if (targets.length >= 14) break
  }

  if (targets.length === 0) return
  for (const t of targets) inFlightKeys.add(t.key)

  try {
    for (const t of targets) {
      if (signal?.aborted) return
      const buildings = await fetchOsmBuildings(t.lat, t.lng, signal)
      if (signal?.aborted) return
      if (buildings && buildings.length > 0) {
        retryAfterByKey.delete(t.key)
        memoryClusters.delete(t.key)
        memoryClusters.set(t.key, { lat: t.lat, lng: t.lng, buildings })
        persistCache()
      } else {
        // Leave cluster empty (no fake 52 m boxes) and back off briefly before retrying
        retryAfterByKey.set(t.key, Date.now() + RETRY_COOLDOWN_MS)
      }
    }
  } finally {
    for (const t of targets) inFlightKeys.delete(t.key)
  }
}

function getBuildingThemePalette(mapLayer: MapLayer): {
  roof: string
  wall: string
  stroke: string
} {
  if (mapLayer === 'scifi')
    return {
      roof: 'rgba(14, 116, 144, 0.72)',
      wall: 'rgba(6, 56, 78, 0.85)',
      stroke: 'rgba(34, 211, 238, 0.85)',
    }
  if (mapLayer === 'midnight')
    return {
      roof: 'rgba(59, 130, 246, 0.56)',
      wall: 'rgba(23, 37, 84, 0.88)',
      stroke: 'rgba(147, 197, 253, 0.78)',
    }
  if (mapLayer === 'light')
    return {
      roof: 'rgba(241, 245, 249, 0.90)',
      wall: 'rgba(148, 163, 184, 0.86)',
      stroke: 'rgba(100, 116, 139, 0.55)',
    }
  if (
    mapLayer === 'dark' ||
    mapLayer === 'slate' ||
    mapLayer === 'strava' ||
    mapLayer === 'vector'
  ) {
    return {
      roof: 'rgba(71, 85, 105, 0.84)',
      wall: 'rgba(30, 41, 59, 0.92)',
      stroke: 'rgba(148, 163, 184, 0.45)',
    }
  }
  return {
    roof: 'rgba(236, 229, 214, 0.78)',
    wall: 'rgba(120, 113, 100, 0.84)',
    stroke: 'rgba(255, 250, 240, 0.55)',
  }
}

/**
 * Render real 2.5D extruded architectural buildings + directional Sun/Moon shadows
 * around zoomed-in monuments & city destinations (when `camZoom >= 12.4`).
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

  const drawList: Array<{ screenPts: Array<[number, number]>; extrudePx: number; sortY: number }> =
    []

  for (const cluster of memoryClusters.values()) {
    if (cluster.buildings.length === 0 || cluster.isFallback) continue
    if (
      Math.abs(cluster.lat - camLat) > 0.06 ||
      Math.abs(unwrapDeltaLng(cluster.lng - camLng)) > 0.08
    )
      continue

    for (let b = 0; b < cluster.buildings.length; b++) {
      const bldg = cluster.buildings[b]
      const screenPts: Array<[number, number]> = []
      let inView = false
      let maxY = -Infinity
      for (let i = 0; i < bldg.pts.length; i++) {
        const pt = bldg.pts[i]
        const lng = camLng + unwrapDeltaLng(pt[1] - camLng)
        const px = cx + (lngToWorldX(lng, scale) - centerWX)
        const py = cy + (latToWorldY(pt[0], scale) - centerWY)
        if (px >= -40 && px <= width + 40 && py >= -40 && py <= height + 40) inView = true
        if (py > maxY) maxY = py
        screenPts.push([px, py])
      }
      if (!inView || screenPts.length < 3) continue
      const extrudePx = clamp(bldg.heightM * zoomScalePx, 3, 28)
      drawList.push({ screenPts, extrudePx, sortY: maxY })
    }
  }

  if (drawList.length === 0) return
  // Back-to-front painter's order so foreground roofs cleanly occlude buildings behind them
  drawList.sort((a, b) => a.sortY - b.sortY)

  ctx.save()
  ctx.lineJoin = 'round'

  for (let idx = 0; idx < drawList.length; idx++) {
    const { screenPts, extrudePx } = drawList[idx]
    const sxOff = shadowDirX * extrudePx * 0.85
    const syOff = shadowDirY * extrudePx * 0.85

    // 1. Directional solar/lunar ground shadow
    ctx.globalAlpha = 0.28 * alpha
    ctx.fillStyle = '#020617'
    ctx.beginPath()
    ctx.moveTo(screenPts[0][0] + sxOff, screenPts[0][1] + syOff)
    for (let i = 1; i < screenPts.length; i++)
      ctx.lineTo(screenPts[i][0] + sxOff, screenPts[i][1] + syOff)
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
    for (let i = 1; i < screenPts.length; i++)
      ctx.lineTo(screenPts[i][0], screenPts[i][1] - extrudePx)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}
