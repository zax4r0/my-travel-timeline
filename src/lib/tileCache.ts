import { clamp, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { type RasterTileSource } from './mapThemes'
import { planTimelineTileSet } from './tilePreloaderPlanner'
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
  waiters: Array<() => void>
}

const MAX_OVERVIEW_TILES = 1200
const MAX_DETAIL_TILES = 2000
const MAX_IN_FLIGHT = 16
const DEM_CONCURRENCY = 6
const TILE_TIMEOUT_MS = 8000
const RETRY_COOLDOWN_MS = 3500

/**
 * Maximum verified zoom level per keyless Esri tile source so we NEVER request
 * zoom levels that return "Map data not yet available" placeholder tiles.
 */
export function getSourceMaxZoom(source: TileSourceId): number {
  if (source === 'esri-ocean') return 9
  if (source === 'esri-natgeo') return 10
  if (source === 'esri-labels') return 15
  if (source === 'esri-satellite' || source === 'esri-streets' || source === 'esri-topo') return 17
  return 16
}

/**
 * Single shared zoom-level selector used identically by the preloader, WebGL2 renderer,
 * and 2D renderer so pre-cached tiles ALWAYS match runtime cache keys 1:1.
 */
export function pickTileZoom(zoom: number, dpr: number, source: TileSourceId): number {
  const offset = dpr >= 4.0 ? 1.85 : dpr >= 2.6 ? 1.15 : dpr >= 1.6 ? 0.55 : 0.35
  return clamp(Math.floor(zoom + offset), 2, getSourceMaxZoom(source))
}

