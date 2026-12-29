import type { MapLayer } from './types'

export type RasterTileSource =
  | 'esri-satellite'
  | 'esri-streets'
  | 'esri-natgeo'
  | 'esri-topo'
  | 'esri-ocean'
  | 'esri-dark-gray'
  | 'esri-light-gray'
  | 'esri-labels'

export interface MapThemeSpec {
  id: MapLayer
  label: string
  shortLabel: string
  category: 'Real World' | 'Atlas' | 'Minimal' | 'Stylized' | 'Offline'
  description: string
  tileSource: RasterTileSource | null
  /** WebGL shader grading mode ID passed as `u_gradeMode` for 0-overhead 120 FPS styling. */
  shaderGrade: number
  /** Fallback CSS overlay color for 2D canvas mode. */
  canvasTint?: string
  supportsLabelsOverlay: boolean
}

/**
 * 100% Verified Free, Zero-API-Key, CORS-safe (`Access-Control-Allow-Origin: *`) Map Theme Catalog.
 * Uses ONLY verified keyless Esri ArcGIS public tiles + built-in offline vector coastlines.
 * (CartoDB and tile.openstreetmap.org were removed because they return API-key / 403 block tiles.)
 */
export const MAP_THEMES: MapThemeSpec[] = [
  {
    id: 'satellite',
    label: 'Satellite',
    shortLabel: 'Satellite',
    category: 'Real World',
    description: 'Keyless Esri aerial imagery with live GPU seasons & day/night',
    tileSource: 'esri-satellite',
    shaderGrade: 1,
    canvasTint: 'rgba(18, 14, 10, 0.12)',
    supportsLabelsOverlay: true,
  },
  {
    id: 'streets',
    label: 'World Streets',
    shortLabel: 'Streets',
    category: 'Real World',
    description: 'Keyless Esri detailed roads, building footprints & cities',
    tileSource: 'esri-streets',
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
  {
    id: 'terrain',
    label: 'Relief Topo',
    shortLabel: 'Terrain',
    category: 'Atlas',
    description: 'Keyless Esri topographic ridges, trails, rails & parks',
    tileSource: 'esri-topo',
    shaderGrade: 3,
    canvasTint: 'rgba(10, 16, 20, 0.16)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'natgeo',
    label: 'NatGeo Atlas',
    shortLabel: 'NatGeo',
    category: 'Atlas',
    description: 'Keyless National Geographic parchment & shaded relief atlas',
    tileSource: 'esri-natgeo',
    shaderGrade: 0,
    canvasTint: 'rgba(10, 12, 16, 0.14)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'ocean',
    label: 'Ocean Atlas',
    shortLabel: 'Ocean',
    category: 'Atlas',
    description: 'Keyless bathymetric seafloor ridges & coastal atlas',
    tileSource: 'esri-ocean',
    shaderGrade: 0,
    canvasTint: 'rgba(8, 14, 22, 0.12)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'strava',
    label: 'Athletic Dark',
    shortLabel: 'Athletic',
    category: 'Stylized',
    description: 'Strava-inspired GPU charcoal style on free Esri tiles (no Strava API)',
    tileSource: 'esri-dark-gray',
    shaderGrade: 2,
    canvasTint: 'rgba(12, 14, 18, 0.34)',
    supportsLabelsOverlay: true,
  },
  {
    id: 'dark',
    label: 'Dark Obsidian',
    shortLabel: 'Dark',
    category: 'Minimal',
    description: 'Keyless Esri charcoal dark-mode streets for vibrant neon trails',
    tileSource: 'esri-dark-gray',
    shaderGrade: 0,
    supportsLabelsOverlay: true,
  },
  {
    id: 'slate',
    label: 'Clean Dark Slate',
    shortLabel: 'Slate',
    category: 'Minimal',
    description: 'Minimalist dark slate canvas so only your routes & pins pop',
    tileSource: 'esri-dark-gray',
    shaderGrade: 3,
    canvasTint: 'rgba(8, 11, 16, 0.24)',
    supportsLabelsOverlay: true,
  },
  {
    id: 'light',
    label: 'Light Editorial',
    shortLabel: 'Light',
    category: 'Minimal',
    description: 'Keyless Esri gallery-light minimalist streets & buildings',
    tileSource: 'esri-light-gray',
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
  {
    id: 'scifi',
    label: 'Sci-Fi Hologram',
    shortLabel: 'Sci-Fi',
    category: 'Stylized',
    description: 'Tactical cyan-teal GPU HUD grid on keyless dark tiles',
    tileSource: 'esri-dark-gray',
    shaderGrade: 4,
    canvasTint: 'rgba(6, 48, 66, 0.34)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'midnight',
    label: 'Midnight Blueprint',
    shortLabel: 'Blueprint',
    category: 'Stylized',
    description: 'Deep cobalt architectural GPU blueprint on keyless dark tiles',
    tileSource: 'esri-dark-gray',
    shaderGrade: 5,
    canvasTint: 'rgba(14, 24, 68, 0.38)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'vector',
    label: 'Offline Vector',
    shortLabel: 'Vector',
    category: 'Offline',
    description: '100% offline built-in coastlines & graticules (zero network)',
    tileSource: null,
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
]

export const MAP_THEME_BY_ID: Record<MapLayer, MapThemeSpec> = Object.fromEntries(
  MAP_THEMES.map((t) => [t.id, t]),
) as Record<MapLayer, MapThemeSpec>

export function isValidMapLayer(v: unknown): v is MapLayer {
  return typeof v === 'string' && Object.hasOwn(MAP_THEME_BY_ID, v)
}
