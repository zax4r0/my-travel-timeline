import { useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { LegVisibility, OverrideValue, TravelLeg } from '../lib/types'
import { LegCard } from './LegCard'

type VirtualRow =
  | { kind: 'month'; key: string; month: string }
  | { kind: 'leg'; key: string; leg: TravelLeg }

interface VirtualizedTripsListProps {
  filteredLegs: TravelLeg[]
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
    estimateSize: (index) => (rows[index]?.kind === 'month' ? 26 : 70),
    overscan: 8,
  })

  if (rows.length === 0) {
    return (
      <div className="p-5 text-center text-[12px] text-slate-500">
        No legs match your search/filter.
      </div>
    )
  }

  return (
    <div
      ref={scrollParentRef}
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
              className="pb-[7px]"
            >
              {row.kind === 'month' ? (
                <div className="pt-1 px-0.5 text-[10px] font-extrabold tracking-[0.08em] text-slate-400 uppercase">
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