function buildTileUrl(source: TileSourceId, z: number, x: number, y: number): string {
  if (source === 'esri-satellite')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-streets')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-natgeo')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-topo')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-ocean')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-dark-gray')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`
  if (source === 'esri-light-gray')
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`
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
 *  - Caps both `z <= 5` overview and `z > 5` detail caches with LRU eviction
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

  private releaseEntry(entry: TileEntry, cancelNetwork: boolean): void {
    if (entry.timer) {
      clearTimeout(entry.timer)
      entry.timer = null
    }
    if (cancelNetwork && (entry.status === 'loading' || entry.status === 'queued')) {
      entry.status = 'failed'
      entry.img.onload = null
      entry.img.onerror = null
      entry.img.src = ''
    }
    entry.bitmap?.close()
    entry.bitmap = null
    this.flushWaiters(entry)
  }

  private put(key: string, z: number, entry: TileEntry): void {
    const cache = z <= 5 ? this.overviewCache : this.detailCache
    const maxSize = z <= 5 ? MAX_OVERVIEW_TILES : MAX_DETAIL_TILES
    cache.delete(key)
    cache.set(key, entry)
    if (cache.size > maxSize) {
      const oldestKey = cache.keys().next().value
      if (oldestKey !== undefined) {
        const old = cache.get(oldestKey)
        if (old) this.releaseEntry(old, false)
        cache.delete(oldestKey)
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
      if (
        existing.status === 'loaded' ||
        existing.status === 'loading' ||
        existing.status === 'queued'
      ) {
        if (existing.status === 'queued') {
          for (let i = 0; i < this.queue.length; i++) {
            if (this.queue[i].entry === existing && priority > this.queue[i].priority) {
              this.queue[i].priority = priority
              break
            }
          }
        }
        const cache = z <= 5 ? this.overviewCache : this.detailCache
        cache.delete(key)
        cache.set(key, existing)
        return existing
      }
      if (now - existing.failedAt < RETRY_COOLDOWN_MS) return existing
    }

    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    const entry: TileEntry = {
      status: 'queued',
      img,
      bitmap: null,
      gen: this.gen,
      failedAt: 0,
      timer: null,
      waiters: [],
    }
    this.put(key, z, entry)

    this.queue.push({ key, source, z, x, y, entry, priority })
    if (this.queue.length > 160) {
      this.queue.sort((a, b) => b.priority - a.priority)
      const dropped = this.queue.splice(128)
      for (const item of dropped) {
        if (item.entry.status === 'queued') {
          item.entry.status = 'failed'
          item.entry.failedAt = now
          this.flushWaiters(item.entry)
          this.overviewCache.delete(item.key)
          this.detailCache.delete(item.key)
        }
      }
    }
    this.pumpQueue()
    return entry
  }

  private flushWaiters(entry: TileEntry): void {
    if (entry.waiters.length === 0) return
    const list = entry.waiters.splice(0)
    for (let i = 0; i < list.length; i++) list[i]()
  }

  public prefetchArea(
    source: TileSourceId,
    lat: number,
    lng: number,
    zoom: number,
    viewportW: number,
    viewportH: number,
    dpr = 2,
  ): void {
    const tileZ = pickTileZoom(zoom, dpr, source)
    const scale = TILE_SIZE * Math.pow(2, zoom)
    const maxIdx = Math.pow(2, tileZ)
    const tileWorldPx = scale / maxIdx
    const cwx = lngToWorldX(lng, scale)
    const cwy = latToWorldY(lat, scale)
    const halfW = viewportW * 0.55
    const halfH = viewportH * 0.55

    const rawTx0 = Math.floor((cwx - halfW) / tileWorldPx)
    const rawTx1 = Math.floor((cwx + halfW) / tileWorldPx)
    const ty0 = clamp(Math.floor((cwy - halfH) / tileWorldPx), 0, maxIdx - 1)
    const ty1 = clamp(Math.floor((cwy + halfH) / tileWorldPx), 0, maxIdx - 1)
    if ((rawTx1 - rawTx0 + 1) * (ty1 - ty0 + 1) > 32) return

    for (let ty = ty0; ty <= ty1; ty++) {
      for (let rawTx = rawTx0; rawTx <= rawTx1; rawTx++) {
        const tx = ((rawTx % maxIdx) + maxIdx) % maxIdx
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

        if (entry.gen !== this.gen) {
          bmp?.close()
          this.flushWaiters(entry)
          return
        }

        this.inFlight = Math.max(0, this.inFlight - 1)

        if (ok && entry.img.complete && entry.img.naturalWidth > 0) {
          entry.bitmap = bmp
          entry.status = 'loaded'
          if (isBase) this.consecutiveFailures = 0
          this.emitFallbackState(isBase)
          this.flushWaiters(entry)
          this.onTileReady()
        } else {
          bmp?.close()
          entry.status = 'failed'
          entry.failedAt = performance.now()
          if (isBase) this.consecutiveFailures++
          this.emitFallbackState(isBase)
          this.flushWaiters(entry)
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

  private clearCaches(): void {
    for (const e of this.overviewCache.values()) this.releaseEntry(e, true)
    for (const e of this.detailCache.values()) this.releaseEntry(e, true)
    this.overviewCache.clear()
    this.detailCache.clear()
  }

  public retryAll(): void {
    this.gen++
    this.queue = []
    this.inFlight = 0
    this.clearCaches()
    this.resetFailures()
    this.onTileReady()
  }

  /**
   * Pre-calculate & pre-decode ALL needed tile bitmaps across every zoom level
   * traversed by the camera (plus 3D Terrarium DEM tiles when 3D Globe is ON)
   * so assets are warmed before playback.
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
    view3D = false,
    dpr = 2,
  ): Promise<void> {
    const { tiles: uniqueTiles, demUrls: demList } = planTimelineTileSet(
      mapLayer,
      labelsOn,
      visibleLegs,
      hiddenLegs,
      viewportW,
      viewportH,
      view3D,
      dpr,
      pickTileZoom,
    )

    const list = Array.from(uniqueTiles.entries())
    const total = list.length + demList.length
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

    let cursor = 0
    const loadOne = (item: { source: TileSourceId; z: number; x: number; y: number }) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve()
          return
        }
        const entry = this.request(item.source, item.z, item.x, item.y, 20)
        if (entry.status === 'loaded' || entry.status === 'failed') {
          done++
          onProgress(done, total)
          resolve()
          return
        }
        let finished = false
        const finishOne = () => {
          if (finished) return
          finished = true
          clearTimeout(guardTimer)
          signal.removeEventListener('abort', finishOne)
          done++
          onProgress(done, total)
          resolve()
        }
        const guardTimer = setTimeout(finishOne, TILE_TIMEOUT_MS + 500)
        signal.addEventListener('abort', finishOne, { once: true })
        entry.waiters.push(finishOne)
      })

    const workers = Array.from({ length: Math.min(MAX_IN_FLIGHT, pending.length) }, async () => {
      while (cursor < pending.length && !signal.aborted) {
        const next = pending[cursor++]
        if (next) await loadOne(next)
      }
    })

    // Warm 3D Globe elevation DEM tiles with bounded concurrency and body consumption
    let demCursor = 0
    const demWorkers = Array.from(
      { length: Math.min(DEM_CONCURRENCY, demList.length) },
      async () => {
        while (demCursor < demList.length && !signal.aborted) {
          const url = demList[demCursor++]
          if (!url) break
          try {
            const res = await fetch(url, { mode: 'cors', signal })
            if (res.ok) await res.arrayBuffer()
          } catch {
            // Ignore individual DEM warm failures
          } finally {
            done++
            onProgress(done, total)
          }
        }
      },
    )

    await Promise.all([...workers, ...demWorkers])
  }

  public dispose(): void {
    this.gen++
    this.queue = []
    this.inFlight = 0
    this.clearCaches()
  }
}
