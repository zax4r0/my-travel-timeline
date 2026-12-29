import { clamp, fitBBoxTarget, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { formatKm, mergeBBoxes } from './geometry'
import {
  cardAttachPoint,
  fitInsetCardTarget,
  pickDistributedSlots,
  resolveActiveOutroClusters,
  type SlotRect,
} from './outroClusters'
import { getSourceMaxZoom, type RasterTileCache } from './tileCache'
import type { CompiledLeg, OutroCluster, OutroStyle } from './types'

export { detectAllOutroClusters, resolveActiveOutroClusters } from './outroClusters'

// Cache locked slot assignments by (cluster IDs + viewport size) so outro cards NEVER jump
// or swap quadrants while the finale camera smoothly settles!
let cachedSlotKey = ''
let cachedSlotMap = new Map<string, SlotRect>()

function wrapLngNear(lng: number, ref: number): number {
  if (!Number.isFinite(lng) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((lng - ref + 180) % 360) + 360) % 360) - 180)
}

function traceRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

interface StyleTheme {
  cardBg: string
  border: string
  accent: string
  leader: string
  headerBg: string
  statColor: string
  palette: string[]
}

const OUTRO_THEMES: Record<OutroStyle, StyleTheme> = {
  constellation: {
    cardBg: 'rgba(8, 10, 16, 0.84)',
    border: 'rgba(212, 212, 216, 0.22)',
    accent: '#22d3ee',
    leader: 'rgba(56, 189, 248, 0.52)',
    headerBg: 'rgba(12, 14, 22, 0.9)',
    statColor: '#38bdf8',
    palette: ['#22d3ee', '#e879f9', '#fbbf24', '#34d399', '#818cf8', '#fb7185'],
  },
  blueprint: {
    cardBg: 'rgba(3, 12, 22, 0.86)',
    border: 'rgba(34, 211, 238, 0.45)',
    accent: '#22d3ee',
    leader: 'rgba(34, 211, 238, 0.55)',
    headerBg: 'rgba(4, 18, 32, 0.92)',
    statColor: '#67e8f9',
    palette: ['#22d3ee', '#38bdf8', '#67e8f9', '#a5f3fc', '#0ea5e9'],
  },
  cinematic: {
    cardBg: 'rgba(10, 8, 13, 0.84)',
    border: 'rgba(251, 191, 36, 0.34)',
    accent: '#fbbf24',
    leader: 'rgba(251, 191, 36, 0.48)',
    headerBg: 'rgba(18, 12, 18, 0.9)',
    statColor: '#fde68a',
    palette: ['#fbbf24', '#f472b6', '#fb923c', '#e879f9', '#38bdf8'],
  },
  minimal: {
    cardBg: 'rgba(9, 9, 11, 0.82)',
    border: 'rgba(255, 255, 255, 0.16)',
    accent: '#ffffff',
    leader: 'rgba(255, 255, 255, 0.36)',
    headerBg: 'rgba(9, 9, 11, 0.88)',
    statColor: '#a1a1aa',
    palette: ['#f8fafc', '#22d3ee', '#e879f9', '#fbbf24', '#34d399'],
  },
}

