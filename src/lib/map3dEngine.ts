import { clamp } from './camera'
import { MAP_THEME_BY_ID } from './mapThemes'
import { getSourceMaxZoom } from './tileCache'
import type { MapLayer } from './types'

type MapLibreMap = import('maplibre-gl').Map

function buildFreeRasterTiles(mapLayer: MapLayer): { tiles: string[]; maxzoom: number } {
  const src = MAP_THEME_BY_ID[mapLayer]?.tileSource
  const maxzoom = src ? getSourceMaxZoom(src) : 16
  if (src === 'esri-streets') {
    return {
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      ],
      maxzoom,
    }
  }
  if (src === 'esri-natgeo') {
    return {
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}',
      ],
      maxzoom,
    }
  }
  if (src === 'esri-topo') {
    return {
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      ],
      maxzoom,
    }
  }
  if (src === 'esri-ocean') {
    return {
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
      ],
      maxzoom,
    }
  }
  if (src === 'esri-dark-gray') {
    return {
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      ],
      maxzoom,
    }
  }
  if (src === 'esri-light-gray') {
    return {
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      ],
      maxzoom,
    }
  }
  return {
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ],
    maxzoom: getSourceMaxZoom('esri-satellite'),
  }
}

function buildingColorForTheme(mapLayer: MapLayer): import('maplibre-gl').ExpressionSpecification {
  if (mapLayer === 'scifi') {
    return [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 14],
      0,
      '#0c4a6e',
      40,
      '#0891b2',
      120,
      '#22d3ee',
    ]
  }
  if (mapLayer === 'midnight') {
    return [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 14],
      0,
      '#1e3a8a',
      40,
      '#2563eb',
      120,
      '#60a5fa',
    ]
  }
  if (mapLayer === 'light') {
    return [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 14],
      0,
      '#cbd5e1',
      50,
      '#e2e8f0',
      120,
      '#f8fafc',
    ]
  }
  if (
    mapLayer === 'dark' ||
    mapLayer === 'slate' ||
    mapLayer === 'strava' ||
    mapLayer === 'vector'
  ) {
    return [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 14],
      0,
      '#334155',
      50,
      '#64748b',
      120,
      '#94a3b8',
    ]
  }
  if (mapLayer === 'satellite') {
    return [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 14],
      0,
      '#c8bca6',
      45,
      '#e8dcc6',
      120,
      '#fff7ed',
    ]
  }
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['get', 'render_height'], 14],
    0,
    '#94a3b8',
    50,
    '#cbd5e1',
    120,
    '#f1f5f9',
  ]
}

function createFree3DStyle(mapLayer: MapLayer): import('maplibre-gl').StyleSpecification {
  const isDark =
    mapLayer === 'dark' ||
    mapLayer === 'slate' ||
    mapLayer === 'scifi' ||
    mapLayer === 'midnight' ||
    mapLayer === 'strava' ||
    mapLayer === 'vector'
  const isVector = mapLayer === 'vector'
  const raster = buildFreeRasterTiles(mapLayer)
  const layers: import('maplibre-gl').LayerSpecification[] = [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': isVector ? '#070d15' : '#050911' },
    },
  ]
  if (isVector) {
    layers.push(
      {
        id: 'vec-water',
        source: 'openfreemap',
        'source-layer': 'water',
        type: 'fill',
        paint: { 'fill-color': '#0b1826' },
      },
      {
        id: 'vec-land',
        source: 'openfreemap',
        'source-layer': 'landcover',
        type: 'fill',
        paint: { 'fill-color': '#152536', 'fill-opacity': 0.55 },
      },
      {
        id: 'vec-roads',
        source: 'openfreemap',
        'source-layer': 'transportation',
        type: 'line',
        paint: { 'line-color': '#334e68', 'line-width': 0.9 },
      },
    )
  } else {
    layers.push({
      id: 'base-raster',
      type: 'raster',
      source: 'baseRaster',
      paint: {
        'raster-saturation': mapLayer === 'strava' ? -0.45 : mapLayer === 'scifi' ? -0.35 : 0,
        'raster-brightness-max': mapLayer === 'strava' ? 0.8 : 0.96,
      },
    })
  }
  layers.push({
    id: '3d-buildings',
    source: 'openfreemap',
    'source-layer': 'building',
    type: 'fill-extrusion',
    minzoom: 11.0,
    paint: {
      'fill-extrusion-color': buildingColorForTheme(mapLayer),
      'fill-extrusion-height': [
        'coalesce',
        ['get', 'render_height'],
        ['*', ['coalesce', ['get', 'levels'], 4], 3.8],
      ],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        11.0,
        0.0,
        12.2,
        0.78,
        13.6,
        0.94,
      ],
    },
  })

  return {
    version: 8,
    projection: { type: 'globe' },
    sky: {
      'sky-color': isDark ? '#04070f' : '#081222',
      'horizon-color': isDark ? '#0d1829' : '#18304f',
      'atmosphere-blend': 0.72,
    },
    sources: {
      baseRaster: { type: 'raster', tiles: raster.tiles, tileSize: 256, maxzoom: raster.maxzoom },
      terrainDem: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 14,
      },
      openfreemap: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    terrain: { source: 'terrainDem', exaggeration: 1.35 },
    layers,
  }
}

