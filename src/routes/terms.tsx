import { createFileRoute, Link } from '@tanstack/react-router'
import { LegalPageLayout, type LegalSection } from '../components/LegalPageLayout'
import { LEGAL_OPERATOR } from '../lib/legalConfig'
import { buildSeoHead } from '../lib/seo'

export const Route = createFileRoute('/terms')({
  head: () =>
    buildSeoHead({
      title: `Terms & Conditions — ${LEGAL_OPERATOR.brandName}`,
      description:
        'Terms and conditions governing use of My Travel Timeline, acceptable use, warranty disclaimers, liability limits, and attribution duties.',
      path: '/terms',
      ogType: 'article',
    }),
  component: TermsRoute,
})

const SECTIONS: LegalSection[] = [
  { id: 'acceptance', title: '1. Acceptance of Terms' },
  { id: 'service', title: '2. Description & Non-Affiliation' },
  { id: 'license', title: '3. License & Acceptable Use' },
  { id: 'user-data', title: '4. Your Data, Exports & Sharing Responsibility' },
  { id: 'third-party', title: '5. Third-Party Services & Rate Limits' },
  { id: 'attribution', title: '6. Intellectual Property & Attribution' },
  { id: 'warranties', title: '7. Disclaimer of Warranties' },
  { id: 'liability', title: '8. Limitation of Liability' },
  { id: 'indemnity', title: '9. Indemnification' },
  { id: 'termination', title: '10. Suspension & Termination' },
  { id: 'law', title: '11. Governing Law & Disputes' },
  { id: 'misc', title: '12. General Provisions & Contact' },
]

