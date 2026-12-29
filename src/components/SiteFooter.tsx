import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Cookie, Eye, Globe2, MapPin, ShieldCheck } from 'lucide-react'
import { LEGAL_OPERATOR } from '../lib/legalConfig'

const TRUST_BADGES = [
  { icon: ShieldCheck, label: 'No account or server upload' },
  { icon: Cookie, label: 'Zero ad or tracking cookies' },
  { icon: Eye, label: 'External APIs disclosed' },
  { icon: Globe2, label: 'Not affiliated with Google' },
] as const

export function SiteFooter() {
  const yearMatch = /\b(20\d{2})\b/.exec(LEGAL_OPERATOR.lastUpdated)
  const year = yearMatch ? yearMatch[1] : '2026'

  return (
    <footer className="relative overflow-hidden border-t border-zinc-800/80 bg-[#050507] text-zinc-400">
      {/* Subtle ambient glow at footer crest */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/40 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 h-64 w-[760px] -translate-x-1/2 rounded-full bg-cyan-500/[0.045] blur-3xl"
      />

      <div className="relative mx-auto max-w-6xl px-4 pt-12 pb-8 sm:px-8 sm:pt-20 sm:pb-10">
        {/* Top strip: Brand statement + trust pills */}
        <div className="grid gap-10 border-b border-zinc-800/70 pb-12 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-6">
            <Link to="/" className="inline-flex items-center gap-2.5 text-zinc-50">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
                <MapPin className="h-4 w-4 text-cyan-400" />
              </span>
              <span className="text-base font-semibold tracking-tight">
                {LEGAL_OPERATOR.brandName}
              </span>
            </Link>
            <p className="mt-4 max-w-md text-[15px] leading-[1.6] text-zinc-300">
              Turn your Google Timeline export into a cinematic travel reel in your browser. No
              login required — your raw file is parsed client-side and every optional third-party
              lookup is disclosed plainly below.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 lg:col-span-6 lg:justify-end">
            {TRUST_BADGES.map(({ icon: Icon, label }) => (
              <span
                key={label}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/75 px-3.5 py-1.5 text-[12.5px] font-medium text-zinc-200"
              >
                <Icon className="h-3.5 w-3.5 text-cyan-400/90" />
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Main 4-column directory */}
        <div className="grid grid-cols-2 gap-x-5 gap-y-8 py-10 text-[13.5px] sm:grid-cols-4 sm:gap-8 sm:py-12 sm:text-[14px] lg:gap-12">
          <div>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-zinc-200 uppercase">
              Product
            </h3>
            <ul className="mt-4 space-y-2.5 text-[14px] text-zinc-300">
              <li>
                <Link to="/" className="transition-colors hover:text-zinc-50">
                  Home
                </Link>
              </li>
              <li>
                <Link to="/app" className="transition-colors hover:text-zinc-50">
                  Launch Studio
                </Link>
              </li>
              <li>
                <Link to="/" hash="export" className="transition-colors hover:text-zinc-50">
                  Export Timeline Data
                </Link>
              </li>
              <li>
                <Link to="/" hash="data-flow" className="transition-colors hover:text-zinc-50">
                  How Data Flows
                </Link>
              </li>
              <li>
                <a
                  href={LEGAL_OPERATOR.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  GitHub Repository
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-zinc-200 uppercase">
              Export Guides
            </h3>
            <ul className="mt-4 space-y-2.5 text-[14px] text-zinc-300">
              <li>
                <Link to="/" hash="export" className="transition-colors hover:text-zinc-50">
                  Android (On-Device)
                </Link>
              </li>
              <li>
                <Link to="/" hash="export" className="transition-colors hover:text-zinc-50">
                  iPhone &amp; iPad (iOS)
                </Link>
              </li>
              <li>
                <Link to="/" hash="export" className="transition-colors hover:text-zinc-50">
                  Desktop / Google Takeout
                </Link>
              </li>
              <li>
                <Link to="/" hash="export" className="transition-colors hover:text-zinc-50">
                  Processed JSON Bundle
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-zinc-200 uppercase">
              Legal &amp; Compliance
            </h3>
            <ul className="mt-4 space-y-2.5 text-[14px] text-zinc-300">
              <li>
                <Link to="/privacy" className="transition-colors hover:text-zinc-50">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="transition-colors hover:text-zinc-50">
                  Terms &amp; Conditions
                </Link>
              </li>
              <li>
                <Link to="/cookies" className="transition-colors hover:text-zinc-50">
                  Cookie &amp; Storage Policy
                </Link>
              </li>
              <li>
                <Link to="/disclosures" className="transition-colors hover:text-zinc-50">
                  Third-Party Disclosures
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-zinc-200 uppercase">
              External Providers
            </h3>
            <ul className="mt-4 space-y-2.5 text-[14px] text-zinc-300">
              <li>
                <a
                  href="https://www.esri.com/en-us/privacy/overview"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  Esri ArcGIS
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
              <li>
                <a
                  href="https://aws.amazon.com/privacy/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  AWS Open Data Terrain
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
              <li>
                <a
                  href="https://openfreemap.org/privacy/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  OpenFreeMap
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
              <li>
                <a
                  href="https://osmfoundation.org/wiki/Privacy_Policy"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  OSM / Nominatim / OSRM / Overpass
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
              <li>
                <a
                  href="https://www.bigdatacloud.com/privacy-and-cookies-policy"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  BigDataCloud
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
              <li>
                <a
                  href="https://open-meteo.com/en/terms"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  Open-Meteo
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
              <li>
                <a
                  href="https://foundation.wikimedia.org/wiki/Policy:Privacy_policy"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 transition-colors hover:text-zinc-50"
                >
                  Wikimedia / Wikipedia
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Plain-English compliance summary box */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/80 p-4 text-[13px] leading-[1.65] text-zinc-300 sm:p-6 sm:text-[13.5px]">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <span className="font-semibold text-zinc-200">Data &amp; Privacy Notice: </span>
              Your raw Google Timeline JSON file is parsed locally in your browser memory and stored
              on your device via IndexedDB / localStorage. We do not operate a user database or set
              first-party advertising/tracking cookies. However, your browser makes direct requests
              to third-party services for map tiles (Esri, AWS Open Data, OpenFreeMap), reverse
              geocoding (BigDataCloud, Nominatim), road routing (OSRM), building footprints
              (Overpass API), and optional weather (Open-Meteo) or landmarks (Wikipedia). Those
              providers receive standard HTTP metadata (e.g., IP address) and, for lookup APIs,
              rounded or exact trip coordinates as itemized in our{' '}
              <Link
                to="/privacy"
                className="text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
              >
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link
                to="/disclosures"
                className="text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
              >
                Third-Party Disclosures
              </Link>
              .
            </div>
            <div>
              <span className="font-semibold text-zinc-200">
                Legal Disclaimer &amp; Non-Affiliation:{' '}
              </span>
              Provided “as is” without warranty of any kind. Upload only location data you own or
              are legally authorized to process. Always review and redact private locations (such as
              Home or Work) before sharing recorded videos. Google, Google Maps, and Timeline are
              trademarks of Google LLC. {LEGAL_OPERATOR.brandName} is an independent tool and is not
              affiliated with, endorsed by, or sponsored by Google LLC, Esri, OpenStreetMap
              Foundation, Wikimedia Foundation, Open-Meteo, or Project OSRM. Map data ©
              OpenStreetMap contributors (ODbL) · Tiles © Esri.
            </div>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-8 flex flex-col gap-3 border-t border-zinc-900 pt-6 text-[13px] text-zinc-400 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {year} {LEGAL_OPERATOR.brandName} ·{' '}
            <a
              href={`${LEGAL_OPERATOR.repoUrl}/blob/main/LICENSE`}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-zinc-200"
            >
              {LEGAL_OPERATOR.licenseName}
            </a>
            . Last updated {LEGAL_OPERATOR.lastUpdated}.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/privacy" className="hover:text-zinc-300">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-300">
              Terms
            </Link>
            <Link to="/cookies" className="hover:text-zinc-300">
              Cookies
            </Link>
            <Link to="/disclosures" className="hover:text-zinc-300">
              Disclosures
            </Link>
          </div>
        </div>

        {/* Giant trendy editorial watermark */}
        <div
          aria-hidden="true"
          className="pointer-events-none mt-8 overflow-hidden text-center select-none"
        >
          <span
            style={{ fontFamily: '"Syne Variable", var(--font-sans)' }}
            className="block bg-gradient-to-b from-zinc-800/55 via-zinc-900/35 to-transparent bg-clip-text text-[clamp(3.2rem,12.5vw,9.5rem)] leading-[0.88] font-bold tracking-[-0.04em] text-transparent"
          >
            {LEGAL_OPERATOR.shortMark}
          </span>
        </div>
      </div>
    </footer>
  )
}
