import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, ArrowLeft } from 'lucide-react'
import { LEGAL_LINKS, LEGAL_OPERATOR } from '../lib/legalConfig'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'

export interface LegalSection {
  id: string
  title: string
}

interface LegalPageLayoutProps {
  badge: string
  title: string
  summary: string
  sections: LegalSection[]
  children: ReactNode
}

export function LegalPageLayout({
  badge,
  title,
  summary,
  sections,
  children,
}: LegalPageLayoutProps) {
  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100">
      <SiteHeader />

      <main className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Home
        </Link>

        <header className="mt-6 border-b border-zinc-800/80 pb-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1 text-[11px] font-medium tracking-wide text-cyan-300 uppercase">
            {badge}
          </div>
          <h1
            style={{ fontFamily: '"Syne Variable", var(--font-sans)' }}
            className="mt-4 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-5xl"
          >
            {title}
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-zinc-400">{summary}</p>
          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-500">
            <span>Effective date: {LEGAL_OPERATOR.effectiveDate}</span>
            <span>Last updated: {LEGAL_OPERATOR.lastUpdated}</span>
            <span>Applies to: {LEGAL_OPERATOR.brandName} web app</span>
          </div>
        </header>

        {/* Honest template review banner */}
        <div className="mt-8 flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-4 text-[13px] leading-relaxed text-amber-100/90">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <p>
            <strong className="font-semibold text-amber-200">Operator Setup Notice:</strong> This
            document accurately reflects the app&apos;s current code behavior, but it is a
            comprehensive draft template — not formal legal advice. Before commercial launch,
            replace bracketed placeholder fields in{' '}
            <code className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] text-amber-100">
              src/lib/legalConfig.ts
            </code>{' '}
            and have qualified counsel in your jurisdiction review it.
          </p>
        </div>

        <div className="mt-8 grid gap-8 lg:mt-10 lg:grid-cols-12 lg:gap-10">
          {/* Collapsible TOC on mobile, sticky sidebar on desktop */}
          <aside className="lg:col-span-3">
            <details className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 lg:hidden">
              <summary className="cursor-pointer text-[13px] font-semibold text-zinc-200">
                On this page ({sections.length} sections)
              </summary>
              <nav aria-label="Document sections" className="mt-3 space-y-1">
                {sections.map((s) => (
                  <a
                    key={s.id}
                    href={`#${s.id}`}
                    className="block rounded-md px-2.5 py-2 text-[14px] text-zinc-300 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                  >
                    {s.title}
                  </a>
                ))}
              </nav>
            </details>

            <div className="hidden lg:sticky lg:top-24 lg:block">
              <h2 className="text-[11px] font-semibold tracking-[0.12em] text-zinc-500 uppercase">
                On this page
              </h2>
              <nav aria-label="Document sections" className="mt-3 space-y-1.5">
                {sections.map((s) => (
                  <a
                    key={s.id}
                    href={`#${s.id}`}
                    className="block rounded-md px-2.5 py-1.5 text-[13px] text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                  >
                    {s.title}
                  </a>
                ))}
              </nav>

              <div className="mt-8 border-t border-zinc-800/80 pt-6">
                <h2 className="text-[11px] font-semibold tracking-[0.12em] text-zinc-500 uppercase">
                  Other policies
                </h2>
                <div className="mt-3 space-y-1.5">
                  {LEGAL_LINKS.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="block rounded-md px-2.5 py-1.5 text-[13px] text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </aside>

          {/* Article body */}
          <article className="legal-prose min-w-0 space-y-10 text-[15px] leading-[1.75] text-zinc-300 lg:col-span-9">
            {children}
          </article>
        </div>
      </main>

      <SiteFooter />
    </div>
  )
}
