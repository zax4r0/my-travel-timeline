import { useEffect } from 'react'
import {
  clamp,
  clampLat,
  latToWorldY,
  lngToWorldX,
  MAX_ZOOM,
  MIN_ZOOM,
  TILE_SIZE,
} from '../lib/camera'

export interface FreeCameraPose {
  lat: number
  lng: number
  zoom: number
}

interface UseFreeMapCameraOptions {
  ref: React.RefObject<HTMLElement | null>
  enabled: boolean
  getPose: () => FreeCameraPose
  onChange: (next: FreeCameraPose) => void
  onInteract?: () => void
}

function normYToLat(ny: number): number {
  const n = Math.PI - 2 * Math.PI * clamp(ny, 0.004, 0.996)
  return clampLat((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))))
}

function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180
}

/**
 * Google-Maps-style mouse drag, cursor-anchored wheel zoom, and two-finger pinch zoom.
 * Operates directly in Web Mercator space for silky 1:1 cursor tracking at every zoom level.
 */
export function useFreeMapCamera({
  ref,
  enabled,
  getPose,
  onChange,
  onInteract,
}: UseFreeMapCameraOptions) {
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return

    const pointers = new Map<number, { x: number; y: number }>()
    let lastPinchDist = 0
    let lastPinchMid: { x: number; y: number } | null = null

    const applyPan = (dx: number, dy: number) => {
      const pose = getPose()
      const scale = TILE_SIZE * Math.pow(2, pose.zoom)
      const nx = lngToWorldX(pose.lng, 1) - dx / scale
      const ny = latToWorldY(pose.lat, 1) - dy / scale
      onChange({ lat: normYToLat(ny), lng: wrapLng(nx * 360 - 180), zoom: pose.zoom })
    }

    const applyZoomAt = (clientX: number, clientY: number, zoomDelta: number) => {
      const rect = el.getBoundingClientRect()
      const px = clientX - rect.left - rect.width * 0.5
      const py = clientY - rect.top - rect.height * 0.5
      const pose = getPose()
      const nextZoom = clamp(pose.zoom + zoomDelta, MIN_ZOOM, MAX_ZOOM)
      if (Math.abs(nextZoom - pose.zoom) < 1e-4) return

      const oldScale = TILE_SIZE * Math.pow(2, pose.zoom)
      const newScale = TILE_SIZE * Math.pow(2, nextZoom)
      const anchorNX = lngToWorldX(pose.lng, 1) + px / oldScale
      const anchorNY = latToWorldY(pose.lat, 1) + py / oldScale
      onChange({
        lat: normYToLat(anchorNY - py / newScale),
        lng: wrapLng((anchorNX - px / newScale) * 360 - 180),
        zoom: nextZoom,
      })
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      onInteract?.()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1
      const delta = clamp(-e.deltaY * unit * 0.0022, -1.1, 1.1)
      applyZoomAt(e.clientX, e.clientY, delta)
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      try {
        el.setPointerCapture?.(e.pointerId)
      } catch {
        // Ignore capture failures (e.g., synthetic or detached pointers)
      }
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values())
        lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y)
        lastPinchMid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }
      }
      onInteract?.()
    }

    const onPointerMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId)
      if (!prev) return
      const curr = { x: e.clientX, y: e.clientY }
      pointers.set(e.pointerId, curr)

      if (pointers.size === 1) {
        applyPan(curr.x - prev.x, curr.y - prev.y)
      } else if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values())
        const dist = Math.hypot(b.x - a.x, b.y - a.y)
        const midX = (a.x + b.x) * 0.5
        const midY = (a.y + b.y) * 0.5
        if (lastPinchMid) {
          applyPan(midX - lastPinchMid.x, midY - lastPinchMid.y)
        }
        if (lastPinchDist > 8 && dist > 8) {
          applyZoomAt(midX, midY, Math.log2(dist / lastPinchDist))
        }
        lastPinchDist = dist
        lastPinchMid = { x: midX, y: midY }
      }
    }

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      if (pointers.size < 2) {
        lastPinchDist = 0
        lastPinchMid = null
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', onPointerUp)
    el.addEventListener('pointercancel', onPointerUp)

    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', onPointerUp)
      el.removeEventListener('pointercancel', onPointerUp)
    }
  }, [ref, enabled, getPose, onChange, onInteract])
}
