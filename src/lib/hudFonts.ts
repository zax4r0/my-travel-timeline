import type { HudFontId } from './types'

export interface HudFontSpec {
  id: HudFontId
  label: string
  family: string
  weight: number
  tracking: string
  /** Relative size multiplier so condensed/wide fonts feel optically matched. */
  scale: number
}

export const HUD_FONTS: HudFontSpec[] = [
  {
    id: 'geist',
    label: 'Geist',
    family: '"Geist Variable", -apple-system, sans-serif',
    weight: 800,
    tracking: '-0.035em',
    scale: 1,
  },
  {
    id: 'oswald',
    label: 'Oswald',
    family: '"Oswald Variable", -apple-system, sans-serif',
    weight: 700,
    tracking: '0.01em',
    scale: 1.14,
  },
  {
    id: 'syne',
    label: 'Syne',
    family: '"Syne Variable", -apple-system, sans-serif',
    weight: 800,
    tracking: '-0.03em',
    scale: 0.96,
  },
  {
    id: 'space',
    label: 'Space',
    family: '"Space Grotesk Variable", -apple-system, sans-serif',
    weight: 700,
    tracking: '-0.035em',
    scale: 1.02,
  },
  {
    id: 'playfair',
    label: 'Playfair',
    family: '"Playfair Display Variable", Georgia, serif',
    weight: 800,
    tracking: '-0.02em',
    scale: 1.04,
  },
  {
    id: 'mono',
    label: 'Mono',
    family: '"Geist Mono Variable", ui-monospace, monospace',
    weight: 700,
    tracking: '-0.04em',
    scale: 0.94,
  },
]

export const HUD_FONT_BY_ID: Record<HudFontId, HudFontSpec> = Object.fromEntries(
  HUD_FONTS.map((f) => [f.id, f]),
) as Record<HudFontId, HudFontSpec>

export function isValidHudFont(v: unknown): v is HudFontId {
  return typeof v === 'string' && Object.hasOwn(HUD_FONT_BY_ID, v)
}
