import { fitBBoxTarget } from './camera'
import { legEaseProgress, precomputeCameraTrack, samplePredictiveCamera } from './cameraDirector'
import { formatKm, mergeBBoxes, smootherstep } from './geometry'
import { computeTargetAtmosphere, MapAtmosphereController } from './mapAtmosphere'
import { MAP_THEME_BY_ID } from './mapThemes'
import { renderNativeMapFrame } from './nativeMapRenderer'
import {
  BT709_COLOR_SPACE,
  buildExportFileName,
  createMp4MuxerSession,
  pickVerifiedEncoderConfig,
  type SaveFileHandleLike,
} from './offlineEncoder'
import { FINALE_OUTRO_SEC } from './pacingEngine'
import { EXPORT_PRESET_BY_ID, EXPORT_PRESETS, getExportTargetPixels } from './reelRecorder'
import type { RasterTileCache } from './tileCache'
import type {
  AspectRatio,
  CanvasHudSnapshot,
  ColorGradePreset,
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
} from './types'
import { WebGLMapRenderer } from './webglRenderer'

export interface OfflineRenderProgress {
  frame: number
  totalFrames: number
  pct: number
  etaSec: number
  width: number
  height: number
  fps: number
}

export interface OfflineRenderJob {
  legs: CompiledLeg[]
  hiddenLegs: CompiledLeg[]
  outroClusters: OutroCluster[]
  selectedOutroClusters: string[]
  outroStyle: OutroStyle
  outroBackdrop: OutroBackdrop
  hudFont: HudFontId
  mapLayer: MapLayer
  aspectRatio: AspectRatio
  exportPreset: ExportPreset
  exportFps?: ExportFps
  colorGrade: ColorGradePreset
  labelsOn: boolean
  showWeather: boolean
  showTourism: boolean
  overviewMode: boolean
  zoomKeyframes: ZoomKeyframe[]
  speedKeyframes?: SpeedKeyframe[]
  speed: number
  totalDuration: number
  totalKm: number
  grandTotalKm: number
  title: string
  logicalW: number
  logicalH: number
  tileCache: RasterTileCache
  saveFileHandle?: SaveFileHandleLike | null
  signal: AbortSignal
  onProgress: (p: OfflineRenderProgress) => void
}

/** Sample the recorded piecewise-constant speed curve at timeline position `tSec`. */
export function sampleSpeedAt(
  keyframes: SpeedKeyframe[] | undefined,
  fallbackSpeed: number,
  tSec: number,
): number {
  const safeFallback = Math.max(0.25, Math.min(9, fallbackSpeed || 1))
  if (!keyframes || keyframes.length === 0) return safeFallback
  let active = safeFallback
  for (let i = 0; i < keyframes.length; i++) {
    if (tSec >= keyframes[i].tSec) active = keyframes[i].speed
    else break
  }
  return Math.max(0.25, Math.min(9, active))
}

function getModeLabel(leg: CompiledLeg): string {
  if (leg.mode === 'FLYING') return 'Flight'
  if (leg.transport === 'train') return 'Rail'
  if (leg.transport === 'walk') return 'Walk'
  if (leg.transport === 'run') return 'Run'
  if (leg.transport === 'bike') return 'Ride'
  if (leg.transport === 'motorcycle') return 'Moto'
  if (leg.transport === 'ferry') return 'Ferry'
  if (leg.transport === 'bus') return 'Bus'
  return 'Drive'
}

async function warmTilesForPose(
  tileCache: RasterTileCache,
  mapLayer: MapLayer,
  lat: number,
  lng: number,
  zoom: number,
  logicalW: number,
  logicalH: number,
  dpr: number,
): Promise<void> {
  const source = MAP_THEME_BY_ID[mapLayer]?.tileSource
  if (!source) return
  tileCache.prefetchArea(source, lat, lng, zoom, logicalW, logicalH, Math.min(dpr, 3.0))
  await new Promise((r) => setTimeout(r, 0))
}

/**
 * True Blender-Style Offline Frame-by-Frame Video Renderer.
 *  - Probes real 1-frame encoding before starting (never silently hangs on broken GPU drivers)
 *  - Deadlock-free encoder backpressure & flush timeout guards
 *  - Streams large 4K/120fps exports directly to disk on desktop Chromium (~16 MB RAM)
 *  - Single-pass FastStart MP4 header (`moov` at file head, exact `nb_frames` & `duration`, Rec.709)
 */
