import { useCallback, useEffect, useMemo, useState } from 'react'
import { DEFAULT_TITLE, loadPrefs, savePrefs } from '../lib/patterns'
import type {
  AspectRatio,
  ColorGradePreset,
  ExportFps,
  ExportPreset,
  HudFontId,
  MapLayer,
  OutroBackdrop,
  OutroStyle,
  OverrideValue,
  PersistedPrefs,
  SpeedKeyframe,
  ZoomKeyframe,
} from '../lib/types'

/**
 * Manages all persisted localStorage timeline & Reel Studio preferences.
 */
export function usePersistedPrefs() {
  const [manualOverrides, setManualOverrides] = useState<Record<string, OverrideValue>>({})
  const [patternAutoHide, setPatternAutoHide] = useState<Record<string, boolean>>({})
  const [patternKeepOne, setPatternKeepOne] = useState<Record<string, boolean>>({})
  const [threshold, setThreshold] = useState(5)
  const [protectFlights, setProtectFlights] = useState(true)
  const [minDistanceKm, setMinDistanceKm] = useState(0)
  const [mapLayer, setMapLayer] = useState<MapLayer>('satellite')
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16')
  const [exportPreset, setExportPreset] = useState<ExportPreset>('ig-1080')
  const [exportFps, setExportFps] = useState<ExportFps>(60)
  const [colorGrade, setColorGrade] = useState<ColorGradePreset>('cinematic')
  const [outroStyle, setOutroStyle] = useState<OutroStyle>('constellation')
  const [outroBackdrop, setOutroBackdrop] = useState<OutroBackdrop>('map')
  const [hudFont, setHudFont] = useState<HudFontId>('geist')
  const [targetDurationSec, setTargetDurationSec] = useState(0)
  const [legDurationOverrides, setLegDurationOverrides] = useState<Record<string, number>>({})
  const [zoomKeyframes, setZoomKeyframes] = useState<ZoomKeyframe[]>([])
  const [speedKeyframes, setSpeedKeyframes] = useState<SpeedKeyframe[]>([])
  const [overviewMode, setOverviewMode] = useState(true)
  const [playbackSpeed, setPlaybackSpeed] = useState(0.75)
  const [selectedOutroClusters, setSelectedOutroClusters] = useState<string[]>([])
  const [showWeather, setShowWeather] = useState(false)
  const [showTourism, setShowTourism] = useState(true)
  const [view3D, setView3D] = useState(false)
  const [title, setTitle] = useState(DEFAULT_TITLE)
  const [hydrated, setHydrated] = useState(false)

  const applyPrefsSnapshot = useCallback((saved: Partial<PersistedPrefs>) => {
    if (saved.manualOverrides) setManualOverrides(saved.manualOverrides)
    if (saved.patternAutoHide) setPatternAutoHide(saved.patternAutoHide)
    if (saved.patternKeepOne) setPatternKeepOne(saved.patternKeepOne)
    if (typeof saved.threshold === 'number') setThreshold(saved.threshold)
    if (typeof saved.protectFlights === 'boolean') setProtectFlights(saved.protectFlights)
    if (typeof saved.minDistanceKm === 'number') setMinDistanceKm(saved.minDistanceKm)
    if (saved.mapLayer) setMapLayer(saved.mapLayer)
    if (saved.aspectRatio) setAspectRatio(saved.aspectRatio)
    if (saved.exportPreset) setExportPreset(saved.exportPreset)
    if (saved.exportFps) setExportFps(saved.exportFps)
    if (saved.colorGrade) setColorGrade(saved.colorGrade)
    if (saved.outroStyle) setOutroStyle(saved.outroStyle)
    if (saved.outroBackdrop) setOutroBackdrop(saved.outroBackdrop)
    if (saved.hudFont) setHudFont(saved.hudFont)
    if (typeof saved.targetDurationSec === 'number') setTargetDurationSec(saved.targetDurationSec)
    if (saved.legDurationOverrides) setLegDurationOverrides(saved.legDurationOverrides)
    if (Array.isArray(saved.zoomKeyframes)) setZoomKeyframes(saved.zoomKeyframes)
    if (Array.isArray(saved.speedKeyframes)) setSpeedKeyframes(saved.speedKeyframes)
    if (typeof saved.overviewMode === 'boolean') setOverviewMode(saved.overviewMode)
    if (typeof saved.playbackSpeed === 'number' && Number.isFinite(saved.playbackSpeed)) {
      setPlaybackSpeed(Math.max(0.25, Math.min(9, saved.playbackSpeed)))
    }
    if (saved.selectedOutroClusters) setSelectedOutroClusters(saved.selectedOutroClusters)
    if (typeof saved.showWeather === 'boolean') setShowWeather(saved.showWeather)
    if (typeof saved.showTourism === 'boolean') setShowTourism(saved.showTourism)
    if (typeof saved.view3D === 'boolean') setView3D(saved.view3D)
    if (saved.title) setTitle(saved.title)
  }, [])

  useEffect(() => {
    applyPrefsSnapshot(loadPrefs())
    setHydrated(true)
  }, [applyPrefsSnapshot])

  const prefsSnapshot = useMemo<PersistedPrefs>(
    () => ({
      manualOverrides,
      patternAutoHide,
      patternKeepOne,
      threshold,
      protectFlights,
      minDistanceKm,
      mapLayer,
      aspectRatio,
      exportPreset,
      exportFps,
      colorGrade,
      outroStyle,
      outroBackdrop,
      hudFont,
      targetDurationSec,
      legDurationOverrides,
      zoomKeyframes,
      speedKeyframes,
      overviewMode,
      playbackSpeed,
      selectedOutroClusters,
      showWeather,
      showTourism,
      view3D,
      title,
    }),
    [
      manualOverrides,
      patternAutoHide,
      patternKeepOne,
      threshold,
      protectFlights,
      minDistanceKm,
      mapLayer,
      aspectRatio,
      exportPreset,
      exportFps,
      colorGrade,
      outroStyle,
      outroBackdrop,
      hudFont,
      targetDurationSec,
      legDurationOverrides,
      zoomKeyframes,
      speedKeyframes,
      overviewMode,
      playbackSpeed,
      selectedOutroClusters,
      showWeather,
      showTourism,
      view3D,
      title,
    ],
  )

  useEffect(() => {
    if (!hydrated) return
    savePrefs(prefsSnapshot)
  }, [hydrated, prefsSnapshot])

  const resetAllPrefsState = useCallback(() => {
    setManualOverrides({})
    setPatternAutoHide({})
    setPatternKeepOne({})
    setThreshold(5)
    setProtectFlights(true)
    setMinDistanceKm(0)
    setMapLayer('satellite')
    setAspectRatio('9:16')
    setExportPreset('ig-1080')
    setExportFps(60)
    setColorGrade('cinematic')
    setOutroStyle('constellation')
    setOutroBackdrop('map')
    setHudFont('geist')
    setTargetDurationSec(0)
    setLegDurationOverrides({})
    setZoomKeyframes([])
    setSpeedKeyframes([])
    setOverviewMode(true)
    setPlaybackSpeed(0.75)
    setSelectedOutroClusters([])
    setShowWeather(false)
    setShowTourism(true)
    setView3D(false)
    setTitle(DEFAULT_TITLE)
  }, [])

  return useMemo(
    () => ({
      ...prefsSnapshot,
      prefsSnapshot,
      setManualOverrides,
      setPatternAutoHide,
      setPatternKeepOne,
      setThreshold,
      setProtectFlights,
      setMinDistanceKm,
      setMapLayer,
      setAspectRatio,
      setExportPreset,
      setExportFps,
      setColorGrade,
      setOutroStyle,
      setOutroBackdrop,
      setHudFont,
      setTargetDurationSec,
      setLegDurationOverrides,
      setZoomKeyframes,
      setSpeedKeyframes,
      setOverviewMode,
      setPlaybackSpeed,
      setSelectedOutroClusters,
      setShowWeather,
      setShowTourism,
      setView3D,
      setTitle,
      applyPrefsSnapshot,
      resetAllPrefsState,
    }),
    [prefsSnapshot, applyPrefsSnapshot, resetAllPrefsState],
  )
}
