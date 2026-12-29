import { clamp, fitBBoxTarget, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { planSmartLegCamera } from './cameraZoomPlanner'
import { mergeBBoxes } from './geometry'
import { MAP_THEME_BY_ID, type RasterTileSource } from './mapThemes'
import type { CompiledLeg, MapLayer } from './types'

export type TileSourceId = RasterTileSource

export interface TileEntry {
  status: 'queued' | 'loading' | 'loaded' | 'failed'
  img: HTMLImageElement
  /** Pre-decoded GPU-ready ImageBitmap for zero-stutter WebGL2 & 2D upload. */
  bitmap: ImageBitmap | null
  gen: number
  failedAt: number
  timer: ReturnType<typeof setTimeout> | null
}

const MAX_DETAIL_TILES = 512
const MAX_IN_FLIGHT = 8
const TILE_TIMEOUT_MS = 8000
const RETRY_COOLDOWN_MS = 3500

function buildTileUrl(source: TileSourceId, z: number, x: number, y: number): string {
  if (source === 'esri-satellite') return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-natgeo') return `https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-topo') return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-dark-gray') return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`
  if (source === 'osm-standard') return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
  const sub = ['a', 'b', 'c', 'd'][(x + y) & 3]
  if (source === 'carto-voyager') return `https://${sub}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}@2x.png`
  if (source === 'carto-light') return `https://${sub}.basemaps.cartocdn.com/light_all/${z}/${x}/${y}@2x.png`
  if (source === 'carto-dark') return `https://${sub}.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}@2x.png`
  return `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`
}

interface QueuedRequest {
  key: string
  source: TileSourceId
  z: number
  x: number
  y: number
  entry: TileEntry
  priority: number
}

/**
 * Multi-Zoom Pre-Decoded Bitmap Tile Manager for 120 FPS / 2K Rendering.
 *  - Decodes every tile into an `ImageBitmap` off the main render loop
 *  - Keeps `z <= 5` global overview tiles permanently resident (never evicted)
 *  - Pre-calculates AND pre-loads destination + intermediate zoom levels before playback/export
 */
export class RasterTileCache {
  private overviewCache = new Map<string, TileEntry>()
  private detailCache = new Map<string, TileEntry>()
  private queue: QueuedRequest[] = []
  private inFlight = 0
  private gen = 0
  private consecutiveFailures = 0
  private lastFallbackShown = false
  private onTileReady: () => void
  private onFallbackStateChange: (isFallback: boolean) => void

  constructor(onTileReady: () => void, onFallbackStateChange: (isFallback: boolean) => void) {
    this.onTileReady = onTileReady
    this.onFallbackStateChange = onFallbackStateChange
  }

  public get(key: string): TileEntry | undefined {
    return this.overviewCache.get(key) ?? this.detailCache.get(key)
  }

  public isVectorFallback(): boolean {
    return this.lastFallbackShown
  }

  private put(key: string, z: number, entry: TileEntry): void {
    if (z <= 5) {
      this.overviewCache.set(key, entry)
      return
    }
    this.detailCache.delete(key)
    this.detailCache.set(key, entry)
    if (this.detailCache.size > MAX_DETAIL_TILES) {
      const oldestKey = this.detailCache.keys().next().value
      if (oldestKey !== undefined) {
        const old = this.detailCache.get(oldestKey)
        if (old?.timer) clearTimeout(old.timer)
        old?.bitmap?.close()
        this.detailCache.delete(oldestKey)
      }
    }
  }

  private emitFallbackState(isBaseLayer: boolean): void {
    if (!isBaseLayer) return
    const next = this.consecutiveFailures >= 6
    if (next !== this.lastFallbackShown) {
      this.lastFallbackShown = next
      this.onFallbackStateChange(next)
    }
  }

  public request(source: TileSourceId, z: number, x: number, y: number, priority = 0): TileEntry {
    const key = `${source}/${z}/${x}/${y}`
    const existing = this.get(key)
    const now = performance.now()

    if (existing) {
      if (existing.status === 'loaded' || existing.status === 'loading' || existing.status === 'queued') {
        if (z > 5) {
          this.detailCache.delete(key)
          this.detailCache.set(key, existing)
        }
        return existing
      }
      if (now - existing.failedAt < RETRY_COOLDOWN_MS) return existing
    }

    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    const entry: TileEntry = { status: 'queued', img, bitmap: null, gen: this.gen, failedAt: 0, timer: null }
    this.put(key, z, entry)

    this.queue.push({ key, source, z, x, y, entry, priority })
    if (this.queue.length > 72) {
      this.queue.sort((a, b) => b.priority - a.priority)
      const dropped = this.queue.splice(52)
      for (const item of dropped) {
        if (item.entry.status === 'queued') {
          this.overviewCache.delete(item.key)
          this.detailCache.delete(item.key)
        }
      }
    }
    this.pumpQueue()
    return entry
  }

