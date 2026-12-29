export type TravelMode = 'FLYING' | 'GROUND'
export type MapLayer = 'satellite' | 'dark' | 'vector'
export type AspectRatio = '9:16' | '4:5' | '1:1' | 'full'
export type OutroStyle = 'constellation' | 'blueprint' | 'cinematic' | 'minimal'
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
  bbox: [number, number, number, number]
  startTime: number
  duration: number
  hasCustomDuration?: boolean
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

export interface PreloadStatus {
  loading: boolean
  loaded: number
  total: number
  ready: boolean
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
  outroStyle: OutroStyle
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
