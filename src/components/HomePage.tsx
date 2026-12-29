import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Check,
  FileJson,
  Laptop,
  Smartphone,
  Upload,
} from 'lucide-react'
import { cn } from '../lib/cn'
import { HeroMapShowcase } from './HeroMapShowcase'
import { Reveal } from './Reveal'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'

type DeviceKey = 'android' | 'ios' | 'desktop' | 'bundle'

interface ExportMethod {
  id: DeviceKey
  label: string
  sublabel: string
  icon: typeof Smartphone
  noteTitle: string
  intro: string
  steps: Array<{ title: string; detail: string }>
  tip: string
  caveat?: string
}

const EXPORT_METHODS: ExportMethod[] = [
  {
    id: 'android',
    label: 'Android',
    sublabel: 'On-device settings',
    icon: Smartphone,
    noteTitle: 'Best for most Android phones',
    intro:
      'Google now keeps Timeline on your phone instead of the cloud. Pull the JSON file straight from your Location settings:',
    steps: [
      {
        title: 'Open Settings → Location',
        detail:
          'Tap Location services → Timeline. On Samsung or older skins, check Settings → Google → All services → Timeline.',
      },
      {
        title: 'Tap Export Timeline data',
        detail:
          'Pick the Google account you travel with, then confirm your screen lock if prompted.',
      },
      {
        title: 'Save Timeline.json',
        detail:
          'Save it to Downloads or Google Drive. Keep the file private — it contains your Home and Work pins.',
      },
      {
        title: 'Drop it into the Studio',
        detail:
          'Upload on your phone, or send it to a laptop (Quick Share, Drive, or USB) for smoother 2K video recording.',
      },
    ],
    tip: 'If you have multiple years of history, a desktop browser handles large files and 2K MP4 export much faster than mobile.',
    caveat: 'Exact menu labels vary slightly between Pixel, Samsung One UI, and Android 14–16.',
  },
  {
    id: 'ios',
    label: 'iPhone & iPad',
    sublabel: 'Google Maps app',
    icon: Smartphone,
    noteTitle: 'Export straight to Apple Files',
    intro:
      'On iOS, Timeline exports live inside the Google Maps app rather than iPhone system settings:',
    steps: [
      {
        title: 'Open Google Maps → Your Timeline',
        detail:
          'Tap your profile photo in the top-right corner, confirm the right account, and choose Your Timeline.',
      },
      {
        title: 'Open Location & privacy settings',
        detail:
          'Tap the three dots (•••) in the top-right corner, then open Location & privacy settings (or Personal content).',
      },
      {
        title: 'Export Timeline data',
        detail: 'Select Save to Files and put Timeline.json in On My iPhone or iCloud Drive.',
      },
      {
        title: 'Upload or AirDrop to Mac',
        detail:
          'Import directly from Files on iPhone/iPad, or AirDrop it to a desktop browser for full-speed rendering.',
      },
    ],
    tip: 'Don’t see the export option? Update Google Maps in the App Store and verify Timeline recording is turned on.',
    caveat:
      'iOS Safari can cap video recorder codecs and bitrates; desktop Chrome, Edge, or Safari produces cleaner 2K exports.',
  },
  {
    id: 'desktop',
    label: 'Desktop / Web',
    sublabel: 'Google Takeout',
    icon: Laptop,
    noteTitle: 'For older cloud archives',
    intro:
      'Use Google Takeout if your account hasn’t switched to on-device Timeline yet, or if you’re opening a backup you downloaded earlier:',
    steps: [
      {
        title: 'Go to takeout.google.com',
        detail:
          'Click “Deselect all” first so you only download location data instead of your whole Google account.',
      },
      {
        title: 'Check Location History (Timeline)',
        detail:
          'Make sure the format is set to JSON (not KML). Click Next step → Export once → .zip.',
      },
      {
        title: 'Unzip the downloaded archive',
        detail:
          'Open the extracted Location History folder and look for Timeline.json or a Semantic Location History monthly JSON.',
      },
      {
        title: 'Load the file in /app',
        detail: 'Drag any supported JSON file directly onto the map stage in the Studio.',
      },
    ],
    tip: 'Save a local copy of old Takeout zips — Google removes cloud archives after account migration deadlines.',
    caveat:
      'If Takeout gives you an empty or README-only folder, your account has already migrated. Use the Android or iPhone tabs instead.',
  },
  {
    id: 'bundle',
    label: 'Saved Bundle',
    sublabel: 'Studio JSON file',
    icon: FileJson,
    noteTitle: 'Pick up where you left off',
    intro:
      'Already cleaned up your trips, snapped roads, and set your pacing? Re-import a Studio bundle to restore everything instantly:',
    steps: [
      {
        title: 'Export from the Studio',
        detail:
          'Inside /app, open Import / Export and download either the Full Processed Bundle or just the Visible Timeline.',
      },
      {
        title: 'Keep it backed up locally',
        detail:
          'Bundles keep your edited legs, traced road lines, weather tags, landmarks, and preferences in one .json file.',
      },
      {
        title: 'Drop it back in on any device',
        detail:
          'Open the Studio on another laptop or browser and drag the bundle in — no need to re-fetch roads or city names.',
      },
    ],
    tip: 'A saved bundle still contains coordinates and trip timestamps, so treat it with the same care as your original export.',
  },
]

