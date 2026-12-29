import { createFileRoute, Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import { LegalPageLayout, type LegalSection } from '../components/LegalPageLayout'
import { LEGAL_OPERATOR, THIRD_PARTY_SERVICES } from '../lib/legalConfig'
import { buildSeoHead } from '../lib/seo'

export const Route = createFileRoute('/privacy')({
  head: () =>
    buildSeoHead({
      title: `Privacy Policy — ${LEGAL_OPERATOR.brandName}`,
      description:
        'Comprehensive privacy policy detailing local-first processing, sensitive location data handling, and exact third-party API disclosures.',
      path: '/privacy',
      ogType: 'article',
    }),
  component: PrivacyRoute,
})

const SECTIONS: LegalSection[] = [
  { id: 'overview', title: '1. Overview & Non-Affiliation' },
  { id: 'architecture', title: '2. Local-First Processing vs External Calls' },
  { id: 'data-categories', title: '3. Categories of Data Processed' },
  { id: 'third-parties', title: '4. Third-Party Service Disclosures' },
  { id: 'legal-bases', title: '5. Legal Bases (GDPR / UK GDPR)' },
  { id: 'storage', title: '6. Browser Storage & Cookies' },
  { id: 'retention', title: '7. Retention & Deletion' },
  { id: 'transfers', title: '8. International Data Transfers' },
  { id: 'rights', title: '9. Your Privacy Rights' },
  { id: 'security', title: '10. Security & Sensitive Data Caution' },
  { id: 'children', title: '11. Children’s Privacy' },
  { id: 'changes', title: '12. Changes & Contact' },
]

function PrivacyRoute() {
  return (
    <LegalPageLayout
      badge="Privacy Policy"
      title="Privacy Policy"
      summary="An honest, plain-English and legally structured explanation of what stays inside your browser and what is sent directly from your device to third-party mapping and lookup APIs."
      sections={SECTIONS}
    >
      <section id="overview" className="scroll-mt-24">
        <h2>1. Overview &amp; Non-Affiliation</h2>
        <p>
          This Privacy Policy explains how <strong>{LEGAL_OPERATOR.brandName}</strong> (“we,” “us,”
          or “our”), operated by <strong>{LEGAL_OPERATOR.legalEntity}</strong>, handles information
          when you access our website and browser-based Timeline Studio application (the “Service”).
        </p>
        <p>
          We are an independent software tool and are{' '}
          <strong>not affiliated with, endorsed by, or sponsored by Google LLC</strong>, Esri,
          OpenStreetMap Foundation, Wikimedia Foundation, Open-Meteo, BigDataCloud, AWS, or Project
          OSRM. References to “Google Timeline,” “Google Maps,” or “Google Takeout” identify file
          formats exported by users from their own Google accounts.
        </p>
      </section>

      <section id="architecture" className="scroll-mt-24">
        <h2>2. Local-First Processing vs External Calls</h2>
        <p>
          The Service does <strong>not</strong> require user registration, accounts, or passwords,
          and we do <strong>not</strong> operate a backend database that uploads, stores, sells, or
          profiles your Google Timeline JSON file. When you drop or select a file, parsing, route
          compilation, filtering, video rendering, and JSON/video export occur directly in your
          browser memory.
        </p>
        <p>
          <strong>Important transparency notice:</strong> The Service is <em>local-first</em>,{' '}
          <strong>not 100% offline</strong>. To display base maps, place names, realistic driving
          roads, zoomed-in building footprints, and optional weather or landmarks, your browser
          makes direct HTTPS requests to independent third-party APIs listed in Section 4. Those
          requests go straight from your device to the third-party provider and are governed by that
          provider&apos;s privacy policy.
        </p>
      </section>

      <section id="data-categories" className="scroll-mt-24">
        <h2>3. Categories of Data Processed</h2>
        <ul>
          <li>
            <strong>Precise Geolocation &amp; Travel History (Sensitive Data):</strong> Imported
            Google Timeline JSON files and saved Studio bundles may include GPS coordinates,
            timestamps, inferred transport modes, durations, distances, and routine locations such
            as your <em>Home</em>, <em>Work</em>, hotels, healthcare visits, or other sensitive
            places. Parsed data is stored only in your browser&apos;s local storage/IndexedDB, but
            selected coordinates are sent to third-party lookup services described in Section 4.
          </li>
          <li>
            <strong>Technical &amp; Network Metadata:</strong> Whenever your browser loads the site,
            self-hosted assets, or third-party APIs/tiles, the hosting server or third-party
            provider automatically receives standard HTTP request data such as your IP address,
            browser/device type (<code>User-Agent</code>), timestamp, requested URL, and{' '}
            <code>Referer</code> header.
          </li>
          <li>
            <strong>User Preferences &amp; Studio Inputs:</strong> Editable timeline title, selected
            map theme, HUD font, aspect ratio, filter thresholds, manual trip overrides, and feature
            toggles stored locally in <code>localStorage</code>.
          </li>
          <li>
            <strong>No First-Party Selling, Profiling, or Ad Tracking:</strong> We do not sell,
            rent, or share personal information for cross-context behavioral advertising, nor do we
            embed third-party ad networks or analytics SDKs.
          </li>
        </ul>
      </section>

      <section id="third-parties" className="scroll-mt-24">
        <h2>4. Third-Party Service Disclosures</h2>
        <p>
          The table below accurately reflects every external host contacted by the current version
          of the Service, what data is transmitted, the coordinate precision sent, and what triggers
          each call:
        </p>

        <div className="not-prose mt-5 overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950">
          <table className="w-full min-w-[780px] border-collapse text-left text-[12.5px] leading-relaxed">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-900/70 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                <th className="px-4 py-3">Provider</th>
                <th className="px-4 py-3">Host(s)</th>
                <th className="px-4 py-3">Data Sent &amp; Precision</th>
                <th className="px-4 py-3">Trigger</th>
                <th className="px-4 py-3">Policy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70 text-zinc-300">
              {THIRD_PARTY_SERVICES.map((svc) => (
                <tr key={svc.name} className="align-top">
                  <td className="px-4 py-3.5">
                    <div className="font-semibold text-zinc-100">{svc.name}</div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">{svc.category}</div>
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[11px] text-zinc-400">
                    {svc.hosts.map((h) => (
                      <div key={h}>{h}</div>
                    ))}
                  </td>
                  <td className="px-4 py-3.5">
                    <div>{svc.dataSent}</div>
                    <div className="mt-1 inline-block rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10.5px] text-cyan-300">
                      {svc.precision}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-[12px] text-zinc-300">{svc.trigger}</td>
                  <td className="px-4 py-3.5">
                    <a
                      href={svc.policyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 whitespace-nowrap text-cyan-300 hover:text-cyan-200"
                    >
                      View
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-4 text-[13px] text-zinc-400">
          <strong>Important note on building footprints &amp; offline mode:</strong> Selecting the{' '}
          <em>Offline Vector</em> map layer avoids Esri base map tiles during map rendering, but
          automatic reverse geocoding, road tracing, and building-footprint queries (Overpass API)
          may still run when visible legs are loaded. If you do not want coordinates sent to any
          third-party API, disconnect from the internet after loading the app or block those domains
          in your browser/firewall.
        </p>
      </section>

      <section id="legal-bases" className="scroll-mt-24">
        <h2>5. Legal Bases (GDPR / UK GDPR)</h2>
        <p>Where the GDPR or UK GDPR applies, processing relies on the following legal bases:</p>
        <ul>
          <li>
            <strong>Performance of a requested service (Art. 6(1)(b)):</strong> Parsing your
            uploaded JSON, rendering routes, storing your workspace locally, and exporting reels at
            your direction.
          </li>
          <li>
            <strong>Explicit action / consent (Art. 6(1)(a) &amp; Art. 9(2)(a)):</strong> Uploading
            a location file that may reveal sensitive geolocation data and enabling optional
            features such as Weather or Tourism highlights. You may withdraw consent at any time by
            toggling features off, clearing local data, and discontinuing use.
          </li>
          <li>
            <strong>Legitimate interests (Art. 6(1)(f)):</strong> Operating a reliable, secure,
            rate-limited web application and caching third-party API results locally to reduce
            redundant external requests.
          </li>
        </ul>
      </section>

      <section id="storage" className="scroll-mt-24">
        <h2>6. Browser Storage &amp; Cookies</h2>
        <p>
          We set <strong>zero first-party advertising, tracking, or analytics cookies</strong>. We
          use browser <code>IndexedDB</code> and <code>localStorage</code> solely to keep your
          imported timeline, Studio preferences, and API lookup caches on your device. Our Service
          Worker caches public map tiles (<code>travel-timeline-tiles-v1</code>) and public
          coordinate-lookup API GET responses (<code>travel-timeline-data-v1</code>) — same-origin
          JS/CSS/HTML bundles are intentionally not precached. See our full inventory in the{' '}
          <Link to="/cookies" className="text-cyan-300 underline underline-offset-2">
            Cookie &amp; Storage Policy
          </Link>
          .
        </p>
      </section>

      <section id="retention" className="scroll-mt-24">
        <h2>7. Retention &amp; Deletion</h2>
        <p>
          Because we do not store your timeline file on our servers, your data stays on your device
          until you delete it. You can delete everything stored by the Service at any time by:
        </p>
        <ul>
          <li>
            Clicking <strong>Clear Data &amp; Preferences</strong> inside the Studio&apos;s Import /
            Export panel (which removes the saved dataset from IndexedDB, clears preferences, and
            deletes the <code>travel-timeline-data-v1</code> Service Worker cache).
          </li>
          <li>
            Clearing site data (<code>Cookies and site data</code> / <code>IndexedDB</code> /{' '}
            <code>Local storage</code> / <code>Cache storage</code>) in your browser settings to
            also remove all cached geocoding, road, building footprint, demo position, and Service
            Worker map tile caches.
          </li>
        </ul>
        <p>
          Note that third-party APIs listed in Section 4 retain server logs according to their own
          retention schedules, which we do not control.
        </p>
      </section>

      <section id="transfers" className="scroll-mt-24">
        <h2>8. International Data Transfers</h2>
        <p>
          The third-party tile, geocoding, routing, weather, landmark, and building APIs listed in
          Section 4 operate infrastructure globally (including in the United States, the European
          Union, and other jurisdictions). When your browser queries them directly, data may be
          transferred across borders subject to each provider&apos;s privacy safeguards.
        </p>
      </section>

      <section id="rights" className="scroll-mt-24">
        <h2>9. Your Privacy Rights</h2>
        <p>
          Depending on where you live — including under the <strong>GDPR / UK GDPR</strong>, the{' '}
          <strong>California Consumer Privacy Act (CCPA/CPRA)</strong>, other U.S. state privacy
          laws, or India&apos;s{' '}
          <strong>Digital Personal Data Protection Act, 2023 (DPDP Act)</strong> — you may have
          rights to access, rectify, export, restrict, or delete personal data, and not to be
          discriminated against for exercising those rights.
        </p>
        <p>
          Because we do not maintain a centralized database of user timelines, you can immediately
          exercise your access/portability/deletion rights directly inside the Studio (export your
          processed JSON bundle or click Clear Data &amp; Preferences). For requests concerning
          external API providers&apos; logs, please contact those providers using the links in
          Section 4. You also have the right to lodge a complaint with your local data protection
          authority.
        </p>
      </section>

      <section id="security" className="scroll-mt-24">
        <h2>10. Security &amp; Sensitive Data Caution</h2>
        <p>
          All API requests use HTTPS. However, browser-side <code>IndexedDB</code> and{' '}
          <code>localStorage</code> are <strong>not encrypted by default</strong>. Anyone with
          access to your unlocked device, browser profile, or malicious browser extensions may be
          able to read locally saved location data. Do <strong>not</strong> use this tool with
          sensitive location files on shared or public computers, or remember to clear site data
          before leaving.
        </p>
        <p>
          We do not offer “zero-knowledge” or legal-grade anonymization. Always review exported
          videos and JSON bundles carefully before sharing them publicly so Home, Work, or private
          stops are not unintentionally exposed.
        </p>
      </section>

      <section id="children" className="scroll-mt-24">
        <h2>11. Children’s Privacy</h2>
        <p>
          The Service is not directed to children under 13 (or 16 where required by local law), and
          we do not knowingly collect personal information from children. If you believe a child has
          submitted personal information to us, please contact us so we can address it.
        </p>
      </section>

      <section id="changes" className="scroll-mt-24">
        <h2>12. Changes &amp; Contact</h2>
        <p>
          We may update this Privacy Policy from time to time as features or third-party providers
          change. The “Last updated” date at the top of this page reflects the latest revision.
          Continued use after an update constitutes acknowledgment of the updated policy.
        </p>
        <div className="not-prose mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-[13px] text-zinc-300">
          <div>
            <strong className="text-zinc-100">Operator / Data Controller:</strong>{' '}
            {LEGAL_OPERATOR.legalEntity}
          </div>
          <div className="mt-1">
            <strong className="text-zinc-100">Email:</strong> {LEGAL_OPERATOR.contactEmail}
          </div>
          <div className="mt-1">
            <strong className="text-zinc-100">Address:</strong> {LEGAL_OPERATOR.postalAddress}
          </div>
        </div>
      </section>
    </LegalPageLayout>
  )
}