/** Draw real dark-gray streets (`esri-dark-gray`) clipped cleanly inside an outro cluster card. */
function drawInsetGrayStreets(
  ctx: CanvasRenderingContext2D,
  tileCache: RasterTileCache,
  cardX: number,
  plotY: number,
  cardW: number,
  plotH: number,
  zoom: number,
  scale: number,
  icx: number,
  icy: number,
  iCenterWX: number,
  iCenterWY: number,
  alpha: number,
): void {
  const source = 'esri-dark-gray' as const
  const tileZ = clamp(Math.floor(zoom + 0.55), 3, getSourceMaxZoom(source))
  const maxIdx = Math.pow(2, tileZ)
  const tilePx = scale / maxIdx
  const tx0 = Math.floor((iCenterWX + (cardX - icx)) / tilePx)
  const tx1 = Math.floor((iCenterWX + (cardX + cardW - icx)) / tilePx)
  const ty0 = clamp(Math.floor((iCenterWY + (plotY - icy)) / tilePx), 0, maxIdx - 1)
  const ty1 = clamp(Math.floor((iCenterWY + (plotY + plotH - icy)) / tilePx), 0, maxIdx - 1)
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 20) return

  ctx.save()
  ctx.beginPath()
  ctx.rect(cardX, plotY, cardW, plotH)
  ctx.clip()
  ctx.globalAlpha = 0.9 * clamp(alpha, 0, 1)
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const wrappedTx = ((tx % maxIdx) + maxIdx) % maxIdx
      const entry = tileCache.request(source, tileZ, wrappedTx, ty, 12)
      const dx = icx + (tx * tilePx - iCenterWX)
      const dy = icy + (ty * tilePx - iCenterWY)
      const dw = tilePx + 0.75
      const dh = tilePx + 0.75
      if (entry && entry.status === 'loaded' && entry.img.complete && entry.img.naturalWidth > 0) {
        try {
          ctx.drawImage(entry.bitmap ?? entry.img, dx, dy, dw, dh)
        } catch {}
        continue
      }
      for (let dz = 1; tileZ - dz >= 2; dz++) {
        const az = tileZ - dz
        const f = Math.pow(2, dz)
        const aEntry = tileCache.get(
          `${source}/${az}/${Math.floor(wrappedTx / f)}/${Math.floor(ty / f)}`,
        )
        if (
          aEntry &&
          aEntry.status === 'loaded' &&
          aEntry.img.complete &&
          aEntry.img.naturalWidth > 0
        ) {
          const nw = aEntry.img.naturalWidth
          const nh = aEntry.img.naturalHeight
          const sx = clamp(((wrappedTx % f) / f) * nw, 0, nw)
          const sy = clamp(((ty % f) / f) * nh, 0, nh)
          try {
            ctx.drawImage(
              aEntry.bitmap ?? aEntry.img,
              sx,
              sy,
              clamp(nw / f, 1, nw - sx),
              clamp(nh / f, 1, nh - sy),
              dx,
              dy,
              dw,
              dh,
            )
          } catch {}
          break
        }
      }
    }
  }
  // Subtle dark charcoal veil so real gray streets stay clearly readable beneath glowing colored routes
  ctx.globalAlpha = 0.22 * alpha
  ctx.fillStyle = '#070a10'
  ctx.fillRect(cardX, plotY, cardW, plotH)
  ctx.restore()
}

