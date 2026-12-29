import { normalizeLng } from './geometry'
import { isValidHudFont } from './hudFonts'
import { isValidMapLayer } from './mapThemes'
import type {
  AspectRatio,
  ColorGradePreset,
  DetectedPattern,
  ExportFps,
  ExportPreset,
  LegVisibility,
  OutroBackdrop,
  OutroStyle,
  OverrideValue,
  PersistedPrefs,
  SpeedKeyframe,
  TravelLeg,
  ZoomKeyframe,
} from './types'

export const STORAGE_KEY = 'travelTimeline_prefs_v3'
export const DEFAULT_TITLE = 'My Travel Timeline'

const VALID_RATIOS = new Set<AspectRatio>(['9:16', '4:5', '1:1', 'full'])
const VALID_EXPORT_PRESETS = new Set<ExportPreset>(['ig-1080', 'edits-2k', 'master-4k'])
const VALID_EXPORT_FPS = new Set<ExportFps>([24, 30, 60, 120])
const VALID_COLOR_GRADES = new Set<ColorGradePreset>(['natural', 'cinematic', 'vibrant', 'film'])
const VALID_OUTRO_STYLES = new Set<OutroStyle>(['constellation', 'blueprint', 'cinematic', 'minimal'])
const VALID_OUTRO_BACKDROPS = new Set<OutroBackdrop>(['map', 'vector', 'black'])
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function sanitizeRecord<T>(
  input: unknown,
  guard: (val: unknown) => val is T,
): Record<string, T> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (UNSAFE_KEYS.has(k)) continue
    if (guard(v)) out[k] = v
  }
  return out
}

function isOverrideValue(val: unknown): val is OverrideValue {
  return val === 'show' || val === 'hide'
}

function isBoolean(val: unknown): val is boolean {
  return typeof val === 'boolean'
}

function isPositiveFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0
}

function sanitizeZoomKeyframes(input: unknown): ZoomKeyframe[] | undefined {
  if (!Array.isArray(input)) return undefined
  const out: ZoomKeyframe[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (
      typeof rec.legId === 'string' &&
      rec.legId.length > 0 &&
      typeof rec.u === 'number' &&
      Number.isFinite(rec.u) &&
      rec.u >= 0 &&
      rec.u <= 1 &&
      typeof rec.zoom === 'number' &&
      Number.isFinite(rec.zoom) &&
      rec.zoom >= 0 &&
      rec.zoom <= 24
    ) {
      out.push({ legId: rec.legId, u: rec.u, zoom: rec.zoom })
    }
  }
  return out
}

function sanitizeSpeedKeyframes(input: unknown): SpeedKeyframe[] | undefined {
  if (!Array.isArray(input)) return undefined
  const out: SpeedKeyframe[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (
      typeof rec.tSec === 'number' &&
      Number.isFinite(rec.tSec) &&
      rec.tSec >= 0 &&
      typeof rec.speed === 'number' &&
      Number.isFinite(rec.speed) &&
      rec.speed >= 0.25 &&
      rec.speed <= 9
    ) {
      out.push({ tSec: rec.tSec, speed: rec.speed })
    }
  }
  return out.sort((a, b) => a.tSec - b.tSec)
}

