import { useCallback, useEffect, useRef, useState } from 'react'
import { enrichLegsWithPlaceNames, formatLegLabel } from '../lib/geocoder'
import { haversineKm } from '../lib/geometry'
import { matchGazetteer, matchNearestAirport } from '../lib/placeGazetteer'
import { enrichGroundLegsWithRoads, loadRoadCache, type RoadCacheEntry } from '../lib/roadRouter'
import { isExportedTimelineBundle } from '../lib/timelineExporter'
import { parseTimelineJSON } from '../lib/timelineParser'
import {
  clearProcessedDataset,
  loadProcessedDataset,
  saveProcessedDataset,
} from '../lib/timelineStorage'
import type { PersistedPrefs, TravelLeg } from '../lib/types'

interface DatasetLoaderCallbacks {
  showToast: (msg: string) => void
  onHydratedDataset: (
    legs: TravelLeg[],
    defaultAutoHide: Record<string, boolean>,
    status: string | null,
  ) => void
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

function mergeLegsById(existing: TravelLeg[], incoming: TravelLeg[]): TravelLeg[] {
  const byId = new Map<string, TravelLeg>()
  for (const leg of existing) byId.set(leg.id, leg)
  for (const leg of incoming) byId.set(leg.id, leg)
  return Array.from(byId.values()).sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Repair flights & legacy cached datasets dynamically (zero hardcoding):
 *  1. Demote misclassified <1200 km non-airport legs back to GROUND so they trace real roads.
 *  2. Recover missing departure airports caused by airplane-mode GPS loss (when a flight's
 *     recorded `coords` only capture the arrival approach/taxi loop while `leg.km` is huge)
 *     by chaining from the preceding leg's ending coordinate.
 *  3. Snap ALL FLYING legs strictly Airport -> Airport (coords + labels).
 */
function repairLegacyFlightModes(legs: TravelLeg[]): TravelLeg[] {
  if (!Array.isArray(legs)) return []
  const repaired: TravelLeg[] = []
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]
    if (leg.mode !== 'FLYING' || leg.coords.length < 2) {
      repaired.push(leg)
      continue
    }
    let s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (!s || !e) {
      repaired.push(leg)
      continue
    }

    // 1. Airplane-mode GPS recovery FIRST (before any demotion check!): when `coords` only
    // capture the arrival approach/loop (chord < 25% of km), pull the departure coordinate
    // from the nearest preceding leg ending far from arrival.
    const rawChordKm = haversineKm(s, e)
    let recoveredOrigin = false
    if (leg.km > 80 && rawChordKm < leg.km * 0.25) {
      const minGap = Math.max(80, leg.km * 0.35)
      for (let j = i - 1; j >= 0; j--) {
        const prev = repaired[j]
        if (!prev || prev.coords.length === 0) continue
        const candidateEnd = prev.coords[prev.coords.length - 1]
        if (haversineKm(candidateEnd, e) >= minGap) {
          s = candidateEnd
          recoveredOrigin = true
          break
        }
      }
    }

    // 2. Only demote <1200 km non-airport legs that were NOT recovered airplane-mode flights
    if (leg.km <= 1200 && !recoveredOrigin) {
      const sg = matchGazetteer(s)
      const eg = matchGazetteer(e)
      const isAirportToAirport = Boolean(sg?.isAirport && eg?.isAirport)
      if (!isAirportToAirport && !/\bairport\b/i.test(leg.label)) {
        repaired.push({
          ...leg,
          mode: 'GROUND' as const,
          transport: leg.km >= 180 ? ('bus' as const) : ('car' as const),
          activityPrefix: leg.km >= 180 ? 'Drive' : leg.activityPrefix,
          label: leg.label.replace(/^Flight:/, 'Drive:'),
        })
        continue
      }
    }

    // 3. Snap confirmed flights strictly Airport -> Airport
    const nearS = matchNearestAirport(s, 30)
    const nearE = matchNearestAirport(e, 30)
    if (nearS && nearE && nearS.label !== nearE.label) {
      const startCoord: [number, number] = [nearS.lat, nearS.lng]
      const endCoord: [number, number] = [nearE.lat, nearE.lng]
      const airKm = Math.round(haversineKm(startCoord, endCoord))
      repaired.push({
        ...leg,
        coords: [startCoord, endCoord],
        km: airKm > 20 ? airKm : leg.km,
        cityStart: nearS.label,
        cityEnd: nearE.label,
        label: formatLegLabel('Flight', nearS.label, nearE.label),
      })
      continue
    }

    repaired.push(leg)
  }
  return repaired
}

