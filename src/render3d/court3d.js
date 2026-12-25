/**
 * @module render3d/court3d
 * Builds the 3-D court: maple floor, painted plaster walls, the tin, the red markings, a glass
 * back wall, ceiling light panels, the arena outside and the lighting.
 *
 * Lighting: the court itself is lit by light maps solved at start-up ({@link module:render3d/lightbake}),
 * so walls and floor have soft corners, a bright pool under the panels and the warm bounce of the
 * floor at no cost per frame. The players, the ball and the racket are lit by an environment map
 * captured from the same solution plus one shadow-casting key light.
 *
 * World axes match the physics: x across (0..W), y up, z depth (0 = front wall).
 */
import * as THREE from 'three';
import { COURT } from '../config/court.js';
import { plasterTexture, tinTexture, glassTexture } from './textures.js';
import { bakeLight } from './lightbake.js';
import { CourtFloor } from './floor3d.js';
import { buildArena } from './arena3d.js';

const { W, L, CEILING: H, FRONT_OUT, BACK_OUT, SERVICE_LINE, TIN } = COURT;

/** Line thickness (m) and the tiny offset that lifts markings off a surface. */
const LINE_T = 0.05;
const LIFT = 0.004;
/** Court red. */
const RED = 0xc8161f;
/** Brightness of the front wall's paint after baking (linear); sets the scale of all the light maps. */
const WALL_LEVEL = 0.74;

/** Ceiling light panels: two rows along the court. */
const PANELS = [];
for (let i = 0; i < 4; i++) for (const x of [W * 0.27, W * 0.73]) {
  PANELS.push({ x, y: H - 0.02, z: 1.2 + i * 2.45, w: 1.5, d: 0.5, power: [1, 0.965, 0.9] });
}

/**
 * A thin bar from a to b lying in the surface whose outward normal is `normal`.
 * @param {THREE.Vector3} a
 * @param {THREE.Vector3} b
 * @param {THREE.Vector3} normal unit normal of the surface the bar lies on
 * @param {THREE.Material} material
 * @param {number} [thickness]
 */
export function bar(a, b, normal, material, thickness = LINE_T) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  dir.normalize();
  const up = new THREE.Vector3().crossVectors(normal, dir).normalize();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, thickness), material);
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dir, up, normal));
  mesh.position.copy(a).add(b).multiplyScalar(0.5).addScaledVector(normal, LIFT);
  return mesh;
}

const v = (x, y, z) => new THREE.Vector3(x, y, z);

/** Bake the light maps of the empty court. uv (0,0) of each surface matches its PlaneGeometry. */
function bake() {
  const wall = [0.80, 0.78, 0.74], wood = [0.62, 0.45, 0.27], dark = [0.05, 0.055, 0.065];
  const surfaces = [
    { name: 'floor', o: [0, 0, L], u: [W, 0, 0], v: [0, 0, -L], n: [0, 1, 0], albedo: wood, nu: 24, nv: 36 },
    { name: 'front', o: [0, 0, 0], u: [W, 0, 0], v: [0, H, 0], n: [0, 0, 1], albedo: wall, nu: 28, nv: 26 },
    { name: 'left', o: [0, 0, L], u: [0, 0, -L], v: [0, H, 0], n: [1, 0, 0], albedo: wall, nu: 36, nv: 24 },
    { name: 'right', o: [W, 0, 0], u: [0, 0, L], v: [0, H, 0], n: [-1, 0, 0], albedo: wall, nu: 36, nv: 24 },
    { name: 'ceiling', o: [0, H, 0], u: [W, 0, 0], v: [0, 0, L], n: [0, -1, 0], albedo: dark, nu: 0, nv: 0 },
    { name: 'back', o: [W, 0, L], u: [-W, 0, 0], v: [0, H, 0], n: [0, 0, -1], albedo: [0.06, 0.06, 0.07], nu: 0, nv: 0 },
  ];
  return bakeLight(surfaces, PANELS);
}

