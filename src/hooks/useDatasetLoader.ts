import { useCallback, useEffect, useRef, useState } from 'react'
import { enrichLegsWithPlaceNames } from '../lib/geocoder'
import {
  enrichGroundLegsWithRoads,
  loadRoadCache,
  type RoadCacheEntry,
} from '../lib/roadRouter'
import { parseTimelineJSON } from '../lib/timelineParser'
import {
  clearProcessedDataset,
  loadProcessedDataset,
  saveProcessedDataset,
} from '../lib/timelineStorage'
import type { TravelLeg } from '../lib/types'

interface DatasetLoaderCallbacks {
  showToast: (msg: string) => void
  onHydratedDataset: (
    legs: TravelLeg[],
    defaultAutoHide: Record<string, boolean>,
    status: string | null,
  ) => void
}

/**
 * Handles IndexedDB persistence & full smart pre-calculation on Timeline.json upload:
 *  1. Restores the processed dataset (including resolved place names & OSRM road geometry) on load.
 *  2. On upload: parses, despikes, curates loops/commutes, pre-fetches place names & real roads,
 *     and persists the processed result automatically.
 */
export function useDatasetLoader({ showToast, onHydratedDataset }: DatasetLoaderCallbacks) {
  const [allLegs, setAllLegs] = useState<TravelLeg[]>([])
  const [roadCache, setRoadCache] = useState<Map<string, RoadCacheEntry>>(() => new Map())
  const [uploadStatus, setUploadStatus] = useState<string | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const allLegsRef = useRef(allLegs)
  allLegsRef.current = allLegs
  const defaultAutoHideRef = useRef<Record<string, boolean>>({})
  const statusRef = useRef<string | null>(null)
  statusRef.current = uploadStatus
  const onHydratedRef = useRef(onHydratedDataset)
  onHydratedRef.current = onHydratedDataset

  // Restore saved processed dataset + road cache on initial mount
  useEffect(() => {
    let cancelled = false
    setRoadCache(loadRoadCache())
    void loadProcessedDataset().then((stored) => {
      if (cancelled || !stored || stored.legs.length === 0) return
      defaultAutoHideRef.current = stored.defaultAutoHidePatterns || {}
      setAllLegs(stored.legs)
      setUploadStatus(stored.uploadStatus || `Restored ${stored.legs.length} processed trips`)
      onHydratedRef.current(stored.legs, defaultAutoHideRef.current, stored.uploadStatus)
    })
    return () => {
      cancelled = true
      abortRef.current?.abort()
    }
  }, [])

  // Debounced persist whenever processed legs finish geocoding / road snapping
  useEffect(() => {
    if (allLegs.length === 0) return
    const timer = setTimeout(() => {
      void saveProcessedDataset({
        legs: allLegs,
        defaultAutoHidePatterns: defaultAutoHideRef.current,
        uploadStatus: statusRef.current,
        savedAt: Date.now(),
      })
    }, 600)
    return () => clearTimeout(timer)
  }, [allLegs, uploadStatus])

  const importFile = useCallback(
    (
      file: File,
      mode: 'replace' | 'merge',
      onApplyImport: (
        nextLegs: TravelLeg[],
        defaultAutoHide: Record<string, boolean>,
      ) => void,
    ) => {
      const reader = new FileReader()
      reader.onload = (ev) => {
        try {
          const json = JSON.parse(String(ev.target?.result || '{}')) as Record<string, unknown>
          const { legs: parsed, defaultAutoHidePatterns, skippedSpikes } = parseTimelineJSON(json)
          if (parsed.length === 0) {
            showToast('No travel segments found in that JSON file')
            return
          }

          abortRef.current?.abort()
          const controller = new AbortController()
          abortRef.current = controller

          const nextLegs =
            mode === 'merge'
              ? [...allLegsRef.current, ...parsed].sort((a, b) => a.date.localeCompare(b.date))
              : parsed

          defaultAutoHideRef.current =
            mode === 'merge'
              ? { ...defaultAutoHideRef.current, ...defaultAutoHidePatterns }
              : { ...defaultAutoHidePatterns }

          const headlineCount = nextLegs.filter((l) => !l.patternHint).length
          const hiddenCount = nextLegs.length - headlineCount
          const baseStatus = `${headlineCount} headline · ${hiddenCount} auto-hidden · ${skippedSpikes} spikes removed`

          setAllLegs(nextLegs)
          setUploadStatus(`${baseStatus} · Pre-calculating roads & places...`)
          setIsProcessing(true)
          onApplyImport(nextLegs, { ...defaultAutoHideRef.current })
          showToast(`Selected ${headlineCount} headline trips — pre-calculating roads & places`)

          // Run place-name geocoding & real OSRM road lookup concurrently
          void Promise.all([
            enrichLegsWithPlaceNames(
              nextLegs,
              (updated) =>
                setAllLegs((curr) =>
                  curr.map((leg, idx) =>
                    updated[idx] && updated[idx].id === leg.id
                      ? {
                          ...leg,
                          cityStart: updated[idx].cityStart,
                          cityEnd: updated[idx].cityEnd,
                          label: updated[idx].label,
                        }
                      : leg,
                  ),
                ),
              controller.signal,
            ),
            enrichGroundLegsWithRoads(
              nextLegs,
              (updater) => setAllLegs(updater),
              (nextCache) => setRoadCache(nextCache),
              controller.signal,
            ),
          ]).finally(() => {
            if (!controller.signal.aborted) {
              setIsProcessing(false)
              setUploadStatus(`${baseStatus} · Ready & cached`)
            }
          })
        } catch (err) {
          showToast(`Import error: ${err instanceof Error ? err.message : 'Invalid JSON'}`)
        }
      }
      reader.readAsText(file)
    },
    [showToast],
  )

  const clearDataset = useCallback(() => {
    abortRef.current?.abort()
    setAllLegs([])
    setUploadStatus(null)
    setIsProcessing(false)
    defaultAutoHideRef.current = {}
    void clearProcessedDataset()
  }, [])

  return {
    allLegs,
    roadCache,
    uploadStatus,
    isProcessing,
    defaultAutoHideRef,
    importFile,
    clearDataset,
  }
}
