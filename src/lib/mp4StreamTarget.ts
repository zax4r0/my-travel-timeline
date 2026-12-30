import { Muxer, StreamTarget } from 'mp4-muxer'

/**
 * Memory-safe FastStart MP4 output targets for large / 4K 120fps exports:
 *
 *  1. User-chosen file handle (`showSaveFilePicker`, Chrome/Edge desktop)
 *     -> serialized direct-to-disk writes (~8–40 MiB RAM, zero Blob limits)
 *  2. OPFS temp file (`navigator.storage.getDirectory()`, Brave/Chrome/Edge/Firefox/Safari)
 *     -> zero-prompt direct-to-disk streaming so browsers WITHOUT Save Picker never OOM
 *  3. Chunked `StreamTarget` block map fallback (fixed 8 MiB blocks, zero doubling)
 */

const STREAM_CHUNK_SIZE = 8 * 1024 * 1024 // 8 MiB
const MAX_PENDING_WRITES = 4 // ~32 MiB max queued in memory before backpressure
const OPFS_TMP_PREFIX = 'mytimeline-export-'
const OPFS_CLEANUP_MS = 120_000
const BLOB_REVOKE_MS = 120_000

export interface SaveFileHandleLike {
  createWritable: () => Promise<FileSystemWritableFileStream>
}

interface ShowSaveFilePickerOptions {
  suggestedName?: string
  types?: Array<{ description?: string; accept: Record<string, string[]> }>
}

type ShowSaveFilePickerFn = (opts?: ShowSaveFilePickerOptions) => Promise<SaveFileHandleLike>

export interface MuxerTargetSession {
  muxer: Muxer<StreamTarget>
  targetLabel: 'disk-picker' | 'opfs' | 'memory-blocks'
  checkError: () => Error | null
  waitForBackpressure: () => Promise<void>
  finishAndSave: (fileName: string, chunkCount: number) => Promise<void>
  abort: () => Promise<void>
}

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
    // Unsupported context (e.g., sandboxed iframe) — fall through to OPFS / block map
    return { handle: null, aborted: false }
  }
}

function triggerBlobDownload(blob: Blob, fileName: string, onDone?: () => void): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => {
    URL.revokeObjectURL(url)
    onDone?.()
  }, BLOB_REVOKE_MS)
}

function createSerializedWritableSession(
  writable: FileSystemWritableFileStream,
  width: number,
  height: number,
  fps: number,
  expectedFrames: number,
  targetLabel: 'disk-picker' | 'opfs',
  onFinalizeFile?: () => Promise<void>,
  onCleanupTemp?: () => Promise<void>,
): MuxerTargetSession {
  let writeChain: Promise<void> = Promise.resolve()
  let pendingWrites = 0
  let writeError: Error | null = null
  let finalized = false

  const target = new StreamTarget({
    chunked: true,
    chunkSize: STREAM_CHUNK_SIZE,
    onData: (data, position) => {
      if (writeError) return
      // Copy chunk so downstream muxer operations never alias pending disk I/O
      const copy = data.slice()
      pendingWrites++
      writeChain = writeChain.then(async () => {
        try {
          if (!writeError) {
            await writable.write({ type: 'write', data: copy, position })
          }
        } catch (err) {
          writeError = err instanceof Error ? err : new Error(String(err))
        } finally {
          pendingWrites = Math.max(0, pendingWrites - 1)
        }
      })
    },
  })

  const muxer = new Muxer({
    target,
    fastStart: { expectedVideoChunks: Math.max(64, expectedFrames + 128) },
    firstTimestampBehavior: 'strict',
    video: { codec: 'avc', width, height, frameRate: fps },
  })

  return {
    muxer,
    targetLabel,
    checkError: () => writeError,
    waitForBackpressure: async () => {
      if (writeError) throw writeError
      if (pendingWrites >= MAX_PENDING_WRITES) {
        await writeChain
        if (writeError) throw writeError
      }
    },
    finishAndSave: async (_fileName, chunkCount) => {
      if (chunkCount === 0) throw new Error('Encoder produced 0 video frames.')
      finalized = true
      muxer.finalize()
      await writeChain
      if (writeError) throw writeError
      await writable.close()
      if (onFinalizeFile) await onFinalizeFile()
    },
    abort: async () => {
      try {
        await writeChain
      } catch {
        // Ignore queued write errors while aborting
      }
      if (!finalized) {
        try {
          await writable.abort()
        } catch {
          // Ignore stream abort errors
        }
      }
      if (onCleanupTemp) await onCleanupTemp()
    },
  }
}

