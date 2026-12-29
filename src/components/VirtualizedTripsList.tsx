import { useEffect, useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { LegVisibility, OverrideValue, TravelLeg } from '../lib/types'
import { LegCard } from './LegCard'

type VirtualRow =
  | { kind: 'month'; key: string; month: string }
  | { kind: 'leg'; key: string; leg: TravelLeg }

interface VirtualizedTripsListProps {
  filteredLegs: TravelLeg[]
  scrollResetKey?: string
  compiledDurationMap: Map<string, number>
  legDurationOverrides: Record<string, number>
  getVisibility: (leg: TravelLeg) => LegVisibility
  manualOverrides: Record<string, OverrideValue>
  activeLegId: string | null
  disabled: boolean
  onToggleLeg: (leg: TravelLeg) => void
  onResetLegOverride: (legId: string) => void
  onSetLegCustomDuration: (legId: string, sec: number | null) => void
  onJumpToLeg: (legId: string) => void
}

/**
 * TanStack Virtual (`@tanstack/react-virtual`) list for Trip Breakdown.
 * Renders only ~12 visible DOM rows even when Timeline.json contains 1,000+ trips,
 * keeping sidebar scrolling and toggling locked at 120 FPS.
 */
export function VirtualizedTripsList({
  filteredLegs,
  scrollResetKey,
  compiledDurationMap,
  legDurationOverrides,
  getVisibility,
  manualOverrides,
  activeLegId,
  disabled,
  onToggleLeg,
  onResetLegOverride,
  onSetLegCustomDuration,
  onJumpToLeg,
}: VirtualizedTripsListProps) {
  const scrollParentRef = useRef<HTMLDivElement | null>(null)

  const rows = useMemo<VirtualRow[]>(() => {
    const out: VirtualRow[] = []
    let lastMonth = ''
    for (let i = 0; i < filteredLegs.length; i++) {
      const leg = filteredLegs[i]
      if (leg.month !== lastMonth) {
        lastMonth = leg.month
        out.push({ kind: 'month', key: `m-${leg.month}-${i}`, month: leg.month })
      }
      out.push({ kind: 'leg', key: leg.id, leg })
    }
    return out
  }, [filteredLegs])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    getItemKey: (index) => rows[index]?.key ?? index,
    estimateSize: (index) => (rows[index]?.kind === 'month' ? 30 : 80),
    overscan: 8,
  })

  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0
    }
  }, [scrollResetKey])

  if (rows.length === 0) {
    return (
      <div className="p-6 text-center text-[13px] leading-5 text-zinc-500">
        No trips match your search or filter.
      </div>
    )
  }

  return (
    <div
      ref={scrollParentRef}
      inert={disabled || undefined}
      className={`panel-scroll h-[420px] min-h-[260px] shrink-0 overflow-y-auto pr-1 ${
        disabled ? 'pointer-events-none opacity-60' : ''
      }`}
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((vRow) => {
          const row = rows[vRow.index]
          if (!row) return null
          return (
            <div
              key={row.key}
              data-index={vRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vRow.start}px)`,
              }}
              className="pb-2"
            >
              {row.kind === 'month' ? (
                <div className="px-0.5 pt-1.5 text-[11px] leading-4 font-semibold tracking-[0.06em] text-zinc-400 uppercase">
                  {row.month}
                </div>
              ) : (
                <LegCard
                  leg={row.leg}
                  visibility={getVisibility(row.leg)}
                  hasManualOverride={manualOverrides[row.leg.id] !== undefined}
                  isActivePlaying={activeLegId === row.leg.id}
                  effectiveDurationSec={compiledDurationMap.get(row.leg.id)}
                  customDurationSec={legDurationOverrides[row.leg.id]}
                  onToggle={onToggleLeg}
                  onResetOverride={onResetLegOverride}
                  onSetCustomDuration={onSetLegCustomDuration}
                  onJump={onJumpToLeg}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
