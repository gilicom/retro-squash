/**
 * @module render3d/renderer3d
 * WebGL renderer built on Three.js: {@link resize}, {@link draw} and
 * {@link floorPoint} are what the game loop uses.
 *
 * Camera: a broadcast-style perspective from behind the glass back wall.
 * On resize the field of view is fitted so the whole court is visible in
 * portrait and landscape. The camera drifts a little toward the ball for
 * parallax and gives a small kick on hard strokes.
 *
 * Quality adapts: when frames take too long the drawing resolution is lowered in steps and finally
 * the floor reflection is dropped (see {@link Renderer3D#_adapt}), so phones and integrated
 * graphics keep a smooth picture.
 */
import * as THREE from 'three';
import { COURT } from '../config/court.js';
import { T_POSITION } from '../entities/player.js';
import { buildCourt } from './court3d.js';
import { PlayerModel } from './player3d.js';
import { SkinnedPlayer, loadCharacter, KITS } from './skinned-player.js';
import { loadRacketModel } from './racket-model.js';
import { ringTexture } from './textures.js';
import { BallEffects } from './effects3d.js';

/** Rigged character used for the players (Mixamo rig), built in Blender from docs/design/character-brief.md. */
const CHARACTER_URL = `${import.meta.env.BASE_URL}models/player.glb`;
/** Fallback when the player model is missing. */
const FALLBACK_CHARACTER_URL = `${import.meta.env.BASE_URL}models/Xbot.glb`;
/** Racket built in Blender (docs/design); the procedural racket is the fallback. */
const RACKET_URL = `${import.meta.env.BASE_URL}models/racket.glb`;

const { W, L } = COURT;
/** Quality steps, best first: share of the device pixel ratio, floor reflection on/off. */
const QUALITY = [
  { scale: 1, mirror: true },
  { scale: 0.8, mirror: true },
  { scale: 0.8, mirror: false },
  { scale: 0.62, mirror: false },
];
/** A median frame longer than this (ms) asks for a cheaper step. */
const SLOW_FRAME = 21;

export class Renderer3D {
  /**
   * @param {HTMLCanvasElement} canvas
   * @throws if WebGL is unavailable
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0d13);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 80);
    this.baseEye = new THREE.Vector3();
    this.sway = 0;

    this.quality = 0;
    this.court = buildCourt(this.scene, this.gl);

    // Players.
    this.models = [
      new PlayerModel(0xc6ff2e, { number: 7, skin: 0xe3b48c, hair: 0x2a1c12 }),
      new PlayerModel(0xff8a3d, { number: 3, skin: 0xc48a5a, hair: 0x111111 }),
    ];
    for (const m of this.models) this.scene.add(m.root);
    this.characterReady = false;
    Promise.all([loadRacketModel(RACKET_URL), loadCharacter(CHARACTER_URL).catch(() => loadCharacter(FALLBACK_CHARACTER_URL))]).then(([, gltf]) => {
      const looks = [{ number: 7, hair: 0x3b2a1e, skin: 0xf2d2ba, kit: KITS.you }, { number: 3, hair: 0x120d0a, skin: 0xc99a78, kit: KITS.cpu }];
      const colors = [0xc6ff2e, 0xff8a3d];
      const skinned = colors.map((c, i) => new SkinnedPlayer(gltf, c, looks[i]));
      for (const m of this.models) this.scene.remove(m.root);
      this.models = skinned;
      for (const m of this.models) this.scene.add(m.root);
      this.characterReady = true;
    }).catch((err) => console.warn('Character model unavailable, using the procedural players', err));

    // Ball, streak, dust, marks and contact shadows. The streak carries the hitter's colour.
    this.fx = new BallEffects(this.scene, [0x4f9a00, 0xe0560a]);

    // T marker.
    this.tRing = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.9),
      new THREE.MeshBasicMaterial({ map: ringTexture(), color: 0xf5e16a, transparent: true, opacity: 0.0, depthWrite: false }),
    );
    this.tRing.rotation.x = -Math.PI / 2;
    this.tRing.position.set(T_POSITION.x, 0.006, T_POSITION.z);
    this.tRing.renderOrder = 3;
    this.scene.add(this.tRing);

    // Aim arrow (touch drag): a flat arrow on the floor from the player, pointing along -z
    // in the group's frame; the group is rotated about y toward the aim direction.
    this.aimGroup = new THREE.Group();
    this.aimGroup.visible = false;
    const arrow = new THREE.Shape();
    arrow.moveTo(-0.07, 0); arrow.lineTo(0.07, 0); arrow.lineTo(0.07, 1.55); arrow.lineTo(0.22, 1.55);
    arrow.lineTo(0, 1.95); arrow.lineTo(-0.22, 1.55); arrow.lineTo(-0.07, 1.55); arrow.closePath();
    this.aimMesh = new THREE.Mesh(
      new THREE.ShapeGeometry(arrow),
      new THREE.MeshBasicMaterial({ color: 0xc6ff2e, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.aimMesh.rotation.x = -Math.PI / 2; // shape +y -> world -z
    this.aimMesh.position.y = 0.008;
    this.aimMesh.renderOrder = 4;
    this.aimGroup.add(this.aimMesh);
    this.scene.add(this.aimGroup);

    /** Left out of the floor reflection. */
    this.unmirrored = [this.tRing, this.aimGroup, ...this.fx.flat, ...this.court.glass];
    this.frames = [];
    this.lastFrame = 0;
    this.trial = null;

