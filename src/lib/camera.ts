import { isValidLatLng } from './geometry'
import type { CameraTarget, CompiledLeg } from './types'

export const TILE_SIZE = 256
const MAX_LAT = 82
export const MIN_ZOOM = 1.8
export const MAX_ZOOM = 15.5

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

export function clampLat(lat: number): number {
  return clamp(lat, -MAX_LAT, MAX_LAT)
}

/** Native Web Mercator: latitude -> world pixel Y at given scale (TILE_SIZE * 2^zoom). */
export function latToWorldY(lat: number, scale: number): number {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale
}

/** Native Web Mercator: longitude -> world pixel X at given scale. */
export function lngToWorldX(lng: number, scale: number): number {
  return ((lng + 180) / 360) * scale
}

/** Compute zero-NaN camera fit for a bounding box inside a padded reel viewport. */
export function fitBBoxTarget(
  bbox: [number, number, number, number],
  viewportW: number,
  viewportH: number,
  maxZoom: number,
): CameraTarget {
  const [minLat, minLng, maxLat, maxLng] = bbox
  if (!isValidLatLng(minLat, minLng) || !isValidLatLng(maxLat, maxLng)) {
    return { centerLat: 24, centerLon: 20, zoom: 2.5 }
  }

  const lngSpan = Math.max(0.05, Math.abs(maxLng - minLng))
  const centerLat = clampLat((minLat + maxLat) * 0.5)
  const centerLon = clamp((minLng + maxLng) * 0.5, -180, 180)

  const availW = Math.max(120, viewportW * 0.7)
  const availH = Math.max(140, viewportH * 0.56)
  const zLng = Math.log2((availW * 360) / (TILE_SIZE * lngSpan))
  const y1 = latToWorldY(maxLat, 1)
  const y2 = latToWorldY(minLat, 1)
  const zLat = Math.log2(availH / (TILE_SIZE * Math.max(1e-5, Math.abs(y2 - y1))))
  const zoom = clamp(Math.min(zLng, zLat), MIN_ZOOM + 0.1, maxZoom)

  return { centerLat, centerLon, zoom }
}

function isBoxComfortablyVisible(
  bbox: [number, number, number, number],
  lat: number,
  lng: number,
  zoom: number,
  viewportW: number,
  viewportH: number,
): boolean {
  const scale = TILE_SIZE * Math.pow(2, zoom)
  const cx = viewportW * 0.5
  const cy = viewportH * 0.5
  const cwx = lngToWorldX(lng, scale)
  const cwy = latToWorldY(lat, scale)

  const x1 = cx + (lngToWorldX(bbox[1], scale) - cwx)
  const x2 = cx + (lngToWorldX(bbox[3], scale) - cwx)
  const y1 = cy + (latToWorldY(bbox[2], scale) - cwy)
  const y2 = cy + (latToWorldY(bbox[0], scale) - cwy)

  const padX = Math.max(24, viewportW * 0.08)
  const padTop = Math.max(100, viewportH * 0.17)
  const padBot = Math.max(54, viewportH * 0.095)
  return (
    Math.min(x1, x2) >= padX &&
    Math.max(x1, x2) <= viewportW - padX &&
    Math.min(y1, y2) >= padTop &&
    Math.max(y1, y2) <= viewportH - padBot
  )
}

/**
 * 120 FPS programmatic Web Mercator camera controller.
 *
 * Exposes destination target (`targetLat`, `targetLng`, `targetZoom`) for
 * zero-blank tile prefetching and `isFastZooming()` to avoid flooding intermediate zooms.
 */
export class NativeCameraController {
  public lat: number
  public lng: number
  public zoom: number

  public targetLat: number
  public targetLng: number
  public targetZoom: number
  private dampingRate = 3.8
  private autoMoving = false
  private zoomSpeed = 0

  constructor(initialLat = 24, initialLng = 20, initialZoom = 2.5) {
    this.lat = this.targetLat = initialLat
    this.lng = this.targetLng = initialLng
    this.zoom = this.targetZoom = initialZoom
  }

  public isAnimating(): boolean {
    return this.autoMoving
  }

  /** True while flying rapidly across zoom levels (> 1.4 zoom levels/sec). */
  public isFastZooming(): boolean {
    return this.autoMoving && Math.abs(this.zoomSpeed) > 1.4 && Math.abs(this.targetZoom - this.zoom) > 0.55
  }

  public snapTo(target: CameraTarget): void {
    this.lat = this.targetLat = clampLat(target.centerLat)
    this.lng = this.targetLng = clamp(target.centerLon, -180, 180)
    this.zoom = this.targetZoom = clamp(target.zoom, MIN_ZOOM, MAX_ZOOM)
    this.autoMoving = false
    this.zoomSpeed = 0
  }

  public choreographLeg(
    leg: CompiledLeg,
    viewportW: number,
    viewportH: number,
    speed: number,
    forceSnap = false,
  ): CameraTarget | null {
    const isLongFlight = leg.mode === 'FLYING' && leg.km > 1500
    const maxZoom = isLongFlight ? 4.3 : leg.km < 45 ? 10.6 : 7.0
    const fit = fitBBoxTarget(leg.bbox, viewportW, viewportH, maxZoom)

    if (forceSnap) {
      this.snapTo(fit)
      return fit
    }

    if (
      isBoxComfortablyVisible(leg.bbox, this.lat, this.lng, this.zoom, viewportW, viewportH) &&
      Math.abs(fit.zoom - this.zoom) < 0.72
    ) {
      return null
    }

    this.targetLat = fit.centerLat
    this.targetLng = fit.centerLon
    this.targetZoom = fit.zoom
    this.dampingRate = clamp(3.6 * Math.sqrt(Math.max(0.5, speed)), 3.2, 7.5)
    this.autoMoving = true
    return fit
  }

  public choreographFinale(
    bbox: [number, number, number, number],
    viewportW: number,
    viewportH: number,
  ): CameraTarget {
    const fit = fitBBoxTarget(bbox, viewportW, viewportH, 10.5)
    this.targetLat = fit.centerLat
    this.targetLng = fit.centerLon
    this.targetZoom = fit.zoom
    // Converge crisply within the first ~0.6s of the 3-second black outro
    this.dampingRate = 5.5
    this.autoMoving = true
    return fit
  }

  public step(dt: number, allowStep: boolean): boolean {
    if (!allowStep || !this.autoMoving || dt <= 0) {
      this.zoomSpeed = 0
      return false
    }
    const lerp = 1 - Math.exp(-dt * this.dampingRate)
    const dLat = this.targetLat - this.lat
    const dLng = this.targetLng - this.lng
    const dZoom = this.targetZoom - this.zoom

    const prevZoom = this.zoom
    this.lat = clampLat(this.lat + dLat * lerp)
    this.lng = clamp(this.lng + dLng * lerp, -180, 180)
    this.zoom = clamp(this.zoom + dZoom * lerp, MIN_ZOOM, MAX_ZOOM)
    this.zoomSpeed = (this.zoom - prevZoom) / dt

    if (Math.abs(dLat) < 1e-4 && Math.abs(dLng) < 1e-4 && Math.abs(dZoom) < 0.003) {
      this.lat = this.targetLat
      this.lng = this.targetLng
      this.zoom = this.targetZoom
      this.autoMoving = false
      this.zoomSpeed = 0
    }
    return true
  }
}
