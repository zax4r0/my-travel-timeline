import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  EyeOff,
  Loader2,
  Lock,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Tag,
  Unlock,
  Video,
} from 'lucide-react'
import { cn } from '../lib/cn'
import { formatKm } from '../lib/geometry'
import { MAP_THEME_BY_ID } from '../lib/mapThemes'
import type { AspectRatio, CompiledLeg, MapLayer, QuickFilter } from '../lib/types'
import { MapThemePicker } from './MapThemePicker'
import { Button } from './ui/primitives'

const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const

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
  quickFilter: QuickFilter
  cleanMode: boolean
  labelsOn: boolean
  freePan: boolean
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
  quickFilter,
  cleanMode,
  labelsOn,
  freePan,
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
  onSeek,
  counterRef,
  scrubberFillRef,
  scrubberThumbRef,
}: ControlsBarProps) {
  const fullScreen = aspectRatio === 'full'
  const trackRef = useRef<HTMLDivElement | null>(null)
  const hitRef = useRef<HTMLDivElement | null>(null)
  const scrubbingRef = useRef(false)
  const [tooltip, setTooltip] = useState<{ leftPct: number; text: string } | null>(null)
  const activeTheme = MAP_THEME_BY_ID[mapLayer] ?? MAP_THEME_BY_ID.satellite

  const getFracFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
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
      className={cn(
        'z-[450] flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-950/95 px-4 py-3 shadow-2xl backdrop-blur-md transition-[opacity,transform] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]',
        fullScreen ? 'fixed bottom-4 left-1/2 w-[min(94vw,840px)] -translate-x-1/2' : 'w-[min(100%,840px)]',
        cleanMode ? 'pointer-events-none translate-y-4 opacity-0' : 'opacity-100',
      )}
    >
      {/* Interactive Scrubber */}
      <div className="flex items-center gap-3">
        <span
          ref={counterRef}
          className="w-[52px] shrink-0 font-mono text-[12px] leading-4 font-medium text-zinc-400 tabular-nums"
        >
          0/{visibleLegs.length}
        </span>

        <div
          ref={hitRef}
          className="relative flex-1 cursor-pointer touch-none py-1.5"
          onPointerDown={(e) => {
            if (totalDuration <= 0) return
            scrubbingRef.current = true
            hitRef.current?.setPointerCapture(e.pointerId)
            onSeek(getFracFromClientX(e.clientX) * totalDuration)
            updateTooltip(e.clientX)
          }}
          onPointerMove={(e) => {
            updateTooltip(e.clientX)
            if (scrubbingRef.current && totalDuration > 0) {
              onSeek(getFracFromClientX(e.clientX) * totalDuration)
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
            </div>
            <div
              ref={scrubberThumbRef}
              className="pointer-events-none absolute top-1/2 left-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-950 bg-zinc-50 shadow"
            />
          </div>
        </div>

        <span className="w-[78px] shrink-0 text-right font-mono text-[12px] leading-4 font-medium text-zinc-200 tabular-nums">
          {formatKm(totalKm)}
        </span>
      </div>

      {/* Controls Row — Fixed button widths guarantee 0 layout shift when toggling states */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <Button
            variant="default"
            size="xs"
            disabled={preloadingAssets || isRecording}
            title={preloadingAssets ? 'Pre-caching multi-zoom bitmaps...' : 'Play / Pause (Space)'}
            onClick={onTogglePlay}
            className="w-[86px]"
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
            onClick={onReplay}
            className="w-8 px-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>

          <div
            role="group"
            aria-label="Playback Speed"
            className="inline-flex items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-900 p-0.5"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSpeedChange(s)}
                className={cn(
                  'min-w-[30px] cursor-pointer rounded-sm px-1.5 py-1 text-center font-mono text-[11px] leading-4 font-medium tabular-nums transition-colors duration-150',
                  speed === s ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100',
                )}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>

        {/* Searchable Map Theme Combobox Popover */}
        <div className="flex items-center gap-2">
          <MapThemePicker mapLayer={mapLayer} disabled={isLocked} onChange={onMapLayerChange} />

          <div
            role="group"
            aria-label="Quick Type Filter"
            className={cn(
              'inline-flex items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-900 p-0.5 transition-opacity duration-150',
              isLocked ? 'pointer-events-none opacity-45' : '',
            )}
          >
            {QUICK_FILTERS.map((qf) => (
              <button
                key={qf.key}
                type="button"
                disabled={isLocked}
                onClick={() => onQuickFilterChange(qf.key)}
                className={cn(
                  'cursor-pointer rounded-sm px-2.5 py-1 text-[11.5px] leading-4 font-medium transition-colors duration-150',
                  quickFilter === qf.key ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100',
                )}
              >
                {qf.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={isRecording ? 'destructive' : 'outline'}
            size="xs"
            disabled={!isRecording && (preloadingAssets || isPlaying)}
            title={isRecording ? 'Cancel video recording' : 'Record & export 2K Reel video'}
            onClick={isRecording ? onCancelRecord : onStartRecord}
            className="w-[82px]"
          >
            {isRecording ? (
              <Square className="h-3 w-3 fill-current" />
            ) : (
              <Video className="h-3.5 w-3.5 text-red-400" />
            )}
            <span>{isRecording ? 'Stop' : '2K Rec'}</span>
          </Button>

          <Button
            variant="outline"
            size="xs"
            disabled={isLocked}
            title="Cycle aspect ratio"
            onClick={onCycleAspect}
            className="w-[68px]"
          >
            <Maximize2 className="h-3 w-3 text-zinc-400" />
            <span className="font-mono tabular-nums">{aspectRatio === 'full' ? 'Full' : aspectRatio}</span>
          </Button>

          {/* Kept mounted permanently with disabled state so toggling map themes causes 0 layout shift */}
          <Button
            variant={labelsOn && activeTheme.supportsLabelsOverlay ? 'secondary' : 'outline'}
            size="xs"
            disabled={!activeTheme.supportsLabelsOverlay}
            title={
              activeTheme.supportsLabelsOverlay
                ? 'Toggle map labels overlay'
                : 'Map labels are built into this theme'
            }
            onClick={onToggleLabels}
            className="w-[76px]"
          >
            <Tag className="h-3 w-3" />
            <span>Labels</span>
          </Button>

          <Button
            variant={freePan ? 'secondary' : 'outline'}
            size="xs"
            disabled={isRecording}
            title={freePan ? 'Lock camera back to timeline' : 'Unlock camera to pan & zoom freely with mouse'}
            onClick={onToggleFreePan}
            className="w-[82px]"
          >
            {freePan ? <Unlock className="h-3 w-3 text-amber-300" /> : <Lock className="h-3 w-3 text-zinc-400" />}
            <span>{freePan ? 'Free' : 'Unlock'}</span>
          </Button>

          <Link
            to="/explore"
            title="Open Full-Screen Free Explorer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-[11.5px] font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
          >
            <Maximize2 className="h-3 w-3 text-cyan-300" />
            <span>Explore</span>
          </Link>

          <Button variant="outline" size="xs" title="Hide UI (H)" onClick={onToggleClean} className="w-[74px]">
            <EyeOff className="h-3.5 w-3.5 text-zinc-400" />
            <span>Clean</span>
          </Button>
        </div>
      </div>
    </section>
  )
}
