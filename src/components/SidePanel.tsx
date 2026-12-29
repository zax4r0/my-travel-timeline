import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Lock, SlidersHorizontal, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { formatKm } from '../lib/geometry'
import type { OfflineRenderProgress } from '../lib/offlineVideoRenderer'
import type { ExportScope } from '../lib/timelineExporter'
import type {
  AspectRatio,
  ColorGradePreset,
  DetectedPattern,
  ExportFps,
  ExportPreset,
  HudFontId,
  LegVisibility,
  ListFilter,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
  OverrideValue,
  PreloadStatus,
  SmartSuggestion,
  TravelLeg,
} from '../lib/types'
import { PatternsSection } from './PatternsSection'
import { ReelStudioSection } from './ReelStudioSection'
import { Button, SearchInput, SectionCard } from './ui/primitives'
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
  onExportTimeline: (scope: ExportScope) => void
  uploadStatus: string | null
  onResetSaved: () => void
  hasData: boolean
  aspectRatio: AspectRatio
  onAspectRatioChange: (ratio: AspectRatio) => void
  exportPreset: ExportPreset
  onExportPresetChange: (preset: ExportPreset) => void
  exportFps: ExportFps
  onExportFpsChange: (fps: ExportFps) => void
  colorGrade: ColorGradePreset
  onColorGradeChange: (grade: ColorGradePreset) => void
  outroStyle: OutroStyle
  onOutroStyleChange: (style: OutroStyle) => void
  outroBackdrop: OutroBackdrop
  onOutroBackdropChange: (backdrop: OutroBackdrop) => void
  hudFont: HudFontId
  onHudFontChange: (font: HudFontId) => void
  showWeather: boolean
  weatherLoading: boolean
  onToggleWeather: (next: boolean) => void
  showTourism: boolean
  onToggleTourism: (next: boolean) => void
  view3D: boolean
  onToggleView3D: (next: boolean) => void
  targetDurationSec: number
  actualTotalSec: number
  onTargetDurationChange: (sec: number) => void
  smartSuggestion: SmartSuggestion | null
  onApplySmartSuggestion: () => void
  outroClusters: OutroCluster[]
  selectedOutroClusters: string[]
  onToggleOutroCluster: (clusterId: string) => string[]
  onPreviewOutro: (overrides?: {
    outroStyle?: OutroStyle
    outroBackdrop?: OutroBackdrop
    selectedOutroClusters?: string[]
  }) => void
  preloadStatus: PreloadStatus
  isRecording: boolean
  renderProgress?: OfflineRenderProgress | null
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
 * shadcn/ui Sidebar powered by `@tanstack/react-virtual` for 1,000+ trip lists.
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

  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(max-width: 1023px)')
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    if (!mobileOpen || (!isMobile && !fullScreen)) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseMobile()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, isMobile, fullScreen, onCloseMobile])

  const isOffScreenMobile = !fullScreen && isMobile && !mobileOpen
  const isHidden = cleanMode || isOffScreenMobile
  const useDialogRole = !fullScreen && isMobile && mobileOpen && !cleanMode

  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: conditional dialog role on mobile drawer
    <aside
      role={useDialogRole ? 'dialog' : undefined}
      aria-modal={useDialogRole || undefined}
      aria-hidden={isHidden || undefined}
      inert={isHidden || undefined}
      aria-label="Trip Breakdown, Reel Studio and Pattern Controls"
      className={cn(
        'fixed top-0 right-0 bottom-0 z-[650] flex h-full w-[min(94vw,436px)] shrink-0 flex-col overflow-hidden border-l border-zinc-800 bg-zinc-950 transition-transform duration-300 ease-out lg:w-[436px]',
        fullScreen ? 'translate-x-0 shadow-2xl' : 'shadow-2xl lg:static lg:shadow-none',
        !fullScreen && (mobileOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'),
        cleanMode ? 'hidden' : '',
      )}
    >
      {/* Fixed-height header with inline lock status pill (0 vertical shift when playing/pausing!) */}
      <div className="flex h-[64px] shrink-0 items-center justify-between gap-3 border-b border-zinc-800 px-4">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-5 font-semibold tracking-tight text-zinc-50">
            Timeline Studio
          </h2>
          <p className="mt-0.5 truncate text-[12px] leading-4 text-zinc-500">
            Local-first · WebGL2 GPU
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            title={lockReason ?? undefined}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] leading-4 font-medium text-amber-200 transition-opacity duration-200',
              isLocked && lockReason ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            <Lock className="h-3 w-3" />
            <span>Locked</span>
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close panel"
            onClick={onCloseMobile}
            className="h-7 w-7 lg:hidden"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="panel-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3.5 px-4 pt-3.5 pb-6">
          <div
            inert={isLocked || undefined}
            className={isLocked ? 'pointer-events-none opacity-50' : ''}
          >
            <UploadSection
              onImportFile={props.onImportFile}
              onExportTimeline={props.onExportTimeline}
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
            exportPreset={props.exportPreset}
            onExportPresetChange={props.onExportPresetChange}
            exportFps={props.exportFps}
            onExportFpsChange={props.onExportFpsChange}
            colorGrade={props.colorGrade}
            onColorGradeChange={props.onColorGradeChange}
            outroStyle={props.outroStyle}
            onOutroStyleChange={props.onOutroStyleChange}
            outroBackdrop={props.outroBackdrop}
            onOutroBackdropChange={props.onOutroBackdropChange}
            hudFont={props.hudFont}
            onHudFontChange={props.onHudFontChange}
            showWeather={props.showWeather}
            weatherLoading={props.weatherLoading}
            onToggleWeather={props.onToggleWeather}
            showTourism={props.showTourism}
            onToggleTourism={props.onToggleTourism}
            view3D={props.view3D}
            onToggleView3D={props.onToggleView3D}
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
            renderProgress={props.renderProgress}
            onStartRecordReel={props.onStartRecordReel}
            onCancelRecordReel={props.onCancelRecordReel}
          />

          <div
            inert={isLocked || undefined}
            className={isLocked ? 'pointer-events-none opacity-50' : ''}
          >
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
          <SectionCard
            className={cn(
              'px-3.5 py-3 transition-opacity duration-200',
              isLocked ? 'pointer-events-none opacity-50' : '',
            )}
          >
            <div inert={isLocked || undefined} className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 text-[13px] leading-5">
                <label
                  htmlFor="min-distance-slider"
                  className="inline-flex items-center gap-2 font-medium text-zinc-200"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Min Distance</span>
                </label>
                <span className="font-mono text-[12px] leading-4 font-medium text-zinc-200 tabular-nums">
                  {minDistanceKm > 0 ? `Hide < ${minDistanceKm} km` : 'Off'}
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
                className="h-1.5 w-full cursor-pointer accent-zinc-100"
              />
              <div className="grid grid-cols-6 gap-1">
                {[0, 10, 25, 50, 150, 300].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={isLocked}
                    aria-pressed={minDistanceKm === preset}
                    onClick={() => onMinDistanceChange(preset)}
                    className={cn(
                      'cursor-pointer rounded-md border py-1 font-mono text-[10.5px] leading-4 font-medium transition-colors whitespace-nowrap',
                      minDistanceKm === preset
                        ? 'border-zinc-400 bg-zinc-800 text-zinc-50'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {preset === 0 ? 'Off' : `${preset} km`}
                  </button>
                ))}
              </div>
            </div>
          </SectionCard>

          {/* Trip Breakdown Header + Search */}
          <div className="flex items-baseline justify-between gap-2 pt-1">
            <span className="text-[13px] leading-5 font-semibold text-zinc-100">
              Trip Breakdown
            </span>
            <span className="font-mono text-[12px] leading-4 font-medium text-zinc-400 tabular-nums">
              {visibleCount}/{totalYearCount} · {formatKm(totalKm)}
            </span>
          </div>

          <div
            inert={isLocked || undefined}
            className={cn(
              'flex items-center gap-2 transition-opacity duration-200',
              isLocked ? 'pointer-events-none opacity-50' : '',
            )}
          >
            <select
              aria-label="Year Filter"
              disabled={isLocked}
              value={yearFilter}
              onChange={(e) => onYearChange(e.target.value)}
              className="h-9 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-[12.5px] leading-5 text-zinc-100 outline-none focus:ring-1 focus:ring-zinc-500"
            >
              <option value="ALL">All Years</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <SearchInput
              value={searchQuery}
              onChange={onSearchChange}
              disabled={isLocked}
              placeholder="Search route, city, date..."
              className="min-w-0 flex-1"
            />
          </div>

          <div
            inert={isLocked || undefined}
            className={cn(
              'flex flex-wrap items-center justify-between gap-2',
              isLocked ? 'pointer-events-none opacity-50' : '',
            )}
          >
            <fieldset
              aria-label="Visibility filter"
              className="m-0 inline-flex items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-900 p-0.5"
            >
              {LIST_FILTERS.map((lf) => (
                <button
                  key={lf.key}
                  type="button"
                  disabled={isLocked}
                  aria-pressed={listFilter === lf.key}
                  onClick={() => onListFilterChange(lf.key)}
                  className={cn(
                    'cursor-pointer rounded-sm px-2.5 py-1 text-[11.5px] leading-4 font-medium transition-colors',
                    listFilter === lf.key
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100',
                  )}
                >
                  {lf.label}
                </button>
              ))}
            </fieldset>
            <span className="font-mono text-[11.5px] leading-4 text-zinc-500 tabular-nums">
              {filteredLegs.length} items
            </span>
          </div>

          <div
            inert={isLocked || undefined}
            className={cn(
              'grid grid-cols-4 gap-2 transition-opacity duration-200',
              isLocked ? 'pointer-events-none opacity-50' : '',
            )}
          >
            <Button variant="outline" size="xs" disabled={isLocked} onClick={onSelectAll}>
              All On
            </Button>
            <Button variant="outline" size="xs" disabled={isLocked} onClick={onUnselectAll}>
              All Off
            </Button>
            <Button variant="outline" size="xs" disabled={isLocked} onClick={onInvert}>
              Invert
            </Button>
            <Button variant="outline" size="xs" disabled={isLocked} onClick={onResetAuto}>
              Reset
            </Button>
          </div>

          <VirtualizedTripsList
            filteredLegs={filteredLegs}
            scrollResetKey={`${yearFilter}|${listFilter}|${searchQuery}`}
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

      {/* Compact studio navigation & legal footer */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-zinc-800/80 bg-zinc-950 px-4 py-2.5 text-[11px] text-zinc-500">
        <div className="flex items-center gap-3">
          <Link to="/" className="transition-colors hover:text-zinc-200">
            Home
          </Link>
          <Link to="/" hash="export" className="transition-colors hover:text-zinc-200">
            Export Guide
          </Link>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/privacy" className="transition-colors hover:text-zinc-200">
            Privacy
          </Link>
          <Link to="/terms" className="transition-colors hover:text-zinc-200">
            Terms
          </Link>
          <Link to="/cookies" className="transition-colors hover:text-zinc-200">
            Cookies
          </Link>
        </div>
      </footer>
    </aside>
  )
}
