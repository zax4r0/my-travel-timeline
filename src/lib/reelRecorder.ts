import { patchWebmDuration, tryCreateWebCodecsMp4Session } from './mp4WebCodecsRecorder'
import type { AspectRatio, ExportPreset } from './types'

/**
 * Instagram & 4K Master 60 FPS Video Exporter.
 *
 * Primary path: WebCodecs `VideoEncoder` + `mp4-muxer` (`fastStart: 'in-memory'`)
 *  - Real ISO BMFF MP4 with `moov` at front (instant seeking in QuickTime, iOS, VLC, IG & DaVinci)
 *  - Exact duration, monotonic 60fps timestamps, and explicit Rec. 709 color space (`colr` atom)
 *
 * Automatic fallback: `MediaRecorder` + pure-TS WebM `Duration` atom patcher.
 */
export interface ExportPresetMeta {
  id: ExportPreset
  label: string
  shortLabel: string
  bitrate: number
  fps: number
  tag: string
  description: string
}

export const EXPORT_PRESETS: ExportPresetMeta[] = [
  {
    id: 'ig-1080',
    label: 'IG 1080p',
    shortLabel: '1080p',
    bitrate: 16_000_000,
    fps: 60,
    tag: '1080p60',
    description: 'Direct Instagram Reels/Feed upload · 16 Mbps · 60fps FastStart MP4 (Rec.709)',
  },
  {
    id: 'edits-2k',
    label: 'Edits 2K',
    shortLabel: '2K',
    bitrate: 28_000_000,
    fps: 60,
    tag: '2k60',
    description: 'Best for Instagram Edits / CapCut · 28 Mbps · 60fps FastStart MP4 (Rec.709)',
  },
  {
    id: 'master-4k',
    label: '4K 120fps',
    shortLabel: '4K',
    bitrate: 120_000_000,
    fps: 120,
    tag: '4k120',
    description:
      'Locked 120fps · 120 Mbps CBR 2160p Master for DaVinci, Premiere & YouTube (Rec.709)',
  },
]

export const EXPORT_PRESET_BY_ID: Record<ExportPreset, ExportPresetMeta> = {
  'ig-1080': EXPORT_PRESETS[0],
  'edits-2k': EXPORT_PRESETS[1],
  'master-4k': EXPORT_PRESETS[2],
}

export interface ReelRecorderSession {
  captureFrame: () => void
  stop: () => void
  cancel: () => void
}

function evenPx(v: number): number {
  return Math.max(2, Math.round(v / 2) * 2)
}

/**
 * Computes exact even pixel dimensions for the chosen aspect ratio & export preset,
 * clamped gracefully to the GPU's `MAX_TEXTURE_SIZE` so rendering never blanks out.
 */
export function getExportTargetPixels(
  aspectRatio: AspectRatio,
  preset: ExportPreset,
  cssW: number,
  cssH: number,
  gpuMax = 4096,
): { pw: number; ph: number; dpr: number } {
  let targetW = 1080
  let targetH = 1920

  if (preset === 'master-4k') {
    if (aspectRatio === '9:16') {
      targetW = 2160
      targetH = 3840
    } else if (aspectRatio === '4:5') {
      targetW = 2160
      targetH = 2700
    } else if (aspectRatio === '1:1') {
      targetW = 2160
      targetH = 2160
    } else {
      targetW = 3840
      targetH = 2160
    }
  } else if (preset === 'edits-2k') {
    if (aspectRatio === '9:16') {
      targetW = 1440
      targetH = 2560
    } else if (aspectRatio === '4:5') {
      targetW = 1440
      targetH = 1800
    } else if (aspectRatio === '1:1') {
      targetW = 1440
      targetH = 1440
    } else {
      targetW = 2560
      targetH = 1440
    }
  } else {
    if (aspectRatio === '9:16') {
      targetW = 1080
      targetH = 1920
    } else if (aspectRatio === '4:5') {
      targetW = 1080
      targetH = 1350
    } else if (aspectRatio === '1:1') {
      targetW = 1080
      targetH = 1080
    } else {
      targetW = 1920
      targetH = 1080
    }
  }

  if (aspectRatio === 'full') {
    const safeMax = Math.max(1280, Math.min(gpuMax, targetW))
    const maxEdge = Math.max(cssW, cssH, 1)
    const dpr = Math.max(1, safeMax / maxEdge)
    return { pw: evenPx(cssW * dpr), ph: evenPx(cssH * dpr), dpr }
  }

  const maxTarget = Math.max(targetW, targetH)
  if (maxTarget > gpuMax && gpuMax >= 1024) {
    const scale = gpuMax / maxTarget
    targetW = evenPx(targetW * scale)
    targetH = evenPx(targetH * scale)
  }

  return { pw: evenPx(targetW), ph: evenPx(targetH), dpr: targetW / Math.max(1, cssW) }
}

