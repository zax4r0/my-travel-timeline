import type { MapLayer } from './types'

export type RasterTileSource =
  | 'esri-satellite'
  | 'esri-natgeo'
  | 'esri-topo'
  | 'esri-dark-gray'
  | 'carto-voyager'
  | 'carto-light'
  | 'carto-dark'
  | 'osm-standard'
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
 * 100% Free, Zero-API-Key, CORS-safe Map Theme Catalog.
 * Uses only public no-key tile servers (Esri ArcGIS, CartoDB @2x Retina, OpenStreetMap)
 * plus zero-network built-in vector coastlines so WebGL2 & 2K export always work freely.
 */
export const MAP_THEMES: MapThemeSpec[] = [
  {
    id: 'satellite',
    label: 'Satellite',
    shortLabel: 'Satellite',
    category: 'Real World',
    description: 'Free Esri aerial imagery with live GPU seasons',
    tileSource: 'esri-satellite',
    shaderGrade: 1,
    canvasTint: 'rgba(18, 14, 10, 0.12)',
    supportsLabelsOverlay: true,
  },
  {
    id: 'natgeo',
    label: 'NatGeo Atlas',
    shortLabel: 'NatGeo',
    category: 'Atlas',
    description: 'Free National Geographic parchment & relief world atlas',
    tileSource: 'esri-natgeo',
    shaderGrade: 0,
    canvasTint: 'rgba(10, 12, 16, 0.14)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'streets',
    label: 'Voyager Streets',
    shortLabel: 'Streets',
    category: 'Real World',
    description: 'Crisp Carto @2x Retina clean roads & cities',
    tileSource: 'carto-voyager',
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
  {
    id: 'osm',
    label: 'OpenStreetMap',
    shortLabel: 'OSM',
    category: 'Real World',
    description: 'Detailed open-source roads, rails & landmarks',
    tileSource: 'osm-standard',
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
  {
    id: 'terrain',
    label: 'Relief Topo',
    shortLabel: 'Terrain',
    category: 'Atlas',
    description: 'Free Esri topographic mountain ridges & hydrography',
    tileSource: 'esri-topo',
    shaderGrade: 3,
    canvasTint: 'rgba(10, 16, 20, 0.16)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'strava',
    label: 'Strava Dark',
    shortLabel: 'Strava',
    category: 'Stylized',
    description: 'High-contrast athletic charcoal-slate route canvas',
    tileSource: 'carto-voyager',
    shaderGrade: 2,
    canvasTint: 'rgba(12, 14, 18, 0.42)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'dark',
    label: 'Dark Obsidian',
    shortLabel: 'Dark',
    category: 'Minimal',
    description: 'Carto Dark Matter @2x Retina for vibrant neon lines',
    tileSource: 'carto-dark',
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
  {
    id: 'slate',
    label: 'Clean Dark Slate',
    shortLabel: 'Slate',
    category: 'Minimal',
    description: 'Label-free dark canvas so only your routes & cities show',
    tileSource: 'esri-dark-gray',
    shaderGrade: 0,
    supportsLabelsOverlay: true,
  },
  {
    id: 'light',
    label: 'Light Editorial',
    shortLabel: 'Light',
    category: 'Minimal',
    description: 'Carto Positron @2x Retina clean gallery-light map',
    tileSource: 'carto-light',
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
  {
    id: 'scifi',
    label: 'Sci-Fi Hologram',
    shortLabel: 'Sci-Fi',
    category: 'Stylized',
    description: 'Tactical cyan-teal HUD grid with luminous edge glow',
    tileSource: 'carto-dark',
    shaderGrade: 4,
    canvasTint: 'rgba(6, 48, 66, 0.34)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'midnight',
    label: 'Midnight Blueprint',
    shortLabel: 'Blueprint',
    category: 'Stylized',
    description: 'Deep cobalt architectural blueprint palette',
    tileSource: 'carto-dark',
    shaderGrade: 5,
    canvasTint: 'rgba(14, 24, 68, 0.38)',
    supportsLabelsOverlay: false,
  },
  {
    id: 'vector',
    label: 'Offline Vector',
    shortLabel: 'Vector',
    category: 'Offline',
    description: 'Zero-network built-in coastlines & graticules',
    tileSource: null,
    shaderGrade: 0,
    supportsLabelsOverlay: false,
  },
]

export const MAP_THEME_BY_ID: Record<MapLayer, MapThemeSpec> = Object.fromEntries(
  MAP_THEMES.map((t) => [t.id, t]),
) as Record<MapLayer, MapThemeSpec>

export function isValidMapLayer(v: unknown): v is MapLayer {
  return typeof v === 'string' && v in MAP_THEME_BY_ID
}
