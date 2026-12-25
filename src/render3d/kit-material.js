/**
 * @module render3d/kit-material
 * Kit design painted in 3D. Instead of a texture, the shirt and shorts colours are computed per
 * pixel from the garment's own rest-pose position (metres: x to the player's left, y up, z out of
 * the chest), so every stripe has a sharp edge at any distance, nothing depends on UV seams and
 * two kits cost no texture memory. Only the number on the back is a (small) canvas.
 *
 * Shirt: side panels, a raglan stripe from the collar to the armpit, a sleeve cuff, a tonal
 * diagonal pattern at the hem, chest mark, back number. Shorts: side stripe, hem band.
 * Both get a soft cloth fold relief.
 */
import * as THREE from 'three';

/** Back number under a short name, white on transparent. */
function numberTexture(number, name) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 320;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 58px "Arial Narrow", Arial, sans-serif';
  ctx.fillText(name, 128, 40, 236);
  ctx.font = '900 250px "Arial Black", Arial, sans-serif';
  ctx.fillText(String(number), 128, 200, 230);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

const COMMON = /* glsl */`
varying vec3 vKitP;
varying vec3 vKitN;
uniform vec3 kitBase;
uniform vec3 kitAccent;
float kitAA(float d) { float w = max(fwidth(d), 1e-5); return clamp(0.5 - d / w, 0.0, 1.0); }
float kitSeg(vec2 p, vec2 a, vec2 b) { vec2 v = b - a; float t = clamp(dot(p - a, v) / dot(v, v), 0.0, 1.0); return length(p - a - v * t); }
// Soft folds: a few crossed waves, stronger where cloth gathers.
float kitFold(vec3 p) {
  float gather = smoothstep(1.3, 1.12, p.y) + 0.5 * smoothstep(0.1, 0.2, abs(p.x));
  float a = p.x * 38.0 + p.z * 21.0;
  float f = sin(a + sin(p.y * 26.0 + p.z * 9.0) * 1.7) * 0.5 + sin(p.y * 47.0 - p.x * 23.0 * sign(p.x) + sin(a * 0.6)) * 0.5;
  return f * (0.35 + gather) * 0.0011;
}
vec3 kitBump(vec3 n, vec3 viewPos, float h) {
  vec3 sx = dFdx(viewPos), sy = dFdy(viewPos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - g);
}
`;

const SHIRT = /* glsl */`
uniform sampler2D kitNumber;
vec3 kitColour(vec3 p) {
  float ax = abs(p.x);
  float back = step(p.z, 0.02);
  // Side panels: a wedge around the flank, widening to the hem.
  float ang = atan(p.z - 0.03, max(ax, 1e-4));
  float panel = kitAA(abs(ang) - mix(0.62, 0.34, smoothstep(1.11, 1.36, p.y))) * step(p.y, 1.40) * step(ax, 0.2);
  float edge = kitAA(abs(abs(ang) - mix(0.72, 0.44, smoothstep(1.11, 1.36, p.y))) - 0.022) * step(p.y, 1.38) * step(ax, 0.2);
  // Raglan stripe, collar to armpit, front and back.
  vec2 q = vec2(ax, p.y);
  float raglan = kitAA(kitSeg(q, vec2(0.075, 1.56), vec2(0.205, 1.385)) - 0.0065);
  // Cuff at the sleeve end (measured along the arm).
  float along = dot(q - vec2(0.17, 1.47), normalize(vec2(0.83, -0.56)));
  float cuff = kitAA(abs(along - 0.150) - 0.007) * step(0.2, ax);
  float t = max(max(panel, raglan), cuff);
  // Tonal diagonal pattern fading up from the hem.
  float d = abs(fract((ax * 0.9 + p.y) * 26.0) - 0.5) - 0.24;
  float tone = kitAA(d / 26.0) * smoothstep(1.30, 1.12, p.y) * 0.16;
  vec3 c = mix(kitBase * (1.0 - tone), kitAccent, t);
  c = mix(c, kitBase * 0.55, edge * 0.5 * (1.0 - t));
  // Chest mark on the player's left: three rising bars.
  vec2 m = vec2(p.x - 0.082, p.y - 1.425);
  float mark = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i) - 1.0;
    vec2 b = vec2(m.x - fi * 0.013 - m.y * 0.35, m.y - fi * 0.003);
    mark = max(mark, kitAA(max(abs(b.x) - 0.0038, abs(b.y) - 0.012 - fi * 0.004)));
  }
  c = mix(c, kitAccent, mark * (1.0 - back));
  // Number on the back (seen from behind, the player's left is on the left).
  vec2 uv = vec2(0.5 - p.x / 0.20, (p.y - 1.235) / 0.25);
  if (back > 0.5 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0)
    c = mix(c, kitAccent, texture2D(kitNumber, uv).a * (1.0 - t));
  return c;
}
`;

const SHORTS = /* glsl */`
vec3 kitColour(vec3 p) {
  float ax = abs(p.x);
  float ang = atan(p.z - 0.02, max(ax - 0.06, 1e-4));
  float w = 0.10 + 0.22 * smoothstep(1.0, 0.72, p.y);
  float stripe = kitAA(abs(ang) - w) * step(0.11, ax);
  float hem = kitAA(abs(p.y - 0.735) - 0.004);
  return mix(kitBase, kitAccent, max(stripe, hem * 0.8));
}
`;

/**
 * Cloth material for a garment.
 * @param {'shirt'|'shorts'} piece
 * @param {number} base cloth colour (hex)
 * @param {number} accent accent colour (hex)
 * @param {{number?:number, name?:string}} [print] back print (shirt)
 */
export function kitMaterial(piece, base, accent, print = {}) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0 });
  mat.name = `Kit-${piece}`;
  const uniforms = { kitBase: { value: new THREE.Color(base) }, kitAccent: { value: new THREE.Color(accent) } };
  if (piece === 'shirt') uniforms.kitNumber = { value: numberTexture(print.number ?? 7, print.name ?? 'RETRO') };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vKitP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKitP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON.replace('varying vec3 vKitN;\n', '')}${piece === 'shirt' ? SHIRT : SHORTS}`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb = kitColour(vKitP);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = kitBump(normal, -vViewPosition, kitFold(vKitP));');
  };
  mat.customProgramCacheKey = () => `kit-${piece}`;
  return mat;
}
