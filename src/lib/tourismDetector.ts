import { latToWorldY, lngToWorldX } from './camera'
import { normalizeLng, unwrapDeltaLng } from './geometry'
import { isAirportRelatedLeg } from './placeGazetteer'
import type { SpotCategory, TouristSpot, TravelLeg } from './types'

const MAX_SPOT_CACHE = 400
const spotCache = new Map<string, TouristSpot | null>()

function setSpotCache(key: string, value: TouristSpot | null): void {
  if (spotCache.has(key)) spotCache.delete(key)
  spotCache.set(key, value)
  if (spotCache.size > MAX_SPOT_CACHE) {
    const oldest = spotCache.keys().next().value
    if (oldest !== undefined) spotCache.delete(oldest)
  }
}

const NOISE_RE =
  /\b(municipality|constituency|district|canton|arrondissement|commune|suburb|census|election|postal|zip code|high school|university|hospital|clinic|company|limited|inc\.|metro station|subway station|railway station|bus station|airport|highway|expressway|list of|history of|demographics|ward \d|inscription|hero stone|plaque|bust of|statue of)\b/i

const CATEGORY_RULES: Array<{ cat: SpotCategory; re: RegExp; weight: number }> = [
  {
    cat: 'beach',
    re: /\b(beach|bay|cove|shore|coast|lagoon|island|cliff|promenade|boardwalk|marina|pier)\b/i,
    weight: 5,
  },
  {
    cat: 'castle',
    re: /\b(castle|fort|fortress|palace|citadel|château|chateau|belfry|citadelle|keep|manor)\b/i,
    weight: 5,
  },
  {
    cat: 'museum',
    re: /\b(museum|gallery|exhibition|aquarium|planetarium|observatory|science cent(?:er|re))\b/i,
    weight: 4,
  },
  {
    cat: 'landmark',
    re: /\b(tower|cathedral|basilica|temple|church|abbey|mosque|synagogue|shrine|pagoda|monument|memorial|arch|square|plaza|piazza|windmill|bridge|lighthouse|opera|theatre|theater|market|bazaar|old town|quarter|canal|harbour|harbor|fountain|stadium|arena|amphitheat(?:er|re))\b/i,
    weight: 5,
  },
  {
    cat: 'viewpoint',
    re: /\b(viewpoint|overlook|lookout|scenic|peak|summit|hill|mountain|falls|waterfall|canyon|gorge|valley|lake|glacier|volcano|crater|dam)\b/i,
    weight: 4,
  },
  {
    cat: 'park',
    re: /\b(park|garden|botanical|arboretum|forest|reserve|sanctuary|national park|zoo)\b/i,
    weight: 3,
  },
]

function bucketCoords(lat: number, lng: number): { bLat: number; bLng: number; key: string } {
  const bLat = Math.round(lat * 80) / 80
  const bLng = Math.round(normalizeLng(lng) * 80) / 80
  return { bLat, bLng, key: `${bLat.toFixed(3)},${bLng.toFixed(3)}` }
}

function classifyWikiTitle(title: string): { category: SpotCategory; score: number } | null {
  if (!title || title.length > 48 || NOISE_RE.test(title)) return null
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(title)) return { category: rule.cat, score: rule.weight }
  }
  return { category: 'spot', score: 1 }
}

/**
 * 100% Free, Zero-API-Key Tourism & Landmark Detector via Wikipedia GeoSearch API.
 * Finds nearby famous landmarks, beaches, forts, castles, museums & parks within ~850m
 * of trip destinations (skipping airports & administrative noise).
 */