    this.raycaster = new THREE.Raycaster();
    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.width = 1; this.height = 1;
    this.resize();
  }

  /** Fit the renderer and camera to the canvas size. */
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.width = w; this.height = h;
    this._applyQuality();
    const cam = this.camera;
    cam.aspect = w / h;

    const portrait = h > w;
    this.baseEye.set(W / 2, portrait ? 4.3 : 3.6, L + (portrait ? 2.0 : 3.3));
    const look = new THREE.Vector3(W / 2, portrait ? 1.3 : 1.25, portrait ? 2.6 : 1.2);
    cam.position.copy(this.baseEye);
    cam.lookAt(look);
    cam.updateMatrixWorld();

    // Fit: measure the angular extent of the court corners, centre the pitch, set the FOV.
    const pts = [
      [0, 0, 0], [W, 0, 0], [0, COURT.FRONT_OUT + 0.5, 0], [W, COURT.FRONT_OUT + 0.5, 0],
      [0, 0, L], [W, 0, L], [0, COURT.BACK_OUT + 0.8, L], [W, COURT.BACK_OUT + 0.8, L],
    ];
    const extent = () => {
      const inv = cam.matrixWorldInverse;
      let minV = Infinity, maxV = -Infinity, maxH = 0;
      for (const [x, y, z] of pts) {
        const p = new THREE.Vector3(x, y, z).applyMatrix4(inv);
        const d = -p.z;
        minV = Math.min(minV, Math.atan2(p.y, d));
        maxV = Math.max(maxV, Math.atan2(p.y, d));
        maxH = Math.max(maxH, Math.abs(Math.atan2(p.x, d)));
      }
      return { minV, maxV, maxH };
    };
    let e = extent();
    cam.rotateX((e.minV + e.maxV) / 2);
    cam.updateMatrixWorld();
    e = extent();
    const vSpan = (e.maxV - e.minV) * (portrait ? 1.08 : 1.1);
    const hNeeded = 2 * Math.atan(Math.tan(e.maxH * 1.04) / cam.aspect);
    const fov = Math.max(vSpan, hNeeded);
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(fov), 30, 100);
    // Push the court down a little to leave room for the HUD.
    cam.rotateX(fov * 0.045);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.baseQuat = cam.quaternion.clone();
  }

  /**
   * Court coordinates under a screen point (CSS px relative to the canvas).
   * @returns {{x:number,z:number}|null}
   */
  floorPoint(sx, sy) {
    const ndc = new THREE.Vector2((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.floorPlane, hit)) return null;
    return { x: hit.x, z: hit.z };
  }

  /**
   * Draw a frame.
   * @param {{ball: import('../physics/ball.js').Ball, players: import('../entities/player.js').Player[], effects: Array, dt: number, inPlay?: boolean, turn?: number, aim?: {x:number,z:number,dx:number,dz:number,alpha?:number}|null}} scene
   */
  draw(scene) {
    const { ball, players, effects, dt } = scene;

    const turn = scene.turn ?? 0;
    for (let i = 0; i < players.length; i++) this.models[i].update(players[i], ball, dt, players[1 - i], turn === i);

    this.fx.update({ ball, effects, dt, turn, models: this.models, camera: this.camera });

    // T marker: visible in play, brighter when the human is away from the T.
    const human = players[0];
    const away = Math.min(1, Math.max(0, (human.distanceFromT - 0.9) / 2));
    const target = scene.inPlay ? 0.12 + away * 0.3 * (0.6 + 0.4 * Math.sin(performance.now() / 180)) : 0;
    this.tRing.material.opacity += (target - this.tRing.material.opacity) * Math.min(1, dt * 8);

    // Aim arrow: {x, z, dx, dz, alpha} or null.
    const aim = scene.aim;
    this.aimGroup.visible = !!aim;
    if (aim) {
      this.aimGroup.position.set(aim.x, 0, aim.z);
      this.aimGroup.rotation.y = Math.atan2(-aim.dx, -aim.dz);
      const len = Math.min(1.3, Math.max(0.6, Math.hypot(aim.dx, aim.dz) / 2));
      this.aimGroup.scale.set(1, 1, len);
      this.aimMesh.material.opacity = 0.85 * (aim.alpha ?? 1);
    }

    // Camera parallax toward the ball.
    const swayTarget = (ball.x - W / 2) * 0.12;
    this.sway += (swayTarget - this.sway) * Math.min(1, dt * 3);
    this.camera.position.set(this.baseEye.x + this.sway, this.baseEye.y - this.fx.kick * 0.5, this.baseEye.z - this.fx.kick);
    this.camera.quaternion.copy(this.baseQuat);
    this.camera.rotateY(this.sway * 0.09);   // orbit about the middle of the court, not a pan

    this.court.floor.update(this.gl, this.scene, this.camera, this.unmirrored);
    this.gl.render(this.scene, this.camera);
    this._adapt();
  }

  /** Apply the current quality step to the drawing buffer and the floor. */
  _applyQuality() {
    const q = QUALITY[this.quality];
    const ratio = Math.max(0.6, Math.min(window.devicePixelRatio || 1, 2) * q.scale);
    this.gl.setPixelRatio(ratio);
    this.gl.setSize(this.width, this.height, false);
    this.court.floor.reflective = q.mirror;
    this.court.floor.setSize(this.width * ratio, this.height * ratio);
  }

  /**
   * Watch the frame time and step the quality down when the picture is not smooth. A step is a
   * trial: if the next second is not clearly faster, something other than the GPU sets the
   * pace, so the step is taken back and quality is left alone from then on.
   */
  _adapt() {
    const now = performance.now();
    const ms = now - this.lastFrame;
    this.lastFrame = now;
    if (this.trial === 'done' || ms > 120) return;   // a pause or a hidden tab says nothing
    this.frames.push(ms);
    if (this.frames.length < 75) return;
    const median = this.frames.sort((a, b) => a - b)[this.frames.length >> 1];
    this.frames = [];
    if (this.trial) {
      if (median > this.trial * 0.88) { this.quality--; this._applyQuality(); this.trial = 'done'; return; }
      this.trial = null;
    }
    if (median > SLOW_FRAME && this.quality < QUALITY.length - 1) {
      this.trial = median;
      this.quality++;
      this._applyQuality();
    }
  }

  /** Release GPU resources. */
  dispose() {
    this.gl.dispose();
  }
}
