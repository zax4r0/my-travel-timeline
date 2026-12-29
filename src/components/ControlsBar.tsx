import { useRef, useState } from 'react'
import { formatKm } from '../lib/geometry'
import type { AspectRatio, CompiledLeg, MapLayer, QuickFilter } from '../lib/types'

/* Hoisted static JSX icons (vercel: rendering-hoist-jsx) */
const PLAY_ICON = (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
    <polygon points="5 3 19 12 5 21 5 3" />
  </svg>
)

const PAUSE_ICON = (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
    <rect x="6" y="4" width="4" height="16" />
    <rect x="14" y="4" width="4" height="16" />
  </svg>
)

const REPLAY_ICON = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
  </svg>
)

const SPEEDS = [0.5, 1, 1.5, 2, 4] as const

const MAP_LAYERS: Array<{ key: MapLayer; label: string }> = [
  { key: 'satellite', label: 'Satellite' },
  { key: 'dark', label: 'Dark' },
  { key: 'vector', label: 'Vector' },
]

const QUICK_FILTERS: Array<{ key: QuickFilter; label: string }> = [
  { key: 'all', label: 'All Trips' },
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
  onSeek: (timeSec: number) => void
  counterRef: React.RefObject<HTMLSpanElement | null>
  scrubberFillRef: React.RefObject<HTMLDivElement | null>
  scrubberThumbRef: React.RefObject<HTMLDivElement | null>
}

