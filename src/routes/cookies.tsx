import { createFileRoute, Link } from '@tanstack/react-router'
import { LegalPageLayout, type LegalSection } from '../components/LegalPageLayout'
import { BROWSER_STORAGE_ITEMS, LEGAL_OPERATOR } from '../lib/legalConfig'
import { buildSeoHead } from '../lib/seo'

export const Route = createFileRoute('/cookies')({
  head: () =>
    buildSeoHead({
      title: `Cookie & Storage Policy — ${LEGAL_OPERATOR.brandName}`,
      description:
        'Exact inventory of browser localStorage, IndexedDB, and Service Worker caches used by My Travel Timeline. Zero first-party advertising or tracking cookies.',
      path: '/cookies',
      ogType: 'article',
    }),
  component: CookiesRoute,
})

const SECTIONS: LegalSection[] = [
  { id: 'cookies', title: '1. Zero First-Party Tracking Cookies' },
  { id: 'inventory', title: '2. Exact Browser Storage Inventory' },
  { id: 'third-party-logs', title: '3. Third-Party Cookies & CDN Logs' },
  { id: 'controls', title: '4. How to Clear or Disable Storage' },
  { id: 'dnt', title: '5. Do Not Track & GPC' },
]

function CookiesRoute() {
  return (
    <LegalPageLayout
      badge="Cookie & Storage Policy"
      title="Cookie & Local Storage Policy"
      summary="We do not set advertising, analytics, or cross-site tracking cookies. Here is every single browser storage key this app actually reads and writes."
      sections={SECTIONS}
    >
      <section id="cookies" className="scroll-mt-24">
        <h2>1. Zero First-Party Tracking Cookies</h2>
        <p>
          <strong>{LEGAL_OPERATOR.brandName}</strong> does <strong>not</strong> set first-party HTTP
          cookies for advertising, remarketing, analytics, A/B testing, or cross-site tracking.
          There are no Google Analytics tags, Meta Pixels, session replay scripts, or behavioral ad
          trackers in this application.
        </p>
        <p>
          Instead, we rely on strictly necessary and functional browser storage mechanisms —
          specifically <strong>IndexedDB</strong> and <strong>localStorage</strong> — so that your
          imported travel history, Studio settings, and cached map lookups work smoothly across page
          reloads without a server account.
        </p>
      </section>

      <section id="inventory" className="scroll-mt-24">
        <h2>2. Exact Browser Storage Inventory</h2>
        <div className="not-prose mt-5 overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950">
          <table className="w-full min-w-[700px] border-collapse text-left text-[12.5px] leading-relaxed">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-900/70 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Key / Store Name</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Contents &amp; Retention</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70 text-zinc-300">
              {BROWSER_STORAGE_ITEMS.map((item) => (
                <tr key={item.name} className="align-top">
                  <td className="px-4 py-3.5 font-mono text-[11px] text-cyan-300">
                    {item.mechanism}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[11px] text-zinc-100">{item.name}</td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[11px] text-zinc-300">
                      {item.category}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <div>{item.contents}</div>
                    <div className="mt-1 text-[11.5px] text-zinc-500">
                      Retention: {item.retention}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-[13px] text-zinc-400">
          In addition, our Service Worker maintains Cache Storage entries for public map tiles (
          <code>travel-timeline-tiles-v1</code>, up to 2,200 entries / 30 days) and public API GET
          responses including geocoding, OSRM routing, weather, landmarks, and Overpass buildings (
          <code>travel-timeline-data-v1</code>, up to 1,200 entries / 14 days). Same-origin
          JS/CSS/HTML app bundles are intentionally not precached by the Service Worker; your
          browser maintains its own standard HTTP cache according to response headers.
        </p>
      </section>

      <section id="third-party-logs" className="scroll-mt-24">
        <h2>3. Third-Party Cookies &amp; CDN Logs</h2>
        <p>
          When your browser makes direct requests to external providers listed in our{' '}
          <Link to="/privacy" className="text-cyan-300 underline underline-offset-2">
            Privacy Policy
          </Link>{' '}
          (such as Esri ArcGIS, AWS S3, OpenFreeMap, BigDataCloud, Nominatim, OSRM, Overpass,
          Open-Meteo, or Wikimedia), those independent domains may process standard server logs or
          set technical cookies (such as load-balancing or bot-protection cookies) under their own
          policies. We do not control or read third-party cookies.
        </p>
      </section>

      <section id="controls" className="scroll-mt-24">
        <h2>4. How to Clear or Disable Storage</h2>
        <ul>
          <li>
            <strong>Inside the Studio:</strong> Open the <em>Import / Export</em> section in{' '}
            <Link to="/app" className="text-cyan-300 underline underline-offset-2">
              /app
            </Link>{' '}
            and click <strong>Clear Data &amp; Preferences</strong>. This deletes the saved dataset
            from IndexedDB (<code>travelTimelineDB_v1</code>), clears{' '}
            <code>travelTimeline_processedLegs_v1</code> and preferences (
            <code>travelTimeline_prefs_v3</code>), and removes the Service Worker API cache (
            <code>travel-timeline-data-v1</code>).
          </li>
          <li>
            <strong>Remove local lookup &amp; map tile caches too:</strong> To also wipe{' '}
            <code>travelTimeline_geoCache_v1</code>, <code>travelTimeline_roadCache_v2</code>,{' '}
            <code>travelTimeline_buildings_v1</code>, <code>travelTimeline_heroDemoPos_v1</code>,
            and the Service Worker map tile cache (<code>travel-timeline-tiles-v1</code>), clear
            this site&apos;s storage in your browser developer tools or privacy settings (
            <code>Settings → Privacy &amp; Security → Site data / Delete browsing data</code>).
          </li>
          <li>
            <strong>Private / Incognito mode:</strong> Using a private window automatically wipes
            IndexedDB and <code>localStorage</code> when all private windows close.
          </li>
        </ul>
      </section>

      <section id="dnt" className="scroll-mt-24">
        <h2>5. Do Not Track &amp; Global Privacy Control (GPC)</h2>
        <p>
          Because the Service sets no tracking or advertising cookies and does not sell or share
          personal information for behavioral advertising, there are no tracking behaviors to turn
          off when a browser sends Do Not Track (DNT) or Global Privacy Control (GPC) signals.
        </p>
      </section>
    </LegalPageLayout>
  )
}
