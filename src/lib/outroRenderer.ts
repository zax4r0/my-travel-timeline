import { clamp, fitBBoxTarget, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { formatKm, haversineKm, mergeBBoxes } from './geometry'
import type { CompiledLeg, LatLngTuple, OutroCluster } from './types'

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

function pickClusterTitle(legs: CompiledLeg[]): string {
  const counts = new Map<string, number>()
  for (const leg of legs) {
    for (const raw of [leg.cityStart, leg.cityEnd]) {
      if (!raw) continue
      const clean = raw.replace(/\s+(Airport|[A-Z]{3})$/, '').trim()
      if (!clean || clean === 'Home' || clean === 'Work' || clean.includes('°')) continue
      counts.set(clean, (counts.get(clean) || 0) + 1)
    }
  }
  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name)
  if (top.length === 2) return `${top[0]} · ${top[1]}`
  if (top.length === 1) return top[0]
  return 'Local Cluster'
}

/**
 * Detect ALL repeated/regional activity clusters across ALL legs (visible + hidden).
 * Runs automatically on upload so the user can pick up to 3 clusters to showcase
 * in the pure-black finale outro (defaults to top 3 distinct clusters).
 */
export function detectAllOutroClusters(
  visibleLegs: CompiledLeg[],
  hiddenLegs: CompiledLeg[],
): OutroCluster[] {
  const tagged: Array<{ leg: CompiledLeg; hidden: boolean }> = [
    ...hiddenLegs.map((leg) => ({ leg, hidden: true })),
    ...visibleLegs.map((leg) => ({ leg, hidden: false })),
  ]

  const buildWithRadius = (maxLegKm: number, mergeRadiusKm: number): OutroCluster[] => {
    const groups: Array<{
      items: Array<{ leg: CompiledLeg; hidden: boolean }>
      sumLat: number
      sumLng: number
    }> = []

    for (const item of tagged) {
      if (item.leg.km > maxLegKm || item.leg.dense.length < 2) continue
      const midLat = (item.leg.bbox[0] + item.leg.bbox[2]) * 0.5
      const midLng = (item.leg.bbox[1] + item.leg.bbox[3]) * 0.5

      let target: (typeof groups)[number] | null = null
      let bestDist = Infinity
      for (const g of groups) {
        const gLat = g.sumLat / g.items.length
        const gLng = g.sumLng / g.items.length
        const d = haversineKm([midLat, midLng], [gLat, gLng])
        if (d <= mergeRadiusKm && d < bestDist) {
          bestDist = d
          target = g
        }
      }
      if (!target) {
        target = { items: [], sumLat: 0, sumLng: 0 }
        groups.push(target)
      }
      target.items.push(item)
      target.sumLat += midLat
      target.sumLng += midLng
    }

    return groups
      .filter((g) => g.items.length >= 2)
      .map((g) => {
        const legs = g.items.map((x) => x.leg)
        const bbox = mergeBBoxes(legs.map((l) => l.bbox))
        const center: LatLngTuple = [(bbox[0] + bbox[2]) * 0.5, (bbox[1] + bbox[3]) * 0.5]
        const id = `cl-${center[0].toFixed(1)}-${center[1].toFixed(1)}`
        const totalKm = legs.reduce((acc, l) => acc + l.km, 0)
        return {
          id,
          title: pickClusterTitle(legs),
          legs,
          hiddenFlags: g.items.map((x) => x.hidden),
          bbox,
          center,
          totalKm,
        }
      })
      .sort((a, b) => b.legs.length - a.legs.length)
  }

  // Regional clusters (280 km radius separates Bengaluru, Coastal Goa/Kundapura, Europe, etc.)
  const regional = buildWithRadius(850, 280)
  if (regional.length >= 2) return regional

  // For single-region datasets, break down into finer 35 km city/neighborhood pattern webs
  const fine = buildWithRadius(80, 35)
  return fine.length > 0 ? fine : regional
}

/** Pick up to 3 active clusters based on user selection (falling back to top 3 distinct). */
export function resolveActiveOutroClusters(
  allClusters: OutroCluster[],
  selectedIds: string[],
): OutroCluster[] {
  if (allClusters.length === 0) return []
  if (selectedIds.length > 0) {
    const byId = new Map(allClusters.map((c) => [c.id, c]))
    const picked: OutroCluster[] = []
    for (const id of selectedIds) {
      const c = byId.get(id)
      if (c) picked.push(c)
      if (picked.length >= 3) break
    }
    if (picked.length > 0) return picked
  }
  return allClusters.slice(0, 3)
}

