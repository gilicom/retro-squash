/**
 * @module render3d/textures
 * Procedurally generated textures (no image files to ship): wooden floor
 * planks, plaster wall noise, a soft shadow blob and racket strings.
 * Each function draws into an offscreen canvas and wraps it in a
 * THREE.CanvasTexture.
 */
import * as THREE from 'three';

/** Deterministic pseudo-random generator so textures look the same every run. */
export function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

/**
 * Maple sprung floor, the whole court in one image (no repeats, so no seams): narrow boards
 * running along the court (v axis) with staggered joints, grain streaks and gentle variation.
 * @param {number} [width=1536] pixels across the court
 * @param {number} [height=2048] pixels along the court
 * @param {number} [planks=76] boards across the court (84 mm each)
 */
export function woodTexture(width = 1536, height = 2048, planks = 76) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const ctx = c.getContext('2d');
  const rnd = mulberry32(7);
  const pw = width / planks;
  const perM = height / 9.75;
  for (let i = 0; i < planks; i++) {
    const x = i * pw;
    let y = -rnd() * 1.6 * perM;
    while (y < height) {
      const len = (0.7 + rnd() * 1.7) * perM;
      // Pale maple; now and then a redder heartwood board.
      const l = 0.88 + rnd() * 0.12, warm = rnd() < 0.1 ? 0.95 : 1;
      ctx.fillStyle = `rgb(${Math.round(226 * l)},${Math.round(190 * l * warm)},${Math.round(140 * l * warm * warm)})`;
      ctx.fillRect(x, y, pw + 1, len);
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, pw, len); ctx.clip();
      const dark = 0.05 + rnd() * 0.08;
      for (let k = 0; k < 7; k++) {
        const gx = x + rnd() * pw, a = (rnd() - 0.5) * 7;
        ctx.strokeStyle = `rgba(120,72,30,${dark * (0.5 + rnd())})`;
        ctx.lineWidth = 0.6 + rnd() * 1.4;
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.bezierCurveTo(gx + a, y + len * 0.3, gx - a, y + len * 0.7, gx + a * 0.5, y + len);
        ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = 'rgba(70,40,15,0.45)';
      ctx.fillRect(x, y + len - 1, pw, 1.4);
      y += len;
    }
    ctx.fillStyle = 'rgba(80,48,20,0.3)';
    ctx.fillRect(x, 0, 1.1, height);
  }
  // Wear: the T and the back corners, where players stop and turn, are a little duller.
  for (const [u, v, r, a] of [[0.5, 0.60, 0.26, 0.10], [0.16, 0.86, 0.2, 0.07], [0.84, 0.86, 0.2, 0.07]]) {
    const g = ctx.createRadialGradient(u * width, v * height, 0, u * width, v * height, r * width);
    g.addColorStop(0, `rgba(96,66,40,${a})`); g.addColorStop(1, 'rgba(96,66,40,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Painted plaster: fine tooth, broad soft mottling and a scatter of old ball marks and scuffs
 * at playing height. Multiplied over the wall colour; covers one wall without repeating.
 * @param {number} [seed]
 * @param {number} [size=1024]
 */
export function plasterTexture(seed = 11, size = 1024) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(seed);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = 244 + rnd() * 9;
    d[i] = d[i + 1] = d[i + 2] = n; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 70; i++) {
    const x = rnd() * size, y = rnd() * size, r = size * (0.05 + rnd() * 0.16);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd() < 0.5;
    g.addColorStop(0, dark ? 'rgba(140,132,120,0.045)' : 'rgba(255,255,255,0.09)');
    g.addColorStop(1, 'rgba(200,200,200,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // Ball marks: small soft smudges, most of them between the tin and head height.
  for (let i = 0; i < 90; i++) {
    const x = rnd() * size, y = size * (1 - (0.09 + Math.pow(rnd(), 1.3) * 0.55)), r = 2.5 + rnd() * 3;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.07 + rnd() * 0.13;
    g.addColorStop(0, `rgba(60,58,60,${a})`); g.addColorStop(0.6, `rgba(60,58,60,${a * 0.7})`); g.addColorStop(1, 'rgba(60,58,60,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  for (let i = 0; i < 30; i++) {
    ctx.strokeStyle = `rgba(70,68,72,${0.03 + rnd() * 0.05})`;
    ctx.lineWidth = 1 + rnd() * 1.6;
    const x = rnd() * size, y = size * (0.78 + rnd() * 0.21);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rnd() - 0.5) * 50, y + (rnd() - 0.5) * 14); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** The tin: dark painted metal with the game's name, 6.4 x 0.43 m. */
export function tinTexture() {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 138;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, '#2c333f'); g.addColorStop(1, '#171b22');
  ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '900 84px "Arial Black", Arial, sans-serif';
  const put = (x, a, b) => {
    ctx.fillStyle = '#f2f4f7';
    const wa = ctx.measureText(a).width, wb = ctx.measureText(b).width, gap = 26;
    const x0 = x - (wa + gap + wb) / 2;
    ctx.fillText(a, x0 + wa / 2, 72);
    ctx.fillStyle = '#c6ff2e';
    ctx.fillText(b, x0 + wa + gap + wb / 2, 72);
  };
  put(1024, 'RETRO', 'SQUASH');
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  for (const x of [250, 1798]) for (let k = -3; k <= 3; k++) {
    ctx.beginPath(); ctx.moveTo(x + k * 44, 104); ctx.lineTo(x + k * 44 + 22, 34); ctx.lineTo(x + k * 44 + 40, 34); ctx.lineTo(x + k * 44 + 18, 104); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Faint diagonal streaks of light on the glass (alpha only). */
export function glassTexture(size = 512) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2); ctx.rotate(-0.5); ctx.translate(-size / 2, -size / 2);
  for (const [x, w, a] of [[0.05, 0.16, 0.5], [0.25, 0.05, 0.35], [0.72, 0.2, 0.45], [0.96, 0.05, 0.3]]) {
    const g = ctx.createLinearGradient(x * size, 0, (x + w) * size, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(x * size, -size, w * size, size * 3);
  }
  return new THREE.CanvasTexture(c);
}

/** Radial soft blob: black for contact shadows and ball marks, white for dust. */
export function blobTexture(size = 128, white = false) {
  const rgb = white ? '255,255,255' : '0,0,0';
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgba(${rgb},0.9)`);
  g.addColorStop(0.5, `rgba(${rgb},0.45)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

/** Racket string grid on a transparent background. */
export function stringsTexture(size = 128) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(240,240,240,0.9)';
  ctx.lineWidth = 1.5;
  for (let i = 1; i < 14; i++) {
    const p = (size / 14) * i;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

/** Soft radial highlight used for the T marker on the floor. */
export function ringTexture(size = 256) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = size * 0.05;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  return tex;
}
