import { fitBBoxTarget } from './camera'
import { legEaseProgress, precomputeCameraTrack, samplePredictiveCamera } from './cameraDirector'
import { formatKm, mergeBBoxes, smootherstep } from './geometry'
import { computeTargetAtmosphere, MapAtmosphereController } from './mapAtmosphere'
import { renderNativeMapFrame } from './nativeMapRenderer'
import {
  BT709_COLOR_SPACE,
  buildExportFileName,
  computeExportFrameCount,
  createMp4MuxerSession,
  getLegModeLabel,
  pickVerifiedEncoderConfig,
  sampleSpeedAt,
  warmTilesForPose,
  type SaveFileHandleLike,
} from './offlineEncoder'
import { EXPORT_PRESET_BY_ID, EXPORT_PRESETS, getExportTargetPixels } from './reelRecorder'

export { sampleSpeedAt }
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

/**
 * True Blender-Style Offline Frame-by-Frame Video Renderer.
 *  - Probes real 1-frame encoding on the ACTUAL export canvas before starting
 *  - Auto-retries once in software mode if a HW GPU encoder rejects frames at startup
 *  - Falls back cleanly from lost WebGL2 contexts to 2D rendering mid-export
 *  - Streams large 4K/120fps exports via Save Picker -> OPFS -> 8 MiB block map (never OOMs)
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
  const { pw, ph, dpr } = getExportTargetPixels(
    job.aspectRatio,
    job.exportPreset,
    job.logicalW,
    job.logicalH,
    4096,
  )
  offCanvas.width = pw
  offCanvas.height = ph

  let glRenderer: WebGLMapRenderer | null = WebGLMapRenderer.tryCreate(offCanvas, {
    preserveDrawingBuffer: true,
  })
  let ctx2d: CanvasRenderingContext2D | null = glRenderer
    ? null
    : offCanvas.getContext('2d', { alpha: false })
  if (!glRenderer && !ctx2d) {
    offCanvas.width = 0
    offCanvas.height = 0
    throw new Error('Unable to create offscreen render canvas.')
  }

  const fileName = buildExportFileName(job.title, job.exportPreset, fps, pw, ph)
  const { timelineFrames, totalFrames } = computeExportFrameCount(
    job.totalDuration,
    speedKfs,
    safeSpeed,
    fps,
  )
  const track = precomputeCameraTrack(
    job.legs,
    job.logicalW,
    job.logicalH,
    job.zoomKeyframes,
    job.overviewMode,
  )
  const finaleBBox = mergeBBoxes([...job.legs, ...job.hiddenLegs].map((l) => l.bbox))
  const finalePose = fitBBoxTarget(finaleBBox, job.logicalW, job.logicalH, 10.2)
  const stepDt = 1 / fps
  const frameDurationUs = Math.round(1_000_000 / fps)

  const runAttempt = async (forceSoftware: boolean): Promise<string> => {
    const encoderCfg = await pickVerifiedEncoderConfig(pw, ph, bitrate, fps, {
      forceSoftware,
      probeCanvas: offCanvas,
    })
    if (!encoderCfg) {
      throw new Error(
        `Your browser encoder cannot encode ${pw}×${ph} @ ${fps}fps H.264. Try 60 fps or Edits 2K.`,
      )
    }

    const muxSession = await createMp4MuxerSession(
      pw,
      ph,
      fps,
      totalFrames,
      job.saveFileHandle,
      fileName,
    )
    let encodeError: Error | null = null
    let chunkCount = 0
    let savedOk = false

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

    const atmosphere = new MapAtmosphereController()
    const count = job.legs.length
    const startWallMs = performance.now()
    let lastLegIdx = -1
    let curTimelineT = 0
    let lastFrameIdx = 0

    try {
      for (let f = 0; f < totalFrames; f++) {
        lastFrameIdx = f
        if (job.signal.aborted) throw new Error('Render cancelled')
        const diskErr = muxSession.checkError()
        if (diskErr) throw diskErr
        if (encodeError) throw encodeError
        if (encoder.state !== 'configured') throw new Error('VideoEncoder closed unexpectedly.')

        const isFinale = f >= timelineFrames
        const pulsePhase = (f / fps) * 0.9
        let camLat = finalePose.centerLat
        let camLng = finalePose.centerLon
        let camZoom = finalePose.zoom
        let activeIdx = count
        let eased = 1
        let finaleAlpha = 0
        let hudOverlay: CanvasHudSnapshot

        if (isFinale) {
          finaleAlpha = smootherstep(Math.min(1, Math.max(0, (f - timelineFrames) / fps) / 0.45))
          const lastPose = samplePredictiveCamera(track, job.totalDuration) ?? finalePose
          camLat = lastPose.centerLat + (finalePose.centerLat - lastPose.centerLat) * finaleAlpha
          camLng = lastPose.centerLon + (finalePose.centerLon - lastPose.centerLon) * finaleAlpha
          camZoom = lastPose.zoom + (finalePose.zoom - lastPose.zoom) * finaleAlpha
          const monthText =
            job.legs[0].month === job.legs[count - 1].month
              ? job.legs[0].month
              : `${job.legs[0].month} – ${job.legs[count - 1].month}`
          const captionText =
            job.hiddenLegs.length > 0
              ? `Full Timeline · ${count + job.hiddenLegs.length} trips (incl. ${job.hiddenLegs.length} hidden) · ${formatKm(job.grandTotalKm)}`
              : `Full Timeline · ${count} trips complete · ${formatKm(job.totalKm)}`
          hudOverlay = {
            distanceText: formatKm(job.totalKm + (job.grandTotalKm - job.totalKm) * finaleAlpha),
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
          hudOverlay = {
            distanceText: formatKm(leg.prevKm + leg.km * eased),
            monthText: leg.month,
            titleText: job.title,
            captionText:
              leg.cityStart && leg.cityEnd
                ? `${getLegModeLabel(leg)} · ${leg.cityStart} → ${leg.cityEnd}`
                : leg.label,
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

        if (glRenderer) {
          const ok = glRenderer.render(renderParams)
          if (!ok) {
            // WebGL2 context lost mid-render — switch cleanly to 2D canvas instead of black frames
            glRenderer.dispose()
            glRenderer = null
            ctx2d = offCanvas.getContext('2d', { alpha: false })
            if (!ctx2d) throw new Error('WebGL2 context lost during export.')
            renderNativeMapFrame({ ctx: ctx2d, ...renderParams })
          }
        } else if (ctx2d) {
          renderNativeMapFrame({ ctx: ctx2d, ...renderParams })
        }

        const frame = new VideoFrame(offCanvas, {
          timestamp: Math.round(f * (1_000_000 / fps)),
          duration: frameDurationUs,
          alpha: 'discard',
        })
        encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 })
        frame.close()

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
          await muxSession.waitForBackpressure()
          const elapsedSec = Math.max(0.001, (performance.now() - startWallMs) / 1000)
          const rate = (f + 1) / elapsedSec
          job.onProgress({
            frame: f + 1,
            totalFrames,
            pct: Math.min(100, Math.round(((f + 1) / totalFrames) * 100)),
            etaSec: rate > 0 ? Math.max(0, Math.round((totalFrames - (f + 1)) / rate)) : 0,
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

      await muxSession.finishAndSave(fileName, chunkCount)
      savedOk = true
      return fileName
    } catch (err) {
      if (!savedOk) await muxSession.abort()
      // Retry once in software mode if HW encoder failed during startup frames (before real progress)
      if (
        !forceSoftware &&
        !job.signal.aborted &&
        !job.saveFileHandle &&
        lastFrameIdx < 8 &&
        encoderCfg.hardwareAcceleration === 'prefer-hardware'
      ) {
        console.warn('[offlineVideoRenderer] HW encoder failed at startup, retrying SW:', err)
        return runAttempt(true)
      }
      throw err
    } finally {
      try {
        if (encoder.state !== 'closed') encoder.close()
      } catch {
        // Ignore close errors
      }
    }
  }

  try {
    return await runAttempt(false)
  } finally {
    glRenderer?.dispose()
    offCanvas.width = 0
    offCanvas.height = 0
  }
}