async function lookupTouristSpot(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<TouristSpot | null> {
  const { bLat, bLng, key } = bucketCoords(lat, lng)
  if (spotCache.has(key)) return spotCache.get(key) ?? null

  // Send coarse bucketed coordinates (~1.4 km grid) rather than exact GPS
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${bLat.toFixed(3)}|${bLng.toFixed(3)}&gsradius=1200&gslimit=6&format=json&origin=*`
  try {
    const res = await fetch(url, { signal })
    if (!res.ok) {
      // Do not negative-cache transient rate limits or server errors
      if (res.status !== 429 && res.status < 500) {
        setSpotCache(key, null)
      }
      return null
    }
    const data = (await res.json()) as {
      query?: { geosearch?: Array<{ title: string; lat: number; lon: number; dist: number }> }
    }
    const items = data.query?.geosearch || []
    let best: { item: (typeof items)[number]; category: SpotCategory; score: number } | null = null

    for (const item of items) {
      const cls = classifyWikiTitle(item.title)
      if (!cls) continue
      const proxBonus = item.dist < 250 ? 2.5 : item.dist < 550 ? 1.2 : 0
      const total = cls.score + proxBonus
      if (cls.score >= 3 || item.dist < 320) {
        if (!best || total > best.score) best = { item, category: cls.category, score: total }
      }
    }

    if (!best) {
      setSpotCache(key, null)
      return null
    }
    const cleanName = best.item.title.replace(/\s*\([^)]*\)$/, '').trim()
    const spot: TouristSpot = {
      name: cleanName,
      category: best.category,
      lat: best.item.lat,
      lng: best.item.lon,
    }
    setSpotCache(key, spot)
    return spot
  } catch {
    return null
  }
}

/**
 * Enrich visible / non-airport trip destinations with detected tourist spots & landmarks.
 * Runs in bounded parallel batches of 4 and caches results onto `TravelLeg.spot` in IndexedDB.
 */
export async function enrichLegsWithTouristSpots(
  legs: TravelLeg[],
  priorityIds: Set<string>,
  signal?: AbortSignal,
): Promise<{ legs: TravelLeg[]; updatedCount: number }> {
  const candidates = legs.filter(
    (leg) =>
      !leg.spot &&
      leg.mode === 'GROUND' &&
      leg.coords.length >= 2 &&
      priorityIds.has(leg.id) &&
      !isAirportRelatedLeg(leg) &&
      leg.cityEnd !== 'Home' &&
      leg.cityEnd !== 'Work',
  )
  if (candidates.length === 0) return { legs, updatedCount: 0 }

  const uniquePoints = new Map<string, { lat: number; lng: number }>()
  for (const leg of candidates) {
    const end = leg.coords[leg.coords.length - 1]
    const { bLat, bLng, key: k } = bucketCoords(end[0], end[1])
    if (!uniquePoints.has(k)) uniquePoints.set(k, { lat: bLat, lng: bLng })
  }

  const tasks = Array.from(uniquePoints.entries()).slice(0, 48)
  const resolved = new Map<string, TouristSpot>()
  let cursor = 0

  const workers = Array.from({ length: Math.min(4, tasks.length) }, async () => {
    while (cursor < tasks.length && !signal?.aborted) {
      const pair = tasks[cursor++]
      if (!pair) break
      const [key, pt] = pair
      const spot = await lookupTouristSpot(pt.lat, pt.lng, signal)
      if (spot) resolved.set(key, spot)
    }
  })
  await Promise.all(workers)

  if (resolved.size === 0) return { legs, updatedCount: 0 }

  let updatedCount = 0
  const nextLegs = legs.map((leg) => {
    if (leg.spot || leg.coords.length < 2) return leg
    const end = leg.coords[leg.coords.length - 1]
    const { key: k } = bucketCoords(end[0], end[1])
    const spot = resolved.get(k)
    if (!spot) return leg
    updatedCount++
    return { ...leg, spot }
  })

  return { legs: nextLegs, updatedCount }
}

const SPOT_ACCENTS: Record<SpotCategory, string> = {
  beach: '#38bdf8',
  castle: '#fbbf24',
  museum: '#c084fc',
  landmark: '#f472b6',
  viewpoint: '#34d399',
  park: '#4ade80',
  spot: '#fbbf24',
}

/** Compact overly verbose Wikipedia titles so map labels stay clean & editorial. */
function formatShortSpotName(raw: string): string {
  // Drop trailing ", CityName" suffix (e.g. "ISKCON Temple, Bengaluru" -> "ISKCON Temple")
  const trimmed = raw.split(',')[0].trim() || raw.trim()
  if (trimmed.length <= 24) return trimmed
  const cut = trimmed.slice(0, 23)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > 10 ? cut.slice(0, lastSpace) : cut).trim()}…`
}

/**
 * Draw refined, editorial tourist landmark pins & outlined floating labels
 * matching the clean city typography (no heavy bordered boxes, smart zoom & collision hiding).
 */
export function drawTouristSpotMarkers(
  ctx: CanvasRenderingContext2D,
  spots: TouristSpot[],
  camLng: number,
  scale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
  width: number,
  height: number,
  project3D?: ((lat: number, lng: number) => [number, number] | null) | null,
): void {
  if (spots.length === 0) return
  const approxZoom = Math.log2(Math.max(1, scale) / 256)
  // At wide city/regional zoom show only delicate diamond pins; show names once zoomed closer
  const showText = approxZoom >= 11.4

  ctx.save()
  ctx.font = '600 10.5px "Geist Variable", -apple-system, sans-serif'
  ctx.textBaseline = 'middle'
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []

  // Soft keep-out box around the screen center to avoid colliding over the moving vehicle / +km badge
  const centerKeepOut = { x1: cx - 54, y1: cy - 30, x2: cx + 54, y2: cy + 44 }

  for (let i = 0; i < spots.length; i++) {
    const s = spots[i]
    let px: number
    let py: number
    if (project3D) {
      const p = project3D(s.lat, s.lng)
      if (!p) continue
      px = p[0]
      py = p[1]
    } else {
      const lng = camLng + unwrapDeltaLng(s.lng - camLng)
      px = cx + (lngToWorldX(lng, scale) - centerWX)
      py = cy + (latToWorldY(s.lat, scale) - centerWY)
    }
    if (px < 16 || px > width - 16 || py < 88 || py > height - 48) continue

    const accent = SPOT_ACCENTS[s.category] ?? SPOT_ACCENTS.spot
    // Subtle glowing diamond landmark pin
    ctx.globalAlpha = 0.92
    ctx.fillStyle = accent
    ctx.beginPath()
    ctx.moveTo(px, py - 4.2)
    ctx.lineTo(px + 3.8, py)
    ctx.lineTo(px, py + 4.2)
    ctx.lineTo(px - 3.8, py)
    ctx.closePath()
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.strokeStyle = 'rgba(9, 9, 11, 0.85)'
    ctx.stroke()

    if (!showText) continue

    const label = formatShortSpotName(s.name)
    const tw = ctx.measureText(label).width
    const lh = 13
    // 4-direction placement candidates (right, left, top, bottom)
    const candidates: Array<{
      x: number
      y: number
      align: CanvasTextAlign
      box: { x1: number; y1: number; x2: number; y2: number }
    }> = [
      {
        x: px + 8,
        y: py,
        align: 'left',
        box: { x1: px + 6, y1: py - lh * 0.5, x2: px + 10 + tw, y2: py + lh * 0.5 },
      },
      {
        x: px - 8,
        y: py,
        align: 'right',
        box: { x1: px - 10 - tw, y1: py - lh * 0.5, x2: px - 6, y2: py + lh * 0.5 },
      },
      {
        x: px,
        y: py - 11,
        align: 'center',
        box: {
          x1: px - tw * 0.5 - 2,
          y1: py - 11 - lh * 0.5,
          x2: px + tw * 0.5 + 2,
          y2: py - 11 + lh * 0.5,
        },
      },
      {
        x: px,
        y: py + 12,
        align: 'center',
        box: {
          x1: px - tw * 0.5 - 2,
          y1: py + 12 - lh * 0.5,
          x2: px + tw * 0.5 + 2,
          y2: py + 12 + lh * 0.5,
        },
      },
    ]

    const collides = (
      a: { x1: number; y1: number; x2: number; y2: number },
      b: { x1: number; y1: number; x2: number; y2: number },
    ) => !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2)

    const picked = candidates.find(
      (c) =>
        c.box.x1 >= 10 &&
        c.box.x2 <= width - 10 &&
        c.box.y1 >= 84 &&
        c.box.y2 <= height - 42 &&
        !collides(c.box, centerKeepOut) &&
        !boxes.some((b) => collides(c.box, b)),
    )
    if (!picked) continue

    boxes.push({
      x1: picked.box.x1 - 3,
      y1: picked.box.y1 - 2,
      x2: picked.box.x2 + 3,
      y2: picked.box.y2 + 2,
    })

    // Crisp dark halo stroke + clean off-white editorial text (matches city labels cleanly!)
    const drawX = Math.max(4, Math.min(width - 4, picked.x))
    ctx.textAlign = picked.align
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(7, 9, 14, 0.9)'
    ctx.globalAlpha = 0.95
    ctx.strokeText(label, drawX, picked.y)
    ctx.fillStyle = '#f1f5f9'
    ctx.fillText(label, drawX, picked.y)
  }
  ctx.restore()
}
