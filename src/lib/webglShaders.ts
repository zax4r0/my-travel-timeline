/**
 * WebGL2 GLSL ES 3.00 shaders for 120 FPS / 2K hardware-accelerated rendering:
 *  1. Textured Quad shader with 6 zero-overhead GPU map theme color grades
 *     (Neutral, Satellite, Strava Athletic, Relief Terrain, Sci-Fi Hologram, Midnight Blueprint)
 *  2. Solid Quad shader (ocean radial gradient & pure-black outro backdrop)
 *  3. Analytical Neon Ribbon shader (3-tier Gaussian glow + bright core in 1 GPU draw call)
 */

export const QUAD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_unitPos;
uniform vec4 u_rect;   // (x, y, w, h) in CSS pixels
uniform vec4 u_uvRect; // (u0, v0, uW, vH) in [0..1]
uniform vec2 u_res;    // (cssW, cssH)
out vec2 v_uv;
out vec2 v_px;
void main() {
  vec2 px = u_rect.xy + a_unitPos * u_rect.zw;
  vec2 ndc = (px / u_res) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  v_uv = u_uvRect.xy + a_unitPos * u_uvRect.zw;
  v_px = px;
}
`

export const TILE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_px;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform float u_gradeMode;
uniform vec4 u_season;  // (spring, summer, autumn, winter)
uniform float u_wetness;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  vec3 rgb = c.rgb;
  float luma = dot(rgb, vec3(0.299, 0.587, 0.114));

  if (u_gradeMode > 0.5 && u_gradeMode < 1.5) {
    // 1: Satellite imagery with live GPU seasonal terrain transformation!
    // Separate land & vegetation from deep blue oceans cleanly in RGB space
    float isWater = smoothstep(0.02, 0.16, rgb.b - max(rgb.r, rgb.g * 0.92));
    float isLand = 1.0 - isWater;
    float veg = clamp((rgb.g - rgb.r * 0.88) * 3.2, 0.0, 1.0) * isLand;

    // Spring: fresh lush emerald greens & bright crisp air
    vec3 springCol = rgb * vec3(0.97, 1.07, 0.97) + vec3(0.0, 0.035, 0.01) * veg;

    // Summer: sun-drenched warm golden radiance & rich coastal vibrancy
    vec3 summerCol = rgb * vec3(1.07, 1.02, 0.92) + vec3(0.025, 0.012, 0.0) * isLand;

    // Autumn: shift green foliage into warm copper, amber & golden russet while keeping seas teal
    vec3 autumnLeaf = vec3(
      clamp(rgb.r * 1.38 + rgb.g * 0.32, 0.0, 1.0),
      clamp(rgb.g * 0.84 + rgb.r * 0.14, 0.0, 1.0),
      clamp(rgb.b * 0.68, 0.0, 1.0)
    );
    vec3 autumnCol = mix(rgb * vec3(1.04, 0.96, 0.88), autumnLeaf, clamp(veg * 1.45 + isLand * 0.25, 0.0, 0.88));

    // Winter: crisp snow-dusted highlands/land + glacial cool slate tones
    float frostMask = clamp(isLand * smoothstep(0.14, 0.62, luma) * 0.78 + veg * 0.32, 0.0, 0.85);
    vec3 winterLand = mix(vec3(luma * 0.92, luma * 0.97, luma * 1.06), vec3(0.84, 0.9, 0.96), frostMask * 0.62);
    vec3 winterSea = rgb * vec3(0.82, 0.91, 1.06);
    vec3 winterCol = mix(winterSea, winterLand, isLand);

    float sTotal = u_season.x + u_season.y + u_season.z + u_season.w;
    if (sTotal > 0.001) {
      vec3 seasonal = (springCol * u_season.x + summerCol * u_season.y + autumnCol * u_season.z + winterCol * u_season.w) / sTotal;
      rgb = mix(rgb, seasonal, clamp(sTotal, 0.0, 1.0));
    }

    // Rain / storm atmospheric overcast darkening & cool slate mood
    if (u_wetness > 0.01) {
      vec3 wetTint = mix(rgb, vec3(luma * 0.72, luma * 0.8, luma * 0.92), u_wetness * 0.45);
      rgb = mix(rgb, wetTint, u_wetness);
    }

    rgb = mix(rgb, vec3(0.06, 0.05, 0.04), 0.11);
  } else if (u_gradeMode >= 1.5 && u_gradeMode < 2.5) {
    // 2: Strava athletic dark-charcoal topographic style (inverted light streets -> crisp slate)
    float inv = 1.0 - luma;
    vec3 slate = mix(vec3(0.08, 0.095, 0.12), vec3(0.24, 0.27, 0.31), smoothstep(0.08, 0.85, inv));
    // Subtle warm earth lift for roads & parks
    rgb = mix(slate, vec3(slate.r * 1.08, slate.g * 1.02, slate.b * 0.94), 0.35);
  } else if (u_gradeMode >= 2.5 && u_gradeMode < 3.5) {
    // 3: Relief terrain with atmospheric dusk depth
    rgb = mix(vec3(luma), rgb, 0.82) * vec3(0.84, 0.88, 0.92);
  } else if (u_gradeMode >= 3.5 && u_gradeMode < 4.5) {
    // 4: Sci-Fi holographic tactical cyan HUD + subtle micro-grid
    float boosted = pow(clamp(luma * 1.85, 0.0, 1.0), 1.15);
    vec3 holo = mix(vec3(0.015, 0.045, 0.075), vec3(0.08, 0.56, 0.68), boosted);
    float gx = step(0.965, fract(v_px.x / 36.0));
    float gy = step(0.965, fract(v_px.y / 36.0));
    float grid = max(gx, gy) * 0.08;
    rgb = holo + vec3(0.0, 0.55, 0.68) * grid;
  } else if (u_gradeMode >= 4.5) {
    // 5: Midnight architectural cobalt blueprint
    float boosted = pow(clamp(luma * 1.7, 0.0, 1.0), 1.1);
    rgb = mix(vec3(0.02, 0.035, 0.095), vec3(0.24, 0.42, 0.86), boosted);
  }

  outColor = vec4(rgb, c.a * u_alpha);
}
`

