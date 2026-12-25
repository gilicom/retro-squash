/**
 * @module render3d/skinned-player
 * Drives a rigged glTF character (Mixamo skeleton) from the procedural
 * animation solver.
 *
 * The procedural {@link PlayerModel} keeps doing all the work (footsteps,
 * leg IK, stroke keyframes, body turn) but stays invisible: after each
 * update its pivot groups give, for every body segment, a world-space
 * direction and bend axis. Each Mixamo bone is then rotated so that its
 * rest direction and bend axis land on those (direction retargeting), and
 * the hips bone is placed at the solver's hips. The racket is attached to
 * the right hand bone with the correction that makes it line up with the
 * solver's racket.
 *
 * What the solver keeps rigid is spread over the bones a body has: the trunk's lean and twist
 * runs up the three spine bones and the neck, the shoulder blades follow a raised or reaching
 * arm, the toes stay flat while the heel lifts, and before a serve the free hand holds the ball.
 *
 * Works with any character on the standard Mixamo rig (bones named
 * `mixamorig<Name>`), such as the three.js Xbot test mannequin or a Mixamo /
 * Ready Player Me human. The character must be exported in a T-pose; the
 * facing direction and bone orientations are read from the rest pose.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PlayerModel } from './player3d.js';
import { makeRacket } from './racket-model.js';
import { kitMaterial } from './kit-material.js';

const cache = new Map();

/**
 * Load (and cache) a glTF character.
 * @param {string} url
 * @returns {Promise<import('three/examples/jsm/loaders/GLTFLoader.js').GLTF>}
 */
