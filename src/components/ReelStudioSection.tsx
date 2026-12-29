import { memo, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  CloudSun,
  Compass,
  Eye,
  Globe,
  Loader2,
  Sparkles,
  Square,
  Video,
} from 'lucide-react'
import { cn } from '../lib/cn'
import { COLOR_GRADES } from '../lib/colorGrading'
import { formatKm } from '../lib/geometry'
import { HUD_FONTS } from '../lib/hudFonts'
import type { OfflineRenderProgress } from '../lib/offlineVideoRenderer'
import { FINALE_OUTRO_SEC } from '../lib/pacingEngine'
import { EXPORT_PRESET_BY_ID, EXPORT_PRESETS } from '../lib/reelRecorder'
import type {
  AspectRatio,
  ColorGradePreset,
  ExportFps,
  ExportPreset,
  HudFontId,
  OutroBackdrop,
  OutroCluster,
  OutroStyle,
  PreloadStatus,
  SmartSuggestion,
} from '../lib/types'
import { Badge, Button, CollapsibleBody, SearchInput, SectionCard, Switch } from './ui/primitives'

interface ReelStudioSectionProps {
  hasData: boolean
  locked: boolean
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
}

const FPS_OPTIONS: ExportFps[] = [24, 30, 60, 120]

const DURATION_PRESETS = [
  { label: 'Auto', sec: 0 },
  { label: '15s', sec: 15 },
  { label: '30s', sec: 30 },
  { label: '35s', sec: 35 },
  { label: '45s', sec: 45 },
  { label: '60s', sec: 60 },
] as const

const ASPECT_OPTIONS: Array<{ key: AspectRatio; label: string }> = [
  { key: '9:16', label: '9:16' },
  { key: '4:5', label: '4:5' },
  { key: '1:1', label: '1:1' },
  { key: 'full', label: 'Full' },
]

const OUTRO_STYLE_OPTIONS: Array<{ key: OutroStyle; label: string }> = [
  { key: 'constellation', label: 'Neon' },
  { key: 'blueprint', label: 'Blueprint' },
  { key: 'cinematic', label: 'Cinematic' },
  { key: 'minimal', label: 'Minimal' },
]

const OUTRO_BACKDROP_OPTIONS: Array<{ key: OutroBackdrop; label: string }> = [
  { key: 'map', label: 'Map Atlas' },
  { key: 'vector', label: 'Dark Vector' },
  { key: 'black', label: 'Pure Black' },
]

/**
 * shadcn/ui Reel Studio, Optional Historical Weather, Searchable Outro Cluster Picker & 2K Exporter.
 */
