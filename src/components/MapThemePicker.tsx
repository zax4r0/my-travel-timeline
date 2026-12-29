import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronUp, Layers } from 'lucide-react'
import { cn } from '../lib/cn'
import { MAP_THEME_BY_ID, MAP_THEMES } from '../lib/mapThemes'
import type { MapLayer } from '../lib/types'
import { Button, SearchInput } from './ui/primitives'

interface MapThemePickerProps {
  mapLayer: MapLayer
  disabled: boolean
  side?: 'top' | 'bottom'
  onChange: (layer: MapLayer) => void
}

/**
 * Roomy searchable shadcn/ui Popover selector for all verified zero-API-key map themes.
 * Automatically scrolls the currently active theme into center view whenever opened.
 */
export function MapThemePicker({
  mapLayer,
  disabled,
  side = 'top',
  onChange,
}: MapThemePickerProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const selectedItemRef = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKeyDown)
    // Auto-scroll to the active theme immediately when opening the menu
    const rafId = requestAnimationFrame(() => {
      selectedItemRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKeyDown)
      cancelAnimationFrame(rafId)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return MAP_THEMES
    return MAP_THEMES.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q),
    )
  }, [search])

  const activeTheme = MAP_THEME_BY_ID[mapLayer] ?? MAP_THEME_BY_ID.satellite

  return (
    <div ref={menuRef} className="relative">
      <Button
        variant="outline"
        size="xs"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        title="Switch map theme"
        className="w-[122px] justify-between px-2.5"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate">{activeTheme.shortLabel}</span>
        </span>
        <ChevronUp
          className={cn(
            'h-3 w-3 shrink-0 text-zinc-500 transition-transform duration-200',
            side === 'bottom' ? (open ? '' : 'rotate-180') : open ? 'rotate-180' : '',
          )}
        />
      </Button>

      {open && !disabled ? (
        <div
          className={cn(
            'animate-popover-in absolute z-[700] w-[min(calc(100vw-40px),372px)] rounded-xl border border-zinc-800 bg-zinc-950/98 p-3 shadow-2xl backdrop-blur-xl',
            side === 'bottom' ? 'top-11 right-0' : 'bottom-11 left-0',
          )}
        >
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={`Search ${MAP_THEMES.length} free map themes...`}
            className="mb-2.5"
          />
          <div
            role="listbox"
            aria-label="Map themes"
            className="panel-scroll flex max-h-[420px] flex-col gap-1.5 overflow-y-auto pr-1"
          >
            {filtered.map((t) => {
              const selected = t.id === mapLayer
              return (
                <button
                  key={t.id}
                  ref={selected ? selectedItemRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(t.id)
                    setOpen(false)
                    setSearch('')
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-start justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
                    selected
                      ? 'border-zinc-600 bg-zinc-800/90 text-zinc-50'
                      : 'border-transparent text-zinc-300 hover:border-zinc-800 hover:bg-zinc-900',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13px] leading-5 font-semibold">
                      <span>{t.label}</span>
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-400">
                        {t.category}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[12px] leading-4 text-zinc-400">
                      {t.description}
                    </div>
                  </div>
                  {selected ? <Check className="mt-1 h-4 w-4 shrink-0 text-emerald-400" /> : null}
                </button>
              )
            })}
            {filtered.length === 0 ? (
              <div className="py-5 text-center text-[12.5px] text-zinc-500">No matching themes</div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
