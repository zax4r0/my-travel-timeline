import { useCallback, useEffect, useRef, useState } from 'react'
import { useTimelinePlayback } from '../hooks/useTimelinePlayback'
import { useTimelineState } from '../hooks/useTimelineState'
import { DEFAULT_TITLE } from '../lib/patterns'
import type { AspectRatio } from '../lib/types'
import { ControlsBar } from './ControlsBar'
import { SidePanel } from './SidePanel'
import { TravelMap, type TravelMapHandle } from './TravelMap'

const MENU_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
)

const UPLOAD_ICON = (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
  </svg>
)

const RATIO_CYCLE: AspectRatio[] = ['9:16', '4:5', '1:1', 'full']
const RATIO_CLASS_MAP: Record<AspectRatio, string> = { '9:16': 'ratio-9-16', '4:5': 'ratio-4-5', '1:1': 'ratio-1-1', full: '' }

/**
 * Top-level Travel Timeline & Reel Studio shell.
 * Restores processed datasets & configs from local browser storage automatically.
 */
export function TravelTimelineApp() {
  const [labelsOn, setLabelsOn] = useState(false)
  const [cleanMode, setCleanMode] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [stageDragging, setStageDragging] = useState(false)
  const [vectorFallback, setVectorFallback] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const mapHandleRef = useRef<TravelMapHandle | null>(null)
  const titleElRef = useRef<HTMLDivElement | null>(null)
  const stageFileRef = useRef<HTMLInputElement | null>(null)
  const lastTapRef = useRef(0)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2200)
  }, [])

  const state = useTimelineState(showToast)
  const fullScreen = state.aspectRatio === 'full'

  useEffect(() => {
    if (titleElRef.current && titleElRef.current.textContent !== state.title) {
      titleElRef.current.textContent = state.title
    }
  }, [state.title])

  const handleToggleClean = useCallback(() => {
    setCleanMode((prev) => {
      const next = !prev
      if (next) showToast('Clean mode • Press H or double-tap map to restore')
      return next
    })
  }, [showToast])

  const playback = useTimelinePlayback({
    compiled: state.compiled,
    hiddenCompiled: state.hiddenCompiled,
    outroClusters: state.outroClusters,
    selectedOutroClusters: state.selectedOutroClusters,
    outroStyle: state.outroStyle,
    mapLayer: state.mapLayer,
    totalDuration: state.totalDuration,
    totalKm: state.totalKm,
    grandTotalKm: state.grandTotalKm,
    title: state.title,
    mapHandleRef,
    onToggleClean: handleToggleClean,
    showToast,
    onAutoShowLeg: (legId) => state.setManualOverrides((prev) => ({ ...prev, [legId]: 'show' })),
  })

  const isLocked = playback.isPlaying || playback.isRecording || state.isProcessing
  const lockReason = playback.isRecording
    ? 'Recording 2K Reel — config locked until finished'
    : playback.isPlaying
      ? 'Config locked while playing — pause to edit'
      : state.isProcessing
        ? 'Server processing roads & places...'
        : null

  const handleCycleAspect = useCallback(() => {
    const idx = RATIO_CYCLE.indexOf(state.aspectRatio)
    state.setAspectRatio(RATIO_CYCLE[(idx + 1) % RATIO_CYCLE.length])
  }, [state])

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setStageDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) state.importFile(file, 'replace', playback.resetPlaybackStart)
  }

  return (
    <div
      className={`relative flex h-full w-full overflow-hidden bg-app ${
        fullScreen ? 'fullscreen-mode' : ''
      } ${cleanMode ? 'clean-mode' : ''}`}
    >
      {!cleanMode ? (
        <button
          type="button"
          aria-label="Open Trips and Reel Studio"
          onClick={() => setMobileOpen(true)}
          className="fixed top-3 right-3 z-[600] inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/22 bg-[rgba(15,16,22,0.9)] px-3 py-2 text-[11.5px] font-bold text-white shadow-[0_10px_28px_rgba(0,0,0,0.6)] backdrop-blur-md lg:hidden"
        >
          {MENU_ICON}
          <span>Trips &amp; Studio</span>
        </button>
      ) : null}

      <main
        className={`stage-bg relative flex h-full min-w-0 flex-1 flex-col items-center justify-center transition-[padding] duration-300 ${
          fullScreen ? 'gap-0 p-0' : 'gap-2.5 px-3.5 pt-3 pb-2.5'
        }`}
      >
        <div
          aria-label="Animated Travel Map Stage"
          className={`reel-frame relative overflow-hidden bg-[#070d15] ${RATIO_CLASS_MAP[state.aspectRatio]}`}
          onDragOver={(e) => {
            e.preventDefault()
            setStageDragging(true)
          }}
          onDragLeave={() => setStageDragging(false)}
          onDrop={handleStageDrop}
        >
          <TravelMap
            ref={mapHandleRef}
            mapLayer={state.mapLayer}
            aspectRatio={state.aspectRatio}
            labelsOn={labelsOn}
            isRecording={playback.isRecording}
            onVectorFallbackChange={setVectorFallback}
            onMapClick={() => {
              if (!cleanMode) return
              const now = Date.now()
              if (now - lastTapRef.current < 320) handleToggleClean()
              lastTapRef.current = now
            }}
          />
          <div className="stage-vignette pointer-events-none absolute inset-0 z-[300]" />

          {/* Status pills: Recording / Pre-calculating Roads / Vector Fallback */}
          <div className="absolute top-3 left-3 z-[440] flex flex-col items-start gap-1.5">
            {playback.isRecording ? (
              <button
                type="button"
                onClick={playback.handleCancelRecordReel}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-rose-400/70 bg-rose-950/85 px-3 py-1 text-[10.5px] font-extrabold text-rose-100 shadow-lg backdrop-blur-md"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
                <span>REC · Click to Cancel</span>
              </button>
            ) : null}

            {state.isProcessing && !playback.isRecording ? (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-accent-cyan/45 bg-[rgba(10,14,20,0.85)] px-3 py-1 text-[10px] font-bold text-cyan-100 backdrop-blur-md">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-cyan" />
                <span>Tracing roads &amp; places...</span>
              </div>
            ) : null}

            {vectorFallback && state.mapLayer !== 'vector' && !cleanMode && !playback.isRecording ? (
              <button
                type="button"
                title="Click to retry loading raster tiles"
                onClick={() => {
                  mapHandleRef.current?.retryTiles()
                  showToast('Retrying raster tiles...')
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-amber-400/55 bg-[rgba(10,14,20,0.86)] px-3 py-1 text-[10.5px] font-bold text-amber-100 shadow-lg backdrop-blur-md hover:bg-[rgba(20,24,36,0.95)]"
              >
                <span>Vector fallback · Retry</span>
              </button>
            ) : null}
          </div>

          {/* Floating HTML HUD (hidden during recording because HUD is composited onto canvas) */}
          <header
            className={`pointer-events-none absolute inset-x-0 top-0 z-[420] flex flex-col items-center px-3.5 pt-[clamp(18px,4vh,34px)] text-center ${
              playback.isRecording ? 'opacity-0' : 'opacity-100'
            }`}
          >
            <div
              ref={playback.hudDistRef}
              className="hud-distance-shadow text-[clamp(2.15rem,5.6vh,3.45rem)] leading-[0.96] font-black tracking-[-0.035em] text-white tabular-nums"
            >
              0 km
            </div>
            <div
              ref={playback.hudMonthRef}
              className="hud-text-shadow mt-1 text-[clamp(0.92rem,2vh,1.16rem)] font-bold text-white/95"
            >
              Upload Timeline.json
            </div>
            <div
              ref={titleElRef}
              contentEditable
              suppressContentEditableWarning
              spellCheck={false}
              title="Click to edit title"
              onInput={(e) => state.setTitle(e.currentTarget.textContent?.trim() || DEFAULT_TITLE)}
              className="hud-text-shadow pointer-events-auto mt-0.5 cursor-text rounded-lg px-2 py-0.5 text-[clamp(0.78rem,1.55vh,0.92rem)] font-semibold text-white/85 transition-colors outline-none hover:bg-black/45 focus:bg-black/45"
            >
              {DEFAULT_TITLE}
            </div>
          </header>

          {!state.hasData ? (
            <div className="pointer-events-none absolute inset-0 z-[410] flex items-center justify-center p-6">
              <button
                type="button"
                onClick={() => stageFileRef.current?.click()}
                className={`pointer-events-auto flex max-w-[270px] cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed px-5 py-4 text-center backdrop-blur-md transition-colors ${
                  stageDragging
                    ? 'border-accent-cyan bg-accent-cyan/25 text-white'
                    : 'border-white/30 bg-[rgba(12,14,20,0.82)] text-slate-100 hover:border-accent-cyan/70 hover:bg-[rgba(16,20,30,0.9)]'
                }`}
              >
                <span className="text-accent-cyan">{UPLOAD_ICON}</span>
                <span className="text-[13.5px] font-extrabold">Upload Timeline.json</span>
                <span className="text-[11px] leading-snug text-slate-400">
                  Drop your Google Maps export here or click to browse. Pre-calculates roads &amp;
                  places locally.
                </span>
              </button>
              <input
                ref={stageFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) {
                    state.importFile(file, 'replace', playback.resetPlaybackStart)
                    e.target.value = ''
                  }
                }}
              />
            </div>
          ) : state.compiled.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 z-[410] flex items-center justify-center p-6">
              <div className="rounded-2xl border border-white/16 bg-[rgba(15,16,22,0.86)] px-[18px] py-3 text-center text-[12.5px] font-semibold text-slate-200 shadow-[0_12px_32px_rgba(0,0,0,0.6)] backdrop-blur-md">
                All trips hidden — adjust distance slider or toggle items ON
              </div>
            </div>
          ) : null}

          <div
            className={`pointer-events-none absolute inset-x-3 bottom-3.5 z-[420] flex justify-center ${
              playback.isRecording ? 'opacity-0' : 'opacity-100'
            }`}
          >
            <div className="inline-flex max-w-full items-center gap-[7px] overflow-hidden rounded-full border border-white/18 bg-[rgba(10,12,18,0.76)] px-3 py-1.5 text-[11.5px] font-semibold whitespace-nowrap text-slate-50 shadow-[0_6px_20px_rgba(0,0,0,0.5)] backdrop-blur-md">
              <span
                ref={playback.hudDotRef}
                className="h-[7px] w-[7px] shrink-0 rounded-full bg-accent-cyan"
              />
              <span ref={playback.hudTextRef} className="truncate">
                Drop or select your Google Maps Timeline.json
              </span>
            </div>
          </div>
        </div>

        <ControlsBar
          visibleLegs={state.compiled}
          totalDuration={state.totalDuration}
          totalKm={state.totalKm}
          isPlaying={playback.isPlaying}
          isRecording={playback.isRecording}
          isLocked={isLocked}
          preloadingAssets={playback.preloadStatus.loading}
          speed={playback.speed}
          mapLayer={state.mapLayer}
          aspectRatio={state.aspectRatio}
          quickFilter={state.quickFilter}
          cleanMode={cleanMode}
          labelsOn={labelsOn}
          onTogglePlay={playback.handleTogglePlay}
          onReplay={playback.handleReplay}
          onStartRecord={playback.handleStartRecordReel}
          onCancelRecord={playback.handleCancelRecordReel}
          onSpeedChange={playback.setSpeed}
          onMapLayerChange={state.setMapLayer}
          onCycleAspect={handleCycleAspect}
          onQuickFilterChange={(qf) => {
            state.setQuickFilter(qf)
            playback.resetPlaybackStart()
          }}
          onToggleLabels={() => setLabelsOn((v) => !v)}
          onToggleClean={handleToggleClean}
          onSeek={playback.handleSeek}
          counterRef={playback.counterRef}
          scrubberFillRef={playback.fillRef}
          scrubberThumbRef={playback.thumbRef}
        />
      </main>

      {mobileOpen && !cleanMode ? (
        <div
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-[620] bg-black/55 lg:hidden"
        />
      ) : null}

      <SidePanel
        mobileOpen={mobileOpen}
        cleanMode={cleanMode}
        fullScreen={fullScreen}
        isLocked={isLocked}
        lockReason={lockReason}
        hasData={state.hasData}
        aspectRatio={state.aspectRatio}
        onAspectRatioChange={state.setAspectRatio}
        outroStyle={state.outroStyle}
        onOutroStyleChange={state.setOutroStyle}
        targetDurationSec={state.targetDurationSec}
        actualTotalSec={state.totalDuration}
        onTargetDurationChange={state.setTargetDurationSec}
        smartSuggestion={state.smartSuggestion}
        onApplySmartSuggestion={state.applySmartSuggestion}
        outroClusters={state.outroClusters}
        selectedOutroClusters={state.selectedOutroClusters}
        onToggleOutroCluster={state.toggleOutroCluster}
        onPreviewOutro={playback.handlePreviewOutro}
        preloadStatus={playback.preloadStatus}
        isRecording={playback.isRecording}
        onStartRecordReel={playback.handleStartRecordReel}
        onCancelRecordReel={playback.handleCancelRecordReel}
        minDistanceKm={state.minDistanceKm}
        onMinDistanceChange={state.setMinDistanceKm}
        onCloseMobile={() => setMobileOpen(false)}
        patterns={state.patterns}
        patternAutoHide={state.patternAutoHide}
        patternKeepOne={state.patternKeepOne}
        threshold={state.threshold}
        protectFlights={state.protectFlights}
        onThresholdChange={state.setThreshold}
        onToggleProtectFlights={() => state.setProtectFlights((v) => !v)}
        onTogglePattern={state.togglePattern}
        onToggleKeepOne={state.toggleKeepOne}
        onImportFile={(file, mode) => state.importFile(file, mode, playback.resetPlaybackStart)}
        uploadStatus={state.uploadStatus}
        onResetSaved={() =>
          state.resetSavedData((nextTitle) => {
            if (titleElRef.current) titleElRef.current.textContent = nextTitle
            playback.stopPlayback()
          })
        }
        visibleCount={state.compiled.length}
        totalYearCount={state.totalYearCount}
        totalKm={state.totalKm}
        availableYears={state.availableYears}
        yearFilter={state.yearFilter}
        searchQuery={state.searchQuery}
        listFilter={state.listFilter}
        filteredLegs={state.filteredLegs}
        compiledDurationMap={state.compiledDurationMap}
        legDurationOverrides={state.legDurationOverrides}
        getVisibility={state.getVisibility}
        manualOverrides={state.manualOverrides}
        activeLegId={playback.activeLegId}
        onYearChange={state.setYearFilter}
        onSearchChange={state.setSearchQuery}
        onListFilterChange={state.setListFilter}
        onSelectAll={state.selectAllFiltered}
        onUnselectAll={state.unselectAllFiltered}
        onInvert={state.invertFiltered}
        onResetAuto={state.resetAutoDefaults}
        onToggleLeg={state.toggleLeg}
        onResetLegOverride={state.resetLegOverride}
        onSetLegCustomDuration={state.setLegCustomDuration}
        onJumpToLeg={(id) => playback.handleJumpToLeg(id, () => setMobileOpen(false))}
      />

      <div
        className={`pointer-events-none fixed top-4 left-1/2 z-[950] -translate-x-1/2 whitespace-nowrap rounded-full border border-white/18 bg-[rgba(15,16,22,0.94)] px-4 py-2 text-[11.5px] font-semibold text-white shadow-[0_12px_32px_rgba(0,0,0,0.65)] transition-[opacity,transform] duration-200 ${
          toastMsg ? 'translate-y-0 opacity-100' : '-translate-y-4 opacity-0'
        }`}
      >
        {toastMsg}
      </div>
    </div>
  )
}
