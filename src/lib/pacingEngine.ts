import { haversineKm, normalizeLng } from './geometry'
import { isAirportRelatedLeg } from './placeGazetteer'
import type { SmartSuggestion, TravelLeg } from './types'

export const FINALE_OUTRO_SEC = 3.0
export const MAX_CUSTOM_LEG_SEC = 3.0
export const MIN_CUSTOM_LEG_SEC = 0.25

/**
 * Safe finite-distance guard: protects scoring & weighting from NaN/negative/corrupt JSON values.
 */
function safeKm(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * Smooth, cliff-free documentary pacing curve for 1× playback.
 * Every factor scales continuously (zero abrupt step jumps between distances or repeat counts).
 * Go-arounds, loops, walks & detailed local drives automatically receive extra breathing room.
 */
function computeLegWeight(leg: TravelLeg, repeatIndex: number): number {
  const km = Math.max(1, safeKm(leg.km))
  const logFactor = Math.log1p(km) / Math.log1p(450)
  // Smooth continuous long-distance stretch (no kink at 120 km)
  const longStretch = Math.pow(Math.max(0, km) / 1100, 0.52) * 1.35
  let base = 1.65 + logFactor * 2.9 + longStretch

  // Smooth continuous flight multiplier (no step jumps at 800 / 2000 km)
  if (leg.mode === 'FLYING') {
    const flightT = Math.max(0, Math.min(1, Math.log1p(km) / Math.log1p(5000)))
    base *= 1.45 + flightT * 0.5
  }

  // Smooth continuous cinema stretch for go-arounds, loops, walks & local exploring
  const chordKm =
    leg.coords.length >= 2
      ? Math.max(0.2, haversineKm(leg.coords[0], leg.coords[leg.coords.length - 1]))
      : km
  const sinuosity = km / chordKm
  const loopBoost = Math.max(0, Math.min(0.42, (sinuosity - 1.15) * 0.36))
  const modeCalm =
    leg.transport === 'walk' || leg.transport === 'run' || leg.transport === 'bike'
      ? 0.28
      : km < 25
        ? 0.14
        : 0
  base *= 1 + loopBoost + modeCalm

  // Gentle diminishing repeat factor (never drops harshly so repeated corridors never jump-cut)
  if (repeatIndex >= 1) {
    base *= Math.max(0.84, 1 - repeatIndex * 0.06)
  }

  // Calibrated 1× documentary pacing (~0.74× of previous speed — right between old 0.5× and 1×)
  return Math.max(2.4, Math.min(leg.mode === 'FLYING' ? 21.0 : 17.0, base * 1.35))
}

function getFallbackRepeatKey(leg: TravelLeg): string {
  if (Array.isArray(leg.coords) && leg.coords.length >= 2) {
    const s = leg.coords[0]
    const e = leg.coords[leg.coords.length - 1]
    if (
      s &&
      e &&
      Number.isFinite(s[0]) &&
      Number.isFinite(s[1]) &&
      Number.isFinite(e[0]) &&
      Number.isFinite(e[1])
    ) {
      const r = (v: number) => (Math.round(v * 20) / 20).toFixed(2)
      const a = `${r(s[0])},${r(normalizeLng(s[1]))}`
      const b = `${r(e[0])},${r(normalizeLng(e[1]))}`
      return `fb-${leg.mode}-${a < b ? `${a}|${b}` : `${b}|${a}`}`
    }
  }
  return `fb-${leg.id}`
}

/**
 * Compute per-leg durations for all visible legs.
 *  - Honors custom pinned highlight durations (0.25–3.0s).
 *  - When `targetDurationSec > 0` (e.g., 15s, 30s, 35s, 60s), uses iterative water-filling
 *    so clamping unpinned legs still hits `targetDurationSec` whenever feasible.
 */
export function computeSmartDurations(
  legs: TravelLeg[],
  targetDurationSec: number,
  legDurationOverrides: Record<string, number>,
): { durations: number[]; isCustom: boolean[] } {
  if (legs.length === 0) return { durations: [], isCustom: [] }

  const seenCorridors = new Map<string, number>()
  const rawWeights: number[] = []
  const isCustom: boolean[] = []
  const customVals: number[] = []

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]
    const key = leg.patternKey || getFallbackRepeatKey(leg)
    const repIdx = seenCorridors.get(key) || 0
    seenCorridors.set(key, repIdx + 1)

    const ov = legDurationOverrides[leg.id]
    if (typeof ov === 'number' && Number.isFinite(ov) && ov > 0) {
      isCustom.push(true)
      customVals.push(Math.max(MIN_CUSTOM_LEG_SEC, Math.min(MAX_CUSTOM_LEG_SEC, ov)))
      rawWeights.push(0)
    } else {
      isCustom.push(false)
      customVals.push(0)
      rawWeights.push(computeLegWeight(leg, repIdx))
    }
  }

  if (targetDurationSec <= 0 || !Number.isFinite(targetDurationSec)) {
    return {
      durations: legs.map((_, i) => (isCustom[i] ? customVals[i] : rawWeights[i])),
      isCustom,
    }
  }

  const availableForLegs = Math.max(3, targetDurationSec - FINALE_OUTRO_SEC)
  const MIN_AUTO_SEC = 0.55
  const durations = new Array<number>(legs.length)
  const maxSecs = new Array<number>(legs.length)
  let pinnedTotal = 0
  let free: number[] = []

  for (let i = 0; i < legs.length; i++) {
    if (isCustom[i]) {
      durations[i] = customVals[i]
      pinnedTotal += customVals[i]
    } else {
      const leg = legs[i]
      const km = safeKm(leg.km)
      maxSecs[i] = leg.mode === 'FLYING' ? (km > 1200 ? 15.0 : 9.5) : km > 400 ? 7.5 : 5.2
      free.push(i)
    }
  }

  let remainingBudget = Math.max(0, availableForLegs - pinnedTotal)
  let minSum = 0
  let maxSum = 0
  for (const idx of free) {
    minSum += MIN_AUTO_SEC
    maxSum += maxSecs[idx]
  }

  if (free.length > 0 && remainingBudget <= minSum) {
    for (const idx of free) durations[idx] = MIN_AUTO_SEC
  } else if (free.length > 0 && remainingBudget >= maxSum) {
    for (const idx of free) durations[idx] = maxSecs[idx]
  } else {
    while (free.length > 0) {
      let wSum = 0
      for (const idx of free) wSum += rawWeights[idx]
      const scale = wSum > 0 ? remainingBudget / wSum : 1
      const nextFree: number[] = []
      let clampedAny = false

      for (const idx of free) {
        const proposed = wSum > 0 ? rawWeights[idx] * scale : remainingBudget / free.length
        if (proposed < MIN_AUTO_SEC) {
          durations[idx] = MIN_AUTO_SEC
          remainingBudget -= MIN_AUTO_SEC
          clampedAny = true
        } else if (proposed > maxSecs[idx]) {
          durations[idx] = maxSecs[idx]
          remainingBudget -= maxSecs[idx]
          clampedAny = true
        } else {
          nextFree.push(idx)
        }
      }

      if (!clampedAny) {
        for (const idx of nextFree) {
          durations[idx] = wSum > 0 ? rawWeights[idx] * scale : remainingBudget / nextFree.length
        }
        break
      }
      free = nextFree
      if (remainingBudget < 0) remainingBudget = 0
    }
  }

  return { durations, isCustom }
}

