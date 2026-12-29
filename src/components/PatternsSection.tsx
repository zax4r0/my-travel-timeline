import { memo, useState } from 'react'
import { formatKm } from '../lib/geometry'
import type { DetectedPattern } from '../lib/types'
import { PillSwitch } from './PillSwitch'

interface PatternsSectionProps {
  patterns: DetectedPattern[]
  patternAutoHide: Record<string, boolean>
  patternKeepOne: Record<string, boolean>
  threshold: number
  protectFlights: boolean
  onThresholdChange: (value: number) => void
  onToggleProtectFlights: () => void
  onTogglePattern: (key: string) => void
  onToggleKeepOne: (key: string) => void
}

/**
 * Collapsible panel showing detected repeated routes/commutes with
 * threshold control, flight protection, Keep-1 mode, and manual pill toggles.
 */
export const PatternsSection = memo(function PatternsSection({
  patterns,
  patternAutoHide,
  patternKeepOne,
  threshold,
  protectFlights,
  onThresholdChange,
  onToggleProtectFlights,
  onTogglePattern,
  onToggleKeepOne,
}: PatternsSectionProps) {
  const [open, setOpen] = useState(true)

  return (
    <section className="shrink-0 overflow-hidden rounded-[14px] border border-white/8 bg-white/[0.025]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between bg-transparent px-3 py-2.5 text-[11px] font-extrabold tracking-[0.05em] text-slate-200 uppercase hover:bg-white/[0.03]"
      >
        <span>Repeated Patterns ({patterns.length})</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>

      {open ? (
        <div className="flex flex-col gap-2 px-3 pb-3">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
            <label htmlFor="select-threshold">Auto-hide threshold</label>
            <select
              id="select-threshold"
              value={String(threshold)}
              onChange={(e) => onThresholdChange(parseInt(e.target.value, 10))}
              className="rounded-[9px] border border-white/14 bg-[#181a24] px-2 py-[5px] text-[11px] font-semibold text-slate-50 outline-none focus:border-accent-cyan"
            >
              <option value="0">Off</option>
              <option value="2">2+ repeats</option>
              <option value="3">3+ repeats</option>
              <option value="5">5+ repeats</option>
              <option value="8">8+ repeats</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
            <span>Protect flights from auto-hide</span>
            <PillSwitch
              id="toggle-protect-flights"
              checked={protectFlights}
              color="#22d3ee"
              ariaLabel="Protect flights from auto-hide"
              onToggle={onToggleProtectFlights}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            {patterns.map((p) => {
              const isAutoHidden = !!patternAutoHide[p.key]
              const isKeep1 = !!patternKeepOne[p.key]
              const isShown = !isAutoHidden
              return (
                <div
                  key={p.key}
                  className="flex items-center justify-between gap-2 rounded-[11px] border border-white/8 bg-card px-2.5 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] font-bold text-slate-100" title={p.label}>
                      {p.label}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400 tabular-nums">
                      <span className="rounded-[5px] bg-white/10 px-1.5 py-[1px] text-[9.5px] font-bold text-slate-200">
                        {p.legs.length}×
                      </span>
                      <span>{formatKm(p.totalKm)}</span>
                      <span>·</span>
                      <span className="truncate">{p.sourceNote}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      title="Show only 1 representative leg"
                      onClick={() => onToggleKeepOne(p.key)}
                      className={`cursor-pointer whitespace-nowrap rounded-full border px-2 py-1 text-[9.5px] font-bold transition-colors ${
                        isKeep1
                          ? 'border-amber-400/55 bg-amber-400/20 text-amber-200'
                          : 'border-white/14 bg-white/[0.05] text-slate-300 hover:bg-white/12'
                      }`}
                    >
                      Keep 1
                    </button>
                    <PillSwitch
                      checked={isShown}
                      color="#22d3ee"
                      title={isShown ? 'Hide pattern' : 'Show pattern'}
                      ariaLabel={`Toggle pattern ${p.label}`}
                      onToggle={() => onTogglePattern(p.key)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </section>
  )
})
