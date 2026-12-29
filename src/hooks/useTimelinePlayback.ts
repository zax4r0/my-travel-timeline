import { useCallback, useEffect, useRef, useState } from 'react'
import { legEaseProgress } from '../lib/cameraDirector'
import { formatKm, mergeBBoxes, smootherstep } from '../lib/geometry'
import { buildExportFileName, promptMp4SaveHandle } from '../lib/offlineEncoder'
import {
  renderOfflineVideo,
  sampleSpeedAt,
  type OfflineRenderProgress,
} from '../lib/offlineVideoRenderer'
import { FINALE_OUTRO_SEC } from '../lib/pacingEngine'
import {
  EXPORT_PRESET_BY_ID,
  getExportTargetPixels,
  type ReelRecorderSession,
} from '../lib/reelRecorder'
import type {
  AspectRatio,
  CanvasHudSnapshot,
  CompiledLeg,
  ExportFps,
  ExportPreset,
  HudFontId,
  MapLayer,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
  SpeedKeyframe,
  ZoomKeyframe,
} from '../lib/types'
import type { TravelMapHandle } from '../components/TravelMap'
import { useTilePreloader } from './useTilePreloader'
import { useTimelineShortcuts } from './useTimelineShortcuts'

interface PlaybackOptions {
  compiled: CompiledLeg[]
  hiddenCompiled: CompiledLeg[]
  outroClusters: OutroCluster[]
  selectedOutroClusters: string[]
  outroStyle: OutroStyle
  outroBackdrop: OutroBackdrop
  hudFont: HudFontId
  mapLayer: MapLayer
  aspectRatio: AspectRatio
  exportPreset: ExportPreset
  exportFps?: ExportFps
  view3D: boolean
  overviewMode?: boolean
  zoomKeyframes?: ZoomKeyframe[]
  speedKeyframes?: SpeedKeyframe[]
  showWeather: boolean
  speed: number
  onSpeedChange: (speed: number) => void
  totalDuration: number
  totalKm: number
  grandTotalKm: number
  title: string
  mapHandleRef: React.RefObject<TravelMapHandle | null>
  onToggleClean: () => void
  showToast: (msg: string) => void
  onAutoShowLeg: (legId: string) => void
}

/**
 * Owns the 120 FPS requestAnimationFrame loop, direct DOM HUD refs,
 * 3-second pure-black 3-cluster outro, and automatic Canvas Video Recording export.
 */
