import { memo, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, Download, FileJson, Trash2, Upload } from 'lucide-react'
import { cn } from '../lib/cn'
import type { ExportScope } from '../lib/timelineExporter'
import { Button, CollapsibleBody, SectionCard } from './ui/primitives'

interface UploadSectionProps {
  onImportFile: (file: File, mode: 'replace' | 'merge') => void
  onExportTimeline: (scope: ExportScope) => void
  uploadStatus: string | null
  onResetSaved: () => void
  hasData: boolean
}

/**
 * shadcn/ui Google Maps Timeline.json importer with drag-and-drop and persistence clear.
 */
export const UploadSection = memo(function UploadSection({
  onImportFile,
  onExportTimeline,
  uploadStatus,
  onResetSaved,
  hasData,
}: UploadSectionProps) {
  const [open, setOpen] = useState(true)
  const [dragging, setDragging] = useState(false)
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  return (
    <SectionCard>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between px-3.5 py-3 text-[13px] leading-5 font-semibold text-zinc-100 transition-colors hover:bg-zinc-900"
      >
        <span className="inline-flex items-center gap-2">
          <FileJson className="h-4 w-4 text-zinc-400" />
          <span>Timeline Data</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 text-zinc-500 transition-transform duration-200', open ? '' : '-rotate-90')} />
      </button>

      <CollapsibleBody open={open}>
        <div className="flex flex-col gap-3 border-t border-zinc-800/80 px-3.5 py-3.5">
          {hasData ? (
            <div className="grid grid-cols-2 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              {(['replace', 'merge'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setImportMode(m)}
                  className={cn(
                    'cursor-pointer rounded-sm py-1.5 text-[12px] leading-4 font-medium capitalize transition-colors',
                    importMode === m ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300',
                  )}
                >
                  {m} Dataset
                </button>
              ))}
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
            className={cn(
              'flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed px-3.5 py-4 text-center transition-colors',
              dragging
                ? 'border-zinc-400 bg-zinc-800/70 text-zinc-50'
                : 'border-zinc-700 bg-zinc-950/70 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-900/70',
            )}
          >
            <Upload className="h-4 w-4 text-zinc-400" />
            <div className="text-[13px] leading-5 font-medium">
              {dragging ? 'Drop Timeline.json here' : 'Import Timeline.json'}
            </div>
            <div className="text-[11.5px] leading-4 text-zinc-500">
              Google Maps export or saved processed JSON · 100% on-device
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
            <div className="flex items-start gap-2 text-[12px] leading-4 text-emerald-400">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{uploadStatus}</span>
            </div>
          ) : null}

          {hasData ? (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onExportTimeline('all')}
                  title="Export full processed dataset (roads, places, weather, spots & settings)"
                  className="w-full"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Processed</span>
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onExportTimeline('visible')}
                  title="Export only the currently visible timeline legs"
                  className="w-full"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Timeline</span>
                </Button>
              </div>
              <Button variant="outline" size="xs" onClick={onResetSaved} className="w-full text-zinc-400 hover:text-red-300">
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear Data &amp; Preferences</span>
              </Button>
            </div>
          ) : null}
        </div>
      </CollapsibleBody>
    </SectionCard>
  )
})
