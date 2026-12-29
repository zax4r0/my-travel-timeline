import type { CSSProperties, MouseEvent } from 'react'

interface PillSwitchProps {
  checked: boolean
  color?: string
  onToggle: (e: MouseEvent<HTMLButtonElement>) => void
  ariaLabel?: string
  title?: string
  id?: string
}

/**
 * Accessible iOS-style pill toggle switch animated purely on GPU `transform`.
 */
export function PillSwitch({
  checked,
  color = '#22d3ee',
  onToggle,
  ariaLabel,
  title,
  id,
}: PillSwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      title={title}
      onClick={onToggle}
      style={{ '--switch-color': color } as CSSProperties}
      className="pill-switch relative h-[22px] w-[40px] shrink-0 cursor-pointer rounded-full border border-white/15 bg-track-off p-0"
    >
      <span className="pill-switch-thumb pointer-events-none absolute top-[2px] left-[2px] h-4 w-4 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.45)]" />
    </button>
  )
}
