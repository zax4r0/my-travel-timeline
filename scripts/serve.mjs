import { existsSync, statSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const CLIENT_DIR = join(ROOT, 'dist', 'client')
const SHELL_HTML = join(CLIENT_DIR, '_shell.html')
const SERVER_ENTRY = join(ROOT, 'dist', 'server', 'server.js')

const PORT = Number(process.env.PORT || 4173)
const HOST = process.env.HOST || '0.0.0.0'

let serverHandler = null
if (existsSync(SERVER_ENTRY)) {
  const mod = await import(SERVER_ENTRY)
  serverHandler = mod?.default?.fetch ?? null
}

function getCacheHeader(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  if (pathname === '/sw.js' || pathname === '/manifest.webmanifest') {
    return 'public, max-age=0, must-revalidate'
  }
  return 'public, max-age=3600'
}

function resolveStaticFile(pathname) {
  const decoded = decodeURIComponent(pathname)
  const rel = normalize(decoded).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '')
  if (!rel) return null
  const candidate = join(CLIENT_DIR, rel)
  if (!candidate.startsWith(CLIENT_DIR)) return null
  if (!existsSync(candidate)) return null
  const st = statSync(candidate)
  return st.isFile() ? candidate : null
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url)
    const pathname = url.pathname

    // 1. Static client assets (JS, CSS, fonts, icons, OG images, sw.js, manifest, sitemap, robots)
    if (pathname !== '/') {
      const staticPath = resolveStaticFile(pathname)
      if (staticPath) {
        const file = Bun.file(staticPath)
        const headers = new Headers()
        if (file.type) headers.set('Content-Type', file.type)
        headers.set('Cache-Control', getCacheHeader(pathname))
        if (pathname === '/sw.js') headers.set('Service-Worker-Allowed', '/')
        return new Response(file, { status: 200, headers })
      }
    }

    // 2. TanStack Start SSR handler (if built)
    if (serverHandler) {
      try {
        const res = await serverHandler(req)
        if (res && res.status !== 404) return res
      } catch (err) {
        console.error('[bun serve] SSR handler error, falling back to SPA shell:', err)
      }
    }

    // 3. SPA shell fallback (_shell.html) for client-routed pages (/app, /explore, etc.)
    if (existsSync(SHELL_HTML)) {
      return new Response(Bun.file(SHELL_HTML), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      })
    }

    return new Response('Not Found', { status: 404 })
  },
})

console.log(`My Travel Timeline production server running at http://${HOST}:${server.port} (Bun ${Bun.version})`)
