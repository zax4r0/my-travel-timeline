export type TravelMode = 'FLYING' | 'GROUND'
export type MapLayer = 'satellite' | 'dark' | 'vector'
export type AspectRatio = '9:16' | '4:5' | '1:1' | 'full'
export type QuickFilter = 'all' | 'flights' | 'ground' | 'longhaul'
export type ListFilter = 'all' | 'shown' | 'hidden'
export type OverrideValue = 'show' | 'hide'

export type LatLngTuple = [number, number]

export interface TravelLeg {
  id: string
  date: string
  month: string
  label: string
  activityPrefix?: string
  coords: LatLngTuple[]
  km: number
  source: string
  mode: TravelMode
  cityStart?: string
  cityEnd?: string
  color: string
  patternKey?: string
  patternHint?: string
  patternLabel?: string
}

export interface CompiledLeg extends TravelLeg {
  idx: number
  dense: LatLngTuple[]
  cum: Float64Array
  geoLen: number
  /** Pre-computed bounding box [minLat, minLon, maxLat, maxLon] */
  bbox: [number, number, number, number]
  startTime: number
  duration: number
  /** True when duration was explicitly pinned by the user (0.3s - 3.0s) */
  hasCustomDuration?: boolean
  /** Cumulative km of all prior visible legs (for O(1) HUD counter) */
  prevKm: number
}

export interface DetectedPattern {
  key: string
  label: string
  sourceNote: string
  legs: TravelLeg[]
  totalKm: number
  hasFlights: boolean
  firstLegId: string
}

export interface OutroCluster {
  id: string
  title: string
  legs: CompiledLeg[]
  hiddenFlags: boolean[]
  bbox: [number, number, number, number]
  center: LatLngTuple
  totalKm: number
}

export interface SmartSuggestion {
  targetSec: number
  recommendedIds: string[]
  recommendedKm: number
  summary: string
}

export type VisibilityStatus =
  | 'normal'
  | 'auto-hidden'
  | 'manual-hidden'
  | 'keep1-hidden'
  | 'pinned'

export interface LegVisibility {
  shown: boolean
  status: VisibilityStatus
  badgeText: string
}

export interface PersistedPrefs {
  manualOverrides: Record<string, OverrideValue>
  patternAutoHide: Record<string, boolean>
  patternKeepOne: Record<string, boolean>
  threshold: number
  protectFlights: boolean
  minDistanceKm: number
  mapLayer: MapLayer
  aspectRatio: AspectRatio
  targetDurationSec: number
  legDurationOverrides: Record<string, number>
  selectedOutroClusters: string[]
  title: string
}

export interface CameraTarget {
  centerLat: number
  centerLon: number
  zoom: number
}

export interface CanvasHudSnapshot {
  distanceText: string
  monthText: string
  titleText: string
  captionText: string
  captionColor: string
}