const FLOW_STEPS = [
  {
    num: '01',
    title: 'Export your file',
    desc: 'Pull Timeline.json from Android, iPhone, or an older Google Takeout archive in under two minutes.',
  },
  {
    num: '02',
    title: 'Cut the commute clutter',
    desc: 'Drop it in the Studio. Short repeats get grouped so flights, road trips, and new cities stand out.',
  },
  {
    num: '03',
    title: 'Record your reel',
    desc: 'Pick a map theme, choose 9:16, 4:5, or 1:1, and export a sharp video straight from your browser.',
  },
]

const LOCAL_ITEMS = [
  'Raw Timeline.json parsing inside browser memory',
  'Processed trips saved to IndexedDB on your device',
  'Studio title, theme, fonts & filters in localStorage',
  'Zero user accounts, logins, or backend database',
  'Zero advertising, analytics, or tracking cookies',
]

const EXTERNAL_ITEMS = [
  { name: 'Map & 3D terrain tiles', detail: 'Esri ArcGIS, AWS Open Data, OpenFreeMap' },
  { name: 'City & locality names', detail: 'BigDataCloud & OSM Nominatim (~2.8 km bucket)' },
  { name: 'Road curve snapping', detail: 'Project OSRM public server (~1.1 m precision)' },
  {
    name: 'Building footprints',
    detail: 'Overpass API mirrors (< 35 km or spots, ~550 m bucket)',
  },
  {
    name: 'Weather & landmarks',
    detail: 'Open-Meteo (~28 km, incl. hidden flights) & Wikipedia (~1.4 km) when toggled on',
  },
]