export const BG_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec4 u_innerColor;
uniform vec4 u_outerColor;
uniform float u_alpha;
out vec4 outColor;
void main() {
  vec2 d = (v_uv - 0.5) * 1.45;
  float t = clamp(length(d), 0.0, 1.0);
  vec3 rgb = mix(u_innerColor.rgb, u_outerColor.rgb, t);
  outColor = vec4(rgb, u_alpha);
}
`

export const RIBBON_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in float a_side;
layout(location = 2) in vec4 a_color;
layout(location = 3) in float a_core;
uniform vec2 u_res;
out float v_side;
out vec4 v_color;
out float v_core;
void main() {
  vec2 ndc = (a_pos / u_res) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  v_side = a_side;
  v_color = a_color;
  v_core = a_core;
}
`

export const RIBBON_FS = `#version 300 es
precision highp float;
in float v_side;
in vec4 v_color;
in float v_core;
out vec4 outColor;
void main() {
  float d = abs(v_side);
  float outerGlow = exp(-d * d * 4.2) * 0.24;
  float midHalo = exp(-d * d * 18.0) * 0.46;
  float coreLine = smoothstep(0.24, 0.05, d) * 0.96;

  float intensity = clamp(outerGlow + midHalo + coreLine, 0.0, 1.0);
  vec3 rgb = mix(v_color.rgb, vec3(1.0), coreLine * v_core);
  float alpha = intensity * v_color.a;
  if (alpha < 0.004) discard;
  outColor = vec4(rgb * alpha, alpha);
}
`

export function compileProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram | null {
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)
    if (!sh) return null
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh)
      return null
    }
    return sh
  }
  const vs = compile(gl.VERTEX_SHADER, vsSrc)
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc)
  if (!vs || !fs) return null
  const prog = gl.createProgram()
  if (!prog) return null
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog)
    return null
  }
  return prog
}
