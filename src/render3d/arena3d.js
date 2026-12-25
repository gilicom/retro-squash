/**
 * @module render3d/arena3d
 * What is outside the glass: a dark hall with raked stands of spectators on both sides and
 * behind the front wall. Seen only past the edges of the court and in the reflections, so it is cheap
 * on purpose: three textured planes, one draw call each, no lighting.
 */
import * as THREE from 'three';
import { COURT } from '../config/court.js';
import { mulberry32 } from './textures.js';

const { W, L, CEILING: H } = COURT;

/** Rows of spectators, softly lit from the court side, slightly out of focus. */
function crowdTexture(seed) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const ctx = c.getContext('2d');
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#07090d';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.filter = 'blur(3.2px)';
  const cloth = ['#2f3642', '#463635', '#39413c', '#57534b', '#24272d', '#64676d', '#3b3642', '#6a5a45', '#34434a'];
  const skin = ['#a87a5c', '#8a5f45', '#c09373', '#6a4632', '#b58868'];
  const rows = 9;
  for (let r = 0; r < rows; r++) {
    const y = 40 + r * (c.height - 60) / rows;
    const s = 24 + r * 1.6;
    ctx.fillStyle = `rgba(20,24,32,1)`;
    ctx.fillRect(0, y + s * 1.2, c.width, 5);
    for (let x = -10 + (r % 2) * s * 0.7; x < c.width + 20; x += s * 1.45) {
      if (rnd() < 0.13) continue;
      const jx = x + (rnd() - 0.5) * 7, jy = y + (rnd() - 0.5) * 5;
      ctx.globalAlpha = 0.45 + 0.5 * (r / rows) * (0.6 + rnd() * 0.4);
      ctx.fillStyle = cloth[Math.floor(rnd() * cloth.length)];
      ctx.beginPath(); (ctx.roundRect ?? ctx.rect).call(ctx, jx - s * 0.56, jy + s * 0.36, s * 1.12, s * 1.3, s * 0.4); ctx.fill();
      ctx.fillStyle = skin[Math.floor(rnd() * skin.length)];
      ctx.beginPath(); ctx.ellipse(jx, jy, s * 0.27, s * 0.34, 0, 0, 7); ctx.fill();
      ctx.fillStyle = rnd() < 0.8 ? '#17110d' : '#6a5a48';
      ctx.beginPath(); ctx.ellipse(jx, jy - s * 0.13, s * 0.28, s * 0.24, 0, Math.PI, 0); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  // The light falls off toward the back rows.
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, 'rgba(5,7,11,0.85)'); g.addColorStop(0.6, 'rgba(5,7,11,0.1)'); g.addColorStop(1, 'rgba(5,7,11,0.3)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** @returns {THREE.Group} */
export function buildArena() {
  const group = new THREE.Group();
  const stand = (width, tex) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(width, 5), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.15, 1.2, 1.35) }));
    group.add(m);
    return m;
  };
  const a = crowdTexture(21), b = crowdTexture(33);
  a.repeat.set(1.9, 1); b.repeat.set(1.9, 1);
  // Raked: the top leans away from the court.
  const left = stand(16, a);
  left.rotation.order = 'YXZ';
  left.rotation.set(-0.62, Math.PI / 2, 0);
  left.position.set(-4.2, 2.1, L / 2 - 1);
  const right = stand(16, b);
  right.rotation.order = 'YXZ';
  right.rotation.set(-0.62, -Math.PI / 2, 0);
  right.position.set(W + 4.2, 2.1, L / 2 - 1);

  // Hall floor and a faint light truss line above the stands.
  const hall = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ color: 0x07090d }));
  hall.rotation.x = -Math.PI / 2;
  hall.position.set(W / 2, -0.06, L / 2);
  group.add(hall);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0x9fb4d8 });
  for (const x of [-5.5, W + 5.5]) for (let i = 0; i < 5; i++) {
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.09, 12), lampMat);
    lamp.position.set(x, H + 0.9, -1 + i * 2.2);
    lamp.lookAt(W / 2, 3, L + 3);
    group.add(lamp);
  }
  return group;
}
