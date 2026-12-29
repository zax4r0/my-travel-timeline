import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useFreeMapCamera } from '../hooks/useFreeMapCamera'
import {
  clamp,
  fitBBoxTarget,
  latToWorldY,
  lngToWorldX,
  NativeCameraController,
  TILE_SIZE,
} from '../lib/camera'
import {
  computeTrackSignature,
  precomputeCameraTrack,
  samplePredictiveCamera,
  type PrecomputedCameraTrack,
} from '../lib/cameraDirector'
import { sampleAtProgress } from '../lib/geometry'
import { MapLibre3DEngine } from '../lib/map3dEngine'
import { computeTargetAtmosphere, MapAtmosphereController } from '../lib/mapAtmosphere'
import { MAP_THEME_BY_ID } from '../lib/mapThemes'
import { renderNativeMapFrame } from '../lib/nativeMapRenderer'
import { getExportTargetPixels } from '../lib/reelRecorder'
import { RasterTileCache } from '../lib/tileCache'
import type {
  AspectRatio,
  CanvasHudSnapshot,
  ColorGradePreset,
  CompiledLeg,
  ExportPreset,
  MapLayer,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
  ZoomKeyframe,
} from '../lib/types'
import { WebGLMapRenderer } from '../lib/webglRenderer'

export interface DrawFrameOpts {
  legs: CompiledLeg[]
  hiddenLegs?: CompiledLeg[]
  outroClusters?: OutroCluster[]
  selectedOutroClusters?: string[]
  outroStyle?: OutroStyle
  outroBackdrop?: OutroBackdrop
  activeIdx: number
  easedProgress: number
  isFinished: boolean
  finaleAlpha?: number
  pulsePhase: number
  dt: number
  speed?: number
  isPlaying?: boolean
  allowCameraStep: boolean
  currentTimeSec?: number
  hudOverlay?: CanvasHudSnapshot | null
}

export interface TravelMapHandle {
  drawFrame: (opts: DrawFrameOpts) => void
  choreographLeg: (legs: CompiledLeg[], legIdx: number, speed: number, forceSnap?: boolean) => void
  choreographFinale: (bbox: [number, number, number, number]) => void
  preloadAssets: (
    visibleLegs: CompiledLeg[],
    hiddenLegs: CompiledLeg[],
    view3D: boolean,
    onProgress: (loaded: number, total: number) => void,
    signal: AbortSignal,
  ) => Promise<void>
  retryTiles: () => void
  /** Synchronously resize canvas to exact even 2K backing pixels BEFORE MediaRecorder captures stream. */
  prepareForRecording: () => HTMLCanvasElement | null
  cancelRecordingResize: () => void
  getCanvasElement: () => HTMLCanvasElement | null
  getZoom: () => number
  zoomBy: (delta: number) => void
  fitAll: (bbox: [number, number, number, number]) => void
  isCameraAnimating: () => boolean
  getOfflineContext: () => {
    tileCache: RasterTileCache
    logicalW: number
    logicalH: number
    labelsOn: boolean
    showWeather: boolean
    showTourism: boolean
    colorGrade: ColorGradePreset
    overviewMode: boolean
    zoomKeyframes: ZoomKeyframe[]
  } | null
}

interface TravelMapProps {
  mapLayer: MapLayer
  aspectRatio: AspectRatio
  exportPreset?: ExportPreset
  colorGrade?: ColorGradePreset
  labelsOn: boolean
  showWeather: boolean
  showTourism: boolean
  view3D: boolean
  isRecording: boolean
  freePan?: boolean
  overviewMode?: boolean
  zoomKeyframes?: ZoomKeyframe[]
  onFreeInteract?: () => void
  onMapClick?: () => void
  onVectorFallbackChange?: (isFallback: boolean) => void
}

function getSafeGpuMaxEdge(canvas: HTMLCanvasElement | null): number {
  const MAX_CAP = 4096
  if (!canvas) return MAX_CAP
  try {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
    if (gl) {
      const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || MAX_CAP
      const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || MAX_CAP
      return Math.max(2048, Math.min(MAX_CAP, maxTex, maxRb))
    }
  } catch {
    // Fall back safely to 4096 if canvas context query fails
  }
  return MAX_CAP
}

