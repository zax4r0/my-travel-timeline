import { memo, useState } from 'react'
import { formatKm } from '../lib/geometry'
import { FINALE_OUTRO_SEC } from '../lib/pacingEngine'
import type {
  AspectRatio,
  OutroCluster,
  OutroStyle,
  PreloadStatus,
  SmartSuggestion,
} from '../lib/types'

interface ReelStudioSectionProps {
  hasData: boolean
  locked: boolean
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
}

const DURATION_PRESETS = [
  { label: 'Auto', sec: 0 },
  { label: '15s', sec: 15 },
  { label: '30s', sec: 30 },
  { label: '45s', sec: 45 },
  { label: '60s', sec: 60 },
] as const

const ASPECT_OPTIONS: Array<{ key: AspectRatio; label: string }> = [
  { key: '9:16', label: '9:16 Reels' },
  { key: '4:5', label: '4:5 Feed' },
  { key: '1:1', label: '1:1' },
  { key: 'full', label: 'Full' },
]

const OUTRO_STYLE_OPTIONS: Array<{ key: OutroStyle; label: string }> = [
  { key: 'constellation', label: 'Neon Dock' },
  { key: 'blueprint', label: 'Blueprint' },
  { key: 'cinematic', label: 'Cinematic' },
  { key: 'minimal', label: 'Minimal' },
]

/**
 * Reel Studio & Outro Picker:
 *  - Frame ratio (2K export), target video duration with smart pick suggester
 *  - 4 pro outro styles + choose ANY 3 detected clusters with live preview update
 *  - Map tile asset pre-cache gate before allowing 2K Render/Export
 */
