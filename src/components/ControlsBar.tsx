import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ChevronLeft,
  ChevronRight,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Tag,
  Trash2,
  Unlock,
  Video,
} from 'lucide-react'
import { cn } from '../lib/cn'
import { formatKm } from '../lib/geometry'
import { MAP_THEME_BY_ID } from '../lib/mapThemes'
import { EXPORT_PRESET_BY_ID } from '../lib/reelRecorder'
import type {
  AspectRatio,
  CompiledLeg,
  ExportPreset,
  MapLayer,
  QuickFilter,
  SpeedKeyframe,
  ZoomKeyframe,
} from '../lib/types'
import { MapThemePicker } from './MapThemePicker'
import { Button } from './ui/primitives'

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 9] as const

const QUICK_FILTERS: Array<{ key: QuickFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'flights', label: 'Flights' },
  { key: 'ground', label: 'Ground' },
  { key: 'longhaul', label: '300+ km' },
]

interface ControlsBarProps {
  visibleLegs: CompiledLeg[]
  totalDuration: number
  totalKm: number
  isPlaying: boolean
  isRecording: boolean
  isLocked: boolean
  preloadingAssets: boolean
  speed: number
  mapLayer: MapLayer
  aspectRatio: AspectRatio
  exportPreset?: ExportPreset
  quickFilter: QuickFilter
  cleanMode: boolean
  labelsOn: boolean
  freePan: boolean
  overviewMode: boolean
  keyframeMode: boolean
  speedRecMode?: boolean
  zoomKeyframes: ZoomKeyframe[]
  speedKeyframes?: SpeedKeyframe[]
  onTogglePlay: () => void
  onReplay: () => void
  onStartRecord: () => void
  onCancelRecord: () => void
  onSpeedChange: (speed: number) => void
  onMapLayerChange: (layer: MapLayer) => void
  onCycleAspect: () => void
  onQuickFilterChange: (qf: QuickFilter) => void
  onToggleLabels: () => void
  onToggleClean: () => void
  onToggleFreePan: () => void
  onToggleOverviewMode: () => void
  onToggleKeyframeMode: () => void
  onToggleSpeedRecMode?: () => void
  onClearSpeedKeyframes?: () => void
  onRecordKeyframe: () => void
  onStepLeg: (delta: -1 | 1) => void
  onClearKeyframes: () => void
  onSeek: (timeSec: number) => void
  counterRef: React.RefObject<HTMLSpanElement | null>
  scrubberFillRef: React.RefObject<HTMLDivElement | null>
  scrubberThumbRef: React.RefObject<HTMLDivElement | null>
}

/**
 * shadcn/ui Bottom Playback, Searchable Map Theme Picker & Reel Export Controls.
 */