export function HomePage() {
  const [activeDevice, setActiveDevice] = useState<DeviceKey>('android')
  const tabRefs = useRef<Partial<Record<DeviceKey, HTMLButtonElement | null>>>({})
  const current = EXPORT_METHODS.find((m) => m.id === activeDevice) ?? EXPORT_METHODS[0]
  const ActiveIcon = current.icon

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % EXPORT_METHODS.length
    else if (e.key === 'ArrowLeft')
      nextIndex = (index - 1 + EXPORT_METHODS.length) % EXPORT_METHODS.length
    else if (e.key === 'Home') nextIndex = 0
    else if (e.key === 'End') nextIndex = EXPORT_METHODS.length - 1
    else return

    e.preventDefault()
    const nextMethod = EXPORT_METHODS[nextIndex]
    setActiveDevice(nextMethod.id)
    tabRefs.current[nextMethod.id]?.focus()
  }

  return (
    <div className="min-h-dvh overflow-x-clip bg-[#070709] text-[#f4f4f2]">
      <SiteHeader />

      <main>
        {/* Asymmetric Editorial Hero with REAL Live Animated Map */}
        <section className="relative overflow-hidden border-b border-zinc-800/80">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(34,211,238,0.08),transparent_42%),radial-gradient(circle_at_88%_35%,rgba(232,121,249,0.06),transparent_40%)]"
          />

          <div className="relative mx-auto grid max-w-6xl items-center gap-8 px-4 pt-9 pb-12 sm:px-8 sm:pt-16 sm:pb-24 lg:grid-cols-12 lg:gap-10 lg:pt-20 lg:pb-24">
            {/* Editorial Copy Column */}
            <div className="lg:col-span-6">
              <p
                style={{ animationDelay: '40ms' }}
                className="animate-hero-rise font-mono text-[12px] font-medium tracking-[0.12em] text-cyan-300 uppercase sm:text-[13px]"
              >
                Google Timeline → Reel Studio
              </p>

              <h1
                style={{
                  fontFamily: '"Space Grotesk Variable", var(--font-sans)',
                  animationDelay: '120ms',
                }}
                className="animate-hero-rise mt-3 text-[clamp(2.15rem,7vw,4.35rem)] leading-[1.04] font-semibold tracking-[-0.035em] text-[#f4f4f2] sm:mt-4"
              >
                Every trip you took, turned into{' '}
                <em
                  style={{ fontFamily: '"Playfair Display Variable", Georgia, serif' }}
                  className="font-normal text-cyan-200 italic"
                >
                  motion.
                </em>
              </h1>

              <p
                style={{ animationDelay: '220ms' }}
                className="animate-hero-rise mt-4 max-w-[46ch] text-[15.5px] leading-[1.6] text-zinc-300 sm:mt-6 sm:text-[18px]"
              >
                Drop your Google Timeline file into the browser to turn years of pins into one
                smooth travel reel.
              </p>

              <div
                style={{ animationDelay: '300ms' }}
                className="animate-hero-rise mt-6 flex flex-col gap-2.5 sm:mt-8 sm:flex-row sm:items-center sm:gap-3"
              >
                <Link
                  to="/app"
                  className="inline-flex h-12 items-center justify-center gap-2.5 rounded-xl bg-[#f4f4f2] px-6 text-[15px] font-semibold text-zinc-950 transition-all hover:-translate-y-0.5 hover:bg-white active:translate-y-0"
                >
                  <Upload className="h-4 w-4" />
                  <span>Launch Studio</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#export"
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-zinc-700/80 bg-zinc-900/50 px-6 text-[15px] font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-900"
                >
                  How to export your file
                </a>
              </div>

              <div
                style={{ animationDelay: '380ms' }}
                className="animate-hero-rise mt-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-zinc-800/80 pt-5 text-[13px] text-zinc-400 sm:mt-8 sm:gap-x-6 sm:pt-6 sm:text-[13.5px]"
              >
                <span>No signup needed</span>
                <span className="hidden text-zinc-700 sm:inline">•</span>
                <span>9:16, 4:5 &amp; 1:1 export</span>
                <span className="hidden text-zinc-700 sm:inline">•</span>
                <span>Zero ad cookies</span>
              </div>
            </div>

            {/* Live Animated Real-Tile Map Showcase */}
            <div style={{ animationDelay: '180ms' }} className="animate-hero-rise lg:col-span-6">
              <HeroMapShowcase />
            </div>
          </div>
        </section>

        {/* Clean 3-Step Editorial Strip (no icon boxes) */}
        <section className="border-b border-zinc-800/80 bg-[#0a0a0d] py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="grid gap-10 md:grid-cols-3 md:gap-8">
              {FLOW_STEPS.map((step, i) => (
                <Reveal key={step.num} delayMs={i * 90}>
                  <div className="border-t border-zinc-700/80 pt-5">
                    <span className="font-mono text-[13px] font-semibold tracking-wider text-cyan-300">
                      {step.num}
                    </span>
                    <h2
                      style={{ fontFamily: '"Space Grotesk Variable", var(--font-sans)' }}
                      className="mt-2.5 text-[22px] font-semibold tracking-tight text-zinc-50"
                    >
                      {step.title}
                    </h2>
                    <p className="mt-2.5 text-[15.5px] leading-[1.6] text-zinc-300">{step.desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Multi-Device Google Timeline Export Guide */}
        <section id="export" className="scroll-mt-20 border-b border-zinc-800/80 py-20 sm:py-28">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <Reveal>
              <div className="max-w-2xl">
                <p className="font-mono text-[13px] font-medium tracking-[0.12em] text-cyan-300 uppercase">
                  Export Guide
                </p>
                <h2
                  style={{ fontFamily: '"Space Grotesk Variable", var(--font-sans)' }}
                  className="mt-3 text-[clamp(1.9rem,3.6vw,3rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-zinc-50"
                >
                  Get your{' '}
                  <em
                    style={{ fontFamily: '"Playfair Display Variable", Georgia, serif' }}
                    className="font-normal italic"
                  >
                    Timeline.json
                  </em>{' '}
                  from any device.
                </h2>
                <p className="mt-4 text-[16px] leading-[1.6] text-zinc-300">
                  Google moved Timeline storage onto phones for most accounts. Choose your device
                  below to grab the right file.
                </p>
              </div>
            </Reveal>

            {/* Clean Underline / Pill Tab Bar */}
            <Reveal delayMs={80}>
              <div
                role="tablist"
                aria-label="Choose your device"
                className="mt-8 grid grid-cols-2 gap-2 sm:mt-10 sm:flex sm:flex-wrap sm:gap-3"
              >
                {EXPORT_METHODS.map((method, index) => {
                  const Icon = method.icon
                  const active = method.id === activeDevice
                  return (
                    <button
                      key={method.id}
                      ref={(el) => {
                        tabRefs.current[method.id] = el
                      }}
                      id={`export-tab-${method.id}`}
                      role="tab"
                      type="button"
                      tabIndex={active ? 0 : -1}
                      aria-selected={active}
                      aria-controls={`export-panel-${method.id}`}
                      onClick={() => setActiveDevice(method.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, index)}
                      className={cn(
                        'inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition-all duration-200 sm:gap-2.5 sm:px-4 sm:py-3',
                        active
                          ? 'border-zinc-200 bg-[#f4f4f2] text-zinc-950 shadow-lg'
                          : 'border-zinc-800 bg-zinc-900/50 text-zinc-300 hover:border-zinc-600 hover:bg-zinc-900',
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-zinc-950' : 'text-cyan-300',
                        )}
                      />
                      <span className="truncate text-[13.5px] font-semibold sm:text-[14.5px]">
                        {method.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            </Reveal>

            {/* Animated Active Guide Panel */}
            <div
              key={current.id}
              id={`export-panel-${current.id}`}
              role="tabpanel"
              aria-labelledby={`export-tab-${current.id}`}
              className="animate-panel-swap mt-5 overflow-hidden rounded-2xl border border-zinc-800 bg-[#0d0d11] sm:mt-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 px-5 py-4 sm:px-8 sm:py-5">
                <div className="flex items-center gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 text-cyan-300 sm:h-11 sm:w-11">
                    <ActiveIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <h3
                      style={{ fontFamily: '"Space Grotesk Variable", var(--font-sans)' }}
                      className="text-[18px] leading-snug font-semibold text-zinc-50 sm:text-xl"
                    >
                      {current.label} — {current.sublabel}
                    </h3>
                    <p className="text-[13.5px] text-zinc-400 sm:text-[14px]">
                      {current.noteTitle}
                    </p>
                  </div>
                </div>
              </div>

              <div className="px-5 py-5 sm:px-8 sm:py-8">
                <p className="max-w-[66ch] text-[16px] leading-[1.65] text-zinc-200">
                  {current.intro}
                </p>

                <ol className="mt-7 divide-y divide-zinc-800/80 border-y border-zinc-800/80">
                  {current.steps.map((step, idx) => (
                    <li
                      key={step.title}
                      className="grid gap-2 py-5 sm:grid-cols-12 sm:items-baseline sm:gap-6"
                    >
                      <div className="flex items-baseline gap-3 sm:col-span-5">
                        <span className="font-mono text-[13px] font-semibold text-cyan-300">
                          0{idx + 1}
                        </span>
                        <h4 className="text-[16px] font-semibold text-zinc-50">{step.title}</h4>
                      </div>
                      <p className="text-[15px] leading-[1.6] text-zinc-300 sm:col-span-7">
                        {step.detail}
                      </p>
                    </li>
                  ))}
                </ol>

                <div className="mt-6 grid gap-4 md:grid-cols-2">
                  <div className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 text-[14px] leading-[1.6] text-zinc-300">
                    <Check className="mt-1 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      <strong className="font-semibold text-zinc-100">Tip:</strong> {current.tip}
                    </span>
                  </div>
                  {current.caveat ? (
                    <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-4 text-[14px] leading-[1.6] text-amber-100/90">
                      <AlertCircle className="mt-1 h-4 w-4 shrink-0 text-amber-300" />
                      <span>
                        <strong className="font-semibold text-amber-200">Heads up:</strong>{' '}
                        {current.caveat}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div className="mt-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                  <p className="text-[14px] text-zinc-400">
                    Only upload your own data. Hide Home and Work before sharing exported videos.
                  </p>
                  <Link
                    to="/app"
                    className="inline-flex shrink-0 items-center gap-2 text-[15px] font-semibold text-cyan-300 transition-colors hover:text-cyan-200"
                  >
                    Open Studio to import
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Honest 2-Column Data Ledger */}
        <section id="data-flow" className="scroll-mt-20 py-20 sm:py-28">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <Reveal>
              <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
                <div className="max-w-2xl">
                  <p className="font-mono text-[13px] font-medium tracking-[0.12em] text-cyan-300 uppercase">
                    Plain-English Privacy
                  </p>
                  <h2
                    style={{ fontFamily: '"Space Grotesk Variable", var(--font-sans)' }}
                    className="mt-3 text-[clamp(1.9rem,3.6vw,3rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-zinc-50"
                  >
                    No vague “100% private” claims.
                  </h2>
                  <p className="mt-4 text-[16px] leading-[1.6] text-zinc-300">
                    Here is the exact split between what stays on your device and what your browser
                    asks third-party map services for.
                  </p>
                </div>
                <Link
                  to="/privacy"
                  className="inline-flex shrink-0 items-center gap-1.5 text-[15px] font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  Full Privacy Policy
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
              </div>
            </Reveal>

            <div className="mt-10 grid gap-6 lg:grid-cols-2">
              <Reveal delayMs={60}>
                <div className="h-full rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 sm:p-8">
                  <h3 className="text-[18px] font-semibold text-zinc-50 sm:text-[19px]">
                    Stays inside your browser
                  </h3>
                  <ul className="mt-4 divide-y divide-zinc-800/80 sm:mt-5">
                    {LOCAL_ITEMS.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-3 py-3 text-[14.5px] leading-[1.55] text-zinc-300 sm:py-3.5 sm:text-[15px]"
                      >
                        <Check className="mt-1 h-4 w-4 shrink-0 text-emerald-400" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Reveal>

              <Reveal delayMs={140}>
                <div className="h-full rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 sm:p-8">
                  <h3 className="text-[18px] font-semibold text-zinc-50 sm:text-[19px]">
                    Sent directly to third-party APIs
                  </h3>
                  <ul className="mt-4 divide-y divide-zinc-800/80 sm:mt-5">
                    {EXTERNAL_ITEMS.map((item) => (
                      <li
                        key={item.name}
                        className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4 sm:py-3.5"
                      >
                        <span className="text-[14.5px] font-medium text-zinc-100 sm:text-[15px]">
                          {item.name}
                        </span>
                        <span className="text-[13px] text-zinc-400 sm:text-right sm:text-[13.5px]">
                          {item.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Reveal>
            </div>

            {/* Bottom Call to Action */}
            <Reveal delayMs={100}>
              <div className="mt-14 flex flex-col items-start justify-between gap-6 rounded-2xl border border-zinc-800 bg-[linear-gradient(120deg,rgba(34,211,238,0.06),rgba(13,13,17,0.95)_45%,rgba(232,121,249,0.05))] p-7 sm:flex-row sm:items-center sm:p-10">
                <div>
                  <h3
                    style={{ fontFamily: '"Space Grotesk Variable", var(--font-sans)' }}
                    className="text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl"
                  >
                    See your year on the map.
                  </h3>
                  <p className="mt-2 text-[15px] text-zinc-300">
                    Using the Studio means you agree to our{' '}
                    <Link
                      to="/terms"
                      className="text-zinc-100 underline underline-offset-4 hover:text-cyan-200"
                    >
                      Terms &amp; Conditions
                    </Link>{' '}
                    and{' '}
                    <Link
                      to="/privacy"
                      className="text-zinc-100 underline underline-offset-4 hover:text-cyan-200"
                    >
                      Privacy Policy
                    </Link>
                    .
                  </p>
                </div>
                <Link
                  to="/app"
                  className="inline-flex h-12 shrink-0 items-center gap-2 rounded-xl bg-[#f4f4f2] px-7 text-[15px] font-semibold text-zinc-950 transition-all hover:-translate-y-0.5 hover:bg-white"
                >
                  Open Studio
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