export async function renderOfflineVideo(job: OfflineRenderJob): Promise<string> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('Offline MP4 rendering requires WebCodecs (Chrome, Edge, or Brave).')
  }
  if (job.legs.length === 0 || job.totalDuration <= 0) {
    throw new Error('Upload a Timeline.json before exporting a video.')
  }

  const presetMeta = EXPORT_PRESET_BY_ID[job.exportPreset] ?? EXPORT_PRESETS[0]
  const fps = job.exportFps ?? presetMeta.fps
  const bitrate = presetMeta.bitrate
  const safeSpeed = Math.max(0.25, Math.min(9, job.speed || 1))
  const speedKfs =
    Array.isArray(job.speedKeyframes) && job.speedKeyframes.length > 0
      ? [...job.speedKeyframes].sort((a, b) => a.tSec - b.tSec)
      : []

  const offCanvas = document.createElement('canvas')
  let glRenderer: WebGLMapRenderer | null = null
  let ctx2d: CanvasRenderingContext2D | null = null

  const { pw, ph, dpr } = getExportTargetPixels(
    job.aspectRatio,
    job.exportPreset,
    job.logicalW,
    job.logicalH,
    4096,
  )
  offCanvas.width = pw
  offCanvas.height = ph

  glRenderer = WebGLMapRenderer.tryCreate(offCanvas)
  if (!glRenderer) {
    ctx2d = offCanvas.getContext('2d', { alpha: false })
    if (!ctx2d) throw new Error('Unable to create offscreen render canvas.')
  }

  const encoderCfg = await pickVerifiedEncoderConfig(pw, ph, bitrate, fps)
  if (!encoderCfg) {
    glRenderer?.dispose()
    throw new Error(
      `Your browser encoder cannot encode ${pw}×${ph} @ ${fps}fps H.264. Try 60 fps or Edits 2K.`,
    )
  }

  // Pre-integrate the exact saved speed curve so totalFrames, ETA & MP4 header are exact!
  const stepDt = 1 / fps
  let simT = 0
  let timelineFrames = 0
  const maxSafetyFrames = Math.ceil((job.totalDuration / 0.25) * fps) + fps * 2
  while (simT < job.totalDuration && timelineFrames < maxSafetyFrames) {
    simT += stepDt * sampleSpeedAt(speedKfs, safeSpeed, simT)
    timelineFrames++
  }
  const outroFrames = Math.ceil(FINALE_OUTRO_SEC * fps)
  const totalFrames = Math.max(1, timelineFrames + outroFrames)
  const frameDurationUs = Math.round(1_000_000 / fps)

  const muxSession = await createMp4MuxerSession(pw, ph, fps, totalFrames, job.saveFileHandle)
  let encodeError: Error | null = null
  let chunkCount = 0

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        const enriched: EncodedVideoChunkMetadata = meta ? { ...meta } : {}
        if (enriched.decoderConfig) {
          enriched.decoderConfig = { ...enriched.decoderConfig, colorSpace: BT709_COLOR_SPACE }
        }
        muxSession.muxer.addVideoChunk(chunk, enriched)
        chunkCount++
      } catch (err) {
        encodeError = err instanceof Error ? err : new Error(String(err))
      }
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err))
    },
  })
  encoder.configure(encoderCfg)

  const track = precomputeCameraTrack(
    job.legs,
    job.logicalW,
    job.logicalH,
    job.zoomKeyframes,
    job.overviewMode,
  )
  const finaleBBox = mergeBBoxes([...job.legs, ...job.hiddenLegs].map((l) => l.bbox))
  const finalePose = fitBBoxTarget(finaleBBox, job.logicalW, job.logicalH, 10.2)
  const atmosphere = new MapAtmosphereController()
  const count = job.legs.length
  const startWallMs = performance.now()
  let lastLegIdx = -1
  let curTimelineT = 0
  let savedOk = false

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (job.signal.aborted) throw new Error('Render cancelled')
      if (encodeError) throw encodeError
      if (encoder.state !== 'configured') throw new Error('VideoEncoder closed unexpectedly.')

      const outSec = f / fps
      const isFinale = f >= timelineFrames
      const pulsePhase = outSec * 0.9

      let camLat = finalePose.centerLat
      let camLng = finalePose.centerLon
      let camZoom = finalePose.zoom
      let activeIdx = count
      let eased = 1
      let finaleAlpha = 0
      let hudOverlay: CanvasHudSnapshot

      if (isFinale) {
        const finaleElapsed = (f - timelineFrames) / fps
        finaleAlpha = smootherstep(Math.min(1, Math.max(0, finaleElapsed) / 0.45))
        const lastPose = samplePredictiveCamera(track, job.totalDuration) ?? finalePose
        camLat = lastPose.centerLat + (finalePose.centerLat - lastPose.centerLat) * finaleAlpha
        camLng = lastPose.centerLon + (finalePose.centerLon - lastPose.centerLon) * finaleAlpha
        camZoom = lastPose.zoom + (finalePose.zoom - lastPose.zoom) * finaleAlpha

        const displayKm = job.totalKm + (job.grandTotalKm - job.totalKm) * finaleAlpha
        const monthText =
          job.legs[0].month === job.legs[count - 1].month
            ? job.legs[0].month
            : `${job.legs[0].month} – ${job.legs[count - 1].month}`
        const captionText =
          job.hiddenLegs.length > 0
            ? `Full Timeline · ${count + job.hiddenLegs.length} trips (incl. ${job.hiddenLegs.length} hidden) · ${formatKm(job.grandTotalKm)}`
            : `Full Timeline · ${count} trips complete · ${formatKm(job.totalKm)}`
        hudOverlay = {
          distanceText: formatKm(displayKm),
          monthText,
          titleText: job.title,
          captionText,
          captionColor: '#34d399',
          hudFont: job.hudFont,
        }
        atmosphere.step(
          computeTargetAtmosphere(undefined, finalePose.centerLat, null, job.showWeather),
          stepDt,
        )
      } else {
        const t = Math.min(job.totalDuration, curTimelineT)
        curTimelineT += stepDt * sampleSpeedAt(speedKfs, safeSpeed, curTimelineT)
        let idx = 0
        for (let i = 0; i < count; i++) {
          if (t >= job.legs[i].startTime) idx = i
          else break
        }
        activeIdx = idx
        const leg = job.legs[idx]
        const rawProg =
          leg.duration > 0 ? Math.min(1, Math.max(0, (t - leg.startTime) / leg.duration)) : 1
        eased = legEaseProgress(job.legs, idx, rawProg)
        const pose = samplePredictiveCamera(track, t)
        if (pose) {
          camLat = pose.centerLat
          camLng = pose.centerLon
          camZoom = pose.zoom
        }
        if (idx !== lastLegIdx) {
          lastLegIdx = idx
          await warmTilesForPose(
            job.tileCache,
            job.mapLayer,
            camLat,
            camLng,
            camZoom,
            job.logicalW,
            job.logicalH,
            dpr,
          )
        }
        const routeTitle =
          leg.cityStart && leg.cityEnd
            ? `${getModeLabel(leg)} · ${leg.cityStart} → ${leg.cityEnd}`
            : leg.label
        hudOverlay = {
          distanceText: formatKm(leg.prevKm + leg.km * eased),
          monthText: leg.month,
          titleText: job.title,
          captionText: routeTitle,
          captionColor: leg.color,
          hudFont: job.hudFont,
        }
        atmosphere.step(
          computeTargetAtmosphere(leg.date, camLat, leg.weather, job.showWeather, leg.startHour),
          stepDt,
        )
      }

      const renderParams = {
        width: job.logicalW,
        height: job.logicalH,
        dpr,
        camLat,
        camLng,
        camZoom,
        isFastZooming: false,
        mapLayer: job.mapLayer,
        labelsOn: job.labelsOn,
        tileCache: job.tileCache,
        legs: job.legs,
        hiddenLegs: job.hiddenLegs,
        outroClusters: job.outroClusters,
        selectedOutroClusters: job.selectedOutroClusters,
        outroStyle: job.outroStyle,
        outroBackdrop: job.outroBackdrop,
        activeIdx,
        easedProgress: eased,
        isFinished: isFinale,
        finaleAlpha,
        pulsePhase,
        hudOverlay,
        atmosphere,
        showTourism: job.showTourism,
        colorGrade: job.colorGrade,
      }

      if (glRenderer) glRenderer.render(renderParams)
      else if (ctx2d) renderNativeMapFrame({ ctx: ctx2d, ...renderParams })

      const tsUs = Math.round(f * (1_000_000 / fps))
      const frame = new VideoFrame(offCanvas, {
        timestamp: tsUs,
        duration: frameDurationUs,
        alpha: 'discard',
      })
      encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 })
      frame.close()

      // Deadlock-free backpressure loop with async error, state & stall timeout checks
      if (f === 0 || encoder.encodeQueueSize > 8 || f % 4 === 0) {
        const waitStart = performance.now()
        while (encoder.encodeQueueSize > 6 && !job.signal.aborted && !encodeError) {
          if (encoder.state !== 'configured') break
          if (performance.now() - waitStart > 20_000) {
            throw new Error('Video encoder stalled. Try 60 fps or Edits 2K.')
          }
          await new Promise((r) => setTimeout(r, 4))
        }
        if (encodeError) throw encodeError
        const elapsedSec = Math.max(0.001, (performance.now() - startWallMs) / 1000)
        const rate = (f + 1) / elapsedSec
        const etaSec = rate > 0 ? Math.max(0, Math.round((totalFrames - (f + 1)) / rate)) : 0
        job.onProgress({
          frame: f + 1,
          totalFrames,
          pct: Math.min(100, Math.round(((f + 1) / totalFrames) * 100)),
          etaSec,
          width: pw,
          height: ph,
          fps,
        })
        await new Promise((r) => setTimeout(r, 0))
      }
    }

    if (encodeError) throw encodeError
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Encoder flush timed out. Try 60 fps.')), 30_000),
      ),
    ])
    if (encodeError) throw encodeError
    encoder.close()

    const fileName = buildExportFileName(job.title, job.exportPreset, fps, pw, ph)
    await muxSession.finishAndSave(fileName, chunkCount)
    savedOk = true
    return fileName
  } finally {
    if (!savedOk) await muxSession.abort()
    try {
      if (encoder.state !== 'closed') encoder.close()
    } catch {
      // Ignore close errors
    }
    glRenderer?.dispose()
    offCanvas.width = 0
    offCanvas.height = 0
  }
}
