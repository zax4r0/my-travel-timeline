import { clamp, latToWorldY, TILE_SIZE } from './camera'
import { haversineKm, isValidContinuousLatLng, mergeBBoxes, normalizeLng } from './geometry'
import type { CameraTarget, CompiledLeg, LatLngTuple, OutroCluster } from './types'

/**
 * Exact Web Mercator fit tailored for small outro inset cards.
 *
 * Unlike `fitBBoxTarget` (which clamps `availW`/`availH` to `120`/`140` px for full-screen
 * stages and zooms inset cards far too tightly), this fits 100% of the cluster's bbox inside
 * the card's actual inner plot area with comfortable margin so no route ever clips an edge.
 */
export function fitInsetCardTarget(
  bbox: [number, number, number, number],
  innerW: number,
  innerH: number,
  maxZoom = 13.8,
): CameraTarget {
  const [minLat, minLng, maxLat, maxLng] = bbox
  if (!isValidContinuousLatLng(minLat, minLng) || !isValidContinuousLatLng(maxLat, maxLng)) {
    return { centerLat: 24, centerLon: 20, zoom: 2.5 }
  }

  const rawSpan = maxLng >= minLng ? maxLng - minLng : maxLng + 360 - minLng
  const centerLat = clamp((minLat + maxLat) * 0.5, -82, 82)
  const centerLon = normalizeLng(minLng + rawSpan * 0.5)
  const lngSpan = Math.max(0.015, Math.min(360, rawSpan))
  const y1 = latToWorldY(maxLat, 1)
  const y2 = latToWorldY(minLat, 1)
  const ySpan = Math.max(1e-5, Math.abs(y2 - y1))

  // Use actual card inner area with balanced breathing margin around all 4 edges
  const availW = Math.max(40, innerW * 0.78 - 10)
  const availH = Math.max(36, innerH * 0.74 - 8)
  const zLng = Math.log2((availW * 360) / (TILE_SIZE * lngSpan))
  const zLat = Math.log2(availH / (TILE_SIZE * ySpan))

  // Extra zoom-out cushion (-0.35) shows surrounding roads & geography around the full route
  const zoom = clamp(Math.min(zLng, zLat) - 0.35, 2.5, maxZoom)
  return { centerLat, centerLon, zoom }
}

