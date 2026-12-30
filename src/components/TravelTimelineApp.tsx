import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Loader2, PanelRightOpen, RefreshCw, Square, Upload } from 'lucide-react'
import { useTimelinePlayback } from '../hooks/useTimelinePlayback'
import { useTimelineState } from '../hooks/useTimelineState'
import { cn } from '../lib/cn'
import { HUD_FONT_BY_ID } from '../lib/hudFonts'
import { DEFAULT_TITLE } from '../lib/patterns'
import type { AspectRatio } from '../lib/types'
import { ControlsBar } from './ControlsBar'
import { ReelBottomOverlay } from './ReelBottomOverlay'
import { SidePanel } from './SidePanel'
import { TravelMap, type TravelMapHandle } from './TravelMap'
import { Button } from './ui/primitives'

const RATIO_CYCLE: AspectRatio[] = ['9:16', '4:5', '1:1', 'full']
const RATIO_CLASS_MAP: Record<AspectRatio, string> = {
  '9:16': 'ratio-9-16',
  '4:5': 'ratio-4-5',
  '1:1': 'ratio-1-1',
  full: '',
}

/**
 * Top-level Travel Timeline & Reel Studio shell (shadcn/ui + WebGL2 GPU).
 */
export function TravelTimelineApp() {
  const [labelsOn, setLabelsOn] = useState(false)
  const [freePan, setFreePan] = useState(false)
  const [keyframeMode, setKeyframeMode] = useState(false)
  const [speedRecMode, setSpeedRecMode] = useState(false)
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
    const isErr = /fail|error|cannot|stalled|timed out|unable/i.test(msg)
    toastTimerRef.current = setTimeout(() => setToastMsg(null), isErr ? 7000 : 2600)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  const state = useTimelineState(showToast)
  const fullScreen = state.aspectRatio === 'full'

  useEffect(() => {
    const el = titleElRef.current
    if (!el || document.activeElement === el) return
    if (el.textContent !== state.title) {
      el.textContent = state.title
    }
  }, [state.title])

  const handleToggleClean = useCallback(() => {
    setCleanMode((prev) => {
      if (!prev) showToast('Clean mode · Press H or double-tap map to restore')
      return !prev
    })
  }, [showToast])

  const playback = useTimelinePlayback({
    compiled: state.compiled,
    hiddenCompiled: state.hiddenCompiled,
    outroClusters: state.outroClusters,
    selectedOutroClusters: state.selectedOutroClusters,
    outroStyle: state.outroStyle,
    outroBackdrop: state.outroBackdrop,
    hudFont: state.hudFont,
    mapLayer: state.mapLayer,
    aspectRatio: state.aspectRatio,
    exportPreset: state.exportPreset ?? 'ig-1080',
    exportFps: state.exportFps ?? 60,
    view3D: state.view3D,
    overviewMode: Boolean(state.overviewMode),
    zoomKeyframes: state.zoomKeyframes ?? [],
    speedKeyframes: state.speedKeyframes ?? [],
    showWeather: state.showWeather,
    speed: state.playbackSpeed ?? 1,
    onSpeedChange: state.setPlaybackSpeed,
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
  const exportLabel =
    state.exportPreset === 'master-4k' ? '4K' : state.exportPreset === 'edits-2k' ? '2K' : '1080p'
  const lockReason = playback.isRecording
    ? `Rendering ${exportLabel} MP4 — controls locked until finished`
    : playback.isPlaying
      ? 'Controls locked while playing — pause to edit'
      : state.isProcessing
        ? 'Processing roads, places & clusters...'
        : null

  const activeFont = HUD_FONT_BY_ID[state.hudFont] ?? HUD_FONT_BY_ID.geist

  const handleCycleAspect = useCallback(() => {
    state.setAspectRatio(
      RATIO_CYCLE[(RATIO_CYCLE.indexOf(state.aspectRatio) + 1) % RATIO_CYCLE.length],
    )
  }, [state])

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setStageDragging(false)
    if (isLocked) return
    const file = e.dataTransfer.files?.[0]
    if (file) state.importFile(file, 'replace', playback.resetPlaybackStart)
  }

  return (
    <div
      className={cn(
        'relative flex h-dvh w-full overflow-hidden bg-zinc-950',
        fullScreen ? 'fullscreen-mode' : '',
        cleanMode ? 'clean-mode' : '',
      )}
    >
      {!cleanMode && fullScreen ? (
        <Button
          variant="outline"
          size="sm"
          aria-label="Open Timeline Studio"
          onClick={() => setMobileOpen(true)}
          className="fixed top-3 right-3 z-[600] bg-zinc-950/90 shadow-xl backdrop-blur-md lg:hidden"
        >
          <PanelRightOpen className="h-3.5 w-3.5" />
          <span>Studio</span>
        </Button>
      ) : null}

      <main
        className={cn(
          'stage-bg relative flex h-full min-w-0 flex-1 flex-col items-center justify-center overflow-x-hidden overflow-y-auto transition-[padding] duration-250 ease-out',
          fullScreen ? 'gap-0 p-0' : 'gap-2.5 px-2.5 pt-2.5 pb-2.5 sm:gap-3.5 sm:px-4 sm:py-3.5',
        )}
      >
        {!cleanMode && !fullScreen ? (
          <div className="flex w-full shrink-0 items-center justify-end lg:hidden">
            <Button
              variant="outline"
              size="xs"
              aria-label="Open Timeline Studio"
              onClick={() => setMobileOpen(true)}
              className="bg-zinc-950/90 shadow-md backdrop-blur-md"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              <span>Studio</span>
            </Button>
          </div>
        ) : null}

        <section
          aria-label="Animated Travel Map Stage"
          className={cn(
            'reel-frame relative overflow-hidden bg-[#070d15]',
            RATIO_CLASS_MAP[state.aspectRatio],
          )}
          onDragOver={(e) => {
            e.preventDefault()
            if (!isLocked) setStageDragging(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setStageDragging(false)
          }}
          onDrop={handleStageDrop}
        >
          <TravelMap
            ref={mapHandleRef}
            mapLayer={state.mapLayer}
            aspectRatio={state.aspectRatio}
            exportPreset={state.exportPreset ?? 'ig-1080'}
            colorGrade={state.colorGrade ?? 'cinematic'}
            labelsOn={labelsOn}
            showWeather={state.showWeather}
            showTourism={state.showTourism}
            view3D={state.view3D}
            isRecording={playback.isRecording}
            freePan={(freePan || keyframeMode) && !playback.isRecording}
            overviewMode={Boolean(state.overviewMode)}
            zoomKeyframes={state.zoomKeyframes}
            onVectorFallbackChange={setVectorFallback}
            onMapClick={() => {
              if (!cleanMode) return
              const now = Date.now()
              if (now - lastTapRef.current < 320) handleToggleClean()
              lastTapRef.current = now
            }}
          />
          <div className="stage-vignette pointer-events-none absolute inset-0 z-[300]" />

          {/* Blender-style floating offline render progress overlay (always visible regardless of sidebar scroll) */}
          {playback.isRecording ? (
            <div className="pointer-events-none absolute inset-0 z-[520] flex items-center justify-center bg-black/55 p-6 backdrop-blur-sm">
              <div className="pointer-events-auto flex w-full max-w-[320px] flex-col gap-3 rounded-xl border border-zinc-700 bg-zinc-950/95 p-4 text-zinc-100 shadow-2xl">
                <div className="flex items-center justify-between text-[13px] font-semibold">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    <span>Rendering Offline MP4...</span>
                  </span>
                  <span className="font-mono text-[12px] text-emerald-300 tabular-nums">
                    {playback.renderProgress?.pct ?? 0}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-[width] duration-150"
                    style={{ width: `${playback.renderProgress?.pct ?? 0}%` }}
                  />
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400 tabular-nums">
                  <span>
                    {playback.renderProgress && playback.renderProgress.totalFrames > 1
                      ? `Frame ${playback.renderProgress.frame} / ${playback.renderProgress.totalFrames}`
                      : 'Initializing encoder...'}
                  </span>
                  <span>
                    {playback.renderProgress && playback.renderProgress.totalFrames > 1
                      ? `${playback.renderProgress.fps}fps · ETA ${playback.renderProgress.etaSec}s`
                      : `${playback.renderProgress?.fps ?? 60}fps`}
                  </span>
                </div>
                <Button
                  variant="destructive"
                  size="xs"
                  onClick={playback.handleCancelRecordReel}
                  className="w-full"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Cancel Render</span>
                </Button>
              </div>
            </div>
          ) : null}

          {/* Status badges */}
          <div className="absolute top-3 left-3 z-[440] flex flex-col items-start gap-1.5">
            {state.isProcessing && !playback.isRecording ? (
              <div className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-950/90 px-2.5 py-1 text-[11px] font-medium text-zinc-200 backdrop-blur-md">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Tracing roads &amp; places...</span>
              </div>
            ) : null}

            {vectorFallback &&
            state.mapLayer !== 'vector' &&
            !cleanMode &&
            !playback.isRecording ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  mapHandleRef.current?.retryTiles()
                  showToast('Retrying map tiles...')
                }}
                className="border-amber-500/40 bg-zinc-950/90 text-amber-200"
              >
                <AlertTriangle className="h-3 w-3" />
                <span>Offline fallback</span>
                <RefreshCw className="h-3 w-3" />
              </Button>
            ) : null}
          </div>

          {/* Floating HUD (hidden during recording because HUD is baked onto 2K canvas) */}
          <header
            className={cn(
              'pointer-events-none absolute inset-x-0 top-0 z-[420] flex flex-col items-center px-4 pt-[clamp(18px,3.8vh,34px)] text-center',
              playback.isRecording ? 'opacity-0' : 'opacity-100',
            )}
          >
            <div
              ref={playback.hudDistRef}
              style={{
                fontFamily: activeFont.family,
                fontWeight: activeFont.weight,
                letterSpacing: activeFont.tracking,
                fontSize: `calc(clamp(2.4rem, 6.2vh, 3.9rem) * ${activeFont.scale})`,
              }}
              className="hud-distance-shadow leading-[1.02] text-white tabular-nums transition-[font-family] duration-150"
            >
              0 km
            </div>
            <div
              ref={playback.hudMonthRef}
              className="hud-text-shadow mt-1.5 text-[clamp(0.95rem,2vh,1.18rem)] leading-[1.35] font-semibold tracking-[-0.01em] text-white/95"
            >
              Upload Timeline.json
            </div>
            {/* biome-ignore lint/a11y/useSemanticElements: contentEditable inline HUD title preserves transparent overlay typography */}
            <div
              ref={titleElRef}
              role="textbox"
              tabIndex={0}
              aria-label="Timeline title"
              contentEditable
              suppressContentEditableWarning
              spellCheck={false}
              title="Click to edit title"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.currentTarget.blur()
                }
              }}
              onInput={(e) => {
                state.setTitle(e.currentTarget.textContent ?? '')
              }}
              onBlur={(e) => {
                const cleaned = (e.currentTarget.textContent ?? '').trim() || DEFAULT_TITLE
                if (e.currentTarget.textContent !== cleaned) {
                  e.currentTarget.textContent = cleaned
                }
                state.setTitle(cleaned)
              }}
              className="hud-text-shadow pointer-events-auto mt-1 cursor-text rounded-md px-2.5 py-0.5 text-[clamp(0.84rem,1.6vh,0.98rem)] leading-[1.4] font-medium text-white/86 transition-colors outline-none hover:bg-black/45 focus:bg-black/45"
            >
              {DEFAULT_TITLE}
            </div>
          </header>

          {!state.hasData ? (
            <div className="pointer-events-none absolute inset-0 z-[410] flex items-center justify-center p-6">
              <button
                type="button"
                onClick={() => stageFileRef.current?.click()}
                className={cn(
                  'pointer-events-auto flex max-w-[270px] cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed px-5 py-4 text-center backdrop-blur-md transition-colors',
                  stageDragging
                    ? 'border-zinc-300 bg-zinc-900/95 text-zinc-50'
                    : 'border-zinc-700 bg-zinc-950/85 text-zinc-100 hover:border-zinc-500 hover:bg-zinc-900/90',
                )}
              >
                <Upload className="h-5 w-5 text-zinc-300" />
                <span className="text-sm font-semibold">Import Timeline.json</span>
                <span className="text-[11px] leading-snug text-zinc-400">
                  Drop your Google Timeline JSON here. Parsed locally; optional external APIs
                  disclosed in{' '}
                  <Link
                    to="/privacy"
                    onClick={(e) => e.stopPropagation()}
                    className="text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
                  >
                    Privacy
                  </Link>
                  .
                </span>
                <Link
                  to="/"
                  hash="export"
                  onClick={(e) => e.stopPropagation()}
                  className="mt-0.5 text-[10.5px] font-medium text-zinc-300 underline underline-offset-2 hover:text-white"
                >
                  Need help exporting?
                </Link>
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
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/90 px-4 py-2.5 text-center text-xs font-medium text-zinc-200 shadow-xl backdrop-blur-md">
                All trips hidden — adjust filters or enable trips in the studio panel.
              </div>
            </div>
          ) : null}

          {state.hasData ? (
            <ReelBottomOverlay
              routeRef={playback.hudTextRef}
              subRef={playback.hudSubRef}
              progressBarRef={playback.frameFillRef}
              hasData={state.hasData}
              visibleCount={state.compiled.length}
            />
          ) : null}
        </section>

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
          exportPreset={state.exportPreset ?? 'ig-1080'}
          quickFilter={state.quickFilter}
          cleanMode={cleanMode}
          labelsOn={labelsOn}
          freePan={freePan || keyframeMode}
          overviewMode={Boolean(state.overviewMode)}
          keyframeMode={keyframeMode}
          speedRecMode={speedRecMode}
          zoomKeyframes={state.zoomKeyframes ?? []}
          speedKeyframes={state.speedKeyframes ?? []}
          onTogglePlay={() => {
            setFreePan(false)
            setKeyframeMode(false)
            playback.handleTogglePlay()
          }}
          onReplay={() => {
            setFreePan(false)
            setKeyframeMode(false)
            playback.handleReplay()
          }}
          onStartRecord={() => {
            setFreePan(false)
            setKeyframeMode(false)
            setSpeedRecMode(false)
            playback.handleStartRecordReel()
          }}
          onCancelRecord={playback.handleCancelRecordReel}
          onSpeedChange={(nextSpeed) => {
            playback.setSpeed(nextSpeed)
            if (speedRecMode) {
              const pos = playback.getCurrentPosition()
              const tSec = Math.round((pos?.tSec ?? 0) * 100) / 100
              state.setSpeedKeyframes((prev) => {
                const filtered = prev.filter((k) => Math.abs(k.tSec - tSec) >= 0.15)
                return [...filtered, { tSec, speed: nextSpeed }].sort((a, b) => a.tSec - b.tSec)
              })
              showToast(`Speed KF: ${nextSpeed}× @ ${tSec.toFixed(1)}s`)
            }
          }}
          onMapLayerChange={state.setMapLayer}
          onCycleAspect={handleCycleAspect}
          onQuickFilterChange={(qf) => {
            state.setQuickFilter(qf)
            playback.resetPlaybackStart()
          }}
          onToggleLabels={() => setLabelsOn((v) => !v)}
          onToggleClean={handleToggleClean}
          onToggleFreePan={() => {
            setKeyframeMode(false)
            setFreePan((prev) => {
              const next = !prev
              if (next && playback.isPlaying) playback.handleTogglePlay()
              showToast(
                next
                  ? 'Camera unlocked — scroll to zoom, drag to pan'
                  : 'Camera locked back to timeline',
              )
              return next
            })
          }}
          onToggleOverviewMode={() => {
            state.setOverviewMode((prev) => {
              const next = !prev
              showToast(
                next
                  ? 'Zoomed-Out Map View ON — gentle overview zoom'
                  : 'Dynamic close-up zoom restored',
              )
              return next
            })
          }}
          onToggleKeyframeMode={() => {
            setKeyframeMode((prev) => {
              const next = !prev
              if (next) {
                setFreePan(true)
                if (playback.isPlaying) playback.handleTogglePlay()
                showToast('Keyframe mode — scroll to zoom, then Save Zoom KF')
              } else {
                setFreePan(false)
                const kfCount = (state.zoomKeyframes ?? []).length
                showToast(
                  kfCount > 0
                    ? `Stabilized ${kfCount} zoom keyframe${kfCount === 1 ? '' : 's'} with auto camera`
                    : 'Returned to auto camera',
                )
              }
              return next
            })
          }}
          onToggleSpeedRecMode={() => {
            setSpeedRecMode((prev) => {
              const next = !prev
              if (next) {
                const pos = playback.getCurrentPosition()
                const tSec = Math.round((pos?.tSec ?? 0) * 100) / 100
                state.setSpeedKeyframes((list) => {
                  if (list.length > 0) return list
                  return [{ tSec, speed: playback.speed }]
                })
                showToast('Speed recording ON — tap speeds while playing to record ramps')
              } else {
                const count = (state.speedKeyframes ?? []).length
                showToast(
                  `Saved ${count} speed keyframe${count === 1 ? '' : 's'} for offline render`,
                )
              }
              return next
            })
          }}
          onClearSpeedKeyframes={() => {
            state.setSpeedKeyframes([])
            setSpeedRecMode(false)
            showToast('Cleared all recorded speed keyframes')
          }}
          onRecordKeyframe={() => {
            const pos = playback.getCurrentPosition()
            const z = mapHandleRef.current?.getZoom()
            if (!pos || z === undefined) return
            const roundedZ = Math.round(z * 100) / 100
            const roundedU = Math.round(pos.u * 1000) / 1000
            state.setZoomKeyframes((prev) => {
              const filtered = prev.filter(
                (k) => !(k.legId === pos.legId && Math.abs(k.u - roundedU) < 0.12),
              )
              return [...filtered, { legId: pos.legId, u: roundedU, zoom: roundedZ }]
            })
            showToast(`Saved zoom z=${roundedZ.toFixed(1)} at ${pos.label}`)
          }}
          onStepLeg={playback.stepLeg}
          onClearKeyframes={() => {
            state.setZoomKeyframes([])
            showToast('Cleared all manual zoom keyframes')
          }}
          onSeek={playback.handleSeek}
          counterRef={playback.counterRef}
          scrubberFillRef={playback.fillRef}
          scrubberThumbRef={playback.thumbRef}
        />
      </main>

      {mobileOpen && !cleanMode ? (
        <button
          type="button"
          aria-label="Close studio panel"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-[620] cursor-default border-0 bg-black/60 lg:hidden"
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
        exportPreset={state.exportPreset ?? 'ig-1080'}
        onExportPresetChange={state.setExportPreset}
        exportFps={state.exportFps ?? 60}
        onExportFpsChange={state.setExportFps}
        colorGrade={state.colorGrade ?? 'cinematic'}
        onColorGradeChange={state.setColorGrade}
        outroStyle={state.outroStyle}
        onOutroStyleChange={state.setOutroStyle}
        outroBackdrop={state.outroBackdrop}
        onOutroBackdropChange={state.setOutroBackdrop}
        hudFont={state.hudFont}
        onHudFontChange={state.setHudFont}
        showWeather={state.showWeather}
        weatherLoading={state.weatherLoading}
        onToggleWeather={state.setShowWeather}
        showTourism={state.showTourism}
        onToggleTourism={state.setShowTourism}
        view3D={state.view3D}
        onToggleView3D={state.setView3D}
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
        renderProgress={playback.renderProgress}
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
        onExportTimeline={state.exportTimeline}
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
        role="status"
        aria-live="polite"
        className={cn(
          'pointer-events-none fixed top-4 left-1/2 z-[950] max-w-[min(92vw,540px)] -translate-x-1/2 rounded-md border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-center text-xs font-medium text-zinc-100 shadow-2xl transition-[opacity,transform] duration-200',
          toastMsg ? 'translate-y-0 opacity-100' : '-translate-y-4 opacity-0',
        )}
      >
        {toastMsg}
      </div>
    </div>
  )
}
