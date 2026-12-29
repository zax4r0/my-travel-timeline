export type TravelMode = 'FLYING' | 'GROUND'

export type TransportType =
  | 'flight'
  | 'car'
  | 'bus'
  | 'train'
  | 'bike'
  | 'motorcycle'
  | 'ferry'
  | 'walk'
  | 'run'

export type MapLayer =
  | 'satellite'
  | 'natgeo'
  | 'streets'
  | 'ocean'
  | 'strava'
  | 'terrain'
  | 'light'
  | 'dark'
  | 'slate'
  | 'scifi'
  | 'midnight'
  | 'vector'

export type AspectRatio = '9:16' | '4:5' | '1:1' | 'full'
export type ExportPreset = 'ig-1080' | 'edits-2k' | 'master-4k'
export type ExportFps = 24 | 30 | 60 | 120
export type ColorGradePreset = 'natural' | 'cinematic' | 'vibrant' | 'film'
export type OutroStyle = 'constellation' | 'blueprint' | 'cinematic' | 'minimal'
export type OutroBackdrop = 'map' | 'vector' | 'black'
export type HudFontId = 'geist' | 'oswald' | 'syne' | 'space' | 'playfair' | 'mono'
export type QuickFilter = 'all' | 'flights' | 'ground' | 'longhaul'
export type ListFilter = 'all' | 'shown' | 'hidden'
export type OverrideValue = 'show' | 'hide'

export type LatLngTuple = [number, number]

export type WeatherIconKind = 'clear' | 'partly-cloudy' | 'cloudy' | 'rain' | 'snow' | 'storm' | 'fog'
export type SpotCategory = 'landmark' | 'beach' | 'museum' | 'castle' | 'park' | 'viewpoint' | 'spot'

export interface TouristSpot {
  name: string
  category: SpotCategory
  lat: number
  lng: number
}

export interface TripWeather {
  tempC: number
  tempMinC: number
  windKmh: number
  code: number
  condition: string
  icon: WeatherIconKind
  precipMm?: number
  cloudCover?: number
  isDay?: boolean
  localHour?: number
}

export interface TravelLeg {
  id: string
  date: string
  month: string
  startMs?: number
  endMs?: number
  startHour?: number
  label: string
  activityPrefix?: string
  coords: LatLngTuple[]
  km: number
  source: string
  mode: TravelMode
  transport?: TransportType
  cityStart?: string
  cityEnd?: string
  color: string
  patternKey?: string
  patternHint?: string
  patternLabel?: string
  weather?: TripWeather
  spot?: TouristSpot
}

export interface CompiledLeg extends TravelLeg {
  idx: number
  dense: LatLngTuple[]
  cum: Float64Array
  geoLen: number
  bbox: [minLat: number, minLon: number, maxLat: number, maxLon: number]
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
  bbox: [minLat: number, minLon: number, maxLat: number, maxLon: number]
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

export interface ZoomKeyframe {
  legId: string
  /** Normalized progress inside the leg (0..1) so keyframes survive speed/duration changes. */
  u: number
  zoom: number
}

export interface SpeedKeyframe {
  /** Timeline position in seconds (0..totalDuration) where this speed ramp takes effect. */
  tSec: number
  speed: number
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
  exportPreset?: ExportPreset
  exportFps?: ExportFps
  colorGrade?: ColorGradePreset
  outroStyle: OutroStyle
  outroBackdrop: OutroBackdrop
  hudFont: HudFontId
  targetDurationSec: number
  legDurationOverrides: Record<string, number>
  zoomKeyframes?: ZoomKeyframe[]
  speedKeyframes?: SpeedKeyframe[]
  overviewMode?: boolean
  playbackSpeed?: number
  selectedOutroClusters: string[]
  showWeather: boolean
  showTourism: boolean
  view3D: boolean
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
  hudFont?: HudFontId
  weather?: TripWeather | null
  isFlight?: boolean
}
