import { clamp, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { COLOR_GRADE_BY_ID } from './colorGrading'
import { sampleAtProgress } from './geometry'
import type { MapAtmosphereController } from './mapAtmosphere'
import { drawRasterLayer, drawVectorBase } from './mapBaseLayers'
import {
  drawCanvasHudOverlay,
  drawDistanceBadge,
  drawTransportTracker,
  drawVisitedCityLabels,
  getHudTopMargin,
  inferTransportType,
} from './mapMarkersRenderer'
import { MAP_THEME_BY_ID } from './mapThemes'
import { drawMonumentBuildings2D } from './monumentBuildings'
import { drawOutroClusterInsets } from './outroRenderer'
import type { RasterTileCache } from './tileCache'
import { drawTouristSpotMarkers } from './tourismDetector'
import type {
  CanvasHudSnapshot,
  ColorGradePreset,
  CompiledLeg,
  LatLngTuple,
  MapLayer,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
  TouristSpot,
} from './types'

export interface NativeRenderParams {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
  dpr: number
  camLat: number
  camLng: number
  camZoom: number
  isFastZooming?: boolean
  mapLayer: MapLayer
  labelsOn: boolean
  tileCache: RasterTileCache
  legs: CompiledLeg[]
  hiddenLegs?: CompiledLeg[]
  outroClusters?: OutroCluster[]
  selectedOutroClusters?: string[]
  outroStyle?: OutroStyle
  outroBackdrop?: OutroBackdrop
  activeIdx: number
  easedProgress: number
  isFinished: boolean
  finaleAlpha?: number
  pulsePhase: number
  hudOverlay?: CanvasHudSnapshot | null
  atmosphere?: MapAtmosphereController
  showTourism?: boolean
  colorGrade?: ColorGradePreset
  /** Optional 3D Globe background canvas + projection callback when MapLibre 3D mode is active. */
  bgCanvas3D?: HTMLCanvasElement | null
  project3D?: ((lat: number, lng: number) => [number, number] | null) | null
}

let scratchCoords = new Float32Array(2048)

function ensureScratch(pointCount: number): Float32Array {
  const needed = pointCount * 2
  if (scratchCoords.length < needed) {
    scratchCoords = new Float32Array(Math.max(needed, scratchCoords.length * 2))
  }
  return scratchCoords
}

function wrapLngNear(lng: number, ref: number): number {
  if (!Number.isFinite(lng) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((lng - ref + 180) % 360) + 360) % 360) - 180)
}

function strokeBuffer(
  ctx: CanvasRenderingContext2D,
  buf: Float32Array,
  count: number,
  color: string,
  lineWidth: number,
  alpha: number,
): void {
  if (count < 2) return
  ctx.beginPath()
  let penDown = false
  for (let i = 0; i < count; i++) {
    const x = buf[i * 2]
    const y = buf[i * 2 + 1]
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      penDown = false
      continue
    }
    if (!penDown) {
      ctx.moveTo(x, y)
      penDown = true
    } else {
      ctx.lineTo(x, y)
    }
  }
  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth
  ctx.globalAlpha = alpha
  ctx.stroke()
}

/**
 * Pure 120 FPS HiDPI 2D canvas frame renderer.
 * Supports vector/raster layers, real roads, elevated flight arcs with heading-aligned
 * airplane, 3-second pure-black 3-cluster finale outro, and direct HUD compositing during video export.
 */
