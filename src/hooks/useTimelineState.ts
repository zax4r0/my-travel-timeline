import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { enrichLegsWithPlaceNames } from '../lib/geocoder'
import { prefetchMonumentBuildings } from '../lib/monumentBuildings'
import { detectAllOutroClusters } from '../lib/outroRenderer'
import { computeSmartSuggestion, MAX_CUSTOM_LEG_SEC, MIN_CUSTOM_LEG_SEC } from '../lib/pacingEngine'
import {
  clearPrefs,
  DEFAULT_TITLE,
  detectRepeatedPatterns,
  getLegVisibility,
} from '../lib/patterns'
import { traceVisibleRoadGaps } from '../lib/roadRouter'
import { compileHiddenLegsFast, compileVisibleLegs } from '../lib/routeCompiler'
import {
  buildExportFilename,
  buildProcessedExportBundle,
  downloadJsonBundle,
  type ExportScope,
} from '../lib/timelineExporter'
import { enrichLegsWithTouristSpots } from '../lib/tourismDetector'
import { enrichLegsWithWeather } from '../lib/weatherEnricher'
import type {
  DetectedPattern,
  ListFilter,
  OverrideValue,
  QuickFilter,
  TravelLeg,
} from '../lib/types'
import { useDatasetLoader } from './useDatasetLoader'
import { usePersistedPrefs } from './usePersistedPrefs'

/**
 * Coordinates persisted Reel configs, IndexedDB processed dataset, min-distance filter,
 * smart duration pacing, per-leg custom highlight times, and 3-cluster outro selection.
 */
