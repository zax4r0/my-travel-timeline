import { useCallback, useEffect, useRef, useState } from 'react'
import { enrichLegsWithPlaceNames } from '../lib/geocoder'
import { matchGazetteer } from '../lib/placeGazetteer'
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
import { processTimelineFn } from '../server/processTimeline'

interface DatasetLoaderCallbacks {
  showToast: (msg: string) => void
  onHydratedDataset: (
    legs: TravelLeg[],
    defaultAutoHide: Record<string, boolean>,
    status: string | null,
  ) => void
}

/**
 * Normalize any legacy saved legs that were misclassified as FLYING under older rules
 * (e.g., 400 km sleeper buses between non-airport towns) back to GROUND so they trace real roads.
 */
function repairLegacyFlightModes(legs: TravelLeg[]): TravelLeg[] {
  return legs.map((leg) => {
    if (leg.mode !== 'FLYING' || leg.km > 1200) return leg
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (!s || !e) return leg
    const sg = matchGazetteer(s)
    const eg = matchGazetteer(e)
    const isAirportToAirport = Boolean(sg?.isAirport && eg?.isAirport)
    if (!isAirportToAirport && !leg.label.includes('QR ') && !leg.label.includes('Airport')) {
      return {
        ...leg,
        mode: 'GROUND' as const,
        activityPrefix: leg.km >= 180 ? 'Drive' : leg.activityPrefix,
        label: leg.label.replace(/^Flight:/, 'Drive:'),
      }
    }
    return leg
  })
}

/**
 * Handles TanStack Start server-side Timeline processing (`processTimelineFn`),
 * client fallback, real road tracing, and IndexedDB persistence across reloads.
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

  useEffect(() => {
    let cancelled = false
    setRoadCache(loadRoadCache())
    void loadProcessedDataset().then((stored) => {
      if (cancelled || !stored || stored.legs.length === 0) return
      const repaired = repairLegacyFlightModes(stored.legs)
      defaultAutoHideRef.current = stored.defaultAutoHidePatterns || {}
      setAllLegs(repaired)
      setUploadStatus(stored.uploadStatus || `Restored ${repaired.length} processed trips`)
      onHydratedRef.current(repaired, defaultAutoHideRef.current, stored.uploadStatus)
    })
    return () => {
      cancelled = true
      abortRef.current?.abort()
    }
  }, [])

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
      onApplyImport: (nextLegs: TravelLeg[], defaultAutoHide: Record<string, boolean>) => void,
    ) => {
      const reader = new FileReader()
      reader.onload = async (ev) => {
        const rawJsonText = String(ev.target?.result || '')
        if (!rawJsonText.trim()) return

        abortRef.current?.abort()
        const controller = new AbortController()
        abortRef.current = controller
        setIsProcessing(true)
        setUploadStatus('Processing Timeline.json on server (despiking, roads & places)...')

        try {
          let parsed: TravelLeg[] = []
          let defaultAutoHidePatterns: Record<string, boolean> = {}
          let skippedSpikes = 0
          let serverRoadEntries: Array<[string, RoadCacheEntry]> = []

          try {
            // Primary: fast TanStack Start server-side processing
            const res = await processTimelineFn({ data: { rawJsonText } })
            parsed = res.legs
            defaultAutoHidePatterns = res.defaultAutoHidePatterns
            skippedSpikes = res.skippedSpikes
            serverRoadEntries = res.roadCacheEntries
          } catch {
            // Graceful client fallback if server function fails
            const json = JSON.parse(rawJsonText) as Record<string, unknown>
            const local = parseTimelineJSON(json)
            parsed = local.legs
            defaultAutoHidePatterns = local.defaultAutoHidePatterns
            skippedSpikes = local.skippedSpikes
          }

          if (controller.signal.aborted) return
          if (parsed.length === 0) {
            setIsProcessing(false)
            showToast('No travel segments found in that JSON file')
            return
          }

          if (serverRoadEntries.length > 0) {
            setRoadCache((prev) => {
              const merged = new Map(prev)
              for (const [k, v] of serverRoadEntries) merged.set(k, v)
              return merged
            })
          }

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
          setUploadStatus(`${baseStatus} · Finishing remaining roads & places...`)
          onApplyImport(nextLegs, { ...defaultAutoHideRef.current })
          showToast(`Processed ${headlineCount} headline trips on server`)

          // Top up any remaining uncached places & roads in the background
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
          setIsProcessing(false)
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
    setAllLegs,
    roadCache,
    setRoadCache,
    uploadStatus,
    isProcessing,
    defaultAutoHideRef,
    importFile,
    clearDataset,
  }
}
