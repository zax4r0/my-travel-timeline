import { memo, useMemo, useState } from 'react'
import { ChevronDown, Repeat, Shield } from 'lucide-react'
import { cn } from '../lib/cn'
import { formatKm } from '../lib/geometry'
import type { DetectedPattern } from '../lib/types'
import { Badge, CollapsibleBody, SearchInput, SectionCard, Switch } from './ui/primitives'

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
 * Searchable shadcn/ui Repeated Patterns manager with threshold & flight protection.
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
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return patterns
    return patterns.filter(
      (p) => p.label.toLowerCase().includes(q) || p.sourceNote.toLowerCase().includes(q),
    )
  }, [patterns, query])

  return (
    <SectionCard>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between px-3.5 py-3 text-[13px] leading-5 font-semibold text-zinc-100 transition-colors hover:bg-zinc-900"
      >
        <span className="inline-flex items-center gap-2">
          <Repeat className="h-4 w-4 text-zinc-400" />
          <span>Repeated Patterns</span>
          <Badge variant="secondary" className="font-mono tabular-nums">
            {patterns.length}
          </Badge>
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 text-zinc-500 transition-transform duration-200',
            open ? '' : '-rotate-90',
          )}
        />
      </button>

      <CollapsibleBody open={open}>
        <div className="flex flex-col gap-3 border-t border-zinc-800/80 px-3.5 py-3.5">
          <div className="flex items-center justify-between gap-2 text-[12.5px] leading-5 text-zinc-300">
            <label htmlFor="select-threshold">Auto-hide threshold</label>
            <select
              id="select-threshold"
              value={String(threshold)}
              onChange={(e) => onThresholdChange(parseInt(e.target.value, 10))}
              className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-[12px] leading-4 text-zinc-100 outline-none focus:ring-1 focus:ring-zinc-500"
            >
              <option value="0">Off</option>
              <option value="2">2+ repeats</option>
              <option value="3">3+ repeats</option>
              <option value="5">5+ repeats</option>
              <option value="8">8+ repeats</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 text-[12.5px] leading-5 text-zinc-300">
            <span className="inline-flex items-center gap-2">
              <Shield className="h-3.5 w-3.5 text-zinc-500" />
              <span>Protect flights</span>
            </span>
            <Switch
              checked={protectFlights}
              ariaLabel="Protect flights from auto-hide"
              onCheckedChange={() => onToggleProtectFlights()}
            />
          </div>

          {patterns.length > 3 ? (
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Search repeated routes..."
            />
          ) : null}

          <div className="panel-scroll flex max-h-60 flex-col gap-2 overflow-y-auto">
            {filtered.map((p) => {
              const isAutoHidden =
                patternAutoHide[p.key] !== undefined
                  ? !!patternAutoHide[p.key]
                  : threshold > 0 && p.legs.length >= threshold
              const isKeep1 = !!patternKeepOne[p.key]
              const isShown = !isAutoHidden
              return (
                <div
                  key={p.key}
                  className="flex items-center justify-between gap-2.5 rounded-md border border-zinc-800 bg-zinc-950/70 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-[12.5px] leading-5 font-medium text-zinc-100"
                      title={p.label}
                    >
                      {p.label}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-4 text-zinc-500 tabular-nums">
                      <Badge variant="outline" className="font-mono">
                        {p.legs.length}×
                      </Badge>
                      <span className="font-mono">{formatKm(p.totalKm)}</span>
                      <span>·</span>
                      <span className="truncate">{p.sourceNote}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={isKeep1}
                      title="Keep 1 representative trip"
                      onClick={() => onToggleKeepOne(p.key)}
                      className={cn(
                        'cursor-pointer whitespace-nowrap rounded-md border px-2 py-1 text-[11px] leading-4 font-medium transition-colors',
                        isKeep1
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      Keep 1
                    </button>
                    <Switch
                      checked={isShown}
                      ariaLabel={`Toggle pattern ${p.label}`}
                      onCheckedChange={() => onTogglePattern(p.key)}
                    />
                  </div>
                </div>
              )
            })}
            {filtered.length === 0 ? (
              <div className="py-3 text-center text-[12px] text-zinc-500">No matching patterns</div>
            ) : null}
          </div>
        </div>
      </CollapsibleBody>
    </SectionCard>
  )
})
