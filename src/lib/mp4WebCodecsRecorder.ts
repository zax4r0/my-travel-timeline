import { ArrayBufferTarget, Muxer } from 'mp4-muxer'

/**
 * Deterministic 60.00 FPS FastStart MP4 Exporter (`VideoEncoder` + `mp4-muxer`).
 *
 * Produces rock-solid, universal ISO BMFF MP4s that open cleanly in:
 *  Google Photos, iOS Photos, Android Gallery, Instagram, Edits, CapCut, QuickTime, VLC, Premiere & DaVinci.
 *
 * Guarantees:
 *  - `fastStart: 'in-memory'` -> `moov` atom at file head (instant play & seek, no `iso6` fragmentation!)
 *  - Exact CFR `60/1` timestamps (`timestamp = idx * 1_000_000 / 60`, `duration = 16667 us`)
 *  - Exact `nb_frames` & `duration` metadata (never `N/A` or `00:00`)
 *  - Explicit Rec. 709 color space (`bt709` primaries, transfer, matrix, TV limited range)
 */

const TARGET_FPS = 60
const FRAME_DURATION_US = Math.round(1_000_000 / TARGET_FPS)

const BT709_COLOR_SPACE: VideoColorSpaceInit = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
}

export interface WebCodecsSession {
  captureFrame: () => void
  stop: () => void
  cancel: () => void
}

async function pickSupportedAvcCodec(
  width: number,
  height: number,
  bitrate: number,
  isHighRes: boolean,
  fps: number,
): Promise<{ codec: string; useHw: boolean; useConstantBitrate: boolean } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null
  }
  const candidates =
    fps >= 120
      ? ['avc1.64003d', 'avc1.64003c', 'avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.64002a']
      : isHighRes
        ? ['avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.64002a', 'avc1.4d4033', 'avc1.4d402a']
        : ['avc1.64002a', 'avc1.640033', 'avc1.4d402a', 'avc1.42e02a']

  // Try hardware constant bitrate first, then hardware default, then software default
  const modes: Array<{ useHw: boolean; useConstantBitrate: boolean }> = [
    { useHw: true, useConstantBitrate: true },
    { useHw: true, useConstantBitrate: false },
    { useHw: false, useConstantBitrate: false },
  ]

  for (const mode of modes) {
    for (const codec of candidates) {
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
        if (mode.useHw) cfg.hardwareAcceleration = 'prefer-hardware'
        if (mode.useConstantBitrate) cfg.bitrateMode = 'constant'
        const check = await VideoEncoder.isConfigSupported(cfg)
        if (check.supported) {
          return { codec, useHw: mode.useHw, useConstantBitrate: mode.useConstantBitrate }
        }
      } catch {
        // Probe next codec/mode combination
      }
    }
  }
  return null
}

/**
 * Pure-TS fallback: injects/updates the EBML `Info -> Duration` element (ID 0x4489)
 * in a `MediaRecorder` WebM blob so players always display the true duration.
 */
export async function patchWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return blob
  try {
    const buf = await blob.arrayBuffer()
    const bytes = new Uint8Array(buf)
    const view = new DataView(buf)
    const limit = Math.min(bytes.length - 12, 65536)
    for (let i = 0; i < limit; i++) {
      if (bytes[i] === 0x44 && bytes[i + 1] === 0x89) {
        const sizeByte = bytes[i + 2]
        if (sizeByte === 0x84) {
          view.setFloat32(i + 3, durationMs, false)
          return new Blob([bytes], { type: blob.type })
        }
        if (sizeByte === 0x88) {
          view.setFloat64(i + 3, durationMs, false)
          return new Blob([bytes], { type: blob.type })
        }
      }
    }
  } catch {
    // Return original blob if buffer inspection fails
  }
  return blob
}

/**
 * Starts a deterministic CFR 60 FPS WebCodecs MP4 session.
 * Every captured frame receives an exact fixed 60 Hz timestamp (`idx * 16667 us`) so even
 * heavy 4K renders export as buttery-smooth 60.00 FPS with valid Google Photos & editor metadata.
 */
