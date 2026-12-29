import { clamp, fitBBoxTarget, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { formatKm } from './geometry'
import { resolveActiveOutroClusters } from './outroClusters'
import type { OutroCluster, OutroStyle } from './types'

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
    cardBg: '#050810',
    border: 'rgba(56, 189, 248, 0.28)',
    accent: '#22d3ee',
    leader: 'rgba(56, 189, 248, 0.42)',
    headerBg: 'rgba(8, 13, 24, 0.92)',
    statColor: '#38bdf8',
    palette: ['#22d3ee', '#e879f9', '#fbbf24', '#34d399', '#818cf8', '#fb7185'],
  },
  blueprint: {
    cardBg: '#030b14',
    border: 'rgba(34, 211, 238, 0.45)',
    accent: '#22d3ee',
    leader: 'rgba(34, 211, 238, 0.5)',
    headerBg: 'rgba(4, 18, 30, 0.94)',
    statColor: '#67e8f9',
    palette: ['#22d3ee', '#38bdf8', '#67e8f9', '#a5f3fc', '#0ea5e9'],
  },
  cinematic: {
    cardBg: '#09070b',
    border: 'rgba(251, 191, 36, 0.34)',
    accent: '#fbbf24',
    leader: 'rgba(251, 191, 36, 0.4)',
    headerBg: 'rgba(18, 12, 16, 0.92)',
    statColor: '#fde68a',
    palette: ['#fbbf24', '#f472b6', '#fb923c', '#e879f9', '#38bdf8'],
  },
  minimal: {
    cardBg: '#020204',
    border: 'rgba(255, 255, 255, 0.1)',
    accent: '#ffffff',
    leader: 'rgba(255, 255, 255, 0.24)',
    headerBg: 'rgba(0, 0, 0, 0.65)',
    statColor: '#94a3b8',
    palette: ['#f8fafc', '#22d3ee', '#e879f9', '#fbbf24', '#34d399'],
  },
}

