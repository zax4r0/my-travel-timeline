import { clamp, latToWorldY, lngToWorldX } from './camera'
import { formatKm } from './geometry'
import type { CanvasHudSnapshot, LatLngTuple } from './types'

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

/**
 * Draw a crisp swept-wing airplane leading a flight arc, rotated smoothly along
 * the live screen-space flight heading (`angleRad`), with a soft radial neon halo.
 */
export function drawLeadingAirplane(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  angleRad: number,
  color: string,
  pulse: number,
): void {
  const outerR = 17 + pulse * 8
  const g = ctx.createRadialGradient(tx, ty, 2, tx, ty, outerR)
  g.addColorStop(0, color)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.globalAlpha = 0.58 - pulse * 0.22
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(tx, ty, outerR, 0, Math.PI * 2)
  ctx.fill()

  ctx.save()
  ctx.translate(tx, ty)
  ctx.rotate(angleRad)
  ctx.globalAlpha = 1

  // Sleek jet silhouette pointing along +X
  ctx.beginPath()
  ctx.moveTo(11.5, 0)
  ctx.lineTo(3.5, -1.8)
  ctx.lineTo(-2.2, -10.2)
  ctx.lineTo(-5.0, -9.6)
  ctx.lineTo(-1.8, -1.8)
  ctx.lineTo(-7.2, -1.5)
  ctx.lineTo(-10.2, -4.6)
  ctx.lineTo(-11.8, -4.2)
  ctx.lineTo(-9.6, 0)
  ctx.lineTo(-11.8, 4.2)
  ctx.lineTo(-10.2, 4.6)
  ctx.lineTo(-7.2, 1.5)
  ctx.lineTo(-1.8, 1.8)
  ctx.lineTo(-5.0, 9.6)
  ctx.lineTo(-2.2, 10.2)
  ctx.lineTo(3.5, 1.8)
  ctx.closePath()

  ctx.lineWidth = 2.6
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)'
  ctx.stroke()
  ctx.lineWidth = 1.1
  ctx.strokeStyle = color
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.restore()
}

/** Draw the glowing leading orb for ground trips (drives, buses, trains). */
export function drawGroundTipOrb(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  color: string,
  pulse: number,
): void {
  const outerR = 13 + pulse * 9
  const g = ctx.createRadialGradient(tx, ty, 1, tx, ty, outerR)
  g.addColorStop(0, color)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.globalAlpha = 0.55 - pulse * 0.25
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(tx, ty, outerR, 0, Math.PI * 2)
  ctx.fill()

  ctx.globalAlpha = 1
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(tx, ty, 4.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.stroke()
}

/** Draw a clamped floating `+X km` pill badge underneath the leading tip. */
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
  ctx.font = '800 10.5px system-ui, -apple-system, sans-serif'
  const bw = ctx.measureText(kmText).width + 14
  const bh = 18
  const bx = clamp(tx - bw / 2, 6, Math.max(6, width - bw - 6))
  const by = clamp(ty + (isFlying ? 16 : 12), 6, Math.max(6, height - bh - 6))
  traceRoundedRect(ctx, bx, by, bw, bh, 9)
  ctx.fillStyle = 'rgba(10, 12, 18, 0.85)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.24)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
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
  ctx.font = '800 10.5px system-ui, -apple-system, sans-serif'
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
 * active route pill) directly onto the HiDPI canvas during video recording so
 * the exported MP4/WebM file is 100% Instagram-Reels ready.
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

  // Top km odometer
  const topY = Math.max(18, Math.min(34, height * 0.04))
  const distSize = Math.round(clamp(height * 0.052, 28, 48))
  ctx.font = `900 ${distSize}px system-ui, -apple-system, sans-serif`
  ctx.lineWidth = 4
  ctx.strokeStyle = 'rgba(0,0,0,0.72)'
  ctx.strokeText(hud.distanceText, width * 0.5, topY)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(hud.distanceText, width * 0.5, topY)

  // Month subtitle
  const monthSize = Math.round(clamp(height * 0.019, 13, 18))
  const monthY = topY + distSize + 4
  ctx.font = `700 ${monthSize}px system-ui, -apple-system, sans-serif`
  ctx.lineWidth = 3
  ctx.strokeText(hud.monthText, width * 0.5, monthY)
  ctx.fillStyle = 'rgba(255,255,255,0.95)'
  ctx.fillText(hud.monthText, width * 0.5, monthY)

  // Editable timeline title
  const titleSize = Math.round(clamp(height * 0.015, 11, 15))
  const titleY = monthY + monthSize + 4
  ctx.font = `600 ${titleSize}px system-ui, -apple-system, sans-serif`
  ctx.strokeText(hud.titleText, width * 0.5, titleY)
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.fillText(hud.titleText, width * 0.5, titleY)

  // Bottom active route caption pill
  ctx.font = '600 11.5px system-ui, -apple-system, sans-serif'
  const maxTextW = Math.max(120, width - 58)
  const rawW = ctx.measureText(hud.captionText).width
  const pillW = Math.min(width - 24, rawW + 34)
  const pillH = 28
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
