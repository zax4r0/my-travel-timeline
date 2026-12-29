import { haversineKm, mergeBBoxes } from './geometry'
import type { CompiledLeg, LatLngTuple, OutroCluster } from './types'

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

  const buildAtScale = (maxLegKm: number, radiusKm: number, minTrips: number): OutroCluster[] => {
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
        const d = haversineKm([midLat, midLng], [g.sumLat / g.items.length, g.sumLng / g.items.length])
        if (d <= radiusKm && d < bestDist) {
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
      .filter((g) => g.items.length >= minTrips)
      .map((g) => {
        const legs = g.items.map((x) => x.leg)
        const bbox = mergeBBoxes(legs.map((l) => l.bbox))
        const center: LatLngTuple = [(bbox[0] + bbox[2]) * 0.5, (bbox[1] + bbox[3]) * 0.5]
        const id = `cl-${radiusKm}-${center[0].toFixed(1)}-${center[1].toFixed(1)}`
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
        existing.title === hub.title ||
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