function downloadBlob(
  blob: Blob,
  filenameBase: string,
  preset: ExportPreset,
  w: number,
  h: number,
  ext: string,
): string {
  const url = URL.createObjectURL(blob)
  const safeName =
    filenameBase
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'travel-timeline-reel'
  const tag = EXPORT_PRESET_BY_ID[preset]?.tag ?? '1080p60'
  const fullName = `${safeName}-${tag}-${w}x${h}.${ext}`

  const a = document.createElement('a')
  a.href = url
  a.download = fullName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 25000)
  return fullName
}

function pickSupportedMime(isHighRes: boolean): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' }
  }
  const candidates = isHighRes
    ? [
        { mimeType: 'video/mp4;codecs=avc1.640034', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.640033', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.640032', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.64002a', ext: 'mp4' },
        { mimeType: 'video/mp4', ext: 'mp4' },
        { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
        { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
        { mimeType: 'video/webm', ext: 'webm' },
      ]
    : [
        { mimeType: 'video/mp4;codecs=avc1.64002a', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.640033', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.4d402a', ext: 'mp4' },
        { mimeType: 'video/mp4', ext: 'mp4' },
        { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
        { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
        { mimeType: 'video/webm', ext: 'webm' },
      ]
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c
  }
  return { mimeType: '', ext: 'webm' }
}

function computeTargetBitrate(width: number, height: number, preset: ExportPreset): number {
  const meta = EXPORT_PRESET_BY_ID[preset] ?? EXPORT_PRESETS[0]
  const pixels = width * height
  if (preset === 'master-4k' && pixels < 3_500_000) return 28_000_000
  if (pixels < 1_500_000) return 12_000_000
  return meta.bitrate
}

function startMediaRecorderFallback(
  canvas: HTMLCanvasElement,
  filenameBase: string,
  preset: ExportPreset,
  onComplete: (downloadedFile: string) => void,
  onError: (message: string) => void,
): ReelRecorderSession | null {
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    onError('Video recording is not supported in this browser')
    return null
  }

  let activeStream: MediaStream | null = null
  try {
    activeStream = canvas.captureStream(60)
    const isHighRes =
      preset === 'master-4k' || preset === 'edits-2k' || canvas.width * canvas.height >= 3_200_000
    let { mimeType, ext } = pickSupportedMime(isHighRes)
    const videoBitsPerSecond = computeTargetBitrate(canvas.width, canvas.height, preset)

    let recorder: MediaRecorder
    try {
      const options: MediaRecorderOptions = { videoBitsPerSecond }
      if (mimeType) options.mimeType = mimeType
      recorder = new MediaRecorder(activeStream, options)
    } catch {
      try {
        mimeType = ''
        recorder = new MediaRecorder(activeStream, { videoBitsPerSecond })
      } catch {
        mimeType = ''
        recorder = new MediaRecorder(activeStream)
      }
    }
    const actualMime = recorder.mimeType || mimeType || 'video/webm'
    if (!mimeType && recorder.mimeType) {
      ext = recorder.mimeType.includes('mp4') ? 'mp4' : 'webm'
    }

    const chunks: BlobPart[] = []
    let cancelled = false
    const startWallMs = performance.now()

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data)
    }

    recorder.onerror = () => {
      cancelled = true
      activeStream?.getTracks().forEach((t) => {
        t.stop()
      })
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        // Ignore stop errors after fatal recorder error
      }
      onError('Recording failed unexpectedly')
    }

    recorder.onstop = () => {
      const durationMs = Math.max(100, performance.now() - startWallMs)
      activeStream?.getTracks().forEach((t) => {
        t.stop()
      })
      if (cancelled || chunks.length === 0) return

      const rawBlob = new Blob(chunks, { type: actualMime })
      void (async () => {
        const finalBlob = ext === 'webm' ? await patchWebmDuration(rawBlob, durationMs) : rawBlob
        const fullName = downloadBlob(
          finalBlob,
          filenameBase,
          preset,
          canvas.width,
          canvas.height,
          ext,
        )
        onComplete(fullName)
      })()
    }

    recorder.start(500)

    return {
      captureFrame: () => {},
      stop: () => {
        if (recorder.state !== 'inactive') recorder.stop()
      },
      cancel: () => {
        cancelled = true
        if (recorder.state !== 'inactive') recorder.stop()
      },
    }
  } catch (err) {
    activeStream?.getTracks().forEach((t) => {
      t.stop()
    })
    onError(err instanceof Error ? err.message : 'Unable to start recording')
    return null
  }
}

