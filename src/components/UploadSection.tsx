import { memo, useRef, useState } from 'react'

interface UploadSectionProps {
  onImportFile: (file: File, mode: 'replace' | 'merge') => void
  uploadStatus: string | null
  onResetSaved: () => void
  hasData: boolean
}

/**
 * Expanded-by-default client-side Google Maps Timeline.json importer
 * with both click-to-browse and drag-and-drop support.
 */
export const UploadSection = memo(function UploadSection({
  onImportFile,
  uploadStatus,
  onResetSaved,
  hasData,
}: UploadSectionProps) {
  const [open, setOpen] = useState(true)
  const [dragging, setDragging] = useState(false)
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  return (
    <section className="shrink-0 overflow-hidden rounded-[14px] border border-white/10 bg-white/[0.025]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between bg-transparent px-3 py-2.5 text-[11px] font-extrabold tracking-[0.05em] text-slate-200 uppercase hover:bg-white/[0.03]"
      >
        <span>Upload Timeline.json</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>

      {open ? (
        <div className="flex flex-col gap-2 px-3 pb-3">
          {hasData ? (
            <div className="flex gap-3 text-[11px] font-semibold text-slate-300">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="import-mode"
                  value="replace"
                  checked={importMode === 'replace'}
                  onChange={() => setImportMode('replace')}
                  className="accent-accent-cyan"
                />
                Replace
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="import-mode"
                  value="merge"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                  className="accent-accent-booking"
                />
                Merge
              </label>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const file = e.dataTransfer.files?.[0]
              if (file) onImportFile(file, hasData ? importMode : 'replace')
            }}
            className={`w-full cursor-pointer rounded-[11px] border border-dashed p-3 text-center transition-colors ${
              dragging
                ? 'border-accent-cyan bg-accent-cyan/20 text-white'
                : 'border-accent-cyan/45 bg-accent-cyan/[0.08] text-cyan-100 hover:bg-accent-cyan/[0.14]'
            }`}
          >
            <div className="text-[11.5px] font-bold">
              {dragging ? 'Drop Timeline.json here' : 'Drop or choose Timeline.json'}
            </div>
            <div className="mt-1 text-[10px] font-medium text-slate-400">
              Supports semanticSegments &amp; legacy E7. Filters GPS spikes (&gt;1,200 km/h) &amp;
              jitter (&lt;50 m).
            </div>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) {
                onImportFile(file, hasData ? importMode : 'replace')
                e.target.value = ''
              }
            }}
          />

          {uploadStatus ? (
            <div className="text-[10.5px] font-semibold text-emerald-300">{uploadStatus}</div>
          ) : null}

          {hasData ? (
            <button
              type="button"
              onClick={onResetSaved}
              className="w-full cursor-pointer rounded-[9px] border border-white/12 bg-card px-2 py-1.5 text-[10px] font-bold text-slate-200 transition-colors hover:border-white/25 hover:bg-[#1f212e]"
            >
              Clear Data &amp; Saved Preferences
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
})
