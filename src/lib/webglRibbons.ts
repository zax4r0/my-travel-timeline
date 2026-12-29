import { latToWorldY, lngToWorldX } from './camera'
import { sampleAtProgress } from './geometry'
import type { CompiledLeg, LatLngTuple, TouristSpot } from './types'

const FLOATS_PER_VERT = 9
const HEX6_RE = /^#?([0-9a-fA-F]{6})$/
const HEX3_RE = /^#?([0-9a-fA-F]{3})$/

function wrapLngNear(lng: number, ref: number): number {
  if (!Number.isFinite(lng) || !Number.isFinite(ref)) return Number.isFinite(ref) ? ref : 0
  return ref + (((((lng - ref + 180) % 360) + 360) % 360) - 180)
}

function parseHexColor(hex: string): [number, number, number] {
  const s = hex.trim()
  const m6 = HEX6_RE.exec(s)
  if (m6) {
    const n = parseInt(m6[1], 16)
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  const m3 = HEX3_RE.exec(s)
  if (m3) {
    const c = m3[1]
    return [
      parseInt(c[0] + c[0], 16) / 255,
      parseInt(c[1] + c[1], 16) / 255,
      parseInt(c[2] + c[2], 16) / 255,
    ]
  }
  return [0.13, 0.83, 0.93]
}

/**
 * Dynamic GPU Ribbon & Glowing-Dot Batcher for WebGL2.
 *
 * Packs ALL hidden, completed, and active routes into a single interleaved
 * `Float32Array` VBO (`x, y, uvX, uvY, r, g, b, alpha, coreMix`) and renders them in
 * ONE hardware draw call with an analytical Gaussian neon fragment shader.
 */
export class WebGLRibbonBatch {
  private gl: WebGL2RenderingContext
  private vao: WebGLVertexArrayObject
  private vbo: WebGLBuffer
  private capacity = 32768
  private data = new Float32Array(32768 * FLOATS_PER_VERT)
  private vertCount = 0
  public projScratch = new Float32Array(4096)

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    const vao = gl.createVertexArray()
    const vbo = gl.createBuffer()
    if (!vao || !vbo) {
      if (vao) gl.deleteVertexArray(vao)
      if (vbo) gl.deleteBuffer(vbo)
      throw new Error('Failed to allocate WebGL2 ribbon buffers')
    }
    this.vao = vao
    this.vbo = vbo

    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)

    const stride = FLOATS_PER_VERT * 4
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32)
    gl.bindVertexArray(null)
  }

  public reset(): void {
    this.vertCount = 0
  }

  private ensureCapacity(extraVerts: number): void {
    const needed = this.vertCount + extraVerts
    if (needed <= this.capacity) return
    while (this.capacity < needed) this.capacity *= 2
    const next = new Float32Array(this.capacity * FLOATS_PER_VERT)
    next.set(this.data.subarray(0, this.vertCount * FLOATS_PER_VERT))
    this.data = next
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
  }

  /** Project a dense lat/lng polyline into screen CSS pixels with antimeridian unwrapping. */
  public projectSlice(
    dense: LatLngTuple[],
    endIdx: number,
    extraTip: LatLngTuple | null,
    camLng: number,
    scale: number,
    cx: number,
    cy: number,
    centerWX: number,
    centerWY: number,
  ): number {
    const need = (Math.min(endIdx + 1, dense.length) + (extraTip ? 1 : 0)) * 2
    if (this.projScratch.length < need) this.projScratch = new Float32Array(need * 2)

    let count = 0
    let prevLng: number | null = null
    const pushPt = (pt: LatLngTuple) => {
      const lng = prevLng === null ? wrapLngNear(pt[1], camLng) : wrapLngNear(pt[1], prevLng)
      prevLng = lng
      const px = cx + (lngToWorldX(lng, scale) - centerWX)
      const py = cy + (latToWorldY(pt[0], scale) - centerWY)
      if (Number.isFinite(px) && Number.isFinite(py)) {
        this.projScratch[count * 2] = px
        this.projScratch[count * 2 + 1] = py
        count++
      }
    }

    for (let i = 0; i <= endIdx && i < dense.length; i++) pushPt(dense[i])
    if (extraTip) pushPt(extraTip)
    return count
  }

  /** Extrude screen-space polyline into overlapping smooth neon ribbon quads. */
  public addPolyline(
    count: number,
    halfWidth: number,
    hex: string,
    alpha: number,
    coreMix: number,
  ): void {
    if (count < 2) return
    const [r, g, b] = parseHexColor(hex)
    const pts = this.projScratch
    this.ensureCapacity((count - 1) * 6)
    const d = this.data
    let v = this.vertCount

    const push = (x: number, y: number, side: number) => {
      const o = v * FLOATS_PER_VERT
      d[o] = x
      d[o + 1] = y
      d[o + 2] = side
      d[o + 3] = 0
      d[o + 4] = r
      d[o + 5] = g
      d[o + 6] = b
      d[o + 7] = alpha
      d[o + 8] = coreMix
      v++
    }

    const cap = halfWidth * 0.24
    for (let i = 0; i < count - 1; i++) {
      const x0 = pts[i * 2]
      const y0 = pts[i * 2 + 1]
      const x1 = pts[(i + 1) * 2]
      const y1 = pts[(i + 1) * 2 + 1]
      const dx = x1 - x0
      const dy = y1 - y0
      const len = Math.hypot(dx, dy)
      if (len < 0.08) continue

      const ux = dx / len
      const uy = dy / len
      const nx = -uy * halfWidth
      const ny = ux * halfWidth
      // Slight tangent overlap prevents hairline cracks at sharp highway hairpin turns
      const ax = x0 - ux * cap
      const ay = y0 - uy * cap
      const bx = x1 + ux * cap
      const by = y1 + uy * cap

      push(ax + nx, ay + ny, 1)
      push(ax - nx, ay - ny, -1)
      push(bx + nx, by + ny, 1)
      push(ax - nx, ay - ny, -1)
      push(bx - nx, by - ny, -1)
      push(bx + nx, by + ny, 1)
    }
    this.vertCount = v
  }

  /** Add a circular radial glowing dot so sub-6px hidden city commutes shimmer on black outro. */
  public addGlowingDot(x: number, y: number, radius: number, hex: string, alpha: number): void {
    const [r, g, b] = parseHexColor(hex)
    this.ensureCapacity(6)
    const d = this.data
    let v = this.vertCount
    const push = (px: number, py: number, ux: number, uy: number) => {
      const o = v * FLOATS_PER_VERT
      d[o] = px
      d[o + 1] = py
      d[o + 2] = ux
      d[o + 3] = uy
      d[o + 4] = r
      d[o + 5] = g
      d[o + 6] = b
      d[o + 7] = alpha
      d[o + 8] = 0.45
      v++
    }
    push(x - radius, y - radius, -1, -1)
    push(x + radius, y - radius, 1, -1)
    push(x - radius, y + radius, -1, 1)
    push(x + radius, y - radius, 1, -1)
    push(x + radius, y + radius, 1, 1)
    push(x - radius, y + radius, -1, 1)
    this.vertCount = v
  }

  /** Populate all hidden, completed, and active leg ribbons + return visited cities, tourist spots & tip info. */
  public populateTimeline(
    legs: CompiledLeg[],
    hiddenLegs: CompiledLeg[],
    activeIdx: number,
    easedProgress: number,
    isFinished: boolean,
    finaleAlpha: number,
    camLng: number,
    scale: number,
    cx: number,
    cy: number,
    centerWX: number,
    centerWY: number,
  ): {
    visited: Map<string, { coord: LatLngTuple; weight: number }>
    spots: TouristSpot[]
    activeTip: { tx: number; ty: number; heading: number; leg: CompiledLeg } | null
  } {
    this.reset()
    const visited = new Map<string, { coord: LatLngTuple; weight: number }>()
    const spotsMap = new Map<string, TouristSpot>()
    const addCity = (name: string | undefined, coord: LatLngTuple, weight: number) => {
      if (!name || name.includes('°')) return
      const existing = visited.get(name)
      if (existing) existing.weight += weight
      else visited.set(name, { coord, weight })
    }
    const completedCount = isFinished ? legs.length : Math.max(0, activeIdx)

    if (isFinished && finaleAlpha > 0 && hiddenLegs.length > 0) {
      const a = Math.min(1, Math.max(0, finaleAlpha))
      for (let i = 0; i < hiddenLegs.length; i++) {
        const leg = hiddenLegs[i]
        if (leg.dense.length < 2) continue
        const c = this.projectSlice(
          leg.dense,
          leg.dense.length - 1,
          null,
          camLng,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
        )
        const col = leg.color === '#64748b' ? '#38bdf8' : leg.color
        if (c >= 2) {
          const sx = this.projScratch[0]
          const sy = this.projScratch[1]
          const ex = this.projScratch[(c - 1) * 2]
          const ey = this.projScratch[(c - 1) * 2 + 1]
          if (Math.hypot(ex - sx, ey - sy) < 6) this.addGlowingDot(sx, sy, 3.4, col, 0.72 * a)
          else this.addPolyline(c, 5.2, col, 0.85 * a, 0.25)
        }
        if (leg.km >= 15) addCity(leg.cityEnd, leg.dense[leg.dense.length - 1], 1)
      }
    }

    for (let i = 0; i < completedCount; i++) {
      const leg = legs[i]
      if (leg.dense.length < 2) continue
      const c = this.projectSlice(
        leg.dense,
        leg.dense.length - 1,
        null,
        camLng,
        scale,
        cx,
        cy,
        centerWX,
        centerWY,
      )
      this.addPolyline(c, 6.2, leg.color, 0.84, 0.3)
      const w = leg.mode === 'FLYING' ? 5 : Math.min(4, 1 + leg.km / 100)
      addCity(leg.cityStart, leg.dense[0], w)
      addCity(leg.cityEnd, leg.dense[leg.dense.length - 1], w + 0.5)
      if (leg.spot && !spotsMap.has(leg.spot.name)) spotsMap.set(leg.spot.name, leg.spot)
    }

    let activeTip: { tx: number; ty: number; heading: number; leg: CompiledLeg } | null = null
    if (!isFinished && activeIdx >= 0 && activeIdx < legs.length) {
      const leg = legs[activeIdx]
      if (leg.dense.length >= 2) {
        const { lastFullIdx, tip } = sampleAtProgress(leg.dense, leg.cum, leg.geoLen, easedProgress)
        const c = this.projectSlice(
          leg.dense,
          lastFullIdx,
          tip,
          camLng,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
        )
        this.addPolyline(c, 9.2, leg.color, 0.98, 0.92)
        if (c > 0) {
          const pts = this.projScratch
          const tx = pts[(c - 1) * 2]
          const ty = pts[(c - 1) * 2 + 1]
          let heading = 0
          for (let back = c - 2; back >= 0; back--) {
            const dx = tx - pts[back * 2]
            const dy = ty - pts[back * 2 + 1]
            if (dx * dx + dy * dy > 4) {
              heading = Math.atan2(dy, dx)
              break
            }
          }
          activeTip = { tx, ty, heading, leg }
        }
        addCity(leg.cityStart, leg.dense[0], 6)
        if (easedProgress > 0.72) {
          addCity(leg.cityEnd, leg.dense[leg.dense.length - 1], 8)
          if (leg.spot && !spotsMap.has(leg.spot.name)) spotsMap.set(leg.spot.name, leg.spot)
        }
      }
    }

    return { visited, spots: Array.from(spotsMap.values()), activeTip }
  }

  /** Upload dirty vertex slice and render all batched ribbons in 1 GPU draw call. */
  public flush(prog: WebGLProgram, uRes: WebGLUniformLocation | null, w: number, h: number): void {
    if (this.vertCount === 0) return
    const gl = this.gl
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2 API method, not a React hook
    gl.useProgram(prog)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data.subarray(0, this.vertCount * FLOATS_PER_VERT))
    gl.uniform2f(uRes, w, h)
    gl.drawArrays(gl.TRIANGLES, 0, this.vertCount)
  }

  public dispose(): void {
    this.gl.deleteBuffer(this.vbo)
    this.gl.deleteVertexArray(this.vao)
  }
}
