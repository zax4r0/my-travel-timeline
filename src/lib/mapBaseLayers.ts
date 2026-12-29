import { clamp, latToWorldY, lngToWorldX } from './camera'
import { pickTileZoom, type RasterTileCache, type TileSourceId } from './tileCache'
import { VECTOR_BORDERS, VECTOR_LABELS, VECTOR_LAND_POLYS } from './vectorMapData'

// Cache ocean radial gradients per context & canvas size (capped at 4) so multiple canvases don't thrash
const oceanGradCaches = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>()

function getOceanGradient(ctx: CanvasRenderingContext2D, w: number, h: number): CanvasGradient {
  let cache = oceanGradCaches.get(ctx)
  if (!cache) {
    cache = new Map()
    oceanGradCaches.set(ctx, cache)
  }
  const key = `${Math.round(w)}x${Math.round(h)}`
  const existing = cache.get(key)
  if (existing) {
    cache.delete(key)
    cache.set(key, existing)
    return existing
  }
  const cx = w * 0.5
  const cy = h * 0.5
  const g = ctx.createRadialGradient(cx, cy, w * 0.08, cx, cy, Math.max(w, h) * 0.78)
  g.addColorStop(0, '#0e1b29')
  g.addColorStop(1, '#070d15')
  if (cache.size >= 4) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, g)
  return g
}

/**
 * Layer 1: Unconditional built-in vector map (ocean gradient, graticules,
 * world coastlines, faint country borders, muted regional labels).
 * Guarantees the map is NEVER blank — even offline or during rapid 120 FPS zooms.
 */