export function useTimelinePlayback({
  compiled,
  hiddenCompiled,
  outroClusters,
  selectedOutroClusters,
  outroStyle,
  outroBackdrop,
  hudFont,
  mapLayer,
  aspectRatio,
  exportPreset,
  exportFps = 60,
  view3D,
  overviewMode: _overviewMode = false,
  zoomKeyframes: _zoomKeyframes = [],
  speedKeyframes = [],
  showWeather,
  speed,
  onSpeedChange,
  totalDuration,
  totalKm,
  grandTotalKm,
  title,
  mapHandleRef,
  onToggleClean,
  showToast,
  onAutoShowLeg,
}: PlaybackOptions) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [renderProgress, setRenderProgress] = useState<OfflineRenderProgress | null>(null)
  const offlineAbortRef = useRef<AbortController | null>(null)
  const setSpeed = onSpeedChange
  const [activeLegId, setActiveLegId] = useState<string | null>(null)
  const preloadStatus = useTilePreloader(
    compiled,
    hiddenCompiled,
    mapLayer,
    view3D,
    aspectRatio,
    mapHandleRef,
  )
  const preloadReadyRef = useRef(preloadStatus.ready)
  preloadReadyRef.current = preloadStatus.ready

  const hudDistRef = useRef<HTMLDivElement | null>(null)
  const hudMonthRef = useRef<HTMLDivElement | null>(null)
  const hudTextRef = useRef<HTMLSpanElement | null>(null)
  const hudSubRef = useRef<HTMLSpanElement | null>(null)
  const frameFillRef = useRef<HTMLDivElement | null>(null)
  const counterRef = useRef<HTMLSpanElement | null>(null)
  const fillRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)

  const currentTimeRef = useRef(0)
  const isPlayingRef = useRef(false)
  const isRecordingRef = useRef(false)
  const recorderRef = useRef<ReelRecorderSession | null>(null)
  const speedRef = useRef(1)
  const lastTsRef = useRef(0)
  const pulsePhaseRef = useRef(0)
  const activeIdxRef = useRef(-1)
  const fittedIdxRef = useRef(-1)
  const finaleRef = useRef(false)
  const rafIdRef = useRef(0)
  const tickRef = useRef<(ts: number) => void>(() => {})

  const compiledRef = useRef(compiled)
  const hiddenRef = useRef(hiddenCompiled)
  const clustersRef = useRef(outroClusters)
  const selectedClustersRef = useRef(selectedOutroClusters)
  const outroStyleRef = useRef(outroStyle)
  const outroBackdropRef = useRef(outroBackdrop)
  const hudFontRef = useRef(hudFont)
  const exportPresetRef = useRef<ExportPreset>(exportPreset)
  const exportFpsRef = useRef<ExportFps>(exportFps)
  const speedKeyframesRef = useRef<SpeedKeyframe[]>(speedKeyframes)
  const showWeatherRef = useRef(showWeather)
  const totalDurRef = useRef(totalDuration)
  const totalKmRef = useRef(totalKm)
  const grandKmRef = useRef(grandTotalKm)
  const titleRef = useRef(title)

  compiledRef.current = compiled
  hiddenRef.current = hiddenCompiled
  clustersRef.current = outroClusters
  selectedClustersRef.current = selectedOutroClusters
  outroStyleRef.current = outroStyle
  outroBackdropRef.current = outroBackdrop
  hudFontRef.current = hudFont
  exportPresetRef.current = exportPreset
  exportFpsRef.current = exportFps
  speedKeyframesRef.current = speedKeyframes
  showWeatherRef.current = showWeather
  totalDurRef.current = totalDuration
  totalKmRef.current = totalKm
  grandKmRef.current = grandTotalKm
  titleRef.current = title
  isPlayingRef.current = isPlaying
  isRecordingRef.current = isRecording
  speedRef.current = speed

  const kickLoop = useCallback(() => {
    if (rafIdRef.current) return
    lastTsRef.current = 0
    rafIdRef.current = requestAnimationFrame((ts) => tickRef.current(ts))
  }, [])

  const finishRecording = useCallback(() => {
    if (recorderRef.current) {
      const session = recorderRef.current
      recorderRef.current = null
      isRecordingRef.current = false
      setIsRecording(false)
      mapHandleRef.current?.cancelRecordingResize?.()
      session.stop()
    }
  }, [mapHandleRef])

  const renderFrame = useCallback(
    (
      t: number,
      dt: number,
      forceSnapCamera = false,
      overrides?: {
        outroStyle?: OutroStyle
        outroBackdrop?: OutroBackdrop
        selectedOutroClusters?: string[]
      },
    ) => {
      const legs = compiledRef.current
      const hidden = hiddenRef.current
      const dur = totalDurRef.current
      const kmTotal = totalKmRef.current
      const grandKm = grandKmRef.current
      const count = legs.length
      const effOutroStyle = overrides?.outroStyle ?? outroStyleRef.current
      const effOutroBackdrop = overrides?.outroBackdrop ?? outroBackdropRef.current
      const effSelectedClusters = overrides?.selectedOutroClusters ?? selectedClustersRef.current

      const syncHud = (
        dist: string,
        month: string,
        caption: string,
        dotColor: string,
        counter: string,
        subText?: string,
      ) => {
        if (hudDistRef.current) hudDistRef.current.textContent = dist
        if (hudMonthRef.current) hudMonthRef.current.textContent = month
        if (hudTextRef.current) hudTextRef.current.textContent = caption
        if (hudSubRef.current && subText !== undefined) hudSubRef.current.textContent = subText
        if (counterRef.current) counterRef.current.textContent = counter
        return isRecordingRef.current
          ? ({
              distanceText: dist,
              monthText: month,
              titleText: titleRef.current,
              captionText: caption,
              captionColor: dotColor,
              hudFont: hudFontRef.current,
            } satisfies CanvasHudSnapshot)
          : null
      }
      if (count === 0 || dur <= 0) {
        syncHud(
          '0 km',
          'Upload Timeline.json',
          'Ready to import',
          '#22d3ee',
          '0/0',
          'Upload Timeline.json to animate',
        )
        if (fillRef.current) fillRef.current.style.width = '0%'
        if (thumbRef.current) thumbRef.current.style.left = '0%'
        if (frameFillRef.current) frameFillRef.current.style.width = '0%'
        mapHandleRef.current?.drawFrame({
          legs: [],
          hiddenLegs: [],
          outroClusters: [],
          selectedOutroClusters: [],
          activeIdx: -1,
          easedProgress: 0,
          isFinished: false,
          finaleAlpha: 0,
          pulsePhase: 0,
          dt,
          allowCameraStep: false,
          hudOverlay: null,
        })
        return
      }

      const pct = Math.min(100, Math.max(0, (t / dur) * 100))
      if (fillRef.current) fillRef.current.style.width = `${pct}%`
      if (thumbRef.current) thumbRef.current.style.left = `${pct}%`
      if (frameFillRef.current) frameFillRef.current.style.width = `${pct}%`

      if (t >= dur) {
        const finaleAlpha = smootherstep(Math.min(1, Math.max(0, t - dur) / 0.45))
        const displayKm = kmTotal + (grandKm - kmTotal) * finaleAlpha
        const monthText =
          legs[0].month === legs[count - 1].month
            ? legs[0].month
            : `${legs[0].month} – ${legs[count - 1].month}`
        const captionText =
          hidden.length > 0
            ? `Full Timeline · ${count + hidden.length} trips (incl. ${hidden.length} hidden) · ${formatKm(grandKm)}`
            : `Full Timeline · ${count} trips complete · ${formatKm(kmTotal)}`

        if (!finaleRef.current) {
          finaleRef.current = true
          activeIdxRef.current = -1
          setActiveLegId(null)
          mapHandleRef.current?.choreographFinale(
            mergeBBoxes([...legs, ...hidden].map((l) => l.bbox)),
          )
        }

        const hudOverlay = syncHud(
          formatKm(displayKm),
          monthText,
          captionText,
          '#34d399',
          `${count}/${count}`,
          `${count} legs · ${formatKm(displayKm)}`,
        )
        mapHandleRef.current?.drawFrame({
          legs,
          hiddenLegs: hidden,
          outroClusters: clustersRef.current,
          selectedOutroClusters: effSelectedClusters,
          outroStyle: effOutroStyle,
          outroBackdrop: effOutroBackdrop,
          activeIdx: count,
          easedProgress: 1,
          isFinished: true,
          finaleAlpha,
          pulsePhase: pulsePhaseRef.current,
          dt,
          allowCameraStep: true,
          hudOverlay,
        })
        return
      }

      let idx = 0
      for (let i = 0; i < count; i++) {
        if (t >= legs[i].startTime) idx = i
        else break
      }
      const leg = legs[idx]
      const rawProg = Math.min(1, Math.max(0, (t - leg.startTime) / leg.duration))
      const eased = legEaseProgress(legs, idx, rawProg)

      if (idx !== activeIdxRef.current) {
        activeIdxRef.current = idx
        setActiveLegId(leg.id)
      }
      if (idx !== fittedIdxRef.current || forceSnapCamera) {
        fittedIdxRef.current = idx
        finaleRef.current = false
        mapHandleRef.current?.choreographLeg(legs, idx, speedRef.current, forceSnapCamera)
      }

      const modeLabel =
        leg.mode === 'FLYING'
          ? 'Flight'
          : leg.transport === 'train'
            ? 'Rail'
            : leg.transport === 'walk'
              ? 'Walk'
              : leg.transport === 'run'
                ? 'Run'
                : leg.transport === 'bike'
                  ? 'Ride'
                  : leg.transport === 'motorcycle'
                    ? 'Moto'
                    : leg.transport === 'ferry'
                      ? 'Ferry'
                      : leg.transport === 'bus'
                        ? 'Bus'
                        : 'Drive'
      const routeTitle =
        leg.cityStart && leg.cityEnd
          ? `${modeLabel} · ${leg.cityStart} → ${leg.cityEnd}`
          : leg.label
      const hudOverlay = syncHud(
        formatKm(leg.prevKm + leg.km * eased),
        leg.month,
        routeTitle,
        leg.color,
        `${idx + 1}/${count}`,
        `+${formatKm(leg.km)} · ${leg.month}`,
      )
      mapHandleRef.current?.drawFrame({
        legs,
        hiddenLegs: hidden,
        outroClusters: clustersRef.current,
        selectedOutroClusters: effSelectedClusters,
        outroStyle: effOutroStyle,
        outroBackdrop: effOutroBackdrop,
        activeIdx: idx,
        easedProgress: eased,
        isFinished: false,
        finaleAlpha: 0,
        pulsePhase: pulsePhaseRef.current,
        dt,
        speed: speedRef.current,
        isPlaying: isPlayingRef.current,
        allowCameraStep: true,
        currentTimeSec: t,
        hudOverlay,
      })
    },
    [mapHandleRef],
  )

  useEffect(() => {
    void hiddenCompiled
    void outroClusters
    void aspectRatio
    void selectedOutroClusters
    void outroStyle
    void outroBackdrop
    void hudFont
    void title
    void showWeather
    activeIdxRef.current = -1
    fittedIdxRef.current = -1
    finaleRef.current = false
    const maxT = totalDuration + FINALE_OUTRO_SEC
    if (compiled.length === 0) {
      currentTimeRef.current = 0
      setIsPlaying(false)
    } else if (currentTimeRef.current > maxT) {
      currentTimeRef.current = 0
    }
    renderFrame(currentTimeRef.current, 0, false)
    if (compiled.length > 0 && mapHandleRef.current?.isCameraAnimating()) {
      kickLoop()
    }
  }, [
    compiled,
    hiddenCompiled,
    outroClusters,
    totalDuration,
    aspectRatio,
    selectedOutroClusters,
    outroStyle,
    outroBackdrop,
    hudFont,
    title,
    showWeather,
    renderFrame,
    mapHandleRef,
    kickLoop,
  ])

  useEffect(() => {
    tickRef.current = (ts: number) => {
      rafIdRef.current = 0
      if (!lastTsRef.current) lastTsRef.current = ts
      const dt = Math.min(0.05, Math.max(0, (ts - lastTsRef.current) / 1000))
      lastTsRef.current = ts
      pulsePhaseRef.current += dt * 0.9

      const dur = totalDurRef.current
      let keepRunning = false
      if (isPlayingRef.current && dur > 0) {
        // During recording, advance by a locked 1/fps step per rendered frame so the exported MP4
        // is ALWAYS a smooth constant 60fps or 120fps (zero dropped frames, zero 8.5 fps jitter!).
        const recFps = EXPORT_PRESET_BY_ID[exportPresetRef.current]?.fps ?? 60
        const stepDt = isRecordingRef.current ? 1 / recFps : dt
        const liveRate =
          speedKeyframesRef.current.length > 0
            ? sampleSpeedAt(speedKeyframesRef.current, speedRef.current, currentTimeRef.current)
            : speedRef.current
        const stepRate = currentTimeRef.current >= dur ? 1 : liveRate
        currentTimeRef.current += stepDt * stepRate
        const endT = dur + FINALE_OUTRO_SEC
        if (currentTimeRef.current >= endT) {
          currentTimeRef.current = endT
          isPlayingRef.current = false
          setIsPlaying(false)
          renderFrame(currentTimeRef.current, stepDt)
          if (isRecordingRef.current) {
            recorderRef.current?.captureFrame()
            finishRecording()
          }
        } else {
          renderFrame(currentTimeRef.current, stepDt)
          if (isRecordingRef.current) recorderRef.current?.captureFrame()
          keepRunning = true
        }
      } else if (compiledRef.current.length > 0 && mapHandleRef.current?.isCameraAnimating()) {
        // Only paint while paused if camera is still smoothly settling (0 idle GPU/CPU spin!)
        renderFrame(currentTimeRef.current, dt)
        keepRunning = Boolean(mapHandleRef.current?.isCameraAnimating())
      }

      if (keepRunning) {
        rafIdRef.current = requestAnimationFrame((nextTs) => tickRef.current(nextTs))
      }
    }

    if (
      isPlaying ||
      isRecording ||
      (compiled.length > 0 && mapHandleRef.current?.isCameraAnimating())
    ) {
      kickLoop()
    }
    return () => {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = 0
      }
    }
  }, [
    isPlaying,
    isRecording,
    compiled.length,
    renderFrame,
    mapHandleRef,
    finishRecording,
    kickLoop,
  ])

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel()
      mapHandleRef.current?.cancelRecordingResize?.()
    }
  }, [mapHandleRef])

  const handleStartRecordReel = useCallback(() => {
    const legs = compiledRef.current
    if (legs.length === 0) {
      showToast('Upload a Timeline.json first to export a video')
      return
    }
    const ctx = mapHandleRef.current?.getOfflineContext()
    if (!ctx) {
      showToast('Map engine not ready yet')
      return
    }

    // Pause live preview so Blender-style offline renderer gets 100% of the GPU cleanly
    isPlayingRef.current = false
    setIsPlaying(false)
    offlineAbortRef.current?.abort()
    const ac = new AbortController()
    offlineAbortRef.current = ac

    const preset = exportPresetRef.current
    const presetMeta = EXPORT_PRESET_BY_ID[preset]
    const targetFps = exportFpsRef.current ?? presetMeta?.fps ?? 60
    const presetLabel = presetMeta?.label ?? 'IG 1080p'
    const estDurationSec = totalDurRef.current / Math.max(0.25, speedRef.current) + FINALE_OUTRO_SEC
    const estBytes = ((presetMeta?.bitrate ?? 16_000_000) / 8) * estDurationSec
    const { pw, ph } = getExportTargetPixels(aspectRatio, preset, ctx.logicalW, ctx.logicalH, 4096)
    const suggestedName = buildExportFileName(titleRef.current, preset, targetFps, pw, ph)

    void (async () => {
      // Prompt direct-to-disk Save As synchronously inside the click gesture for large/4K exports
      // so desktop browsers stream straight to disk (~16 MB RAM) instead of OOMing on > 1 GB Blobs.
      const useDiskStream = preset === 'master-4k' || estBytes >= 160_000_000
      const pick = useDiskStream
        ? await promptMp4SaveHandle(suggestedName)
        : { handle: null, aborted: false }
      if (pick.aborted) {
        showToast('Export cancelled')
        return
      }

      isRecordingRef.current = true
      setIsRecording(true)
      setRenderProgress({
        frame: 0,
        totalFrames: 1,
        pct: 0,
        etaSec: 0,
        width: pw,
        height: ph,
        fps: targetFps,
      })
      showToast(`Offline rendering ${presetLabel} @ ${targetFps}fps (FastStart · Rec.709)...`)

      try {
        const fileName = await renderOfflineVideo({
          legs,
          hiddenLegs: hiddenRef.current,
          outroClusters: clustersRef.current,
          selectedOutroClusters: selectedClustersRef.current,
          outroStyle: outroStyleRef.current,
          outroBackdrop: outroBackdropRef.current,
          hudFont: hudFontRef.current,
          mapLayer,
          aspectRatio,
          exportPreset: preset,
          exportFps: targetFps,
          colorGrade: ctx.colorGrade,
          labelsOn: ctx.labelsOn,
          showWeather: ctx.showWeather,
          showTourism: ctx.showTourism,
          overviewMode: ctx.overviewMode,
          zoomKeyframes: ctx.zoomKeyframes,
          speedKeyframes: speedKeyframesRef.current,
          speed: speedRef.current,
          totalDuration: totalDurRef.current,
          totalKm: totalKmRef.current,
          grandTotalKm: grandKmRef.current,
          title: titleRef.current,
          logicalW: ctx.logicalW,
          logicalH: ctx.logicalH,
          tileCache: ctx.tileCache,
          saveFileHandle: pick.handle,
          signal: ac.signal,
          onProgress: (p) => {
            if (!ac.signal.aborted) setRenderProgress(p)
          },
        })
        if (!ac.signal.aborted) showToast(`Saved ${presetLabel}: ${fileName}`)
      } catch (err) {
        if (ac.signal.aborted) {
          showToast('Render cancelled')
        } else {
          console.error('[offlineVideoRenderer] Export failed:', err)
          showToast(
            err instanceof Error ? `Export failed: ${err.message}` : 'Offline render failed',
          )
        }
      } finally {
        offlineAbortRef.current = null
        isRecordingRef.current = false
        setIsRecording(false)
        setRenderProgress(null)
      }
    })()
  }, [mapHandleRef, mapLayer, aspectRatio, showToast])

  const handleCancelRecordReel = useCallback(() => {
    offlineAbortRef.current?.abort()
    offlineAbortRef.current = null
    recorderRef.current?.cancel()
    recorderRef.current = null
    isRecordingRef.current = false
    setIsRecording(false)
    setRenderProgress(null)
    mapHandleRef.current?.cancelRecordingResize?.()
    showToast('Render cancelled')
  }, [mapHandleRef, showToast])

  const handleTogglePlay = useCallback(() => {
    if (compiledRef.current.length === 0 || isRecordingRef.current) return
    if (!preloadReadyRef.current && !isPlayingRef.current) {
      showToast('Finishing multi-zoom tile pre-cache for smooth playback...')
      return
    }
    if (currentTimeRef.current >= totalDurRef.current + FINALE_OUTRO_SEC - 0.01) {
      currentTimeRef.current = 0
      fittedIdxRef.current = -1
      finaleRef.current = false
      setIsPlaying(true)
      kickLoop()
    } else {
      setIsPlaying((p) => {
        if (!p) kickLoop()
        return !p
      })
    }
  }, [showToast, kickLoop])

  const handleReplay = useCallback(() => {
    if (compiledRef.current.length === 0 || isRecordingRef.current) return
    currentTimeRef.current = 0
    activeIdxRef.current = -1
    fittedIdxRef.current = -1
    finaleRef.current = false
    setIsPlaying(true)
    renderFrame(0, 0, true)
    kickLoop()
  }, [renderFrame, kickLoop])

  const handleSeek = useCallback(
    (t: number) => {
      if (isRecordingRef.current) return
      currentTimeRef.current = t >= totalDurRef.current - 0.001 ? totalDurRef.current + 0.5 : t
      fittedIdxRef.current = -1
      finaleRef.current = false
      renderFrame(currentTimeRef.current, 0, false)
      if (mapHandleRef.current?.isCameraAnimating()) kickLoop()
    },
    [renderFrame, mapHandleRef, kickLoop],
  )

  const handleJumpToLeg = useCallback(
    (legId: string, onAfterJump?: () => void) => {
      if (isRecordingRef.current) return
      const idx = compiledRef.current.findIndex((l) => l.id === legId)
      if (idx === -1) {
        onAutoShowLeg(legId)
        showToast('Leg turned ON')
        return
      }
      currentTimeRef.current = compiledRef.current[idx].startTime + 0.01
      fittedIdxRef.current = -1
      finaleRef.current = false
      renderFrame(currentTimeRef.current, 0, false)
      if (mapHandleRef.current?.isCameraAnimating()) kickLoop()
      onAfterJump?.()
    },
    [onAutoShowLeg, renderFrame, showToast, mapHandleRef, kickLoop],
  )

  const handlePreviewOutro = useCallback(
    (overrides?: {
      outroStyle?: OutroStyle
      outroBackdrop?: OutroBackdrop
      selectedOutroClusters?: string[]
    }) => {
      if (compiledRef.current.length === 0 || isRecordingRef.current) return
      setIsPlaying(false)
      currentTimeRef.current = totalDurRef.current + 0.6
      fittedIdxRef.current = -1
      finaleRef.current = false
      renderFrame(currentTimeRef.current, 0, false, overrides)
      kickLoop()
    },
    [renderFrame, kickLoop],
  )

  const resetPlaybackStart = useCallback(() => {
    currentTimeRef.current = 0
    fittedIdxRef.current = -1
    finaleRef.current = false
    setIsPlaying(false)
  }, [])

  const getCurrentPosition = useCallback((): {
    legId: string
    legIdx: number
    u: number
    tSec: number
    label: string
  } | null => {
    const legs = compiledRef.current
    if (legs.length === 0) return null
    const t = Math.max(0, Math.min(totalDurRef.current, currentTimeRef.current))
    let idx = 0
    for (let i = 0; i < legs.length; i++) {
      if (t >= legs[i].startTime) idx = i
      else break
    }
    const leg = legs[idx]
    const u = leg.duration > 0 ? Math.min(1, Math.max(0, (t - leg.startTime) / leg.duration)) : 0
    return { legId: leg.id, legIdx: idx, u, tSec: t, label: leg.label }
  }, [])

  const stepLeg = useCallback(
    (delta: -1 | 1) => {
      const legs = compiledRef.current
      if (legs.length === 0 || isRecordingRef.current) return
      const pos = getCurrentPosition()
      const nextIdx = Math.max(0, Math.min(legs.length - 1, (pos?.legIdx ?? 0) + delta))
      currentTimeRef.current = legs[nextIdx].startTime + 0.01
      fittedIdxRef.current = -1
      finaleRef.current = false
      setIsPlaying(false)
      renderFrame(currentTimeRef.current, 0, true)
    },
    [getCurrentPosition, renderFrame],
  )

  const stopPlayback = useCallback(() => {
    handleCancelRecordReel()
    currentTimeRef.current = 0
    activeIdxRef.current = -1
    fittedIdxRef.current = -1
    finaleRef.current = false
    setIsPlaying(false)
    setActiveLegId(null)
  }, [handleCancelRecordReel])

  useTimelineShortcuts({ onTogglePlay: handleTogglePlay, onReplay: handleReplay, onToggleClean })

  return {
    isPlaying,
    isRecording,
    renderProgress,
    preloadStatus,
    speed,
    setSpeed,
    activeLegId,
    hudDistRef,
    hudMonthRef,
    hudTextRef,
    hudSubRef,
    frameFillRef,
    counterRef,
    fillRef,
    thumbRef,
    handleTogglePlay,
    handleReplay,
    handleSeek,
    handleJumpToLeg,
    handlePreviewOutro,
    handleStartRecordReel,
    handleCancelRecordReel,
    resetPlaybackStart,
    stopPlayback,
    getCurrentPosition,
    stepLeg,
  }
}
