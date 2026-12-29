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

function wrapLngNear(lng: number, ref: number): number {
  if (!Number.isFinite(lng) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((lng - ref + 180) % 360) + 360) % 360) - 180)
}

/** Compute dynamic top safe margin so city labels never collide with the drawn Canvas HUD. */
export function getHudTopMargin(height: number, hudOverlay?: CanvasHudSnapshot | null): number {
  if (!hudOverlay) return 72
  const hudFontSpec = HUD_FONT_BY_ID[hudOverlay.hudFont ?? 'geist'] ?? HUD_FONT_BY_ID.geist
  const topY = Math.max(16, Math.min(32, height * 0.036))
  const distSize = Math.round(clamp(height * 0.062, 36, 62) * hudFontSpec.scale)
  const monthSize = Math.round(clamp(height * 0.02, 15, 20))
  const titleSize = Math.round(clamp(height * 0.016, 13, 17))
  return topY + distSize + 7 + monthSize + 6 + titleSize + 14
}

/** Draw a clamped floating `+X km` pill badge underneath the leading tracker, returning its screen rect for label collision avoidance. */
export function drawDistanceBadge(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  km: number,
  isFlying: boolean,
  width: number,
  height: number,
): { x1: number; y1: number; x2: number; y2: number } {
  ctx.save()
  const kmText = `+${formatKm(km)}`
  ctx.globalAlpha = 1
  ctx.font = `600 11px ${CANVAS_MONO}`
  const bw = ctx.measureText(kmText).width + 16
  const bh = 20
  const bx = clamp(tx - bw / 2, 6, Math.max(6, width - bw - 6))
  const by = clamp(ty + (isFlying ? 18 : 14), 6, Math.max(6, height - bh - 6))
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
  ctx.restore()
  return { x1: bx - 4, y1: by - 4, x2: bx + bw + 4, y2: by + bh + 4 }
}

/**
 * Draw visited city pins & crisp outlined labels with priority sorting AND
 * 4-direction collision placement (top, bottom, right, left) so closely-spaced
 * cities (like Paris, Brussels, Ghent, Amsterdam) ALL stay visible without dropping
 * and never collide with the active `+km` distance badge or vehicle tracker!
 */
export function drawVisitedCityLabels(
  ctx: CanvasRenderingContext2D,
  visited: Map<string, { coord: LatLngTuple; weight: number }>,
  camLng: number,
  scale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
  width: number,
  height: number,
  project3D?: ((lat: number, lng: number) => [number, number] | null) | null,
  topSafeMargin = 72,
  reservedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [],
): void {
  if (visited.size === 0) return
  ctx.save()
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [...reservedBoxes]
  ctx.font = `600 11.5px ${CANVAS_SANS}`

  // Prioritize highest-weight / most-visited cities first so key destinations never get crowded out
  const ordered = Array.from(visited.entries()).sort((a, b) => b[1].weight - a[1].weight)

  for (const [name, item] of ordered) {
    let px: number
    let py: number
    if (project3D) {
      const p = project3D(item.coord[0], item.coord[1])
      if (!p) continue
      px = p[0]
      py = p[1]
    } else {
      const lng = wrapLngNear(item.coord[1], camLng)
      px = cx + (lngToWorldX(lng, scale) - centerWX)
      py = cy + (latToWorldY(item.coord[0], scale) - centerWY)
    }
    if (px < -16 || px > width + 16 || py < -16 || py > height + 16) continue

    ctx.globalAlpha = 0.95
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(px, py, 2.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(0,0,0,0.68)'
    ctx.lineWidth = 1
    ctx.stroke()

    const tw = ctx.measureText(name).width
    const candidates: Array<{
      tx: number
      ty: number
      align: CanvasTextAlign
      base: CanvasTextBaseline
      box: { x1: number; y1: number; x2: number; y2: number }
    }> = [
      // 1. Above pin
      {
        tx: px,
        ty: py - 6,
        align: 'center',
        base: 'bottom',
        box: { x1: px - tw / 2 - 3, y1: py - 19, x2: px + tw / 2 + 3, y2: py - 4 },
      },
      // 2. Below pin
      {
        tx: px,
        ty: py + 7,
        align: 'center',
        base: 'top',
        box: { x1: px - tw / 2 - 3, y1: py + 5, x2: px + tw / 2 + 3, y2: py + 20 },
      },
      // 3. Right of pin
      {
        tx: px + 7,
        ty: py,
        align: 'left',
        base: 'middle',
        box: { x1: px + 5, y1: py - 8, x2: px + tw + 10, y2: py + 8 },
      },
      // 4. Left of pin
      {
        tx: px - 7,
        ty: py,
        align: 'right',
        base: 'middle',
        box: { x1: px - tw - 10, y1: py - 8, x2: px - 5, y2: py + 8 },
      },
    ]

    const chosen = candidates.find(
      (c) =>
        c.box.x1 >= 4 &&
        c.box.x2 <= width - 4 &&
        c.box.y1 >= topSafeMargin &&
        c.box.y2 <= height - 40 &&
        !boxes.some(
          (b) => !(c.box.x2 < b.x1 || c.box.x1 > b.x2 || c.box.y2 < b.y1 || c.box.y1 > b.y2),
        ),
    )
    if (!chosen) continue
    boxes.push(chosen.box)

    ctx.globalAlpha = 1
    ctx.textAlign = chosen.align
    ctx.textBaseline = chosen.base
    ctx.lineWidth = 3.2
    ctx.strokeStyle = 'rgba(0,0,0,0.88)'
    ctx.strokeText(name, chosen.tx, chosen.ty)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(name, chosen.tx, chosen.ty)
  }
  ctx.restore()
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

  const maxWidth = Math.max(80, width - 32)
  const hudFontSpec = HUD_FONT_BY_ID[hud.hudFont ?? 'geist'] ?? HUD_FONT_BY_ID.geist
  const topY = Math.max(16, Math.min(32, height * 0.036))
  const distSize = Math.round(clamp(height * 0.062, 36, 62) * hudFontSpec.scale)
  ctx.font = `${hudFontSpec.weight} ${distSize}px ${hudFontSpec.family}`
  ctx.lineWidth = 4.5
  ctx.strokeStyle = 'rgba(0,0,0,0.74)'
  ctx.strokeText(hud.distanceText, width * 0.5, topY, maxWidth)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(hud.distanceText, width * 0.5, topY, maxWidth)

  const monthSize = Math.round(clamp(height * 0.02, 15, 20))
  const monthY = topY + distSize + 7
  ctx.font = `600 ${monthSize}px ${CANVAS_SANS}`
  ctx.lineWidth = 3
  ctx.strokeText(hud.monthText, width * 0.5, monthY, maxWidth)
  ctx.fillStyle = 'rgba(255,255,255,0.95)'
  ctx.fillText(hud.monthText, width * 0.5, monthY, maxWidth)

  const titleSize = Math.round(clamp(height * 0.016, 13, 17))
  const titleY = monthY + monthSize + 6
  ctx.font = `500 ${titleSize}px ${CANVAS_SANS}`
  ctx.strokeText(hud.titleText, width * 0.5, titleY, maxWidth)
  ctx.fillStyle = 'rgba(255,255,255,0.86)'
  ctx.fillText(hud.titleText, width * 0.5, titleY, maxWidth)
  ctx.restore()
}
