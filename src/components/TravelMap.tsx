import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { NativeCameraController } from '../lib/camera'
import { renderNativeMapFrame } from '../lib/nativeMapRenderer'
import { RasterTileCache } from '../lib/tileCache'
import type { CanvasHudSnapshot, CompiledLeg, MapLayer, OutroCluster } from '../lib/types'

export interface DrawFrameOpts {
  legs: CompiledLeg[]
  hiddenLegs?: CompiledLeg[]
  outroClusters?: OutroCluster[]
  selectedOutroClusters?: string[]
  activeIdx: number
  easedProgress: number
  isFinished: boolean
  finaleAlpha?: number
  pulsePhase: number
  dt: number
  allowCameraStep: boolean
  hudOverlay?: CanvasHudSnapshot | null
}

export interface TravelMapHandle {
  /** Advance smooth 120 FPS programmatic camera & paint the native HiDPI canvas. */
  drawFrame: (opts: DrawFrameOpts) => void
  choreographLeg: (leg: CompiledLeg, speed: number, forceSnap?: boolean) => void
  choreographFinale: (bbox: [number, number, number, number]) => void
  retryTiles: () => void
  getCanvasElement: () => HTMLCanvasElement | null
  isCameraAnimating: () => boolean
}

interface TravelMapProps {
  mapLayer: MapLayer
  labelsOn: boolean
  onMapClick?: () => void
  onVectorFallbackChange?: (isFallback: boolean) => void
}

/**
 * 100% Native 2D HiDPI <canvas> Web Mercator Map Engine (Zero Leaflet, Zero CDN dependencies).
 *
 * Designed for 120 FPS with zero glitches and zero blank frames:
 *  - Canvas has `pointer-events: none` so zoom & pan are 100% program-controlled
 *  - Pre-warms destination leg tiles while flying so imagery is ready before arrival
 *  - Permanent overview tiles (z <= 5) + bounded concurrency queue prevent zoom loading stalls
 */
export const TravelMap = forwardRef<TravelMapHandle, TravelMapProps>(
  function TravelMap({ mapLayer, labelsOn, onMapClick, onVectorFallbackChange }, ref) {
    const stageRef = useRef<HTMLDivElement | null>(null)
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null)
    const cameraRef = useRef(new NativeCameraController(24, 20, 2.5))
    const tileCacheRef = useRef<RasterTileCache | null>(null)
    const sizeRef = useRef({ w: 360, h: 640, dpr: 1 })
    const mapLayerRef = useRef(mapLayer)
    const labelsOnRef = useRef(labelsOn)
    const lastOptsRef = useRef<DrawFrameOpts>({
      legs: [],
      hiddenLegs: [],
      activeIdx: -1,
      easedProgress: 0,
      isFinished: false,
      finaleAlpha: 0,
      pulsePhase: 0,
      dt: 0,
      allowCameraStep: false,
    })

    const onFallbackRef = useRef(onVectorFallbackChange)
    onFallbackRef.current = onVectorFallbackChange

    const syncCanvasSize = () => {
      const stage = stageRef.current
      const canvas = canvasRef.current
      if (!stage || !canvas) return
      const rect = stage.getBoundingClientRect()
      if (rect.width < 10 || rect.height < 10) return
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (
        sizeRef.current.w !== w ||
        sizeRef.current.h !== h ||
        sizeRef.current.dpr !== dpr ||
        canvas.width === 0
      ) {
        sizeRef.current = { w, h, dpr }
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
    }

    const paintNow = (opts: DrawFrameOpts) => {
      const ctx = ctxRef.current
      const tileCache = tileCacheRef.current
      if (!ctx || !tileCache) return
      syncCanvasSize()
      const cam = cameraRef.current
      try {
        renderNativeMapFrame({
          ctx,
          width: sizeRef.current.w,
          height: sizeRef.current.h,
          dpr: sizeRef.current.dpr,
          camLat: cam.lat,
          camLng: cam.lng,
          camZoom: cam.zoom,
          isFastZooming: cam.isFastZooming(),
          mapLayer: mapLayerRef.current,
          labelsOn: labelsOnRef.current,
          tileCache,
          legs: opts.legs,
          hiddenLegs: opts.hiddenLegs,
          outroClusters: opts.outroClusters,
          selectedOutroClusters: opts.selectedOutroClusters,
          activeIdx: opts.activeIdx,
          easedProgress: opts.easedProgress,
          isFinished: opts.isFinished,
          finaleAlpha: opts.finaleAlpha,
          pulsePhase: opts.pulsePhase,
          hudOverlay: opts.hudOverlay,
        })
      } catch {
        // Recover gracefully so 120 FPS rAF loop never dies
      }
    }

    const prefetchDestination = (lat: number, lng: number, zoom: number) => {
      const cache = tileCacheRef.current
      const layer = mapLayerRef.current
      if (!cache || layer === 'vector') return
      cache.prefetchArea(layer, lat, lng, zoom, sizeRef.current.w, sizeRef.current.h)
    }

    useImperativeHandle(ref, () => ({
      drawFrame: (opts) => {
        lastOptsRef.current = opts
        if (opts.allowCameraStep) {
          cameraRef.current.step(opts.dt, true)
        }
        paintNow(opts)
      },
      choreographLeg: (leg, speed, forceSnap = false) => {
        syncCanvasSize()
        const fit = cameraRef.current.choreographLeg(
          leg,
          sizeRef.current.w,
          sizeRef.current.h,
          speed,
          forceSnap,
        )
        if (fit) prefetchDestination(fit.centerLat, fit.centerLon, fit.zoom)
      },
      choreographFinale: (bbox) => {
        syncCanvasSize()
        cameraRef.current.choreographFinale(bbox, sizeRef.current.w, sizeRef.current.h)
      },
      retryTiles: () => {
        tileCacheRef.current?.retryAll()
      },
      getCanvasElement: () => canvasRef.current,
      isCameraAnimating: () => cameraRef.current.isAnimating(),
    }))

    useEffect(() => {
      mapLayerRef.current = mapLayer
      labelsOnRef.current = labelsOn
      tileCacheRef.current?.resetFailures()
      if (mapLayer === 'vector') onFallbackRef.current?.(false)
      paintNow(lastOptsRef.current)
    }, [mapLayer, labelsOn])

    useEffect(() => {
      const stage = stageRef.current
      const canvas = canvasRef.current
      if (!stage || !canvas) return

      ctxRef.current = canvas.getContext('2d', { alpha: false, desynchronized: true })
      const tileCache = new RasterTileCache(
        () => paintNow(lastOptsRef.current),
        (isFallback) => onFallbackRef.current?.(isFallback),
      )
      tileCacheRef.current = tileCache

      // Pre-warm global overview tiles (z=2,3) immediately so ancestor fallback is instant
      if (mapLayerRef.current !== 'vector') {
        tileCache.prefetchArea(mapLayerRef.current, 24, 20, 2.5, 400, 700)
      }

      syncCanvasSize()
      paintNow(lastOptsRef.current)

      const observer =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              syncCanvasSize()
              paintNow(lastOptsRef.current)
            })
          : null
      observer?.observe(stage)

      return () => {
        observer?.disconnect()
        tileCache.dispose()
        tileCacheRef.current = null
        ctxRef.current = null
      }
    }, [])

    return (
      <div
        ref={stageRef}
        onClick={onMapClick}
        className="absolute inset-0 h-full w-full select-none bg-[#070d15]"
      >
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 block h-full w-full"
        />
      </div>
    )
  },
)