/**
 * @param {THREE.Scene} scene
 * @param {THREE.WebGLRenderer} renderer used for anisotropy and the environment map
 * @returns {{group: THREE.Group, floor: CourtFloor, glass: THREE.Object3D[], key: THREE.DirectionalLight}}
 */
export function buildCourt(scene, renderer) {
  const group = new THREE.Group();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const { maps, average } = bake();
  const gain = WALL_LEVEL / (average.front[0] || 1);

  // ---------------------------------------------------------------- floor
  const floor = new CourtFloor(maps.floor, gain * 1.12, aniso, RED);
  group.add(floor.group);

  // ---------------------------------------------------------------- walls
  const plane = (w, h, material, x, y, z, ry = 0, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    m.rotation.set(rx, ry, 0);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  const wallMat = (name, seed, color) => {
    const map = plasterTexture(seed);
    map.anisotropy = aniso;
    return new THREE.MeshBasicMaterial({ color, map, lightMap: maps[name], lightMapIntensity: gain });
  };
  plane(W, H, wallMat('front', 11, 0xf6f4ef), W / 2, H / 2, 0);
  plane(L, H, wallMat('left', 23, 0xf1eee8), 0, H / 2, L / 2, Math.PI / 2);
  plane(L, H, wallMat('right', 37, 0xf1eee8), W, H / 2, L / 2, -Math.PI / 2);
  // Soft shadows of the players on the side walls.
  const wallShadow = new THREE.ShadowMaterial({ color: 0x14100c, opacity: 0.22, depthWrite: false });
  for (const [x, ry] of [[0.003, Math.PI / 2], [W - 0.003, -Math.PI / 2]]) {
    const s = plane(L, 2.6, wallShadow, x, 1.3, L / 2, ry);
    s.receiveShadow = true; s.renderOrder = 1;
  }

  // Ceiling with its light panels.
  plane(W, L, new THREE.MeshBasicMaterial({ color: 0x0d1016 }), W / 2, H, L / 2, 0, Math.PI / 2);
  const panelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.5, 2.3) });
  const rimMat = new THREE.MeshBasicMaterial({ color: 0x2a303b });
  for (const p of PANELS) {
    plane(p.w + 0.1, p.d + 0.1, rimMat, p.x, H - 0.012, p.z, 0, Math.PI / 2);
    plane(p.w, p.d, panelMat, p.x, p.y, p.z, 0, Math.PI / 2);
  }

  // ----------------------------------------------------------------- tin
  const tinTex = tinTexture();
  tinTex.anisotropy = aniso;
  const tinFace = plane(W, TIN - LINE_T, new THREE.MeshBasicMaterial({ map: tinTex }), W / 2, (TIN - LINE_T) / 2, 0.02);
  tinFace.material.color.setScalar(1.05);
  plane(W, 0.02, new THREE.MeshBasicMaterial({ color: 0x6a1015 }), W / 2, TIN - LINE_T + 0.001, 0.01, 0, -Math.PI / 2);

  // ------------------------------------------------------------- markings
  const lineMaterial = new THREE.MeshBasicMaterial({ color: RED });
  const nFront = v(0, 0, 1), nLeft = v(1, 0, 0), nRight = v(-1, 0, 0);
  const lines = [
    // Front wall: tin top edge (proud of the wall like the tin), service line, out line.
    bar(v(0, TIN - LINE_T / 2, 0.018), v(W, TIN - LINE_T / 2, 0.018), nFront, lineMaterial),
    bar(v(0, SERVICE_LINE, 0), v(W, SERVICE_LINE, 0), nFront, lineMaterial),
    bar(v(0, FRONT_OUT, 0), v(W, FRONT_OUT, 0), nFront, lineMaterial),
    // Side wall out lines (diagonal).
    bar(v(0, FRONT_OUT, 0), v(0, BACK_OUT, L), nLeft, lineMaterial),
    bar(v(W, FRONT_OUT, 0), v(W, BACK_OUT, L), nRight, lineMaterial),
  ];
  for (const l of lines) group.add(l);

  // --------------------------------------------------------- glass wall
  // Between the camera and the players, so it must be nearly invisible: a faint sheen, hairline
  // panel joints and a thin translucent out line.
  const glass = [];
  const addGlass = (m, order) => { m.renderOrder = order; glass.push(m); return m; };
  const sheen = new THREE.MeshBasicMaterial({ color: 0xdfeaff, alphaMap: null, map: glassTexture(), transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide });
  addGlass(plane(W, H, sheen, W / 2, H / 2, L), 10);
  const joint = new THREE.MeshBasicMaterial({ color: 0xcfdcf0, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
  for (const x of [W / 4, (3 * W) / 4]) addGlass(plane(0.012, H, joint, x, H / 2, L + 0.005), 11);
  addGlass(plane(W, 0.03, new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.17, depthWrite: false, side: THREE.DoubleSide }), W / 2, BACK_OUT, L - 0.003), 11);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.45, metalness: 0.7 });
  const box = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat); m.position.set(x, y, z); group.add(m); };
  for (const x of [-0.05, W + 0.05]) box(0.08, H, 0.08, x, H / 2, L);
  box(W + 0.16, 0.12, 0.1, W / 2, H, L);
  box(W + 0.16, 0.05, 0.06, W / 2, 0.0, L + 0.03);

  group.add(buildArena());

  // -------------------------------------------------------------- lights
  // Players, ball and rackets: ambient from the baked room, shape and shadow from the key.
  scene.environment = environmentFromBake(renderer, average, gain);
  scene.environmentIntensity = 1.0;
  const key = new THREE.DirectionalLight(0xfff3e0, 1.9);
  key.position.set(W / 2 + 1.7, 11, L * 0.5 + 2.6);
  key.target.position.set(W / 2, 0, L * 0.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = -W / 2 - 0.5; sc.right = W / 2 + 0.5; sc.top = L / 2 + 0.6; sc.bottom = -L / 2 - 0.6;
  sc.near = 5; sc.far = 14;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 3.2;
  group.add(key, key.target);
  // A cool rim from the front wall side separates the players from the pale walls.
  const rim = new THREE.DirectionalLight(0xdce8ff, 0.7);
  rim.position.set(W / 2 - 3, 5, -4);
  rim.target.position.set(W / 2, 1, L * 0.6);
  group.add(rim, rim.target);

  scene.add(group);
  return { group, floor, glass, key };
}