export const ReelStudioSection = memo(function ReelStudioSection({
  hasData,
  locked,
  aspectRatio,
  onAspectRatioChange,
  exportPreset,
  onExportPresetChange,
  exportFps,
  onExportFpsChange,
  colorGrade,
  onColorGradeChange,
  outroStyle,
  onOutroStyleChange,
  outroBackdrop,
  onOutroBackdropChange,
  hudFont,
  onHudFontChange,
  showWeather,
  weatherLoading,
  onToggleWeather,
  showTourism,
  onToggleTourism,
  view3D,
  onToggleView3D,
  targetDurationSec,
  actualTotalSec,
  onTargetDurationChange,
  smartSuggestion,
  onApplySmartSuggestion,
  outroClusters,
  selectedOutroClusters,
  onToggleOutroCluster,
  onPreviewOutro,
  preloadStatus,
  isRecording,
  renderProgress = null,
  onStartRecordReel,
  onCancelRecordReel,
}: ReelStudioSectionProps) {
  const [open, setOpen] = useState(true)
  const [clusterSearch, setClusterSearch] = useState('')

  const activeSet = new Set(
    selectedOutroClusters.length > 0
      ? selectedOutroClusters
      : outroClusters.slice(0, 3).map((c) => c.id),
  )

  const filteredClusters = useMemo(() => {
    const q = clusterSearch.trim().toLowerCase()
    if (!q) return outroClusters
    return outroClusters.filter((c) => c.title.toLowerCase().includes(q))
  }, [outroClusters, clusterSearch])

  const pct =
    preloadStatus.total > 0
      ? Math.min(100, Math.round((preloadStatus.loaded / preloadStatus.total) * 100))
      : 100
  const activeExportMeta = EXPORT_PRESET_BY_ID[exportPreset] ?? EXPORT_PRESETS[0]

  return (
    <SectionCard>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between px-3.5 py-3 text-[13px] leading-5 font-semibold text-zinc-100 transition-colors hover:bg-zinc-900"
      >
        <span className="inline-flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-zinc-400" />
          <span>Reel Studio &amp; Export</span>
          <Badge variant="secondary" className="font-mono tabular-nums">
            {hasData && actualTotalSec > 0
              ? `${Math.round(actualTotalSec + FINALE_OUTRO_SEC)}s`
              : '—'}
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
        <div className="flex flex-col gap-4 border-t border-zinc-800/80 px-3.5 py-3.5">
          <div
            className={cn(
              'flex flex-col gap-4 transition-opacity duration-200',
              locked ? 'pointer-events-none opacity-50' : '',
            )}
          >
            {/* Frame Ratio */}
            <div className="flex flex-col gap-2">
              <span className="text-[12px] leading-4 font-medium text-zinc-400">Frame Ratio</span>
              <div className="grid grid-cols-4 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={locked}
                    aria-pressed={aspectRatio === opt.key}
                    onClick={() => onAspectRatioChange(opt.key)}
                    className={cn(
                      'cursor-pointer rounded-sm py-1.5 font-mono text-[12px] leading-4 font-medium transition-colors',
                      aspectRatio === opt.key
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Export Quality Presets (Instagram 1080p / Edits 2K / 4K Master) */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px] leading-4">
                <span className="font-medium text-zinc-400">Export Quality Preset</span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {Math.round(activeExportMeta.bitrate / 1_000_000)} Mbps · Rec.709
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {EXPORT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={locked}
                    aria-pressed={exportPreset === p.id}
                    title={p.description}
                    onClick={() => onExportPresetChange(p.id)}
                    className={cn(
                      'cursor-pointer rounded-sm py-1.5 text-[11.5px] leading-4 font-semibold transition-colors',
                      exportPreset === p.id
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="text-[11px] leading-4 text-zinc-500">
                {activeExportMeta.description}
              </div>
            </div>

            {/* Manual Export FPS Selector */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px] leading-4">
                <span className="font-medium text-zinc-400">Export Frame Rate (CFR)</span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {exportFps} fps
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {FPS_OPTIONS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    disabled={locked}
                    aria-pressed={exportFps === f}
                    onClick={() => onExportFpsChange(f)}
                    className={cn(
                      'cursor-pointer rounded-sm py-1.5 font-mono text-[11.5px] leading-4 font-semibold transition-colors',
                      exportFps === f
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {f} fps
                  </button>
                ))}
              </div>
            </div>

            {/* Broadcast-Safe Color Grading Presets */}
            <div className="flex flex-col gap-2">
              <span className="text-[12px] leading-4 font-medium text-zinc-400">
                Color Grade (Rec.709 Safe)
              </span>
              <div className="grid grid-cols-4 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {COLOR_GRADES.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    disabled={locked}
                    aria-pressed={colorGrade === g.id}
                    title={g.description}
                    onClick={() => onColorGradeChange(g.id)}
                    className={cn(
                      'cursor-pointer rounded-sm py-1.5 text-[11.5px] leading-4 font-medium transition-colors',
                      colorGrade === g.id
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Top KM Headline Display Font Picker */}
            <div className="flex flex-col gap-2">
              <span className="text-[12px] leading-4 font-medium text-zinc-400">
                Headline Counter Font
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {HUD_FONTS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    disabled={locked}
                    aria-pressed={hudFont === f.id}
                    onClick={() => onHudFontChange(f.id)}
                    style={{ fontFamily: f.family }}
                    className={cn(
                      'cursor-pointer rounded-md border py-1.5 text-[12px] leading-4 font-bold transition-colors',
                      hudFont === f.id
                        ? 'border-zinc-300 bg-zinc-100 text-zinc-950'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100',
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Target Video Time */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px] leading-4">
                <span className="font-medium text-zinc-400">Target Video Duration</span>
                <span className="font-mono text-[11.5px] font-medium text-zinc-200 tabular-nums">
                  {targetDurationSec > 0
                    ? `${targetDurationSec}s (+${FINALE_OUTRO_SEC}s outro)`
                    : hasData && actualTotalSec > 0
                      ? `Auto (${Math.round(actualTotalSec + FINALE_OUTRO_SEC)}s)`
                      : 'Auto'}
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {DURATION_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={locked}
                    aria-pressed={targetDurationSec === p.sec}
                    onClick={() => onTargetDurationChange(p.sec)}
                    className={cn(
                      'cursor-pointer rounded-md border py-1.5 font-mono text-[11.5px] leading-4 font-medium transition-colors',
                      targetDurationSec === p.sec
                        ? 'border-zinc-400 bg-zinc-800 text-zinc-50'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <input
                type="range"
                aria-label="Custom target duration in seconds"
                disabled={locked}
                min={0}
                max={120}
                step={5}
                value={targetDurationSec}
                onChange={(e) => onTargetDurationChange(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-zinc-100"
              />
            </div>

            {/* Free 3D Globe + 3D Buildings + Tourist Landmarks + Hourly Weather Toggles */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2.5 rounded-md border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Globe className="h-4 w-4 shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] leading-5 font-medium text-zinc-100">
                      3D Globe &amp; Buildings
                    </div>
                    <div className="truncate text-[11px] leading-4 text-zinc-500">
                      Free 3D terrain &amp; OpenFreeMap buildings
                    </div>
                  </div>
                </div>
                <Switch
                  checked={view3D}
                  disabled={locked}
                  ariaLabel="Toggle 3D Globe and Buildings"
                  onCheckedChange={onToggleView3D}
                />
              </div>

              <div className="flex items-center justify-between gap-2.5 rounded-md border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Compass className="h-4 w-4 shrink-0 text-pink-400" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] leading-5 font-medium text-zinc-100">
                      Tourist Spots &amp; Zoom
                    </div>
                    <div className="truncate text-[11px] leading-4 text-zinc-500">
                      Auto-detect landmarks &amp; street zoom
                    </div>
                  </div>
                </div>
                <Switch
                  checked={showTourism}
                  disabled={locked}
                  ariaLabel="Toggle tourist spots and landmark zoom"
                  onCheckedChange={onToggleTourism}
                />
              </div>

              <div className="flex items-center justify-between gap-2.5 rounded-md border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  {weatherLoading ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-300" />
                  ) : (
                    <CloudSun className="h-4 w-4 shrink-0 text-amber-400" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[12.5px] leading-5 font-medium text-zinc-100">
                      Map Seasons &amp; Weather
                    </div>
                    <div className="truncate text-[11px] leading-4 text-zinc-500">
                      {weatherLoading
                        ? 'Syncing hourly weather...'
                        : 'Hourly day/night, rain, snow & seasons'}
                    </div>
                  </div>
                </div>
                <Switch
                  checked={showWeather}
                  disabled={locked}
                  ariaLabel="Toggle map seasons and weather"
                  onCheckedChange={onToggleWeather}
                />
              </div>
            </div>

            {/* Smart Pick Suggestion */}
            {hasData && smartSuggestion ? (
              <div className="flex items-center justify-between gap-2.5 rounded-md border border-zinc-800 bg-zinc-950/80 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12.5px] leading-5 font-medium text-zinc-100">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="truncate">{smartSuggestion.summary}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-4 text-zinc-500 tabular-nums">
                    {formatKm(smartSuggestion.recommendedKm)} · distance-paced
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={locked}
                  onClick={onApplySmartSuggestion}
                >
                  Pick {smartSuggestion.recommendedIds.length}
                </Button>
              </div>
            ) : null}

            {/* Outro Style + Preview */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px] leading-4">
                <span className="font-medium text-zinc-400">Outro Layout &amp; Style</span>
                {hasData ? (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => onPreviewOutro()}
                    className="inline-flex cursor-pointer items-center gap-1 text-[12px] leading-4 font-medium text-zinc-200 hover:underline"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Preview</span>
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {OUTRO_STYLE_OPTIONS.map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    disabled={locked}
                    aria-pressed={outroStyle === st.key}
                    onClick={() => {
                      onOutroStyleChange(st.key)
                      onPreviewOutro({ outroStyle: st.key })
                    }}
                    className={cn(
                      'cursor-pointer rounded-sm py-1.5 text-[11.5px] leading-4 font-medium transition-colors',
                      outroStyle === st.key
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-200',
                    )}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {OUTRO_BACKDROP_OPTIONS.map((bg) => (
                  <button
                    key={bg.key}
                    type="button"
                    disabled={locked}
                    aria-pressed={outroBackdrop === bg.key}
                    onClick={() => {
                      onOutroBackdropChange(bg.key)
                      onPreviewOutro({ outroBackdrop: bg.key })
                    }}
                    className={cn(
                      'cursor-pointer rounded-sm py-1.5 text-[11.5px] leading-4 font-medium transition-colors',
                      outroBackdrop === bg.key
                        ? 'bg-zinc-800 text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-200',
                    )}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Searchable Outro Clusters Picker */}
            {outroClusters.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-[12px] leading-4">
                  <span className="font-medium text-zinc-400">
                    Outro Clusters ({activeSet.size}/3)
                  </span>
                  <span className="text-[11px] text-zinc-500">Auto-distributed</span>
                </div>
                {outroClusters.length > 4 ? (
                  <SearchInput
                    value={clusterSearch}
                    onChange={setClusterSearch}
                    disabled={locked}
                    placeholder="Search clusters..."
                  />
                ) : null}
                <div className="panel-scroll flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pr-0.5">
                  {filteredClusters.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={locked}
                      aria-pressed={activeSet.has(c.id)}
                      onClick={() => {
                        const nextClusters = onToggleOutroCluster(c.id)
                        onPreviewOutro({ selectedOutroClusters: nextClusters })
                      }}
                      className={cn(
                        'cursor-pointer rounded-md border px-2.5 py-1 text-[11.5px] leading-4 font-medium transition-colors',
                        activeSet.has(c.id)
                          ? 'border-zinc-300 bg-zinc-100 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
                      )}
                    >
                      {c.title} · {c.legs.length}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Multi-Zoom Bitmap Pre-Cache Gate (fixed-height container -> 0 layout shift!) + 2K Export */}
          {hasData ? (
            <div className="flex flex-col gap-2.5 border-t border-zinc-800/80 pt-3">
              <div className="flex h-[48px] flex-col justify-center rounded-md border border-zinc-800 bg-zinc-950 px-3">
                {preloadStatus.loading ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[11.5px] leading-4 font-medium text-zinc-200 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Pre-decoding zoom bitmaps...</span>
                      </span>
                      <span className="font-mono">
                        {preloadStatus.loaded}/{preloadStatus.total} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className="h-full rounded-full bg-zinc-100 transition-[width] duration-150"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-[12px] leading-4 text-emerald-400">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>All zoom bitmaps cached</span>
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      {view3D ? '3D Globe' : 'Ready'}
                    </span>
                  </div>
                )}
              </div>

              {isRecording ? (
                <div className="flex flex-col gap-2">
                  {renderProgress && renderProgress.totalFrames > 1 ? (
                    <div className="flex flex-col gap-1.5 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-[11.5px] leading-4 text-zinc-200 tabular-nums">
                      <div className="flex items-center justify-between font-medium">
                        <span>
                          Frame {renderProgress.frame}/{renderProgress.totalFrames} (
                          {renderProgress.pct}%)
                        </span>
                        <span className="font-mono text-zinc-400">
                          {renderProgress.fps}fps · ETA {renderProgress.etaSec}s
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-emerald-400 transition-[width] duration-100"
                          style={{ width: `${renderProgress.pct}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={onCancelRecordReel}
                    className="w-full"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Cancel {activeExportMeta.label} Render</span>
                  </Button>
                </div>
              ) : (
                <Button
                  variant="default"
                  size="sm"
                  disabled={preloadStatus.loading || locked}
                  onClick={onStartRecordReel}
                  className="w-full"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span>
                    {preloadStatus.loading
                      ? `Preparing Bitmaps (${pct}%)`
                      : `Record & Export ${activeExportMeta.label}`}
                  </span>
                </Button>
              )}
            </div>
          ) : null}
        </div>
      </CollapsibleBody>
    </SectionCard>
  )
})