export function loadPrefs(): Partial<PersistedPrefs> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsedRaw = JSON.parse(raw) as unknown
    if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) return {}
    const parsed = parsedRaw as Partial<PersistedPrefs>
    const out: Partial<PersistedPrefs> = {}

    const manualOverrides = sanitizeRecord(parsed.manualOverrides, isOverrideValue)
    if (manualOverrides) out.manualOverrides = manualOverrides

    const patternAutoHide = sanitizeRecord(parsed.patternAutoHide, isBoolean)
    if (patternAutoHide) out.patternAutoHide = patternAutoHide

    const patternKeepOne = sanitizeRecord(parsed.patternKeepOne, isBoolean)
    if (patternKeepOne) out.patternKeepOne = patternKeepOne

    if (typeof parsed.threshold === 'number' && Number.isFinite(parsed.threshold)) {
      out.threshold = Math.max(0, parsed.threshold)
    }
    if (typeof parsed.protectFlights === 'boolean') out.protectFlights = parsed.protectFlights
    if (
      typeof parsed.minDistanceKm === 'number' &&
      Number.isFinite(parsed.minDistanceKm) &&
      parsed.minDistanceKm >= 0
    ) {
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
    if (parsed.exportPreset && VALID_EXPORT_PRESETS.has(parsed.exportPreset)) {
      out.exportPreset = parsed.exportPreset
    }
    if (typeof parsed.exportFps === 'number' && VALID_EXPORT_FPS.has(parsed.exportFps as ExportFps)) {
      out.exportFps = parsed.exportFps as ExportFps
    }
    if (parsed.colorGrade && VALID_COLOR_GRADES.has(parsed.colorGrade)) {
      out.colorGrade = parsed.colorGrade
    }
    if (parsed.outroStyle && VALID_OUTRO_STYLES.has(parsed.outroStyle)) {
      out.outroStyle = parsed.outroStyle
    }
    if (parsed.outroBackdrop && VALID_OUTRO_BACKDROPS.has(parsed.outroBackdrop)) {
      out.outroBackdrop = parsed.outroBackdrop
    }
    if (isValidHudFont(parsed.hudFont)) out.hudFont = parsed.hudFont
    if (
      typeof parsed.targetDurationSec === 'number' &&
      Number.isFinite(parsed.targetDurationSec) &&
      parsed.targetDurationSec >= 0
    ) {
      out.targetDurationSec = parsed.targetDurationSec
    }

    const legDurationOverrides = sanitizeRecord(
      parsed.legDurationOverrides,
      isPositiveFiniteNumber,
    )
    if (legDurationOverrides) out.legDurationOverrides = legDurationOverrides

    const zoomKeyframes = sanitizeZoomKeyframes(parsed.zoomKeyframes)
    if (zoomKeyframes) out.zoomKeyframes = zoomKeyframes

    const speedKeyframes = sanitizeSpeedKeyframes(parsed.speedKeyframes)
    if (speedKeyframes) out.speedKeyframes = speedKeyframes

    if (typeof parsed.overviewMode === 'boolean') out.overviewMode = parsed.overviewMode
    if (
      typeof parsed.playbackSpeed === 'number' &&
      Number.isFinite(parsed.playbackSpeed) &&
      parsed.playbackSpeed >= 0.25 &&
      parsed.playbackSpeed <= 9
    ) {
      out.playbackSpeed = parsed.playbackSpeed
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

  if (!Array.isArray(leg.coords) || leg.coords.length === 0) {
    return {
      key: `fallback-${leg.id}`,
      label: leg.label || `Route ${leg.id}`,
      sourceNote: 'Missing route coordinates',
      isCuratedHint: false,
    }
  }

  const s = leg.coords[0]
  const e = leg.coords[leg.coords.length - 1]
  // Single consistent grid (~4.4 km) so corridors never jump buckets across a 25 km cliff
  const grid = 25
  const r = (v: number) => (Math.round(v * grid) / grid).toFixed(2)
  const a = `${r(s[0])},${r(normalizeLng(s[1]))}`
  const b = `${r(e[0])},${r(normalizeLng(e[1]))}`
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
  const pat = leg.patternKey ? patternsMap.get(leg.patternKey) : undefined
  const flightProtected = protectFlights && leg.mode === 'FLYING'

  if (ov === 'hide') {
    return { shown: false, status: 'manual-hidden', badgeText: 'HIDDEN' }
  }
  if (ov === 'show') {
    const hiddenByDistance = minDistanceKm > 0 && leg.km < minDistanceKm && !flightProtected
    const hiddenByKeepOne =
      Boolean(pat && patternKeepOne[pat.key] && leg.id !== pat.firstLegId) && !flightProtected
    const hiddenByAutoHide =
      Boolean(pat && patternAutoHide[pat.key]) && !flightProtected
    const hiddenByThreshold =
      Boolean(
        pat &&
          threshold > 0 &&
          pat.legs.length >= threshold &&
          patternAutoHide[pat.key] === undefined,
      ) && !flightProtected
    const isAutoHidden =
      hiddenByDistance || hiddenByKeepOne || hiddenByAutoHide || hiddenByThreshold
    return {
      shown: true,
      status: isAutoHidden ? 'pinned' : 'normal',
      badgeText: isAutoHidden ? 'PINNED' : '',
    }
  }

  // Min distance slider filter (protects flights if protectFlights is enabled)
  if (minDistanceKm > 0 && leg.km < minDistanceKm && !flightProtected) {
    return { shown: false, status: 'auto-hidden', badgeText: `< ${minDistanceKm} km` }
  }

  if (pat && patternKeepOne[pat.key]) {
    if (leg.id !== pat.firstLegId && !flightProtected) {
      return { shown: false, status: 'keep1-hidden', badgeText: 'KEEP 1' }
    }
    return { shown: true, status: 'normal', badgeText: '' }
  }

  if (pat && patternAutoHide[pat.key]) {
    if (flightProtected) {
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
    if (flightProtected) {
      return { shown: true, status: 'normal', badgeText: '' }
    }
    return { shown: false, status: 'auto-hidden', badgeText: 'AUTO-HIDDEN' }
  }

  return { shown: true, status: 'normal', badgeText: '' }
}
