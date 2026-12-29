import { haversineKm } from './geometry'
import { isAirportRelatedLeg } from './placeGazetteer'
import type { SmartSuggestion, TravelLeg } from './types'

export const FINALE_OUTRO_SEC = 3.0
export const MAX_CUSTOM_LEG_SEC = 3.0
export const MIN_CUSTOM_LEG_SEC = 0.25

/**
 * Calm, documentary-grade distance-weighted base duration for 1× playback.
 * Longer distances deliberately take noticeably longer for slow, graceful camera moves:
 *   10 km -> ~2.0s | 50 km -> ~3.3s | 400 km -> ~5.6s | 1,500 km -> ~8.2s | 4,000+ km -> ~10.8-12.5s
 */
function computeLegWeight(leg: TravelLeg, repeatIndex: number): number {
  const km = Math.max(1, leg.km)
  const logFactor = Math.log1p(km) / Math.log1p(450)
  // Extra gentle sublinear distance stretch so long corridors & flights glide slowly
  const longStretch = km > 120 ? Math.pow((km - 120) / 1000, 0.58) * 1.45 : 0
  let base = 1.45 + logFactor * 2.85 + longStretch

  if (leg.mode === 'FLYING') {
    base *= km > 2000 ? 1.95 : km > 800 ? 1.75 : 1.55
  } else if (km >= 35 && km <= 75) {
    // Stepping-stone regional hops (~40–60 km) get clean breathing room for smooth easing
    base *= 1.12
  } else if (km < 20) {
    base *= 0.85
  }

  // Repeated trips along the same corridor play gracefully faster
  if (repeatIndex >= 1) {
    base *= repeatIndex === 1 ? 0.78 : 0.62
  }

  return Math.max(1.2, Math.min(leg.mode === 'FLYING' ? 16.0 : 11.5, base))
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
 * Smart Reel Pick Suggester with Guaranteed Flights + Airports & ~40–60 km Stepping Stones:
 *  1. NEVER misses any flight (`mode === 'FLYING'`) or airport transfer/hub connection!
 *  2. Fills remaining Reel slots with top-scoring inter-city trips + ~40–60 km stepping stones
 *     so camera transitions glide smoothly across regional clusters.
 */
export function computeSmartSuggestion(
  allLegs: TravelLeg[],
  targetSec: number,
): SmartSuggestion | null {
  if (allLegs.length === 0) return null
  const effectiveTarget = targetSec > 0 ? targetSec : 35
  const travelSec = Math.max(6, effectiveTarget - FINALE_OUTRO_SEC)
  const idealCount = Math.max(6, Math.min(allLegs.length, Math.round(travelSec * 0.44)))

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
  const corridorSeen = new Map<string, number>()
  const candidates: Array<{ leg: TravelLeg; index: number; score: number }> = []

  allLegs.forEach((leg, index) => {
    const key = leg.patternKey || leg.id
    const rep = corridorSeen.get(key) || 0
    corridorSeen.set(key, rep + 1)

    const airportConnected = isAirportRelatedLeg(leg)
    // HARD GUARANTEE: Always preserve EVERY flight AND every flight-day/non-noise airport transfer
    if (
      leg.mode === 'FLYING' ||
      (airportConnected && (flightDateSet.has(leg.date) || !leg.patternHint) && leg.km >= 3)
    ) {
      mustKeep.push({ leg, index })
      return
    }

    let score = Math.log1p(leg.km) * 14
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

  candidates.sort((a, b) => b.score - a.score)
  const extraSlots = Math.max(0, idealCount - mustKeep.length)
  const picked = [...mustKeep, ...candidates.slice(0, extraSlots)].sort((a, b) => a.index - b.index)
  const recommendedIds = picked.map((p) => p.leg.id)
  const recommendedKm = picked.reduce((acc, p) => acc + p.leg.km, 0)

  const summary = `Best ${recommendedIds.length} trips (all flights & airports) for ${effectiveTarget}s`
  return { targetSec: effectiveTarget, recommendedIds, recommendedKm, summary }
}
