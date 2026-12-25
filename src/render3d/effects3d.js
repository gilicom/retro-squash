/**
 * @module render3d/effects3d
 * Everything transient around the ball: a tapered streak behind it, squash and stretch, dust and
 * a ring where it bounces, a flash on the strings, ball marks that stay on the walls, and the
 * soft contact shadows under the feet. All pooled: nothing is allocated while a rally is on.
 */
import * as THREE from 'three';
import { COURT } from '../config/court.js';
import { blobTexture, ringTexture } from './textures.js';

const { W, L } = COURT;
/** Drawn ball radius (m): larger than the real 2 cm ball for readability. */
export const BALL_R = 0.05;

const TRAIL = 15;
const DUST = 96;
const MARKS = 60;
const RINGS = 6;

export class BallEffects {
  /**
   * @param {THREE.Scene} scene
   * @param {number[]} trailColors streak colour after a stroke by player 0 / 1
   */
  constructor(scene, trailColors) {
    this.trailColors = trailColors.map((c) => new THREE.Color(c));
    /** Things lying on the floor or facing the camera: left out of the floor reflection. */
    this.flat = [];

    // Ball: the black club ball with a soft rubber sheen.
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0x0f0f12, roughness: 0.42 }),
    );
    this.ball.castShadow = true;
    this.ball.frustumCulled = false;
    scene.add(this.ball);
    this.prev = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.squash = 0;
    this.squashN = new THREE.Vector3(0, 1, 0);

    // Streak: a camera-facing ribbon through the last positions.
    const g = new THREE.BufferGeometry();
    this.trailPos = new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.trailCol = new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.trailPos); g.setAttribute('color', this.trailCol);
    const idx = [];
    for (let i = 0; i < TRAIL - 1; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    g.setIndex(idx);
    this.trail = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 5;
    scene.add(this.trail);
    this.flat.push(this.trail);

    // Dust: one Points object.
    const dg = new THREE.BufferGeometry();
    this.dustPos = new THREE.BufferAttribute(new Float32Array(DUST * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.dustCol = new THREE.BufferAttribute(new Float32Array(DUST * 4), 4).setUsage(THREE.DynamicDrawUsage);
    dg.setAttribute('position', this.dustPos); dg.setAttribute('color', this.dustCol);
    this.dust = Array.from({ length: DUST }, () => ({ x: 0, y: -1, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 1, a: 0, r: 1, g: 1, b: 1 }));
    this.dustNext = 0;
    this.points = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.055, map: blobTexture(64, true), vertexColors: true, transparent: true, depthWrite: false }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
    this.flat.push(this.points);

    // Ball marks that stay on the walls until newer ones replace them.
    this.marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTexture(64), transparent: true, opacity: 0.2, depthWrite: false }), MARKS);
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 2;
    this.markNext = 0;
    scene.add(this.marks);

    // Expanding rings (bounce on the floor, contact on the strings).
    const rg = new THREE.PlaneGeometry(1, 1);
    const rt = ringTexture();
    this.rings = Array.from({ length: RINGS }, () => {
      const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ map: rt, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false; m.renderOrder = 7;
      scene.add(m); this.flat.push(m);
      return { mesh: m, age: 1, life: 1, r0: 0, r1: 1, a: 1, face: false };
    });
    this.ringNext = 0;

    // Shadow blob under the ball and contact shadows under each foot and body.
    const blobTex = blobTexture();
    const blob = (opacity) => {
      const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.renderOrder = 2; m.position.y = 0.004;
      scene.add(m); this.flat.push(m);
      return m;
    };
    this.blob = blob(0.6);
    this.contacts = [0, 1].map(() => ({ body: blob(0.3), feet: [blob(0.5), blob(0.5)] }));

    /** Camera kick (m), decays; raised by hard strokes. */
    this.kick = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3();
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._d = new THREE.Vector3();
    this._zAxis = new THREE.Vector3(0, 0, 1);
  }

  _puff(x, y, z, nx, ny, nz, n, speed, color, alpha) {
    for (let i = 0; i < n; i++) {
      const p = this.dust[this.dustNext]; this.dustNext = (this.dustNext + 1) % DUST;
      const rx = Math.random() - 0.5, ry = Math.random() - 0.5, rz = Math.random() - 0.5;
      p.x = x + rx * 0.05; p.y = y + ry * 0.05; p.z = z + rz * 0.05;
      p.vx = (nx * 0.6 + rx * 2.2) * speed; p.vy = (ny * 0.6 + ry * 2.2) * speed; p.vz = (nz * 0.6 + rz * 2.2) * speed;
      p.age = 0; p.life = 0.25 + Math.random() * 0.3; p.a = alpha;
      p.r = color[0]; p.g = color[1]; p.b = color[2];
    }
  }

  _ring(x, y, z, r0, r1, life, a, color, face) {
    const r = this.rings[this.ringNext]; this.ringNext = (this.ringNext + 1) % RINGS;
    r.age = 0; r.life = life; r.r0 = r0; r.r1 = r1; r.a = a; r.face = face;
    r.mesh.position.set(x, y, z);
    r.mesh.material.color.set(color);
    if (!face) r.mesh.rotation.set(-Math.PI / 2, 0, 0);
    r.mesh.visible = true;
  }

  /** Start the visuals of one simulation effect (see Match.effects). */
  _start(e) {
    const v = Math.min(1, (e.speed ?? 12) / 30);
    if (e.kind === 'ring') {
      this._ring(e.x, e.y, e.z, 0.1, 0.45 + 0.5 * v, 0.24, 0.9, 0xffffff, true);
      this._puff(e.x, e.y, e.z, 0, 0, -1, 5 + Math.round(6 * v), 1.2 + 1.6 * v, [1, 1, 1], 0.7);
      this.kick = Math.max(this.kick, 0.045 * v * v);
      return;
    }
    if (e.kind === 'floor') {
      this._setSquash(0, 1, 0, v);
      if (v > 0.08) {
        this._ring(e.x, 0.007, e.z, 0.08, 0.26 + 0.5 * v, 0.34, 0.5, 0x3a2412, false);
        this._puff(e.x, 0.03, e.z, 0, 1, 0, 3 + Math.round(5 * v), 0.5 + 0.8 * v, [0.95, 0.88, 0.76], 0.5);
      }
      return;
    }
    // Wall: a mark on the paint, a little dust off it.
    let nx = 0, nz = 0, x = e.x, z = e.z;
    if (e.z < 0.1) { nz = 1; z = 0.0065; } else if (e.z > L - 0.1) { nz = -1; z = L - 0.0065; } else if (e.x < W / 2) { nx = 1; x = 0.0065; } else { nx = -1; x = W - 0.0065; }
    this._setSquash(nx, 0, nz, v);
    if (nz !== -1) {   // not on the glass
      const s = 0.075 + 0.06 * v;
      this._q.setFromUnitVectors(this._zAxis, this._d.set(nx, 0, nz));
      this.marks.setMatrixAt(this.markNext, this._m.compose(this._p.set(x, e.y, z), this._q, this._s.set(s, s, s)));
      this.marks.instanceMatrix.needsUpdate = true;
      this.markNext = (this.markNext + 1) % MARKS;
      this.marks.count = Math.max(this.marks.count, this.markNext === 0 ? MARKS : this.markNext);
    }
    this._puff(x + nx * 0.03, e.y, z + nz * 0.03, nx, 0, nz, 2 + Math.round(6 * v), 0.5 + 0.9 * v, [0.62, 0.6, 0.58], 0.5);
  }

  _setSquash(x, y, z, v) {
    this.squash = Math.min(1, 0.35 + v);
    this.squashN.set(x, y, z);
  }

  /**
   * @param {{ball: import('../physics/ball.js').Ball, effects: Array, dt: number, turn: number, models: Array, camera: THREE.Camera}} o
   */
  update({ ball, effects, dt, turn, models, camera }) {
    for (const e of effects) this._start(e);
    effects.length = 0;

    // ------------------------------------------------ ball
    const b = this.ball;
    const y = Math.max(ball.y, BALL_R);
    b.position.set(ball.x, y, ball.z);
    const speed = Math.hypot(ball.vx || 0, ball.vy || 0, ball.vz || 0);
    this.squash = Math.max(0, this.squash - dt * 14);
    if (this.squash > 0) {
      const s = 1 - 0.45 * this.squash, w = 1 + 0.28 * this.squash;
      b.quaternion.setFromUnitVectors(this._zAxis, this.squashN);
      b.scale.set(w, w, s);
    } else if (ball.inPlay && speed > 3) {
      const s = 1 + Math.min(1.3, speed * 0.035);
      b.quaternion.setFromUnitVectors(this._zAxis, this._d.set(ball.vx, ball.vy, ball.vz).divideScalar(speed));
      b.scale.set(1 - 0.1 * (s - 1), 1 - 0.1 * (s - 1), s);
    } else b.scale.set(1, 1, 1);
    const h = Math.min(ball.y, 4);
    const bs = 0.2 + h * 0.09;
    this.blob.position.set(ball.x, 0.0045, ball.z);
    this.blob.scale.set(bs, bs, 1);
    this.blob.material.opacity = 0.62 * (1 - h / 4.6);

    // ------------------------------------------------ streak
    const tr = ball.trail;
    const strength = ball.inPlay ? Math.min(1, Math.max(0, (speed - 4) / 14)) : 0;
    this.trail.visible = strength > 0.02 && tr.length > 2;
    if (this.trail.visible) {
      const col = this.trailColors[1 - turn] || this.trailColors[0];
      const eye = camera.position;
      const at = (i, out) => { const p = i === 0 ? b.position : tr[Math.max(0, tr.length - i)]; return out.set(p.x, Math.max(p.y, BALL_R), p.z); };
      for (let i = 0; i < TRAIL; i++) {
        const live = i <= tr.length;
        const p = at(Math.min(i, tr.length), this._a);
        const q = at(Math.min(i + 1, tr.length), this._b);
        const d = this._d.subVectors(p, q);
        if (d.lengthSq() < 1e-8) d.set(0, 0, -1);
        const side = this._s.subVectors(eye, p).cross(d).normalize();
        const t = i / (TRAIL - 1);
        const w = BALL_R * 0.92 * Math.pow(1 - t, 0.8);
        this.trailPos.setXYZ(2 * i, p.x + side.x * w, p.y + side.y * w, p.z + side.z * w);
        this.trailPos.setXYZ(2 * i + 1, p.x - side.x * w, p.y - side.y * w, p.z - side.z * w);
        const a = live ? 0.75 * strength * (1 - t) * (1 - t) : 0;
        this.trailCol.setXYZW(2 * i, col.r, col.g, col.b, a);
        this.trailCol.setXYZW(2 * i + 1, col.r, col.g, col.b, a);
      }
      this.trailPos.needsUpdate = this.trailCol.needsUpdate = true;
    }

    // ------------------------------------------------ dust and rings
    let alive = false;
    this.dust.forEach((p, i) => {
      if (p.age < p.life) {
        alive = true;
        p.age += dt;
        const drag = Math.exp(-6 * dt);
        p.vx *= drag; p.vy = p.vy * drag - 1.2 * dt; p.vz *= drag;
        p.x += p.vx * dt; p.y = Math.max(0.01, p.y + p.vy * dt); p.z += p.vz * dt;
      }
      this.dustPos.setXYZ(i, p.x, p.y, p.z);
      this.dustCol.setXYZW(i, p.r, p.g, p.b, p.a * Math.max(0, 1 - p.age / p.life));
    });
    this.points.visible = alive;
    this.dustPos.needsUpdate = this.dustCol.needsUpdate = alive;
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) { r.mesh.visible = false; continue; }
      const s = r.r0 + (r.r1 - r.r0) * (1 - (1 - t) * (1 - t));
      r.mesh.scale.set(s, s, 1);
      r.mesh.material.opacity = r.a * (1 - t) * (1 - t);
      if (r.face) r.mesh.quaternion.copy(camera.quaternion);
    }

    // ------------------------------------------------ contact shadows
    this.contacts.forEach((c, i) => {
      const m = models[i];
      if (!m || !m.feet) return;
      let cx = 0, cz = 0;
      m.feet.forEach((f, k) => {
        const s = 0.3 + f.pos.y * 0.8;
        c.feet[k].position.set(f.pos.x, 0.0035, f.pos.z);
        c.feet[k].scale.set(s, s * 1.15, 1);
        c.feet[k].material.opacity = 0.62 * Math.max(0, 1 - f.pos.y * 5);
        cx += f.pos.x / 2; cz += f.pos.z / 2;
      });
      const spread = Math.hypot(m.feet[0].pos.x - m.feet[1].pos.x, m.feet[0].pos.z - m.feet[1].pos.z);
      c.body.position.set(cx, 0.003, cz);
      c.body.scale.set(0.95 + spread * 0.5, 0.95 + spread * 0.5, 1);
      c.body.material.opacity = 0.34;
    });
    this.kick *= Math.exp(-11 * dt);
  }
}
