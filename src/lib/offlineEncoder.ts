import { MAP_THEME_BY_ID } from './mapThemes'
import { FINALE_OUTRO_SEC } from './pacingEngine'
import type { RasterTileCache } from './tileCache'
import type { CompiledLeg, MapLayer, SpeedKeyframe } from './types'

export {
  createMp4MuxerSession,
  promptMp4SaveHandle,
  type MuxerTargetSession,
  type SaveFileHandleLike,
} from './mp4StreamTarget'

/**
 * WebCodecs H.264 encoder probing & metadata helpers
 * for the Blender-style offline video renderer (supports up to 4K 120fps).
 */

export const BT709_COLOR_SPACE: VideoColorSpaceInit = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
}

export interface ProbeEncoderOptions {
  /** Skip `prefer-hardware` (used when retrying after a GPU driver rejects real WebGL2 frames). */
  forceSoftware?: boolean
  /** Actual export canvas (WebGL2 or 2D) so the probe verifies the real GPU-to-encoder path. */
  probeCanvas?: HTMLCanvasElement
}

function makeFallbackProbeCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#38bdf8'
    ctx.fillRect(Math.round(width * 0.1), Math.round(height * 0.1), 160, 40)
  }
  return c
}

/**
 * Test-encode ONE real frame with a candidate config so we catch desktop GPU
 * drivers that falsely report `isConfigSupported() === true` then fail at `encode()`.
 */
async function probeSingleFrameEncode(
  cfg: VideoEncoderConfig,
  sourceCanvas: HTMLCanvasElement,
): Promise<boolean> {
  let failed = false
  let gotChunk = false
  let encoder: VideoEncoder | null = null
  try {
    encoder = new VideoEncoder({
      output: () => {
        gotChunk = true
      },
      error: () => {
        failed = true
      },
    })
    encoder.configure(cfg)
    const vf = new VideoFrame(sourceCanvas, {
      timestamp: 0,
      duration: Math.round(1_000_000 / Math.max(1, cfg.framerate ?? 60)),
      alpha: 'discard',
    })
    encoder.encode(vf, { keyFrame: true })
    vf.close()
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('probe timeout')), 2000)),
    ])
    return !failed && gotChunk
  } catch {
    return false
  } finally {
    try {
      if (encoder && encoder.state !== 'closed') encoder.close()
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Pick the highest-quality verified H.264 config that genuinely encodes on THIS device.
 *  - Includes H.264 Level 6.1/6.0 (`avc1.64003d` / `avc1.64003c`) for both 4K 120fps and 4K 60fps.
 *  - Falls back across bitrate tiers (`120M -> 80M -> 60M -> 45M`), `latencyMode`, and HW/SW paths.
 *  - Enforces a 12s total wall-budget so broken GPU drivers never stall export startup.
 */
export async function pickVerifiedEncoderConfig(
  width: number,
  height: number,
  targetBitrate: number,
  fps: number,
  opts?: ProbeEncoderOptions,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null
  }
  const pixels = width * height
  const codecs =
    fps >= 120 && pixels >= 3_200_000
      ? ['avc1.64003d', 'avc1.64003c', 'avc1.640034', 'avc1.640033']
      : pixels >= 3_200_000
        ? ['avc1.640034', 'avc1.64003d', 'avc1.64003c', 'avc1.640033', 'avc1.640032', 'avc1.4d4033']
        : ['avc1.64002a', 'avc1.640033', 'avc1.4d402a', 'avc1.42e02a']

  const bitrates =
    targetBitrate >= 100_000_000
      ? [targetBitrate, 80_000_000, 60_000_000, 45_000_000]
      : targetBitrate >= 40_000_000
        ? [targetBitrate, 32_000_000, 24_000_000]
        : [targetBitrate]

  const modes: Array<{
    hw?: HardwareAcceleration
    br?: BitrateMode
    latency: LatencyMode
  }> = opts?.forceSoftware
    ? [
        { hw: 'prefer-software', br: 'variable', latency: 'quality' },
        { hw: 'prefer-software', latency: 'quality' },
        { latency: 'quality' },
        { latency: 'realtime' },
      ]
    : [
        { hw: 'prefer-hardware', br: 'constant', latency: 'quality' },
        { hw: 'prefer-hardware', br: 'variable', latency: 'quality' },
        { hw: 'prefer-hardware', latency: 'realtime' },
        { br: 'constant', latency: 'quality' },
        { br: 'variable', latency: 'quality' },
        { latency: 'realtime' },
      ]

  const ownCanvas = !opts?.probeCanvas
  const sourceCanvas = opts?.probeCanvas ?? makeFallbackProbeCanvas(width, height)
  const deadline = performance.now() + 12_000
  const testedKeys = new Set<string>()

  try {
    for (const bitrate of bitrates) {
      for (const mode of modes) {
        for (const codec of codecs) {
          if (performance.now() > deadline) return null
          const key = `${codec}|${bitrate}|${mode.hw ?? 'auto'}|${mode.br ?? 'auto'}|${mode.latency}`
          if (testedKeys.has(key)) continue
          testedKeys.add(key)
          try {
            const cfg: VideoEncoderConfig = {
              codec,
              width,
              height,
              bitrate,
              framerate: fps,
              avc: { format: 'avc' },
              latencyMode: mode.latency,
            }
            if (mode.hw) cfg.hardwareAcceleration = mode.hw
            if (mode.br) cfg.bitrateMode = mode.br
            const res = await VideoEncoder.isConfigSupported(cfg)
            if (!res.supported) continue
            const ok = await probeSingleFrameEncode(cfg, sourceCanvas)
            if (ok) return cfg
          } catch {
            // Try next candidate
          }
        }
      }
    }
    return null
  } finally {
    if (ownCanvas) {
      sourceCanvas.width = 0
      sourceCanvas.height = 0
    }
  }
}

export function buildExportFileName(
  title: string,
  exportPreset: string,
  fps: number,
  width: number,
  height: number,
): string {
  const safeName =
    (title || 'travel-timeline')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'travel-timeline'
  return `${safeName}-${exportPreset}-${fps}fps-${width}x${height}.mp4`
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

export function getLegModeLabel(leg: CompiledLeg): string {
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

export async function warmTilesForPose(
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

export function computeExportFrameCount(
  totalDuration: number,
  speedKfs: SpeedKeyframe[],
  safeSpeed: number,
  fps: number,
): { timelineFrames: number; totalFrames: number } {
  const stepDt = 1 / fps
  let simT = 0
  let timelineFrames = 0
  const maxSafetyFrames = Math.ceil((totalDuration / 0.25) * fps) + fps * 2
  while (simT < totalDuration && timelineFrames < maxSafetyFrames) {
    simT += stepDt * sampleSpeedAt(speedKfs, safeSpeed, simT)
    timelineFrames++
  }
  return {
    timelineFrames,
    totalFrames: Math.max(1, timelineFrames + Math.ceil(FINALE_OUTRO_SEC * fps)),
  }
}
