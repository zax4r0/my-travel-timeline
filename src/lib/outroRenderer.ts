import { clamp, fitBBoxTarget, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { formatKm } from './geometry'
import {
  cardAttachPoint,
  pickDistributedSlots,
  resolveActiveOutroClusters,
  type SlotRect,
} from './outroClusters'
import type { CompiledLeg, OutroCluster, OutroStyle } from './types'

export { detectAllOutroClusters, resolveActiveOutroClusters } from './outroClusters'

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

function drawInsetCard(
  ctx: CanvasRenderingContext2D,
  cluster: OutroCluster,
  style: OutroStyle,
  slot: SlotRect,
  anchorX: number,
  anchorY: number,
  alpha: number,
): void {
  const theme = OUTRO_THEMES[style]
  const { x: cardX, y: cardY, w: cardW, h: cardH } = slot
  const att = cardAttachPoint(slot, anchorX, anchorY)

  ctx.save()

  // Smooth directional Bézier leader connecting nearest card edge to the glowing hub ring
  ctx.globalAlpha = 0.5 * alpha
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
  const fit = fitBBoxTarget(cluster.bbox, innerW * 0.88, innerH * 0.84, 12.2)
  const iScale = TILE_SIZE * Math.pow(2, fit.zoom)
  const icx = cardX + innerW * 0.5
  const icy = cardY + headerH + innerH * 0.5
  const iCenterWX = lngToWorldX(fit.centerLon, iScale)
  const iCenterWY = latToWorldY(fit.centerLat, iScale)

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
    for (let j = 0; j < dense.length; j++) {
      const px = icx + (lngToWorldX(dense[j][1], iScale) - iCenterWX)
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
      const px = icx + (lngToWorldX(pt[1], iScale) - iCenterWX)
      const py = icy + (latToWorldY(pt[0], iScale) - iCenterWY)
      ctx.globalAlpha = 0.88 * alpha
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(px, py, 1.7, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Clean header bar
  ctx.globalAlpha = 0.94 * alpha
  ctx.fillStyle = theme.headerBg
  ctx.fillRect(cardX, cardY, cardW, headerH)
  if (style !== 'minimal') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(cardX, cardY, cardW, 1.5)
  }

  ctx.globalAlpha = 0.98 * alpha
  ctx.font = '700 13px "Geist Variable", -apple-system, sans-serif'
  ctx.fillStyle = '#fafafa'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(cluster.title.toUpperCase(), cardX + 10, cardY + 7.5, cardW - 20)

  ctx.font = '600 11.5px "Geist Mono Variable", ui-monospace, monospace'
  ctx.fillStyle = theme.statColor
  ctx.fillText(
    `${cluster.legs.length} trips · ${formatKm(cluster.totalKm)}`,
    cardX + 10,
    cardY + 24.5,
    cardW - 20,
  )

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
): void {
  if (finaleAlpha <= 0.05 || width < 260 || height < 340) return
  const active = resolveActiveOutroClusters(allClusters, selectedClusterIds)
  if (active.length === 0) return

  // Sample main route points so slot placement strictly avoids overlapping the main arc
  const routePts: Array<[number, number]> = []
  for (let i = 0; i < visibleLegs.length; i++) {
    const dense = visibleLegs[i].dense
    const step = Math.max(1, Math.floor(dense.length / 8))
    for (let j = 0; j < dense.length; j += step) {
      let lng = dense[j][1]
      while (lng - camLng > 180) lng -= 360
      while (lng - camLng < -180) lng += 360
      routePts.push([
        cx + (lngToWorldX(lng, mainScale) - centerWX),
        cy + (latToWorldY(dense[j][0], mainScale) - centerWY),
      ])
    }
  }

  const anchors = active.map((cluster) => {
    let lng = cluster.center[1]
    while (lng - camLng > 180) lng -= 360
    while (lng - camLng < -180) lng += 360
    return {
      cluster,
      ax: cx + (lngToWorldX(lng, mainScale) - centerWX),
      ay: cy + (latToWorldY(cluster.center[0], mainScale) - centerWY),
    }
  })

  const placements = pickDistributedSlots(anchors, routePts, width, height)
  for (const p of placements) {
    drawInsetCard(ctx, p.cluster, outroStyle, p.slot, p.ax, p.ay, finaleAlpha)
  }
}
