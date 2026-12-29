import type { TransportType, TravelLeg } from './types'

/**
 * Resolve exact transport type for any leg — works both for freshly parsed Timeline.json
 * segments AND previously persisted IndexedDB legs via prefix/label fallback.
 */
export function inferTransportType(
  leg: Pick<TravelLeg, 'transport' | 'mode' | 'activityPrefix' | 'label'>,
): TransportType {
  if (leg.transport) return leg.transport
  if (leg.mode === 'FLYING') return 'flight'
  const prefix = (leg.activityPrefix || '').trim().toLowerCase()
  const label = (leg.label || '').trim().toLowerCase()
  const text = `${prefix} ${label}`.trim()
  if (/\b(bus|buses|coach)\b/.test(text)) return 'bus'
  if (/\b(train|trains|rail|railway|metro|tram|subway|shinkansen|tgv|eurostar)\b/.test(text))
    return 'train'
  if (/\b(ferry|ferries|boat|ship)\b/.test(text)) return 'ferry'
  if (
    /\b(motor|motorcycle|motorbike|scooter|moped)\b/.test(text) ||
    prefix === 'ride' ||
    /^ride\s*:/.test(label)
  ) {
    return 'motorcycle'
  }
  if (/\b(cycle|cycling|bicycl\w*|bike|biking)\b/.test(text)) return 'bike'
  if (/\b(run|running|jog|jogging)\b/.test(text)) return 'run'
  if (/\b(walk|walking|hike|hiking)\b/.test(text)) return 'walk'
  return 'car'
}

