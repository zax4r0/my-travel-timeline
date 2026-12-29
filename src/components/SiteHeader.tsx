import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Github, MapPin, Menu, X } from 'lucide-react'
import { LEGAL_OPERATOR } from '../lib/legalConfig'

const MOBILE_LINKS = [
  { to: '/' as const, hash: 'export', label: 'Export Guide' },
  { to: '/' as const, hash: 'data-flow', label: 'How Data Flows' },
  { to: '/privacy' as const, label: 'Privacy Policy' },
  { to: '/terms' as const, label: 'Terms & Conditions' },
  { to: '/cookies' as const, label: 'Cookies & Storage' },
  { to: '/disclosures' as const, label: 'Data Disclosures' },
]

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  return (
    <header className="sticky top-0 z-50 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-8">
        <Link
          to="/"
          onClick={() => setMenuOpen(false)}
          className="group inline-flex min-w-0 items-center gap-2 text-zinc-50 transition-opacity hover:opacity-90"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 shadow-inner">
            <MapPin className="h-4 w-4 text-cyan-400" />
          </span>
          <span className="truncate text-[13.5px] font-semibold tracking-tight sm:text-sm">
            {LEGAL_OPERATOR.brandName}
          </span>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-7 text-[14px] font-medium text-zinc-300 md:flex"
        >
          <Link to="/" hash="export" className="transition-colors hover:text-zinc-100">
            Export Guide
          </Link>
          <Link to="/" hash="data-flow" className="transition-colors hover:text-zinc-100">
            How Data Flows
          </Link>
          <Link to="/privacy" className="transition-colors hover:text-zinc-100">
            Privacy
          </Link>
          <Link to="/terms" className="transition-colors hover:text-zinc-100">
            Terms
          </Link>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <a
            href={LEGAL_OPERATOR.repoUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="View source on GitHub"
            title="GitHub Repository"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/80 text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <Github className="h-4 w-4" />
          </a>

          <Link
            to="/app"
            onClick={() => setMenuOpen(false)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#f4f4f2] px-3 text-[13px] font-semibold text-zinc-950 shadow-sm transition-colors hover:bg-white sm:px-4 sm:text-[13.5px]"
          >
            <span className="hidden min-[390px]:inline">Open Studio</span>
            <span className="min-[390px]:hidden">Studio</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>

          <button
            type="button"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation-drawer"
            onClick={() => setMenuOpen((v) => !v)}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/80 text-zinc-200 transition-colors hover:bg-zinc-800 md:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Crisp mobile navigation drawer */}
      {menuOpen ? (
        <nav
          id="mobile-navigation-drawer"
          aria-label="Mobile navigation"
          className="animate-panel-swap border-t border-zinc-800/80 bg-zinc-950/95 px-4 pt-2 pb-4 backdrop-blur-xl md:hidden"
        >
          <div className="grid grid-cols-1 gap-1">
            {MOBILE_LINKS.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                hash={'hash' in item ? item.hash : undefined}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-[44px] items-center rounded-lg px-3 text-[15px] font-medium text-zinc-200 transition-colors hover:bg-zinc-900"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </nav>
      ) : null}
    </header>
  )
}