/** Environment map of the lit court (what a player standing at the T is lit by and reflects). */
function environmentFromBake(renderer, average, gain) {
  const room = new THREE.Scene();
  const side = (name) => new THREE.MeshBasicMaterial({ color: new THREE.Color(...average[name].map((c) => c * gain)), side: THREE.DoubleSide });
  const add = (w, h, m, x, y, z, rx, ry) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); p.rotation.set(rx, ry, 0); p.position.set(x - W / 2, y - 1.2, z - L * 0.55); room.add(p); };
  add(W, L, side('floor'), W / 2, 0, L / 2, -Math.PI / 2, 0);
  add(W, H, side('front'), W / 2, H / 2, 0, 0, 0);
  add(L, H, side('left'), 0, H / 2, L / 2, 0, Math.PI / 2);
  add(L, H, side('right'), W, H / 2, L / 2, 0, -Math.PI / 2);
  add(W, H, side('back'), W / 2, H / 2, L, 0, Math.PI);
  add(W, L, side('ceiling'), W / 2, H, L / 2, Math.PI / 2, 0);
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.7, 8.1), side: THREE.DoubleSide });
  for (const p of PANELS) add(p.w, p.d, lamp, p.x, H - 0.03, p.z, Math.PI / 2, 0);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, 0.02, 0.1, 30).texture;
  pmrem.dispose();
  room.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return env;
}
