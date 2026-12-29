import { formatKm } from '../lib/geometry'
import type {
  AspectRatio,
  DetectedPattern,
  LegVisibility,
  ListFilter,
  OutroCluster,
  OutroStyle,
  OverrideValue,
  PreloadStatus,
  SmartSuggestion,
  TravelLeg,
} from '../lib/types'
import { PatternsSection } from './PatternsSection'
import { ReelStudioSection } from './ReelStudioSection'
import { UploadSection } from './UploadSection'
import { VirtualizedTripsList } from './VirtualizedTripsList'

interface SidePanelProps {
  mobileOpen: boolean
  cleanMode: boolean
  fullScreen: boolean
  isLocked: boolean
  lockReason: string | null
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
  outroStyle: OutroStyle
  onOutroStyleChange: (style: OutroStyle) => void
  targetDurationSec: number
  actualTotalSec: number
  onTargetDurationChange: (sec: number) => void
  smartSuggestion: SmartSuggestion | null
  onApplySmartSuggestion: () => void
  outroClusters: OutroCluster[]
  selectedOutroClusters: string[]
  onToggleOutroCluster: (clusterId: string) => void
  onPreviewOutro: () => void
  preloadStatus: PreloadStatus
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
 * Right persistent sidebar powered by `@tanstack/react-virtual` for 1,000+ trip lists.
 * Locks all configuration controls cleanly while playback or 2K video rendering is active.
 */
export function SidePanel(props: SidePanelProps) {
  const {
    mobileOpen,
    cleanMode,
    fullScreen,
    isLocked,
    lockReason,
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
      className={`${positionClasses} ${translateClasses} z-[650] flex h-full w-[min(94vw,412px)] shrink-0 flex-col overflow-hidden border-l border-white/10 bg-panel transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:w-[412px]`}
    >
      <div className="flex items-center justify-between gap-2.5 border-b border-white/8 px-3.5 py-3">
        <div>
          <div className="text-[13px] font-extrabold tracking-[-0.01em] text-slate-50">
            Trips, Reel Studio &amp; Toggles
          </div>
          <div className="mt-0.5 text-[10.5px] text-slate-400">
            Server-processed • TanStack Virtual • 2K Render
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

      {isLocked && lockReason ? (
        <div className="border-b border-amber-400/25 bg-amber-500/10 px-3.5 py-2 text-[10.5px] font-bold text-amber-200">
          🔒 {lockReason}
        </div>
      ) : null}

      <div className="panel-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3 px-3.5 pt-3 pb-5">
          <div className={isLocked ? 'pointer-events-none opacity-55' : ''}>
            <UploadSection
              onImportFile={props.onImportFile}
              uploadStatus={props.uploadStatus}
              onResetSaved={props.onResetSaved}
              hasData={props.hasData}
            />
          </div>

          <ReelStudioSection
            hasData={props.hasData}
            locked={isLocked}
            aspectRatio={props.aspectRatio}
            onAspectRatioChange={props.onAspectRatioChange}
            outroStyle={props.outroStyle}
            onOutroStyleChange={props.onOutroStyleChange}
            targetDurationSec={props.targetDurationSec}
            actualTotalSec={props.actualTotalSec}
            onTargetDurationChange={props.onTargetDurationChange}
            smartSuggestion={props.smartSuggestion}
            onApplySmartSuggestion={props.onApplySmartSuggestion}
            outroClusters={props.outroClusters}
            selectedOutroClusters={props.selectedOutroClusters}
            onToggleOutroCluster={props.onToggleOutroCluster}
            onPreviewOutro={props.onPreviewOutro}
            preloadStatus={props.preloadStatus}
            isRecording={props.isRecording}
            onStartRecordReel={props.onStartRecordReel}
            onCancelRecordReel={props.onCancelRecordReel}
          />

          <div className={isLocked ? 'pointer-events-none opacity-55' : ''}>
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
          </div>

          {/* Min Distance Slider */}
          <div
            className={`flex shrink-0 flex-col gap-1.5 rounded-[12px] border border-white/10 bg-white/[0.025] px-3 py-2.5 ${
              isLocked ? 'pointer-events-none opacity-55' : ''
            }`}
          >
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
              disabled={isLocked}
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
                  disabled={isLocked}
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
              Trip Breakdown
            </span>
            <span className="text-[11px] font-bold text-slate-200 tabular-nums">
              {visibleCount} / {totalYearCount} shown · {formatKm(totalKm)}
            </span>
          </div>

          <div className={`flex items-center gap-1.5 ${isLocked ? 'pointer-events-none opacity-55' : ''}`}>
            <select
              aria-label="Year Filter"
              disabled={isLocked}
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
              disabled={isLocked}
              placeholder="Search route, city, date..."
              aria-label="Search trips"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="min-w-0 flex-1 rounded-[9px] border border-white/14 bg-[#181a24] px-2.5 py-[5px] text-[11px] font-semibold text-slate-50 placeholder-slate-500 outline-none focus:border-accent-cyan"
            />
          </div>

          <div
            className={`flex flex-wrap items-center justify-between gap-1.5 ${
              isLocked ? 'pointer-events-none opacity-55' : ''
            }`}
          >
            <div
              role="group"
              aria-label="Visibility filter"
              className="inline-flex items-center gap-0.5 rounded-[10px] border border-white/10 bg-white/[0.06] p-0.5"
            >
              {LIST_FILTERS.map((lf) => (
                <button
                  key={lf.key}
                  type="button"
                  disabled={isLocked}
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
              {filteredLegs.length} items · virtualized
            </span>
          </div>

          <div className={`grid grid-cols-4 gap-1.5 ${isLocked ? 'pointer-events-none opacity-55' : ''}`}>
            {[
              { label: 'Select All', onClick: onSelectAll },
              { label: 'Unselect All', onClick: onUnselectAll },
              { label: 'Invert', onClick: onInvert },
              { label: 'Reset Auto', onClick: onResetAuto },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                disabled={isLocked}
                onClick={btn.onClick}
                className="cursor-pointer whitespace-nowrap rounded-[9px] border border-white/12 bg-card px-1 py-1.5 text-[10px] font-bold text-slate-200 transition-colors hover:border-white/25 hover:bg-[#1f212e]"
              >
                {btn.label}
              </button>
            ))}
          </div>

          <VirtualizedTripsList
            filteredLegs={filteredLegs}
            compiledDurationMap={compiledDurationMap}
            legDurationOverrides={legDurationOverrides}
            getVisibility={getVisibility}
            manualOverrides={manualOverrides}
            activeLegId={activeLegId}
            disabled={isLocked}
            onToggleLeg={onToggleLeg}
            onResetLegOverride={onResetLegOverride}
            onSetLegCustomDuration={onSetLegCustomDuration}
            onJumpToLeg={onJumpToLeg}
          />
        </div>
      </div>
    </aside>
  )
}
