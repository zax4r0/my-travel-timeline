import { formatKm } from '../lib/geometry'
import type {
  AspectRatio,
  DetectedPattern,
  LegVisibility,
  ListFilter,
  OutroCluster,
  OverrideValue,
  SmartSuggestion,
  TravelLeg,
} from '../lib/types'
import { LegCard } from './LegCard'
import { PatternsSection } from './PatternsSection'
import { ReelStudioSection } from './ReelStudioSection'
import { UploadSection } from './UploadSection'

interface SidePanelProps {
  mobileOpen: boolean
  cleanMode: boolean
  fullScreen: boolean
  onCloseMobile: () => void
  patterns: DetectedPattern[]
  patternAutoHide: Record<string, boolean>
  patternKeepOne: Record<string, boolean>
  threshold: number
  protectFlights: boolean
  onThresholdChange: (value: number) => void
  onToggleProtectFlights: () => void
  onTogglePattern: (key: string) => void
  onToggleKeepOne: (key: string) => void
  onImportFile: (file: File, mode: 'replace' | 'merge') => void
  uploadStatus: string | null
  onResetSaved: () => void
  hasData: boolean
  aspectRatio: AspectRatio
  onAspectRatioChange: (ratio: AspectRatio) => void
  targetDurationSec: number
  actualTotalSec: number
  onTargetDurationChange: (sec: number) => void
  smartSuggestion: SmartSuggestion | null
  onApplySmartSuggestion: () => void
  outroClusters: OutroCluster[]
  selectedOutroClusters: string[]
  onToggleOutroCluster: (clusterId: string) => void
  isRecording: boolean
  onStartRecordReel: () => void
  onCancelRecordReel: () => void
  minDistanceKm: number
  onMinDistanceChange: (km: number) => void
  visibleCount: number
  totalYearCount: number
  totalKm: number
  availableYears: string[]
  yearFilter: string
  searchQuery: string
  listFilter: ListFilter
  filteredLegs: TravelLeg[]
  compiledDurationMap: Map<string, number>
  legDurationOverrides: Record<string, number>
  getVisibility: (leg: TravelLeg) => LegVisibility
  manualOverrides: Record<string, OverrideValue>
  activeLegId: string | null
  onYearChange: (year: string) => void
  onSearchChange: (q: string) => void
  onListFilterChange: (f: ListFilter) => void
  onSelectAll: () => void
  onUnselectAll: () => void
  onInvert: () => void
  onResetAuto: () => void
  onToggleLeg: (leg: TravelLeg) => void
  onResetLegOverride: (legId: string) => void
  onSetLegCustomDuration: (legId: string, sec: number | null) => void
  onJumpToLeg: (legId: string) => void
}

const LIST_FILTERS: Array<{ key: ListFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'shown', label: 'Shown' },
  { key: 'hidden', label: 'Hidden' },
]

/**
 * Right persistent sidebar on desktop (>= 1024px) and slide-over drawer on mobile.
 * Houses Upload, Reel Studio & 3-Cluster Outro Picker, Patterns, Min Distance Slider, and Trip Breakdown.
 */
