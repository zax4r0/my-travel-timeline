import { clamp, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { sampleAtProgress } from './geometry'
import type { MapAtmosphereController } from './mapAtmosphere'
import { drawRasterLayer, drawVectorBase } from './mapBaseLayers'
import {
  drawCanvasHudOverlay,
  drawDistanceBadge,
  drawTransportTracker,
  drawVisitedCityLabels,
  inferTransportType,
} from './mapMarkersRenderer'
import { MAP_THEME_BY_ID } from './mapThemes'
import { drawOutroClusterInsets } from './outroRenderer'
import type { RasterTileCache } from './tileCache'
import type {
  CanvasHudSnapshot,
  CompiledLeg,
  LatLngTuple,
  MapLayer,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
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
}

let scratchCoords = new Float32Array(2048)

function ensureScratch(pointCount: number): Float32Array {
  const needed = pointCount * 2
  if (scratchCoords.length < needed) {
    scratchCoords = new Float32Array(Math.max(needed, scratchCoords.length * 2))
  }
  return scratchCoords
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
  ctx.moveTo(buf[0], buf[1])
  for (let i = 1; i < count; i++) {
    ctx.lineTo(buf[i * 2], buf[i * 2 + 1])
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

  const scale = TILE_SIZE * Math.pow(2, camZoom)
  const cx = width * 0.5
  const cy = height * 0.5
  const centerWX = lngToWorldX(camLng, scale)
  const centerWY = latToWorldY(camLat, scale)
  const theme = MAP_THEME_BY_ID[mapLayer] ?? MAP_THEME_BY_ID.satellite

  const skipBase = outroBackdrop === 'black' && finaleAlpha >= 0.999
  if (!skipBase) {
    drawVectorBase(ctx, width, height, camZoom, scale, cx, cy, centerWX, centerWY)
    const drawRaster = theme.tileSource && !(outroBackdrop === 'vector' && finaleAlpha > 0.35)
    if (drawRaster) {
      drawRasterLayer(ctx, theme.tileSource!, tileCache, camZoom, scale, cx, cy, centerWX, centerWY, 1, isFastZooming)
      if (theme.canvasTint) {
        ctx.fillStyle = theme.canvasTint
        ctx.fillRect(0, 0, width, height)
      }
      if (mapLayer === 'satellite' && atmosphere) {
        const [sp, su, au, wi] = atmosphere.current.season
        if (wi > 0.25) { ctx.fillStyle = `rgba(195, 222, 248, ${wi * 0.22})`; ctx.fillRect(0, 0, width, height) }
        else if (au > 0.25) { ctx.fillStyle = `rgba(210, 125, 45, ${au * 0.16})`; ctx.fillRect(0, 0, width, height) }
        else if (sp > 0.35) { ctx.fillStyle = `rgba(52, 180, 110, ${sp * 0.1})`; ctx.fillRect(0, 0, width, height) }
        else if (su > 0.35) { ctx.fillStyle = `rgba(245, 190, 90, ${su * 0.1})`; ctx.fillRect(0, 0, width, height) }
      }
    }
    if (labelsOn && theme.supportsLabelsOverlay && drawRaster && finaleAlpha < 0.5) {
      drawRasterLayer(ctx, 'esri-labels', tileCache, camZoom, scale, cx, cy, centerWX, centerWY, 0.65 * (1 - finaleAlpha), isFastZooming)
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

  const projectSliceToBuffer = (
    dense: LatLngTuple[],
    endIdx: number,
    extraTip: LatLngTuple | null,
  ): { buf: Float32Array; count: number } => {
    const maxPts = Math.min(endIdx + 1, dense.length) + (extraTip ? 1 : 0)
    const buf = ensureScratch(maxPts)
    let count = 0
    for (let i = 0; i <= endIdx && i < dense.length; i++) {
      let lng = dense[i][1]
      while (lng - camLng > 180) lng -= 360
      while (lng - camLng < -180) lng += 360
      const px = cx + (lngToWorldX(lng, scale) - centerWX)
      const py = cy + (latToWorldY(dense[i][0], scale) - centerWY)
      if (Number.isFinite(px) && Number.isFinite(py)) {
        buf[count * 2] = px
        buf[count * 2 + 1] = py
        count++
      }
    }
    if (extraTip) {
      let lng = extraTip[1]
      while (lng - camLng > 180) lng -= 360
      while (lng - camLng < -180) lng += 360
      const px = cx + (lngToWorldX(lng, scale) - centerWX)
      const py = cy + (latToWorldY(extraTip[0], scale) - centerWY)
      if (Number.isFinite(px) && Number.isFinite(py)) {
        buf[count * 2] = px
        buf[count * 2 + 1] = py
        count++
      }
    }
    return { buf, count }
  }

  const completedCount = isFinished ? legs.length : Math.max(0, activeIdx)
  const visited = new Map<string, LatLngTuple>()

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
      if (count >= 2) {
        const spanPx = Math.hypot(buf[(count - 1) * 2] - buf[0], buf[(count - 1) * 2 + 1] - buf[1])
        if (spanPx < 6) {
          ctx.globalAlpha = 0.72 * a
          ctx.fillStyle = col
          ctx.beginPath()
          ctx.arc(buf[0], buf[1], 2.4, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      if (leg.cityEnd && leg.km >= 20 && !visited.has(leg.cityEnd)) {
        visited.set(leg.cityEnd, leg.dense[leg.dense.length - 1])
      }
    }
  }

  for (let i = 0; i < completedCount; i++) {
    const leg = legs[i]
    if (leg.dense.length < 2) continue
    const { buf, count } = projectSliceToBuffer(leg.dense, leg.dense.length - 1, null)
    strokeBuffer(ctx, buf, count, leg.color, 11, 0.14)
    strokeBuffer(ctx, buf, count, leg.color, 5, 0.28)
    strokeBuffer(ctx, buf, count, leg.color, 2.1, 0.72)

    if (i === 0 && leg.cityStart && !visited.has(leg.cityStart)) {
      visited.set(leg.cityStart, leg.dense[0])
    }
    if (leg.cityEnd && leg.km >= 20 && !visited.has(leg.cityEnd)) {
      visited.set(leg.cityEnd, leg.dense[leg.dense.length - 1])
    }
  }

  if (!isFinished && activeIdx >= 0 && activeIdx < legs.length) {
    const leg = legs[activeIdx]
    if (leg.dense.length >= 2) {
      const { lastFullIdx, tip } = sampleAtProgress(leg.dense, leg.cum, leg.geoLen, easedProgress)
      const { buf, count } = projectSliceToBuffer(leg.dense, lastFullIdx, tip)
      strokeBuffer(ctx, buf, count, leg.color, 16, 0.2)
      strokeBuffer(ctx, buf, count, leg.color, 7, 0.42)
      strokeBuffer(ctx, buf, count, '#ffffff', 3.2, 0.98)

      if (count > 0) {
        const tx = buf[(count - 1) * 2]
        const ty = buf[(count - 1) * 2 + 1]
        const pulse = (Math.sin(pulsePhase * 6.2) + 1) * 0.5
        let heading = 0
        for (let back = count - 2; back >= 0; back--) {
          const dx = tx - buf[back * 2]
          const dy = ty - buf[back * 2 + 1]
          if (dx * dx + dy * dy > 4) {
            heading = Math.atan2(dy, dx)
            break
          }
        }
        const transport = inferTransportType(leg)
        drawTransportTracker(ctx, transport, tx, ty, heading, leg.color, pulse)
        drawDistanceBadge(ctx, tx, ty, leg.km, transport === 'flight', width, height)
      }

      if (leg.cityStart && leg.km >= 20 && !visited.has(leg.cityStart)) {
        visited.set(leg.cityStart, leg.dense[0])
      }
      if (easedProgress > 0.85 && leg.cityEnd && leg.km >= 20 && !visited.has(leg.cityEnd)) {
        visited.set(leg.cityEnd, leg.dense[leg.dense.length - 1])
      }
    }
  }

  drawVisitedCityLabels(ctx, visited, camLng, scale, cx, cy, centerWX, centerWY, width, height)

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
    )
  }

  // Composite top odometer & bottom caption onto the canvas itself when recording video
  if (hudOverlay) {
    drawCanvasHudOverlay(ctx, width, height, hudOverlay)
  }

  ctx.globalAlpha = 1
}