export function ControlsBar({
  visibleLegs,
  totalDuration,
  totalKm,
  isPlaying,
  isRecording,
  isLocked,
  preloadingAssets,
  speed,
  mapLayer,
  aspectRatio,
  exportPreset = 'ig-1080',
  quickFilter,
  cleanMode,
  labelsOn,
  freePan,
  overviewMode,
  keyframeMode,
  speedRecMode = false,
  zoomKeyframes = [],
  speedKeyframes = [],
  onTogglePlay,
  onReplay,
  onStartRecord,
  onCancelRecord,
  onSpeedChange,
  onMapLayerChange,
  onCycleAspect,
  onQuickFilterChange,
  onToggleLabels,
  onToggleClean,
  onToggleFreePan,
  onToggleOverviewMode,
  onToggleKeyframeMode,
  onToggleSpeedRecMode,
  onClearSpeedKeyframes,
  onRecordKeyframe,
  onStepLeg,
  onClearKeyframes,
  onSeek,
  counterRef,
  scrubberFillRef,
  scrubberThumbRef,
}: ControlsBarProps) {
  const fullScreen = aspectRatio === 'full'
  const trackRef = useRef<HTMLDivElement | null>(null)
  const hitRef = useRef<HTMLDivElement | null>(null)
  const scrubbingRef = useRef(false)
  const [sliderValue, setSliderValue] = useState(0)
  const [tooltip, setTooltip] = useState<{ leftPct: number; text: string } | null>(null)
  const activeTheme = MAP_THEME_BY_ID[mapLayer] ?? MAP_THEME_BY_ID.satellite
  const exportShortLabel = EXPORT_PRESET_BY_ID[exportPreset]?.shortLabel ?? '1080p'

  const getFracFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }

  const getCurrentSliderTime = () => {
    const pct = parseFloat(scrubberFillRef.current?.style.width || '0')
    if (!Number.isFinite(pct) || totalDuration <= 0) return 0
    return (Math.min(100, Math.max(0, pct)) / 100) * totalDuration
  }

  const updateTooltip = (clientX: number) => {
    if (totalDuration <= 0 || visibleLegs.length === 0) {
      setTooltip(null)
      return
    }
    const frac = getFracFromClientX(clientX)
    const t = frac * totalDuration
    let hover = visibleLegs[0]
    for (let i = 0; i < visibleLegs.length; i++) {
      if (t >= visibleLegs[i].startTime) hover = visibleLegs[i]
      else break
    }
    if (hover) {
      setTooltip({ leftPct: frac * 100, text: `${hover.month} · ${formatKm(hover.km)}` })
    }
  }

  return (
    <section
      aria-label="Playback, Map Theme and Filter Controls"
      inert={cleanMode || undefined}
      className={cn(
        'z-[450] flex max-w-full flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/95 px-3 py-2.5 shadow-2xl backdrop-blur-md transition-[opacity,transform] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] sm:gap-3 sm:px-4 sm:py-3',
        fullScreen
          ? 'fixed bottom-3 left-1/2 w-[min(calc(100vw-16px),840px)] -translate-x-1/2 sm:bottom-4 sm:w-[min(94vw,840px)]'
          : 'w-[min(100%,840px)] shrink-0',
        cleanMode ? 'pointer-events-none translate-y-4 opacity-0' : 'opacity-100',
      )}
    >
      {/* Interactive Scrubber */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <span
          ref={counterRef}
          className="min-w-[38px] shrink-0 font-mono text-[11.5px] leading-4 font-medium text-zinc-400 tabular-nums sm:w-[52px] sm:text-[12px]"
        >
          0/{visibleLegs.length}
        </span>

        <div
          ref={hitRef}
          role="slider"
          tabIndex={totalDuration > 0 && !isRecording ? 0 : -1}
          aria-label="Timeline scrubber"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, Math.round(totalDuration))}
          aria-valuenow={Math.min(
            Math.max(0, Math.round(totalDuration)),
            Math.max(0, Math.round(sliderValue)),
          )}
          aria-disabled={totalDuration <= 0 || isRecording || undefined}
          className="relative flex-1 cursor-pointer touch-none rounded-sm py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400"
          onKeyDown={(e) => {
            if (totalDuration <= 0 || isRecording) return
            const step = e.shiftKey
              ? Math.max(5, totalDuration * 0.1)
              : Math.max(1, totalDuration * 0.02)
            let next: number | null = null
            if (e.key === 'ArrowRight') {
              next = Math.min(totalDuration, getCurrentSliderTime() + step)
            } else if (e.key === 'ArrowLeft') {
              next = Math.max(0, getCurrentSliderTime() - step)
            } else if (e.key === 'Home') {
              next = 0
            } else if (e.key === 'End') {
              next = totalDuration
            }
            if (next !== null) {
              e.preventDefault()
              setSliderValue(next)
              onSeek(next)
            }
          }}
          onPointerDown={(e) => {
            if (totalDuration <= 0 || isRecording) return
            scrubbingRef.current = true
            try {
              hitRef.current?.setPointerCapture(e.pointerId)
            } catch {
              // Ignore synthetic/detached pointer capture errors
            }
            const next = getFracFromClientX(e.clientX) * totalDuration
            setSliderValue(next)
            onSeek(next)
            updateTooltip(e.clientX)
          }}
          onPointerMove={(e) => {
            updateTooltip(e.clientX)
            if (scrubbingRef.current && totalDuration > 0) {
              const next = getFracFromClientX(e.clientX) * totalDuration
              setSliderValue(next)
              onSeek(next)
            }
          }}
          onPointerUp={() => {
            scrubbingRef.current = false
          }}
          onPointerCancel={() => {
            scrubbingRef.current = false
          }}
          onPointerLeave={() => setTooltip(null)}
        >
          {tooltip ? (
            <div
              style={{ left: `${tooltip.leftPct}%` }}
              className="pointer-events-none absolute -top-8 -translate-x-1/2 whitespace-nowrap rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11.5px] leading-4 font-medium text-zinc-100 shadow-lg"
            >
              {tooltip.text}
            </div>
          ) : null}

          <div ref={trackRef} className="relative h-1.5 rounded-full bg-zinc-800">
            <div
              ref={scrubberFillRef}
              className="absolute inset-y-0 left-0 w-0 rounded-full bg-zinc-100"
            />
            <div className="pointer-events-none absolute inset-0">
              {totalDuration > 0
                ? visibleLegs.map((l) => (
                    <span
                      key={l.id}
                      style={{
                        left: `${(l.startTime / totalDuration) * 100}%`,
                        background: l.color,
                      }}
                      className="absolute -top-0.5 h-2.5 w-[2px] -translate-x-1/2 rounded-full opacity-75"
                    />
                  ))
                : null}
              {totalDuration > 0 && zoomKeyframes.length > 0
                ? zoomKeyframes.map((kf) => {
                    const leg = visibleLegs.find((l) => l.id === kf.legId)
                    if (!leg) return null
                    const pct = ((leg.startTime + kf.u * leg.duration) / totalDuration) * 100
                    return (
                      <span
                        key={`${kf.legId}-${kf.u}-${kf.zoom}`}
                        style={{ left: `${pct}%` }}
                        title={`Zoom keyframe z=${kf.zoom.toFixed(1)}`}
                        className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-zinc-950 bg-amber-400 shadow"
                      />
                    )
                  })
                : null}
              {totalDuration > 0 && speedKeyframes.length > 0
                ? speedKeyframes.map((kf) => {
                    const pct = Math.min(100, Math.max(0, (kf.tSec / totalDuration) * 100))
                    return (
                      <span
                        key={`skf-${kf.tSec}-${kf.speed}`}
                        style={{ left: `${pct}%` }}
                        title={`Speed keyframe ${kf.speed}× @ ${kf.tSec.toFixed(1)}s`}
                        className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-zinc-950 bg-cyan-400 shadow"
                      />
                    )
                  })
                : null}
            </div>
            <div
              ref={scrubberThumbRef}
              className="pointer-events-none absolute top-1/2 left-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-950 bg-zinc-50 shadow"
            />
          </div>
        </div>

        <span className="min-w-[62px] shrink-0 text-right font-mono text-[11.5px] leading-4 font-medium text-zinc-200 tabular-nums sm:w-[78px] sm:text-[12px]">
          {formatKm(totalKm)}
        </span>
        {totalDuration > 0 ? (
          <span
            title={`Estimated playback time at ${speed}× speed`}
            className="hidden shrink-0 rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-zinc-400 tabular-nums sm:inline-block"
          >
            {Math.round(totalDuration / Math.max(0.25, speed))}s
          </span>
        ) : null}
      </div>

      {/* Controls Row — Responsive wrap + scrollable speed strip on phones, zero clipping */}
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5">
        <div className="flex min-w-0 max-w-full items-center gap-1.5 sm:gap-2">
          <Button
            variant="default"
            size="xs"
            disabled={preloadingAssets || isRecording}
            title={preloadingAssets ? 'Pre-caching multi-zoom bitmaps...' : 'Play / Pause (Space)'}
            onClick={onTogglePlay}
            className="w-[76px] shrink-0 sm:w-[86px]"
          >
            {preloadingAssets ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-current" />
            )}
            <span>{preloadingAssets ? 'Caching' : isPlaying ? 'Pause' : 'Play'}</span>
          </Button>

          <Button
            variant="outline"
            size="xs"
            disabled={preloadingAssets || isRecording}
            title="Replay (R)"
            aria-label="Replay"
            onClick={onReplay}
            className="w-8 shrink-0 px-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>

          <fieldset
            aria-label="Playback Speed"
            className="m-0 inline-flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-none"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={speed === s}
                onClick={() => onSpeedChange(s)}
                className={cn(
                  'min-w-[30px] shrink-0 cursor-pointer whitespace-nowrap rounded-sm px-1.5 py-1 text-center font-mono text-[11px] leading-4 font-medium tabular-nums transition-colors duration-150',
                  speed === s ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100',
                )}
              >
                {s}×
              </button>
            ))}
          </fieldset>
        </div>

        {/* Searchable Map Theme Combobox Popover */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
          <MapThemePicker mapLayer={mapLayer} disabled={isLocked} onChange={onMapLayerChange} />

          <fieldset
            aria-label="Quick Type Filter"
            className={cn(
              'm-0 inline-flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900 p-0.5 transition-opacity duration-150 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
              isLocked ? 'pointer-events-none opacity-45' : '',
            )}
          >
            {QUICK_FILTERS.map((qf) => (
              <button
                key={qf.key}
                type="button"
                disabled={isLocked}
                aria-pressed={quickFilter === qf.key}
                onClick={() => onQuickFilterChange(qf.key)}
                className={cn(
                  'shrink-0 cursor-pointer whitespace-nowrap rounded-sm px-2 py-1 text-[11.5px] leading-4 font-medium transition-colors duration-150 sm:px-2.5',
                  quickFilter === qf.key
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100',
                )}
              >
                {qf.label}
              </button>
            ))}
          </fieldset>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
          <Button
            variant={isRecording ? 'destructive' : 'outline'}
            size="xs"
            disabled={!isRecording && (preloadingAssets || isPlaying)}
            title={
              isRecording
                ? 'Finish & save recording'
                : `Record & export ${exportShortLabel} Reel video`
            }
            onClick={isRecording ? onCancelRecord : onStartRecord}
            className="sm:min-w-[88px]"
          >
            {isRecording ? (
              <Square className="h-3 w-3 fill-current" />
            ) : (
              <Video className="h-3.5 w-3.5 text-red-400" />
            )}
            <span>{isRecording ? 'Stop' : `${exportShortLabel} Rec`}</span>
          </Button>

          <Button
            variant="outline"
            size="xs"
            disabled={isLocked}
            title="Cycle aspect ratio"
            onClick={onCycleAspect}
            className="sm:w-[68px]"
          >
            <Maximize2 className="h-3 w-3 text-zinc-400" />
            <span className="font-mono tabular-nums">
              {aspectRatio === 'full' ? 'Full' : aspectRatio}
            </span>
          </Button>

          {/* Kept mounted permanently with disabled state so toggling map themes causes 0 layout shift */}
          <Button
            variant={labelsOn && activeTheme.supportsLabelsOverlay ? 'secondary' : 'outline'}
            size="xs"
            disabled={!activeTheme.supportsLabelsOverlay}
            aria-pressed={labelsOn && activeTheme.supportsLabelsOverlay}
            title={
              activeTheme.supportsLabelsOverlay
                ? 'Toggle map labels overlay'
                : 'Map labels are built into this theme'
            }
            onClick={onToggleLabels}
            className="sm:w-[76px]"
          >
            <Tag className="h-3 w-3" />
            <span>Labels</span>
          </Button>

          <Button
            variant={freePan ? 'secondary' : 'outline'}
            size="xs"
            disabled={isRecording}
            aria-pressed={freePan}
            title={
              freePan
                ? 'Lock camera back to timeline'
                : 'Unlock camera to pan & zoom freely with mouse'
            }
            onClick={onToggleFreePan}
            className="sm:w-[82px]"
          >
            {freePan ? (
              <Unlock className="h-3 w-3 text-amber-300" />
            ) : (
              <Lock className="h-3 w-3 text-zinc-400" />
            )}
            <span>{freePan ? 'Free' : 'Unlock'}</span>
          </Button>

          <Button
            variant={overviewMode ? 'secondary' : 'outline'}
            size="xs"
            disabled={isRecording}
            aria-pressed={overviewMode}
            title={
              overviewMode
                ? 'Zoomed-Out Map View active — click for full dynamic zoom'
                : 'Zoomed-Out Map View — stays calm & never zooms in too deep'
            }
            onClick={onToggleOverviewMode}
          >
            <Minimize2
              className={cn('h-3 w-3', overviewMode ? 'text-cyan-300' : 'text-zinc-400')}
            />
            <span>{overviewMode ? 'Map View' : 'Zoom Out'}</span>
          </Button>

          <Button
            variant={keyframeMode ? 'secondary' : 'outline'}
            size="xs"
            disabled={isRecording || visibleLegs.length === 0}
            aria-pressed={keyframeMode}
            title="Manual Zoom Keyframes — zoom with mouse, save key points, auto-stabilized"
            onClick={onToggleKeyframeMode}
          >
            <KeyRound
              className={cn(
                'h-3 w-3',
                keyframeMode || zoomKeyframes.length > 0 ? 'text-amber-300' : 'text-zinc-400',
              )}
            />
            <span>{zoomKeyframes.length > 0 ? `KF (${zoomKeyframes.length})` : 'Keyframe'}</span>
          </Button>

          {onToggleSpeedRecMode ? (
            <Button
              variant={
                speedRecMode ? 'destructive' : speedKeyframes.length > 0 ? 'secondary' : 'outline'
              }
              size="xs"
              disabled={isRecording || visibleLegs.length === 0}
              aria-pressed={speedRecMode}
              title="Record Speed Keyframes — click any speed (0.25×–9×) while playing to record ramps for offline render"
              onClick={onToggleSpeedRecMode}
            >
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  speedRecMode
                    ? 'animate-pulse bg-white'
                    : speedKeyframes.length > 0
                      ? 'bg-cyan-400'
                      : 'bg-zinc-500',
                )}
              />
              <span>
                {speedRecMode
                  ? 'Rec Spd'
                  : speedKeyframes.length > 0
                    ? `Spd (${speedKeyframes.length})`
                    : 'Rec Spd'}
              </span>
            </Button>
          ) : null}

          {speedKeyframes.length > 0 && onClearSpeedKeyframes && !isRecording ? (
            <Button
              variant="outline"
              size="xs"
              title="Clear recorded speed keyframes"
              onClick={onClearSpeedKeyframes}
              className="w-7 px-0"
            >
              <Trash2 className="h-3 w-3 text-cyan-300" />
            </Button>
          ) : null}

          <Link
            to="/explore"
            title={
              isRecording
                ? 'Finish recording before opening Explore'
                : 'Open Full-Screen Free Explorer'
            }
            aria-disabled={isRecording || undefined}
            tabIndex={isRecording ? -1 : undefined}
            onClick={(e) => {
              if (isRecording) e.preventDefault()
            }}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-[11.5px] font-medium text-zinc-200 transition-colors hover:bg-zinc-800',
              isRecording ? 'pointer-events-none opacity-40' : '',
            )}
          >
            <Maximize2 className="h-3 w-3 text-cyan-300" />
            <span>Explore</span>
          </Link>

          <Button
            variant="outline"
            size="xs"
            title="Hide UI (H)"
            onClick={onToggleClean}
            className="w-[74px]"
          >
            <EyeOff className="h-3.5 w-3.5 text-zinc-400" />
            <span>Clean</span>
          </Button>
        </div>
      </div>

      {/* Inline Manual Zoom Keyframe Recorder Strip (only visible when Keyframe Mode is active) */}
      {keyframeMode ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-100">
          <div className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>Scroll to set zoom, then save. Unset dots stay Auto and stabilize on Play.</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="outline" size="xs" title="Previous dot" onClick={() => onStepLeg(-1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </Button>
            <Button variant="default" size="xs" onClick={onRecordKeyframe}>
              <span>Save Zoom KF</span>
            </Button>
            <Button variant="outline" size="xs" title="Next dot" onClick={() => onStepLeg(1)}>
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
            {zoomKeyframes.length > 0 ? (
              <Button
                variant="outline"
                size="xs"
                title="Clear all manual keyframes"
                onClick={onClearKeyframes}
              >
                <Trash2 className="h-3 w-3 text-red-300" />
                <span>Clear</span>
              </Button>
            ) : null}
            <Button variant="secondary" size="xs" onClick={onToggleKeyframeMode}>
              <span>Stabilize &amp; Done</span>
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
