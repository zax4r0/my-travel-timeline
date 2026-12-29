interface ReelBottomOverlayProps {
  routeRef: React.RefObject<HTMLSpanElement | null>
  subRef: React.RefObject<HTMLSpanElement | null>
  progressBarRef: React.RefObject<HTMLDivElement | null>
  hasData?: boolean
  visibleCount?: number
}

/**
 * Sleek bottom-left route overlay matching the landing demo showcase:
 * crisp mode + route title, subtle monospace distance/date line, and
 * full-width gradient progress bar driven directly via refs at 60 FPS.
 */
export function ReelBottomOverlay({
  routeRef,
  subRef,
  progressBarRef,
  hasData = false,
  visibleCount = 0,
}: ReelBottomOverlayProps) {
  const noVisible = hasData && visibleCount === 0
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[420] bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-9 pb-3.5">
      <div className="min-w-0">
        <span
          ref={routeRef}
          className="block truncate text-[13.5px] leading-5 font-semibold tracking-[-0.01em] text-zinc-50"
        >
          {noVisible ? 'No visible trips' : 'Ready to import'}
        </span>
        <span
          ref={subRef}
          className="block truncate font-mono text-[11px] leading-4 text-zinc-400"
        >
          {noVisible ? 'Adjust filters or enable trips in Studio' : 'Upload Timeline.json to animate'}
        </span>
      </div>

      <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/15">
        <div
          ref={progressBarRef}
          className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300"
          style={{ width: '0%' }}
        />
      </div>
    </div>
  )
}