  public prefetchArea(
    source: TileSourceId,
    lat: number,
    lng: number,
    zoom: number,
    viewportW: number,
    viewportH: number,
  ): void {
    const tileZ = clamp(Math.floor(zoom + 0.35), 2, 16)
    const scale = TILE_SIZE * Math.pow(2, zoom)
    const maxIdx = Math.pow(2, tileZ)
    const tileWorldPx = scale / maxIdx
    const cwx = lngToWorldX(lng, scale)
    const cwy = latToWorldY(lat, scale)
    const halfW = viewportW * 0.55
    const halfH = viewportH * 0.55

    const tx0 = clamp(Math.floor((cwx - halfW) / tileWorldPx), 0, maxIdx - 1)
    const tx1 = clamp(Math.floor((cwx + halfW) / tileWorldPx), 0, maxIdx - 1)
    const ty0 = clamp(Math.floor((cwy - halfH) / tileWorldPx), 0, maxIdx - 1)
    const ty1 = clamp(Math.floor((cwy + halfH) / tileWorldPx), 0, maxIdx - 1)
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 32) return

    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        this.request(source, tileZ, tx, ty, 10)
      }
    }
  }

  private pumpQueue(): void {
    while (this.inFlight < MAX_IN_FLIGHT && this.queue.length > 0) {
      let bestIdx = 0
      for (let i = 1; i < this.queue.length; i++) {
        if (this.queue[i].priority > this.queue[bestIdx].priority) bestIdx = i
      }
      const item = this.queue.splice(bestIdx, 1)[0]
      if (!item || item.entry.gen !== this.gen) continue

      const { source, z, x, y, entry } = item
      const isBase = source !== 'esri-labels'
      entry.status = 'loading'
      this.inFlight++

      let settled = false
      const finish = (ok: boolean, bmp: ImageBitmap | null = null) => {
        if (settled) {
          bmp?.close()
          return
        }
        settled = true
        if (entry.timer) {
          clearTimeout(entry.timer)
          entry.timer = null
        }
        this.inFlight = Math.max(0, this.inFlight - 1)

        if (entry.gen !== this.gen) {
          bmp?.close()
          this.pumpQueue()
          return
        }

        if (ok && entry.img.complete && entry.img.naturalWidth > 0) {
          entry.bitmap = bmp
          entry.status = 'loaded'
          if (isBase) this.consecutiveFailures = 0
          this.emitFallbackState(isBase)
          this.onTileReady()
        } else {
          bmp?.close()
          entry.status = 'failed'
          entry.failedAt = performance.now()
          if (isBase) this.consecutiveFailures++
          this.emitFallbackState(isBase)
        }
        this.pumpQueue()
      }

      entry.timer = setTimeout(() => finish(false), TILE_TIMEOUT_MS)
      entry.img.onload = () => {
        if (typeof createImageBitmap === 'function') {
          createImageBitmap(entry.img).then(
            (bmp) => finish(true, bmp),
            () => finish(true, null),
          )
        } else {
          finish(true, null)
        }
      }
      entry.img.onerror = () => finish(false)
      entry.img.src = buildTileUrl(source, z, x, y)
    }
  }

  public resetFailures(): void {
    this.consecutiveFailures = 0
    if (this.lastFallbackShown) {
      this.lastFallbackShown = false
      this.onFallbackStateChange(false)
    }
  }

  public retryAll(): void {
    this.gen++
    this.queue = []
    this.inFlight = 0
    for (const e of this.overviewCache.values()) { if (e.timer) clearTimeout(e.timer); e.bitmap?.close() }
    for (const e of this.detailCache.values()) { if (e.timer) clearTimeout(e.timer); e.bitmap?.close() }
    this.overviewCache.clear()
    this.detailCache.clear()
    this.resetFailures()
    this.onTileReady()
  }

  /**
   * Pre-calculate & pre-decode ALL needed tile bitmaps across EVERY zoom level
   * traversed by the camera (global overviews z=2..3, every leg's target zoom,
   * intermediate zoom transitions between consecutive legs, and finale overview).
   */
  public async preloadTimelineTiles(
    mapLayer: MapLayer,
    labelsOn: boolean,
    visibleLegs: CompiledLeg[],
    hiddenLegs: CompiledLeg[],
    viewportW: number,
    viewportH: number,
    onProgress: (loaded: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const theme = MAP_THEME_BY_ID[mapLayer]
    if (!theme?.tileSource) {
      onProgress(1, 1)
      return
    }
    const baseSource = theme.tileSource
    const uniqueTiles = new Map<string, { source: TileSourceId; z: number; x: number; y: number }>()

    const addViewTiles = (src: TileSourceId, lat: number, lng: number, zoom: number, cap = 16) => {
      const tileZ = clamp(Math.floor(zoom + 0.35), 2, 14)
      const scale = TILE_SIZE * Math.pow(2, zoom)
      const maxIdx = Math.pow(2, tileZ)
      const tileWorldPx = scale / maxIdx
      const cwx = lngToWorldX(lng, scale)
      const cwy = latToWorldY(lat, scale)
      const halfW = viewportW * 0.52
      const halfH = viewportH * 0.52
      const tx0 = clamp(Math.floor((cwx - halfW) / tileWorldPx), 0, maxIdx - 1)
      const tx1 = clamp(Math.floor((cwx + halfW) / tileWorldPx), 0, maxIdx - 1)
      const ty0 = clamp(Math.floor((cwy - halfH) / tileWorldPx), 0, maxIdx - 1)
      const ty1 = clamp(Math.floor((cwy + halfH) / tileWorldPx), 0, maxIdx - 1)
      if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > cap) return
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const k = `${src}/${tileZ}/${tx}/${ty}`
          if (!uniqueTiles.has(k)) uniqueTiles.set(k, { source: src, z: tileZ, x: tx, y: ty })
        }
      }
    }

    // 1. Always pre-warm global overview zoom pyramid (z=2 and z=3)
    addViewTiles(baseSource, 24, 30, 2.1, 20)
    addViewTiles(baseSource, 24, 30, 3.0, 24)

    // 2. Pre-calculate every visible leg's smart distance/cluster zoom + transition zoom levels
    let prevFit: { centerLat: number; centerLon: number; zoom: number } | null = null
    for (let i = 0; i < visibleLegs.length; i++) {
      if (uniqueTiles.size >= 180) break
      const plan = planSmartLegCamera(visibleLegs, i, viewportW, viewportH)
      const fit = { centerLat: plan.anchorLat, centerLon: plan.anchorLng, zoom: plan.cruiseZoom }
      addViewTiles(baseSource, fit.centerLat, fit.centerLon, fit.zoom, 14)

      if (plan.cruisePull > 0.25 && uniqueTiles.size < 185) {
        addViewTiles(baseSource, fit.centerLat, fit.centerLon, Math.max(2.2, fit.zoom - plan.cruisePull), 10)
      } else if (fit.zoom > 3.5 && uniqueTiles.size < 185) {
        addViewTiles(baseSource, fit.centerLat, fit.centerLon, fit.zoom - 1.2, 10)
      }

      if (prevFit && Math.abs(fit.zoom - prevFit.zoom) >= 1.5 && uniqueTiles.size < 195) {
        addViewTiles(baseSource, (prevFit.centerLat + fit.centerLat) * 0.5, (prevFit.centerLon + fit.centerLon) * 0.5, (prevFit.zoom + fit.zoom) * 0.5, 10)
      }
      prevFit = fit
    }

    // 3. Full-timeline overview + optional labels layer for satellite
    if (visibleLegs.length > 0 && uniqueTiles.size < 210) {
      const allBBox = mergeBBoxes([...visibleLegs, ...hiddenLegs].map((l) => l.bbox))
      const finaleFit = fitBBoxTarget(allBBox, viewportW, viewportH, 10.2)
      addViewTiles(baseSource, finaleFit.centerLat, finaleFit.centerLon, finaleFit.zoom, 16)
      if (labelsOn && theme.supportsLabelsOverlay) {
        addViewTiles('esri-labels', finaleFit.centerLat, finaleFit.centerLon, Math.min(5, finaleFit.zoom), 12)
      }
    }

    const list = Array.from(uniqueTiles.entries())
    const total = list.length
    if (total === 0) {
      onProgress(1, 1)
      return
    }

    let done = 0
    const pending: Array<{ source: TileSourceId; z: number; x: number; y: number }> = []
    for (const [key, coord] of list) {
      const existing = this.get(key)
      if (existing && existing.status === 'loaded') done++
      else pending.push(coord)
    }
    onProgress(done, total)
    if (pending.length === 0) return

    let cursor = 0
    const loadOne = (item: { source: TileSourceId; z: number; x: number; y: number }) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) { resolve(); return }
        const entry = this.request(item.source, item.z, item.x, item.y, 20)
        if (entry.status === 'loaded' || entry.status === 'failed') { done++; onProgress(done, total); resolve(); return }
        const startTs = performance.now()
        const poll = () => {
          if (signal.aborted || entry.status === 'loaded' || entry.status === 'failed' || performance.now() - startTs > 4500) {
            done++; onProgress(done, total); resolve(); return
          }
          setTimeout(poll, 40)
        }
        setTimeout(poll, 40)
      })

    const workers = Array.from({ length: Math.min(6, pending.length) }, async () => {
      while (cursor < pending.length && !signal.aborted) {
        const next = pending[cursor++]
        if (next) await loadOne(next)
      }
    })
    await Promise.all(workers)
  }

  public dispose(): void {
    this.gen++
    this.queue = []
    for (const e of this.overviewCache.values()) { if (e.timer) clearTimeout(e.timer); e.bitmap?.close() }
    for (const e of this.detailCache.values()) { if (e.timer) clearTimeout(e.timer); e.bitmap?.close() }
    this.overviewCache.clear()
    this.detailCache.clear()
  }
}