function TermsRoute() {
  return (
    <LegalPageLayout
      badge="Terms & Conditions"
      title="Terms & Conditions"
      summary="Please read these Terms carefully before importing location data or exporting video reels using the Studio."
      sections={SECTIONS}
    >
      <section id="acceptance" className="scroll-mt-24">
        <h2>1. Acceptance of Terms</h2>
        <p>
          By accessing or using <strong>{LEGAL_OPERATOR.brandName}</strong> (the “Service”), you
          agree to be bound by these Terms &amp; Conditions (“Terms”) and acknowledge our{' '}
          <Link to="/privacy" className="text-cyan-300 underline underline-offset-2">
            Privacy Policy
          </Link>
          ,{' '}
          <Link to="/cookies" className="text-cyan-300 underline underline-offset-2">
            Cookie &amp; Storage Policy
          </Link>
          , and{' '}
          <Link to="/disclosures" className="text-cyan-300 underline underline-offset-2">
            Third-Party Disclosures
          </Link>
          . If you do not agree, do not use the Service. You represent that you are at least 13
          years old (or 16 where required by local law) and legally able to enter into these Terms.
        </p>
      </section>

      <section id="service" className="scroll-mt-24">
        <h2>2. Description &amp; Non-Affiliation</h2>
        <p>
          The Service is a browser-based visualization and video-export studio that parses exported
          location history files (such as Google Timeline JSON) into animated maps. The Service is
          independent and is{' '}
          <strong>not affiliated with, endorsed by, or sponsored by Google LLC</strong>, Esri,
          OpenStreetMap Foundation, Wikimedia Foundation, Open-Meteo, BigDataCloud, AWS, or Project
          OSRM. All third-party trademarks belong to their respective owners.
        </p>
      </section>

      <section id="license" className="scroll-mt-24">
        <h2>3. License &amp; Acceptable Use</h2>
        <p>
          Subject to these Terms, we grant you a limited, revocable, non-exclusive, non-transferable
          license to use the Service for lawful personal or authorized purposes. You agree that you
          will <strong>not</strong>:
        </p>
        <ul>
          <li>
            Upload, process, or visualize location data belonging to another person without their
            express, documented, lawful permission (no stalking, covert tracking, surveillance, or
            harassment).
          </li>
          <li>
            Use the Service in any way that violates applicable privacy, wiretapping, data
            protection, export control, or stalking laws.
          </li>
          <li>
            Abuse, overload, scrape, or bypass rate limits of the Service or any third-party API
            invoked by your browser (including Esri, Nominatim, OSRM, Overpass, Open-Meteo, or
            Wikipedia).
          </li>
          <li>
            Attempt to reverse engineer, disrupt, inject malicious code into, or compromise the
            integrity or availability of the Service.
          </li>
          <li>
            Remove or obscure required map, data, or open-source copyright attribution notices when
            redistributing exported outputs where attribution is legally required.
          </li>
        </ul>
      </section>

      <section id="user-data" className="scroll-mt-24">
        <h2>4. Your Data, Exports &amp; Sharing Responsibility</h2>
        <p>
          You retain full ownership of any location files you import and any travel videos or JSON
          bundles you generate. However, <strong>you are solely responsible</strong> for:
        </p>
        <ul>
          <li>Ensuring you have the legal right and authority to import any file you upload.</li>
          <li>
            Keeping your own backups of original Google Timeline exports and processed Studio
            bundles (browser storage can be cleared by browsers, private mode, or OS cleanup at any
            time).
          </li>
          <li>
            Reviewing exported videos and bundles for sensitive personal details (such as Home,
            Work, schools, medical facilities, or travel dates) <strong>before</strong> posting them
            online or sharing them with others.
          </li>
        </ul>
      </section>

      <section id="third-party" className="scroll-mt-24">
        <h2>5. Third-Party Services &amp; Rate Limits</h2>
        <p>
          Certain features depend on independent third-party providers (map tiles, elevation data,
          reverse geocoding, road routing, weather, landmarks, and building footprints). We do not
          control these services and are not responsible for their accuracy, availability, uptime,
          CORS policies, terms of use, rate limiting, throttling, geographic coverage, or
          discontinuation. Features using public community APIs (such as Nominatim, OSRM, or
          Overpass) may degrade or fail temporarily without notice.
        </p>
      </section>

      <section id="attribution" className="scroll-mt-24">
        <h2>6. Intellectual Property &amp; Attribution</h2>
        <p>
          The Service&apos;s interface, code, visual design, and branding are owned by{' '}
          {LEGAL_OPERATOR.legalEntity} or its licensors and protected by applicable intellectual
          property laws. Map tiles, vector data, road networks, weather values, landmark titles, and
          fonts remain the property of their respective providers under their applicable licenses
          (such as Esri Terms of Use, ODbL, CC BY 4.0, and CC BY-SA 4.0). If you publish exported
          reels or screenshots publicly or commercially, you must comply with all applicable
          provider terms and include required attributions listed on our{' '}
          <Link to="/disclosures" className="text-cyan-300 underline underline-offset-2">
            Third-Party Disclosures
          </Link>{' '}
          page.
        </p>
      </section>

      <section id="warranties" className="scroll-mt-24">
        <h2>7. Disclaimer of Warranties</h2>
        <p className="uppercase">
          TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE SERVICE AND ALL OUTPUTS (INCLUDING
          MAPS, ROUTES, DISTANCES, TRANSPORT-MODE CLASSIFICATIONS, AIRPORT SNAPPING, WEATHER,
          LANDMARKS, BUILDING FOOTPRINTS, AND EXPORTED VIDEO/JSON FILES) ARE PROVIDED “AS IS” AND
          “AS AVAILABLE,” WITHOUT WARRANTIES OF ANY KIND, EXPRESS, IMPLIED, OR STATUTORY, INCLUDING
          IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY,
          COMPLETENESS, QUIET ENJOYMENT, OR NON-INFRINGEMENT.
        </p>
        <p>
          <strong>Do not rely on this Service for navigation, safety, legal evidence,</strong> tax
          or mileage deduction records, insurance claims, or emergency purposes. Distances, routes,
          timestamps, and modes are heuristic visualizations and may contain errors or omissions.
        </p>
      </section>

      <section id="liability" className="scroll-mt-24">
        <h2>8. Limitation of Liability</h2>
        <p className="uppercase">
          TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, {LEGAL_OPERATOR.legalEntity} AND ITS
          OPERATORS, CONTRIBUTORS, AND LICENSORS SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL,
          SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, PROFITS,
          REVENUE, GOODWILL, PRIVACY, OR BUSINESS INTERRUPTION, ARISING OUT OF OR RELATED TO YOUR
          USE OF (OR INABILITY TO USE) THE SERVICE, THIRD-PARTY APIS, OR ANY EXPORTED CONTENT, EVEN
          IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
        </p>
        <p>
          To the maximum extent permitted by law, our total aggregate liability for any claim
          arising out of or relating to the Service or these Terms shall not exceed{' '}
          <strong>{LEGAL_OPERATOR.liabilityCap}</strong>. Some jurisdictions do not allow certain
          warranty exclusions or liability limits, so parts of this section may not apply to you.
        </p>
      </section>

      <section id="indemnity" className="scroll-mt-24">
        <h2>9. Indemnification</h2>
        <p>
          To the extent permitted by law, you agree to defend, indemnify, and hold harmless{' '}
          {LEGAL_OPERATOR.legalEntity}, its operators, contributors, and licensors from and against
          any third-party claims, damages, liabilities, costs, and expenses (including reasonable
          attorneys&apos; fees) arising from: (a) your unauthorized upload or processing of another
          person&apos;s location data; (b) content or reels you publish or share; (c) your breach of
          these Terms or applicable law; or (d) your violation of any third-party rights or provider
          license terms.
        </p>
      </section>

      <section id="termination" className="scroll-mt-24">
        <h2>10. Suspension &amp; Termination</h2>
        <p>
          We may modify, suspend, or discontinue the Service (in whole or in part) at any time
          without liability. You may stop using the Service at any time and remove locally stored
          data via the Studio or your browser settings. Sections 4, 6, 7, 8, 9, 11, and 12 survive
          termination.
        </p>
      </section>

      <section id="law" className="scroll-mt-24">
        <h2>11. Governing Law &amp; Disputes</h2>
        <p>
          These Terms are governed by the laws of <strong>{LEGAL_OPERATOR.governingLaw}</strong>,
          without regard to conflict-of-laws principles. Except where prohibited by mandatory
          consumer protection laws in your jurisdiction, any dispute arising under these Terms shall
          be resolved exclusively in the courts located in <strong>{LEGAL_OPERATOR.venue}</strong>.
        </p>
      </section>

      <section id="misc" className="scroll-mt-24">
        <h2>12. General Provisions &amp; Contact</h2>
        <p>
          If any provision of these Terms is held unenforceable, the remaining provisions stay in
          full force. Failure to enforce a provision is not a waiver. These Terms, together with the
          referenced policies, constitute the entire agreement between you and us regarding the
          Service. We may revise these Terms by posting an updated version with a new effective
          date; continued use constitutes acceptance.
        </p>
        <div className="not-prose mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-[13px] text-zinc-300">
          <div>
            <strong className="text-zinc-100">Operator:</strong> {LEGAL_OPERATOR.legalEntity}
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
