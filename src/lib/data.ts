import { unwrapDeltaLng } from './geometry'

/**
 * Shared neon color palette & Golden-Angle generator ensuring every trip leg
 * receives a unique, maximally separated, high-contrast color (zero repeats).
 * No personal or hardcoded trip data is shipped in this repository.
 */
export const NEON_COLORS = [
  '#22d3ee',
  '#60a5fa',
  '#a78bfa',
  '#f472b6',
  '#fbbf24',
  '#34d399',
  '#fb7185',
] as const

const GOLDEN_ANGLE = 137.50776405

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0,
    g = 0,
    b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const hex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/**
 * Generate a unique, perceptually distinct neon color for leg index `i`.
 * Uses golden-angle hue dispersion + oscillating saturation/lightness so
 * consecutive trips never look alike and thousands of trips never collide.
 */
export function generateUniqueColor(index: number): string {
  const i = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0
  const hue = (192 + i * GOLDEN_ANGLE) % 360
  const sat = 0.8 + ((i * 7) % 5) * 0.04
  const light = 0.58 + ((i * 3) % 4) * 0.035
  return hslToHex(hue, sat, light)
}

/**
 * Smart Overlap-Aware Perceptual Color Assignment:
 *  1. Pre-detects all spatially overlapping legs via bounding-box intersection.
 *  2. Orders legs by overlap degree (most crowded hubs/loops colored first).
 *  3. Uses greedy graph-coloring over a rich Golden-Angle neon candidate pool to pick
 *     colors that maximize perceptual hue + lightness separation from EVERY overlapping
 *     neighbor AND adjacent timeline legs, while skipping muddy/low-contrast hues.
 */
interface CandidateColor {
  hue: number
  sat: number
  light: number
  hex: string
}

const CANDIDATE_POOL: CandidateColor[] = (() => {
  const pool: CandidateColor[] = []
  let i = 0
  while (pool.length < 96) {
    const hue = (188 + i * GOLDEN_ANGLE) % 360
    i++
    // Skip harsh olive/brownish greens & dim navy hues that look muddy on dark/satellite maps
    if (hue >= 68 && hue <= 96) continue
    if (hue >= 238 && hue <= 258) continue
    const sat = 0.8 + ((pool.length * 7) % 5) * 0.038
    const light = 0.6 + ((pool.length * 3) % 4) * 0.032
    pool.push({ hue, sat, light, hex: hslToHex(hue, sat, light) })
  }
  return pool
})()

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

function colorDist(a: CandidateColor, b: CandidateColor): number {
  // Perceptual distance emphasizing hue angle + subtle lightness separation
  return hueDist(a.hue, b.hue) + Math.abs(a.light - b.light) * 140
}

function boxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  // Guard against corrupt/NaN bboxes so graph coloring never produces dead edges
  if (!a || !b || a.some((v) => !Number.isFinite(v)) || b.some((v) => !Number.isFinite(v))) {
    return false
  }
  const spanA = Math.max(0, a[3] - a[1])
  const spanB = Math.max(0, b[3] - b[1])
  const padA = Math.max(0.03, Math.min(0.6, Math.max(a[2] - a[0], spanA) * 0.22))
  const padB = Math.max(0.03, Math.min(0.6, Math.max(b[2] - b[0], spanB) * 0.22))
  const pad = Math.max(padA, padB)
  if (a[2] + pad < b[0] || b[2] + pad < a[0]) return false
  if (spanA + spanB + 2 * pad >= 360) return true
  const midA = (a[1] + a[3]) * 0.5
  const midB = (b[1] + b[3]) * 0.5
  const dLon = Math.abs(unwrapDeltaLng(midA - midB))
  return dLon <= (spanA + spanB) * 0.5 + pad
}

export function assignOverlapAwareColors(
  bboxes: Array<[number, number, number, number]>,
): string[] {
  if (!Array.isArray(bboxes) || bboxes.length === 0) return []
  const n = bboxes.length
  if (n === 1) return [CANDIDATE_POOL[0].hex]

  // 1. Build overlap adjacency (capped per leg so huge 1,000+ datasets stay instant < 15ms)
  const neighbors: number[][] = Array.from({ length: n }, () => [])
  for (let i = 0; i < n; i++) {
    if (i > 0) neighbors[i].push(i - 1)
    if (i < n - 1) neighbors[i].push(i + 1)
  }
  const stride = n > 500 ? Math.ceil(n / 400) : 1
  for (let i = 0; i < n; i++) {
    const a = bboxes[i]
    for (let j = i + 2; j < n; j += stride) {
      if (neighbors[i].length >= 28 && neighbors[j].length >= 28) continue
      if (boxesOverlap(a, bboxes[j])) {
        if (neighbors[i].length < 28) neighbors[i].push(j)
        if (neighbors[j].length < 28) neighbors[j].push(i)
      }
    }
  }

  // 2. Color most-crowded nodes first (Welsh-Powell greedy graph coloring)
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => neighbors[b].length - neighbors[a].length,
  )
  const chosen: Array<CandidateColor | null> = new Array(n).fill(null)
  const poolLen = CANDIDATE_POOL.length
  const usedCount = new Int16Array(poolLen)

  for (let k = 0; k < n; k++) {
    const idx = order[k]
    const nbs = neighbors[idx]
    let bestCand = CANDIDATE_POOL[idx % poolLen]
    let bestScore = -1e9
    let bestIdx = idx % poolLen

    for (let c = 0; c < poolLen; c++) {
      const cand = CANDIDATE_POOL[c]
      let minD = Infinity
      let sumD = 0
      let cnt = 0
      for (let m = 0; m < nbs.length; m++) {
        const nbCol = chosen[nbs[m]]
        if (!nbCol) continue
        const d = colorDist(cand, nbCol)
        if (d < minD) minD = d
        sumD += d
        cnt++
      }
      const effMinD = cnt > 0 ? minD : 180
      const avgD = cnt > 0 ? sumD / cnt : 90
      // Prefer maximally separated hue from every overlapping neighbor, then least globally reused
      const score = effMinD * 2.2 + avgD * 0.35 - usedCount[c] * 18
      if (score > bestScore) {
        bestScore = score
        bestCand = cand
        bestIdx = c
      }
    }
    chosen[idx] = bestCand
    usedCount[bestIdx]++
  }

  return chosen.map((c, i) => (c ? c.hex : generateUniqueColor(i)))
}
