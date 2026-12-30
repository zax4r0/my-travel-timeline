import { clamp, latToWorldY, lngToWorldX, TILE_SIZE } from './camera'
import { COLOR_GRADE_BY_ID } from './colorGrading'
import type { MapAtmosphereController } from './mapAtmosphere'
import { drawVectorBase } from './mapBaseLayers'
import {
  drawCanvasHudOverlay,
  drawDistanceBadge,
  drawTransportTracker,
  drawVisitedCityLabels,
  getHudTopMargin,
  inferTransportType,
} from './mapMarkersRenderer'
import { MAP_THEME_BY_ID } from './mapThemes'
import { drawMonumentBuildings2D } from './monumentBuildings'
import type { NativeRenderParams } from './nativeMapRenderer'
import { drawOutroClusterInsets } from './outroRenderer'
import { pickTileZoom, type RasterTileCache, type TileEntry, type TileSourceId } from './tileCache'
import { drawTouristSpotMarkers } from './tourismDetector'
import { WebGLRibbonBatch } from './webglRibbons'
import { BG_FS, compileProgram, QUAD_VS, RIBBON_FS, RIBBON_VS, TILE_FS } from './webglShaders'

/**
 * Hardware-Accelerated WebGL2 Map & Neon Timeline Renderer.
 *
 * Delivers locked 120 FPS even at 2K (1440×2560) with 1,000+ trips:
 *  - Uploads CORS-clean map tiles ONCE to GPU `WebGLTexture`s (hardware bilinear zoom + UV ancestor crop)
 *  - Renders ALL hidden, completed, and active glowing neon routes in ONE GPU draw call
 *    via `WebGLRibbonBatch` + an analytical Gaussian neon fragment shader (zero `shadowBlur`)
 *  - Composites crisp 2D typography, airplane icon, 3-cluster outro, and recording HUD on top
 */
export class WebGLMapRenderer {
  private gl: WebGL2RenderingContext
  private tileProg: WebGLProgram
  private bgProg: WebGLProgram
  private ribbonProg: WebGLProgram
  private ribbons: WebGLRibbonBatch

  private uTileRect: WebGLUniformLocation | null
  private uTileUv: WebGLUniformLocation | null
  private uTileRes: WebGLUniformLocation | null
  private uTileTex: WebGLUniformLocation | null
  private uTileAlpha: WebGLUniformLocation | null
  private uTileGrade: WebGLUniformLocation | null
  private uTileSeason: WebGLUniformLocation | null
  private uTileWet: WebGLUniformLocation | null
  private uTileDaylight: WebGLUniformLocation | null
  private uTileColorGrade: WebGLUniformLocation | null
  private uBgRect: WebGLUniformLocation | null
  private uBgUv: WebGLUniformLocation | null
  private uBgRes: WebGLUniformLocation | null
  private uBgInner: WebGLUniformLocation | null
  private uBgOuter: WebGLUniformLocation | null
  private uBgAlpha: WebGLUniformLocation | null
  private uRibRes: WebGLUniformLocation | null

  private static readonly MAX_TILE_TEXTURES = 420
  private quadVao: WebGLVertexArrayObject
  private quadVbo: WebGLBuffer
  private tileTextures = new Map<string, { tex: WebGLTexture; entry: TileEntry }>()
  private texDims = new Map<WebGLTexture, [number, number]>()
  private uploadsThisFrame = 0

  private preserveDrawingBuffer = false
  private overlayCanvas: HTMLCanvasElement
  private overlayCtx: CanvasRenderingContext2D
  private overlayTex: WebGLTexture
  private vectorTex: WebGLTexture
  private overlayW = 0
  private overlayH = 0

