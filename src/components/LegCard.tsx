import { memo, type CSSProperties } from 'react'
import {
  Bike,
  Bus,
  Car,
  Clock,
  CloudSun,
  Compass,
  Footprints,
  Plane,
  Play,
  RotateCcw,
  Ship,
  TrainFront,
} from 'lucide-react'
import { cn } from '../lib/cn'
import { formatKm } from '../lib/geometry'
import { inferTransportType } from '../lib/transportTracker'
import type { LegVisibility, TransportType, TravelLeg } from '../lib/types'
import { Badge, Switch } from './ui/primitives'

function TransportIcon({ type }: { type: TransportType }) {
  switch (type) {
    case 'flight':
      return <Plane className="h-3.5 w-3.5" />
    case 'bus':
      return <Bus className="h-3.5 w-3.5" />
    case 'train':
      return <TrainFront className="h-3.5 w-3.5" />
    case 'bike':
    case 'motorcycle':
      return <Bike className="h-3.5 w-3.5" />
    case 'ferry':
      return <Ship className="h-3.5 w-3.5" />
    case 'walk':
    case 'run':
      return <Footprints className="h-3.5 w-3.5" />
    default:
      return <Car className="h-3.5 w-3.5" />
  }
}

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

const HIGHLIGHT_STEPS = [0.5, 1.5, 2.0, 2.5, 3.0] as const

/**
 * Memoized shadcn/ui Trip Breakdown card with Lucide mode icons, weather badge,
 * per-leg custom highlight timing, and virtualized content-visibility support.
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

  return (
    <div
      className={cn(
        'leg-card-perf flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-[background-color,border-color,opacity,box-shadow] duration-200',
        visibility.shown
          ? 'border-zinc-800 bg-zinc-900/75 hover:border-zinc-700 hover:bg-zinc-900'
          : 'border-zinc-800/60 bg-zinc-950/60 opacity-55 hover:opacity-80',
        isActivePlaying ? 'ring-1 ring-zinc-300 shadow-[0_0_0_1px_rgba(255,255,255,0.2)]' : '',
      )}
    >
      <div
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-800 bg-zinc-950"
        style={
          (visibility.shown
            ? { borderColor: `${leg.color}55`, color: leg.color }
            : { color: '#71717a' }) as CSSProperties
        }
      >
        <TransportIcon type={inferTransportType(leg)} />
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: contains block-level flex layout children */}
      <div
        role="button"
        tabIndex={0}
        className="min-w-0 flex-1 cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400"
        title="Click to jump to this trip"
        onClick={() => onJump(leg.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onJump(leg.id)
          }
        }}
      >
        <div
          className={cn(
            'truncate text-[13px] leading-5 font-medium',
            visibility.shown ? 'text-zinc-100' : 'text-zinc-400 line-through',
          )}
        >
          {leg.label}
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-4 text-zinc-500 tabular-nums">
          <span className="font-mono">{leg.date}</span>
          <span>·</span>
          <span className="font-medium text-zinc-400">{leg.source}</span>

          {leg.spot ? (
            <Badge variant="sky">
              <Compass className="h-3 w-3" />
              <span>{leg.spot.name}</span>
            </Badge>
          ) : null}

          {leg.weather ? (
            <Badge variant="outline" className="text-zinc-300">
              <CloudSun className="h-3 w-3 text-amber-400" />
              <span>
                {leg.weather.tempC}°C {leg.weather.condition}
              </span>
            </Badge>
          ) : null}

          {visibility.badgeText ? (
            <Badge
              variant={
                visibility.status === 'pinned'
                  ? 'emerald'
                  : visibility.status === 'keep1-hidden'
                    ? 'amber'
                    : 'outline'
              }
            >
              {visibility.badgeText}
            </Badge>
          ) : null}

          {hasManualOverride ? (
            <button
              type="button"
              title="Reset manual override"
              onClick={(e) => {
                e.stopPropagation()
                onResetOverride(leg.id)
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10.5px] leading-4 text-zinc-300 hover:bg-zinc-800"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>Auto</span>
            </button>
          ) : null}

          {visibility.shown ? (
            <button
              type="button"
              title="Set highlight duration (cycles 1.5s / 2.0s / 2.5s / 3.0s / 0.5s / Auto)"
              onClick={cycleHighlightDuration}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] leading-4 font-medium tabular-nums transition-colors',
                customDurationSec !== undefined
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
              )}
            >
              <Clock className="h-2.5 w-2.5" />
              <span>
                {customDurationSec !== undefined
                  ? `${customDurationSec.toFixed(1)}s`
                  : effectiveDurationSec !== undefined
                    ? `${effectiveDurationSec.toFixed(1)}s`
                    : 'Auto'}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span
          className={cn(
            'w-[56px] text-right font-mono text-[12px] leading-4 font-medium tabular-nums',
            visibility.shown ? 'text-zinc-200' : 'text-zinc-600',
          )}
        >
          {formatKm(leg.km)}
        </span>
        <button
          type="button"
          title="Jump to this trip"
          aria-label={`Jump to ${leg.label}`}
          onClick={(e) => {
            e.stopPropagation()
            onJump(leg.id)
          }}
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-zinc-800 bg-zinc-950 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
        >
          <Play className="h-3 w-3 fill-current" />
        </button>
        <Switch
          checked={visibility.shown}
          ariaLabel={`Toggle ${leg.label}`}
          onCheckedChange={() => onToggle(leg)}
        />
      </div>
    </div>
  )
})
