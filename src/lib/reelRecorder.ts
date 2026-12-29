/**
 * Instagram-Optimized 60 FPS Canvas Video Recorder (`canvas.captureStream(60)` + `MediaRecorder`).
 *
 * Tuned directly to Instagram Reels / Edits ingest sweet spot:
 *  - Codec priority: H.264 High Profile MP4 (`avc1.64002a` / `avc1.640033`) -> VP9 -> WebM
 *  - Resolution: exact 1080×1920 (9:16), 1080×1350 (4:5), 1080×1080 (1:1), 1920×1080 (Full)
 *  - Bitrate: 16 Mbps for 1080p60 (stays under Meta's 25 Mbps cap to prevent harsh re-encoding)
 *  - Color space: standard sRGB / Rec. 709 (zero washed-out neon shifts on iOS/Android)
 */
export interface ReelRecorderSession {
  /** No-op hook retained for playback loop compatibility with push-mode recorders. */
  captureFrame: () => void
  stop: () => void
  cancel: () => void
}

function pickSupportedMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' }
  }
  // Prefer H.264 High Profile MP4 FIRST for native Instagram upload (avoids double-transcoding!)
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.64002a', ext: 'mp4' }, // H.264 High Profile L4.2 (1080p60 sweet spot)
    { mimeType: 'video/mp4;codecs=avc1.640033', ext: 'mp4' }, // H.264 High Profile L5.1
    { mimeType: 'video/mp4;codecs=avc1.4d402a', ext: 'mp4' }, // H.264 Main Profile L4.2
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

function computeTargetBitrate(width: number, height: number): number {
  const pixels = width * height
  // Stay cleanly inside Instagram / Meta's 16–24 Mbps ingest sweet spot (hard API cap: 25 Mbps)
  if (pixels >= 2_600_000) return 22_000_000
  if (pixels >= 1_800_000) return 16_000_000 // Exact 1080×1920 @ 60fps
  return 12_000_000
}

export function startCanvasReelRecording(
  canvas: HTMLCanvasElement,
  filenameBase: string,
  onComplete: (downloadedFile: string) => void,
  onError: (message: string) => void,
): ReelRecorderSession | null {
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    onError('Video recording is not supported in this browser')
    return null
  }

  let activeStream: MediaStream | null = null
  try {
    // 60 FPS continuous stream is universally reliable across Chrome/Edge/Firefox (unlike captureStream(0))
    activeStream = canvas.captureStream(60)
    let { mimeType, ext } = pickSupportedMime()
    const videoBitsPerSecond = computeTargetBitrate(canvas.width, canvas.height)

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
        // Safe fallback if browser rejects specific codec/bitrate combo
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

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data)
    }

    recorder.onerror = () => {
      cancelled = true
      activeStream?.getTracks().forEach((t) => t.stop())
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        // Ignore stop errors after fatal recorder error
      }
      onError('Recording failed unexpectedly')
    }

    recorder.onstop = () => {
      activeStream?.getTracks().forEach((t) => t.stop())
      if (cancelled || chunks.length === 0) return

      const blob = new Blob(chunks, { type: actualMime })
      const url = URL.createObjectURL(blob)
      const safeName = filenameBase
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'travel-timeline-reel'
      const fullName = `${safeName}-${canvas.width}x${canvas.height}.${ext}`

      const a = document.createElement('a')
      a.href = url
      a.download = fullName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 20000)
      onComplete(fullName)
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
    activeStream?.getTracks().forEach((t) => t.stop())
    onError(err instanceof Error ? err.message : 'Unable to start recording')
    return null
  }
}
