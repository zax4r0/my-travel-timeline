import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getManifest } from 'workbox-build'

const DIST_CLIENT = 'dist/client'
const OUT_SW = join(DIST_CLIENT, 'sw.js')

// 1. Bundle TypeScript ESM src/sw.ts (with Workbox runtime modules) into dist/client/sw.js
const res = await Bun.build({
  entrypoints: ['src/sw.ts'],
  outdir: DIST_CLIENT,
  naming: 'sw.js',
  target: 'browser',
  format: 'esm',
  minify: true,
})

if (!res.success) {
  console.error('Failed to bundle src/sw.ts:', res.logs)
  process.exit(1)
}

// 2. Inject real Workbox precache manifest (hashed JS, CSS, woff2 fonts, icons, manifest)
const { manifestEntries, count, size } = await getManifest({
  globDirectory: DIST_CLIENT,
  globPatterns: ['**/*.{js,css,woff2,svg,png,webmanifest}'],
  globIgnores: ['sw.js', 'sw.js.map'],
  maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
})

const swSource = readFileSync(OUT_SW, 'utf8')
const injected = swSource.replace('self.__WB_MANIFEST', JSON.stringify(manifestEntries))
writeFileSync(OUT_SW, injected, 'utf8')

console.log(`Built ${OUT_SW} — precached ${count} assets (${(size / 1024 / 1024).toFixed(2)} MB)`)