export function loadCharacter(url) {
  if (!cache.has(url)) {
    cache.set(url, new Promise((resolve, reject) => new GLTFLoader().load(url, resolve, undefined, reject)));
  }
  return cache.get(url);
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Squash grip, measured on the Blender character (tools/blender): the handle crosses the palm
 * at GRIP_ANGLE above the knuckle line (toward the fingertips) and the butt of the grip sits
 * at GRIP_BUTT in the palm frame (lateral toward the thumb, along the fingers, out of the palm).
 */
const GRIP_ANGLE = 18 * Math.PI / 180;
const GRIP_BUTT = { lat: -0.0584, fwd: 0.0685, out: 0.016 };

const kitMapCache = new Map();

/**
 * Kit colours (hex). Like a real player's kit, the shirt, the shorts and the shoes are separate
 * pieces in their own colours: a coloured shirt, dark shorts, shoes in their own colour. The shirt
 * carries the team colour (lime for you, orange for the computer) so the players stay telling apart.
 * `base` is the cloth, `accent` the piping, stripes and swooshes, `sole` the outsole.
 * @typedef {{shirt:number, shirtAccent:number, shorts:number, shortsAccent:number, shoes:number, shoesAccent:number, sole:number}} Kit
 */
export const KITS = Object.freeze({
  /** Lime shirt with navy shoulder panels and piping, navy shorts, white shoes with a navy swoosh and a lime sole. */
  you: { shirt: 0xc6ff2e, shirtAccent: 0x18223d, shorts: 0x18223d, shortsAccent: 0xc6ff2e, shoes: 0xe6e6e1, shoesAccent: 0x18223d, sole: 0xc6ff2e },
  /** Orange shirt with white piping, black shorts, blue shoes with white trim and a white sole. */
  cpu: { shirt: 0xff8a3d, shirtAccent: 0xf2f2ee, shorts: 0x17181c, shortsAccent: 0xf2f2ee, shoes: 0x2d5ea6, shoesAccent: 0xf2f2ee, sole: 0xf2f2ee },
});

/** The kit as it was before kits existed: black cloth with the team colour as the accent. */
function plainKit(color) {
  return { shirt: 0x17181c, shirtAccent: color, shorts: 0x17181c, shortsAccent: color, shoes: 0x17181c, shoesAccent: color, sole: color };
}

/**
 * The kit textures are painted black cloth with lime accents (grey and white details on the
 * shoes); swap the black for the piece's base colour and the lime for its accent colour, keeping
 * the texture's heather shading.
 * @param {THREE.Texture} map
 * @param {THREE.Color} base linear cloth colour
 * @param {THREE.Color} accent linear accent colour
 */
function recolourKitMap(map, base, accent) {
  const key = `${map.uuid}:${base.getHex()}:${accent.getHex()}`;
  if (kitMapCache.has(key)) return kitMapCache.get(key);
  const img = map.image;
  if (!img || !img.width || typeof document === 'undefined') return map;
  const canvas = document.createElement('canvas');
  canvas.width = img.width; canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const t = accent.clone().convertLinearToSRGB();
  const tr = t.r * 255, tg = t.g * 255, tb = t.b * 255;
  const c = base.clone().convertLinearToSRGB();
  const cr = c.r * 255, cg = c.g * 255, cb = c.b * 255;
  // The black cloth is ~36/255 in sRGB with its heather; anything darker than ~60 is cloth.
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const m = Math.min(1, Math.max(0, (g - Math.max(r, b)) / 60));
    if (m > 0) {
      const shade = g / 255;
      px[i] = r + (tr * shade - r) * m;
      px[i + 1] = g + (tg * shade - g) * m;
      px[i + 2] = b + (tb * shade - b) * m;
      continue;
    }
    const lum = (r + g + b) / 3;
    const d = Math.min(1, Math.max(0, (60 - lum) / 20));
    if (d <= 0) continue;
    const shade = Math.min(1.2, Math.max(0.8, lum / 36));
    px[i] = r + (cr * shade - r) * d;
    px[i + 1] = g + (cg * shade - g) * d;
    px[i + 2] = b + (cb * shade - b) * d;
  }
  ctx.putImageData(data, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = map.colorSpace;
  tex.flipY = map.flipY;
  tex.wrapS = map.wrapS; tex.wrapT = map.wrapT;
  tex.anisotropy = map.anisotropy;
  tex.needsUpdate = true;
  kitMapCache.set(key, tex);
  return tex;
}

/** Quaternion of the frame whose +y is `y` and whose +z is `zHint` made orthogonal. */
function frameYZ(y, zHint, out, m = new THREE.Matrix4(), tx = new THREE.Vector3(), ty = new THREE.Vector3(), tz = new THREE.Vector3()) {
  ty.copy(y).normalize();
  tz.copy(zHint).addScaledVector(ty, -zHint.dot(ty));
  if (tz.lengthSq() < 1e-8) tz.set(1, 0, 0).addScaledVector(ty, -ty.x);
  tz.normalize();
  tx.crossVectors(ty, tz).normalize();
  return out.setFromRotationMatrix(m.makeBasis(tx, ty, tz));
}

/** Quaternion of the frame whose +y is `y` and whose +x is `xHint` made orthogonal. */
function frameYX(y, xHint, out, m = new THREE.Matrix4(), tx = new THREE.Vector3(), ty = new THREE.Vector3(), tz = new THREE.Vector3()) {
  ty.copy(y).normalize();
  tx.copy(xHint).addScaledVector(ty, -xHint.dot(ty));
  if (tx.lengthSq() < 1e-8) tx.set(0, 0, 1).addScaledVector(ty, -ty.z);
  tx.normalize();
  tz.crossVectors(tx, ty).normalize();
  return out.setFromRotationMatrix(m.makeBasis(tx, ty, tz));
}

export class SkinnedPlayer {
  /**
   * @param {import('three/examples/jsm/loaders/GLTFLoader.js').GLTF} gltf loaded character
   * @param {number} color team colour (tints an undressed mannequin; the default kit's accent)
   * @param {{number?:number, hair?:number, kit?:Kit}} [look] kit: see {@link KITS}; skin: tint over the baked skin
   */
  constructor(gltf, color, look = {}) {
    this.root = cloneSkeleton(gltf.scene);
    this.root.updateMatrixWorld(true);

    // Bones by short name.
    this.bones = {};
    this.root.traverse((o) => { if (o.isBone) this.bones[o.name.replace(/^mixamorig:?/, '')] = o; });
    const b = this.bones;
    const need = ['Hips', 'Spine', 'Head', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
      'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftHandMiddle1', 'RightArm', 'RightForeArm', 'RightHand', 'RightHandMiddle1', 'Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'RightShoulder'];
    const optional = ['LeftHandThumb1', 'RightHandThumb1', 'LeftHandThumb2', 'RightHandThumb2'];
    for (const n of need) if (!b[n]) throw new Error(`character is missing bone ${n}`);
    this.armature = b.Hips.parent;

    // Rest-pose world positions and derived bone lengths (metres).
    const pos = (bone) => bone.getWorldPosition(new THREE.Vector3());
    const P = {};
    for (const n of need) P[n] = pos(b[n]);
    for (const n of optional) if (b[n]) P[n] = pos(b[n]);
    const thigh = P.LeftUpLeg.distanceTo(P.LeftLeg);
    const shin = P.LeftLeg.distanceTo(P.LeftFoot);
    const ankle = P.LeftFoot.y - Math.min(P.LeftToeBase.y, 0);
    const toeLen = Math.hypot(P.LeftToeBase.x - P.LeftFoot.x, P.LeftToeBase.z - P.LeftFoot.z);
    const hipX = Math.abs(P.LeftUpLeg.x);
    const hipsY = P.Hips.y;
    // Rest facing: left is from the right hip to the left hip, forward = left x up.
    const LEFT_REST = P.LeftUpLeg.clone().sub(P.RightUpLeg).setY(0).normalize();
    const FWD_REST = new THREE.Vector3().crossVectors(LEFT_REST, UP).normalize();
    this.fwdRest = FWD_REST;

    // Invisible solver with this character's leg geometry.
    this.solver = new PlayerModel(color, look, { thigh, shin, ankle, toeLen, hipX, hipsY });
    this.solver.root.visible = false;

    // Rest frames: direction (bone -> child) and bend axis / normal in the rest pose.
    // Legs: bend axis is the character's +x (left) for a forward-bending knee; arms: -y (left) / +y (right).
    const dir = (a, c) => P[c].clone().sub(P[a]).normalize();
    this.rest = {
      Hips: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      Spine: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      Spine1: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      Spine2: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      Neck: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      Head: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      LeftToeBase: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      RightToeBase: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      LeftUpLeg: frameYX(dir('LeftUpLeg', 'LeftLeg'), LEFT_REST, new THREE.Quaternion()),
      LeftLeg: frameYX(dir('LeftLeg', 'LeftFoot'), LEFT_REST, new THREE.Quaternion()),
      RightUpLeg: frameYX(dir('RightUpLeg', 'RightLeg'), LEFT_REST, new THREE.Quaternion()),
      RightLeg: frameYX(dir('RightLeg', 'RightFoot'), LEFT_REST, new THREE.Quaternion()),
      LeftFoot: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      RightFoot: frameYZ(UP, FWD_REST, new THREE.Quaternion()),
      LeftArm: frameYX(dir('LeftArm', 'LeftForeArm'), new THREE.Vector3(0, -1, 0), new THREE.Quaternion()),
      LeftForeArm: frameYX(dir('LeftForeArm', 'LeftHand'), new THREE.Vector3(0, -1, 0), new THREE.Quaternion()),
      RightArm: frameYX(dir('RightArm', 'RightForeArm'), new THREE.Vector3(0, 1, 0), new THREE.Quaternion()),
      RightForeArm: frameYX(dir('RightForeArm', 'RightHand'), new THREE.Vector3(0, 1, 0), new THREE.Quaternion()),
    };
    // Hands: y = finger direction, x = lateral toward the thumb side (where the racket head
    // leaves the fist), z = palm normal. Without thumb bones fall back to a T-pose guess.
    this.palm = {};
    for (const side of ['Left', 'Right']) {
      const d0 = dir(`${side}Hand`, `${side}HandMiddle1`);
      let lat;
      if (P[`${side}HandThumb1`]) {
        lat = P[`${side}HandThumb1`].clone().sub(P[`${side}Hand`]);
        lat.addScaledVector(d0, -lat.dot(d0)).normalize();
      } else {
        lat = new THREE.Vector3(0, 0, 1).addScaledVector(d0, -d0.z).normalize();
      }
      // Palm normal: in an A/T-pose the palms face the body (down / inward), i.e. toward the hips.
      // `s` records the handedness of (fingers, lateral, palm) so the posed palm can be aimed.
      const n0 = new THREE.Vector3().crossVectors(d0, lat).normalize();
      const s = n0.dot(P.Hips.clone().sub(P[`${side}Hand`])) >= 0 ? 1 : -1;
      n0.multiplyScalar(s);
      this.rest[`${side}Hand`] = frameYX(d0, lat, new THREE.Quaternion());
      this.palm[side] = { d0, lat, n0, s };
    }
    // Rest world rotation of every bone (needed when it is not the identity).
    this.restWorld = {};
    for (const n of Object.keys(this.rest)) this.restWorld[n] = b[n].getWorldQuaternion(new THREE.Quaternion());
    // Shoulder blades at rest, relative to the chest; upper arm and forearm lengths.
    this.bladeRest = {};
    for (const side of ['Left', 'Right']) this.bladeRest[side] = this.restWorld.Spine2.clone().invert().multiply(b[`${side}Shoulder`].getWorldQuaternion(new THREE.Quaternion()));
    this.armLen = [P.LeftArm.distanceTo(P.LeftForeArm), P.LeftForeArm.distanceTo(P.LeftHand)];

    // Team colour. A dressed character (kit with vertex colours) keeps its skin,
    // hair and eyes and only swaps the kit's accent (lime in the Blender build)
    // for the team colour; an untextured mannequin is tinted as a whole.
    const tint = new THREE.Color(color);
    const kit = look.kit || plainKit(color);
    const kitColor = (hex) => new THREE.Color(hex);
    const dressed = (() => { let d = false; this.root.traverse((o) => { if (o.isMesh && o.geometry.attributes.color) d = true; }); return d; })();
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const cloned = mats.map((m) => {
        if (dressed && /shirt/i.test(m.name)) return kitMaterial('shirt', kit.shirt, kit.shirtAccent, { number: look.number, name: look.name });
        if (dressed && /shorts/i.test(m.name)) return kitMaterial('shorts', kit.shorts, kit.shortsAccent);
        const c = m.clone();
        if (!dressed) c.color.copy(tint).lerp(new THREE.Color(0xffffff), m.map ? 0.72 : 0.35);
        else if (/hair/i.test(m.name) && look.hair !== undefined) c.color.set(look.hair);
        else if (/skin/i.test(m.name) && look.skin !== undefined) c.color.set(look.skin);   // tints the baked skin map
        else if (m.map && /shoe/i.test(m.name)) c.map = recolourKitMap(m.map, kitColor(kit.shoes), kitColor(kit.shoesAccent));
        else if (m.map && /kit/i.test(m.name)) c.map = recolourKitMap(m.map, kitColor(0x17181c), tint);
        return c;
      });
      o.material = Array.isArray(o.material) ? cloned : cloned[0];
      const col = o.geometry.attributes.color;
      if (dressed && col) {
        // Own copy of the geometry so the two players can differ, then recolour the accent.
        o.geometry = o.geometry.clone();
        const attr = o.geometry.attributes.color;
        // Lime vertex colours are the outsoles.
        const sole = kitColor(kit.sole);
        for (let i = 0; i < attr.count; i++) {
          const r = attr.getX(i), g = attr.getY(i), bl = attr.getZ(i);
          if (g > 0.6 && r < 0.9 && bl < 0.35 && g > r) { attr.setXYZ(i, sole.r, sole.g, sole.b); }
        }
        attr.needsUpdate = true;
      }
    });

    // Fingers of an undressed mannequin: curl the racket hand around the grip, relax the free
    // hand. The dressed character is exported with its fingers already posed.
    if (!dressed) for (const side of ['Left', 'Right']) {
      const grip = side === 'Right';
      for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
        for (let j = 1; j <= 3; j++) {
          const bone = b[`${side}Hand${finger}${j}`];
          if (!bone) continue;
          // Fingers point along ±x in rest and bend toward the palm (-y): rotate about z.
          const bend = (grip ? [0.9, 1.1, 0.7] : [0.35, 0.4, 0.25])[j - 1];
          bone.rotation.set(0, 0, side === 'Right' ? -bend : bend);
        }
      }
      for (let j = 1; j <= 3; j++) {
        const bone = b[`${side}HandThumb${j}`];
        if (bone) bone.rotation.set(0, side === 'Right' ? 0.35 : -0.35, grip ? 0.3 : 0.1);
      }
    }

    // Free-hand fingers: exported pose plus a curl (a fist after a won rally, cupped under the
    // ball for a serve). The curl axis is the one that takes the fingers to the palm.
    this.curl = [];
    const curlAxis = new THREE.Vector3().crossVectors(this.palm.Left.d0, this.palm.Left.n0).normalize();
    const thumbAxis = new THREE.Vector3().crossVectors(this.palm.Left.lat, this.palm.Left.n0).normalize();   // across the palm
    for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) for (let j = 1; j <= 3; j++) {
      const bone = b[`LeftHand${finger}${j}`];
      if (!bone) continue;
      const axis = (finger === 'Thumb' ? thumbAxis : curlAxis).clone().applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
      this.curl.push({ bone, base: bone.quaternion.clone(), axis, max: (finger === 'Thumb' ? [0.5, 0.6, 0.6] : [0.9, 1.15, 0.8])[j - 1] });
    }

    // Racket on the right hand: local correction so its world orientation equals the solver's.
    this.racket = makeRacket(color);
    this.racketHolder = new THREE.Group();
    b.RightHand.add(this.racketHolder);
    this.racketHolder.add(this.racket);
    // Bone space is scaled (cm); counter it on the holder.
    const sc = new THREE.Vector3();
    b.RightHand.getWorldScale(sc);
    this.racketHolder.scale.setScalar(1 / sc.x);

    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._world = new Map();
    this.feet = this.solver.feet;
    this.hips = this.solver.hips;
  }

  /** World-space +y and +z of a solver pivot. */
  _axes(obj, y, z) {
    obj.getWorldQuaternion(this._q);
    y.set(0, 1, 0).applyQuaternion(this._q);
    z.set(0, 0, 1).applyQuaternion(this._q);
  }

  /** Desired world rotation for a bone = solverFrame * restFrame^-1 * restWorld. */
  _desired(name, frame, out) {
    return out.copy(frame).multiply(this._q2.copy(this.rest[name]).invert()).multiply(this.restWorld[name]);
  }

  /**
   * @param {import('../entities/player.js').Player} p
   * @param {{x:number,y:number,z:number,inPlay?:boolean}} ball
   * @param {number} dt
   * @param {import('../entities/player.js').Player} [opponent]
   * @param {boolean} [myTurn]
   */
  update(p, ball, dt, opponent, myTurn = true) {
    const s = this.solver;
    s.update(p, ball, dt, opponent, myTurn);
    s.root.updateMatrixWorld(true);
    const b = this.bones;
    const y = this._v, z = this._v2, x = this._v3;
    const desired = this._world;
    desired.clear();

    // Hips: position from the solver, facing from the root.
    const hipsWorld = s.hips.getWorldPosition(new THREE.Vector3());
    this._axes(s.hips, y, z);
    z.negate(); // solver faces -z
    const fHips = frameYZ(y, z, new THREE.Quaternion());
    b.Hips.position.copy(this.armature.worldToLocal(hipsWorld.clone()));

    // Trunk from the torso, neck and head from the head group.
    this._axes(s.torso, y, z); z.negate();
    const fTorso = frameYZ(y, z, new THREE.Quaternion());
    const chestUp = y.clone(), chestFwd = z.clone();
    this._axes(s.head, y, z); z.negate();
    const fHead = frameYZ(y, z, new THREE.Quaternion());
    // The pelvis tips a little with the trunk, the rest of the bend and twist runs up the spine.
    const part = (name, from, to, t) => desired.set(name, this._desired(name, new THREE.Quaternion().slerpQuaternions(from, to, t), new THREE.Quaternion()));
    part('Hips', fHips, fTorso, 0.14);
    part('Spine', fHips, fTorso, 0.42);
    part('Spine1', fHips, fTorso, 0.74);
    part('Spine2', fHips, fTorso, 1);
    part('Neck', fTorso, fHead, 0.45);
    part('Head', fTorso, fHead, 1);

    // Legs: segment direction = pivot -y in world; bend axis = cross(thigh, shin), fallback the body's left.
    const leftW = new THREE.Vector3(-1, 0, 0).applyQuaternion(s.root.quaternion);
    for (const [i, side] of [[0, 'Left'], [1, 'Right']]) {
      const leg = s.legs[i];
      const dT = new THREE.Vector3(0, -1, 0).applyQuaternion(leg.hip.getWorldQuaternion(new THREE.Quaternion()));
      const dS = new THREE.Vector3(0, -1, 0).applyQuaternion(leg.knee.getWorldQuaternion(new THREE.Quaternion()));
      let axis = new THREE.Vector3().crossVectors(dT, dS);
      if (axis.lengthSq() < 1e-4) axis.copy(leftW); else axis.normalize();
      // Keep the axis pointing to the body's left so the knee never flips.
      if (axis.dot(leftW) < 0) axis.negate();
      desired.set(`${side}UpLeg`, this._desired(`${side}UpLeg`, frameYX(dT, axis, new THREE.Quaternion()), new THREE.Quaternion()));
      desired.set(`${side}Leg`, this._desired(`${side}Leg`, frameYX(dS, axis, new THREE.Quaternion()), new THREE.Quaternion()));
      this._axes(leg.foot, y, z); z.negate();
      const fFoot = frameYZ(y, z, new THREE.Quaternion());
      desired.set(`${side}Foot`, this._desired(`${side}Foot`, fFoot, new THREE.Quaternion()));
      // Heel up, toes flat on the floor; in the air they only relax.
      this._axes(s.root, y, z); z.negate();
      part(`${side}ToeBase`, fFoot, frameYZ(y, z, new THREE.Quaternion()), leg.inAir ? 0.35 : 0.9);
    }

    // Arms: direction = pivot -y; bend axis = cross(upper, fore), fallback perpendicular to the arm in the forward plane.
    const fwdW = new THREE.Vector3(0, 0, -1).applyQuaternion(s.root.quaternion);
    const torsoWorld = s.torso.getWorldQuaternion(new THREE.Quaternion());
    for (const [i, side, restAxisSign] of [[0, 'Left', -1], [1, 'Right', 1]]) {
      const arm = s.arms[i];
      const dU = new THREE.Vector3(0, -1, 0).applyQuaternion(arm.shoulder.getWorldQuaternion(new THREE.Quaternion()));
      const dF = new THREE.Vector3(0, -1, 0).applyQuaternion(arm.elbow.getWorldQuaternion(new THREE.Quaternion()));
      let axis = new THREE.Vector3().crossVectors(dU, dF);
      if (axis.lengthSq() < 1e-4) axis.crossVectors(dU, fwdW);
      if (axis.lengthSq() < 1e-4) axis.set(0, restAxisSign, 0);
      axis.normalize();
      // Shoulder blade: lifts with a raised arm, slides forward with a reaching one.
      const out = side === 'Left' ? 1 : -1;
      const lift = THREE.MathUtils.smoothstep(dU.dot(chestUp), -0.35, 0.9) * 0.3;
      const reach = dU.dot(chestFwd) * 0.14;
      desired.set(`${side}Shoulder`, new THREE.Quaternion().setFromAxisAngle(chestFwd, out * lift)
        .multiply(this._q.setFromAxisAngle(chestUp, -out * reach))
        .multiply(desired.get('Spine2')).multiply(this.bladeRest[side]));
      desired.set(`${side}Arm`, this._desired(`${side}Arm`, frameYX(dU, axis, new THREE.Quaternion()), new THREE.Quaternion()));
      desired.set(`${side}ForeArm`, this._desired(`${side}ForeArm`, frameYX(dF, axis, new THREE.Quaternion()), new THREE.Quaternion()));
      // Hand. Racket hand: the handle (solver hand -y, toward the racket head) runs across the
      // palm at GRIP_ANGLE from the knuckle line (squash grip: the V between thumb and index on
      // the top bevel, butt outside the heel of the hand) and the strings face the palm (solver
      // hand +z). Free hand: fingers continue the forearm, palm facing down and toward the body.
      const qH = arm.hand.getWorldQuaternion(new THREE.Quaternion());
      const R = new THREE.Vector3(0, -1, 0).applyQuaternion(qH);
      const N = new THREE.Vector3(0, 0, 1).applyQuaternion(qH);
      const palm = this.palm[side];
      // Free hand: the palm faces down and toward the body, whatever the solver's elbow frame does.
      let Np = N;
      if (side !== 'Right') {
        const bodyRight = new THREE.Vector3(1, 0, 0).applyQuaternion(torsoWorld);
        Np = new THREE.Vector3(0, -1, 0).addScaledVector(bodyRight, 0.7);
        Np.addScaledVector(R, -Np.dot(R));
        if (Np.lengthSq() < 1e-4) Np.copy(bodyRight).addScaledVector(R, -bodyRight.dot(R));
        Np.normalize();
      }
      const e2 = new THREE.Vector3().crossVectors(R, Np).multiplyScalar(palm.s);   // across the handle, in the palm plane
      const a = side === 'Right' ? GRIP_ANGLE : Math.PI / 2;
      const dH = new THREE.Vector3().addScaledVector(R, Math.sin(a)).addScaledVector(e2, Math.cos(a)).normalize();
      const latH = new THREE.Vector3().addScaledVector(R, Math.cos(a)).addScaledVector(e2, -Math.sin(a)).normalize();
      desired.set(`${side}Hand`, this._desired(`${side}Hand`, frameYX(dH, latH, new THREE.Quaternion()), new THREE.Quaternion()));
      if (side === 'Right') { this._handWorld = qH; this._palmDir = dH; this._palmLat = latH; this._palmN = N; }
    }

    const curl = Math.max(s.moodKey === 'won' ? s.moodW : 0, 0.3 * s.serveW);
    for (const f of this.curl) f.bone.quaternion.copy(f.base).multiply(this._q.setFromAxisAngle(f.axis, f.max * curl));

    // Apply: walk the hierarchy so each local rotation is relative to the parent's actual world rotation.
    const applyBone = (bone, parentWorld) => {
      let world;
      const name = bone.name.replace(/^mixamorig:?/, '');
      if (desired.has(name)) {
        world = desired.get(name);
        bone.quaternion.copy(parentWorld).invert().multiply(world);
      } else {
        world = new THREE.Quaternion().copy(parentWorld).multiply(bone.quaternion);
      }
      for (const c of bone.children) if (c.isBone) applyBone(c, world);
    };
    const armatureWorld = this.armature.getWorldQuaternion(new THREE.Quaternion());
    applyBone(b.Hips, armatureWorld);
    this.root.updateMatrixWorld(true);

    if (s.serveW > 0.02) this._holdBall(ball, s.serveW, chestFwd, applyBone);

    // Racket: make its world orientation equal the solver hand's (handle along -y, strings +z).
    const handWorld = b.RightHand.getWorldQuaternion(new THREE.Quaternion());
    this.racketHolder.quaternion.copy(handWorld).invert().multiply(this._handWorld);
    // The racket's origin is the butt of the grip; place it where the Blender grip pose has it.
    const offsetW = new THREE.Vector3().addScaledVector(this._palmLat, GRIP_BUTT.lat).addScaledVector(this._palmDir, GRIP_BUTT.fwd).addScaledVector(this._palmN, GRIP_BUTT.out);
    const sc = new THREE.Vector3(); b.RightHand.getWorldScale(sc);
    this.racketHolder.position.copy(offsetW).applyQuaternion(handWorld.clone().invert()).divideScalar(sc.x);
  }
  /**
   * Before a serve: bend the free arm so that the ball rests in the hand (two-bone IK on the
   * character's own arm, blended over the solver's arm by `w`).
   */
  _holdBall(ball, w, chestFwd, applyBone) {
    const b = this.bones;
    const [la, lb] = this.armLen;
    const shoulder = b.LeftArm.getWorldPosition(new THREE.Vector3());
    // The wrist stays short of the ball (the ball sits in the fingers), under it.
    const target = new THREE.Vector3(ball.x, ball.y - 0.05, ball.z);
    const to = target.clone().sub(shoulder);
    const dist = Math.min(Math.max(to.length() - 0.1, 0.15), la + lb - 0.01);
    to.normalize();
    // Elbow hangs down and a little behind.
    const pole = new THREE.Vector3(0, -1, 0).addScaledVector(chestFwd, -0.35);
    pole.addScaledVector(to, -pole.dot(to)).normalize();
    const cosA = Math.min(1, Math.max(-1, (la * la + dist * dist - lb * lb) / (2 * la * dist)));
    const dU = to.clone().multiplyScalar(cosA).addScaledVector(pole, Math.sqrt(1 - cosA * cosA));
    const elbow = shoulder.clone().addScaledVector(dU, la);
    const dF = shoulder.clone().addScaledVector(to, dist).sub(elbow).normalize();
    const axis = new THREE.Vector3().crossVectors(dU, dF).normalize();
    const mix = (name, q) => { const cur = this._world.get(name); this._world.set(name, cur.clone().slerp(q, w)); };
    mix('LeftArm', this._desired('LeftArm', frameYX(dU, axis, new THREE.Quaternion()), new THREE.Quaternion()));
    mix('LeftForeArm', this._desired('LeftForeArm', frameYX(dF, axis, new THREE.Quaternion()), new THREE.Quaternion()));
    // Palm up under the ball.
    const palm = this.palm.Left;
    const dH = target.clone().sub(shoulder.clone().addScaledVector(to, dist)).normalize();
    const n = new THREE.Vector3(0, 1, 0).addScaledVector(dH, -dH.y);
    if (n.lengthSq() < 1e-4) n.copy(chestFwd);
    n.normalize();
    const lat = new THREE.Vector3().crossVectors(n, dH).multiplyScalar(palm.s).normalize();
    mix('LeftHand', this._desired('LeftHand', frameYX(dH, lat, new THREE.Quaternion()), new THREE.Quaternion()));
    applyBone(b.LeftArm, b.LeftArm.parent.getWorldQuaternion(new THREE.Quaternion()));
    b.LeftArm.updateMatrixWorld(true);
  }
}