export function renderNativeMapFrame(params: NativeRenderParams): void {
  const {
    ctx,
    width,
    height,
    dpr,
    camLat,
    camLng,
    camZoom,
    isFastZooming = false,
    mapLayer,
    labelsOn,
    tileCache,
    legs,
    hiddenLegs = [],
    outroClusters = [],
    selectedOutroClusters = [],
    outroStyle = 'constellation',
    outroBackdrop = 'map',
    activeIdx,
    easedProgress,
    isFinished,
    finaleAlpha = 0,
    pulsePhase,
    hudOverlay = null,
    atmosphere,
    showTourism = true,
    bgCanvas3D = null,
    project3D = null,
  } = params

  if (width <= 0 || height <= 0) return

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.setLineDash([])
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  ctx.shadowBlur = 0

  const scale = TILE_SIZE * 2 ** camZoom
  const cx = width * 0.5
  const cy = height * 0.5
  const centerWX = lngToWorldX(camLng, scale)
  const centerWY = latToWorldY(camLat, scale)
  const theme = MAP_THEME_BY_ID[mapLayer] ?? MAP_THEME_BY_ID.satellite

  let using3D = false
  const skipBase = outroBackdrop === 'black' && finaleAlpha >= 0.999
  if (skipBase) {
    if (finaleAlpha < 1) {
      ctx.clearRect(0, 0, width, height)
    }
  } else {
    const gradeFilter = COLOR_GRADE_BY_ID[params.colorGrade ?? 'natural']?.cssFilter ?? 'none'
    if (bgCanvas3D && bgCanvas3D.width > 0 && bgCanvas3D.height > 0 && project3D) {
      // Composite live 3D Globe + 3D Buildings + 3D Mountains directly onto the export canvas!
      try {
        ctx.drawImage(bgCanvas3D, 0, 0, width, height)
        using3D = true
      } catch {
        drawVectorBase(ctx, width, height, camZoom, scale, cx, cy, centerWX, centerWY)
      }
      if (using3D && atmosphere) {
        const [sp, su, au, wi] = atmosphere.current.season
        if (wi > 0.25) {
          ctx.fillStyle = `rgba(195, 222, 248, ${wi * 0.16})`
          ctx.fillRect(0, 0, width, height)
        } else if (au > 0.25) {
          ctx.fillStyle = `rgba(210, 125, 45, ${au * 0.12})`
          ctx.fillRect(0, 0, width, height)
        } else if (sp > 0.35) {
          ctx.fillStyle = `rgba(52, 180, 110, ${sp * 0.08})`
          ctx.fillRect(0, 0, width, height)
        } else if (su > 0.35) {
          ctx.fillStyle = `rgba(245, 190, 90, ${su * 0.08})`
          ctx.fillRect(0, 0, width, height)
        }
        if (atmosphere.current.goldenHour > 0.2) {
          ctx.fillStyle = `rgba(251, 146, 60, ${atmosphere.current.goldenHour * 0.12})`
          ctx.fillRect(0, 0, width, height)
        }
        if (atmosphere.current.daylight < 0.7) {
          ctx.fillStyle = `rgba(6, 12, 28, ${clamp((0.7 - atmosphere.current.daylight) / 0.5, 0, 0.56)})`
          ctx.fillRect(0, 0, width, height)
        }
      }
    } else {
      drawVectorBase(ctx, width, height, camZoom, scale, cx, cy, centerWX, centerWY)
      const drawRaster = Boolean(
        theme.tileSource && !(outroBackdrop === 'vector' && finaleAlpha > 0.35),
      )
      if (drawRaster && theme.tileSource) {
        drawRasterLayer(
          ctx,
          theme.tileSource,
          tileCache,
          camZoom,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
          1,
          isFastZooming,
          dpr,
        )
        if (theme.canvasTint) {
          ctx.fillStyle = theme.canvasTint
          ctx.fillRect(0, 0, width, height)
        }
      }
      // Subtle color-grade overlay tint for 2D fallback (zero expensive per-tile ctx.filter pass!)
      if (gradeFilter !== 'none') {
        if (params.colorGrade === 'film') {
          ctx.fillStyle = 'rgba(245, 208, 150, 0.06)'
          ctx.fillRect(0, 0, width, height)
        } else if (params.colorGrade === 'vibrant') {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
          ctx.fillRect(0, 0, width, height)
        }
      }
      // Universal seasonal tint, storm wetness & exact-UTC day/golden-hour/night illumination for EVERY map type!
      if (atmosphere) {
        const [sp, su, au, wi] = atmosphere.current.season
        if (wi > 0.25) {
          ctx.fillStyle = `rgba(195, 222, 248, ${wi * 0.18})`
          ctx.fillRect(0, 0, width, height)
        } else if (au > 0.25) {
          ctx.fillStyle = `rgba(210, 125, 45, ${au * 0.14})`
          ctx.fillRect(0, 0, width, height)
        } else if (sp > 0.35) {
          ctx.fillStyle = `rgba(52, 180, 110, ${sp * 0.08})`
          ctx.fillRect(0, 0, width, height)
        } else if (su > 0.35) {
          ctx.fillStyle = `rgba(245, 190, 90, ${su * 0.08})`
          ctx.fillRect(0, 0, width, height)
        }
        if (atmosphere.current.wetness > 0.08) {
          ctx.fillStyle = `rgba(15, 23, 42, ${atmosphere.current.wetness * 0.22})`
          ctx.fillRect(0, 0, width, height)
        }
        if (atmosphere.current.goldenHour > 0.2) {
          ctx.fillStyle = `rgba(251, 146, 60, ${atmosphere.current.goldenHour * 0.13})`
          ctx.fillRect(0, 0, width, height)
        }
        if (atmosphere.current.daylight < 0.7) {
          ctx.fillStyle = `rgba(6, 12, 28, ${clamp((0.7 - atmosphere.current.daylight) / 0.5, 0, 0.56)})`
          ctx.fillRect(0, 0, width, height)
        }
      }
      if (labelsOn && theme.supportsLabelsOverlay && drawRaster && finaleAlpha < 0.5) {
        drawRasterLayer(
          ctx,
          'esri-labels',
          tileCache,
          camZoom,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
          0.65 * (1 - finaleAlpha),
          isFastZooming,
          dpr,
        )
      }
      if (finaleAlpha < 0.45) {
        drawMonumentBuildings2D(
          ctx,
          camLat,
          camLng,
          camZoom,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
          width,
          height,
          mapLayer,
          1 - finaleAlpha,
        )
      }
    }
    if (atmosphere && finaleAlpha < 0.9) {
      atmosphere.drawOverlay(ctx, width, height, 1 - finaleAlpha)
    }
  }

  if (finaleAlpha > 0) {
    const a = clamp(finaleAlpha, 0, 1)
    if (outroBackdrop === 'black') {
      ctx.globalAlpha = a
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, width, height)
    } else {
      ctx.globalAlpha = a * (outroBackdrop === 'vector' ? 0.44 : 0.62)
      ctx.fillStyle = '#04070d'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.globalAlpha = 1
  }

  if (legs.length === 0 && (finaleAlpha <= 0 || hiddenLegs.length === 0)) {
    if (hudOverlay) drawCanvasHudOverlay(ctx, width, height, hudOverlay)
    return
  }

  const activeProject3D = using3D && project3D ? project3D : null

  const projectSliceToBuffer = (
    dense: LatLngTuple[],
    endIdx: number,
    extraTip: LatLngTuple | null,
  ): { buf: Float32Array; count: number } => {
    const maxPts = Math.min(endIdx + 1, dense.length) + (extraTip ? 1 : 0)
    const buf = ensureScratch(maxPts)
    let count = 0
    let prevLng: number | null = null
    const pushProj = (pt: LatLngTuple) => {
      if (activeProject3D) {
        const p = activeProject3D(pt[0], pt[1])
        if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
          buf[count * 2] = p[0]
          buf[count * 2 + 1] = p[1]
        } else {
          buf[count * 2] = NaN
          buf[count * 2 + 1] = NaN
        }
        count++
        return
      }
      const lng = prevLng === null ? wrapLngNear(pt[1], camLng) : wrapLngNear(pt[1], prevLng)
      prevLng = lng
      const px = cx + (lngToWorldX(lng, scale) - centerWX)
      const py = cy + (latToWorldY(pt[0], scale) - centerWY)
      if (Number.isFinite(px) && Number.isFinite(py)) {
        buf[count * 2] = px
        buf[count * 2 + 1] = py
      } else {
        buf[count * 2] = NaN
        buf[count * 2 + 1] = NaN
      }
      count++
    }
    for (let i = 0; i <= endIdx && i < dense.length; i++) pushProj(dense[i])
    if (extraTip) pushProj(extraTip)
    return { buf, count }
  }

  const completedCount = isFinished ? legs.length : Math.max(0, activeIdx)
  const visited = new Map<string, { coord: LatLngTuple; weight: number }>()
  const spotsMap = new Map<string, TouristSpot>()
  const addCity = (name: string | undefined, coord: LatLngTuple, weight: number) => {
    if (!name || name.includes('°')) return
    const existing = visited.get(name)
    if (existing) existing.weight += weight
    else visited.set(name, { coord, weight })
  }

  if (isFinished && finaleAlpha > 0 && hiddenLegs.length > 0) {
    const a = clamp(finaleAlpha, 0, 1)
    for (let i = 0; i < hiddenLegs.length; i++) {
      const leg = hiddenLegs[i]
      if (leg.dense.length < 2) continue
      const { buf, count } = projectSliceToBuffer(leg.dense, leg.dense.length - 1, null)
      const col = leg.color === '#64748b' ? '#38bdf8' : leg.color
      strokeBuffer(ctx, buf, count, col, 10, 0.18 * a)
      strokeBuffer(ctx, buf, count, col, 4.4, 0.42 * a)
      strokeBuffer(ctx, buf, count, col, 1.8, 0.85 * a)
      if (count >= 2 && Number.isFinite(buf[0]) && Number.isFinite(buf[(count - 1) * 2])) {
        const spanPx = Math.hypot(buf[(count - 1) * 2] - buf[0], buf[(count - 1) * 2 + 1] - buf[1])
        if (spanPx < 6) {
          ctx.globalAlpha = 0.72 * a
          ctx.fillStyle = col
          ctx.beginPath()
          ctx.arc(buf[0], buf[1], 2.4, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      if (leg.km >= 15) addCity(leg.cityEnd, leg.dense[leg.dense.length - 1], 1)
    }
  }

  for (let i = 0; i < completedCount; i++) {
    const leg = legs[i]
    if (leg.dense.length < 2) continue
    const { buf, count } = projectSliceToBuffer(leg.dense, leg.dense.length - 1, null)
    strokeBuffer(ctx, buf, count, leg.color, 11, 0.14)
    strokeBuffer(ctx, buf, count, leg.color, 5, 0.28)
    strokeBuffer(ctx, buf, count, leg.color, 2.1, 0.72)

    const w = leg.mode === 'FLYING' ? 5 : Math.min(4, 1 + leg.km / 100)
    addCity(leg.cityStart, leg.dense[0], w)
    addCity(leg.cityEnd, leg.dense[leg.dense.length - 1], w + 0.5)
    if (leg.spot && !spotsMap.has(leg.spot.name)) spotsMap.set(leg.spot.name, leg.spot)
  }

  if (!isFinished && activeIdx >= 0 && activeIdx < legs.length) {
    const leg = legs[activeIdx]
    if (leg.dense.length >= 2) {
      const { lastFullIdx, tip } = sampleAtProgress(leg.dense, leg.cum, leg.geoLen, easedProgress)
      const { buf, count } = projectSliceToBuffer(leg.dense, lastFullIdx, tip)
      strokeBuffer(ctx, buf, count, leg.color, 16, 0.2)
      strokeBuffer(ctx, buf, count, leg.color, 7, 0.42)
      strokeBuffer(ctx, buf, count, '#ffffff', 3.2, 0.98)

      let tipIdx = -1
      for (let i = count - 1; i >= 0; i--) {
        if (Number.isFinite(buf[i * 2]) && Number.isFinite(buf[i * 2 + 1])) {
          tipIdx = i
          break
        }
      }
      if (tipIdx >= 0) {
        const tx = buf[tipIdx * 2]
        const ty = buf[tipIdx * 2 + 1]
        const pulse = (Math.sin(pulsePhase * 6.2) + 1) * 0.5
        let heading = 0
        for (let back = tipIdx - 1; back >= 0; back--) {
          const bx = buf[back * 2]
          const by = buf[back * 2 + 1]
          if (!Number.isFinite(bx) || !Number.isFinite(by)) continue
          const dx = tx - bx
          const dy = ty - by
          if (dx * dx + dy * dy > 4) {
            heading = Math.atan2(dy, dx)
            break
          }
        }
        const transport = inferTransportType(leg)
        drawTransportTracker(ctx, transport, tx, ty, heading, leg.color, pulse)
        drawDistanceBadge(ctx, tx, ty, leg.km, transport === 'flight', width, height)
      }

      addCity(leg.cityStart, leg.dense[0], 6)
      if (easedProgress > 0.72) {
        addCity(leg.cityEnd, leg.dense[leg.dense.length - 1], 8)
        if (leg.spot && !spotsMap.has(leg.spot.name)) spotsMap.set(leg.spot.name, leg.spot)
      }
    }
  }

  drawVisitedCityLabels(
    ctx,
    visited,
    camLng,
    scale,
    cx,
    cy,
    centerWX,
    centerWY,
    width,
    height,
    activeProject3D,
    getHudTopMargin(height, hudOverlay),
  )
  if (showTourism && spotsMap.size > 0 && finaleAlpha < 0.4) {
    drawTouristSpotMarkers(
      ctx,
      Array.from(spotsMap.values()),
      camLng,
      scale,
      cx,
      cy,
      centerWX,
      centerWY,
      width,
      height,
      activeProject3D,
    )
  }

  if (isFinished && finaleAlpha > 0.05) {
    drawOutroClusterInsets(
      ctx,
      outroClusters,
      selectedOutroClusters,
      outroStyle,
      camLng,
      scale,
      cx,
      cy,
      centerWX,
      centerWY,
      width,
      height,
      finaleAlpha,
      legs,
      tileCache,
    )
  }

  // Composite top odometer & bottom caption onto the canvas itself when recording video
  if (hudOverlay) {
    drawCanvasHudOverlay(ctx, width, height, hudOverlay)
  }

  ctx.globalAlpha = 1
}
