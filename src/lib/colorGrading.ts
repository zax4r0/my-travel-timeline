import type { ColorGradePreset } from './types'

export interface ColorGradeMeta {
  id: ColorGradePreset
  label: string
  shaderIndex: number
  cssFilter: string
  description: string
}

export const COLOR_GRADES: ColorGradeMeta[] = [
  {
    id: 'cinematic',
    label: 'Cinema',
    shaderIndex: 1,
    cssFilter: 'contrast(1.07) saturate(1.12) brightness(1.02)',
    description: 'Balanced S-curve, lifted blacks & warm/cool split (safe for H.264/IG)',
  },
  {
    id: 'vibrant',
    label: 'Vibrant',
    shaderIndex: 2,
    cssFilter: 'contrast(1.10) saturate(1.24) brightness(1.03)',
    description: 'Crisp high-pop color grade built for Reels & social feeds',
  },
  {
    id: 'film',
    label: 'Film',
    shaderIndex: 3,
    cssFilter: 'contrast(1.04) saturate(1.04) sepia(0.08) brightness(1.02)',
    description: 'Warm golden-teal travel film look with soft shadow roll-off',
  },
  {
    id: 'natural',
    label: 'Natural',
    shaderIndex: 0,
    cssFilter: 'none',
    description: 'Neutral ungraded source map colors',
  },
]

export const COLOR_GRADE_BY_ID: Record<ColorGradePreset, ColorGradeMeta> = {
  cinematic: COLOR_GRADES[0],
  vibrant: COLOR_GRADES[1],
  film: COLOR_GRADES[2],
  natural: COLOR_GRADES[3],
}
