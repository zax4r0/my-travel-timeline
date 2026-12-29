import {
  ArrayBufferTarget,
  FileSystemWritableFileStreamTarget,
  Muxer,
} from 'mp4-muxer'

/**
 * WebCodecs H.264 encoder probing & low-memory MP4 output target helpers
 * for the Blender-style offline video renderer (supports up to 4K 120fps).
 */

export const BT709_COLOR_SPACE: VideoColorSpaceInit = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
}

export interface SaveFileHandleLike {
  createWritable: () => Promise<FileSystemWritableFileStream>
}

interface ShowSaveFilePickerOptions {
  suggestedName?: string
  types?: Array<{ description?: string; accept: Record<string, string[]> }>
}

type ShowSaveFilePickerFn = (opts?: ShowSaveFilePickerOptions) => Promise<SaveFileHandleLike>

/** Request a direct-to-disk MP4 file handle synchronously inside the user click gesture. */
export async function promptMp4SaveHandle(
  suggestedName: string,
): Promise<{ handle: SaveFileHandleLike | null; aborted: boolean }> {
  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePickerFn })
    .showSaveFilePicker
  if (typeof picker !== 'function') return { handle: null, aborted: false }
  try {
    const handle = await picker({
      suggestedName,
      types: [{ description: 'MP4 Video', accept: { 'video/mp4': ['.mp4'] } }],
    })
    return { handle, aborted: false }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { handle: null, aborted: true }
    }
    // Unsupported context (e.g., sandboxed iframe) — fall back to Blob download
    return { handle: null, aborted: false }
  }
}

/**
 * Test-encode ONE real blank frame with a candidate config so we catch desktop GPU
 * drivers that falsely report `isConfigSupported() === true` then fail at `encode()`.
 */
async function probeSingleFrameEncode(cfg: VideoEncoderConfig): Promise<boolean> {
  const probeCanvas = document.createElement('canvas')
  probeCanvas.width = cfg.width
  probeCanvas.height = cfg.height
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
    const vf = new VideoFrame(probeCanvas, {
      timestamp: 0,
      duration: Math.round(1_000_000 / Math.max(1, cfg.framerate ?? 60)),
      alpha: 'discard',
    })
    encoder.encode(vf, { keyFrame: true })
    vf.close()
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('probe timeout')), 4000),
      ),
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
    probeCanvas.width = 0
    probeCanvas.height = 0
  }
}

/**
 * Pick the highest-quality verified H.264 config that genuinely encodes on THIS device.
 *  - For 4K 120fps, only uses H.264 Level 6.1/6.0 (`avc1.64003d` / `avc1.64003c`) first.
 *  - Falls back across bitrate tiers (`120M -> 80M -> 60M`), `latencyMode`, and HW/SW paths.
 */
export async function pickVerifiedEncoderConfig(
  width: number,
  height: number,
  targetBitrate: number,
  fps: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null
  }
  const pixels = width * height
  const codecs =
    fps >= 120 && pixels >= 3_200_000
      ? ['avc1.64003d', 'avc1.64003c', 'avc1.640034', 'avc1.640033']
      : fps >= 120
        ? ['avc1.640034', 'avc1.640033', 'avc1.64003d', 'avc1.640032', 'avc1.64002a']
        : pixels >= 3_200_000
          ? ['avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.64002a', 'avc1.4d4033']
          : ['avc1.64002a', 'avc1.640033', 'avc1.4d402a', 'avc1.42e02a']

  const bitrates =
    targetBitrate >= 100_000_000
      ? [targetBitrate, 80_000_000, 56_000_000]
      : targetBitrate >= 40_000_000
        ? [targetBitrate, 32_000_000]
        : [targetBitrate]

  const modes: Array<{
    hw?: HardwareAcceleration
    br?: BitrateMode
    latency: LatencyMode
  }> = [
    { hw: 'prefer-hardware', br: 'constant', latency: 'quality' },
    { hw: 'prefer-hardware', latency: 'quality' },
    { hw: 'prefer-hardware', latency: 'realtime' },
    { br: 'constant', latency: 'quality' },
    { latency: 'quality' },
    { latency: 'realtime' },
  ]

  for (const bitrate of bitrates) {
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
            latencyMode: mode.latency,
          }
          if (mode.hw) cfg.hardwareAcceleration = mode.hw
          if (mode.br) cfg.bitrateMode = mode.br
          const res = await VideoEncoder.isConfigSupported(cfg)
          if (!res.supported) continue
          const ok = await probeSingleFrameEncode(cfg)
          if (ok) return cfg
        } catch {
          // Try next candidate
        }
      }
    }
  }
  return null
}

export interface MuxerTargetSession {
  muxer: Muxer<ArrayBufferTarget> | Muxer<FileSystemWritableFileStreamTarget>
  finishAndSave: (fileName: string, chunkCount: number) => Promise<void>
  abort: () => Promise<void>
}

/**
 * Create a memory-safe FastStart MP4 muxer session.
 *  - When `fileHandle` is provided (Desktop 4K/large exports), writes directly to disk via
 *    `FileSystemWritableFileStreamTarget` (~16 MB RAM even for multi-GB 4K 120fps videos!).
 *  - Otherwise reserves the FastStart header once (`expectedVideoChunks`) inside a single
 *    `ArrayBufferTarget` so `finalize()` never doubles RAM with an `'in-memory'` copy.
 */
export async function createMp4MuxerSession(
  width: number,
  height: number,
  fps: number,
  expectedFrames: number,
  fileHandle?: SaveFileHandleLike | null,
): Promise<MuxerTargetSession> {
  const fastStart = { expectedVideoChunks: Math.max(64, expectedFrames + 128) }
  const video = { codec: 'avc' as const, width, height, frameRate: fps }

  if (fileHandle) {
    const writable = await fileHandle.createWritable()
    const target = new FileSystemWritableFileStreamTarget(writable, {
      chunkSize: 16 * 1024 * 1024,
    })
    const muxer = new Muxer({
      target,
      fastStart,
      firstTimestampBehavior: 'strict',
      video,
    })
    return {
      muxer,
      finishAndSave: async (_fileName, chunkCount) => {
        if (chunkCount === 0) throw new Error('Encoder produced 0 video frames.')
        muxer.finalize()
        await writable.close()
      },
      abort: async () => {
        try {
          await writable.abort()
        } catch {
          // Ignore stream abort errors
        }
      },
    }
  }

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    fastStart,
    firstTimestampBehavior: 'strict',
    video,
  })
  return {
    muxer,
    finishAndSave: async (fileName, chunkCount) => {
      if (chunkCount === 0) throw new Error('Encoder produced 0 video frames.')
      muxer.finalize()
      const buffer = target.buffer
      if (buffer.byteLength === 0) throw new Error('Rendered MP4 buffer was empty.')
      const blob = new Blob([buffer], { type: 'video/mp4' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      // Keep object URL alive 60s so large 4K files finish flushing to Downloads safely
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
    abort: async () => {},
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