function drawInsetCard(
  ctx: CanvasRenderingContext2D,
  cluster: OutroCluster,
  style: OutroStyle,
  slot: SlotRect,
  anchorX: number,
  anchorY: number,
  alpha: number,
  tileCache?: RasterTileCache,
): void {
  const theme = OUTRO_THEMES[style]
  const safeAlpha = clamp(alpha, 0, 1)
  const { x: cardX, y: cardY, w: cardW, h: cardH } = slot
  const att = cardAttachPoint(slot, anchorX, anchorY)

  ctx.save()

  // Smooth directional Bézier leader connecting nearest card edge to the glowing hub ring
  ctx.globalAlpha = 0.5 * safeAlpha
  ctx.strokeStyle = theme.leader
  ctx.lineWidth = 1.15
  ctx.setLineDash(style === 'minimal' ? [2, 4] : [3, 3])
  const dist = Math.hypot(att.x - anchorX, att.y - anchorY)
  const pull = clamp(dist * 0.42, 24, 110)
  ctx.beginPath()
  ctx.moveTo(anchorX, anchorY)
  ctx.bezierCurveTo(
    anchorX + (att.x - anchorX) * 0.35,
    anchorY + (att.y - anchorY) * 0.35,
    att.x + att.nx * pull,
    att.y + att.ny * pull,
    att.x,
    att.y,
  )
  ctx.stroke()
  ctx.setLineDash([])

  // Glowing anchor ring on main map + small socket dot on card edge
  ctx.globalAlpha = 0.78 * alpha
  ctx.strokeStyle = theme.accent
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.arc(anchorX, anchorY, 7, 0, Math.PI * 2)
  ctx.stroke()

  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.arc(att.x, att.y, 2.2, 0, Math.PI * 2)
  ctx.fill()

  // Card surface + crisp border
  const radius = style === 'blueprint' ? 6 : 12
  ctx.globalAlpha = 0.96 * alpha
  traceRoundRect(ctx, cardX, cardY, cardW, cardH, radius)
  ctx.fillStyle = theme.cardBg
  ctx.fill()
  ctx.strokeStyle = theme.border
  ctx.lineWidth = style === 'blueprint' ? 1.2 : 1
  ctx.stroke()
  ctx.clip()

  const headerH = 44
  const innerW = cardW
  const innerH = cardH - headerH
  // Fit 100% of the cluster bbox inside the actual card plot area with comfortable margin
  const fit = fitInsetCardTarget(cluster.bbox, innerW, innerH, 13.8)
  const iScale = TILE_SIZE * Math.pow(2, fit.zoom)
  const icx = cardX + innerW * 0.5
  const icy = cardY + headerH + innerH * 0.5
  const iCenterWX = lngToWorldX(fit.centerLon, iScale)
  const iCenterWY = latToWorldY(fit.centerLat, iScale)

  if (tileCache) {
    drawInsetGrayStreets(
      ctx,
      tileCache,
      cardX,
      cardY + headerH,
      cardW,
      innerH,
      fit.zoom,
      iScale,
      icx,
      icy,
      iCenterWX,
      iCenterWY,
      alpha,
    )
  }

  // Subtle ambient grid or crosshair
  ctx.globalAlpha = (style === 'blueprint' ? 0.16 : 0.06) * alpha
  ctx.strokeStyle = style === 'blueprint' ? '#22d3ee' : '#a1a1aa'
  ctx.lineWidth = 0.7
  ctx.beginPath()
  if (style === 'blueprint') {
    for (let gx = cardX + 18; gx < cardX + cardW; gx += 18) {
      ctx.moveTo(gx, cardY + headerH)
      ctx.lineTo(gx, cardY + cardH)
    }
    for (let gy = cardY + headerH + 18; gy < cardY + cardH; gy += 18) {
      ctx.moveTo(cardX, gy)
      ctx.lineTo(cardX + cardW, gy)
    }
  } else {
    ctx.moveTo(cardX, icy)
    ctx.lineTo(cardX + cardW, icy)
    ctx.moveTo(icx, cardY + headerH)
    ctx.lineTo(icx, cardY + cardH)
  }
  ctx.stroke()

  // Draw ALL hidden + visible routes in the cluster
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (let i = 0; i < cluster.legs.length; i++) {
    const leg = cluster.legs[i]
    const isHidden = cluster.hiddenFlags[i]
    const dense = leg.dense
    if (dense.length < 2) continue

    const col =
      style === 'blueprint' || leg.color === '#64748b'
        ? theme.palette[i % theme.palette.length]
        : leg.color

    ctx.beginPath()
    let prevLng: number | null = null
    for (let j = 0; j < dense.length; j++) {
      const lng: number =
        prevLng === null
          ? wrapLngNear(dense[j][1], fit.centerLon)
          : wrapLngNear(dense[j][1], prevLng)
      prevLng = lng
      const px = icx + (lngToWorldX(lng, iScale) - iCenterWX)
      const py = icy + (latToWorldY(dense[j][0], iScale) - iCenterWY)
      if (j === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }

    ctx.strokeStyle = col
    ctx.lineWidth = isHidden ? 4.8 : 6.6
    ctx.globalAlpha = (isHidden ? 0.16 : 0.22) * alpha
    ctx.stroke()

    ctx.lineWidth = isHidden ? 2.1 : 2.8
    ctx.globalAlpha = (isHidden ? 0.44 : 0.56) * alpha
    ctx.stroke()

    ctx.lineWidth = isHidden ? 1.15 : 1.5
    ctx.globalAlpha = (isHidden ? 0.88 : 0.98) * alpha
    ctx.stroke()
  }

  // Stop pinpoint dots
  const seen = new Set<string>()
  for (let i = 0; i < cluster.legs.length; i++) {
    const leg = cluster.legs[i]
    for (const pt of [leg.dense[0], leg.dense[leg.dense.length - 1]]) {
      const k = `${pt[0].toFixed(2)},${pt[1].toFixed(2)}`
      if (seen.has(k)) continue
      seen.add(k)
      const lng = wrapLngNear(pt[1], fit.centerLon)
      const px = icx + (lngToWorldX(lng, iScale) - iCenterWX)
      const py = icy + (latToWorldY(pt[0], iScale) - iCenterWY)
      ctx.globalAlpha = 0.88 * safeAlpha
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(px, py, 1.7, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Clean header bar
  ctx.save()
  ctx.globalAlpha = 0.94 * safeAlpha
  ctx.fillStyle = theme.headerBg
  ctx.fillRect(cardX, cardY, cardW, headerH)
  if (style !== 'minimal') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(cardX, cardY, cardW, 1.5)
  }

  const maxTextW = Math.max(10, cardW - 20)
  ctx.globalAlpha = 0.98 * safeAlpha
  ctx.font = '700 13px "Geist Variable", -apple-system, sans-serif'
  ctx.fillStyle = '#fafafa'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(cluster.title.toUpperCase(), cardX + 10, cardY + 7.5, maxTextW)

  const tripCount = cluster.legs.length
  const tripWord = tripCount === 1 ? 'trip' : 'trips'
  ctx.font = '600 11.5px "Geist Mono Variable", ui-monospace, monospace'
  ctx.fillStyle = theme.statColor
  ctx.fillText(
    `${tripCount} ${tripWord} · ${formatKm(cluster.totalKm)}`,
    cardX + 10,
    cardY + 24.5,
    maxTextW,
  )
  ctx.restore()

  ctx.restore()
}

export function drawOutroClusterInsets(
  ctx: CanvasRenderingContext2D,
  allClusters: OutroCluster[],
  selectedClusterIds: string[],
  outroStyle: OutroStyle,
  camLng: number,
  mainScale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
  width: number,
  height: number,
  finaleAlpha: number,
  visibleLegs: CompiledLeg[] = [],
  tileCache?: RasterTileCache,
): void {
  if (finaleAlpha <= 0.05 || width < 260 || height < 340) return
  const active = resolveActiveOutroClusters(allClusters, selectedClusterIds)
  if (active.length === 0) return

  // Compute locked slot layout ONCE using the settled finale camera target so cards NEVER
  // jump or swap corners mid-outro while the camera finishes zooming out!
  const allBoxes = [...visibleLegs.map((l) => l.bbox), ...active.map((c) => c.bbox)]
  const mergedBBox = allBoxes.length > 0 ? mergeBBoxes(allBoxes) : null
  const bboxHash = mergedBBox
    ? `${mergedBBox[0].toFixed(2)},${mergedBBox[1].toFixed(2)},${mergedBBox[2].toFixed(2)},${mergedBBox[3].toFixed(2)}`
    : 'none'
  const clusterSig = active
    .map((c) => `${c.id}:${c.legs.length}:${Math.round(c.totalKm)}`)
    .join(',')
  const slotKey = `${clusterSig}|${Math.round(width)}x${Math.round(height)}|${visibleLegs.length}|${bboxHash}`
  if (slotKey !== cachedSlotKey) {
    const settledFit = mergedBBox
      ? fitBBoxTarget(mergedBBox, width, height, 10.2)
      : { centerLat: 24, centerLon: camLng, zoom: 2.5 }
    const sScale = TILE_SIZE * Math.pow(2, settledFit.zoom)
    const sCx = width * 0.5
    const sCy = height * 0.5
    const sCenterWX = lngToWorldX(settledFit.centerLon, sScale)
    const sCenterWY = latToWorldY(settledFit.centerLat, sScale)

    const settledRoutePts: Array<[number, number]> = []
    for (let i = 0; i < visibleLegs.length; i++) {
      const dense = visibleLegs[i].dense
      const step = Math.max(1, Math.floor(dense.length / 8))
      for (let j = 0; j < dense.length; j += step) {
        const lng = wrapLngNear(dense[j][1], settledFit.centerLon)
        settledRoutePts.push([
          sCx + (lngToWorldX(lng, sScale) - sCenterWX),
          sCy + (latToWorldY(dense[j][0], sScale) - sCenterWY),
        ])
      }
    }

    const settledAnchors = active.map((cluster) => {
      const lng = wrapLngNear(cluster.center[1], settledFit.centerLon)
      return {
        cluster,
        ax: sCx + (lngToWorldX(lng, sScale) - sCenterWX),
        ay: sCy + (latToWorldY(cluster.center[0], sScale) - sCenterWY),
      }
    })

    const solved = pickDistributedSlots(settledAnchors, settledRoutePts, width, height)
    cachedSlotMap = new Map(solved.map((p) => [p.cluster.id, p.slot]))
    cachedSlotKey = slotKey
  }

  // Render each card at its rock-solid locked slot while smoothly connecting to its live anchor
  for (const cluster of active) {
    const slot = cachedSlotMap.get(cluster.id)
    if (!slot) continue
    const lng = wrapLngNear(cluster.center[1], camLng)
    const ax = cx + (lngToWorldX(lng, mainScale) - centerWX)
    const ay = cy + (latToWorldY(cluster.center[0], mainScale) - centerWY)
    drawInsetCard(ctx, cluster, outroStyle, slot, ax, ay, finaleAlpha, tileCache)
  }
}