/**
 * Bottom playback, map layer switcher (Satellite / Dark / Vector), and Reel tools bar.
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

  const wrapperClasses = fullScreen
    ? `fixed bottom-3.5 left-1/2 w-[min(94vw,760px)] -translate-x-1/2 ${
        cleanMode ? 'pointer-events-none translate-y-[18px] opacity-0' : 'opacity-100'
      }`
    : `w-[min(100%,760px)] ${
        cleanMode ? 'pointer-events-none translate-y-[18px] opacity-0' : 'opacity-100'
      }`

  return (
    <section
      aria-label="Playback, Layer and Filter Controls"
      className={`z-[450] flex flex-col gap-2 rounded-2xl border border-white/12 bg-[rgba(15,16,22,0.9)] px-3 pt-2 pb-2.5 shadow-[0_14px_40px_rgba(0,0,0,0.6)] backdrop-blur-md transition-[opacity,transform] duration-250 ${wrapperClasses}`}
    >
      {/* Interactive Scrubber */}
      <div className="flex items-center gap-2.5">
        <span
          ref={counterRef}
          className="min-w-[38px] text-[10.5px] font-bold text-slate-400 tabular-nums"
        >
          0/{visibleLegs.length}
        </span>

        <div
          ref={hitRef}
          className="relative flex-1 cursor-pointer touch-none py-[7px]"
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
              className="pointer-events-none absolute -top-6 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/18 bg-black px-2 py-0.5 text-[10px] font-semibold text-white"
            >
              {tooltip.text}
            </div>
          ) : null}

          <div ref={trackRef} className="relative h-[5px] rounded-full bg-white/14">
            <div
              ref={scrubberFillRef}
              className="scrubber-gradient absolute inset-y-0 left-0 w-0 rounded-full"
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
                      className="absolute -top-0.5 h-[9px] w-[2px] -translate-x-1/2 rounded-[2px] opacity-85"
                    />
                  ))
                : null}
            </div>
            <div
              ref={scrubberThumbRef}
              className="pointer-events-none absolute top-1/2 left-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.85)]"
            />
          </div>
        </div>

        <span className="min-w-[62px] text-right text-[10.5px] font-bold text-slate-200 tabular-nums">
          {formatKm(totalKm)}
        </span>
      </div>

      {/* Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={preloadingAssets || isRecording}
            title={preloadingAssets ? 'Pre-caching map tiles...' : 'Play / Pause (Space)'}
            onClick={onTogglePlay}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-white bg-white px-2.5 py-[5px] text-[11px] font-bold text-[#09090b] transition-colors hover:bg-slate-200 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isPlaying ? PAUSE_ICON : PLAY_ICON}
            <span>{preloadingAssets ? 'Caching...' : isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            disabled={preloadingAssets || isRecording}
            title="Replay (R)"
            onClick={onReplay}
            className="inline-flex cursor-pointer items-center rounded-[10px] border border-white/12 bg-white/[0.07] px-2 py-[5px] text-[11px] font-bold text-slate-50 transition-colors hover:bg-white/14 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {REPLAY_ICON}
          </button>

          <div
            role="group"
            aria-label="Playback Speed"
            className="inline-flex items-center gap-0.5 rounded-[10px] border border-white/10 bg-white/[0.06] p-0.5"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSpeedChange(s)}
                className={`cursor-pointer rounded-[7px] border-0 px-1.5 py-1 text-[10px] font-bold transition-colors ${
                  speed === s
                    ? 'bg-white text-[#0a0a0d]'
                    : 'bg-transparent text-slate-400 hover:text-white'
                }`}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>

        {/* Map Layer Switcher (locked while playing/recording) */}
        <div
          role="group"
          aria-label="Map Layer"
          className={`inline-flex items-center gap-0.5 rounded-[10px] border border-white/10 bg-white/[0.06] p-0.5 ${
            isLocked ? 'pointer-events-none opacity-45' : ''
          }`}
        >
          {MAP_LAYERS.map((layer) => (
            <button
              key={layer.key}
              type="button"
              disabled={isLocked}
              onClick={() => onMapLayerChange(layer.key)}
              className={`cursor-pointer rounded-[7px] border-0 px-2 py-1 text-[10px] font-bold transition-colors ${
                mapLayer === layer.key
                  ? 'bg-white text-[#0a0a0d]'
                  : 'bg-transparent text-slate-400 hover:text-white'
              }`}
            >
              {layer.label}
            </button>
          ))}
        </div>

        <div
          role="group"
          aria-label="Quick Type Filter"
          className={`inline-flex items-center gap-0.5 rounded-[10px] border border-white/10 bg-white/[0.06] p-0.5 ${
            isLocked ? 'pointer-events-none opacity-45' : ''
          }`}
        >
          {QUICK_FILTERS.map((qf) => (
            <button
              key={qf.key}
              type="button"
              disabled={isLocked}
              onClick={() => onQuickFilterChange(qf.key)}
              className={`cursor-pointer rounded-[7px] border-0 px-2 py-1 text-[10px] font-bold transition-colors ${
                quickFilter === qf.key
                  ? 'bg-white text-[#0a0a0d]'
                  : 'bg-transparent text-slate-400 hover:text-white'
              }`}
            >
              {qf.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!isRecording && (preloadingAssets || isPlaying)}
            title={isRecording ? 'Cancel video recording' : 'Auto-record & download 2K Reel video'}
            onClick={isRecording ? onCancelRecord : onStartRecord}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-[10px] border px-2 py-[5px] text-[10.5px] font-bold transition-colors active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45 ${
              isRecording
                ? 'border-rose-400/70 bg-rose-500/25 text-rose-100'
                : 'border-white/12 bg-white/[0.07] text-slate-50 hover:bg-white/14'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${isRecording ? 'animate-pulse bg-rose-400' : 'bg-rose-500'}`} />
            <span>{isRecording ? 'Stop' : '2K Rec'}</span>
          </button>
          <button
            type="button"
            disabled={isLocked}
            title="Cycle aspect ratio (9:16 Reels / 4:5 / 1:1 / Full)"
            onClick={onCycleAspect}
            className="inline-flex cursor-pointer items-center rounded-[10px] border border-white/12 bg-white/[0.07] px-2 py-[5px] text-[10.5px] font-bold text-slate-50 transition-colors hover:bg-white/14 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {aspectRatio === 'full' ? 'Full' : aspectRatio}
          </button>
          <button
            type="button"
            title="Toggle place labels tile layer"
            onClick={onToggleLabels}
            className={`inline-flex cursor-pointer items-center rounded-[10px] border px-2 py-[5px] text-[10.5px] font-bold transition-colors active:scale-[0.96] ${
              labelsOn
                ? 'border-accent-cyan/55 bg-accent-cyan/20 text-cyan-100'
                : 'border-white/12 bg-white/[0.07] text-slate-50 hover:bg-white/14'
            }`}
          >
            Labels
          </button>
          <button
            type="button"
            title="Hide UI for recording (H)"
            onClick={onToggleClean}
            className="inline-flex cursor-pointer items-center rounded-[10px] border border-white/12 bg-white/[0.07] px-2 py-[5px] text-[10.5px] font-bold text-slate-50 transition-colors hover:bg-white/14 active:scale-[0.96]"
          >
            Clean
          </button>
        </div>
      </div>
    </section>
  )
}
