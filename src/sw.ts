/// <reference lib="webworker" />
import { CacheableResponsePlugin } from 'workbox-cacheable-response'
import { clientsClaim } from 'workbox-core'
import { ExpirationPlugin } from 'workbox-expiration'
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst, NetworkFirst } from 'workbox-strategies'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

const TILE_HOSTS = new Set([
  'server.arcgisonline.com',
  'services.arcgisonline.com',
  's3.amazonaws.com',
  'tiles.openfreemap.org',
])

const DATA_HOSTS = new Set([
  'router.project-osrm.org',
  'nominatim.openstreetmap.org',
  'photon.komoot.io',
  'en.wikipedia.org',
  'archive-api.open-meteo.com',
  'api.open-meteo.com',
  'overpass-api.de',
  'overpass.kumi.systems',
  'overpass.private.coffee',
])

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()

// Precache all Vite-built hashed assets, fonts & static bundles
precacheAndRoute(self.__WB_MANIFEST)

// 1. Free map tiles, 3D Terrarium DEM & OpenFreeMap vector tiles -> Cache-First (LRU cap 2,200)
registerRoute(
  ({ url, request }) => request.method === 'GET' && TILE_HOSTS.has(url.hostname),
  new CacheFirst({
    cacheName: 'travel-timeline-tiles-v1',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 2200, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true }),
    ],
  }),
)

// 2. Public geocoding, OSRM roads, weather, landmarks & buildings -> Cache-First (LRU cap 1,200)
registerRoute(
  ({ url, request }) => request.method === 'GET' && DATA_HOSTS.has(url.hostname),
  new CacheFirst({
    cacheName: 'travel-timeline-data-v1',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 1200, maxAgeSeconds: 60 * 60 * 24 * 14, purgeOnQuotaError: true }),
    ],
  }),
)

// 3. Same-origin HTML navigations -> Network-First with offline fallback
registerRoute(
  ({ request, url }) => request.mode === 'navigate' && url.origin === self.location.origin,
  new NetworkFirst({
    cacheName: 'travel-timeline-pages-v1',
    networkTimeoutSeconds: 4,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 32, maxAgeSeconds: 60 * 60 * 24 * 7 }),
    ],
  }),
)
