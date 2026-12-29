import { useEffect, useMemo, useRef, useState } from 'react'
import type { TravelMapHandle } from '../components/TravelMap'
import type { AspectRatio, CompiledLeg, MapLayer, PreloadStatus } from '../lib/types'

function buildLegsSignature(legs: CompiledLeg[]): string {
  if (legs.length === 0) return '0'
  let hash = legs.length
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i]
    const b = l.bbox
    hash = (hash * 31 + l.dense.length) | 0
    hash = (hash * 31 + Math.round((b[0] + b[2]) * 100)) | 0
    hash = (hash * 31 + Math.round((b[1] + b[3]) * 100)) | 0
  }
  const first = legs[0]
  const last = legs[legs.length - 1]
  return `${legs.length}:${first.id}:${last.id}:${hash >>> 0}`
}

/**
 * Automatically pre-caches all required map tiles across the compiled timeline
 * whenever visible trips, map layer, 3D mode, or aspect ratio changes, so 2K playback
 * & export start with 100% decoded tiles and zero loading flicker.
 */
export function useTilePreloader(
  compiled: CompiledLeg[],
  hiddenCompiled: CompiledLeg[],
  mapLayer: MapLayer,
  view3D: boolean,
  aspectRatio: AspectRatio,
  mapHandleRef: React.RefObject<TravelMapHandle | null>,
): PreloadStatus {
  const [status, setStatus] = useState<PreloadStatus>({
    loading: false,
    loaded: 0,
    total: 0,
    ready: true,
  })
  const abortRef = useRef<AbortController | null>(null)
  const compiledRef = useRef(compiled)
  compiledRef.current = compiled
  const hiddenRef = useRef(hiddenCompiled)
  hiddenRef.current = hiddenCompiled

  const signature = useMemo(
    () =>
      `${buildLegsSignature(compiled)}|${buildLegsSignature(hiddenCompiled)}|${mapLayer}|${view3D ? 1 : 0}|${aspectRatio}`,
    [compiled, hiddenCompiled, mapLayer, view3D, aspectRatio],
  )

  useEffect(() => {
    void signature
    abortRef.current?.abort()
    if (compiledRef.current.length === 0 || mapLayer === 'vector') {
      setStatus({ loading: false, loaded: 1, total: 1, ready: true })
      return
    }

    const ac = new AbortController()
    abortRef.current = ac
    setStatus({ loading: true, loaded: 0, total: 0, ready: false })

    let lastEmit = 0
    const timer = setTimeout(() => {
      const handle = mapHandleRef.current
      if (!handle) {
        if (!ac.signal.aborted) {
          setStatus({ loading: false, loaded: 1, total: 1, ready: true })
        }
        return
      }
      void handle
        .preloadAssets(
          compiledRef.current,
          hiddenRef.current,
          view3D,
          (loaded, total) => {
            if (ac.signal.aborted) return
            const now = performance.now()
            // Throttle progress renders to ~6/sec so startup UI stays silky smooth
            if (loaded < total && now - lastEmit < 160) return
            lastEmit = now
            setStatus({
              loading: loaded < total,
              loaded,
              total,
              ready: total === 0 || loaded >= total,
            })
          },
          ac.signal,
        )
        .finally(() => {
          if (!ac.signal.aborted) {
            setStatus((prev) => ({ ...prev, loading: false, ready: true }))
          }
        })
    }, 350)

    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [signature, mapLayer, view3D, mapHandleRef])

  return status
}