function drawAura(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  color: string,
  pulse: number,
  rBase: number,
): void {
  const outerR = rBase + pulse * 8
  if (!Number.isFinite(outerR) || outerR <= 2) return
  ctx.save()
  const g = ctx.createRadialGradient(tx, ty, 2, tx, ty, outerR)
  g.addColorStop(0, color)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.globalAlpha = 0.56 - pulse * 0.22
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(tx, ty, outerR, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawHeadlightBeam(
  ctx: CanvasRenderingContext2D,
  x: number,
  halfSpread: number,
  reach: number,
): void {
  const grad = ctx.createLinearGradient(x, 0, x + reach, 0)
  grad.addColorStop(0, 'rgba(255, 252, 230, 0.55)')
  grad.addColorStop(1, 'rgba(255, 252, 230, 0)')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.moveTo(x, -halfSpread * 0.45)
  ctx.lineTo(x + reach, -halfSpread)
  ctx.lineTo(x + reach, halfSpread)
  ctx.lineTo(x, halfSpread * 0.45)
  ctx.closePath()
  ctx.fill()
}

function drawRoundBox(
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

/**
 * Draw a crisp, heading-aligned custom vehicle/transport tracker leading the active timeline route.
 * Supports: flight, car, bus, train, motorcycle, bike, ferry, walk, and run.
 */
export function drawTransportTracker(
  ctx: CanvasRenderingContext2D,
  transport: TransportType,
  tx: number,
  ty: number,
  headingRad: number,
  color: string,
  pulse: number,
): void {
  drawAura(ctx, tx, ty, color, pulse, transport === 'flight' ? 18 : 15)

  ctx.save()
  ctx.translate(tx, ty)
  ctx.globalAlpha = 1

  if (transport === 'flight') {
    ctx.rotate(headingRad)
    ctx.beginPath()
    ctx.moveTo(12, 0)
    ctx.lineTo(3.6, -1.9)
    ctx.lineTo(-2.2, -10.5)
    ctx.lineTo(-5.2, -9.8)
    ctx.lineTo(-1.8, -1.9)
    ctx.lineTo(-7.4, -1.5)
    ctx.lineTo(-10.5, -4.8)
    ctx.lineTo(-12, -4.3)
    ctx.lineTo(-9.8, 0)
    ctx.lineTo(-12, 4.3)
    ctx.lineTo(-10.5, 4.8)
    ctx.lineTo(-7.4, 1.5)
    ctx.lineTo(-1.8, 1.9)
    ctx.lineTo(-5.2, 9.8)
    ctx.lineTo(-2.2, 10.5)
    ctx.lineTo(3.6, 1.9)
    ctx.closePath()
    ctx.lineWidth = 2.8
    ctx.strokeStyle = 'rgba(0,0,0,0.82)'
    ctx.stroke()
    ctx.lineWidth = 1.15
    ctx.strokeStyle = color
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.restore()
    return
  }

  if (transport === 'car') {
    ctx.rotate(headingRad)
    drawHeadlightBeam(ctx, 8.2, 6.2, 11)
    drawRoundBox(ctx, -8.5, -4.6, 17, 9.2, 3.6)
    ctx.lineWidth = 2.6
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.stroke()
    ctx.fillStyle = '#fafafa'
    ctx.fill()
    ctx.lineWidth = 1.1
    ctx.strokeStyle = color
    ctx.stroke()
    // Tinted front & rear windshields
    ctx.fillStyle = '#18181b'
    drawRoundBox(ctx, 0.8, -3.2, 3.6, 6.4, 1.2)
    ctx.fill()
    drawRoundBox(ctx, -5.6, -2.8, 2.2, 5.6, 1)
    ctx.fill()
    ctx.restore()
    return
  }

  if (transport === 'bus') {
    ctx.rotate(headingRad)
    drawHeadlightBeam(ctx, 11.2, 6.5, 11)
    drawRoundBox(ctx, -11.5, -4.8, 23, 9.6, 2.6)
    ctx.lineWidth = 2.8
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.stroke()
    ctx.fillStyle = '#fafafa'
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.strokeStyle = color
    ctx.stroke()
    // Panoramic front windshield + roof AC pods
    ctx.fillStyle = '#18181b'
    drawRoundBox(ctx, 6.8, -3.6, 3.1, 7.2, 1)
    ctx.fill()
    ctx.fillStyle = color
    drawRoundBox(ctx, -5.5, -2.2, 4.2, 4.4, 1)
    ctx.fill()
    drawRoundBox(ctx, 0.5, -2.2, 3.8, 4.4, 1)
    ctx.fill()
    ctx.restore()
    return
  }

  if (transport === 'train') {
    ctx.rotate(headingRad)
    drawHeadlightBeam(ctx, 12.2, 5.5, 12)
    drawRoundBox(ctx, -12, -3.9, 24, 7.8, 3.8)
    ctx.lineWidth = 2.6
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.stroke()
    ctx.fillStyle = '#fafafa'
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.strokeStyle = color
    ctx.stroke()
    // Nose stripe + carriage divider
    ctx.fillStyle = '#18181b'
    drawRoundBox(ctx, 5.5, -2.6, 3.8, 5.2, 1.5)
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(-2, -3.5)
    ctx.lineTo(-2, 3.5)
    ctx.stroke()
    ctx.restore()
    return
  }

  if (transport === 'motorcycle') {
    ctx.rotate(headingRad)
    drawHeadlightBeam(ctx, 8.2, 4.2, 10)
    // Handlebars
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.moveTo(3.5, -5.2)
    ctx.lineTo(3.5, 5.2)
    ctx.stroke()
    ctx.strokeStyle = '#fafafa'
    ctx.lineWidth = 1.6
    ctx.stroke()
    // Sleek bike chassis
    drawRoundBox(ctx, -8, -2.4, 16, 4.8, 2.4)
    ctx.lineWidth = 2.4
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.stroke()
    ctx.fillStyle = '#fafafa'
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(0.5, 0, 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }

  if (transport === 'ferry') {
    ctx.rotate(headingRad)
    ctx.beginPath()
    ctx.moveTo(11.5, 0)
    ctx.quadraticCurveTo(6, -5.2, -9.5, -4.4)
    ctx.lineTo(-10.5, 0)
    ctx.lineTo(-9.5, 4.4)
    ctx.quadraticCurveTo(6, 5.2, 11.5, 0)
    ctx.closePath()
    ctx.lineWidth = 2.6
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.stroke()
    ctx.fillStyle = '#fafafa'
    ctx.fill()
    ctx.lineWidth = 1.15
    ctx.strokeStyle = color
    ctx.stroke()
    ctx.fillStyle = '#18181b'
    drawRoundBox(ctx, -3, -2.4, 5.2, 4.8, 1.2)
    ctx.fill()
    ctx.restore()
    return
  }

  // Upright crisp circular beacon for Bike, Walk & Run so icons never render upside-down
  ctx.beginPath()
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2)
  ctx.fillStyle = '#09090b'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = color
  ctx.stroke()

  ctx.strokeStyle = '#fafafa'
  ctx.fillStyle = '#fafafa'
  ctx.lineWidth = 1.4
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (transport === 'bike') {
    ctx.beginPath()
    ctx.arc(-4, 2.2, 2.4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(4, 2.2, 2.4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-4, 2.2)
    ctx.lineTo(-0.5, -2.6)
    ctx.lineTo(3.5, -2.6)
    ctx.lineTo(4, 2.2)
    ctx.moveTo(-0.5, -2.6)
    ctx.lineTo(0.4, 2.2)
    ctx.lineTo(-4, 2.2)
    ctx.stroke()
  } else {
    // Stylized footsteps / runner beacon
    ctx.beginPath()
    ctx.ellipse(-2.3, -1.6, 1.5, 2.7, -0.25, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(2.4, 1.8, 1.5, 2.7, 0.25, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