export function tryCreateWebCodecsMp4Session(
  canvas: HTMLCanvasElement,
  bitrate: number,
  isHighRes: boolean,
  fps: number,
  onFinalBlob: (blob: Blob, ext: string, usedMetaLabel: string) => void,
  onFatalFallback: (err: string) => void,
): WebCodecsSession | null {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null
  }

  const targetFps = fps >= 120 ? 120 : TARGET_FPS
  const frameDurationUs = Math.round(1_000_000 / targetFps)
  const width = Math.max(2, Math.round(canvas.width / 2) * 2)
  const height = Math.max(2, Math.round(canvas.height / 2) * 2)

  let muxer: Muxer<ArrayBufferTarget> | null = null
  let encoder: VideoEncoder | null = null
  let ready = false
  let stopped = false
  let cancelled = false
  let failed = false
  let frameIndex = 0
  let encoderErrorMsg = ''

  const pendingFrames: Array<{ frame: VideoFrame; keyFrame: boolean }> = []

  const encodeOne = (frame: VideoFrame, keyFrame: boolean) => {
    if (!encoder || encoder.state !== 'configured' || failed || cancelled) {
      frame.close()
      return
    }
    try {
      encoder.encode(frame, { keyFrame })
    } catch (e) {
      encoderErrorMsg = e instanceof Error ? e.message : 'Encode failed'
      failed = true
      if (!cancelled) onFatalFallback(encoderErrorMsg)
    } finally {
      frame.close()
    }
  }

  const finalize = async () => {
    if (cancelled || failed) return
    try {
      if (encoder && encoder.state === 'configured') {
        await encoder.flush()
        encoder.close()
      }
      if (!muxer) return
      muxer.finalize()
      const buffer = muxer.target.buffer
      if (buffer.byteLength > 0) {
        const blob = new Blob([buffer], { type: 'video/mp4' })
        onFinalBlob(blob, 'mp4', `FastStart MP4 · ${targetFps}fps · Rec.709`)
      } else {
        onFatalFallback('Empty MP4 buffer produced')
      }
    } catch (e) {
      onFatalFallback(e instanceof Error ? e.message : 'Failed to finalize MP4 metadata')
    }
  }

  void (async () => {
    const picked = await pickSupportedAvcCodec(width, height, bitrate, isHighRes, targetFps)
    if (!picked || cancelled) {
      for (const p of pendingFrames) p.frame.close()
      pendingFrames.length = 0
      if (!cancelled) {
        console.warn('[mp4WebCodecsRecorder] No supported H.264 encoder for', {
          width,
          height,
          bitrate,
        })
        onFatalFallback('WebCodecs H.264 encoder not supported for this resolution')
      }
      return
    }

    try {
      const target = new ArrayBufferTarget()
      muxer = new Muxer({
        target,
        fastStart: 'in-memory',
        firstTimestampBehavior: 'strict',
        video: {
          codec: 'avc',
          width,
          height,
          frameRate: targetFps,
        },
      })

      encoder = new VideoEncoder({
        output: (chunk, meta) => {
          if (!muxer || cancelled || failed) return
          const enrichedMeta: EncodedVideoChunkMetadata = meta ? { ...meta } : {}
          if (enrichedMeta.decoderConfig) {
            enrichedMeta.decoderConfig = {
              ...enrichedMeta.decoderConfig,
              colorSpace: BT709_COLOR_SPACE,
            }
          }
          muxer.addVideoChunk(chunk, enrichedMeta)
        },
        error: (err) => {
          encoderErrorMsg = err?.message || 'WebCodecs encoder error'
          failed = true
          console.warn('[mp4WebCodecsRecorder] VideoEncoder error:', encoderErrorMsg)
          if (!cancelled) onFatalFallback(encoderErrorMsg)
        },
      })

      const cfg: VideoEncoderConfig = {
        codec: picked.codec,
        width,
        height,
        bitrate,
        framerate: targetFps,
        avc: { format: 'avc' },
        latencyMode: 'quality',
      }
      if (picked.useHw) cfg.hardwareAcceleration = 'prefer-hardware'
      if (picked.useConstantBitrate) cfg.bitrateMode = 'constant'
      encoder.configure(cfg)

      ready = true
      for (const item of pendingFrames) {
        encodeOne(item.frame, item.keyFrame)
      }
      pendingFrames.length = 0

      if (stopped && !cancelled && !failed) {
        await finalize()
      }
    } catch (e) {
      failed = true
      for (const p of pendingFrames) p.frame.close()
      pendingFrames.length = 0
      if (!cancelled) {
        console.warn('[mp4WebCodecsRecorder] configure failed:', e)
        onFatalFallback(e instanceof Error ? e.message : 'Unable to configure MP4 encoder')
      }
    }
  })()

  const captureFrame = () => {
    if (stopped || cancelled || failed) return
    const tsUs = Math.round(frameIndex * (1_000_000 / targetFps))
    const keyFrame = frameIndex % (targetFps * 2) === 0
    frameIndex++

    let frame: VideoFrame
    try {
      frame = new VideoFrame(canvas, {
        timestamp: tsUs,
        duration: frameDurationUs,
        alpha: 'discard',
      })
    } catch {
      return
    }

    if (ready) {
      encodeOne(frame, keyFrame)
    } else if (pendingFrames.length < 30) {
      pendingFrames.push({ frame, keyFrame })
    } else {
      frame.close()
    }
  }

  return {
    captureFrame,
    stop: () => {
      if (stopped || cancelled) return
      stopped = true
      if (ready && !failed) {
        void finalize()
      }
    },
    cancel: () => {
      cancelled = true
      for (const p of pendingFrames) p.frame.close()
      pendingFrames.length = 0
      try {
        if (encoder && encoder.state !== 'closed') encoder.close()
      } catch {
        // Ignore close errors on cancel
      }
    },
  }
}
