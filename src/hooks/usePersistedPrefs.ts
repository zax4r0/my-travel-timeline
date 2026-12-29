import { useEffect, useState } from 'react'
import { DEFAULT_TITLE, loadPrefs, savePrefs } from '../lib/patterns'
import type { AspectRatio, HudFontId, MapLayer, OutroBackdrop, OutroStyle, OverrideValue } from '../lib/types'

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
  const [outroStyle, setOutroStyle] = useState<OutroStyle>('constellation')
  const [outroBackdrop, setOutroBackdrop] = useState<OutroBackdrop>('map')
  const [hudFont, setHudFont] = useState<HudFontId>('geist')
  const [targetDurationSec, setTargetDurationSec] = useState(0)
  const [legDurationOverrides, setLegDurationOverrides] = useState<Record<string, number>>({})
  const [selectedOutroClusters, setSelectedOutroClusters] = useState<string[]>([])
  const [showWeather, setShowWeather] = useState(false)
  const [title, setTitle] = useState(DEFAULT_TITLE)
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    const saved = loadPrefs()
    if (saved.manualOverrides) setManualOverrides(saved.manualOverrides)
    if (saved.patternAutoHide) setPatternAutoHide(saved.patternAutoHide)
    if (saved.patternKeepOne) setPatternKeepOne(saved.patternKeepOne)
    if (typeof saved.threshold === 'number') setThreshold(saved.threshold)
    if (typeof saved.protectFlights === 'boolean') setProtectFlights(saved.protectFlights)
    if (typeof saved.minDistanceKm === 'number') setMinDistanceKm(saved.minDistanceKm)
    if (saved.mapLayer) setMapLayer(saved.mapLayer)
    if (saved.aspectRatio) setAspectRatio(saved.aspectRatio)
    if (saved.outroStyle) setOutroStyle(saved.outroStyle)
    if (saved.outroBackdrop) setOutroBackdrop(saved.outroBackdrop)
    if (saved.hudFont) setHudFont(saved.hudFont)
    if (typeof saved.targetDurationSec === 'number') setTargetDurationSec(saved.targetDurationSec)
    if (saved.legDurationOverrides) setLegDurationOverrides(saved.legDurationOverrides)
    if (saved.selectedOutroClusters) setSelectedOutroClusters(saved.selectedOutroClusters)
    if (typeof saved.showWeather === 'boolean') setShowWeather(saved.showWeather)
    if (saved.title) setTitle(saved.title)
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!hydrated) return
    savePrefs({
      manualOverrides,
      patternAutoHide,
      patternKeepOne,
      threshold,
      protectFlights,
      minDistanceKm,
      mapLayer,
      aspectRatio,
      outroStyle,
      outroBackdrop,
      hudFont,
      targetDurationSec,
      legDurationOverrides,
      selectedOutroClusters,
      showWeather,
      title,
    })
  }, [
    hydrated,
    manualOverrides,
    patternAutoHide,
    patternKeepOne,
    threshold,
    protectFlights,
    minDistanceKm,
    mapLayer,
    aspectRatio,
    outroStyle,
    outroBackdrop,
    hudFont,
    targetDurationSec,
    legDurationOverrides,
    selectedOutroClusters,
    showWeather,
    title,
  ])

  const resetAllPrefsState = () => {
    setManualOverrides({})
    setPatternAutoHide({})
    setPatternKeepOne({})
    setThreshold(5)
    setProtectFlights(true)
    setMinDistanceKm(0)
    setMapLayer('satellite')
    setAspectRatio('9:16')
    setOutroStyle('constellation')
    setOutroBackdrop('map')
    setHudFont('geist')
    setTargetDurationSec(0)
    setLegDurationOverrides({})
    setSelectedOutroClusters([])
    setShowWeather(false)
    setTitle(DEFAULT_TITLE)
  }

  return {
    manualOverrides,
    setManualOverrides,
    patternAutoHide,
    setPatternAutoHide,
    patternKeepOne,
    setPatternKeepOne,
    threshold,
    setThreshold,
    protectFlights,
    setProtectFlights,
    minDistanceKm,
    setMinDistanceKm,
    mapLayer,
    setMapLayer,
    aspectRatio,
    setAspectRatio,
    outroStyle,
    setOutroStyle,
    outroBackdrop,
    setOutroBackdrop,
    hudFont,
    setHudFont,
    targetDurationSec,
    setTargetDurationSec,
    legDurationOverrides,
    setLegDurationOverrides,
    selectedOutroClusters,
    setSelectedOutroClusters,
    showWeather,
    setShowWeather,
    title,
    setTitle,
    resetAllPrefsState,
  }
}