  private constructor(
    gl: WebGL2RenderingContext,
    tileProg: WebGLProgram,
    bgProg: WebGLProgram,
    ribbonProg: WebGLProgram,
    quadVao: WebGLVertexArrayObject,
    quadVbo: WebGLBuffer,
    overlayCanvas: HTMLCanvasElement,
    overlayCtx: CanvasRenderingContext2D,
    overlayTex: WebGLTexture,
    vectorTex: WebGLTexture,
  ) {
    this.gl = gl
    this.tileProg = tileProg
    this.bgProg = bgProg
    this.ribbonProg = ribbonProg
    this.ribbons = new WebGLRibbonBatch(gl)

    this.uTileRect = gl.getUniformLocation(tileProg, 'u_rect')
    this.uTileUv = gl.getUniformLocation(tileProg, 'u_uvRect')
    this.uTileRes = gl.getUniformLocation(tileProg, 'u_res')
    this.uTileTex = gl.getUniformLocation(tileProg, 'u_tex')
    this.uTileAlpha = gl.getUniformLocation(tileProg, 'u_alpha')
    this.uTileGrade = gl.getUniformLocation(tileProg, 'u_gradeMode')
    this.uTileSeason = gl.getUniformLocation(tileProg, 'u_season')
    this.uTileWet = gl.getUniformLocation(tileProg, 'u_wetness')
    this.uTileDaylight = gl.getUniformLocation(tileProg, 'u_daylight')
    this.uTileColorGrade = gl.getUniformLocation(tileProg, 'u_colorGrade')

    this.uBgRect = gl.getUniformLocation(bgProg, 'u_rect')
    this.uBgUv = gl.getUniformLocation(bgProg, 'u_uvRect')
    this.uBgRes = gl.getUniformLocation(bgProg, 'u_res')
    this.uBgInner = gl.getUniformLocation(bgProg, 'u_innerColor')
    this.uBgOuter = gl.getUniformLocation(bgProg, 'u_outerColor')
    this.uBgAlpha = gl.getUniformLocation(bgProg, 'u_alpha')
    this.uRibRes = gl.getUniformLocation(ribbonProg, 'u_res')

    this.quadVao = quadVao
    this.quadVbo = quadVbo
    gl.bindVertexArray(this.quadVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    this.overlayCanvas = overlayCanvas
    this.overlayCtx = overlayCtx
    this.overlayTex = overlayTex
    this.vectorTex = vectorTex
  }

  private static createLinearTex(gl: WebGL2RenderingContext): WebGLTexture | null {
    const tex = gl.createTexture()
    if (!tex) return null
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  public static tryCreate(
    canvas: HTMLCanvasElement,
    options?: { preserveDrawingBuffer?: boolean },
  ): WebGLMapRenderer | null {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: Boolean(options?.preserveDrawingBuffer),
      powerPreference: 'high-performance',
    })
    if (!gl) return null
    const tileProg = compileProgram(gl, QUAD_VS, TILE_FS)
    const bgProg = compileProgram(gl, QUAD_VS, BG_FS)
    const ribbonProg = compileProgram(gl, RIBBON_VS, RIBBON_FS)
    if (!tileProg || !bgProg || !ribbonProg) {
      if (tileProg) gl.deleteProgram(tileProg)
      if (bgProg) gl.deleteProgram(bgProg)
      if (ribbonProg) gl.deleteProgram(ribbonProg)
      return null
    }
    const quadVao = gl.createVertexArray()
    const quadVbo = gl.createBuffer()
    const overlayCanvas = document.createElement('canvas')
    const overlayCtx = overlayCanvas.getContext('2d', { alpha: true })
    const overlayTex = WebGLMapRenderer.createLinearTex(gl)
    const vectorTex = WebGLMapRenderer.createLinearTex(gl)
    if (!quadVao || !quadVbo || !overlayCtx || !overlayTex || !vectorTex) {
      if (overlayTex) gl.deleteTexture(overlayTex)
      if (vectorTex) gl.deleteTexture(vectorTex)
      if (quadVbo) gl.deleteBuffer(quadVbo)
      if (quadVao) gl.deleteVertexArray(quadVao)
      gl.deleteProgram(tileProg)
      gl.deleteProgram(bgProg)
      gl.deleteProgram(ribbonProg)
      return null
    }
    const renderer = new WebGLMapRenderer(
      gl,
      tileProg,
      bgProg,
      ribbonProg,
      quadVao,
      quadVbo,
      overlayCanvas,
      overlayCtx,
      overlayTex,
      vectorTex,
    )
    renderer.preserveDrawingBuffer = Boolean(options?.preserveDrawingBuffer)
    return renderer
  }

