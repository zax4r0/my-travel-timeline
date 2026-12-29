import { haversineKm } from './geometry'
import { isAirportRelatedLeg } from './placeGazetteer'
import type { SmartSuggestion, TravelLeg } from './types'

export const FINALE_OUTRO_SEC = 3.0
export const MAX_CUSTOM_LEG_SEC = 3.0
export const MIN_CUSTOM_LEG_SEC = 0.25

/**
 * Smooth, cliff-free documentary pacing curve for 1× playback.
 * Every factor scales continuously (zero abrupt step jumps between distances or repeat counts).
 * Go-arounds, loops, walks & detailed local drives automatically receive extra breathing room.
 */
function computeLegWeight(leg: TravelLeg, repeatIndex: number): number {
  const km = Math.max(1, leg.km)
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

  return Math.max(1.8, Math.min(leg.mode === 'FLYING' ? 16.0 : 13.0, base))
}

/**
 * Compute per-leg durations for all visible legs.
 *  - Honors custom pinned highlight durations (0.25–3.0s).
 *  - When `targetDurationSec > 0` (e.g., 15s, 30s, 35s, 60s), scales unpinned legs
 *    proportionally so `totalLegDuration + FINALE_OUTRO_SEC === targetDurationSec`.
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
    const key = leg.patternKey || `${leg.mode}-${Math.round(leg.km / 10)}`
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

  if (targetDurationSec <= 0) {
    return {
      durations: legs.map((_, i) => (isCustom[i] ? customVals[i] : rawWeights[i])),
      isCustom,
    }
  }

  const availableForLegs = Math.max(3, targetDurationSec - FINALE_OUTRO_SEC)
  let pinnedTotal = 0
  let unpinnedWeightSum = 0
  for (let i = 0; i < legs.length; i++) {
    if (isCustom[i]) pinnedTotal += customVals[i]
    else unpinnedWeightSum += rawWeights[i]
  }

  const remainingBudget = Math.max(1.2, availableForLegs - pinnedTotal)
  const scale = unpinnedWeightSum > 0 ? remainingBudget / unpinnedWeightSum : 1

  const durations = legs.map((leg, i) => {
    if (isCustom[i]) return customVals[i]
    const maxSec = leg.mode === 'FLYING' ? (leg.km > 1200 ? 15.0 : 9.5) : leg.km > 400 ? 7.5 : 5.2
    return Math.max(0.55, Math.min(maxSec, rawWeights[i] * scale))
  })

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
  if (allLegs.length === 0) return null
  const effectiveTarget = targetSec > 0 ? targetSec : 45
  const travelBudget = Math.max(4, effectiveTarget - FINALE_OUTRO_SEC)
  // Comfort floor (avg sec per leg) adapts gently to selected reel duration
  const minComfortSecPerLeg =
    effectiveTarget <= 20 ? 1.35 : effectiveTarget <= 35 ? 1.65 : effectiveTarget <= 60 ? 1.9 : 2.15
  const maxByComfort = Math.max(4, Math.floor(travelBudget / minComfortSecPerLeg))

  // Build flight-date neighborhood set (incl. +/- 1 day for red-eye airport transfers)
  const flightDateSet = new Set<string>()
  for (const leg of allLegs) {
    if (leg.mode !== 'FLYING') continue
    flightDateSet.add(leg.date)
    const ms = Date.parse(`${leg.date}T12:00:00Z`)
    if (Number.isFinite(ms)) {
      flightDateSet.add(new Date(ms - 86_400_000).toISOString().slice(0, 10))
      flightDateSet.add(new Date(ms + 86_400_000).toISOString().slice(0, 10))
    }
  }

  const majorAnchors = allLegs
    .filter((l) => (l.mode === 'FLYING' || l.km >= 120) && l.coords.length >= 2)
    .flatMap((l) => [l.coords[0], l.coords[l.coords.length - 1]])

  const mustKeep: Array<{ leg: TravelLeg; index: number }> = []
  const mustKeepIds = new Set<string>()
  const coveredMonths = new Set<string>()
  const coveredRegions = new Set<string>()
  const corridorSeen = new Map<string, number>()
  const candidates: Array<{ leg: TravelLeg; index: number; score: number }> = []

  const monthKeyOf = (leg: TravelLeg): string | null =>
    /^\d{4}-\d{2}/.test(leg.date) ? leg.date.slice(0, 7) : leg.month && leg.month !== 'Unknown' ? leg.month : null
  const regionKeyOf = (leg: TravelLeg): string | null => {
    const pt = leg.coords[leg.coords.length - 1]
    return pt ? `${Math.round(pt[0] * 2) / 2},${Math.round(pt[1] * 2) / 2}` : null
  }

  allLegs.forEach((leg, index) => {
    const key = leg.patternKey || leg.id
    const rep = corridorSeen.get(key) || 0
    corridorSeen.set(key, rep + 1)

    const airportConnected = isAirportRelatedLeg(leg)
    // HARD GUARANTEE 1: Always preserve EVERY flight AND every flight-day/non-noise airport transfer
    if (
      leg.mode === 'FLYING' ||
      (airportConnected && (flightDateSet.has(leg.date) || !leg.patternHint) && leg.km >= 3)
    ) {
      mustKeep.push({ leg, index })
      mustKeepIds.add(leg.id)
      const mk = monthKeyOf(leg)
      if (mk) coveredMonths.add(mk)
      const rk = regionKeyOf(leg)
      if (rk) coveredRegions.add(rk)
      return
    }

    let score = Math.log1p(leg.km) * 14
    if (leg.spot) score += 28
    if (airportConnected) score += 75
    if (!leg.patternHint) score += 45
    else score -= 60

    // Reward ~40–60 km regional stepping-stone legs that bridge clusters smoothly
    if (leg.km >= 32 && leg.km <= 78 && rep === 0) {
      score += 38
      if (leg.coords.length >= 2 && majorAnchors.length > 0) {
        const s = leg.coords[0]
        const nearHub = majorAnchors.some((a) => {
          const d = haversineKm(s, a)
          return d >= 18 && d <= 85
        })
        if (nearHub) score += 26
      }
    }

    if (rep === 0) score += 22
    else if (rep >= 3) score -= Math.min(38, rep * 7)
    candidates.push({ leg, index, score })
  })

  // HARD GUARANTEE 2: Every active month (Jan–Dec) gets at least one trip — picking the
  // longest/best leg in that month even if it would otherwise be auto-hidden.
  const bestByMonth = new Map<string, { leg: TravelLeg; index: number; rank: number }>()
  for (const c of candidates) {
    const mk = monthKeyOf(c.leg)
    if (!mk || coveredMonths.has(mk)) continue
    const rank = (c.leg.patternHint ? 0 : 1000) + c.leg.km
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

  // Dynamically rank remaining trips with geographic novelty bonus & pack to fit selected time
  const pool = candidates
    .filter((c) => !mustKeepIds.has(c.leg.id))
    .map((c) => {
      const rk = regionKeyOf(c.leg)
      return { ...c, score: c.score + (rk && !coveredRegions.has(rk) ? 20 : 0) }
    })
    .sort((a, b) => b.score - a.score)

  const extraSlots = Math.max(0, Math.min(pool.length, maxByComfort - mustKeep.length))
  const extraPicked: Array<{ leg: TravelLeg; index: number }> = []
  let accWeight = mustKeep.reduce((sum, item) => sum + computeLegWeight(item.leg, 0), 0)

  // Pack extra trips until either comfort slot limit OR natural pacing budget (~1.12x natural weight) is reached
  for (const item of pool) {
    if (extraPicked.length >= extraSlots) break
    const w = computeLegWeight(item.leg, 0)
    // Always fill clearly worthwhile headline trips when plenty of reel time remains
    if (effectiveTarget >= 60 || extraPicked.length < 2 || accWeight + w <= travelBudget * 2.1) {
      extraPicked.push({ leg: item.leg, index: item.index })
      accWeight += w
    } else if (item.leg.patternHint) {
      continue
    } else {
      extraPicked.push({ leg: item.leg, index: item.index })
      accWeight += w
    }
  }

  const picked = [...mustKeep, ...extraPicked].sort((a, b) => a.index - b.index)
  const recommendedIds = picked.map((p) => p.leg.id)
  const recommendedKm = picked.reduce((acc, p) => acc + p.leg.km, 0)

  const summary = `Best ${recommendedIds.length} trips · ${coveredMonths.size} mo · ${effectiveTarget}s`
  return { targetSec: effectiveTarget, recommendedIds, recommendedKm, summary }
}
