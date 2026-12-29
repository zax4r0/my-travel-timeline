import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { NativeCameraController } from '../lib/camera'
import { sampleAtProgress } from '../lib/geometry'
import { renderNativeMapFrame } from '../lib/nativeMapRenderer'
import { RasterTileCache } from '../lib/tileCache'
import type {
  AspectRatio,
  CanvasHudSnapshot,
  CompiledLeg,
  MapLayer,
  OutroCluster,
  OutroStyle,
} from '../lib/types'
import { WebGLMapRenderer } from '../lib/webglRenderer'

export interface DrawFrameOpts {
  legs: CompiledLeg[]
  hiddenLegs?: CompiledLeg[]
  outroClusters?: OutroCluster[]
  selectedOutroClusters?: string[]
  outroStyle?: OutroStyle
  activeIdx: number
  easedProgress: number
  isFinished: boolean
  finaleAlpha?: number
  pulsePhase: number
  dt: number
  isPlaying?: boolean
  allowCameraStep: boolean
  hudOverlay?: CanvasHudSnapshot | null
}

export interface TravelMapHandle {
  drawFrame: (opts: DrawFrameOpts) => void
  choreographLeg: (leg: CompiledLeg, speed: number, forceSnap?: boolean, nextLeg?: CompiledLeg) => void
  choreographFinale: (bbox: [number, number, number, number]) => void
  preloadAssets: (
    visibleLegs: CompiledLeg[],
    hiddenLegs: CompiledLeg[],
    onProgress: (loaded: number, total: number) => void,
    signal: AbortSignal,
  ) => Promise<void>
  retryTiles: () => void
  getCanvasElement: () => HTMLCanvasElement | null
  isCameraAnimating: () => boolean
}

interface TravelMapProps {
  mapLayer: MapLayer
  aspectRatio: AspectRatio
  labelsOn: boolean
  isRecording: boolean
  onMapClick?: () => void
  onVectorFallbackChange?: (isFallback: boolean) => void
}

function get2KTargetPixels(
  aspectRatio: AspectRatio,
  cssW: number,
  cssH: number,
): { pw: number; ph: number; dpr: number } {
  if (aspectRatio === '9:16') {
    const dpr = Math.max(2, 2560 / Math.max(1, cssH))
    return { pw: Math.round(cssW * dpr), ph: Math.round(cssH * dpr), dpr }
  }
  if (aspectRatio === '4:5') {
    const dpr = Math.max(2, 1800 / Math.max(1, cssH))
    return { pw: Math.round(cssW * dpr), ph: Math.round(cssH * dpr), dpr }
  }
  if (aspectRatio === '1:1') {
    const dpr = Math.max(2, 1440 / Math.max(1, cssH))
    return { pw: Math.round(cssW * dpr), ph: Math.round(cssH * dpr), dpr }
  }
  const dpr = Math.max(2, Math.min(3, Math.min(2560 / Math.max(1, cssW), 1440 / Math.max(1, cssH))))
  return { pw: Math.round(cssW * dpr), ph: Math.round(cssH * dpr), dpr }
}

/**
 * Hardware-Accelerated WebGL2 2K/120FPS Map Engine (with automatic 2D Canvas fallback).
 *  - `pointer-events: none` so camera & zoom are 100% program-controlled
 *  - Critically-damped spring gimbal camera with subtle live-tip tracking (zero abrupt jumps)
 *  - True 2K physical backing resolution during video export
 */
