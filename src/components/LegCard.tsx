import { memo, type CSSProperties } from 'react'
import { formatKm } from '../lib/geometry'
import type { LegVisibility, TravelLeg } from '../lib/types'
import { PillSwitch } from './PillSwitch'

interface LegCardProps {
  leg: TravelLeg
  visibility: LegVisibility
  hasManualOverride: boolean
  isActivePlaying: boolean
  effectiveDurationSec?: number
  customDurationSec?: number
  onToggle: (leg: TravelLeg) => void
  onResetOverride: (legId: string) => void
  onSetCustomDuration: (legId: string, sec: number | null) => void
  onJump: (legId: string) => void
}

const HIGHLIGHT_STEPS = [1.5, 2.0, 2.5, 3.0, 0.5] as const

const STATUS_BADGE_STYLES: Record<string, string> = {
  'auto-hidden': 'bg-slate-400/15 text-slate-300',
  'manual-hidden': 'bg-rose-400/20 text-rose-300',
  'keep1-hidden': 'bg-amber-400/20 text-amber-200',
  pinned: 'bg-emerald-400/20 text-emerald-300',
}

/**
 * Memoized Trip Breakdown card (`rerender-memo`).
 * Uses `content-visibility: auto` via `.leg-card-perf` so large uploaded
 * Timeline.json files scroll at 60fps (`rendering-content-visibility`).
 */
export const LegCard = memo(function LegCard({
  leg,
  visibility,
  hasManualOverride,
  isActivePlaying,
  effectiveDurationSec,
  customDurationSec,
  onToggle,
  onResetOverride,
  onSetCustomDuration,
  onJump,
}: LegCardProps) {
  const cycleHighlightDuration = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (customDurationSec === undefined) {
      onSetCustomDuration(leg.id, HIGHLIGHT_STEPS[0])
      return
    }
    const idx = HIGHLIGHT_STEPS.findIndex((s) => Math.abs(s - customDurationSec) < 0.05)
    if (idx === -1 || idx === HIGHLIGHT_STEPS.length - 1) {
      onSetCustomDuration(leg.id, null)
    } else {
      onSetCustomDuration(leg.id, HIGHLIGHT_STEPS[idx + 1])
    }
  }
  const srcClass =
    leg.source === 'GPS'
      ? 'text-accent-cyan'
      : leg.source === 'BOOKING'
        ? 'text-accent-booking'
        : 'text-accent-amber'

  const cardStateClasses = visibility.shown
    ? 'border-white/22 opacity-100'
    : 'border-white/8 opacity-50'

  const activeRingClass = isActivePlaying
    ? 'shadow-[0_0_0_1px_rgba(255,255,255,0.42),0_6px_18px_rgba(0,0,0,0.45)]'
    : ''

  return (
    <div
      className={`leg-card-perf flex items-center gap-2.5 rounded-[14px] border bg-card px-[11px] py-[10px] transition-[opacity,border-color,background-color] duration-200 hover:bg-card-hover ${cardStateClasses} ${activeRingClass}`}
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full transition-colors duration-200"
        style={
          (visibility.shown
            ? {
                background: leg.color,
                boxShadow: `0 0 10px ${leg.color}`,
              }
            : { background: '#475569' }) as CSSProperties
        }
      />

      <div
        className="min-w-0 flex-1 cursor-pointer"
        title="Click to jump to this leg"
        onClick={() => onJump(leg.id)}
      >
        <div
          className={`truncate text-[12.2px] leading-[1.3] font-bold ${
            visibility.shown
              ? 'text-slate-50'
              : 'text-slate-400 line-through decoration-slate-400/55'
          }`}
        >
          {leg.label}
        </div>

        <div className="mt-[3px] flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate-400 tabular-nums">
          <span>{leg.date}</span>
          <span>·</span>
          <span className={`font-extrabold tracking-[0.03em] ${srcClass}`}>{leg.source}</span>
          {visibility.badgeText ? (
            <span
              className={`rounded-[5px] px-1.5 py-[1px] text-[8.5px] font-extrabold tracking-[0.04em] uppercase ${
                STATUS_BADGE_STYLES[visibility.status] ?? ''
              }`}
            >
              {visibility.badgeText}
            </span>
          ) : null}
          {hasManualOverride ? (
            <button
              type="button"
              title="Reset manual override"
              onClick={(e) => {
                e.stopPropagation()
                onResetOverride(leg.id)
              }}
              className="cursor-pointer rounded-[5px] border-0 bg-white/10 px-1.5 py-[1px] text-[8.5px] font-bold text-slate-200 hover:bg-white/22"
            >
              Auto
            </button>
          ) : null}
          {visibility.shown ? (
            <button
              type="button"
              title="Click to highlight this stop (cycles 1.5s / 2.0s / 2.5s / 3.0s / 0.5s / Auto)"
              onClick={cycleHighlightDuration}
              className={`cursor-pointer rounded-[5px] border px-1.5 py-[1px] text-[8.5px] font-extrabold tabular-nums transition-colors ${
                customDurationSec !== undefined
                  ? 'border-amber-400/60 bg-amber-400/20 text-amber-200'
                  : 'border-white/10 bg-white/[0.06] text-slate-300 hover:border-white/25 hover:text-white'
              }`}
            >
              {customDurationSec !== undefined
                ? `★ ${customDurationSec.toFixed(1)}s`
                : effectiveDurationSec !== undefined
                  ? `${effectiveDurationSec.toFixed(1)}s`
                  : 'Auto'}
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <span
          className={`min-w-[46px] text-right text-[11.5px] font-bold tabular-nums ${
            visibility.shown ? 'text-slate-200' : 'text-slate-500'
          }`}
        >
          {formatKm(leg.km)}
        </span>
        <button
          type="button"
          title="Jump & play from this leg"
          aria-label={`Play from ${leg.label}`}
          onClick={(e) => {
            e.stopPropagation()
            onJump(leg.id)
          }}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-white/[0.06] text-[9px] text-slate-200 transition-colors hover:border-white/30 hover:bg-white/15 hover:text-white"
        >
          ▶
        </button>
        <PillSwitch
          checked={visibility.shown}
          color={leg.color}
          ariaLabel={`Toggle ${leg.label}`}
          onToggle={(e) => {
            e.stopPropagation()
            onToggle(leg)
          }}
        />
      </div>
    </div>
  )
})
