/**
 * Client-side True-2K 60 FPS Canvas Video Recorder (`canvas.captureStream` + `MediaRecorder`).
 *
 * Uses High-Profile H.264 (Level 5.1) or VP9 at 32 Mbps with 1s GOP chunks so 2K
 * (1440×2560 / 2560×1440) neon trails, satellite imagery, and HUD text stay razor sharp.
 */
export interface ReelRecorderSession {
  stop: () => void
  cancel: () => void
}

function pickSupportedMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' }
  }
  // Prefer High-Profile 2K-capable codecs first (NEVER Constrained Baseline avc1.42E01E!)
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.640033', ext: 'mp4' }, // H.264 High Profile L5.1 (4K/2K)
    { mimeType: 'video/mp4;codecs=avc1.64002a', ext: 'mp4' }, // H.264 High Profile L4.2 (1080p60/2K)
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },       // VP9 (crisp high-bitrate 2K)
    { mimeType: 'video/mp4;codecs=avc1.4d4033', ext: 'mp4' }, // H.264 Main Profile L5.1
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ]
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c
  }
  return { mimeType: '', ext: 'webm' }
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

  try {
    const stream = canvas.captureStream(60)
    const { mimeType, ext } = pickSupportedMime()
    // 32 Mbps target bitrate eliminates compression artifacts & macroblock blur on 2K neon trails
    const options: MediaRecorderOptions = { videoBitsPerSecond: 32_000_000 }
    if (mimeType) options.mimeType = mimeType

    const recorder = new MediaRecorder(stream, options)
    const chunks: BlobPart[] = []
    let cancelled = false

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data)
    }

    recorder.onerror = () => {
      onError('Recording failed unexpectedly')
    }

    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      if (cancelled || chunks.length === 0) return

      const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
      const url = URL.createObjectURL(blob)
      const safeName = filenameBase
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'travel-timeline-reel'
      const fullName = `${safeName}.${ext}`

      const a = document.createElement('a')
      a.href = url
      a.download = fullName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      onComplete(fullName)
    }

    // 1000ms timeslice gives the encoder clean bitrate allocation without frequent keyframe pumping
    recorder.start(1000)

    return {
      stop: () => {
        if (recorder.state !== 'inactive') recorder.stop()
      },
      cancel: () => {
        cancelled = true
        if (recorder.state !== 'inactive') recorder.stop()
      },
    }
  } catch (err) {
    onError(err instanceof Error ? err.message : 'Unable to start recording')
    return null
  }
}
