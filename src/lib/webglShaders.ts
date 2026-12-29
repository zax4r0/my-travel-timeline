/**
 * WebGL2 GLSL ES 3.00 shaders for 120 FPS / 2K hardware-accelerated rendering:
 *  1. Textured Quad shader (GPU bilinear satellite/dark/labels tiles + 2D overlay composite)
 *  2. Solid Quad shader (ocean radial gradient & pure-black outro backdrop)
 *  3. Analytical Neon Ribbon shader (renders multi-layer Gaussian glow + bright core in 1 GPU draw call)
 */

export const QUAD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_unitPos;
uniform vec4 u_rect;   // (x, y, w, h) in CSS pixels
uniform vec4 u_uvRect; // (u0, v0, uW, vH) in [0..1]
uniform vec2 u_res;    // (cssW, cssH)
out vec2 v_uv;
void main() {
  vec2 px = u_rect.xy + a_unitPos * u_rect.zw;
  vec2 ndc = (px / u_res) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  v_uv = u_uvRect.xy + a_unitPos * u_uvRect.zw;
}
`

export const TILE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform float u_warmTint;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  // Optional warm cinematic satellite grading directly in shader (zero extra pass)
  if (u_warmTint > 0.0) {
    c.rgb = mix(c.rgb, vec3(0.07, 0.055, 0.04), u_warmTint);
  }
  outColor = vec4(c.rgb, c.a * u_alpha);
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

/**
 * Analytical GPU Neon Ribbon Shader:
 * Draws smooth anti-aliased outer neon glow, mid halo, and crisp core in ONE GPU pass.
 * Per-vertex layout: (x, y, side [-1..1], r, g, b, alpha, coreMix)
 */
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
  // 3-tier analytical Gaussian profile matching the neon multi-pass look at 10x speed
  float outerGlow = exp(-d * d * 4.2) * 0.24;
  float midHalo = exp(-d * d * 18.0) * 0.46;
  float coreLine = smoothstep(0.24, 0.05, d) * 0.96;

  float intensity = clamp(outerGlow + midHalo + coreLine, 0.0, 1.0);
  vec3 rgb = mix(v_color.rgb, vec3(1.0), coreLine * v_core);
  float alpha = intensity * v_color.a;
  if (alpha < 0.004) discard;
  outColor = vec4(rgb * alpha, alpha); // premultiplied output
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
