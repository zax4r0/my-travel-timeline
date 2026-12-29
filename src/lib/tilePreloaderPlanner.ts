import { clamp, fitBBoxTarget, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { planSmartLegCamera } from './cameraZoomPlanner'
import { mergeBBoxes, normalizeLng } from './geometry'
import { MAP_THEME_BY_ID, type RasterTileSource } from './mapThemes'
import { detectAllOutroClusters, fitInsetCardTarget } from './outroClusters'
import type { CompiledLeg, MapLayer } from './types'

export interface PlannedTileCoord {
  source: RasterTileSource
  z: number
  x: number
  y: number
}

function isNonEmptyBBox(b: [number, number, number, number]): boolean {
  return !(b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0)
}

/**
 * Pre-calculates the COMPLETE multi-zoom pyramid of raster tiles (and optional 3D Terrarium DEMs)
 * using the EXACT same `pickZoom(zoom, dpr, source)` formula as the live renderer:
 *  - Global overview pyramid (z=2, z=3, z=4) centered on the timeline's midpoint
 *  - Every leg's takeoff, cruise, pull-back, stepping-stone corridor, landing & parent pyramid (z-1)
 *  - Inter-leg transitions, finale overview & outro card dark-gray street tiles
 */
export function planTimelineTileSet(
  mapLayer: MapLayer,
  labelsOn: boolean,
  visibleLegs: CompiledLeg[],
  hiddenLegs: CompiledLeg[],
  viewportW: number,
  viewportH: number,
  view3D: boolean,
  dpr: number,
  pickZoom: (zoom: number, dpr: number, source: RasterTileSource) => number,
): { tiles: Map<string, PlannedTileCoord>; demUrls: string[] } {
  const theme = MAP_THEME_BY_ID[mapLayer]
  const uniqueTiles = new Map<string, PlannedTileCoord>()
  const demUrls = new Set<string>()
  if (!theme?.tileSource) return { tiles: uniqueTiles, demUrls: [] }

  const baseSource = theme.tileSource
  const maxBudget = 760
  const finalBudget = maxBudget + 64

  const validBBoxes = [...visibleLegs, ...hiddenLegs].map((l) => l.bbox).filter(isNonEmptyBBox)
  const allBBox = validBBoxes.length > 0 ? mergeBBoxes(validBBoxes) : null
  const overviewLat = allBBox ? clamp((allBBox[0] + allBBox[2]) * 0.5, -75, 75) : 20
  const overviewLng = allBBox ? normalizeLng((allBBox[1] + allBBox[3]) * 0.5) : 0

  const addGridAtTileZ = (
    src: RasterTileSource,
    lat: number,
    lng: number,
    zoom: number,
    tileZ: number,
    cap: number,
    budget = maxBudget,
  ) => {
    if (uniqueTiles.size >= budget) return
    const scale = TILE_SIZE * Math.pow(2, zoom)
    const maxIdx = Math.pow(2, tileZ)
    const tileWorldPx = scale / maxIdx
    const cwx = lngToWorldX(normalizeLng(lng), scale)
    const cwy = latToWorldY(lat, scale)
    const halfW = viewportW * 0.56
    const halfH = viewportH * 0.56
    const rawTx0 = Math.floor((cwx - halfW) / tileWorldPx)
    const rawTx1 = Math.floor((cwx + halfW) / tileWorldPx)
    const ty0 = clamp(Math.floor((cwy - halfH) / tileWorldPx), 0, maxIdx - 1)
    const ty1 = clamp(Math.floor((cwy + halfH) / tileWorldPx), 0, maxIdx - 1)
    if ((rawTx1 - rawTx0 + 1) * (ty1 - ty0 + 1) > cap) return
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let rawTx = rawTx0; rawTx <= rawTx1; rawTx++) {
        if (uniqueTiles.size >= budget) return
        const tx = ((rawTx % maxIdx) + maxIdx) % maxIdx
        const k = `${src}/${tileZ}/${tx}/${ty}`
        if (!uniqueTiles.has(k)) uniqueTiles.set(k, { source: src, z: tileZ, x: tx, y: ty })
      }
    }
  }

  const addViewTiles = (
    src: RasterTileSource,
    lat: number,
    lng: number,
    zoom: number,
    cap = 18,
    includeDem = false,
    includeParent = true,
    budget = maxBudget,
  ) => {
    const tileZ = pickZoom(zoom, dpr, src)
    addGridAtTileZ(src, lat, lng, zoom, tileZ, cap, budget)
    // Also pre-warm parent pyramid tile (tileZ - 1) so zooming in/out avoids blank ocean
    if (includeParent && tileZ >= 6 && uniqueTiles.size < budget) {
      addGridAtTileZ(src, lat, lng, zoom - 1, tileZ - 1, Math.min(10, cap), budget)
    }
    if (includeDem && view3D && demUrls.size < 54) {
      const scale = TILE_SIZE * Math.pow(2, zoom)
      const dz = clamp(Math.floor(zoom - 1), 3, 11)
      const dMax = Math.pow(2, dz)
      const dPx = scale / dMax
      const rawDx = Math.floor(lngToWorldX(normalizeLng(lng), scale) / dPx)
      const dx = ((rawDx % dMax) + dMax) % dMax
      const dy = clamp(Math.floor(latToWorldY(lat, scale) / dPx), 0, dMax - 1)
      demUrls.add(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${dz}/${dx}/${dy}.png`)
    }
  }

  // 1. Pre-warm overview pyramid centered on the dataset's actual midpoint (z=2, z=3, z=4)
  addViewTiles(baseSource, overviewLat, overviewLng, 2.0, 20, true, false)
  addViewTiles(baseSource, overviewLat, overviewLng, 3.0, 24, true, false)
  addViewTiles(baseSource, overviewLat, overviewLng, 4.0, 28, false, false)

  // 2. Every leg's takeoff, cruise, pull-back, stepping-stones & building/monument landing zoom
  let prevFit: { centerLat: number; centerLon: number; zoom: number } | null = null
  for (let i = 0; i < visibleLegs.length; i++) {
    if (uniqueTiles.size >= maxBudget) break
    const leg = visibleLegs[i]
    const plan = planSmartLegCamera(visibleLegs, i, viewportW, viewportH)
    const fit = { centerLat: plan.anchorLat, centerLon: plan.anchorLng, zoom: plan.cruiseZoom }
    addViewTiles(
      baseSource,
      plan.initialTarget.centerLat,
      plan.initialTarget.centerLon,
      plan.initialTarget.zoom,
      16,
      true,
    )
    addViewTiles(baseSource, fit.centerLat, fit.centerLon, fit.zoom, 16, true)

    if (plan.cruisePull > 0.2 && uniqueTiles.size < maxBudget) {
      addViewTiles(
        baseSource,
        fit.centerLat,
        fit.centerLon,
        Math.max(2.2, fit.zoom - plan.cruisePull),
        12,
        true,
        false,
      )
    }
    for (let m = 0; m < plan.midpointRail.length && uniqueTiles.size < maxBudget; m++) {
      const stone = plan.midpointRail[m]
      addViewTiles(baseSource, stone[0], stone[1], clamp(fit.zoom, 4, 13.5), 10, false, false)
    }
    const endPt = leg.dense[leg.dense.length - 1]
    if (endPt && plan.landingZoom > fit.zoom + 0.35 && uniqueTiles.size < maxBudget) {
      addViewTiles(baseSource, endPt[0], endPt[1], plan.landingZoom, 12, true, true)
      if (plan.landingZoom >= 14.5) {
        addViewTiles(baseSource, endPt[0], endPt[1], plan.landingZoom - 2.0, 9, false, false)
      }
    }
    if (prevFit && Math.abs(fit.zoom - prevFit.zoom) >= 1.2 && uniqueTiles.size < maxBudget) {
      addViewTiles(
        baseSource,
        (prevFit.centerLat + fit.centerLat) * 0.5,
        (prevFit.centerLon + fit.centerLon) * 0.5,
        (prevFit.zoom + fit.zoom) * 0.5,
        12,
        false,
        false,
      )
    }
    prevFit = fit
  }

  // 3. Full-timeline finale overview + optional labels overlay + outro inset cards
  if (visibleLegs.length > 0 && allBBox && uniqueTiles.size < finalBudget) {
    const finaleFit = fitBBoxTarget(allBBox, viewportW, viewportH, 10.2)
    addViewTiles(
      baseSource,
      finaleFit.centerLat,
      finaleFit.centerLon,
      finaleFit.zoom,
      18,
      true,
      false,
      finalBudget,
    )
    if (labelsOn && theme.supportsLabelsOverlay) {
      addViewTiles(
        'esri-labels',
        finaleFit.centerLat,
        finaleFit.centerLon,
        Math.min(5, finaleFit.zoom),
        12,
        false,
        false,
        finalBudget,
      )
    }
    // Outro cluster inset cards always render on 'esri-dark-gray' in outroRenderer.ts
    const clusters = detectAllOutroClusters(visibleLegs, hiddenLegs).slice(0, 4)
    for (const c of clusters) {
      if (uniqueTiles.size >= finalBudget) break
      const cFit = fitInsetCardTarget(c.bbox, 200, 110, 13.8)
      addViewTiles(
        'esri-dark-gray',
        cFit.centerLat,
        cFit.centerLon,
        cFit.zoom,
        10,
        false,
        false,
        finalBudget,
      )
    }
  }

  return { tiles: uniqueTiles, demUrls: Array.from(demUrls) }
}