export function SidePanel(props: SidePanelProps) {
  const {
    mobileOpen,
    cleanMode,
    fullScreen,
    onCloseMobile,
    minDistanceKm,
    onMinDistanceChange,
    visibleCount,
    totalYearCount,
    totalKm,
    availableYears,
    yearFilter,
    searchQuery,
    listFilter,
    filteredLegs,
    compiledDurationMap,
    legDurationOverrides,
    getVisibility,
    manualOverrides,
    activeLegId,
    onYearChange,
    onSearchChange,
    onListFilterChange,
    onSelectAll,
    onUnselectAll,
    onInvert,
    onResetAuto,
    onToggleLeg,
    onResetLegOverride,
    onSetLegCustomDuration,
    onJumpToLeg,
  } = props

  if (cleanMode) return null

  const positionClasses = fullScreen
    ? 'fixed top-0 right-0 bottom-0 shadow-[-20px_0_60px_rgba(0,0,0,0.7)]'
    : 'fixed top-0 right-0 bottom-0 shadow-[-20px_0_60px_rgba(0,0,0,0.78)] lg:static lg:shadow-none'

  const translateClasses = fullScreen
    ? 'translate-x-0'
    : mobileOpen
      ? 'translate-x-0'
      : 'translate-x-full lg:translate-x-0'

  return (
    <aside
      aria-label="Trip Breakdown, Reel Studio and Pattern Controls"
      className={`${positionClasses} ${translateClasses} z-[650] flex h-full w-[min(94vw,408px)] shrink-0 flex-col overflow-hidden border-l border-white/10 bg-panel transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:w-[408px]`}
    >
      <div className="flex items-center justify-between gap-2.5 border-b border-white/8 px-3.5 py-3">
        <div>
          <div className="text-[13px] font-extrabold tracking-[-0.01em] text-slate-50">
            Trips, Reel Studio &amp; Toggles
          </div>
          <div className="mt-0.5 text-[10.5px] text-slate-400">
            Real roads • Smart pacing • Auto-saved locally
          </div>
        </div>
        <button
          type="button"
          aria-label="Close panel"
          onClick={onCloseMobile}
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/14 bg-white/[0.06] font-bold text-white lg:hidden"
        >
          ✕
        </button>
      </div>

      <div className="panel-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3 px-3.5 pt-3 pb-5">
        <UploadSection
          onImportFile={props.onImportFile}
          uploadStatus={props.uploadStatus}
          onResetSaved={props.onResetSaved}
          hasData={props.hasData}
        />

        <ReelStudioSection
          hasData={props.hasData}
          aspectRatio={props.aspectRatio}
          onAspectRatioChange={props.onAspectRatioChange}
          targetDurationSec={props.targetDurationSec}
          actualTotalSec={props.actualTotalSec}
          onTargetDurationChange={props.onTargetDurationChange}
          smartSuggestion={props.smartSuggestion}
          onApplySmartSuggestion={props.onApplySmartSuggestion}
          outroClusters={props.outroClusters}
          selectedOutroClusters={props.selectedOutroClusters}
          onToggleOutroCluster={props.onToggleOutroCluster}
          isRecording={props.isRecording}
          onStartRecordReel={props.onStartRecordReel}
          onCancelRecordReel={props.onCancelRecordReel}
        />

        <PatternsSection
          patterns={props.patterns}
          patternAutoHide={props.patternAutoHide}
          patternKeepOne={props.patternKeepOne}
          threshold={props.threshold}
          protectFlights={props.protectFlights}
          onThresholdChange={props.onThresholdChange}
          onToggleProtectFlights={props.onToggleProtectFlights}
          onTogglePattern={props.onTogglePattern}
          onToggleKeepOne={props.onToggleKeepOne}
        />

        {/* Min Distance Slider */}
        <div className="flex flex-col gap-1.5 rounded-[12px] border border-white/10 bg-white/[0.025] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="min-distance-slider"
              className="text-[10.5px] font-extrabold tracking-[0.04em] text-slate-300 uppercase"
            >
              Min Distance Filter
            </label>
            <span className="text-[11px] font-bold text-accent-cyan tabular-nums">
              {minDistanceKm > 0 ? `Hide < ${minDistanceKm} km` : 'Off (0 km)'}
            </span>
          </div>
          <input
            id="min-distance-slider"
            type="range"
            min={0}
            max={500}
            step={5}
            value={minDistanceKm}
            onChange={(e) => onMinDistanceChange(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-accent-cyan"
          />
          <div className="flex items-center justify-between gap-1">
            {[0, 10, 25, 50, 150, 300].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onMinDistanceChange(preset)}
                className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold transition-colors ${
                  minDistanceKm === preset
                    ? 'border-accent-cyan/60 bg-accent-cyan/20 text-cyan-100'
                    : 'border-white/10 bg-white/[0.04] text-slate-400 hover:text-white'
                }`}
              >
                {preset === 0 ? 'Off' : `${preset}km`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-extrabold tracking-[0.06em] text-slate-300 uppercase">
            Trip Breakdown (Click to Jump)
          </span>
          <span className="text-[11px] font-bold text-slate-200 tabular-nums">
            {visibleCount} / {totalYearCount} shown · {formatKm(totalKm)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Year Filter"
            value={yearFilter}
            onChange={(e) => onYearChange(e.target.value)}
            className="rounded-[9px] border border-white/14 bg-[#181a24] px-2 py-[5px] text-[11px] font-semibold text-slate-50 outline-none focus:border-accent-cyan"
          >
            <option value="ALL">All Years</option>
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <input
            type="search"
            placeholder="Search route, city, date..."
            aria-label="Search trips"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="min-w-0 flex-1 rounded-[9px] border border-white/14 bg-[#181a24] px-2.5 py-[5px] text-[11px] font-semibold text-slate-50 placeholder-slate-500 outline-none focus:border-accent-cyan"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div
            role="group"
            aria-label="Visibility filter"
            className="inline-flex items-center gap-0.5 rounded-[10px] border border-white/10 bg-white/[0.06] p-0.5"
          >
            {LIST_FILTERS.map((lf) => (
              <button
                key={lf.key}
                type="button"
                onClick={() => onListFilterChange(lf.key)}
                className={`cursor-pointer rounded-[7px] border-0 px-2 py-1 text-[10px] font-bold transition-colors ${
                  listFilter === lf.key
                    ? 'bg-white text-[#0a0a0d]'
                    : 'bg-transparent text-slate-400 hover:text-white'
                }`}
              >
                {lf.label}
              </button>
            ))}
          </div>
          <span className="text-[10px] font-semibold text-slate-500">
            {filteredLegs.length} items · click time pill to highlight
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {[
            { label: 'Select All', onClick: onSelectAll },
            { label: 'Unselect All', onClick: onUnselectAll },
            { label: 'Invert', onClick: onInvert },
            { label: 'Reset Auto', onClick: onResetAuto },
          ].map((btn) => (
            <button
              key={btn.label}
              type="button"
              onClick={btn.onClick}
              className="cursor-pointer whitespace-nowrap rounded-[9px] border border-white/12 bg-card px-1 py-1.5 text-[10px] font-bold text-slate-200 transition-colors hover:border-white/25 hover:bg-[#1f212e]"
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-[7px]">
          {filteredLegs.length === 0 ? (
            <div className="p-5 text-center text-[12px] text-slate-500">
              No legs match your search/filter.
            </div>
          ) : (
            filteredLegs.map((leg, i) => {
              const showMonthHeader = i === 0 || filteredLegs[i - 1].month !== leg.month
              return (
                <div key={leg.id} className="flex flex-col gap-[7px]">
                  {showMonthHeader ? (
                    <div className="mt-1 px-0.5 text-[10px] font-extrabold tracking-[0.08em] text-slate-400 uppercase">
                      {leg.month}
                    </div>
                  ) : null}
                  <LegCard
                    leg={leg}
                    visibility={getVisibility(leg)}
                    hasManualOverride={manualOverrides[leg.id] !== undefined}
                    isActivePlaying={activeLegId === leg.id}
                    effectiveDurationSec={compiledDurationMap.get(leg.id)}
                    customDurationSec={legDurationOverrides[leg.id]}
                    onToggle={onToggleLeg}
                    onResetOverride={onResetLegOverride}
                    onSetCustomDuration={onSetLegCustomDuration}
                    onJump={onJumpToLeg}
                  />
                </div>
              )
            })
          )}
        </div>
        </div>
      </div>
    </aside>
  )
}