async function openOpfsTempSession(
  width: number,
  height: number,
  fps: number,
  expectedFrames: number,
): Promise<{
  dir: FileSystemDirectoryHandle
  tmpName: string
  handle: FileSystemFileHandle
  writable: FileSystemWritableFileStream
} | null> {
  void width
  void height
  void fps
  void expectedFrames
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null
  try {
    const dir = await navigator.storage.getDirectory()
    // Best-effort cleanup of stale export files left behind by closed tabs
    const iter = (dir as unknown as { entries?: () => AsyncIterable<[string, FileSystemHandle]> })
      .entries
    if (typeof iter === 'function') {
      const cutoff = Date.now() - 10 * 60_000
      for await (const [name] of iter.call(dir)) {
        if (!name.startsWith(OPFS_TMP_PREFIX)) continue
        const stamp = Number(name.slice(OPFS_TMP_PREFIX.length).split('-')[0])
        if (Number.isFinite(stamp) && stamp < cutoff) {
          await dir.removeEntry(name).catch(() => {})
        }
      }
    }
    const tmpName = `${OPFS_TMP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`
    const handle = await dir.getFileHandle(tmpName, { create: true })
    if (typeof handle.createWritable !== 'function') {
      await dir.removeEntry(tmpName).catch(() => {})
      return null
    }
    const writable = await handle.createWritable()
    return { dir, tmpName, handle, writable }
  } catch {
    return null
  }
}

function createBlockMapSession(
  width: number,
  height: number,
  fps: number,
  expectedFrames: number,
): MuxerTargetSession {
  const blocks = new Map<number, Uint8Array<ArrayBuffer>>()
  let maxEnd = 0
  let memError: Error | null = null

  const target = new StreamTarget({
    chunked: true,
    chunkSize: STREAM_CHUNK_SIZE,
    onData: (data, position) => {
      if (memError) return
      try {
        let srcOffset = 0
        let dstPos = position
        while (srcOffset < data.byteLength) {
          const blockIdx = Math.floor(dstPos / STREAM_CHUNK_SIZE)
          const blockOffset = dstPos - blockIdx * STREAM_CHUNK_SIZE
          let block = blocks.get(blockIdx)
          if (!block) {
            block = new Uint8Array(new ArrayBuffer(STREAM_CHUNK_SIZE))
            blocks.set(blockIdx, block)
          }
          const copyLen = Math.min(STREAM_CHUNK_SIZE - blockOffset, data.byteLength - srcOffset)
          block.set(data.subarray(srcOffset, srcOffset + copyLen), blockOffset)
          srcOffset += copyLen
          dstPos += copyLen
        }
        if (dstPos > maxEnd) maxEnd = dstPos
      } catch (err) {
        memError = err instanceof Error ? err : new Error(String(err))
      }
    },
  })

  const muxer = new Muxer({
    target,
    fastStart: { expectedVideoChunks: Math.max(64, expectedFrames + 128) },
    firstTimestampBehavior: 'strict',
    video: { codec: 'avc', width, height, frameRate: fps },
  })

  return {
    muxer,
    targetLabel: 'memory-blocks',
    checkError: () => memError,
    waitForBackpressure: async () => {
      if (memError) throw memError
    },
    finishAndSave: async (fileName, chunkCount) => {
      if (chunkCount === 0) throw new Error('Encoder produced 0 video frames.')
      muxer.finalize()
      if (memError) throw memError
      if (maxEnd === 0) throw new Error('Rendered MP4 buffer was empty.')
      const numBlocks = Math.ceil(maxEnd / STREAM_CHUNK_SIZE)
      const parts: BlobPart[] = []
      for (let i = 0; i < numBlocks; i++) {
        const block = blocks.get(i) ?? new Uint8Array(new ArrayBuffer(STREAM_CHUNK_SIZE))
        const end = i === numBlocks - 1 ? maxEnd - i * STREAM_CHUNK_SIZE : STREAM_CHUNK_SIZE
        parts.push(end === STREAM_CHUNK_SIZE ? block : block.subarray(0, end))
      }
      const blob = new Blob(parts, { type: 'video/mp4' })
      triggerBlobDownload(blob, fileName, () => {
        blocks.clear()
      })
    },
    abort: async () => {
      blocks.clear()
    },
  }
}

/**
 * Create the best available memory-safe FastStart MP4 muxer session.
 * Always streams directly to disk via Save Picker (Tier 1) or OPFS (Tier 2) when supported,
 * and falls back to fixed 8 MiB block arrays (Tier 3) without `ArrayBufferTarget` doubling.
 */
export async function createMp4MuxerSession(
  width: number,
  height: number,
  fps: number,
  expectedFrames: number,
  fileHandle?: SaveFileHandleLike | null,
  downloadName?: string,
): Promise<MuxerTargetSession> {
  if (fileHandle) {
    const writable = await fileHandle.createWritable()
    return createSerializedWritableSession(
      writable,
      width,
      height,
      fps,
      expectedFrames,
      'disk-picker',
    )
  }

  const opfs = await openOpfsTempSession(width, height, fps, expectedFrames)
  if (opfs) {
    const removeTemp = async () => {
      await opfs.dir.removeEntry(opfs.tmpName).catch(() => {})
    }
    return createSerializedWritableSession(
      opfs.writable,
      width,
      height,
      fps,
      expectedFrames,
      'opfs',
      async () => {
        const file = await opfs.handle.getFile()
        if (file.size === 0) {
          await removeTemp()
          throw new Error('Rendered MP4 file was empty.')
        }
        triggerBlobDownload(file, downloadName || 'travel-timeline.mp4', () => {
          void removeTemp()
        })
        // Extra safety cleanup in case browser never releases callback
        setTimeout(() => {
          void removeTemp()
        }, OPFS_CLEANUP_MS)
      },
      removeTemp,
    )
  }

  return createBlockMapSession(width, height, fps, expectedFrames)
}
