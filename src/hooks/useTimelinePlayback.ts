import { useCallback, useEffect, useRef, useState } from 'react'
import { legEaseProgress } from '../lib/cameraDirector'
import { formatKm, mergeBBoxes, smootherstep } from '../lib/geometry'
import { FINALE_OUTRO_SEC } from '../lib/pacingEngine'
import { startCanvasReelRecording, type ReelRecorderSession } from '../lib/reelRecorder'
import type {
  AspectRatio,
  CanvasHudSnapshot,
  CompiledLeg,
  HudFontId,
  MapLayer,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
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
  view3D: boolean
  showWeather: boolean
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
  hudFont, mapLayer, aspectRatio, view3D, showWeather,
  totalDuration, totalKm, grandTotalKm, title,
  mapHandleRef, onToggleClean, showToast, onAutoShowLeg,
}: PlaybackOptions) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [activeLegId, setActiveLegId] = useState<string | null>(null)
  const preloadStatus = useTilePreloader(compiled, hiddenCompiled, mapLayer, view3D, aspectRatio, mapHandleRef)
  const preloadReadyRef = useRef(preloadStatus.ready)
  preloadReadyRef.current = preloadStatus.ready

  const hudDistRef = useRef<HTMLDivElement | null>(null)
  const hudMonthRef = useRef<HTMLDivElement | null>(null)
  const hudDotRef = useRef<HTMLSpanElement | null>(null)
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

  const compiledRef = useRef(compiled)
  const hiddenRef = useRef(hiddenCompiled)
  const clustersRef = useRef(outroClusters)
  const selectedClustersRef = useRef(selectedOutroClusters)
  const outroStyleRef = useRef(outroStyle)
  const outroBackdropRef = useRef(outroBackdrop)
  const hudFontRef = useRef(hudFont)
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
  showWeatherRef.current = showWeather
  totalDurRef.current = totalDuration
  totalKmRef.current = totalKm
  grandKmRef.current = grandTotalKm
  titleRef.current = title
  isPlayingRef.current = isPlaying
  isRecordingRef.current = isRecording
  speedRef.current = speed

  const finishRecording = useCallback(() => {
    if (recorderRef.current) {
      const session = recorderRef.current
      recorderRef.current = null
      isRecordingRef.current = false
      setIsRecording(false)
      session.stop()
    }
  }, [])

  const renderFrame = useCallback((t: number, dt: number, forceSnapCamera = false) => {
    const legs = compiledRef.current
    const hidden = hiddenRef.current
    const dur = totalDurRef.current
    const kmTotal = totalKmRef.current
    const grandKm = grandKmRef.current
    const count = legs.length

    const syncHud = (dist: string, month: string, caption: string, dotColor: string, counter: string, subText?: string) => {
      if (hudDistRef.current) hudDistRef.current.textContent = dist
      if (hudMonthRef.current) hudMonthRef.current.textContent = month
      if (hudDotRef.current) hudDotRef.current.style.background = dotColor
      if (hudTextRef.current) hudTextRef.current.textContent = caption
      if (hudSubRef.current && subText !== undefined) hudSubRef.current.textContent = subText
      if (counterRef.current) counterRef.current.textContent = counter
      return isRecordingRef.current
        ? ({ distanceText: dist, monthText: month, titleText: titleRef.current, captionText: caption, captionColor: dotColor, hudFont: hudFontRef.current } satisfies CanvasHudSnapshot)
        : null
    }
    if (count === 0 || dur <= 0) {
      syncHud('0 km', 'Upload Timeline.json', 'Ready to import', '#22d3ee', '0/0', 'Upload Timeline.json to animate')
      if (fillRef.current) fillRef.current.style.width = '0%'
      if (thumbRef.current) thumbRef.current.style.left = '0%'
      if (frameFillRef.current) frameFillRef.current.style.width = '0%'
      mapHandleRef.current?.drawFrame({
        legs: [], hiddenLegs: [], outroClusters: [], selectedOutroClusters: [],
        activeIdx: -1, easedProgress: 0, isFinished: false, finaleAlpha: 0, pulsePhase: 0, dt,
        allowCameraStep: false, hudOverlay: null,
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
      const monthText = legs[0].month === legs[count - 1].month ? legs[0].month : `${legs[0].month} – ${legs[count - 1].month}`
      const captionText =
        hidden.length > 0
          ? `Full Timeline · ${count + hidden.length} trips (incl. ${hidden.length} hidden) · ${formatKm(grandKm)}`
          : `Full Timeline · ${count} trips complete · ${formatKm(kmTotal)}`

      if (!finaleRef.current) {
        finaleRef.current = true
        activeIdxRef.current = -1
        setActiveLegId(null)
        mapHandleRef.current?.choreographFinale(mergeBBoxes([...legs, ...hidden].map((l) => l.bbox)))
      }

      const hudOverlay = syncHud(formatKm(displayKm), monthText, captionText, '#34d399', `${count}/${count}`, `${count} legs · ${formatKm(displayKm)}`)
      mapHandleRef.current?.drawFrame({
        legs, hiddenLegs: hidden, outroClusters: clustersRef.current, selectedOutroClusters: selectedClustersRef.current,
        outroStyle: outroStyleRef.current, outroBackdrop: outroBackdropRef.current,
        activeIdx: count, easedProgress: 1, isFinished: true, finaleAlpha,
        pulsePhase: pulsePhaseRef.current, dt, allowCameraStep: true, hudOverlay,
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
      mapHandleRef.current?.choreographLeg(legs, idx, isRecordingRef.current ? 1 : speedRef.current, forceSnapCamera)
    }

    const modeLabel = leg.mode === 'FLYING' ? 'Flight' : leg.transport === 'train' ? 'Rail' : leg.transport === 'walk' ? 'Walk' : leg.transport === 'bike' ? 'Ride' : leg.transport === 'bus' ? 'Bus' : 'Drive'
    const routeTitle = leg.cityStart && leg.cityEnd ? `${modeLabel} · ${leg.cityStart} → ${leg.cityEnd}` : leg.label
    const hudOverlay = syncHud(formatKm(leg.prevKm + leg.km * eased), leg.month, routeTitle, leg.color, `${idx + 1}/${count}`, `+${formatKm(leg.km)} · ${leg.month}`)
    mapHandleRef.current?.drawFrame({
      legs, hiddenLegs: hidden, outroClusters: clustersRef.current, selectedOutroClusters: selectedClustersRef.current,
      outroStyle: outroStyleRef.current, outroBackdrop: outroBackdropRef.current,
      activeIdx: idx, easedProgress: eased, isFinished: false, finaleAlpha: 0,
      pulsePhase: pulsePhaseRef.current, dt, speed: isRecordingRef.current ? 1 : speedRef.current,
      isPlaying: isPlayingRef.current, allowCameraStep: true, currentTimeSec: t, hudOverlay,
    })
  }, [mapHandleRef])

  useEffect(() => {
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
  }, [compiled, totalDuration, aspectRatio, selectedOutroClusters, outroStyle, outroBackdrop, showWeather, renderFrame])

  useEffect(() => {
    let rafId = 0
    const tick = (ts: number) => {
      if (!lastTsRef.current) lastTsRef.current = ts
      const dt = Math.min(0.05, Math.max(0, (ts - lastTsRef.current) / 1000))
      lastTsRef.current = ts
      pulsePhaseRef.current += dt * 0.9

      const dur = totalDurRef.current
      if (isPlayingRef.current && dur > 0) {
        const stepRate = isRecordingRef.current || currentTimeRef.current >= dur ? 1 : speedRef.current
        currentTimeRef.current += dt * stepRate
        const endT = dur + FINALE_OUTRO_SEC
        if (currentTimeRef.current >= endT) {
          currentTimeRef.current = endT
          setIsPlaying(false)
          renderFrame(currentTimeRef.current, dt)
          if (isRecordingRef.current) finishRecording()
        } else {
          renderFrame(currentTimeRef.current, dt)
        }
      } else if (
        compiledRef.current.length > 0 &&
        mapHandleRef.current?.isCameraAnimating()
      ) {
        // Only paint while paused if camera is still smoothly settling (0 idle GPU/CPU spin!)
        renderFrame(currentTimeRef.current, dt)
      }
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [renderFrame, mapHandleRef, finishRecording])

  useEffect(() => {
    return () => recorderRef.current?.cancel()
  }, [])

  const handleStartRecordReel = useCallback(() => {
    if (compiledRef.current.length === 0) { showToast('Upload a Timeline.json first to record a Reel'); return }
    // Synchronously upgrade canvas backing store to exact even 2K pixels BEFORE MediaRecorder locks stream!
    const canvas = mapHandleRef.current?.prepareForRecording() ?? mapHandleRef.current?.getCanvasElement()
    if (!canvas) return
    recorderRef.current?.cancel()
    isRecordingRef.current = true
    currentTimeRef.current = 0
    activeIdxRef.current = -1
    fittedIdxRef.current = -1
    finaleRef.current = false
    // Paint frame 0 at full 2K resolution before starting the encoder so keyframe #1 is razor sharp
    renderFrame(0, 0, true)

    const session = startCanvasReelRecording(
      canvas,
      titleRef.current || 'travel-timeline-reel',
      (fileName) => showToast(`Saved 2K video: ${fileName}`),
      (err) => { isRecordingRef.current = false; setIsRecording(false); showToast(err) },
    )
    if (!session) {
      isRecordingRef.current = false
      return
    }
    recorderRef.current = session
    setIsRecording(true)
    setIsPlaying(true)
    showToast(`Recording 2K (${canvas.width}×${canvas.height}) — auto-downloads after outro`)
  }, [mapHandleRef, renderFrame, showToast])

  const handleCancelRecordReel = useCallback(() => {
    recorderRef.current?.cancel()
    recorderRef.current = null
    isRecordingRef.current = false
    setIsRecording(false)
    showToast('Recording cancelled')
  }, [showToast])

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
    } else {
      setIsPlaying((p) => !p)
    }
  }, [])

  const handleReplay = useCallback(() => {
    if (compiledRef.current.length === 0) return
    currentTimeRef.current = 0
    activeIdxRef.current = -1
    fittedIdxRef.current = -1
    finaleRef.current = false
    setIsPlaying(true)
    renderFrame(0, 0, true)
  }, [renderFrame])

  const handleSeek = useCallback(
    (t: number) => {
      if (isRecordingRef.current) return
      currentTimeRef.current = t >= totalDurRef.current - 0.001 ? totalDurRef.current + 0.5 : t
      fittedIdxRef.current = -1
      finaleRef.current = false
      renderFrame(currentTimeRef.current, 0, false)
    },
    [renderFrame],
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
      onAfterJump?.()
    },
    [onAutoShowLeg, renderFrame, showToast],
  )

  const handlePreviewOutro = useCallback(() => {
    if (compiledRef.current.length === 0 || isRecordingRef.current) return
    setIsPlaying(false)
    currentTimeRef.current = totalDurRef.current + 0.6
    fittedIdxRef.current = -1
    finaleRef.current = false
    renderFrame(currentTimeRef.current, 0, false)
  }, [renderFrame])

  const resetPlaybackStart = useCallback(() => {
    currentTimeRef.current = 0
    fittedIdxRef.current = -1
    finaleRef.current = false
    setIsPlaying(false)
  }, [])

  const getCurrentPosition = useCallback((): { legId: string; legIdx: number; u: number; label: string } | null => {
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
    return { legId: leg.id, legIdx: idx, u, label: leg.label }
  }, [])

  const stepLeg = useCallback((delta: -1 | 1) => {
    const legs = compiledRef.current
    if (legs.length === 0 || isRecordingRef.current) return
    const pos = getCurrentPosition()
    const nextIdx = Math.max(0, Math.min(legs.length - 1, (pos?.legIdx ?? 0) + delta))
    currentTimeRef.current = legs[nextIdx].startTime + 0.01
    fittedIdxRef.current = -1
    finaleRef.current = false
    setIsPlaying(false)
    renderFrame(currentTimeRef.current, 0, true)
  }, [getCurrentPosition, renderFrame])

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
    isPlaying, isRecording, preloadStatus, speed, setSpeed, activeLegId,
    hudDistRef, hudMonthRef, hudDotRef, hudTextRef, hudSubRef, frameFillRef, counterRef, fillRef, thumbRef,
    handleTogglePlay, handleReplay, handleSeek, handleJumpToLeg, handlePreviewOutro,
    handleStartRecordReel, handleCancelRecordReel, resetPlaybackStart, stopPlayback,
    getCurrentPosition, stepLeg,
  }
}