export function drawVectorBase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  zoom: number,
  scale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
): void {
  ctx.fillStyle = getOceanGradient(ctx, w, h)
  ctx.fillRect(0, 0, w, h)

  const safeScale = Math.max(1, scale)
  const kMin = Math.floor((centerWX - cx) / safeScale)
  const kMax = Math.floor((centerWX + cx) / safeScale)
  const worldOffsets: number[] = []
  for (let k = kMin; k <= kMax; k++) {
    worldOffsets.push(k * safeScale)
  }

  ctx.strokeStyle = 'rgba(148, 180, 210, 0.08)'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const ox of worldOffsets) {
    for (let lon = -180; lon < 180; lon += 15) {
      const x = cx + (lngToWorldX(lon, scale) + ox - centerWX)
      if (x >= -2 && x <= w + 2) {
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }
    }
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = cy + (latToWorldY(lat, scale) - centerWY)
    if (y >= -2 && y <= h + 2) {
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
    }
  }
  ctx.stroke()

  ctx.strokeStyle = '#3f5f73'
  ctx.lineWidth = 1.1
  for (const ox of worldOffsets) {
    for (let i = 0; i < VECTOR_LAND_POLYS.length; i++) {
      const poly = VECTOR_LAND_POLYS[i]
      const pts = poly.pts
      if (pts.length < 3) continue
      ctx.beginPath()
      for (let j = 0; j < pts.length; j++) {
        const px = cx + (lngToWorldX(pts[j][1], scale) + ox - centerWX)
        const py = cy + (latToWorldY(pts[j][0], scale) - centerWY)
        if (j === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
      ctx.fillStyle = poly.fill
      ctx.fill()
      ctx.stroke()
    }
  }

  ctx.strokeStyle = 'rgba(200, 215, 230, 0.16)'
  ctx.lineWidth = 0.9
  ctx.setLineDash([4, 4])
  for (const ox of worldOffsets) {
    for (let i = 0; i < VECTOR_BORDERS.length; i++) {
      const line = VECTOR_BORDERS[i]
      ctx.beginPath()
      for (let j = 0; j < line.length; j++) {
        const px = cx + (lngToWorldX(line[j][1], scale) + ox - centerWX)
        const py = cy + (latToWorldY(line[j][0], scale) - centerWY)
        if (j === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.stroke()
    }
  }
  ctx.setLineDash([])

  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const ox of worldOffsets) {
    for (let i = 0; i < VECTOR_LABELS.length; i++) {
      const lbl = VECTOR_LABELS[i]
      if (zoom < lbl.minZ || zoom > lbl.maxZ) continue
      const px = cx + (lngToWorldX(lbl.lng, scale) + ox - centerWX)
      const py = cy + (latToWorldY(lbl.lat, scale) - centerWY)
      if (px < -40 || px > w + 40 || py < -20 || py > h + 20) continue
      ctx.font = lbl.sea
        ? '600 9.5px system-ui, -apple-system, sans-serif'
        : '700 10px system-ui, -apple-system, sans-serif'
      ctx.fillStyle = lbl.sea ? 'rgba(125, 165, 198, 0.42)' : 'rgba(218, 228, 238, 0.34)'
      ctx.fillText(lbl.text, px, py)
    }
  }
  ctx.restore()
}

/**
 * Layer 2: Safe raster tile overlay with deep ancestor fallback (zoom in)
 * and child-quadrant fallback (zoom out).
 *
 * When `isFastZooming` is true (mid-flight across multiple zoom levels), it renders
 * immediately from cached/ancestor/child tiles WITHOUT flooding the network queue
 * with intermediate zoom tiles that will be discarded in 100ms.
 */
export function drawRasterLayer(
  ctx: CanvasRenderingContext2D,
  source: TileSourceId,
  tileCache: RasterTileCache,
  zoom: number,
  scale: number,
  cx: number,
  cy: number,
  centerWX: number,
  centerWY: number,
  alpha = 1,
  isFastZooming = false,
  dpr = 1,
): void {
  let tileZ = pickTileZoom(zoom, dpr, source)
  let maxIdx = Math.pow(2, tileZ)
  let tileWorldPx = scale / maxIdx

  // Allow tile X to extend past [0, maxIdx - 1] and wrap modulo maxIdx so antimeridian views never go blank!
  let tx0 = Math.floor((centerWX - cx) / tileWorldPx) - 1
  let tx1 = Math.floor((centerWX + cx) / tileWorldPx) + 1
  let ty0 = clamp(Math.floor((centerWY - cy) / tileWorldPx) - 1, 0, maxIdx - 1)
  let ty1 = clamp(Math.floor((centerWY + cy) / tileWorldPx) + 1, 0, maxIdx - 1)
  while (tileZ > 2 && (tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 256) {
    tileZ--
    maxIdx = Math.pow(2, tileZ)
    tileWorldPx = scale / maxIdx
    tx0 = Math.floor((centerWX - cx) / tileWorldPx) - 1
    tx1 = Math.floor((centerWX + cx) / tileWorldPx) + 1
    ty0 = clamp(Math.floor((centerWY - cy) / tileWorldPx) - 1, 0, maxIdx - 1)
    ty1 = clamp(Math.floor((centerWY + cy) / tileWorldPx) + 1, 0, maxIdx - 1)
  }

  ctx.globalAlpha = alpha
  const midTx = (tx0 + tx1) * 0.5
  const midTy = (ty0 + ty1) * 0.5

  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const wrappedTx = ((tx % maxIdx) + maxIdx) % maxIdx
      const prio = tileZ <= 5 ? 12 : Math.abs(tx - midTx) + Math.abs(ty - midTy) < 1.5 ? 10 : 6
      const entry = isFastZooming
        ? tileCache.get(`${source}/${tileZ}/${wrappedTx}/${ty}`)
        : tileCache.request(source, tileZ, wrappedTx, ty, prio)

      const dx = cx + (tx * tileWorldPx - centerWX)
      const dy = cy + (ty * tileWorldPx - centerWY)
      const dw = tileWorldPx + 0.75
      const dh = tileWorldPx + 0.75

      if (entry && entry.status === 'loaded' && entry.img.complete && entry.img.naturalWidth > 0) {
        try {
          ctx.drawImage(entry.bitmap ?? entry.img, dx, dy, dw, dh)
        } catch {
          // Ignore transient decode errors
        }
        continue
      }

      // Deep ancestor fallback all the way back to permanent z=2 overview tiles
      let drewFallback = false
      for (let dz = 1; tileZ - dz >= 2; dz++) {
        const az = tileZ - dz
        const f = Math.pow(2, dz)
        const ax = Math.floor(wrappedTx / f)
        const ay = Math.floor(ty / f)
        const aEntry = tileCache.get(`${source}/${az}/${ax}/${ay}`)
        if (
          aEntry &&
          aEntry.status === 'loaded' &&
          aEntry.img.complete &&
          aEntry.img.naturalWidth > 0
        ) {
          const nw = aEntry.img.naturalWidth
          const nh = aEntry.img.naturalHeight
          const sx = clamp(((wrappedTx % f) / f) * nw, 0, nw)
          const sy = clamp(((ty % f) / f) * nh, 0, nh)
          const sw = clamp(nw / f, 1, nw - sx)
          const sh = clamp(nh / f, 1, nh - sy)
          try {
            ctx.drawImage(aEntry.bitmap ?? aEntry.img, sx, sy, sw, sh, dx, dy, dw, dh)
            drewFallback = true
          } catch {
            // Ignore
          }
          break
        }
      }

      // Child quadrant fallback (when zooming OUT so zoomed-in tiles fill immediately)
      if (!drewFallback && tileZ < 17) {
        const cz = tileZ + 1
        const halfW = dw * 0.5
        const halfH = dh * 0.5
        for (let oy = 0; oy < 2; oy++) {
          for (let ox = 0; ox < 2; ox++) {
            const cEntry = tileCache.get(`${source}/${cz}/${wrappedTx * 2 + ox}/${ty * 2 + oy}`)
            if (
              cEntry &&
              cEntry.status === 'loaded' &&
              cEntry.img.complete &&
              cEntry.img.naturalWidth > 0
            ) {
              try {
                ctx.drawImage(
                  cEntry.bitmap ?? cEntry.img,
                  dx + ox * halfW,
                  dy + oy * halfH,
                  halfW + 0.5,
                  halfH + 0.5,
                )
              } catch {
                // Ignore
              }
            }
          }
        }
      }
    }
  }

  ctx.globalAlpha = 1
}
