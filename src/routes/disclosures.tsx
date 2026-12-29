import { createFileRoute } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import { LegalPageLayout, type LegalSection } from '../components/LegalPageLayout'
import { LEGAL_OPERATOR, THIRD_PARTY_SERVICES } from '../lib/legalConfig'
import { buildSeoHead } from '../lib/seo'

export const Route = createFileRoute('/disclosures')({
  head: () =>
    buildSeoHead({
      title: `Third-Party Disclosures & Attributions — ${LEGAL_OPERATOR.brandName}`,
      description:
        'Complete third-party API disclosures, required map/open-data attributions, font licenses, and trademark notices.',
      path: '/disclosures',
      ogType: 'article',
    }),
  component: DisclosuresRoute,
})

const SECTIONS: LegalSection[] = [
  { id: 'attributions', title: '1. Required Map & Data Attributions' },
  { id: 'trademarks', title: '2. Trademarks & Non-Affiliation' },
  { id: 'fonts', title: '3. Bundled Fonts & Open-Source Libraries' },
  { id: 'commercial', title: '4. Commercial & Public Posting Notice' },
  { id: 'operator', title: '5. Operator Contact' },
]

function DisclosuresRoute() {
  return (
    <LegalPageLayout
      badge="Disclosures & Licenses"
      title="Third-Party Disclosures & Attributions"
      summary="Attribution credits, open-data license notices, and trademark disclaimers for all external APIs, map tiles, and bundled assets used by this app."
      sections={SECTIONS}
    >
      <section id="attributions" className="scroll-mt-24">
        <h2>1. Required Map &amp; Data Attributions</h2>
        <p>
          If you share screenshots, reels, or exported visuals generated with this Service, retain
          or include the applicable attributions for the map layers and data sources enabled in your
          export:
        </p>

        <div className="not-prose mt-5 grid gap-3 sm:grid-cols-2">
          {THIRD_PARTY_SERVICES.map((svc) => (
            <div key={svc.name} className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-zinc-100">{svc.name}</h3>
                <a
                  href={svc.policyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-200"
                >
                  Terms
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">{svc.purpose}</p>
              <p className="mt-2 font-mono text-[11px] text-zinc-300">{svc.attribution}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="trademarks" className="scroll-mt-24">
        <h2>2. Trademarks &amp; Non-Affiliation</h2>
        <p>
          Google, Google Maps, Google Takeout, and Android are trademarks of Google LLC. Apple,
          iPhone, iPad, iOS, AirDrop, and Safari are trademarks of Apple Inc. Esri, ArcGIS, and
          NatGeo World Map attributions belong to Environmental Systems Research Institute, Inc. and
          National Geographic Society respectively. OpenStreetMap is a trademark of the
          OpenStreetMap Foundation. Wikimedia and Wikipedia are trademarks of the Wikimedia
          Foundation, Inc.
        </p>
        <p>
          Use of these names is solely descriptive to explain file compatibility and external data
          providers and does <strong>not</strong> imply affiliation, sponsorship, or endorsement.
        </p>
      </section>

      <section id="fonts" className="scroll-mt-24">
        <h2>3. Bundled Fonts &amp; Open-Source Libraries</h2>
        <p>
          All display and interface fonts are <strong>self-hosted</strong> via{' '}
          <code className="font-mono text-[12px]">@fontsource-variable/*</code> so no font requests
          are sent to Google Fonts servers: Geist, Geist Mono, Syne, Space Grotesk, Playfair
          Display, and Oswald (each distributed under its respective open font license, primarily
          SIL Open Font License 1.1).
        </p>
        <p>
          Core frontend software includes React, TanStack Router / Start / Virtual, MapLibre GL,
          Tailwind CSS, Lucide Icons, clsx, and tailwind-merge under their respective MIT/BSD/ISC
          licenses.
        </p>
      </section>

      <section id="commercial" className="scroll-mt-24">
        <h2>4. Commercial &amp; Public Posting Notice</h2>
        <p>
          Public demo endpoints (including Esri ArcGIS public tiles, OpenStreetMap Nominatim,
          Project OSRM&apos;s public routing server, and public Overpass API mirrors) impose strict
          usage, attribution, and rate-limit policies. Operators deploying this app publicly or
          commercially should review each provider&apos;s current Terms of Use, obtain commercial
          API keys or self-host routing/tile infrastructure where required, and preserve required
          on-screen or video-description attributions (e.g., “© OpenStreetMap contributors,” “Tiles
          © Esri,” “Weather by Open-Meteo.com”).
        </p>
      </section>

      <section id="operator" className="scroll-mt-24">
        <h2>5. Operator Contact</h2>
        <div className="not-prose mt-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-[13px] text-zinc-300">
          <div>
            <strong className="text-zinc-100">Legal Entity:</strong> {LEGAL_OPERATOR.legalEntity}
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