/**
 * Hardware-Accelerated WebGL2 2K/120FPS Map Engine with dedicated 2D HiDPI fallback canvas
 * (automatically recovers from Chrome WebGL disabled / context loss and composites 3D Globe).
 */
export const TravelMap = forwardRef<TravelMapHandle, TravelMapProps>(function TravelMap(
  {
    mapLayer,
    aspectRatio,
    exportPreset = 'ig-1080',
    colorGrade = 'cinematic',
    labelsOn,
    showWeather,
    showTourism,
    view3D,
    isRecording,
    freePan = false,
    overviewMode = false,
    zoomKeyframes = [],
    onFreeInteract,
    onMapClick,
    onVectorFallbackChange,
  },
  ref,
) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const gl3dHostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const canvas2dOverlayRef = useRef<HTMLCanvasElement | null>(null)
  const webglRef = useRef<WebGLMapRenderer | null>(null)
  const ctx2dRef = useRef<CanvasRenderingContext2D | null>(null)
  const gl3dRef = useRef<MapLibre3DEngine | null>(null)
  const cameraTrackRef = useRef<{ key: string; track: PrecomputedCameraTrack | null }>({
    key: '',
    track: null,
  })
  const [use2DCanvas, setUse2DCanvas] = useState(false)
  const use2DCanvasRef = useRef(false)

  const cameraRef = useRef(new NativeCameraController(24, 20, 2.5))
  const atmosphereRef = useRef(new MapAtmosphereController())
  const tileCacheRef = useRef<RasterTileCache | null>(null)
  const sizeRef = useRef({ w: 360, h: 640, dpr: 2 })
  const mapLayerRef = useRef(mapLayer)
  const aspectRef = useRef(aspectRatio)
  const exportPresetRef = useRef<ExportPreset>(exportPreset)
  const colorGradeRef = useRef<ColorGradePreset>(colorGrade)
  const labelsOnRef = useRef(labelsOn)
  const showWeatherRef = useRef(showWeather)
  const showTourismRef = useRef(showTourism)
  const view3DRef = useRef(view3D)
  const isRecordingRef = useRef(isRecording)
  const prevMapLayerRef = useRef<MapLayer>(mapLayer)
  const gpuMaxEdgeRef = useRef(4096)
  const loggedRenderErrorRef = useRef(false)

  const lastOptsRef = useRef<DrawFrameOpts>({
    legs: [],
    hiddenLegs: [],
    outroClusters: [],
    selectedOutroClusters: [],
    outroStyle: 'constellation',
    outroBackdrop: 'map',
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

  const activate2DFallback = () => {
    if (!use2DCanvasRef.current) {
      use2DCanvasRef.current = true
      setUse2DCanvas(true)
    }
    if (!ctx2dRef.current && canvas2dOverlayRef.current) {
      ctx2dRef.current = canvas2dOverlayRef.current.getContext('2d', { alpha: false })
    }
  }

  const syncCanvasSize = () => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    const canvas2d = canvas2dOverlayRef.current
    if (!stage || !canvas || !canvas2d) return
    const rect = stage.getBoundingClientRect()
    if (rect.width < 10 || rect.height < 10) return
    const w = Math.round(rect.width)
    const h = Math.round(rect.height)

    let pw: number, ph: number, dpr: number
    if (isRecordingRef.current) {
      const safeGpuMax = use2DCanvasRef.current || view3DRef.current ? 4096 : gpuMaxEdgeRef.current
      ;({ pw, ph, dpr } = getExportTargetPixels(
        aspectRef.current,
        exportPresetRef.current,
        w,
        h,
        safeGpuMax,
      ))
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
      canvas.height !== ph ||
      canvas2d.width !== pw ||
      canvas2d.height !== ph
    ) {
      sizeRef.current = { w, h, dpr }
      canvas.width = pw
      canvas.height = ph
      canvas2d.width = pw
      canvas2d.height = ph
      gl3dRef.current?.resize()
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
      outroBackdrop: opts.outroBackdrop,
      activeIdx: opts.activeIdx,
      easedProgress: opts.easedProgress,
      isFinished: opts.isFinished,
      finaleAlpha: opts.finaleAlpha,
      pulsePhase: opts.pulsePhase,
      hudOverlay: opts.hudOverlay,
      atmosphere: atmosphereRef.current,
      showTourism: showTourismRef.current,
      colorGrade: colorGradeRef.current,
    }

    const paint2D = (
      bgCanvas3D: HTMLCanvasElement | null,
      project3D: ((lat: number, lng: number) => [number, number] | null) | null,
    ) => {
      if (!ctx2dRef.current && canvas2dOverlayRef.current) {
        ctx2dRef.current = canvas2dOverlayRef.current.getContext('2d', { alpha: false })
      }
      if (ctx2dRef.current) {
        renderNativeMapFrame({ ctx: ctx2dRef.current, ...baseParams, bgCanvas3D, project3D })
      }
    }

    try {
      if (view3DRef.current) {
        const gl3d = gl3dRef.current
        if (gl3d) gl3d.syncCamera(cam.lat, cam.lng, cam.zoom, opts.pulsePhase, opts.isFinished)
        const bg3d = gl3d?.isReady() ? gl3d.getCanvas() : null
        paint2D(bg3d, bg3d && gl3d ? (lat, lng) => gl3d.project(lat, lng) : null)
        return
      }

      const glRenderer = webglRef.current
      if (!use2DCanvasRef.current && glRenderer && !glRenderer.isContextLost()) {
        const ok = glRenderer.render(baseParams)
        if (ok) return
      }

      activate2DFallback()
      paint2D(null, null)
    } catch (err) {
      if (!loggedRenderErrorRef.current) {
        loggedRenderErrorRef.current = true
        console.warn('TravelMap WebGL render error, falling back to 2D canvas:', err)
      }
      activate2DFallback()
      try {
        paint2D(null, null)
      } catch (err2) {
        console.warn('TravelMap 2D fallback render error:', err2)
      }
    }
  }

  const paintRafRef = useRef(0)

  const schedulePaint = () => {
    if (paintRafRef.current) return
    paintRafRef.current = requestAnimationFrame(() => {
      paintRafRef.current = 0
      paintNow(lastOptsRef.current)
    })
  }

  const prefetchDestination = (lat: number, lng: number, zoom: number) => {
    const cache = tileCacheRef.current
    const theme = MAP_THEME_BY_ID[mapLayerRef.current]
    if (!cache || !theme?.tileSource) return
    cache.prefetchArea(
      theme.tileSource,
      lat,
      lng,
      zoom,
      sizeRef.current.w,
      sizeRef.current.h,
      sizeRef.current.dpr,
    )
  }

  const freePanRef = useRef(freePan)
  freePanRef.current = freePan
  const overviewModeRef = useRef(overviewMode)
  overviewModeRef.current = Boolean(overviewMode)
  const zoomKeyframesRef = useRef(zoomKeyframes)
  zoomKeyframesRef.current = Array.isArray(zoomKeyframes) ? zoomKeyframes : []
  const onFreeInteractRef = useRef(onFreeInteract)
  onFreeInteractRef.current = onFreeInteract

  // biome-ignore lint/correctness/useExhaustiveDependencies: schedulePaint is an imperative closure
  const handleFreePoseChange = useCallback((next: { lat: number; lng: number; zoom: number }) => {
    cameraRef.current.snapTo({ centerLat: next.lat, centerLon: next.lng, zoom: next.zoom })
    const theme = MAP_THEME_BY_ID[mapLayerRef.current]
    if (tileCacheRef.current && theme?.tileSource) {
      tileCacheRef.current.prefetchArea(
        theme.tileSource,
        next.lat,
        next.lng,
        next.zoom,
        sizeRef.current.w,
        sizeRef.current.h,
        sizeRef.current.dpr,
      )
    }
    schedulePaint()
  }, [])

  const getFreePose = useCallback(
    () => ({
      lat: cameraRef.current.lat,
      lng: cameraRef.current.lng,
      zoom: cameraRef.current.zoom,
    }),
    [],
  )

  const handleFreeInteract = useCallback(() => {
    onFreeInteractRef.current?.()
  }, [])

  useFreeMapCamera({
    ref: stageRef,
    enabled: freePan,
    getPose: getFreePose,
    onChange: handleFreePoseChange,
    onInteract: handleFreeInteract,
  })

  useImperativeHandle(ref, () => ({
    drawFrame: (opts) => {
      lastOptsRef.current = opts
      const activeLeg =
        !opts.isFinished && opts.activeIdx >= 0 && opts.activeIdx < opts.legs.length
          ? opts.legs[opts.activeIdx]
          : opts.legs[opts.legs.length - 1]
      if (opts.allowCameraStep && !freePanRef.current) {
        if (!opts.isFinished && activeLeg && opts.legs.length > 0) {
          const trackKey = computeTrackSignature(
            opts.legs,
            sizeRef.current.w,
            sizeRef.current.h,
            zoomKeyframesRef.current,
            overviewModeRef.current,
          )
          if (cameraTrackRef.current.key !== trackKey) {
            cameraTrackRef.current = {
              key: trackKey,
              track: precomputeCameraTrack(
                opts.legs,
                sizeRef.current.w,
                sizeRef.current.h,
                zoomKeyframesRef.current,
                overviewModeRef.current,
              ),
            }
          }
          const tSample =
            opts.currentTimeSec ?? activeLeg.startTime + opts.easedProgress * activeLeg.duration
          const predicted = cameraTrackRef.current.track
            ? samplePredictiveCamera(cameraTrackRef.current.track, tSample)
            : null
          if (predicted) {
            // Sub-sample speed-independent safe-frame guard: guarantees the live tracer tip
            // stays inside the visible viewport at ANY playback speed (0.25x through 9x).
            const vw = sizeRef.current.w
            const vh = sizeRef.current.h
            let { centerLat, centerLon, zoom } = predicted
            if (activeLeg.dense.length > 0 && vw > 80 && vh > 80) {
              const { tip } = sampleAtProgress(
                activeLeg.dense,
                activeLeg.cum,
                activeLeg.geoLen,
                opts.easedProgress,
              )
              const scale = TILE_SIZE * 2 ** zoom
              const padX = Math.max(32, vw * 0.14)
              const padTop = Math.max(120, vh * 0.18)
              const padBot = Math.max(80, vh * 0.15)
              const halfW = Math.max(30, vw * 0.5 - padX) / scale
              const halfTop = Math.max(30, vh * 0.5 - padTop) / scale
              const halfBot = Math.max(30, vh * 0.5 - padBot) / scale
              let nx = lngToWorldX(centerLon, 1)
              let ny = latToWorldY(centerLat, 1)
              let tipX = lngToWorldX(tip[1], 1)
              while (tipX - nx > 0.5) tipX -= 1
              while (tipX - nx < -0.5) tipX += 1
              const tipY = latToWorldY(tip[0], 1)
              if (tipX - nx > halfW) nx = tipX - halfW
              else if (tipX - nx < -halfW) nx = tipX + halfW
              if (tipY - ny > halfBot) ny = tipY - halfBot
              else if (tipY - ny < -halfTop) ny = tipY + halfTop
              const n = Math.PI - 2 * Math.PI * clamp(ny, 0.005, 0.995)
              centerLat = clamp(
                (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))),
                -82,
                82,
              )
              centerLon = (((nx % 1) + 1) % 1) * 360 - 180
            }
            cameraRef.current.snapTo({ centerLat, centerLon, zoom })
          }
        } else {
          cameraRef.current.step(opts.dt, true)
        }
      }
      const targetAtmo = computeTargetAtmosphere(
        activeLeg?.date,
        cameraRef.current.lat,
        activeLeg?.weather,
        showWeatherRef.current,
        activeLeg?.startHour,
      )
      atmosphereRef.current.step(targetAtmo, opts.dt)
      paintNow(opts)
    },
    choreographLeg: (legs, legIdx, _speed, _forceSnap = false) => {
      if (freePanRef.current) return
      syncCanvasSize()
      // Only prefetch destination tiles here — never overwrite cameraRef while cameraDirector owns playback
      const leg = legs[legIdx]
      if (leg && leg.dense.length >= 2) {
        const mid = leg.dense[Math.floor(leg.dense.length * 0.5)]
        prefetchDestination(mid[0], mid[1], Math.min(12, cameraRef.current.zoom))
      }
      const nextLeg = legs[legIdx + 1]
      if (nextLeg && nextLeg.dense.length >= 2) {
        const mid = nextLeg.dense[Math.floor(nextLeg.dense.length * 0.5)]
        prefetchDestination(mid[0], mid[1], Math.min(12, cameraRef.current.zoom))
      }
    },
    choreographFinale: (bbox) => {
      if (freePanRef.current) return
      syncCanvasSize()
      cameraRef.current.choreographFinale(bbox, sizeRef.current.w, sizeRef.current.h)
    },
    preloadAssets: async (visibleLegs, hiddenLegs, use3D, onProgress, signal) => {
      const cache = tileCacheRef.current
      const layer = mapLayerRef.current
      syncCanvasSize()
      if (!cache || !MAP_THEME_BY_ID[layer]?.tileSource || visibleLegs.length === 0) {
        onProgress(1, 1)
        return
      }
      await cache.preloadTimelineTiles(
        layer,
        labelsOnRef.current,
        visibleLegs,
        hiddenLegs,
        sizeRef.current.w,
        sizeRef.current.h,
        onProgress,
        signal,
        use3D,
        sizeRef.current.dpr,
      )
      if (!signal.aborted) paintNow(lastOptsRef.current)
    },
    retryTiles: () => {
      tileCacheRef.current?.retryAll()
    },
    prepareForRecording: () => {
      isRecordingRef.current = true
      syncCanvasSize()
      return view3DRef.current || use2DCanvasRef.current
        ? canvas2dOverlayRef.current
        : canvasRef.current
    },
    cancelRecordingResize: () => {
      if (!isRecordingRef.current) return
      isRecordingRef.current = false
      syncCanvasSize()
      paintNow(lastOptsRef.current)
    },
    getCanvasElement: () =>
      view3DRef.current || use2DCanvasRef.current ? canvas2dOverlayRef.current : canvasRef.current,
    getZoom: () => cameraRef.current.zoom,
    zoomBy: (delta) => {
      const cam = cameraRef.current
      handleFreePoseChange({ lat: cam.lat, lng: cam.lng, zoom: clamp(cam.zoom + delta, 1.5, 17.2) })
    },
    fitAll: (bbox) => {
      syncCanvasSize()
      const fit = fitBBoxTarget(bbox, sizeRef.current.w, sizeRef.current.h, 13.5)
      handleFreePoseChange({ lat: fit.centerLat, lng: fit.centerLon, zoom: fit.zoom })
    },
    isCameraAnimating: () => cameraRef.current.isAnimating(),
    getOfflineContext: () => {
      const tileCache = tileCacheRef.current
      if (!tileCache) return null
      syncCanvasSize()
      return {
        tileCache,
        logicalW: sizeRef.current.w,
        logicalH: sizeRef.current.h,
        labelsOn: labelsOnRef.current,
        showWeather: showWeatherRef.current,
        showTourism: showTourismRef.current,
        colorGrade: colorGradeRef.current,
        overviewMode: overviewModeRef.current,
        zoomKeyframes: zoomKeyframesRef.current,
      }
    },
  }))

  // biome-ignore lint/correctness/useExhaustiveDependencies: paintNow is a stable imperative closure reading refs
  useEffect(() => {
    mapLayerRef.current = mapLayer
    aspectRef.current = aspectRatio
    exportPresetRef.current = exportPreset
    colorGradeRef.current = colorGrade
    labelsOnRef.current = labelsOn
    showWeatherRef.current = showWeather
    showTourismRef.current = showTourism
    view3DRef.current = view3D
    isRecordingRef.current = isRecording
    overviewModeRef.current = Boolean(overviewMode)
    zoomKeyframesRef.current = Array.isArray(zoomKeyframes) ? zoomKeyframes : []
    if (prevMapLayerRef.current !== mapLayer) {
      prevMapLayerRef.current = mapLayer
      tileCacheRef.current?.resetFailures()
    }
    if (mapLayer === 'vector') onFallbackRef.current?.(false)
    gl3dRef.current?.setTheme(mapLayer)
    // Re-bake & repaint immediately when paused so Zoom Out / Keyframe toggles update the preview live
    const opts = lastOptsRef.current
    if (
      opts.allowCameraStep &&
      !freePanRef.current &&
      !opts.isFinished &&
      opts.legs.length > 0 &&
      opts.activeIdx >= 0 &&
      opts.activeIdx < opts.legs.length
    ) {
      const activeLeg = opts.legs[opts.activeIdx]
      const trackKey = computeTrackSignature(
        opts.legs,
        sizeRef.current.w,
        sizeRef.current.h,
        zoomKeyframesRef.current,
        overviewModeRef.current,
      )
      if (cameraTrackRef.current.key !== trackKey) {
        cameraTrackRef.current = {
          key: trackKey,
          track: precomputeCameraTrack(
            opts.legs,
            sizeRef.current.w,
            sizeRef.current.h,
            zoomKeyframesRef.current,
            overviewModeRef.current,
          ),
        }
      }
      const tSample =
        opts.currentTimeSec ?? activeLeg.startTime + opts.easedProgress * activeLeg.duration
      const predicted = cameraTrackRef.current.track
        ? samplePredictiveCamera(cameraTrackRef.current.track, tSample)
        : null
      if (predicted) cameraRef.current.snapTo(predicted)
    }
    paintNow(opts)
  }, [
    mapLayer,
    aspectRatio,
    exportPreset,
    colorGrade,
    labelsOn,
    showWeather,
    showTourism,
    view3D,
    isRecording,
    overviewMode,
    zoomKeyframes,
  ])

  // Lazily mount free MapLibre 3D Globe + 3D Buildings + 3D Terrain ONLY when user turns on 3D view
  // biome-ignore lint/correctness/useExhaustiveDependencies: imperative render helpers read current refs
  useEffect(() => {
    if (!view3D || !gl3dHostRef.current) {
      gl3dRef.current?.dispose()
      gl3dRef.current = null
      return
    }
    let cancelled = false
    const engine = new MapLibre3DEngine()
    gl3dRef.current = engine
    void engine
      .mount(gl3dHostRef.current, mapLayerRef.current, () => {
        if (!cancelled) schedulePaint()
      })
      .then(() => {
        if (cancelled) return
        syncCanvasSize()
        paintNow(lastOptsRef.current)
      })
    return () => {
      cancelled = true
      engine.dispose()
      if (gl3dRef.current === engine) gl3dRef.current = null
    }
  }, [view3D])

  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only WebGL/canvas setup using refs
  useEffect(() => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    const canvas2d = canvas2dOverlayRef.current
    if (!stage || !canvas || !canvas2d) return

    ctx2dRef.current = canvas2d.getContext('2d', { alpha: false })

    const onContextLost = (e: Event) => {
      e.preventDefault()
      activate2DFallback()
      schedulePaint()
    }
    canvas.addEventListener('webglcontextlost', onContextLost, false)

    const glRenderer = WebGLMapRenderer.tryCreate(canvas)
    if (glRenderer && !glRenderer.isContextLost()) {
      webglRef.current = glRenderer
      gpuMaxEdgeRef.current = getSafeGpuMaxEdge(canvas)
    } else {
      activate2DFallback()
    }

    const tileCache = new RasterTileCache(
      () => schedulePaint(),
      (isFallback) => onFallbackRef.current?.(isFallback),
    )
    tileCacheRef.current = tileCache

    const initSrc = MAP_THEME_BY_ID[mapLayerRef.current]?.tileSource
    if (initSrc) tileCache.prefetchArea(initSrc, 24, 20, 2.5, 400, 700)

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
      if (paintRafRef.current) cancelAnimationFrame(paintRafRef.current)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      observer?.disconnect()
      tileCache.dispose()
      tileCacheRef.current = null
      webglRef.current?.dispose()
      webglRef.current = null
      ctx2dRef.current = null
    }
  }, [])

  const show2DLayer = view3D || use2DCanvas

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-tap gesture restores UI from clean mode
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard shortcut H already toggles clean mode
    <div
      ref={stageRef}
      onClick={freePan ? undefined : onMapClick}
      className={`absolute inset-0 h-full w-full select-none bg-[#070d15] ${freePan ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
    >
      <div
        ref={gl3dHostRef}
        className={`pointer-events-none absolute inset-0 h-full w-full ${view3D ? 'opacity-0' : 'hidden'}`}
      />
      <canvas
        ref={canvasRef}
        className={`pointer-events-none absolute inset-0 block h-full w-full ${show2DLayer ? 'hidden' : ''}`}
      />
      <canvas
        ref={canvas2dOverlayRef}
        className={`pointer-events-none absolute inset-0 block h-full w-full ${show2DLayer ? '' : 'hidden'}`}
      />
    </div>
  )
})
