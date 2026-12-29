import { useEffect, useRef, useState } from 'react'
import type { TravelMapHandle } from '../components/TravelMap'
import type { AspectRatio, CompiledLeg, MapLayer, PreloadStatus } from '../lib/types'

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

  useEffect(() => {
    abortRef.current?.abort()
    if (compiled.length === 0 || mapLayer === 'vector') {
      setStatus({ loading: false, loaded: 1, total: 1, ready: true })
      return
    }

    const ac = new AbortController()
    abortRef.current = ac
    setStatus({ loading: true, loaded: 0, total: 1, ready: false })

    let lastEmit = 0
    const timer = setTimeout(() => {
      void mapHandleRef.current
        ?.preloadAssets(
          compiled,
          hiddenCompiled,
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
  }, [compiled, hiddenCompiled, mapLayer, view3D, aspectRatio, mapHandleRef])

  return status
}
