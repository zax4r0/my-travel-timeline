const DIST_CLIENT = 'dist/client'

// Bundle TypeScript ESM src/sw.ts (Workbox runtime caching ONLY for map tiles & public data APIs).
// Intentionally does NOT precache hashed JS/CSS/HTML bundles so rebuilds never cause chunk 404s.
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

console.log(
  `Built ${DIST_CLIENT}/sw.js (map tiles & weather/data caching only — no stale JS/CSS precache)`,
)