export const TravelMap = forwardRef<TravelMapHandle, TravelMapProps>(
  function TravelMap(
    { mapLayer, aspectRatio, labelsOn, isRecording, onMapClick, onVectorFallbackChange },
    ref,
  ) {
    const stageRef = useRef<HTMLDivElement | null>(null)
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const webglRef = useRef<WebGLMapRenderer | null>(null)
    const ctx2dRef = useRef<CanvasRenderingContext2D | null>(null)
    const cameraRef = useRef(new NativeCameraController(24, 20, 2.5))
    const tileCacheRef = useRef<RasterTileCache | null>(null)
    const sizeRef = useRef({ w: 360, h: 640, dpr: 2 })
    const mapLayerRef = useRef(mapLayer)
    const aspectRef = useRef(aspectRatio)
    const labelsOnRef = useRef(labelsOn)
    const isRecordingRef = useRef(isRecording)

    const lastOptsRef = useRef<DrawFrameOpts>({
      legs: [],
      hiddenLegs: [],
      outroClusters: [],
      selectedOutroClusters: [],
      outroStyle: 'constellation',
      activeIdx: -1,
      easedProgress: 0,
      isFinished: false,
      finaleAlpha: 0,
      pulsePhase: 0,
      dt: 0,
      allowCameraStep: false,
      hudOverlay: null,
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

      let pw: number
      let ph: number
      let dpr: number
      if (isRecordingRef.current) {
        const res = get2KTargetPixels(aspectRef.current, w, h)
        pw = res.pw
        ph = res.ph
        dpr = res.dpr
      } else {
        dpr = Math.min(2.5, Math.max(window.devicePixelRatio || 1, 2))
        if (Math.max(w * dpr, h * dpr) > 2560) dpr = 2560 / Math.max(w, h)
        pw = Math.round(w * dpr)
        ph = Math.round(h * dpr)
      }

      if (
        sizeRef.current.w !== w ||
        sizeRef.current.h !== h ||
        Math.abs(sizeRef.current.dpr - dpr) > 0.01 ||
        canvas.width !== pw ||
        canvas.height !== ph
      ) {
        sizeRef.current = { w, h, dpr }
        canvas.width = pw
        canvas.height = ph
      }
    }

    const paintNow = (opts: DrawFrameOpts) => {
      const tileCache = tileCacheRef.current
      if (!tileCache) return
      syncCanvasSize()
      const cam = cameraRef.current
      const baseParams = {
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
        outroStyle: opts.outroStyle,
        activeIdx: opts.activeIdx,
        easedProgress: opts.easedProgress,
        isFinished: opts.isFinished,
        finaleAlpha: opts.finaleAlpha,
        pulsePhase: opts.pulsePhase,
        hudOverlay: opts.hudOverlay,
      }

      try {
        if (webglRef.current) {
          webglRef.current.render(baseParams)
        } else if (ctx2dRef.current) {
          renderNativeMapFrame({ ctx: ctx2dRef.current, ...baseParams })
        }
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
          // Subtle live-tip tracking keeps the camera breathing gently along active legs while playing
          if (opts.isPlaying && !opts.isFinished && opts.activeIdx >= 0 && opts.activeIdx < opts.legs.length) {
            const leg = opts.legs[opts.activeIdx]
            if (leg.dense.length >= 2) {
              const { tip } = sampleAtProgress(leg.dense, leg.cum, leg.geoLen, opts.easedProgress)
              cameraRef.current.nudgeTowardTip(tip)
            }
          }
          cameraRef.current.step(opts.dt, true)
        }
        paintNow(opts)
      },
      choreographLeg: (leg, speed, forceSnap = false, nextLeg) => {
        syncCanvasSize()
        const fit = cameraRef.current.choreographLeg(
          leg,
          sizeRef.current.w,
          sizeRef.current.h,
          speed,
          forceSnap,
          nextLeg,
        )
        if (fit) prefetchDestination(fit.centerLat, fit.centerLon, fit.zoom)
      },
      choreographFinale: (bbox) => {
        syncCanvasSize()
        cameraRef.current.choreographFinale(bbox, sizeRef.current.w, sizeRef.current.h)
      },
      preloadAssets: async (visibleLegs, hiddenLegs, onProgress, signal) => {
        const cache = tileCacheRef.current
        const layer = mapLayerRef.current
        syncCanvasSize()
        if (!cache || layer === 'vector' || visibleLegs.length === 0) {
          onProgress(1, 1)
          return
        }
        await cache.preloadTimelineTiles(
          layer,
          visibleLegs,
          hiddenLegs,
          sizeRef.current.w,
          sizeRef.current.h,
          onProgress,
          signal,
        )
        if (!signal.aborted) paintNow(lastOptsRef.current)
      },
      retryTiles: () => {
        tileCacheRef.current?.retryAll()
      },
      getCanvasElement: () => canvasRef.current,
      isCameraAnimating: () => cameraRef.current.isAnimating(),
    }))

    useEffect(() => {
      mapLayerRef.current = mapLayer
      aspectRef.current = aspectRatio
      labelsOnRef.current = labelsOn
      isRecordingRef.current = isRecording
      tileCacheRef.current?.resetFailures()
      if (mapLayer === 'vector') onFallbackRef.current?.(false)
      paintNow(lastOptsRef.current)
    }, [mapLayer, aspectRatio, labelsOn, isRecording])

    useEffect(() => {
      const stage = stageRef.current
      const canvas = canvasRef.current
      if (!stage || !canvas) return

      // Prefer hardware WebGL2 GPU renderer; fall back cleanly to 2D HiDPI canvas if unsupported
      const glRenderer = WebGLMapRenderer.tryCreate(canvas)
      if (glRenderer) {
        webglRef.current = glRenderer
      } else {
        ctx2dRef.current = canvas.getContext('2d', { alpha: false, desynchronized: true })
      }

      const tileCache = new RasterTileCache(
        () => paintNow(lastOptsRef.current),
        (isFallback) => onFallbackRef.current?.(isFallback),
      )
      tileCacheRef.current = tileCache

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
        webglRef.current?.dispose()
        webglRef.current = null
        ctx2dRef.current = null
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