export function useTimelineState(showToast: (msg: string) => void) {
  const prefs = usePersistedPrefs()
  const {
    manualOverrides,
    patternAutoHide,
    patternKeepOne,
    threshold,
    protectFlights,
    minDistanceKm,
    targetDurationSec,
    legDurationOverrides,
    selectedOutroClusters,
    showWeather,
    showTourism,
    title,
    prefsSnapshot,
    setManualOverrides,
    setPatternAutoHide,
    setPatternKeepOne,
    setThreshold,
    setMinDistanceKm,
    setTargetDurationSec,
    setLegDurationOverrides,
    setSelectedOutroClusters,
    applyPrefsSnapshot,
    resetAllPrefsState,
  } = prefs

  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all')
  const [yearFilter, setYearFilter] = useState('ALL')
  const [listFilter, setListFilter] = useState<ListFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [weatherLoading, setWeatherLoading] = useState(false)
  const deferredSearch = useDeferredValue(searchQuery)

  const attemptedWeatherIdsRef = useRef<Set<string>>(new Set())
  const attemptedGeoIdsRef = useRef<Set<string>>(new Set())
  const attemptedTourismIdsRef = useRef<Set<string>>(new Set())

  const clearAttemptedRefs = useCallback(() => {
    attemptedWeatherIdsRef.current.clear()
    attemptedGeoIdsRef.current.clear()
    attemptedTourismIdsRef.current.clear()
  }, [])

  const loader = useDatasetLoader({
    showToast,
    onHydratedDataset: (_legs, defaultAutoHide) => {
      setPatternAutoHide((prev) => (Object.keys(prev).length > 0 ? prev : defaultAutoHide))
    },
  })
  const {
    allLegs,
    setAllLegs,
    roadCache,
    setRoadCache,
    defaultAutoHideRef,
    uploadStatus,
    isProcessing,
    importFile: loaderImportFile,
    clearDataset,
  } = loader

  const allLegsRef = useRef(allLegs)
  allLegsRef.current = allLegs
  const roadCacheRef = useRef(roadCache)
  roadCacheRef.current = roadCache
  const patternAutoHideRef = useRef(patternAutoHide)
  patternAutoHideRef.current = patternAutoHide
  const patternKeepOneRef = useRef(patternKeepOne)
  patternKeepOneRef.current = patternKeepOne
  const selectedOutroClustersRef = useRef(selectedOutroClusters)
  selectedOutroClustersRef.current = selectedOutroClusters

  const { annotatedLegs, patterns, patternsMap } = useMemo(() => {
    const detected = detectRepeatedPatterns(allLegs)
    const map = new Map<string, DetectedPattern>()
    for (const p of detected.patterns) map.set(p.key, p)
    return { annotatedLegs: detected.annotatedLegs, patterns: detected.patterns, patternsMap: map }
  }, [allLegs])

  const getVisibility = useCallback(
    (leg: TravelLeg) =>
      getLegVisibility(
        leg,
        patternsMap,
        manualOverrides,
        patternAutoHide,
        patternKeepOne,
        threshold,
        protectFlights,
        minDistanceKm,
      ),
    [
      patternsMap,
      manualOverrides,
      patternAutoHide,
      patternKeepOne,
      threshold,
      protectFlights,
      minDistanceKm,
    ],
  )

  const availableYears = useMemo(() => {
    const set = new Set<string>()
    for (const leg of annotatedLegs) {
      if (/^\d{4}/.test(leg.date)) set.add(leg.date.slice(0, 4))
    }
    return Array.from(set).sort()
  }, [annotatedLegs])

  const {
    visibleRaw,
    compiled,
    hiddenCompiled,
    compiledDurationMap,
    outroClusters,
    totalDuration,
    totalKm,
    grandTotalKm,
    totalYearCount,
  } = useMemo(() => {
    const visible: TravelLeg[] = []
    const hidden: TravelLeg[] = []
    let yearCount = 0
    for (const leg of annotatedLegs) {
      if (yearFilter !== 'ALL' && !leg.date.startsWith(yearFilter)) continue
      yearCount++
      const matchesQuick =
        (quickFilter !== 'flights' || leg.mode === 'FLYING') &&
        (quickFilter !== 'ground' || leg.mode === 'GROUND') &&
        (quickFilter !== 'longhaul' || leg.km >= 300)
      if (matchesQuick && getVisibility(leg).shown) visible.push(leg)
      else hidden.push(leg)
    }

    const visCompiled = compileVisibleLegs(
      visible,
      true,
      targetDurationSec,
      legDurationOverrides,
      roadCache,
    )
    const hidCompiled = compileHiddenLegsFast(hidden)
    const durMap = new Map<string, number>()
    for (const c of visCompiled.compiled) durMap.set(c.id, c.duration)

    return {
      visibleRaw: visible,
      compiled: visCompiled.compiled,
      hiddenCompiled: hidCompiled.compiled,
      compiledDurationMap: durMap,
      outroClusters: detectAllOutroClusters(visCompiled.compiled, hidCompiled.compiled),
      totalDuration: visCompiled.totalDuration,
      totalKm: visCompiled.totalKm,
      grandTotalKm: visCompiled.totalKm + hidCompiled.totalKm,
      totalYearCount: yearCount,
    }
  }, [
    annotatedLegs,
    yearFilter,
    quickFilter,
    getVisibility,
    targetDurationSec,
    legDurationOverrides,
    roadCache,
  ])

  // Live reactive road tracer: whenever visible legs change, trace real OSRM roads
  // for any uncached sparse ground leg OR consecutive land bridge gap (no fake jumping arcs!)
  useEffect(() => {
    if (visibleRaw.length === 0) return
    const ac = new AbortController()
    const timer = setTimeout(() => {
      void traceVisibleRoadGaps(
        visibleRaw,
        roadCacheRef.current,
        (updater) => setAllLegs(updater),
        (nextCache) => setRoadCache(nextCache),
        ac.signal,
      )
    }, 250)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [visibleRaw, setAllLegs, setRoadCache])

  // Optional hourly historical weather enrichment (Open-Meteo archive) when user enables Map Weather
  useEffect(() => {
    if (!showWeather || visibleRaw.length === 0) {
      setWeatherLoading(false)
      return
    }
    const candidates = visibleRaw.filter(
      (l) =>
        (!l.weather || l.weather.cloudCover === undefined) &&
        !attemptedWeatherIdsRef.current.has(l.id),
    )
    if (candidates.length === 0) {
      setWeatherLoading(false)
      return
    }
    for (const l of candidates) attemptedWeatherIdsRef.current.add(l.id)

    const ac = new AbortController()
    setWeatherLoading(true)
    const priorityIds = new Set(candidates.map((l) => l.id))
    void enrichLegsWithWeather(allLegsRef.current, priorityIds, undefined, ac.signal)
      .then(({ legs: enriched, updatedCount }) => {
        if (!ac.signal.aborted && updatedCount > 0) {
          const byId = new Map(enriched.map((l) => [l.id, l]))
          setAllLegs((curr) =>
            curr.map((leg) => {
              const e = byId.get(leg.id)
              return e && e.weather ? { ...leg, weather: e.weather } : leg
            }),
          )
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setWeatherLoading(false)
      })
    return () => ac.abort()
  }, [showWeather, visibleRaw, setAllLegs])

  // Free dynamic reverse geocoding for any missing city names + Wikipedia tourism landmark detection
  useEffect(() => {
    if (visibleRaw.length === 0) return
    const ac = new AbortController()
    const timer = setTimeout(() => {
      const geoCandidates = visibleRaw.filter(
        (l) =>
          (!l.cityStart || !l.cityEnd || l.cityStart.includes('°') || l.cityEnd.includes('°')) &&
          !attemptedGeoIdsRef.current.has(l.id),
      )
      if (geoCandidates.length > 0) {
        for (const l of geoCandidates) attemptedGeoIdsRef.current.add(l.id)
        void enrichLegsWithPlaceNames(
          allLegsRef.current,
          (updater) => {
            if (!ac.signal.aborted) setAllLegs(updater)
          },
          ac.signal,
        )
      }
      // Pre-cache real keyless OSM monument & urban building footprints locally on-device
      void prefetchMonumentBuildings(visibleRaw, ac.signal)

      if (showTourism) {
        const tourismCandidates = visibleRaw.filter(
          (l) => l.mode === 'GROUND' && !l.spot && !attemptedTourismIdsRef.current.has(l.id),
        )
        if (tourismCandidates.length > 0) {
          for (const l of tourismCandidates) attemptedTourismIdsRef.current.add(l.id)
          const priorityIds = new Set(tourismCandidates.map((l) => l.id))
          void enrichLegsWithTouristSpots(allLegsRef.current, priorityIds, ac.signal).then(
            ({ legs: next, updatedCount }) => {
              if (!ac.signal.aborted && updatedCount > 0) {
                const byId = new Map(next.map((l) => [l.id, l]))
                setAllLegs((curr) =>
                  curr.map((leg) => {
                    const e = byId.get(leg.id)
                    return e && e.spot ? { ...leg, spot: e.spot } : leg
                  }),
                )
                void prefetchMonumentBuildings(next, ac.signal)
              }
            },
          )
        }
      }
    }, 600)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [showTourism, visibleRaw, setAllLegs])

  const smartSuggestion = useMemo(() => {
    const yearLegs = annotatedLegs.filter(
      (l) => yearFilter === 'ALL' || l.date.startsWith(yearFilter),
    )
    return computeSmartSuggestion(yearLegs, targetDurationSec)
  }, [annotatedLegs, yearFilter, targetDurationSec])

  const filteredLegs = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase()
    return annotatedLegs.filter((leg) => {
      if (yearFilter !== 'ALL' && !leg.date.startsWith(yearFilter)) return false
      const vis = getVisibility(leg)
      if (listFilter === 'shown' && !vis.shown) return false
      if (listFilter === 'hidden' && vis.shown) return false
      if (q) {
        const hay =
          `${leg.label} ${leg.date} ${leg.source} ${leg.cityStart || ''} ${leg.cityEnd || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [annotatedLegs, yearFilter, listFilter, deferredSearch, getVisibility])

  const toggleLeg = useCallback(
    (leg: TravelLeg) => {
      const shown = getVisibility(leg).shown
      setManualOverrides((prev) => ({ ...prev, [leg.id]: shown ? 'hide' : 'show' }))
    },
    [getVisibility, setManualOverrides],
  )

  const resetLegOverride = useCallback(
    (legId: string) => {
      setManualOverrides((prev) => {
        const next = { ...prev }
        delete next[legId]
        return next
      })
    },
    [setManualOverrides],
  )

  const setLegCustomDuration = useCallback(
    (legId: string, sec: number | null) => {
      setLegDurationOverrides((prev) => {
        const next = { ...prev }
        if (sec === null) delete next[legId]
        else next[legId] = Math.max(MIN_CUSTOM_LEG_SEC, Math.min(MAX_CUSTOM_LEG_SEC, sec))
        return next
      })
      showToast(
        sec === null ? 'Leg timing reset to Auto' : `Highlight time set to ${sec.toFixed(1)}s`,
      )
    },
    [setLegDurationOverrides, showToast],
  )

  const toggleOutroCluster = useCallback(
    (clusterId: string): string[] => {
      const prev = selectedOutroClustersRef.current
      const base = prev.length > 0 ? prev : outroClusters.slice(0, 3).map((c) => c.id)
      let next: string[]
      if (base.includes(clusterId)) {
        if (base.length <= 1) {
          showToast('Keep at least 1 cluster selected for outro')
          return base
        }
        next = base.filter((id) => id !== clusterId)
      } else if (base.length >= 3) {
        showToast('Replaced oldest slot (max 3 outro clusters)')
        next = [...base.slice(1), clusterId]
      } else {
        next = [...base, clusterId]
      }
      setSelectedOutroClusters(next)
      return next
    },
    [outroClusters, setSelectedOutroClusters, showToast],
  )

  const applySmartSuggestion = useCallback(() => {
    if (!smartSuggestion) return
    const keepSet = new Set(smartSuggestion.recommendedIds)
    setManualOverrides((prev) => {
      const next: Record<string, OverrideValue> = { ...prev }
      for (const leg of annotatedLegs) {
        if (yearFilter !== 'ALL' && !leg.date.startsWith(yearFilter)) continue
        next[leg.id] = keepSet.has(leg.id) ? 'show' : 'hide'
      }
      return next
    })
    if (targetDurationSec <= 0) setTargetDurationSec(smartSuggestion.targetSec)
    showToast(`Applied Smart Pick: ${smartSuggestion.recommendedIds.length} trips`)
  }, [
    annotatedLegs,
    yearFilter,
    smartSuggestion,
    targetDurationSec,
    setManualOverrides,
    setTargetDurationSec,
    showToast,
  ])

  const togglePattern = useCallback(
    (key: string) => {
      const pat = patternsMap.get(key)
      // Single source of truth: clear per-leg manual overrides inside this pattern so the switch always wins
      if (pat) {
        setManualOverrides((prev) => {
          const next = { ...prev }
          for (const l of pat.legs) delete next[l.id]
          return next
        })
      }
      const prevHide = patternAutoHideRef.current
      const currentlyHidden =
        prevHide[key] !== undefined
          ? prevHide[key]
          : Boolean(pat && threshold > 0 && pat.legs.length >= threshold)
      const nextHide = !currentlyHidden
      setPatternAutoHide((prev) => ({ ...prev, [key]: nextHide }))
      if (nextHide) {
        setPatternKeepOne((k) => ({ ...k, [key]: false }))
      }
    },
    [patternsMap, threshold, setManualOverrides, setPatternAutoHide, setPatternKeepOne],
  )

  const toggleKeepOne = useCallback(
    (key: string) => {
      const pat = patternsMap.get(key)
      if (pat) {
        setManualOverrides((prev) => {
          const next = { ...prev }
          for (const l of pat.legs) delete next[l.id]
          return next
        })
      }
      const next = !patternKeepOneRef.current[key]
      setPatternKeepOne((prev) => ({ ...prev, [key]: next }))
      if (next) {
        setPatternAutoHide((h) => ({ ...h, [key]: false }))
      }
      showToast(next ? 'Keep 1 enabled — duplicates hidden' : 'Keep 1 disabled')
    },
    [patternsMap, setManualOverrides, setPatternKeepOne, setPatternAutoHide, showToast],
  )

  const selectAllFiltered = useCallback(() => {
    // Single source of truth: turn OFF conflicting auto-hide filters so switches match reality
    setManualOverrides((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) delete next[l.id]
      return next
    })
    setPatternAutoHide((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) {
        if (l.patternKey) next[l.patternKey] = false
      }
      return next
    })
    setPatternKeepOne({})
    setMinDistanceKm(0)
    showToast('All filtered trips turned ON')
  }, [
    filteredLegs,
    setManualOverrides,
    setPatternAutoHide,
    setPatternKeepOne,
    setMinDistanceKm,
    showToast,
  ])

  const unselectAllFiltered = useCallback(() => {
    setManualOverrides((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) next[l.id] = 'hide'
      return next
    })
    showToast('All filtered trips turned OFF')
  }, [filteredLegs, setManualOverrides, showToast])

  const invertFiltered = useCallback(() => {
    setManualOverrides((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) next[l.id] = getVisibility(l).shown ? 'hide' : 'show'
      return next
    })
    showToast('Inverted selection')
  }, [filteredLegs, getVisibility, setManualOverrides, showToast])

  const resetAutoDefaults = useCallback(() => {
    setManualOverrides({})
    setPatternAutoHide({ ...defaultAutoHideRef.current })
    setPatternKeepOne({})
    setMinDistanceKm(0)
    setLegDurationOverrides({})
    showToast('Reset to smart auto-selection defaults')
  }, [
    defaultAutoHideRef,
    setManualOverrides,
    setPatternAutoHide,
    setPatternKeepOne,
    setMinDistanceKm,
    setLegDurationOverrides,
    showToast,
  ])

  const importFile = useCallback(
    (file: File, mode: 'replace' | 'merge', onLoaded: () => void) => {
      loaderImportFile(file, mode, (_nextLegs, autoHide, restoredPrefs) => {
        clearAttemptedRefs()
        if (restoredPrefs) {
          applyPrefsSnapshot(restoredPrefs)
        } else if (mode === 'replace') {
          setManualOverrides({})
          setPatternAutoHide(autoHide)
          setPatternKeepOne({})
          setLegDurationOverrides({})
          setSelectedOutroClusters([])
        } else {
          setPatternAutoHide((prev) => ({ ...prev, ...autoHide }))
        }
        setYearFilter('ALL')
        setQuickFilter('all')
        if (mode === 'replace') {
          setListFilter('all')
          setSearchQuery('')
        }
        onLoaded()
      })
    },
    [
      loaderImportFile,
      clearAttemptedRefs,
      applyPrefsSnapshot,
      setManualOverrides,
      setPatternAutoHide,
      setPatternKeepOne,
      setLegDurationOverrides,
      setSelectedOutroClusters,
    ],
  )

  const exportTimeline = useCallback(
    (scope: ExportScope) => {
      if (allLegs.length === 0) {
        showToast('Nothing to export yet — import a Timeline.json first')
        return
      }
      const bundle = buildProcessedExportBundle({
        title,
        scope,
        allLegs: annotatedLegs,
        visibleLegs: visibleRaw,
        defaultAutoHidePatterns: defaultAutoHideRef.current,
        uploadStatus,
        prefs: scope === 'all' ? prefsSnapshot : undefined,
      })
      const filename = buildExportFilename(title, scope)
      downloadJsonBundle(bundle, filename)
      showToast(
        `Exported ${bundle.stats.totalLegs} ${scope === 'visible' ? 'visible' : 'processed'} legs`,
      )
    },
    [
      annotatedLegs,
      allLegs.length,
      defaultAutoHideRef,
      uploadStatus,
      prefsSnapshot,
      title,
      showToast,
      visibleRaw,
    ],
  )

  const resetSavedData = useCallback(
    (onReset: (nextTitle: string) => void) => {
      clearAttemptedRefs()
      clearDataset()
      clearPrefs()
      resetAllPrefsState()
      setYearFilter('ALL')
      setQuickFilter('all')
      setListFilter('all')
      setSearchQuery('')
      if (typeof caches !== 'undefined') {
        void caches.delete('travel-timeline-data-v1').catch(() => {})
      }
      onReset(DEFAULT_TITLE)
      showToast('Cleared dataset & saved preferences')
    },
    [clearAttemptedRefs, clearDataset, resetAllPrefsState, showToast],
  )

  const setMinDistanceKmSynced = useCallback(
    (km: number) => {
      setMinDistanceKm(km)
      if (km > 0) {
        setManualOverrides((prev) => {
          const next = { ...prev }
          for (const l of annotatedLegs) {
            if (l.km < km && next[l.id] === 'show') delete next[l.id]
          }
          return next
        })
      }
    },
    [annotatedLegs, setMinDistanceKm, setManualOverrides],
  )

  const setThresholdSynced = useCallback(
    (val: number) => {
      setThreshold(val)
      if (val > 0) {
        setPatternAutoHide((prev) => {
          const next = { ...prev }
          for (const p of patterns) {
            if (p.legs.length >= val) delete next[p.key]
          }
          return next
        })
      }
    },
    [patterns, setThreshold, setPatternAutoHide],
  )

  return {
    ...prefs,
    setMinDistanceKm: setMinDistanceKmSynced,
    setThreshold: setThresholdSynced,
    hasData: allLegs.length > 0,
    isProcessing,
    weatherLoading,
    uploadStatus,
    setLegCustomDuration,
    outroClusters,
    toggleOutroCluster,
    smartSuggestion,
    applySmartSuggestion,
    quickFilter,
    setQuickFilter,
    yearFilter,
    setYearFilter,
    listFilter,
    setListFilter,
    searchQuery,
    setSearchQuery,
    patterns,
    availableYears,
    compiled,
    hiddenCompiled,
    compiledDurationMap,
    totalDuration,
    totalKm,
    grandTotalKm,
    totalYearCount,
    filteredLegs,
    getVisibility,
    toggleLeg,
    resetLegOverride,
    togglePattern,
    toggleKeepOne,
    selectAllFiltered,
    unselectAllFiltered,
    invertFiltered,
    resetAutoDefaults,
    importFile,
    exportTimeline,
    resetSavedData,
  }
}
