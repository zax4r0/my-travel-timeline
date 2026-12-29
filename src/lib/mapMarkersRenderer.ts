import { clamp, latToWorldY, lngToWorldX } from './camera'
import { formatKm } from './geometry'
import { HUD_FONT_BY_ID } from './hudFonts'
import { drawTransportTracker, inferTransportType } from './transportTracker'
import type { CanvasHudSnapshot, LatLngTuple } from './types'

export { drawTransportTracker, inferTransportType }

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

const CANVAS_SANS = '"Geist Variable", -apple-system, BlinkMacSystemFont, sans-serif'
const CANVAS_MONO = '"Geist Mono Variable", ui-monospace, monospace'

/** Draw a clamped floating `+X km` pill badge underneath the leading tracker. */
export function drawDistanceBadge(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  km: number,
  isFlying: boolean,
  width: number,
  height: number,
): void {
  const kmText = `+${formatKm(km)}`
  ctx.globalAlpha = 1
  ctx.font = `600 11px ${CANVAS_MONO}`
  const bw = ctx.measureText(kmText).width + 16
  const bh = 20
  const bx = clamp(tx - bw / 2, 6, Math.max(6, width - bw - 6))
  const by = clamp(ty + (isFlying ? 17 : 13), 6, Math.max(6, height - bh - 6))
  traceRoundedRect(ctx, bx, by, bw, bh, 10)
  ctx.fillStyle = 'rgba(9, 9, 11, 0.86)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#fafafa'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(kmText, bx + bw / 2, by + bh / 2 + 0.5)
}

/** Draw visited city pins & crisp outlined labels with screen-space collision avoidance. */
export function drawVisitedCityLabels(
  ctx: CanvasRenderingContext2D,
  visited: Map<string, LatLngTuple>,
  camLng: number,
  scale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
  width: number,
  height: number,
): void {
  if (visited.size === 0) return
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
  ctx.font = `600 11.5px ${CANVAS_SANS}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'

  for (const [name, coord] of visited.entries()) {
    let lng = coord[1]
    while (lng - camLng > 180) lng -= 360
    while (lng - camLng < -180) lng += 360
    const px = cx + (lngToWorldX(lng, scale) - centerWX)
    const py = cy + (latToWorldY(coord[0], scale) - centerWY)
    if (px < -20 || px > width + 20 || py < -20 || py > height + 20) continue

    ctx.globalAlpha = 0.95
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(px, py, 2.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(0,0,0,0.65)'
    ctx.lineWidth = 1
    ctx.stroke()

    const tw = ctx.measureText(name).width
    const box = { x1: px - tw / 2 - 4, y1: py - 19, x2: px + tw / 2 + 4, y2: py - 3 }
    if (boxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2))) {
      continue
    }
    boxes.push(box)

    ctx.globalAlpha = 1
    ctx.lineWidth = 3.2
    ctx.strokeStyle = 'rgba(0,0,0,0.88)'
    ctx.strokeText(name, px, py - 6)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(name, px, py - 6)
  }
}

/**
 * Composite the floating Reel HUD (top odometer km, month, title, and bottom
 * active route pill) directly onto the HiDPI canvas during video recording.
 */
export function drawCanvasHudOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  hud: CanvasHudSnapshot,
): void {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'

  const hudFontSpec = HUD_FONT_BY_ID[hud.hudFont ?? 'geist'] ?? HUD_FONT_BY_ID.geist
  const topY = Math.max(16, Math.min(32, height * 0.036))
  const distSize = Math.round(clamp(height * 0.062, 36, 62) * hudFontSpec.scale)
  ctx.font = `${hudFontSpec.weight} ${distSize}px ${hudFontSpec.family}`
  ctx.lineWidth = 4.5
  ctx.strokeStyle = 'rgba(0,0,0,0.74)'
  ctx.strokeText(hud.distanceText, width * 0.5, topY)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(hud.distanceText, width * 0.5, topY)

  const monthSize = Math.round(clamp(height * 0.02, 15, 20))
  const monthY = topY + distSize + 7
  ctx.font = `600 ${monthSize}px ${CANVAS_SANS}`
  ctx.lineWidth = 3
  ctx.strokeText(hud.monthText, width * 0.5, monthY)
  ctx.fillStyle = 'rgba(255,255,255,0.95)'
  ctx.fillText(hud.monthText, width * 0.5, monthY)

  const titleSize = Math.round(clamp(height * 0.016, 13, 17))
  const titleY = monthY + monthSize + 6
  ctx.font = `500 ${titleSize}px ${CANVAS_SANS}`
  ctx.strokeText(hud.titleText, width * 0.5, titleY)
  ctx.fillStyle = 'rgba(255,255,255,0.86)'
  ctx.fillText(hud.titleText, width * 0.5, titleY)

  // Bottom active route caption pill
  ctx.font = `500 12px ${CANVAS_SANS}`
  const maxTextW = Math.max(120, width - 58)
  const rawW = ctx.measureText(hud.captionText).width
  const pillW = Math.min(width - 24, rawW + 38)
  const pillH = 30
  const pillX = (width - pillW) * 0.5
  const pillY = height - pillH - 14

  traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 14)
  ctx.fillStyle = 'rgba(10, 12, 18, 0.8)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.2)'
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.fillStyle = hud.captionColor || '#22d3ee'
  ctx.beginPath()
  ctx.arc(pillX + 14, pillY + pillH * 0.5, 3.6, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#f8fafc'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(hud.captionText, pillX + 24, pillY + pillH * 0.5 + 0.5, maxTextW)
  ctx.restore()
}
