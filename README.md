# My Travel Timeline

Local-first animated travel timeline & offline MP4 Reel Studio built with **React 19**, **TanStack Start**, **Vite 8**, **Tailwind CSS v4**, **WebGL2**, **MapLibre GL 3D**, and **WebCodecs (`mp4-muxer`)**.

Turn your Google Maps `Timeline.json` export into cinematic travel reels completely on your device — **no accounts, no server uploads, no API keys required**.

- **Live App:** https://mytimeline.zax4r0.dev
- **Repository:** https://github.com/zax4r0/my-travel-timeline
- **License:** [MIT](./LICENSE)

## Key Features

- **100% On-Device Privacy:** Raw `Timeline.json` parsing, GPS despiking, clustering, storage (`IndexedDB` + `localStorage`), and rendering happen locally in your browser.
- **WebGL2 + 3D Globe Engine:** Smooth neon routes, 12 zero-API-key Esri/vector map themes, seasonal & hourly weather lighting, 2.5D/3D buildings, and free MapLibre GL 3D terrain.
- **Director Controls:**
  - **Map View vs Dynamic Zoom** with automatic airport-to-airport flight snapping and loop detection
  - **Manual Zoom Keyframes (`Keyframe`)** with camera stabilization
  - **Recorded Speed Keyframes (`Rec Spd`)** for custom `0.25×`–`9×` ramps
  - **Full-Screen Free Explorer (`/explore`)** sharing all Studio settings
- **Blender-Style Offline MP4 Export:**
  - Dedicated offscreen canvas renderer (never lags the live preview)
  - Presets: **IG 1080p** (16 Mbps), **Edits 2K** (28 Mbps), **4K Master** (120 Mbps)
  - Manual CFR frame rate: **24 / 30 / 60 / 120 fps**
  - Broadcast-safe **Rec. 709** color grading (**Cinema**, **Vibrant**, **Film**, **Natural**)
  - FastStart MP4 container (`moov` at file head, exact duration & `nb_frames`) compatible with Google Photos, Instagram, Edits, CapCut, DaVinci & Premiere
- **Offline Tile & Data Caching:** TypeScript Workbox Service Worker caches map tiles and public read-only data APIs only (no stale JS/CSS precache).

## Local Development

```bash
bun install
bun run dev        # Start Vite dev server
bun run typecheck  # Type-check with TypeScript
bun run build      # Production build + Service Worker
bun run serve      # Build & preview locally on port 4173
```

## Deployment

Configured for **Vercel** (static SPA + `vercel.json` rewrites for `/app`, `/explore`, `/privacy`, `/terms`, `/cookies`, `/disclosures`).

```bash
bunx vercel deploy --prod
```

## Third-Party Data & Attribution

All external lookups run directly from the user's browser using free public services — no server proxy or API keys required. See [Data Disclosures](https://mytimeline.zax4r0.dev/disclosures) for full details.

- Map tiles © Esri & contributors
- Routing by OSRM · Data © OpenStreetMap contributors
- Weather data by Open-Meteo.com (CC BY 4.0)
- Landmarks © Wikipedia / Wikimedia contributors (CC BY-SA 4.0)

*Not affiliated with, endorsed by, or sponsored by Google LLC.*

## License

Released under the [MIT License](./LICENSE).