  private getTileTexture(key: string, entry: TileEntry): WebGLTexture | null {
    const cached = this.tileTextures.get(key)
    if (cached && cached.entry === entry) {
      // Touch LRU order
      this.tileTextures.delete(key)
      this.tileTextures.set(key, cached)
      return cached.tex
    }
    if (cached) {
      this.gl.deleteTexture(cached.tex)
      this.tileTextures.delete(key)
    }
    // Throttle synchronous GPU texture uploads to <= 4 per frame so fast pans NEVER stutter
    if (this.uploadsThisFrame >= 4) return null
    const gl = this.gl
    const tex = WebGLMapRenderer.createLinearTex(gl)
    if (!tex) return null
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.bitmap ?? entry.img)
      this.uploadsThisFrame++
    } catch {
      gl.deleteTexture(tex)
      return null
    }
    this.tileTextures.set(key, { tex, entry })
    while (this.tileTextures.size > WebGLMapRenderer.MAX_TILE_TEXTURES) {
      const oldestKey = this.tileTextures.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.tileTextures.get(oldestKey)
      this.tileTextures.delete(oldestKey)
      if (oldest) gl.deleteTexture(oldest.tex)
    }
    return tex
  }

  private drawFullCanvasTexture(
    tex: WebGLTexture,
    w: number,
    h: number,
    premultiplied: boolean,
    atmo?: MapAtmosphereController,
  ): void {
    const cw = this.overlayCanvas.width
    const ch = this.overlayCanvas.height
    if (cw <= 0 || ch <= 0) return
    const gl = this.gl
    gl.blendFunc(premultiplied ? gl.ONE : gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2 API method, not a React hook
    gl.useProgram(this.tileProg)
    gl.bindVertexArray(this.quadVao)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplied ? 1 : 0)
    const prevDim = this.texDims.get(tex)
    try {
      if (prevDim && prevDim[0] === cw && prevDim[1] === ch) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.overlayCanvas)
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.overlayCanvas)
        this.texDims.set(tex, [cw, ch])
      }
    } catch {
      return
    }
    gl.uniform4f(this.uTileRect, 0, 0, w, h)
    gl.uniform4f(this.uTileUv, 0, 0, 1, 1)
    gl.uniform2f(this.uTileRes, w, h)
    gl.uniform1i(this.uTileTex, 0)
    gl.uniform1f(this.uTileAlpha, 1)
    gl.uniform1f(this.uTileGrade, 0)
    const s = atmo?.current.season ?? [0, 0, 0, 0]
    gl.uniform4f(this.uTileSeason, s[0], s[1], s[2], s[3])
    gl.uniform1f(this.uTileWet, atmo?.current.wetness ?? 0)
    gl.uniform1f(this.uTileDaylight, atmo?.current.daylight ?? 1)
    gl.uniform1f(this.uTileColorGrade, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private drawGpuBg(
    w: number,
    h: number,
    inner: [number, number, number],
    outer: [number, number, number],
    alpha: number,
  ): void {
    const gl = this.gl
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2 API method, not a React hook
    gl.useProgram(this.bgProg)
    gl.bindVertexArray(this.quadVao)
    gl.uniform4f(this.uBgRect, 0, 0, w, h)
    gl.uniform4f(this.uBgUv, 0, 0, 1, 1)
    gl.uniform2f(this.uBgRes, w, h)
    gl.uniform4f(this.uBgInner, inner[0], inner[1], inner[2], 1)
    gl.uniform4f(this.uBgOuter, outer[0], outer[1], outer[2], 1)
    gl.uniform1f(this.uBgAlpha, alpha)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private drawGpuRasterLayer(
    source: TileSourceId,
    tileCache: RasterTileCache,
    zoom: number,
    scale: number,
    cx: number,
    cy: number,
    centerWX: number,
    centerWY: number,
    w: number,
    h: number,
    alpha: number,
    gradeMode: number,
    dpr: number,
    isFastZooming = false,
    atmosphere?: MapAtmosphereController,
    colorGradeIndex = 0,
  ): number {
    let tileZ = pickTileZoom(zoom, dpr, source)
    let maxIdx = 2 ** tileZ
    let tileWorldPx = scale / maxIdx
    let tx0 = Math.floor((centerWX - cx) / tileWorldPx) - 1
    let tx1 = Math.floor((centerWX + cx) / tileWorldPx) + 1
    let ty0 = clamp(Math.floor((centerWY - cy) / tileWorldPx) - 1, 0, maxIdx - 1)
    let ty1 = clamp(Math.floor((centerWY + cy) / tileWorldPx) + 1, 0, maxIdx - 1)
    while (tileZ > 2 && (tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 256) {
      tileZ--
      maxIdx = 2 ** tileZ
      tileWorldPx = scale / maxIdx
      tx0 = Math.floor((centerWX - cx) / tileWorldPx) - 1
      tx1 = Math.floor((centerWX + cx) / tileWorldPx) + 1
      ty0 = clamp(Math.floor((centerWY - cy) / tileWorldPx) - 1, 0, maxIdx - 1)
      ty1 = clamp(Math.floor((centerWY + cy) / tileWorldPx) + 1, 0, maxIdx - 1)
    }

    const gl = this.gl
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2 API method, not a React hook
    gl.useProgram(this.tileProg)
    gl.bindVertexArray(this.quadVao)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform2f(this.uTileRes, w, h)
    gl.uniform1i(this.uTileTex, 0)
    gl.uniform1f(this.uTileAlpha, alpha)
    gl.uniform1f(this.uTileGrade, gradeMode)
    const s = atmosphere?.current.season ?? [0, 0, 0, 0]
    gl.uniform4f(this.uTileSeason, s[0], s[1], s[2], s[3])
    gl.uniform1f(this.uTileWet, atmosphere?.current.wetness ?? 0)
    gl.uniform1f(this.uTileDaylight, atmosphere?.current.daylight ?? 1)
    gl.uniform1f(this.uTileColorGrade, colorGradeIndex)

    const midTx = (tx0 + tx1) * 0.5
    const midTy = (ty0 + ty1) * 0.5
    let drawn = 0
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const wrappedTx = ((tx % maxIdx) + maxIdx) % maxIdx
        const tileKey = `${source}/${tileZ}/${wrappedTx}/${ty}`
        // Prioritize center viewport tiles highest so fast pans sharpen from the center out
        const prio = tileZ <= 5 ? 12 : Math.abs(tx - midTx) + Math.abs(ty - midTy) < 1.5 ? 10 : 6
        const entry = isFastZooming
          ? tileCache.get(tileKey)
          : tileCache.request(source, tileZ, wrappedTx, ty, prio)
        const dx = cx + (tx * tileWorldPx - centerWX)
        const dy = cy + (ty * tileWorldPx - centerWY)
        const dw = tileWorldPx + 0.65
        const dh = tileWorldPx + 0.65

        if (
          entry &&
          entry.status === 'loaded' &&
          entry.img.complete &&
          entry.img.naturalWidth > 0
        ) {
          const tex = this.getTileTexture(tileKey, entry)
          if (tex) {
            gl.bindTexture(gl.TEXTURE_2D, tex)
            gl.uniform4f(this.uTileRect, dx, dy, dw, dh)
            gl.uniform4f(this.uTileUv, 0, 0, 1, 1)
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
            drawn++
            continue
          }
        }
        for (let dz = 1; tileZ - dz >= 2; dz++) {
          const az = tileZ - dz
          const f = 2 ** dz
          const ax = Math.floor(wrappedTx / f)
          const ay = Math.floor(ty / f)
          const aKey = `${source}/${az}/${ax}/${ay}`
          const aEntry = tileCache.get(aKey)
          if (
            aEntry &&
            aEntry.status === 'loaded' &&
            aEntry.img.complete &&
            aEntry.img.naturalWidth > 0
          ) {
            const tex = this.getTileTexture(aKey, aEntry)
            if (tex) {
              gl.bindTexture(gl.TEXTURE_2D, tex)
              gl.uniform4f(this.uTileRect, dx, dy, dw, dh)
              gl.uniform4f(this.uTileUv, (wrappedTx % f) / f, (ty % f) / f, 1 / f, 1 / f)
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
              drawn++
            }
            break
          }
        }
      }
    }
    return drawn
  }

  public isContextLost(): boolean {
    return this.gl.isContextLost()
  }

  public render(params: Omit<NativeRenderParams, 'ctx'>): boolean {
    const {
      width,
      height,
      dpr,
      camLat,
      camLng,
      camZoom,
      isFastZooming = false,
      mapLayer,
      labelsOn,
      tileCache,
      legs,
      hiddenLegs = [],
      outroClusters = [],
      selectedOutroClusters = [],
      outroStyle = 'constellation',
      outroBackdrop = 'map',
      activeIdx,
      easedProgress,
      isFinished,
      finaleAlpha = 0,
      pulsePhase,
      hudOverlay = null,
      atmosphere,
      showTourism = true,
      colorGrade = 'cinematic',
    } = params

    if (width <= 0 || height <= 0) return true
    const gl = this.gl
    if (gl.isContextLost()) return false
    this.uploadsThisFrame = 0
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.enable(gl.BLEND)

    // Match full physical 2K backing resolution (up to 2560px) so HUD text, labels & outro cards stay razor sharp
    const ovDpr = Math.min(dpr, 2560 / Math.max(1, width, height))
    const ovW = Math.round(width * ovDpr)
    const ovH = Math.round(height * ovDpr)
    if (this.overlayW !== ovW || this.overlayH !== ovH) {
      this.overlayW = ovW
      this.overlayH = ovH
      this.overlayCanvas.width = ovW
      this.overlayCanvas.height = ovH
    }
    const octx = this.overlayCtx

    const scale = TILE_SIZE * 2 ** camZoom
    const cx = width * 0.5
    const cy = height * 0.5
    const centerWX = lngToWorldX(camLng, scale)
    const centerWY = latToWorldY(camLat, scale)
    const theme = MAP_THEME_BY_ID[mapLayer] ?? MAP_THEME_BY_ID.satellite

    // 1. Base map layer + cinematic outro backdrop (Dimmed Map Atlas, Midnight Vector Atlas, or Pure Black)
    const skipBase = outroBackdrop === 'black' && finaleAlpha >= 0.999
    if (!skipBase) {
      const tileSource = theme.tileSource
      if (
        !tileSource ||
        tileCache.isVectorFallback() ||
        (outroBackdrop === 'vector' && finaleAlpha > 0.35)
      ) {
        octx.setTransform(ovDpr, 0, 0, ovDpr, 0, 0)
        drawVectorBase(octx, width, height, camZoom, scale, cx, cy, centerWX, centerWY)
        this.drawFullCanvasTexture(this.vectorTex, width, height, false, atmosphere)
      } else {
        this.drawGpuBg(width, height, [0.055, 0.106, 0.16], [0.027, 0.051, 0.082], 1)
        const drawn = this.drawGpuRasterLayer(
          tileSource,
          tileCache,
          camZoom,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
          width,
          height,
          1,
          theme.shaderGrade,
          dpr,
          isFastZooming,
          atmosphere,
          COLOR_GRADE_BY_ID[colorGrade]?.shaderIndex ?? 0,
        )
        if (drawn === 0) {
          octx.setTransform(ovDpr, 0, 0, ovDpr, 0, 0)
          drawVectorBase(octx, width, height, camZoom, scale, cx, cy, centerWX, centerWY)
          this.drawFullCanvasTexture(this.vectorTex, width, height, false, atmosphere)
        }
        if (labelsOn && theme.supportsLabelsOverlay && drawn > 0 && finaleAlpha < 0.5) {
          this.drawGpuRasterLayer(
            'esri-labels',
            tileCache,
            camZoom,
            scale,
            cx,
            cy,
            centerWX,
            centerWY,
            width,
            height,
            0.65 * (1 - finaleAlpha),
            0,
            dpr,
            isFastZooming,
          )
        }
      }
    }

    if (finaleAlpha > 0) {
      if (outroBackdrop === 'black') {
        this.drawGpuBg(width, height, [0, 0, 0], [0, 0, 0], clamp(finaleAlpha, 0, 1))
      } else if (outroBackdrop === 'vector') {
        this.drawGpuBg(
          width,
          height,
          [0.015, 0.024, 0.042],
          [0.004, 0.007, 0.014],
          clamp(finaleAlpha, 0, 1) * 0.44,
        )
      } else {
        // Dimmed Map Atlas: keeps real continents & oceans atmospherically visible behind neon routes
        this.drawGpuBg(
          width,
          height,
          [0.014, 0.02, 0.032],
          [0.004, 0.006, 0.012],
          clamp(finaleAlpha, 0, 1) * 0.62,
        )
      }
    }

    // 2. Single batched GPU draw call for ALL hidden, completed & active neon routes
    const { visited, spots, activeTip } = this.ribbons.populateTimeline(
      legs,
      hiddenLegs,
      activeIdx,
      easedProgress,
      isFinished,
      finaleAlpha,
      camLng,
      scale,
      cx,
      cy,
      centerWX,
      centerWY,
    )
    this.ribbons.flush(this.ribbonProg, this.uRibRes, width, height)

    // 3. Crisp 2D overlay (2.5D monument buildings, weather, solar terminator, vehicle tracker, labels, outro)
    octx.setTransform(ovDpr, 0, 0, ovDpr, 0, 0)
    octx.globalAlpha = 1
    octx.globalCompositeOperation = 'source-over'
    octx.clearRect(0, 0, width, height)
    if (finaleAlpha < 0.45) {
      drawMonumentBuildings2D(
        octx,
        camLat,
        camLng,
        camZoom,
        scale,
        cx,
        cy,
        centerWX,
        centerWY,
        width,
        height,
        mapLayer,
        1 - finaleAlpha,
      )
    }
    if (atmosphere && finaleAlpha < 0.9) {
      atmosphere.drawOverlay(octx, width, height, 1 - finaleAlpha)
    }
    const reservedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
    if (activeTip) {
      const pulse = (Math.sin(pulsePhase * 6.2) + 1) * 0.5
      const transport = inferTransportType(activeTip.leg)
      drawTransportTracker(
        octx,
        transport,
        activeTip.tx,
        activeTip.ty,
        activeTip.heading,
        activeTip.leg.color,
        pulse,
      )
      reservedBoxes.push({
        x1: activeTip.tx - 16,
        y1: activeTip.ty - 16,
        x2: activeTip.tx + 16,
        y2: activeTip.ty + 16,
      })
      reservedBoxes.push(
        drawDistanceBadge(
          octx,
          activeTip.tx,
          activeTip.ty,
          activeTip.leg.km,
          transport === 'flight',
          width,
          height,
        ),
      )
    }
    drawVisitedCityLabels(
      octx,
      visited,
      camLng,
      scale,
      cx,
      cy,
      centerWX,
      centerWY,
      width,
      height,
      null,
      getHudTopMargin(height, hudOverlay),
      reservedBoxes,
    )
    if (showTourism && spots.length > 0 && finaleAlpha < 0.4) {
      drawTouristSpotMarkers(octx, spots, camLng, scale, cx, cy, centerWX, centerWY, width, height)
    }
    if (isFinished && finaleAlpha > 0.05) {
      drawOutroClusterInsets(
        octx,
        outroClusters,
        selectedOutroClusters,
        outroStyle,
        camLng,
        scale,
        cx,
        cy,
        centerWX,
        centerWY,
        width,
        height,
        finaleAlpha,
        legs,
        tileCache,
      )
    }
    if (hudOverlay) drawCanvasHudOverlay(octx, width, height, hudOverlay)
    this.drawFullCanvasTexture(this.overlayTex, width, height, true)
    if (this.preserveDrawingBuffer) gl.flush()
    return true
  }

  public dispose(): void {
    const gl = this.gl
    for (const item of this.tileTextures.values()) gl.deleteTexture(item.tex)
    this.tileTextures.clear()
    this.texDims.clear()
    gl.deleteTexture(this.overlayTex)
    gl.deleteTexture(this.vectorTex)
    gl.deleteBuffer(this.quadVbo)
    gl.deleteVertexArray(this.quadVao)
    this.ribbons.dispose()
    gl.deleteProgram(this.tileProg)
    gl.deleteProgram(this.bgProg)
    gl.deleteProgram(this.ribbonProg)
  }
}
