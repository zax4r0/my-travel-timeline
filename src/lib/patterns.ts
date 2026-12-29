import { isValidHudFont } from './hudFonts'
import { isValidMapLayer } from './mapThemes'
import type {
  AspectRatio,
  DetectedPattern,
  LegVisibility,
  OutroBackdrop,
  OutroStyle,
  OverrideValue,
  PersistedPrefs,
  TravelLeg,
} from './types'

export const STORAGE_KEY = 'travelTimeline_prefs_v3'
export const DEFAULT_TITLE = 'My Travel Timeline'

const VALID_RATIOS = new Set<AspectRatio>(['9:16', '4:5', '1:1', 'full'])
const VALID_OUTRO_STYLES = new Set<OutroStyle>(['constellation', 'blueprint', 'cinematic', 'minimal'])
const VALID_OUTRO_BACKDROPS = new Set<OutroBackdrop>(['map', 'vector', 'black'])

export function loadPrefs(): Partial<PersistedPrefs> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Partial<PersistedPrefs>
    const out: Partial<PersistedPrefs> = {}
    if (parsed.manualOverrides && typeof parsed.manualOverrides === 'object') {
      out.manualOverrides = parsed.manualOverrides
    }
    if (parsed.patternAutoHide && typeof parsed.patternAutoHide === 'object') {
      out.patternAutoHide = parsed.patternAutoHide
    }
    if (parsed.patternKeepOne && typeof parsed.patternKeepOne === 'object') {
      out.patternKeepOne = parsed.patternKeepOne
    }
    if (typeof parsed.threshold === 'number') out.threshold = parsed.threshold
    if (typeof parsed.protectFlights === 'boolean') out.protectFlights = parsed.protectFlights
    if (typeof parsed.minDistanceKm === 'number' && parsed.minDistanceKm >= 0) {
      out.minDistanceKm = parsed.minDistanceKm
    }
    if (isValidMapLayer(parsed.mapLayer)) out.mapLayer = parsed.mapLayer
    else if (String(parsed.mapLayer) === 'google' || String(parsed.mapLayer) === 'osm') {
      out.mapLayer = 'streets'
    }
    if (typeof parsed.showWeather === 'boolean') out.showWeather = parsed.showWeather
    if (typeof parsed.showTourism === 'boolean') out.showTourism = parsed.showTourism
    if (typeof parsed.view3D === 'boolean') out.view3D = parsed.view3D
    if (parsed.aspectRatio && VALID_RATIOS.has(parsed.aspectRatio)) {
      out.aspectRatio = parsed.aspectRatio
    }
    if (parsed.outroStyle && VALID_OUTRO_STYLES.has(parsed.outroStyle)) {
      out.outroStyle = parsed.outroStyle
    }
    if (parsed.outroBackdrop && VALID_OUTRO_BACKDROPS.has(parsed.outroBackdrop)) {
      out.outroBackdrop = parsed.outroBackdrop
    }
    if (isValidHudFont(parsed.hudFont)) out.hudFont = parsed.hudFont
    if (typeof parsed.targetDurationSec === 'number' && parsed.targetDurationSec >= 0) {
      out.targetDurationSec = parsed.targetDurationSec
    }
    if (parsed.legDurationOverrides && typeof parsed.legDurationOverrides === 'object') {
      out.legDurationOverrides = parsed.legDurationOverrides
    }
    if (Array.isArray(parsed.selectedOutroClusters)) {
      out.selectedOutroClusters = parsed.selectedOutroClusters.filter(
        (x): x is string => typeof x === 'string',
      )
    }
    if (typeof parsed.title === 'string' && parsed.title.trim()) out.title = parsed.title
    return out
  } catch {
    return {}
  }
}

export function savePrefs(prefs: PersistedPrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPrefs(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore
  }
}

/**
 * Group legs into bidirectional rounded coordinate corridors so repeated
 * commutes or local loops can be detected automatically for any uploaded JSON.
 */
function getPatternBucket(leg: TravelLeg): {
  key: string
  label: string
  sourceNote: string
  isCuratedHint: boolean
} {
  if (leg.patternHint) {
    return {
      key: leg.patternHint,
      label: leg.patternLabel || leg.patternHint,
      sourceNote: 'Smart auto-detected cluster',
      isCuratedHint: true,
    }
  }

  const s = leg.coords[0]
  const e = leg.coords[leg.coords.length - 1]
  const grid = leg.km < 25 ? 50 : 20
  const r = (v: number) => (Math.round(v * grid) / grid).toFixed(2)
  const a = `${r(s[0])},${r(s[1])}`
  const b = `${r(e[0])},${r(e[1])}`
  const sorted = a < b ? `${a}|${b}` : `${b}|${a}`

  const isLocalLoop = leg.km < 15 && a === b
  const label =
    leg.cityStart && leg.cityEnd
      ? `${leg.cityStart} ⇄ ${leg.cityEnd}`
      : isLocalLoop
        ? `Local Loop (~${Math.round(leg.km)} km)`
        : `${leg.mode === 'FLYING' ? 'Flight' : 'Route'} (${a} ⇄ ${b})`

  return {
    key: `corridor-${leg.mode}-${sorted}`,
    label,
    sourceNote: isLocalLoop
      ? 'Repeated local loop'
      : `${leg.mode === 'FLYING' ? 'Flight' : 'Ground'} corridor`,
    isCuratedHint: false,
  }
}