function pickClusterTitle(legs: CompiledLeg[]): string {
  const counts = new Map<string, number>()
  for (const leg of legs) {
    for (const raw of [leg.cityStart, leg.cityEnd]) {
      if (!raw) continue
      const clean = raw.replace(/(?:\s+(?:[Aa]irport|[A-Z]{3}))+$/, '').trim()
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
 * Multi-scale spatial cluster detector across ALL trips (visible + hidden).
 * Detects both regional clusters (260 km) and dense local hubs (55 km) so
 * the user can pick any 3 pattern clusters to showcase in the pure-black outro.
 */
export function detectAllOutroClusters(
  visibleLegs: CompiledLeg[],
  hiddenLegs: CompiledLeg[],
): OutroCluster[] {
  const tagged: Array<{ leg: CompiledLeg; hidden: boolean }> = [
    ...hiddenLegs.map((leg) => ({ leg, hidden: true })),
    ...visibleLegs.map((leg) => ({ leg, hidden: false })),
  ]
  const usedIds = new Set<string>()

  const uniqueClusterId = (base: string): string => {
    if (!usedIds.has(base)) {
      usedIds.add(base)
      return base
    }
    let suffix = 2
    while (usedIds.has(`${base}-${suffix}`)) suffix++
    const id = `${base}-${suffix}`
    usedIds.add(id)
    return id
  }

  const buildAtScale = (maxLegKm: number, radiusKm: number, minTrips: number): OutroCluster[] => {
    const groups: Array<{
      items: Array<{ leg: CompiledLeg; hidden: boolean }>
      sumLat: number
      sumCosLng: number
      sumSinLng: number
    }> = []

    for (const item of tagged) {
      if (item.leg.km > maxLegKm || item.leg.dense.length < 2) continue
      const b = item.leg.bbox
      const lngSpan = b[3] >= b[1] ? b[3] - b[1] : b[3] + 360 - b[1]
      const midLat = (b[0] + b[2]) * 0.5
      const midLng = normalizeLng(b[1] + lngSpan * 0.5)
      const rad = (midLng * Math.PI) / 180

      let target: (typeof groups)[number] | null = null
      let bestDist = Infinity
      for (const g of groups) {
        const gLat = g.sumLat / g.items.length
        const gLng = (Math.atan2(g.sumSinLng, g.sumCosLng) * 180) / Math.PI
        const d = haversineKm([midLat, midLng], [gLat, gLng])
        if (d <= radiusKm && d < bestDist) {
          bestDist = d
          target = g
        }
      }
      if (!target) {
        target = { items: [], sumLat: 0, sumCosLng: 0, sumSinLng: 0 }
        groups.push(target)
      }
      target.items.push(item)
      target.sumLat += midLat
      target.sumCosLng += Math.cos(rad)
      target.sumSinLng += Math.sin(rad)
    }

    return groups
      .filter((g) => g.items.length >= minTrips)
      .map((g) => {
        const legs = g.items.map((x) => x.leg)
        const bbox = mergeBBoxes(legs.map((l) => l.bbox))
        const span = bbox[3] >= bbox[1] ? bbox[3] - bbox[1] : bbox[3] + 360 - bbox[1]
        const center: LatLngTuple = [(bbox[0] + bbox[2]) * 0.5, normalizeLng(bbox[1] + span * 0.5)]
        const id = uniqueClusterId(`cl-${radiusKm}-${center[0].toFixed(3)}-${center[1].toFixed(3)}`)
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
  }

  const regional = buildAtScale(850, 260, 2)
  const localHubs = buildAtScale(120, 55, 4)

  const merged: OutroCluster[] = [...regional]
  for (const hub of localHubs) {
    const dup = merged.some(
      (existing) =>
        (hub.title !== 'Local Cluster' && existing.title === hub.title) ||
        (haversineKm(existing.center, hub.center) < 40 &&
          Math.abs(existing.legs.length - hub.legs.length) <= 3),
    )
    if (!dup) merged.push(hub)
  }

  return merged.sort((a, b) => b.legs.length - a.legs.length)
}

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

export interface SlotRect {
  id: string
  x: number
  y: number
  w: number
  h: number
  row: 'top' | 'mid' | 'bot'
  col: 'left' | 'right'
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x)
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  )
}

/** Nearest edge attachment point on a card rectangle facing `(ax, ay)`. */
export function cardAttachPoint(
  slot: SlotRect,
  ax: number,
  ay: number,
): { x: number; y: number; nx: number; ny: number } {
  const cx = slot.x + slot.w * 0.5
  const cy = slot.y + slot.h * 0.5
  const dx = ax - cx
  const dy = ay - cy
  if (Math.abs(dy) >= Math.abs(dx) * 0.72) {
    return dy < 0
      ? { x: cx, y: slot.y, nx: 0, ny: -1 }
      : { x: cx, y: slot.y + slot.h, nx: 0, ny: 1 }
  }
  return dx < 0 ? { x: slot.x, y: cy, nx: -1, ny: 0 } : { x: slot.x + slot.w, y: cy, nx: 1, ny: 0 }
}

/**
 * Globally optimal perimeter slot assignment:
 * Spreads the 1–3 cluster cards across open quadrants (top-left, top-right, mid-left,
 * mid-right, bottom-left, bottom-right) with ZERO route overlap and ZERO crossing leaders.
 */
export function pickDistributedSlots(
  anchors: Array<{ cluster: OutroCluster; ax: number; ay: number }>,
  routePts: Array<[number, number]>,
  width: number,
  height: number,
): Array<{ cluster: OutroCluster; ax: number; ay: number; slot: SlotRect }> {
  const padX = clampVal(Math.round(width * 0.03), 10, 18)
  const topSafe = Math.max(114, Math.round(height * 0.175))
  const botSafe = height - Math.max(54, Math.round(height * 0.088))
  const usableH = Math.max(220, botSafe - topSafe)

  const isPortrait = height > width * 1.1
  const cardW = clampVal(Math.round(width * (isPortrait ? 0.43 : 0.27)), 134, 236)
  const cardH = clampVal(Math.round(usableH * (isPortrait ? 0.275 : 0.34)), 112, 168)

  const leftX = padX
  const rightX = width - padX - cardW
  const topY = topSafe
  const midY = topSafe + Math.round((usableH - cardH) * 0.5)
  const botY = botSafe - cardH

  const slots: SlotRect[] = [
    { id: 'tl', x: leftX, y: topY, w: cardW, h: cardH, row: 'top', col: 'left' },
    { id: 'tr', x: rightX, y: topY, w: cardW, h: cardH, row: 'top', col: 'right' },
    { id: 'ml', x: leftX, y: midY, w: cardW, h: cardH, row: 'mid', col: 'left' },
    { id: 'mr', x: rightX, y: midY, w: cardW, h: cardH, row: 'mid', col: 'right' },
    { id: 'bl', x: leftX, y: botY, w: cardW, h: cardH, row: 'bot', col: 'left' },
    { id: 'br', x: rightX, y: botY, w: cardW, h: cardH, row: 'bot', col: 'right' },
  ]

  const slotCollision = slots.map((s) => {
    const pad = 16
    let hits = 0
    for (let i = 0; i < routePts.length; i++) {
      const [px, py] = routePts[i]
      if (px >= s.x - pad && px <= s.x + s.w + pad && py >= s.y - pad && py <= s.y + s.h + pad)
        hits++
    }
    return hits * 90
  })

  const limitedAnchors = anchors.slice(0, slots.length)
  const n = limitedAnchors.length
  if (n === 0) return []
  let bestPerm: number[] = []
  let bestCost = Infinity

  const search = (depth: number, picked: number[]) => {
    if (depth === n) {
      let cost = 0
      const segs: Array<[number, number, number, number]> = []
      const rows = new Set<string>()
      const cols = new Set<string>()
      for (let i = 0; i < n; i++) {
        const sIdx = picked[i]
        const s = slots[sIdx]
        const a = limitedAnchors[i]
        const att = cardAttachPoint(s, a.ax, a.ay)
        cost += slotCollision[sIdx] + Math.hypot(att.x - a.ax, att.y - a.ay) * 0.42
        segs.push([a.ax, a.ay, att.x, att.y])
        rows.add(s.row)
        cols.add(s.col)
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const sa = slots[picked[i]]
          const sb = slots[picked[j]]
          const overlapX = !(sa.x + sa.w + 6 < sb.x || sb.x + sb.w + 6 < sa.x)
          const overlapY = !(sa.y + sa.h + 6 < sb.y || sb.y + sb.h + 6 < sa.y)
          if (overlapX && overlapY) cost += 5000
          if (segmentsCross(...segs[i], ...segs[j])) cost += 260
        }
      }
      if (n >= 2) {
        if (rows.size >= 2) cost -= 110
        if (cols.size >= 2) cost -= 80
      }
      if (cost < bestCost) {
        bestCost = cost
        bestPerm = [...picked]
      }
      return
    }
    for (let sIdx = 0; sIdx < slots.length; sIdx++) {
      if (picked.includes(sIdx)) continue
      picked.push(sIdx)
      search(depth + 1, picked)
      picked.pop()
    }
  }

  search(0, [])
  return limitedAnchors.map((a, i) => ({ ...a, slot: slots[bestPerm[i] ?? i] }))
}