/**
 * Data-Driven Smart Reel Picker (NO hardcoded trip count):
 *  1. Hard Guarantee 1: NEVER misses any flight (`mode === 'FLYING'`) or airport transfer/hub connection.
 *  2. Hard Guarantee 2: Every active month (Jan–Dec) gets at least one trip (longest/best leg in that month).
 *  3. Time-Budget Packing: Analyzes every remaining trip's distance, landmarks, geographic novelty,
 *     and ~40–60 km stepping stones, then dynamically packs as many trips as comfortably fit
 *     inside the user's selected `targetSec` with cinematic readable pacing.
 */
export function computeSmartSuggestion(
  allLegs: TravelLeg[],
  targetSec: number,
): SmartSuggestion | null {
  // Guard against null/undefined/empty datasets (e.g. mid-reset or corrupt import)
  if (!Array.isArray(allLegs) || allLegs.length === 0) return null
  const safeTarget = Number.isFinite(targetSec) && targetSec > 0 ? targetSec : 45
  const effectiveTarget = Math.max(10, Math.min(600, safeTarget))
  const travelBudget = Math.max(4, effectiveTarget - FINALE_OUTRO_SEC)

  // Scale comfortable slot count directly from the user's selected duration (no hardcoded 20/25!)
  const secPerTrip =
    effectiveTarget <= 20 ? 1.55 : effectiveTarget <= 35 ? 1.7 : effectiveTarget <= 60 ? 1.85 : 2.05
  const targetSlots = Math.max(4, Math.min(allLegs.length, Math.round(travelBudget / secPerTrip)))

  // INVARIANT: Build flight-date neighborhood (+/- 1 day) so red-eye/midnight airport
  // transfers stay paired with their flight and a plane NEVER appears to depart from a road.
  const flightDateSet = new Set<string>()
  for (const leg of allLegs) {
    if (!leg || leg.mode !== 'FLYING' || !leg.date) continue
    flightDateSet.add(leg.date)
    const ms = Date.parse(`${leg.date}T12:00:00Z`)
    if (Number.isFinite(ms)) {
      flightDateSet.add(new Date(ms - 86_400_000).toISOString().slice(0, 10))
      flightDateSet.add(new Date(ms + 86_400_000).toISOString().slice(0, 10))
    }
  }

  const mustKeep: Array<{ leg: TravelLeg; index: number }> = []
  const mustKeepIds = new Set<string>()
  const coveredMonths = new Set<string>()
  const coveredRegions = new Set<string>()
  const corridorSeen = new Map<string, number>()

  const monthKeyOf = (leg: TravelLeg): string | null =>
    typeof leg.date === 'string' && /^\d{4}-\d{2}/.test(leg.date)
      ? leg.date.slice(0, 7)
      : leg.month && leg.month !== 'Unknown'
        ? leg.month
        : null
  const regionKeyOf = (leg: TravelLeg): string | null => {
    const pt = Array.isArray(leg.coords) ? leg.coords[leg.coords.length - 1] : null
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null
    return `${Math.round(pt[0] * 1.5) / 1.5},${Math.round(normalizeLng(pt[1]) * 1.5) / 1.5}`
  }

  const majorAnchors = allLegs
    .filter((l) => l && (l.mode === 'FLYING' || safeKm(l.km) >= 120) && Array.isArray(l.coords) && l.coords.length >= 2)
    .flatMap((l) => [l.coords[0], l.coords[l.coords.length - 1]])
    .filter((pt) => pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))

  const candidates: Array<{ leg: TravelLeg; index: number; baseScore: number; corridorKey: string; isAirport: boolean }> = []

  allLegs.forEach((leg, index) => {
    // Edge-case guard: skip null entries, duplicate IDs, or legs with invalid coordinates
    if (!leg || !leg.id || mustKeepIds.has(leg.id) || !Array.isArray(leg.coords) || leg.coords.length === 0) {
      return
    }
    const km = safeKm(leg.km)
    const corridorKey = leg.patternKey || leg.id
    const rep = corridorSeen.get(corridorKey) || 0
    corridorSeen.set(corridorKey, rep + 1)

    const isAirport = isAirportRelatedLeg(leg)
    // INVARIANT 1 (NEVER remove): Always lock every flight AND every flight-day airport
    // transfer (>= 3 km) so flights strictly connect Airport -> Airport from ground trips.
    if (
      leg.mode === 'FLYING' ||
      (isAirport && (flightDateSet.has(leg.date) || !leg.patternHint) && km >= 3)
    ) {
      mustKeep.push({ leg, index })
      mustKeepIds.add(leg.id)
      const mk = monthKeyOf(leg)
      if (mk) coveredMonths.add(mk)
      const rk = regionKeyOf(leg)
      if (rk) coveredRegions.add(rk)
      return
    }

    // Strongly favor unique LONG-DISTANCE journeys over short repeated hops
    let baseScore = Math.log1p(km) * 32 + Math.min(80, km * 0.14)
    if (rep === 0) baseScore += 48
    else baseScore -= Math.min(120, rep * 38)
    if (isAirport) baseScore += 55
    if (leg.spot) baseScore += 22
    if (!leg.patternHint) baseScore += 36
    else baseScore -= 30

    // INVARIANT 2 (NEVER remove): Boost ~40–60 km unique stepping-stone legs near major hubs
    // so long transitions ease through natural intermediate towns instead of jumping cold.
    if (km >= 32 && km <= 78 && rep === 0) {
      baseScore += 42
      if (leg.coords.length >= 2 && majorAnchors.length > 0) {
        const s = leg.coords[0]
        if (s && Number.isFinite(s[0]) && Number.isFinite(s[1])) {
          const nearHub = majorAnchors.some((a) => {
            const d = haversineKm(s, a)
            return d >= 18 && d <= 85
          })
          if (nearHub) baseScore += 28
        }
      }
    }

    candidates.push({ leg, index, baseScore, corridorKey, isAirport })
  })

  // HARD GUARANTEE 2 (for >= 35s reels): Ensure every active month (Jan–Dec) has its longest unique trip
  if (effectiveTarget >= 35) {
    const bestByMonth = new Map<string, { leg: TravelLeg; index: number; rank: number }>()
    for (const c of candidates) {
      const mk = monthKeyOf(c.leg)
      if (!mk || coveredMonths.has(mk)) continue
      const rank = (c.leg.patternHint ? 0 : 1200) + safeKm(c.leg.km)
      const prev = bestByMonth.get(mk)
      if (!prev || rank > prev.rank) {
        bestByMonth.set(mk, { leg: c.leg, index: c.index, rank })
      }
    }
    for (const [mk, entry] of bestByMonth.entries()) {
      coveredMonths.add(mk)
      mustKeep.push({ leg: entry.leg, index: entry.index })
      mustKeepIds.add(entry.leg.id)
      const rk = regionKeyOf(entry.leg)
      if (rk) coveredRegions.add(rk)
    }
  }

  // Greedy diversity-aware picker: repeatedly picks the single best remaining trip,
  // dynamically boosting uncovered regions, uncovered months & unique long-distance corridors
  const picked = [...mustKeep]
  const pool = candidates.filter((c) => !mustKeepIds.has(c.leg.id))
  const pickedCorridors = new Set(mustKeep.map((m) => m.leg.patternKey || m.leg.id))

  while (picked.length < targetSlots && pool.length > 0) {
    let bestIdx = 0
    let bestScore = -1e9
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i]
      const mk = monthKeyOf(c.leg)
      const rk = regionKeyOf(c.leg)
      let score = c.baseScore
      if (mk && !coveredMonths.has(mk)) score += 45
      if (rk && !coveredRegions.has(rk)) score += 35
      if (pickedCorridors.has(c.corridorKey)) score -= 65
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    const [chosen] = pool.splice(bestIdx, 1)
    picked.push({ leg: chosen.leg, index: chosen.index })
    pickedCorridors.add(chosen.corridorKey)
    const mk = monthKeyOf(chosen.leg)
    if (mk) coveredMonths.add(mk)
    const rk = regionKeyOf(chosen.leg)
    if (rk) coveredRegions.add(rk)
  }

  picked.sort((a, b) => a.index - b.index)
  const recommendedIds = picked.map((p) => p.leg.id)
  const recommendedKm = picked.reduce((acc, p) => acc + safeKm(p.leg.km), 0)

  const summary = `Best ${recommendedIds.length} unique trips · ${coveredMonths.size} mo · ${effectiveTarget}s`
  return { targetSec: effectiveTarget, recommendedIds, recommendedKm, summary }
}
