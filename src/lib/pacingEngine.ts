import type { SmartSuggestion, TravelLeg } from './types'

export const FINALE_OUTRO_SEC = 3.0
export const MAX_CUSTOM_LEG_SEC = 3.0
export const MIN_CUSTOM_LEG_SEC = 0.25

/**
 * Smart distance-weighted + repetition-aware base duration weight for a single leg.
 *
 * - Uses logarithmic distance scaling so huge flights breathe while tiny hops zip fast.
 * - Repeated corridors (e.g., 10× sleeper bus) play progressively faster after the 1st leg
 *   so repeated ribbons sweep smoothly without dragging out the Reel.
 */
function computeLegWeight(leg: TravelLeg, repeatIndex: number): number {
  const distFactor = Math.log1p(Math.max(1, leg.km)) / Math.log1p(500) // ~0.3 for 5km, 1.0 for 500km, 1.45 for 5000km
  let base = 0.55 + distFactor * 0.95

  if (leg.mode === 'FLYING') {
    base *= leg.km > 1500 ? 1.45 : 1.18
  } else if (leg.km < 25) {
    base *= 0.65
  }

  // Repeated trips along the same corridor play noticeably faster (time-lapse ribbon effect)
  if (repeatIndex >= 1) {
    base *= repeatIndex === 1 ? 0.68 : 0.48
  }

  return Math.max(0.28, Math.min(2.6, base))
}

/**
 * Compute per-leg durations for all visible legs.
 *
 * - Honors any user-pinned highlight durations (`legDurationOverrides`, clamped to 0.25–3.0s).
 * - When `targetDurationSec > 0` (e.g., 15s, 30s, 60s), automatically scales all non-pinned
 *   legs proportionally so `totalLegDuration + FINALE_OUTRO_SEC === targetDurationSec`!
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

  // Auto mode (targetDurationSec <= 0): use natural smart distance-weighted durations
  if (targetDurationSec <= 0) {
    return {
      durations: legs.map((_, i) => (isCustom[i] ? customVals[i] : rawWeights[i])),
      isCustom,
    }
  }

  // Fit-to-target mode: reserve 3.0s for the pure-black 3-cluster finale outro
  const availableForLegs = Math.max(3, targetDurationSec - FINALE_OUTRO_SEC)
  let pinnedTotal = 0
  let unpinnedWeightSum = 0
  for (let i = 0; i < legs.length; i++) {
    if (isCustom[i]) pinnedTotal += customVals[i]
    else unpinnedWeightSum += rawWeights[i]
  }

  const remainingBudget = Math.max(1.2, availableForLegs - pinnedTotal)
  const scale = unpinnedWeightSum > 0 ? remainingBudget / unpinnedWeightSum : 1

  const durations = legs.map((_, i) => {
    if (isCustom[i]) return customVals[i]
    // Clamp gracefully so huge leg counts stay watchable and sparse reels don't stall
    return Math.max(0.14, Math.min(3.0, rawWeights[i] * scale))
  })

  return { durations, isCustom }
}

/**
 * Smart Reel Pick Suggester: given all uploaded legs and a target video length
 * (e.g., 15s, 30s, 60s), ranks every trip by storytelling impact (flights, unique
 * inter-city journeys, distance, non-noise) and suggests the optimal curated set.
 */
export function computeSmartSuggestion(
  allLegs: TravelLeg[],
  targetSec: number,
): SmartSuggestion | null {
  if (allLegs.length === 0) return null
  const effectiveTarget = targetSec > 0 ? targetSec : 30
  const travelSec = Math.max(5, effectiveTarget - FINALE_OUTRO_SEC)

  // Target ideal count (~0.85s–1.2s avg per leg feels punchy & cinematic for Reels)
  const idealCount = Math.max(6, Math.min(allLegs.length, Math.round(travelSec * 0.95)))

  const corridorSeen = new Map<string, number>()
  const scored = allLegs.map((leg) => {
    const key = leg.patternKey || leg.id
    const rep = corridorSeen.get(key) || 0
    corridorSeen.set(key, rep + 1)

    let score = Math.log1p(leg.km) * 14
    if (leg.mode === 'FLYING') score += 90
    if (!leg.patternHint) score += 45
    else score -= 65 // Penalize auto-detected commutes/loops/errands
    if (rep === 0) score += 25 // Reward first occurrence of each corridor
    else if (rep >= 3) score -= Math.min(35, rep * 6)
    return { leg, score }
  })

  scored.sort((a, b) => b.score - a.score)
  const picked = scored.slice(0, idealCount)
  const recommendedIds = picked.map((p) => p.leg.id)
  const recommendedKm = picked.reduce((acc, p) => acc + p.leg.km, 0)

  const summary = `Best ${recommendedIds.length} trips for a ${effectiveTarget}s Reel`
  return { targetSec: effectiveTarget, recommendedIds, recommendedKm, summary }
}