export const ReelStudioSection = memo(function ReelStudioSection({
  hasData,
  locked,
  aspectRatio,
  onAspectRatioChange,
  outroStyle,
  onOutroStyleChange,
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
  onStartRecordReel,
  onCancelRecordReel,
}: ReelStudioSectionProps) {
  const [open, setOpen] = useState(true)

  const activeSet = new Set(
    selectedOutroClusters.length > 0
      ? selectedOutroClusters
      : outroClusters.slice(0, 3).map((c) => c.id),
  )

  const pct =
    preloadStatus.total > 0
      ? Math.min(100, Math.round((preloadStatus.loaded / preloadStatus.total) * 100))
      : 100

  return (
    <section className="shrink-0 overflow-hidden rounded-[14px] border border-white/10 bg-white/[0.025]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between bg-transparent px-3 py-2.5 text-[11px] font-extrabold tracking-[0.05em] text-slate-200 uppercase hover:bg-white/[0.03]"
      >
        <span>Reel Studio &amp; 2K Export ({Math.round(actualTotalSec + FINALE_OUTRO_SEC)}s)</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>

      {open ? (
        <div className="flex flex-col gap-2.5 px-3 pb-3">
          {/* Config fields disabled while playing or rendering */}
          <div className={`flex flex-col gap-2.5 ${locked ? 'pointer-events-none opacity-55' : ''}`}>
            {/* Aspect Ratio */}
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-bold tracking-[0.04em] text-slate-400 uppercase">
                Frame Ratio (2K Output)
              </span>
              <div className="grid grid-cols-4 gap-1 rounded-[10px] border border-white/10 bg-white/[0.04] p-0.5">
                {ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={locked}
                    onClick={() => onAspectRatioChange(opt.key)}
                    className={`cursor-pointer rounded-[7px] py-1 text-[10px] font-bold transition-colors ${
                      aspectRatio === opt.key
                        ? 'bg-white text-[#0a0a0d]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Target Video Duration */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-bold">
                <span className="tracking-[0.04em] text-slate-400 uppercase">Target Video Time</span>
                <span className="text-accent-cyan tabular-nums">
                  {targetDurationSec > 0
                    ? `${targetDurationSec}s (incl. ${FINALE_OUTRO_SEC}s outro)`
                    : `Auto (${Math.round(actualTotalSec + FINALE_OUTRO_SEC)}s)`}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {DURATION_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={locked}
                    onClick={() => onTargetDurationChange(p.sec)}
                    className={`cursor-pointer rounded-[8px] border py-1 text-[10px] font-bold transition-colors ${
                      targetDurationSec === p.sec
                        ? 'border-accent-cyan/70 bg-accent-cyan/20 text-cyan-100'
                        : 'border-white/10 bg-card text-slate-300 hover:border-white/25'
                    }`}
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
                className="h-1.5 w-full cursor-pointer accent-accent-cyan"
              />
            </div>

            {/* Smart Pick Suggestion */}
            {hasData && smartSuggestion ? (
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-accent-cyan/25 bg-accent-cyan/[0.07] px-2.5 py-2">
                <div className="min-w-0">
                  <div className="text-[10.5px] font-extrabold text-cyan-100">
                    {smartSuggestion.summary}
                  </div>
                  <div className="text-[9.5px] font-semibold text-slate-400 tabular-nums">
                    {formatKm(smartSuggestion.recommendedKm)} · auto-paced by distance
                  </div>
                </div>
                <button
                  type="button"
                  disabled={locked}
                  onClick={onApplySmartSuggestion}
                  className="shrink-0 cursor-pointer rounded-[8px] bg-accent-cyan px-2.5 py-1 text-[10px] font-extrabold text-[#061016] transition-opacity hover:opacity-90"
                >
                  Apply Pick
                </button>
              </div>
            ) : null}

            {/* Outro Style Selector */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px] font-bold">
                <span className="tracking-[0.04em] text-slate-400 uppercase">Outro Style</span>
                {hasData ? (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={onPreviewOutro}
                    className="cursor-pointer text-[10px] font-bold text-accent-cyan hover:underline"
                  >
                    Preview Outro →
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-[10px] border border-white/10 bg-white/[0.04] p-0.5">
                {OUTRO_STYLE_OPTIONS.map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      onOutroStyleChange(st.key)
                      onPreviewOutro()
                    }}
                    className={`cursor-pointer rounded-[7px] py-1 text-[9.5px] font-bold transition-colors ${
                      outroStyle === st.key
                        ? 'bg-white text-[#0a0a0d]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Outro 3-Cluster Picker (ALL detected clusters) */}
            {outroClusters.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="tracking-[0.04em] text-slate-400 uppercase">
                    Outro Clusters ({activeSet.size}/3 of {outroClusters.length})
                  </span>
                  <span className="text-slate-500">Pick any 3</span>
                </div>
                <div className="flex max-h-[96px] flex-wrap gap-1.5 overflow-y-auto pr-0.5">
                  {outroClusters.map((c) => {
                    const isPicked = activeSet.has(c.id)
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={locked}
                        onClick={() => {
                          onToggleOutroCluster(c.id)
                          onPreviewOutro()
                        }}
                        className={`cursor-pointer rounded-full border px-2 py-0.5 text-[9.5px] font-bold transition-colors ${
                          isPicked
                            ? 'border-accent-cyan/70 bg-accent-cyan/20 text-cyan-100'
                            : 'border-white/12 bg-card text-slate-400 hover:border-white/30 hover:text-slate-200'
                        }`}
                      >
                        {c.title} · {c.legs.length}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {/* Pre-Cache Asset Status + 2K Auto-Record Button */}
          {hasData ? (
            <div className="flex flex-col gap-1.5">
              {preloadStatus.loading ? (
                <div className="flex flex-col gap-1 rounded-[10px] border border-accent-cyan/30 bg-accent-cyan/[0.06] px-2.5 py-2">
                  <div className="flex items-center justify-between text-[10px] font-bold text-cyan-100 tabular-nums">
                    <span>Pre-caching map tiles for 2K render...</span>
                    <span>
                      {preloadStatus.loaded}/{preloadStatus.total} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-accent-cyan transition-[width] duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between px-0.5 text-[10px] font-bold text-emerald-300">
                  <span>✓ All map tiles &amp; roads cached</span>
                  <span>WebGL2 GPU · 2K</span>
                </div>
              )}

              {isRecording ? (
                <button
                  type="button"
                  onClick={onCancelRecordReel}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-rose-400/60 bg-rose-500/25 px-3 py-2 text-[11px] font-extrabold text-rose-100 transition-colors hover:bg-rose-500/35"
                >
                  <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
                  <span>Recording 2K Reel... Click to Cancel</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={preloadStatus.loading || locked}
                  onClick={onStartRecordReel}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-white px-3 py-2 text-[11px] font-extrabold text-[#09090b] transition-colors hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>●</span>
                  <span>
                    {preloadStatus.loading
                      ? `Preparing Assets (${pct}%)...`
                      : 'Auto-Record & Export 2K Video'}
                  </span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
})
