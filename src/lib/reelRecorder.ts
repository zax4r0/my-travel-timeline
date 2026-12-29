/**
 * Client-side 60 FPS Canvas Video Recorder (`canvas.captureStream` + `MediaRecorder`).
 *
 * Records the live native HiDPI canvas directly (with HUD odometer + 3-cluster black
 * finale composited right onto the canvas) and auto-downloads the video file on finish.
 */
export interface ReelRecorderSession {
  stop: () => void
  cancel: () => void
}

function pickSupportedMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' }
  }
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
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
    // 18 Mbps bitrate for crisp 2K (1440x2560 / 2560x1440) neon trails without compression banding
    const options: MediaRecorderOptions = { videoBitsPerSecond: 18_000_000 }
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

    recorder.start(250)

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