export function detectRepeatedPatterns(legs: TravelLeg[]): {
  annotatedLegs: TravelLeg[]
  patterns: DetectedPattern[]
} {
  const groups = new Map<
    string,
    Omit<DetectedPattern, 'firstLegId'> & { isCuratedHint: boolean }
  >()

  const annotatedLegs = legs.map((leg) => {
    const info = getPatternBucket(leg)
    const nextLeg = leg.patternKey === info.key ? leg : { ...leg, patternKey: info.key }
    let g = groups.get(info.key)
    if (!g) {
      g = {
        key: info.key,
        label: info.label,
        sourceNote: info.sourceNote,
        legs: [],
        totalKm: 0,
        hasFlights: false,
        isCuratedHint: info.isCuratedHint,
      }
      groups.set(info.key, g)
    }
    g.legs.push(nextLeg)
    g.totalKm += nextLeg.km
    if (nextLeg.mode === 'FLYING') g.hasFlights = true
    return nextLeg
  })

  const patterns: DetectedPattern[] = []
  for (const g of groups.values()) {
    if (g.isCuratedHint || g.legs.length >= 2) {
      patterns.push({
        key: g.key,
        label: g.label,
        sourceNote: g.sourceNote,
        legs: g.legs,
        totalKm: g.totalKm,
        hasFlights: g.hasFlights,
        firstLegId: g.legs[0].id,
      })
    }
  }
  patterns.sort((a, b) => b.legs.length - a.legs.length)
  return { annotatedLegs, patterns }
}

/**
 * Resolve effective visibility for a leg.
 * Priority: Manual override > Distance slider (< minDistanceKm) > Keep 1 > Pattern auto-hide.
 */
export function getLegVisibility(
  leg: TravelLeg,
  patternsMap: Map<string, DetectedPattern>,
  manualOverrides: Record<string, OverrideValue>,
  patternAutoHide: Record<string, boolean>,
  patternKeepOne: Record<string, boolean>,
  threshold: number,
  protectFlights: boolean,
  minDistanceKm = 0,
): LegVisibility {
  const ov = manualOverrides[leg.id]
  if (ov === 'hide') {
    return { shown: false, status: 'manual-hidden', badgeText: 'HIDDEN' }
  }
  if (ov === 'show') {
    const isAutoHiddenPattern =
      (leg.patternKey ? !!patternAutoHide[leg.patternKey] : false) ||
      (minDistanceKm > 0 && leg.km < minDistanceKm)
    return {
      shown: true,
      status: isAutoHiddenPattern ? 'pinned' : 'normal',
      badgeText: isAutoHiddenPattern ? 'PINNED' : '',
    }
  }

  // Min distance slider filter (protects flights if protectFlights is enabled)
  if (minDistanceKm > 0 && leg.km < minDistanceKm) {
    if (!(protectFlights && leg.mode === 'FLYING')) {
      return { shown: false, status: 'auto-hidden', badgeText: `< ${minDistanceKm} km` }
    }
  }

  const pat = leg.patternKey ? patternsMap.get(leg.patternKey) : undefined
  if (pat && patternKeepOne[pat.key]) {
    if (leg.id !== pat.firstLegId) {
      return { shown: false, status: 'keep1-hidden', badgeText: 'KEEP 1' }
    }
    return { shown: true, status: 'normal', badgeText: '' }
  }

  if (pat && patternAutoHide[pat.key]) {
    if (protectFlights && leg.mode === 'FLYING') {
      return { shown: true, status: 'normal', badgeText: '' }
    }
    return { shown: false, status: 'auto-hidden', badgeText: 'AUTO-HIDDEN' }
  }

  if (
    pat &&
    threshold > 0 &&
    pat.legs.length >= threshold &&
    patternAutoHide[pat.key] === undefined
  ) {
    if (protectFlights && leg.mode === 'FLYING') {
      return { shown: true, status: 'normal', badgeText: '' }
    }
    return { shown: false, status: 'auto-hidden', badgeText: 'AUTO-HIDDEN' }
  }

  return { shown: true, status: 'normal', badgeText: '' }
}