export function startCanvasReelRecording(
  canvas: HTMLCanvasElement,
  filenameBase: string,
  preset: ExportPreset,
  onComplete: (downloadedFile: string) => void,
  onError: (message: string) => void,
): ReelRecorderSession | null {
  const isHighRes =
    preset === 'master-4k' || preset === 'edits-2k' || canvas.width * canvas.height >= 3_200_000
  const videoBitsPerSecond = computeTargetBitrate(canvas.width, canvas.height, preset)
  // Capture exact recording pixel dimensions NOW before cancelRecordingResize() shrinks preview canvas back
  const recW = canvas.width
  const recH = canvas.height

  let fallbackSession: ReelRecorderSession | null = null
  let cancelled = false

  // Try hardware/software WebCodecs FastStart MP4 FIRST (exact duration, seek cues & Rec.709 `colr` metadata!)
  const presetMeta = EXPORT_PRESET_BY_ID[preset] ?? EXPORT_PRESETS[0]
  const wcSession = tryCreateWebCodecsMp4Session(
    canvas,
    videoBitsPerSecond,
    isHighRes,
    presetMeta.fps,
    (blob, ext) => {
      if (cancelled) return
      const fullName = downloadBlob(blob, filenameBase, preset, recW, recH, ext)
      onComplete(fullName)
    },
    (wcErr) => {
      // If WebCodecs fails cleanly before/at start, notify user rather than silently dropping recording
      if (cancelled) return
      if (!fallbackSession) {
        console.warn('[reelRecorder] WebCodecs unavailable, falling back to MediaRecorder:', wcErr)
        fallbackSession = startMediaRecorderFallback(
          canvas,
          filenameBase,
          preset,
          onComplete,
          onError,
        )
      }
    },
  )

  if (wcSession) {
    // Capture keyframe #0 immediately (canvas already has frame 0 rendered at full export resolution)
    wcSession.captureFrame()
    return {
      captureFrame: () => {
        if (fallbackSession) fallbackSession.captureFrame()
        else wcSession.captureFrame()
      },
      stop: () => {
        if (fallbackSession) fallbackSession.stop()
        else wcSession.stop()
      },
      cancel: () => {
        cancelled = true
        fallbackSession?.cancel()
        wcSession.cancel()
      },
    }
  }

  return startMediaRecorderFallback(canvas, filenameBase, preset, onComplete, onError)
}