function drawInsetCard(
  ctx: CanvasRenderingContext2D,
  cluster: OutroCluster,
  style: OutroStyle,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
  anchorX: number,
  anchorY: number,
  alpha: number,
): void {
  const theme = OUTRO_THEMES[style]
  const topMidX = cardX + cardW * 0.5

  ctx.save()

  // Graceful curved Bézier leader thread connecting anchor down to card top
  ctx.globalAlpha = 0.48 * alpha
  ctx.strokeStyle = theme.leader
  ctx.lineWidth = 1.1
  ctx.setLineDash(style === 'minimal' ? [2, 4] : [3, 3])
  ctx.beginPath()
  ctx.moveTo(anchorX, anchorY)
  const midY = (anchorY + cardY) * 0.5
  ctx.bezierCurveTo(anchorX, midY, topMidX, midY, topMidX, cardY)
  ctx.stroke()
  ctx.setLineDash([])

  // Glowing anchor ring on main map
  ctx.globalAlpha = 0.72 * alpha
  ctx.strokeStyle = theme.accent
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.arc(anchorX, anchorY, 7.5, 0, Math.PI * 2)
  ctx.stroke()

  // Card surface + border
  const radius = style === 'blueprint' ? 6 : 13
  ctx.globalAlpha = 0.96 * alpha
  traceRoundRect(ctx, cardX, cardY, cardW, cardH, radius)
  ctx.fillStyle = theme.cardBg
  ctx.fill()
  if (style !== 'minimal') {
    ctx.strokeStyle = theme.border
    ctx.lineWidth = style === 'blueprint' ? 1.2 : 1
    ctx.stroke()
  }
  ctx.clip()

  const headerH = 28
  const innerW = cardW
  const innerH = cardH - headerH
  const fit = fitBBoxTarget(cluster.bbox, innerW * 0.9, innerH * 0.85, 12.2)
  const iScale = TILE_SIZE * Math.pow(2, fit.zoom)
  const icx = cardX + innerW * 0.5
  const icy = cardY + headerH + innerH * 0.5
  const iCenterWX = lngToWorldX(fit.centerLon, iScale)
  const iCenterWY = latToWorldY(fit.centerLat, iScale)

  // Soft ambient backlight inside Constellation & Cinematic cards
  if (style === 'constellation' || style === 'cinematic') {
    const aura = ctx.createRadialGradient(icx, icy, 4, icx, icy, Math.max(innerW, innerH) * 0.65)
    aura.addColorStop(
      0,
      style === 'cinematic' ? 'rgba(251, 191, 36, 0.09)' : 'rgba(34, 211, 238, 0.09)',
    )
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.globalAlpha = alpha
    ctx.fillStyle = aura
    ctx.fillRect(cardX, cardY + headerH, innerW, innerH)
  }

  // Blueprint grid or subtle crosshair
  ctx.globalAlpha = (style === 'blueprint' ? 0.16 : 0.07) * alpha
  ctx.strokeStyle = style === 'blueprint' ? '#22d3ee' : '#94a3b8'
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

  // Draw ALL hidden + visible routes in the cluster at crisp readable scale
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (let i = 0; i < cluster.legs.length; i++) {
    const leg = cluster.legs[i]
    const isHidden = cluster.hiddenFlags[i]
    const dense = leg.dense
    if (dense.length < 2) continue

    const col =
      style === 'blueprint'
        ? theme.palette[i % theme.palette.length]
        : leg.color === '#64748b'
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
    ctx.lineWidth = isHidden ? 5.2 : 7.2
    ctx.globalAlpha = (isHidden ? 0.16 : 0.22) * alpha
    ctx.stroke()

    ctx.lineWidth = isHidden ? 2.2 : 3.0
    ctx.globalAlpha = (isHidden ? 0.44 : 0.54) * alpha
    ctx.stroke()

    ctx.lineWidth = isHidden ? 1.15 : 1.6
    ctx.globalAlpha = (isHidden ? 0.88 : 0.98) * alpha
    ctx.stroke()
  }

  // Stop pinpoint nodes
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
      ctx.arc(px, py, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Header strip + top neon accent bar
  ctx.globalAlpha = 0.92 * alpha
  ctx.fillStyle = theme.headerBg
  ctx.fillRect(cardX, cardY, cardW, headerH)
  if (style !== 'minimal') {
    const barGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY)
    barGrad.addColorStop(0, theme.accent)
    barGrad.addColorStop(1, style === 'cinematic' ? '#e879f9' : '#818cf8')
    ctx.fillStyle = barGrad
    ctx.fillRect(cardX, cardY, cardW, 2)
  }

  ctx.globalAlpha = 0.96 * alpha
  ctx.font = '800 8.5px system-ui, -apple-system, sans-serif'
  ctx.fillStyle = '#f8fafc'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(cluster.title.toUpperCase(), cardX + 7, cardY + 5, cardW - 14)

  ctx.font = '700 8px system-ui, -apple-system, sans-serif'
  ctx.fillStyle = theme.statColor
  ctx.fillText(
    `${cluster.legs.length} trips · ${formatKm(cluster.totalKm)}`,
    cardX + 7,
    cardY + 15.5,
    cardW - 14,
  )

  // Blueprint precision corner brackets
  if (style === 'blueprint') {
    ctx.globalAlpha = 0.75 * alpha
    ctx.strokeStyle = '#22d3ee'
    ctx.lineWidth = 1.4
    const b = 7
    ctx.beginPath()
    ctx.moveTo(cardX + 2, cardY + cardH - b)
    ctx.lineTo(cardX + 2, cardY + cardH - 2)
    ctx.lineTo(cardX + b, cardY + cardH - 2)
    ctx.moveTo(cardX + cardW - b, cardY + cardH - 2)
    ctx.lineTo(cardX + cardW - 2, cardY + cardH - 2)
    ctx.lineTo(cardX + cardW - 2, cardY + cardH - b)
    ctx.stroke()
  }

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
): void {
  if (finaleAlpha <= 0.05 || width < 240 || height < 340) return
  const active = resolveActiveOutroClusters(allClusters, selectedClusterIds)
  if (active.length === 0) return

  const withAnchors = active
    .map((cluster) => {
      let lng = cluster.center[1]
      while (lng - camLng > 180) lng -= 360
      while (lng - camLng < -180) lng += 360
      const ax = cx + (lngToWorldX(lng, mainScale) - centerWX)
      const ay = cy + (latToWorldY(cluster.center[0], mainScale) - centerWY)
      return { cluster, ax, ay }
    })
    .sort((a, b) => a.ax - b.ax)

  const n = withAnchors.length
  const margin = 10
  const gap = 8
  const cardW = Math.floor((width - margin * 2 - gap * (n - 1)) / n)
  const cardH = clamp(Math.round(height * 0.225), 114, 180)
  const botSafe = height - Math.max(54, Math.round(height * 0.088))
  const cardY = Math.max(130, botSafe - cardH)

  for (let i = 0; i < n; i++) {
    const cardX = margin + i * (cardW + gap)
    const { cluster, ax, ay } = withAnchors[i]
    drawInsetCard(ctx, cluster, outroStyle, cardX, cardY, cardW, cardH, ax, ay, finaleAlpha)
  }
}