/**
 * 100% On-Device Timeline processor & IndexedDB persistence.
 * Zero user data ever leaves the browser — safe for unlimited concurrent users
 * with complete per-device privacy isolation.
 */
export function useDatasetLoader({ showToast, onHydratedDataset }: DatasetLoaderCallbacks) {
  const [allLegs, setAllLegs] = useState<TravelLeg[]>([])
  const [roadCache, setRoadCache] = useState<Map<string, RoadCacheEntry>>(() => new Map())
  const [uploadStatus, setUploadStatus] = useState<string | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const readerRef = useRef<FileReader | null>(null)
  const allLegsRef = useRef(allLegs)
  allLegsRef.current = allLegs
  const defaultAutoHideRef = useRef<Record<string, boolean>>({})
  const statusRef = useRef<string | null>(null)
  statusRef.current = uploadStatus
  const onHydratedRef = useRef(onHydratedDataset)
  onHydratedRef.current = onHydratedDataset

  const skipNextSaveRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    setRoadCache(loadRoadCache())
    void loadProcessedDataset().then((stored) => {
      if (cancelled || !stored || !Array.isArray(stored.legs) || stored.legs.length === 0) return
      const repaired = repairLegacyFlightModes(stored.legs)
      const changed = repaired.some(
        (r, i) =>
          r.label !== stored.legs[i]?.label ||
          r.mode !== stored.legs[i]?.mode ||
          r.coords.length !== stored.legs[i]?.coords.length,
      )
      defaultAutoHideRef.current = stored.defaultAutoHidePatterns || {}
      // Only skip saving when nothing was repaired; persist repaired flights back to IndexedDB immediately
      skipNextSaveRef.current = !changed
      setAllLegs(repaired)
      setUploadStatus(stored.uploadStatus || `Restored ${repaired.length} processed trips`)
      onHydratedRef.current(repaired, defaultAutoHideRef.current, stored.uploadStatus)
    })
    return () => {
      cancelled = true
      readerRef.current?.abort()
      readerRef.current = null
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    void uploadStatus
    if (allLegs.length === 0) return
    // Skip redundant IndexedDB write immediately after hydrating the exact same dataset
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false
      return
    }
    const timer = setTimeout(() => {
      void saveProcessedDataset({
        legs: allLegs,
        defaultAutoHidePatterns: defaultAutoHideRef.current,
        uploadStatus: statusRef.current,
        savedAt: Date.now(),
      })
    }, 800)
    return () => clearTimeout(timer)
  }, [allLegs, uploadStatus])

  const importFile = useCallback(
    (
      file: File,
      mode: 'replace' | 'merge',
      onApplyImport: (
        nextLegs: TravelLeg[],
        defaultAutoHide: Record<string, boolean>,
        restoredPrefs?: Partial<PersistedPrefs>,
      ) => void,
    ) => {
      readerRef.current?.abort()
      abortRef.current?.abort()

      const controller = new AbortController()
      abortRef.current = controller
      const reader = new FileReader()
      readerRef.current = reader

      setIsProcessing(true)
      setUploadStatus('Reading file locally on your device...')

      reader.onerror = () => {
        if (readerRef.current === reader) readerRef.current = null
        if (controller.signal.aborted) return
        setIsProcessing(false)
        setUploadStatus(null)
        showToast('Could not read file')
      }

      reader.onabort = () => {
        if (readerRef.current === reader) readerRef.current = null
      }

      reader.onload = async (ev) => {
        if (readerRef.current === reader) readerRef.current = null
        if (controller.signal.aborted) return
        const rawJsonText = String(ev.target?.result || '')
        if (!rawJsonText.trim()) {
          setIsProcessing(false)
          showToast('Selected file is empty')
          return
        }

        setUploadStatus(
          'Processing Timeline.json locally on your device (despiking & clustering)...',
        )

        try {
          // Yield one frame so the processing status paints cleanly before JSON.parse
          await new Promise<void>((r) => setTimeout(r, 16))
          if (controller.signal.aborted) return

          const parsedJson: unknown = JSON.parse(rawJsonText)
          if (!isPlainObject(parsedJson)) {
            throw new Error('Expected a JSON object')
          }

          // Fast path: re-importing an exported processed timeline JSON bundle
          if (isExportedTimelineBundle(parsedJson)) {
            const repaired = repairLegacyFlightModes(parsedJson.legs)
            if (repaired.length === 0) {
              setIsProcessing(false)
              showToast('No processed legs found in that export file')
              return
            }
            const nextLegs =
              mode === 'merge' ? mergeLegsById(allLegsRef.current, repaired) : repaired
            const bundleAutoHide = isPlainObject(parsedJson.defaultAutoHidePatterns)
              ? (parsedJson.defaultAutoHidePatterns as Record<string, boolean>)
              : {}
            defaultAutoHideRef.current =
              mode === 'merge'
                ? { ...defaultAutoHideRef.current, ...bundleAutoHide }
                : { ...bundleAutoHide }

            const status = `Restored ${nextLegs.length} processed legs (${mode} mode)`
            setAllLegs(nextLegs)
            setUploadStatus(status)
            setIsProcessing(false)
            onApplyImport(
              nextLegs,
              { ...defaultAutoHideRef.current },
              mode === 'replace' ? parsedJson.prefs : undefined,
            )
            showToast(`Restored ${nextLegs.length} processed legs instantly`)
            return
          }

          const local = parseTimelineJSON(parsedJson)
          const parsed = local.legs
          const defaultAutoHidePatterns = local.defaultAutoHidePatterns
          const skippedSpikes = local.skippedSpikes

          if (controller.signal.aborted) return
          if (parsed.length === 0) {
            setIsProcessing(false)
            showToast('No travel segments found in that JSON file')
            return
          }

          const nextLegs = mode === 'merge' ? mergeLegsById(allLegsRef.current, parsed) : parsed

          defaultAutoHideRef.current =
            mode === 'merge'
              ? { ...defaultAutoHideRef.current, ...defaultAutoHidePatterns }
              : { ...defaultAutoHidePatterns }

          const headlineCount = nextLegs.filter((l) => !l.patternHint).length
          const hiddenCount = nextLegs.length - headlineCount
          const baseStatus = `${headlineCount} headline · ${hiddenCount} auto-hidden · ${skippedSpikes} spikes removed`

          setAllLegs(nextLegs)
          setUploadStatus(`${baseStatus} · Resolving places & real roads in background...`)
          // Release the blocking processing lock immediately once local parse completes
          setIsProcessing(false)
          onApplyImport(nextLegs, { ...defaultAutoHideRef.current })
          showToast(`Processed ${headlineCount} headline trips locally on your device`)

          // Non-blocking background enrichment using functional ID-safe updaters
          void Promise.all([
            enrichLegsWithPlaceNames(
              nextLegs,
              (updater) => {
                if (!controller.signal.aborted) setAllLegs(updater)
              },
              controller.signal,
            ),
            enrichGroundLegsWithRoads(
              nextLegs,
              (updater) => {
                if (!controller.signal.aborted) setAllLegs(updater)
              },
              (nextCache) => {
                if (!controller.signal.aborted) setRoadCache(nextCache)
              },
              controller.signal,
            ),
          ]).finally(() => {
            if (!controller.signal.aborted) {
              setUploadStatus(`${baseStatus} · Saved locally on this device`)
            }
          })
        } catch (err) {
          if (controller.signal.aborted) return
          setIsProcessing(false)
          showToast(`Import error: ${err instanceof Error ? err.message : 'Invalid JSON'}`)
        }
      }
      reader.readAsText(file)
    },
    [showToast],
  )

  const clearDataset = useCallback(() => {
    readerRef.current?.abort()
    readerRef.current = null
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
