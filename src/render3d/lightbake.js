/**
 * @module render3d/lightbake
 * Light baking for the court: a small radiosity solve done once at start-up.
 *
 * The court is an empty box lit by rectangular ceiling panels, so its lighting
 * can be computed instead of faked: every surface is split into patches, the
 * panels light the patches, and the light is bounced between them (this is
 * where the warm tint the maple floor throws on the lower walls and the soft
 * darkening in the corners come from). The result is gathered into one small
 * float light map per surface, used as `material.lightMap`. The static court then
 * needs no real-time lights at all; the only light left in the scene is the key
 * light that gives the players their shading and shadows.
 */
import * as THREE from 'three';

/**
 * A rectangular surface: `o` corner, `u` and `v` edge vectors, `n` unit normal
 * (into the room). uv (0,0) is at `o`.
 * @typedef {{name:string, o:number[], u:number[], v:number[], n:number[], albedo:number[], nu:number, nv:number}} Surface
 * @typedef {{x:number, y:number, z:number, w:number, d:number, power:number[]}} Panel ceiling light, facing down
 */

const at = (s, a, b) => [
  s.o[0] + s.u[0] * a + s.v[0] * b,
  s.o[1] + s.u[1] * a + s.v[1] * b,
  s.o[2] + s.u[2] * a + s.v[2] * b,
];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/** Irradiance at point p (normal n) from the panels, each sampled as a grid of small emitters. */
function direct(p, n, panels, out) {
  out[0] = out[1] = out[2] = 0;
  for (const q of panels) {
    const NX = 6, NZ = 2;
    const dA = (q.w * q.d) / (NX * NZ);
    let f = 0;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
      const dx = q.x + ((i + 0.5) / NX - 0.5) * q.w - p[0];
      const dy = q.y - p[1];
      const dz = q.z + ((j + 0.5) / NZ - 0.5) * q.d - p[2];
      const r2 = dx * dx + dy * dy + dz * dz;
      const r = Math.sqrt(r2);
      const cs = (dx * n[0] + dy * n[1] + dz * n[2]) / r;
      const cl = dy / r;
      if (cs > 0 && cl > 0) f += (cs * cl * dA) / (Math.PI * r2 + dA);
    }
    out[0] += f * q.power[0]; out[1] += f * q.power[1]; out[2] += f * q.power[2];
  }
  return out;
}

/** Add to `out` the irradiance at p (normal n) from the radiosity of every patch not on surface `self`. */
function gather(p, n, patches, self, out) {
  for (let k = 0; k < patches.length; k++) {
    const q = patches[k];
    if (q.s === self) continue;
    const dx = q.p[0] - p[0], dy = q.p[1] - p[1], dz = q.p[2] - p[2];
    const cs = dx * n[0] + dy * n[1] + dz * n[2];
    if (cs <= 0) continue;
    const cl = -(dx * q.n[0] + dy * q.n[1] + dz * q.n[2]);
    if (cl <= 0) continue;
    const r2 = dx * dx + dy * dy + dz * dz;
    // Point-to-disc form factor: stays finite next to a patch.
    const f = (cs * cl / r2) * q.A / (Math.PI * r2 + q.A);
    out[0] += f * q.B[0]; out[1] += f * q.B[1]; out[2] += f * q.B[2];
  }
  return out;
}

/**
 * Solve the lighting and return one light map per surface that asks for one.
 * @param {Surface[]} surfaces
 * @param {Panel[]} panels
 * @param {{patch?:number, bounces?:number}} [opts] patch = patch size (m)
 * @returns {{maps: Record<string, THREE.DataTexture>, average: Record<string, number[]>}}
 *   maps hold irradiance (what three.js expects of a light map); average is each surface's
 *   mean outgoing colour, used to build the environment map
 */
export function bakeLight(surfaces, panels, { patch = 0.8, bounces = 4 } = {}) {
  const patches = [];
  surfaces.forEach((s, si) => {
    const lu = len(s.u), lv = len(s.v);
    const nu = Math.max(2, Math.round(lu / patch)), nv = Math.max(2, Math.round(lv / patch));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const p = at(s, (i + 0.5) / nu, (j + 0.5) / nv);
      const E = direct(p, s.n, panels, [0, 0, 0]);
      patches.push({ s: si, p, n: s.n, A: (lu * lv) / (nu * nv), rho: s.albedo, E0: E, B: E.map((e, c) => e * s.albedo[c]) });
    }
  });
  for (let b = 0; b < bounces; b++) {
    const next = patches.map((q) => {
      const E = gather(q.p, q.n, patches, q.s, [...q.E0]);
      return E.map((e, c) => e * q.rho[c]);
    });
    next.forEach((B, k) => { patches[k].B = B; });
  }

  const maps = {}, average = {};
  surfaces.forEach((s, si) => {
    const mine = patches.filter((q) => q.s === si);
    average[s.name] = [0, 1, 2].map((c) => mine.reduce((a, q) => a + q.B[c], 0) / mine.length);
    if (!s.nu) return;
    const data = new Uint16Array(s.nu * s.nv * 4);
    const E = [0, 0, 0];
    for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
      // Texel centres stretched to the surface edges, so bilinear filtering reaches the corners.
      const p = at(s, i / (s.nu - 1), j / (s.nv - 1));
      for (let c = 0; c < 3; c++) p[c] += s.n[c] * 0.02;
      direct(p, s.n, panels, E);
      gather(p, s.n, patches, si, E);
      const k = (j * s.nu + i) * 4;
      // three.js multiplies a light map by albedo / PI.
      for (let c = 0; c < 3; c++) data[k + c] = THREE.DataUtils.toHalfFloat(E[c] * Math.PI);
      data[k + 3] = THREE.DataUtils.toHalfFloat(1);
    }
    const tex = new THREE.DataTexture(data, s.nu, s.nv, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.channel = 0;
    tex.needsUpdate = true;
    maps[s.name] = tex;
  });
  return { maps, average };
}
