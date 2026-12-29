import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronUp, Layers } from 'lucide-react'
import { cn } from '../lib/cn'
import { MAP_THEME_BY_ID, MAP_THEMES } from '../lib/mapThemes'
import type { MapLayer } from '../lib/types'
import { Button, SearchInput } from './ui/primitives'

interface MapThemePickerProps {
  mapLayer: MapLayer
  disabled: boolean
  onChange: (layer: MapLayer) => void
}

/**
 * Searchable shadcn/ui Popover selector for all 8 map themes
 * (Satellite, Google Streets, Strava, Terrain, Dark, Sci-Fi, Blueprint, Vector).
 */
export function MapThemePicker({ mapLayer, disabled, onChange }: MapThemePickerProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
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
        onClick={() => setOpen((v) => !v)}
        title="Switch map theme"
        className="w-[114px] justify-between px-2.5"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate">{activeTheme.shortLabel}</span>
        </span>
        <ChevronUp className={cn('h-3 w-3 shrink-0 text-zinc-500 transition-transform duration-200', open ? 'rotate-180' : '')} />
      </Button>

      {open && !disabled ? (
        <div className="animate-popover-in absolute bottom-10 left-0 z-[700] w-72 rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 shadow-2xl">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search map themes..."
            className="mb-2"
          />
          <div className="panel-scroll flex max-h-64 flex-col gap-1 overflow-y-auto">
            {filtered.map((t) => {
              const selected = t.id === mapLayer
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onChange(t.id)
                    setOpen(false)
                    setSearch('')
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-start justify-between gap-2 rounded-md px-2.5 py-2 text-left transition-colors',
                    selected ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-300 hover:bg-zinc-900',
                  )}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[12.5px] leading-5 font-medium">
                      <span>{t.label}</span>
                      <span className="text-[11px] text-zinc-500">{t.category}</span>
                    </div>
                    <div className="truncate text-[11.5px] leading-4 text-zinc-500">{t.description}</div>
                  </div>
                  {selected ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-zinc-100" /> : null}
                </button>
              )
            })}
            {filtered.length === 0 ? (
              <div className="py-3 text-center text-[12px] text-zinc-500">No matching themes</div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
