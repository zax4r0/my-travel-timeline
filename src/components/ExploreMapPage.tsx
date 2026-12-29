import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  CloudSun,
  Compass,
  Globe,
  Maximize2,
  Minus,
  Plus,
  Tag,
  Upload,
} from 'lucide-react'
import { useTimelineState } from '../hooks/useTimelineState'
import { cn } from '../lib/cn'
import { formatKm, mergeBBoxes } from '../lib/geometry'
import { MAP_THEME_BY_ID } from '../lib/mapThemes'
import { MapThemePicker } from './MapThemePicker'
import { TravelMap, type TravelMapHandle } from './TravelMap'
import { Button } from './ui/primitives'

/**
 * Full-Screen Google-Maps-style Explorer sharing all persisted Studio settings
 * (theme, weather, tourism, 3D Globe, filters & IndexedDB processed dataset).
 */
export function ExploreMapPage() {
  const mapHandleRef = useRef<TravelMapHandle | null>(null)
  const fittedOnceRef = useRef(false)
  const [labelsOn, setLabelsOn] = useState(true)
  const [showAllLegs, setShowAllLegs] = useState(true)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2000)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  const state = useTimelineState(showToast)
  const activeTheme = MAP_THEME_BY_ID[state.mapLayer] ?? MAP_THEME_BY_ID.satellite

  const exploreLegs = useMemo(() => {
    if (!showAllLegs) return state.compiled
    const merged = [...state.compiled, ...state.hiddenCompiled]
    return merged.map((leg, i) => ({ ...leg, idx: i, startTime: i, duration: 1 }))
  }, [showAllLegs, state.compiled, state.hiddenCompiled])

  const allBBox = useMemo(
    () => (exploreLegs.length > 0 ? mergeBBoxes(exploreLegs.map((l) => l.bbox)) : null),
    [exploreLegs],
  )

  const paintExplorer = useCallback(() => {
    mapHandleRef.current?.drawFrame({
      legs: exploreLegs,
      hiddenLegs: [],
      outroClusters: [],
      selectedOutroClusters: [],
      activeIdx: exploreLegs.length,
      easedProgress: 1,
      isFinished: false,
      finaleAlpha: 0,
      pulsePhase: 0,
      dt: 0,
      allowCameraStep: false,
      hudOverlay: null,
    })
  }, [exploreLegs])

  useEffect(() => {
    void state.mapLayer
    void labelsOn
    void state.showWeather
    void state.showTourism
    void state.view3D
    if (allBBox && !fittedOnceRef.current) {
      fittedOnceRef.current = true
      mapHandleRef.current?.fitAll(allBBox)
    }
    paintExplorer()
  }, [
    allBBox,
    state.mapLayer,
    labelsOn,
    state.showWeather,
    state.showTourism,
    state.view3D,
    paintExplorer,
  ])

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-zinc-950">
      <TravelMap
        ref={mapHandleRef}
        mapLayer={state.mapLayer}
        aspectRatio="full"
        labelsOn={labelsOn}
        showWeather={state.showWeather}
        showTourism={state.showTourism}
        view3D={state.view3D}
        isRecording={false}
        freePan={true}
      />

      {/* Top Floating Toolbar */}
      <header className="pointer-events-none fixed inset-x-3 top-3 z-[600] flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800/90 bg-zinc-950/90 px-2.5 py-1.5 shadow-2xl backdrop-blur-md">
          <Link
            to="/app"
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-[12px] font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Studio</span>
          </Link>

          <div className="hidden h-4 w-px bg-zinc-800 sm:block" />

          <div className="px-1 text-[12.5px] font-semibold text-zinc-100">
            {state.title}
            {exploreLegs.length > 0 ? (
              <span className="ml-2 font-mono text-[11.5px] font-normal text-zinc-400 tabular-nums">
                {exploreLegs.length} trips ·{' '}
                {formatKm(showAllLegs ? state.grandTotalKm : state.totalKm)}
              </span>
            ) : null}
          </div>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-800/90 bg-zinc-950/90 px-2 py-1.5 shadow-2xl backdrop-blur-md">
          <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5">
            <button
              type="button"
              aria-pressed={showAllLegs}
              onClick={() => setShowAllLegs(true)}
              className={cn(
                'cursor-pointer rounded-sm px-2 py-1 text-[11.5px] font-medium transition-colors',
                showAllLegs ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              All ({state.compiled.length + state.hiddenCompiled.length})
            </button>
            <button
              type="button"
              aria-pressed={!showAllLegs}
              onClick={() => setShowAllLegs(false)}
              className={cn(
                'cursor-pointer rounded-sm px-2 py-1 text-[11.5px] font-medium transition-colors',
                !showAllLegs ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              Selected ({state.compiled.length})
            </button>
          </div>

          <MapThemePicker
            mapLayer={state.mapLayer}
            disabled={false}
            side="bottom"
            onChange={state.setMapLayer}
          />

          <Button
            variant={labelsOn && activeTheme.supportsLabelsOverlay ? 'secondary' : 'outline'}
            size="xs"
            disabled={!activeTheme.supportsLabelsOverlay}
            aria-pressed={labelsOn && activeTheme.supportsLabelsOverlay}
            onClick={() => setLabelsOn((v) => !v)}
          >
            <Tag className="h-3 w-3" />
            <span className="hidden sm:inline">Labels</span>
          </Button>
          <Button
            variant={state.view3D ? 'secondary' : 'outline'}
            size="xs"
            aria-pressed={state.view3D}
            onClick={() => state.setView3D((v) => !v)}
          >
            <Globe className="h-3 w-3" />
            <span className="hidden sm:inline">3D</span>
          </Button>
          <Button
            variant={state.showTourism ? 'secondary' : 'outline'}
            size="xs"
            aria-pressed={state.showTourism}
            onClick={() => state.setShowTourism((v) => !v)}
          >
            <Compass className="h-3 w-3" />
            <span className="hidden sm:inline">Spots</span>
          </Button>
          <Button
            variant={state.showWeather ? 'secondary' : 'outline'}
            size="xs"
            aria-pressed={state.showWeather}
            onClick={() => state.setShowWeather((v) => !v)}
          >
            <CloudSun className="h-3 w-3" />
            <span className="hidden sm:inline">Weather</span>
          </Button>
        </div>
      </header>

      {/* Empty State */}
      {!state.hasData ? (
        <div className="pointer-events-none fixed inset-0 z-[500] flex items-center justify-center p-6">
          <Link
            to="/app"
            className="pointer-events-auto flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/90 px-4 py-3 text-sm font-medium text-zinc-100 shadow-2xl backdrop-blur-md hover:border-zinc-600"
          >
            <Upload className="h-4 w-4" />
            <span>Import Timeline.json in Studio to explore</span>
          </Link>
        </div>
      ) : null}

      {/* Bottom-Right Google Maps Zoom & Fit Controls */}
      <div className="fixed right-4 bottom-5 z-[600] flex flex-col gap-1.5 rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-1.5 shadow-2xl backdrop-blur-md">
        <Button
          variant="outline"
          size="xs"
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => mapHandleRef.current?.zoomBy(0.9)}
          className="h-8 w-8 px-0"
        >
          <Plus className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="xs"
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => mapHandleRef.current?.zoomBy(-0.9)}
          className="h-8 w-8 px-0"
        >
          <Minus className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="xs"
          title="Fit all routes"
          aria-label="Fit all routes"
          disabled={!allBBox}
          onClick={() => allBBox && mapHandleRef.current?.fitAll(allBBox)}
          className="h-8 w-8 px-0"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Hint Pill */}
      <div className="pointer-events-none fixed bottom-5 left-4 z-[550] hidden rounded-md border border-zinc-800/80 bg-zinc-950/80 px-2.5 py-1 text-[11px] font-medium text-zinc-400 backdrop-blur-md sm:block">
        Drag to pan · Scroll to zoom · Pinch on touch
      </div>

      {toastMsg ? (
        <div className="pointer-events-none fixed top-16 left-1/2 z-[950] -translate-x-1/2 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 shadow-2xl">
          {toastMsg}
        </div>
      ) : null}
    </div>
  )
}
