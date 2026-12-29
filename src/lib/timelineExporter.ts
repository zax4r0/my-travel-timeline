import type { PersistedPrefs, TravelLeg } from './types'

export const EXPORT_FORMAT_ID = 'my-timeline-processed'
export const EXPORT_FORMAT_VERSION = 1

export interface ExportedTimelineBundle {
  format: typeof EXPORT_FORMAT_ID
  version: typeof EXPORT_FORMAT_VERSION
  exportedAt: string
  title: string
  stats: {
    totalLegs: number
    visibleLegs: number
    totalKm: number
    visibleKm: number
    dateRange: { start: string | null; end: string | null }
  }
  legs: TravelLeg[]
  defaultAutoHidePatterns: Record<string, boolean>
  uploadStatus: string | null
  prefs?: Partial<PersistedPrefs>
}

export type ExportScope = 'all' | 'visible'

function isValidLegShape(leg: unknown): leg is TravelLeg {
  if (!leg || typeof leg !== 'object') return false
  const rec = leg as Record<string, unknown>
  if (
    typeof rec.id !== 'string' ||
    typeof rec.date !== 'string' ||
    typeof rec.month !== 'string' ||
    typeof rec.label !== 'string' ||
    typeof rec.source !== 'string' ||
    typeof rec.color !== 'string' ||
    (rec.mode !== 'FLYING' && rec.mode !== 'GROUND') ||
    typeof rec.km !== 'number' ||
    !Number.isFinite(rec.km) ||
    !Array.isArray(rec.coords)
  ) {
    return false
  }
  return rec.coords.every(
    (c) =>
      Array.isArray(c) &&
      c.length >= 2 &&
      typeof c[0] === 'number' &&
      Number.isFinite(c[0]) &&
      typeof c[1] === 'number' &&
      Number.isFinite(c[1]),
  )
}

/** Type guard detecting a previously exported processed timeline JSON bundle. */
export function isExportedTimelineBundle(json: unknown): json is ExportedTimelineBundle {
  if (!json || typeof json !== 'object') return false
  const rec = json as Record<string, unknown>
  return (
    rec.format === EXPORT_FORMAT_ID &&
    rec.version === EXPORT_FORMAT_VERSION &&
    Array.isArray(rec.legs) &&
    rec.legs.every(isValidLegShape)
  )
}

/** Build a safe Unicode-preserving lowercase filename slug from the timeline title. */
export function buildExportFilename(title: string, scope: ExportScope): string {
  const slug = (title || 'travel-timeline')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  const now = new Date()
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const suffix = scope === 'visible' ? 'timeline' : 'processed'
  return `${slug || 'travel-timeline'}-${suffix}-${day}.json`
}

/**
 * Package either the full processed dataset (all legs + roads + weather + spots + prefs)
 * or only the currently visible curated timeline into a portable JSON bundle.
 */
export function buildProcessedExportBundle(params: {
  title: string
  scope: ExportScope
  allLegs: TravelLeg[]
  visibleLegs: TravelLeg[]
  defaultAutoHidePatterns: Record<string, boolean>
  uploadStatus: string | null
  prefs?: Partial<PersistedPrefs>
}): ExportedTimelineBundle {
  const { title, scope, allLegs, visibleLegs, defaultAutoHidePatterns, uploadStatus, prefs } =
    params

  const targetLegs = scope === 'visible' ? visibleLegs : allLegs
  const visibleIdSet = new Set(visibleLegs.map((l) => l.id))
  const totalKm = Math.round(
    targetLegs.reduce((sum, l) => sum + (Number.isFinite(l.km) ? l.km : 0), 0),
  )
  let visibleCount = 0
  let visibleKmRaw = 0
  for (const l of targetLegs) {
    if (visibleIdSet.has(l.id)) {
      visibleCount++
      visibleKmRaw += Number.isFinite(l.km) ? l.km : 0
    }
  }
  const visibleKm = Math.round(visibleKmRaw)

  const dates = targetLegs
    .map((l) => l.date)
    .filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d))
    .sort()

  return {
    format: EXPORT_FORMAT_ID,
    version: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    title,
    stats: {
      totalLegs: targetLegs.length,
      visibleLegs: visibleCount,
      totalKm,
      visibleKm,
      dateRange: {
        start: dates[0] ?? null,
        end: dates[dates.length - 1] ?? null,
      },
    },
    legs: targetLegs,
    defaultAutoHidePatterns: { ...defaultAutoHidePatterns },
    uploadStatus,
    prefs: scope === 'all' ? prefs : undefined,
  }
}

/** Trigger an immediate local JSON file download (zero server round-trip). */
export function downloadJsonBundle(bundle: ExportedTimelineBundle, filename: string): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  // Delay revoke slightly so Safari/Firefox finish reading the blob
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
