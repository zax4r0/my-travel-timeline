import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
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
import { saveProcessedDataset } from '../lib/timelineStorage'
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
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all')
  const [yearFilter, setYearFilter] = useState('ALL')
  const [listFilter, setListFilter] = useState<ListFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [weatherLoading, setWeatherLoading] = useState(false)
  const deferredSearch = useDeferredValue(searchQuery)

  const loader = useDatasetLoader({
    showToast,
    onHydratedDataset: (_legs, defaultAutoHide) => {
      prefs.setPatternAutoHide((prev) => (Object.keys(prev).length > 0 ? prev : defaultAutoHide))
    },
  })

  const { annotatedLegs, patterns, patternsMap } = useMemo(() => {
    const detected = detectRepeatedPatterns(loader.allLegs)
    const map = new Map<string, DetectedPattern>()
    for (const p of detected.patterns) map.set(p.key, p)
    return { annotatedLegs: detected.annotatedLegs, patterns: detected.patterns, patternsMap: map }
  }, [loader.allLegs])

  const getVisibility = useCallback(
    (leg: TravelLeg) =>
      getLegVisibility(leg, patternsMap, prefs.manualOverrides, prefs.patternAutoHide, prefs.patternKeepOne, prefs.threshold, prefs.protectFlights, prefs.minDistanceKm),
    [patternsMap, prefs.manualOverrides, prefs.patternAutoHide, prefs.patternKeepOne, prefs.threshold, prefs.protectFlights, prefs.minDistanceKm],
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
      prefs.targetDurationSec,
      prefs.legDurationOverrides,
      loader.roadCache,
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
    prefs.targetDurationSec,
    prefs.legDurationOverrides,
    loader.roadCache,
  ])

  // Live reactive road tracer: whenever visible legs change, trace real OSRM roads
  // for any uncached sparse ground leg OR consecutive land bridge gap (no fake jumping arcs!)
  useEffect(() => {
    if (visibleRaw.length === 0) return
    const ac = new AbortController()
    const timer = setTimeout(() => {
      void traceVisibleRoadGaps(
        visibleRaw,
        loader.roadCache,
        (updater) => loader.setAllLegs(updater),
        (nextCache) => loader.setRoadCache(nextCache),
        ac.signal,
      )
    }, 250)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [visibleRaw, loader.roadCache, loader.setAllLegs, loader.setRoadCache])

  // Optional hourly historical weather enrichment (Open-Meteo archive) when user enables Map Weather
  useEffect(() => {
    if (!prefs.showWeather || visibleRaw.length === 0 || !visibleRaw.some((l) => !l.weather || l.weather.cloudCover === undefined)) {
      setWeatherLoading(false)
      return
    }
    const ac = new AbortController()
    setWeatherLoading(true)
    const priorityIds = new Set(visibleRaw.map((l) => l.id))
    void enrichLegsWithWeather(loader.allLegs, priorityIds, undefined, ac.signal)
      .then(({ legs: enriched, updatedCount }) => {
        if (!ac.signal.aborted && updatedCount > 0) {
          loader.setAllLegs(enriched)
          void saveProcessedDataset({ legs: enriched, defaultAutoHidePatterns: loader.defaultAutoHideRef.current, uploadStatus: loader.uploadStatus, savedAt: Date.now() })
        }
      })
      .finally(() => { if (!ac.signal.aborted) setWeatherLoading(false) })
    return () => ac.abort()
  }, [prefs.showWeather, visibleRaw, loader.allLegs, loader.setAllLegs, loader.defaultAutoHideRef, loader.uploadStatus])

  // Free dynamic reverse geocoding for any missing city names + Wikipedia tourism landmark detection
  useEffect(() => {
    if (visibleRaw.length === 0) return
    const ac = new AbortController()
    const timer = setTimeout(() => {
      const needsGeo = visibleRaw.some((l) => !l.cityStart || !l.cityEnd || l.cityStart.includes('°') || l.cityEnd.includes('°'))
      if (needsGeo) {
        void enrichLegsWithPlaceNames(loader.allLegs, (next) => { if (!ac.signal.aborted) loader.setAllLegs(next) }, ac.signal)
      }
      // Pre-cache real keyless OSM monument & urban building footprints locally on-device
      void prefetchMonumentBuildings(visibleRaw, ac.signal)
      if (prefs.showTourism && visibleRaw.some((l) => l.mode === 'GROUND' && !l.spot)) {
        const priorityIds = new Set(visibleRaw.map((l) => l.id))
        void enrichLegsWithTouristSpots(loader.allLegs, priorityIds, ac.signal).then(({ legs: next, updatedCount }) => {
          if (!ac.signal.aborted && updatedCount > 0) {
            loader.setAllLegs(next)
            void prefetchMonumentBuildings(next, ac.signal)
            void saveProcessedDataset({ legs: next, defaultAutoHidePatterns: loader.defaultAutoHideRef.current, uploadStatus: loader.uploadStatus, savedAt: Date.now() })
          }
        })
      }
    }, 600)
    return () => { clearTimeout(timer); ac.abort() }
  }, [prefs.showTourism, visibleRaw, loader.allLegs, loader.setAllLegs, loader.defaultAutoHideRef, loader.uploadStatus])

  const smartSuggestion = useMemo(() => {
    const yearLegs = annotatedLegs.filter(
      (l) => yearFilter === 'ALL' || l.date.startsWith(yearFilter),
    )
    return computeSmartSuggestion(yearLegs, prefs.targetDurationSec)
  }, [annotatedLegs, yearFilter, prefs.targetDurationSec])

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

  const toggleLeg = useCallback((leg: TravelLeg) => {
    const shown = getVisibility(leg).shown
    prefs.setManualOverrides((prev) => ({ ...prev, [leg.id]: shown ? 'hide' : 'show' }))
  }, [getVisibility, prefs])

  const resetLegOverride = useCallback((legId: string) => {
    prefs.setManualOverrides((prev) => {
      const next = { ...prev }
      delete next[legId]
      return next
    })
  }, [prefs])

  const setLegCustomDuration = useCallback((legId: string, sec: number | null) => {
    prefs.setLegDurationOverrides((prev) => {
      const next = { ...prev }
      if (sec === null) delete next[legId]
      else next[legId] = Math.max(MIN_CUSTOM_LEG_SEC, Math.min(MAX_CUSTOM_LEG_SEC, sec))
      return next
    })
    showToast(sec === null ? 'Leg timing reset to Auto' : `Highlight time set to ${sec.toFixed(1)}s`)
  }, [prefs, showToast])

  const toggleOutroCluster = useCallback(
    (clusterId: string) => {
      prefs.setSelectedOutroClusters((prev) => {
        const base = prev.length > 0 ? prev : outroClusters.slice(0, 3).map((c) => c.id)
        if (base.includes(clusterId)) {
          if (base.length <= 1) {
            showToast('Keep at least 1 cluster selected for outro')
            return base
          }
          return base.filter((id) => id !== clusterId)
        }
        if (base.length >= 3) {
          showToast('Replaced oldest slot (max 3 outro clusters)')
          return [...base.slice(1), clusterId]
        }
        return [...base, clusterId]
      })
    },
    [outroClusters, prefs, showToast],
  )

  const applySmartSuggestion = useCallback(() => {
    if (!smartSuggestion) return
    const keepSet = new Set(smartSuggestion.recommendedIds)
    const nextOverrides: Record<string, OverrideValue> = {}
    for (const leg of annotatedLegs) {
      if (yearFilter !== 'ALL' && !leg.date.startsWith(yearFilter)) continue
      nextOverrides[leg.id] = keepSet.has(leg.id) ? 'show' : 'hide'
    }
    prefs.setManualOverrides(nextOverrides)
    if (prefs.targetDurationSec <= 0) prefs.setTargetDurationSec(smartSuggestion.targetSec)
    showToast(`Applied Smart Pick: ${smartSuggestion.recommendedIds.length} trips`)
  }, [annotatedLegs, yearFilter, smartSuggestion, prefs, showToast])

  const togglePattern = useCallback((key: string) => {
    const pat = patternsMap.get(key)
    // Single source of truth: clear per-leg manual overrides inside this pattern so the switch always wins
    if (pat) {
      prefs.setManualOverrides((prev) => {
        const next = { ...prev }
        for (const l of pat.legs) delete next[l.id]
        return next
      })
    }
    prefs.setPatternAutoHide((prev) => {
      const currentlyHidden =
        prev[key] !== undefined
          ? prev[key]
          : Boolean(pat && prefs.threshold > 0 && pat.legs.length >= prefs.threshold)
      const nextHide = !currentlyHidden
      if (nextHide) prefs.setPatternKeepOne((k) => ({ ...k, [key]: false }))
      return { ...prev, [key]: nextHide }
    })
  }, [patternsMap, prefs])

  const toggleKeepOne = useCallback((key: string) => {
    const pat = patternsMap.get(key)
    if (pat) {
      prefs.setManualOverrides((prev) => {
        const next = { ...prev }
        for (const l of pat.legs) delete next[l.id]
        return next
      })
    }
    prefs.setPatternKeepOne((prev) => {
      const next = !prev[key]
      if (next) prefs.setPatternAutoHide((h) => ({ ...h, [key]: false }))
      showToast(next ? 'Keep 1 enabled — duplicates hidden' : 'Keep 1 disabled')
      return { ...prev, [key]: next }
    })
  }, [patternsMap, prefs, showToast])

  const selectAllFiltered = useCallback(() => {
    // Single source of truth: turn OFF conflicting auto-hide filters so switches match reality
    prefs.setManualOverrides((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) delete next[l.id]
      return next
    })
    prefs.setPatternAutoHide((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) {
        if (l.patternKey) next[l.patternKey] = false
      }
      return next
    })
    prefs.setPatternKeepOne({})
    prefs.setMinDistanceKm(0)
    showToast('All filtered trips turned ON')
  }, [filteredLegs, prefs, showToast])

  const unselectAllFiltered = useCallback(() => {
    prefs.setManualOverrides((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) next[l.id] = 'hide'
      return next
    })
    showToast('All filtered trips turned OFF')
  }, [filteredLegs, prefs, showToast])

  const invertFiltered = useCallback(() => {
    prefs.setManualOverrides((prev) => {
      const next = { ...prev }
      for (const l of filteredLegs) next[l.id] = getVisibility(l).shown ? 'hide' : 'show'
      return next
    })
    showToast('Inverted selection')
  }, [filteredLegs, getVisibility, prefs, showToast])

  const resetAutoDefaults = useCallback(() => {
    prefs.setManualOverrides({})
    prefs.setPatternAutoHide({ ...loader.defaultAutoHideRef.current })
    prefs.setPatternKeepOne({})
    prefs.setMinDistanceKm(0)
    prefs.setLegDurationOverrides({})
    showToast('Reset to smart auto-selection defaults')
  }, [loader.defaultAutoHideRef, prefs, showToast])

  const importFile = useCallback(
    (file: File, mode: 'replace' | 'merge', onLoaded: () => void) => {
      loader.importFile(file, mode, (_nextLegs, autoHide, restoredPrefs) => {
        if (restoredPrefs) {
          prefs.applyPrefsSnapshot(restoredPrefs)
        } else {
          prefs.setManualOverrides({})
          prefs.setPatternAutoHide(autoHide)
          prefs.setPatternKeepOne({})
          prefs.setLegDurationOverrides({})
          prefs.setSelectedOutroClusters([])
        }
        setYearFilter('ALL')
        setQuickFilter('all')
        onLoaded()
      })
    },
    [loader, prefs],
  )

  const exportTimeline = useCallback(
    (scope: ExportScope) => {
      if (loader.allLegs.length === 0) {
        showToast('Nothing to export yet — import a Timeline.json first')
        return
      }
      const bundle = buildProcessedExportBundle({
        title: prefs.title,
        scope,
        allLegs: annotatedLegs,
        visibleLegs: visibleRaw,
        defaultAutoHidePatterns: loader.defaultAutoHideRef.current,
        uploadStatus: loader.uploadStatus,
        prefs: scope === 'all' ? prefs.prefsSnapshot : undefined,
      })
      const filename = buildExportFilename(prefs.title, scope)
      downloadJsonBundle(bundle, filename)
      showToast(`Exported ${bundle.stats.totalLegs} ${scope === 'visible' ? 'visible' : 'processed'} legs`)
    },
    [annotatedLegs, loader.allLegs.length, loader.defaultAutoHideRef, loader.uploadStatus, prefs.prefsSnapshot, prefs.title, showToast, visibleRaw],
  )

  const resetSavedData = useCallback(
    (onReset: (nextTitle: string) => void) => {
      loader.clearDataset()
      clearPrefs()
      prefs.resetAllPrefsState()
      setYearFilter('ALL')
      setQuickFilter('all')
      onReset(DEFAULT_TITLE)
      showToast('Cleared dataset & saved preferences')
    },
    [loader, prefs, showToast],
  )

  const setMinDistanceKmSynced = useCallback((km: number) => {
    prefs.setMinDistanceKm(km)
    if (km > 0) {
      prefs.setManualOverrides((prev) => {
        const next = { ...prev }
        for (const l of annotatedLegs) {
          if (l.km < km && next[l.id] === 'show') delete next[l.id]
        }
        return next
      })
    }
  }, [annotatedLegs, prefs])

  const setThresholdSynced = useCallback((val: number) => {
    prefs.setThreshold(val)
    if (val > 0) {
      prefs.setPatternAutoHide((prev) => {
        const next = { ...prev }
        for (const p of patterns) {
          if (p.legs.length >= val) delete next[p.key]
        }
        return next
      })
    }
  }, [patterns, prefs])

  return {
    ...prefs,
    setMinDistanceKm: setMinDistanceKmSynced,
    setThreshold: setThresholdSynced,
    hasData: loader.allLegs.length > 0, isProcessing: loader.isProcessing, weatherLoading,
    uploadStatus: loader.uploadStatus, setLegCustomDuration, outroClusters, toggleOutroCluster,
    smartSuggestion, applySmartSuggestion, quickFilter, setQuickFilter, yearFilter, setYearFilter,
    listFilter, setListFilter, searchQuery, setSearchQuery, patterns, availableYears,
    compiled, hiddenCompiled, compiledDurationMap, totalDuration, totalKm, grandTotalKm,
    totalYearCount, filteredLegs, getVisibility, toggleLeg, resetLegOverride, togglePattern,
    toggleKeepOne, selectAllFiltered, unselectAllFiltered, invertFiltered, resetAutoDefaults,
    importFile, exportTimeline, resetSavedData,
  }
}
