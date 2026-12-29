import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { fitBBoxTarget } from './camera'
import { legEaseProgress, precomputeCameraTrack, samplePredictiveCamera } from './cameraDirector'
import { formatKm, mergeBBoxes, smootherstep } from './geometry'
import { computeTargetAtmosphere, MapAtmosphereController } from './mapAtmosphere'
import { MAP_THEME_BY_ID } from './mapThemes'
import { renderNativeMapFrame } from './nativeMapRenderer'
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
  signal: AbortSignal
  onProgress: (p: OfflineRenderProgress) => void
}

const BT709_COLOR_SPACE: VideoColorSpaceInit = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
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

async function pickEncoderConfig(
  width: number,
  height: number,
  bitrate: number,
  fps: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null
  }
  const codecs =
    fps >= 120
      ? ['avc1.64003d', 'avc1.64003c', 'avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.64002a']
      : width * height >= 3_200_000
        ? ['avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.64002a', 'avc1.4d4033', 'avc1.4d402a']
        : ['avc1.64002a', 'avc1.640033', 'avc1.4d402a', 'avc1.42e02a']

  const modes: Array<{ hw?: HardwareAcceleration; br?: BitrateMode }> = [
    { hw: 'prefer-hardware', br: 'constant' },
    { hw: 'prefer-hardware' },
    { br: 'constant' },
    {},
  ]

  for (const mode of modes) {
    for (const codec of codecs) {
      try {
        const cfg: VideoEncoderConfig = {
          codec,
          width,
          height,
          bitrate,
          framerate: fps,
          avc: { format: 'avc' },
          latencyMode: 'quality',
        }
        if (mode.hw) cfg.hardwareAcceleration = mode.hw
        if (mode.br) cfg.bitrateMode = mode.br
        const res = await VideoEncoder.isConfigSupported(cfg)
        if (res.supported) return cfg
      } catch {
        // Probe next config
      }
    }
  }
  return null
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

/**
 * Wait briefly for any visible map tiles at `(lat, lng, zoom)` to finish downloading
 * (bounded to 400ms max per jump) so exported frames NEVER capture blank/half-loaded patches.
 */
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
 * Renders directly onto a dedicated offscreen canvas with exact CFR timestamps (60/120 fps),
 * FastStart MP4 container (`moov` at file head), exact `nb_frames` & `duration`, and Rec. 709 color metadata.
 * The live preview stays 100% untouched & smooth.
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

  // Dedicated offscreen canvas — live preview is NEVER resized or frozen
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

  // Try hardware WebGL2 first; fall back seamlessly to 2D canvas if unavailable
  glRenderer = WebGLMapRenderer.tryCreate(offCanvas)
  if (!glRenderer) {
    ctx2d = offCanvas.getContext('2d', { alpha: false })
    if (!ctx2d) throw new Error('Unable to create offscreen render canvas.')
  }

  const encoderCfg = await pickEncoderConfig(pw, ph, bitrate, fps)
  if (!encoderCfg) {
    glRenderer?.dispose()
    throw new Error(
      `Your browser GPU does not support H.264 ${pw}×${ph} @ ${fps}fps encoding. Try Edits 2K or IG 1080p.`,
    )
  }

  // Pre-integrate the exact saved speed curve so totalFrames, ETA & MP4 duration are 100% mathematically exact!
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

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'strict',
    video: {
      codec: 'avc',
      width: pw,
      height: ph,
      frameRate: fps,
    },
  })

  let encodeError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const enriched: EncodedVideoChunkMetadata = meta ? { ...meta } : {}
      if (enriched.decoderConfig) {
        enriched.decoderConfig = {
          ...enriched.decoderConfig,
          colorSpace: BT709_COLOR_SPACE,
        }
      }
      muxer.addVideoChunk(chunk, enriched)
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

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (job.signal.aborted) throw new Error('Render cancelled')
      if (encodeError) throw encodeError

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
        // Smooth camera pull-back from end of last leg to full-timeline overview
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
          1 / fps,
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
          1 / fps,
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
        glRenderer.render(renderParams)
      } else if (ctx2d) {
        renderNativeMapFrame({ ctx: ctx2d, ...renderParams })
      }

      const tsUs = Math.round(f * (1_000_000 / fps))
      const frame = new VideoFrame(offCanvas, {
        timestamp: tsUs,
        duration: frameDurationUs,
        alpha: 'discard',
      })
      encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 })
      frame.close()

      // Backpressure + UI yield so the browser stays 100% responsive with live ETA
      if (f === 0 || encoder.encodeQueueSize > 8 || f % 4 === 0) {
        while (encoder.encodeQueueSize > 6 && !job.signal.aborted) {
          await new Promise((r) => setTimeout(r, 4))
        }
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

    await encoder.flush()
    encoder.close()
    muxer.finalize()

    const buffer = target.buffer
    if (buffer.byteLength === 0) throw new Error('Rendered MP4 buffer was empty.')
    const blob = new Blob([buffer], { type: 'video/mp4' })
    const url = URL.createObjectURL(blob)
    const safeName =
      (job.title || 'travel-timeline')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'travel-timeline'
    const fileName = `${safeName}-${job.exportPreset}-${fps}fps-${pw}x${ph}.mp4`
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 25000)
    return fileName
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close()
    } catch {
      // Ignore close errors
    }
    glRenderer?.dispose()
  }
}