/**
 * 100% Free, Zero-API-Key 3D Globe + 3D Buildings + 3D Mountain Terrain Engine (MapLibre GL JS).
 * Dynamically imported ONLY when user enables 3D Globe mode so startup stays instant,
 * and fails gracefully back to 2D rendering if browser WebGL is disabled.
 */
export class MapLibre3DEngine {
  private map: MapLibreMap | null = null
  private currentLayer: MapLayer = 'satellite'
  private destroyed = false
  private ready = false
  private contextLost = false
  private cleanupListeners: (() => void) | null = null

  public async mount(
    container: HTMLElement,
    mapLayer: MapLayer,
    onFrame?: () => void,
  ): Promise<boolean> {
    this.currentLayer = mapLayer
    try {
      const maplibregl = await import('maplibre-gl')
      if (this.destroyed) return false

      const map = new maplibregl.Map({
        container,
        style: createFree3DStyle(mapLayer),
        center: [20, 24],
        zoom: 1.5,
        pitch: 0,
        bearing: 0,
        interactive: false,
        attributionControl: false,
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
          antialias: true,
        },
      })
      this.map = map
      const canvas = map.getCanvas()
      const onContextLost = () => {
        this.contextLost = true
        this.ready = false
      }
      const onContextRestored = () => {
        this.contextLost = false
        this.ready = true
        onFrame?.()
      }
      canvas?.addEventListener('webglcontextlost', onContextLost, false)
      canvas?.addEventListener('webglcontextrestored', onContextRestored, false)
      this.cleanupListeners = () => {
        canvas?.removeEventListener('webglcontextlost', onContextLost, false)
        canvas?.removeEventListener('webglcontextrestored', onContextRestored, false)
      }
      map.on('render', () => {
        if (!this.destroyed) {
          this.ready = true
          onFrame?.()
        }
      })
      map.on('load', () => {
        if (!this.destroyed) {
          this.ready = true
          try {
            map.resize()
          } catch {}
          onFrame?.()
        }
      })
      map.on('error', () => {
        // Keep rendering gracefully even if optional 3D building/DEM tiles fail
      })
      this.ready = Boolean(map.getCanvas()?.width && map.getCanvas()?.height)
      return true
    } catch {
      this.ready = false
      this.map = null
      return false
    }
  }

  public isReady(): boolean {
    if (!this.map || !this.ready || this.destroyed || this.contextLost) return false
    const c = this.map.getCanvas()
    return Boolean(c && c.width > 0 && c.height > 0)
  }

  public setTheme(mapLayer: MapLayer): void {
    if (!this.map || this.currentLayer === mapLayer) return
    this.currentLayer = mapLayer
    try {
      this.map.setStyle(createFree3DStyle(mapLayer))
    } catch {
      // Ignore transient style swap errors
    }
  }

  public resize(): void {
    try {
      this.map?.resize()
    } catch {
      // Ignore resize before mount
    }
  }

  public syncCamera(
    lat: number,
    lng: number,
    zoom: number,
    pulsePhase: number,
    isOutro: boolean,
  ): void {
    if (!this.map) return
    const mlZoom = clamp(zoom - 1, 0.8, 16.5)
    const pitch = isOutro
      ? 12
      : zoom <= 6
        ? clamp((zoom - 2.5) * 3.5, 0, 14)
        : clamp(14 + (zoom - 6) * 5.2, 14, 56)
    const tBear = clamp((zoom - 10) / 2, 0, 1)
    const smoothBear = tBear * tBear * (3 - 2 * tBear)
    const bearingAmp = 5 + smoothBear * 9
    const bearing = isOutro ? 0 : Math.sin(pulsePhase * 0.25) * bearingAmp

    try {
      this.map.jumpTo({ center: [lng, lat], zoom: mlZoom, pitch, bearing })
    } catch {
      // Ignore before transform ready
    }
  }

  public project(lat: number, lng: number): [number, number] | null {
    if (!this.isReady() || !this.map) return null
    try {
      const p = this.map.project([lng, lat])
      return Number.isFinite(p.x) && Number.isFinite(p.y) ? [p.x, p.y] : null
    } catch {
      return null
    }
  }

  public getCanvas(): HTMLCanvasElement | null {
    return this.isReady() ? (this.map?.getCanvas() ?? null) : null
  }

  public dispose(): void {
    this.destroyed = true
    this.ready = false
    this.contextLost = false
    this.cleanupListeners?.()
    this.cleanupListeners = null
    try {
      this.map?.remove()
    } catch {
      // Ignore cleanup errors
    }
    this.map = null
  }
}