function drawInsetCard(
  ctx: CanvasRenderingContext2D,
  cluster: OutroCluster,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
  anchorX: number,
  anchorY: number,
  alpha: number,
): void {
  const topMidX = cardX + cardW * 0.5
  const topEdgeY = cardY

  ctx.save()

  // Delicate dashed leader line connecting the card's top edge up to its glowing anchor on the main arc
  ctx.globalAlpha = 0.34 * alpha
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(anchorX, anchorY)
  ctx.lineTo(topMidX, topEdgeY)
  ctx.stroke()
  ctx.setLineDash([])

  // Glowing cyan anchor ring on the main full-timeline arc
  ctx.globalAlpha = 0.65 * alpha
  ctx.strokeStyle = '#22d3ee'
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.arc(anchorX, anchorY, 7.5, 0, Math.PI * 2)
  ctx.stroke()

  // Card surface & crisp glass border
  ctx.globalAlpha = 0.96 * alpha
  traceRoundRect(ctx, cardX, cardY, cardW, cardH, 12)
  ctx.fillStyle = '#05070d'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.17)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.clip()

  const headerH = 26
  const innerW = cardW
  const innerH = cardH - headerH
  const fit = fitBBoxTarget(cluster.bbox, innerW * 0.9, innerH * 0.86, 12.2)
  const iScale = TILE_SIZE * Math.pow(2, fit.zoom)
  const icx = cardX + innerW * 0.5
  const icy = cardY + headerH + innerH * 0.5
  const iCenterWX = lngToWorldX(fit.centerLon, iScale)
  const iCenterWY = latToWorldY(fit.centerLat, iScale)

  // Faint cartographic crosshair inside card
  ctx.globalAlpha = 0.08 * alpha
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 0.7
  ctx.beginPath()
  ctx.moveTo(cardX, icy)
  ctx.lineTo(cardX + cardW, icy)
  ctx.moveTo(icx, cardY + headerH)
  ctx.lineTo(icx, cardY + cardH)
  ctx.stroke()

  // Draw EVERY trip (hidden & visible) in the cluster with vivid neon glow
  const palette = ['#22d3ee', '#e879f9', '#fbbf24', '#34d399', '#818cf8', '#fb7185']
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  for (let i = 0; i < cluster.legs.length; i++) {
    const leg = cluster.legs[i]
    const isHidden = cluster.hiddenFlags[i]
    const dense = leg.dense
    if (dense.length < 2) continue

    const col = leg.color === '#64748b' ? palette[i % palette.length] : leg.color
    ctx.beginPath()
    for (let j = 0; j < dense.length; j++) {
      const px = icx + (lngToWorldX(dense[j][1], iScale) - iCenterWX)
      const py = icy + (latToWorldY(dense[j][0], iScale) - iCenterWY)
      if (j === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }

    ctx.strokeStyle = col
    ctx.lineWidth = isHidden ? 5 : 7
    ctx.globalAlpha = (isHidden ? 0.16 : 0.22) * alpha
    ctx.stroke()

    ctx.lineWidth = isHidden ? 2.2 : 3.0
    ctx.globalAlpha = (isHidden ? 0.44 : 0.54) * alpha
    ctx.stroke()

    ctx.lineWidth = isHidden ? 1.15 : 1.55
    ctx.globalAlpha = (isHidden ? 0.88 : 0.98) * alpha
    ctx.stroke()
  }

  // Glowing pinpoint stop dots
  const seenStops = new Set<string>()
  for (let i = 0; i < cluster.legs.length; i++) {
    const leg = cluster.legs[i]
    for (const pt of [leg.dense[0], leg.dense[leg.dense.length - 1]]) {
      const k = `${pt[0].toFixed(2)},${pt[1].toFixed(2)}`
      if (seenStops.has(k)) continue
      seenStops.add(k)
      const px = icx + (lngToWorldX(pt[1], iScale) - iCenterWX)
      const py = icy + (latToWorldY(pt[0], iScale) - iCenterWY)
      ctx.globalAlpha = 0.86 * alpha
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(px, py, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Compact two-line header strip
  ctx.globalAlpha = 0.9 * alpha
  ctx.fillStyle = 'rgba(10, 14, 22, 0.88)'
  ctx.fillRect(cardX, cardY, cardW, headerH)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
  ctx.beginPath()
  ctx.moveTo(cardX, cardY + headerH)
  ctx.lineTo(cardX + cardW, cardY + headerH)
  ctx.stroke()

  ctx.globalAlpha = 0.96 * alpha
  ctx.font = '800 8.5px system-ui, -apple-system, sans-serif'
  ctx.fillStyle = '#f1f5f9'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(cluster.title.toUpperCase(), cardX + 6, cardY + 4, cardW - 12)

  ctx.font = '700 8px system-ui, -apple-system, sans-serif'
  ctx.fillStyle = '#38bdf8'
  ctx.fillText(
    `${cluster.legs.length} trips · ${formatKm(cluster.totalKm)}`,
    cardX + 6,
    cardY + 14.5,
    cardW - 12,
  )

  ctx.restore()
}

/**
 * Draw 1 big unobstructed pure-black network map + up to 3 user-selectable
 * magnified Neon Cluster Pattern Cards docked cleanly along the bottom showcase strip
 * (ZERO overlap with the main arc or top HUD).
 */
export function drawOutroClusterInsets(
  ctx: CanvasRenderingContext2D,
  allClusters: OutroCluster[],
  selectedClusterIds: string[],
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

  // Sort left-to-right by their anchor X coordinate on the main arc so leader lines NEVER cross!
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
  const cardH = clamp(Math.round(height * 0.22), 110, 175)
  const botSafe = height - Math.max(54, Math.round(height * 0.088))
  const cardY = Math.max(130, botSafe - cardH)

  for (let i = 0; i < n; i++) {
    const cardX = margin + i * (cardW + gap)
    const { cluster, ax, ay } = withAnchors[i]
    drawInsetCard(ctx, cluster, cardX, cardY, cardW, cardH, ax, ay, finaleAlpha)
  }
}
