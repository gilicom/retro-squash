/**
 * @module render3d/floor3d
 * The sprung maple floor: baked light, painted lines and a lacquer that reflects the court.
 *
 * - The red lines are drawn by the shader from the floor position, so they stay sharp at any
 *   distance and lie under the lacquer like real court paint.
 * - The reflection is a true mirror image: the scene is rendered from below the floor into a
 *   small target each frame, then blurred vertically and weighted by the Fresnel term, which is
 *   how a lacquered floor smears what stands on it. {@link CourtFloor#reflective} turns it off.
 * - Shadows are a separate shadow-only plane, because the floor itself is lit by the light map.
 */
import * as THREE from 'three';
import { COURT } from '../config/court.js';
import { woodTexture } from './textures.js';

const { W, L, SHORT_LINE_Z, BOX } = COURT;
const f = (n) => n.toFixed(4);

/** Signed distance to the painted lines (m), as GLSL. */
const LINES = /* glsl */`
float lineBox(vec2 p, vec2 a, vec2 b) { vec2 c = (a + b) * 0.5, h = abs(b - a) * 0.5 + 0.025; vec2 d = abs(p - c) - h; return max(d.x, d.y); }
float courtLines(vec2 p) {
  p.x = p.x > ${f(W / 2)} ? ${f(W)} - p.x : p.x;   // the markings are symmetrical
  float d = lineBox(p, vec2(0.0, ${f(SHORT_LINE_Z)}), vec2(${f(W / 2 + 0.1)}, ${f(SHORT_LINE_Z)}));
  d = min(d, lineBox(p, vec2(${f(W / 2)}, ${f(SHORT_LINE_Z)}), vec2(${f(W / 2)}, ${f(L)})));
  d = min(d, lineBox(p, vec2(0.0, ${f(SHORT_LINE_Z + BOX)}), vec2(${f(BOX)}, ${f(SHORT_LINE_Z + BOX)})));
  d = min(d, lineBox(p, vec2(${f(BOX)}, ${f(SHORT_LINE_Z)}), vec2(${f(BOX)}, ${f(SHORT_LINE_Z + BOX)})));
  return d;
}
`;

export class CourtFloor {
  /**
   * @param {THREE.Texture} lightMap
   * @param {number} lightMapIntensity
   * @param {number} anisotropy
   * @param {number} lineColor
   */
  constructor(lightMap, lightMapIntensity, anisotropy, lineColor) {
    const wood = woodTexture();
    wood.anisotropy = anisotropy;
    this.group = new THREE.Group();
    this.reflective = true;
    this.target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 0 });
    this.uniforms = {
      tMirror: { value: this.target.texture },
      mirrorMatrix: { value: new THREE.Matrix4() },
      mirrorOn: { value: 1 },
      lineColor: { value: new THREE.Color(lineColor) },
    };
    const mat = new THREE.MeshBasicMaterial({ map: wood, lightMap, lightMapIntensity });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorld; varying vec4 vMirror; uniform mat4 mirrorMatrix;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 wp = modelMatrix * vec4(transformed, 1.0); vWorld = wp.xyz; vMirror = mirrorMatrix * wp;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWorld; varying vec4 vMirror;
          uniform sampler2D tMirror; uniform float mirrorOn; uniform vec3 lineColor;
          ${LINES}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          float ld = courtLines(vWorld.xz);
          float lw = max(fwidth(ld), 1e-5);
          float paint = clamp(0.5 - ld / lw, 0.0, 1.0);
          float grain = dot(diffuseColor.rgb, vec3(0.333));
          diffuseColor.rgb = mix(diffuseColor.rgb, lineColor * (0.75 + 0.5 * grain), paint * 0.96);`)
        .replace('#include <opaque_fragment>', `
          vec3 V = normalize(cameraPosition - vWorld);
          float fres = 0.10 + 0.62 * pow(1.0 - clamp(V.y, 0.0, 1.0), 2.6);
          if (mirrorOn > 0.0) {
            vec2 m = vMirror.xy / vMirror.w;
            // Smear along the view direction, a little sideways: the lacquer is not a mirror.
            vec3 r = textureLod(tMirror, m, 1.5).rgb * 0.30;
            r += textureLod(tMirror, m + vec2(0.0, 0.012), 2.0).rgb * 0.22;
            r += textureLod(tMirror, m - vec2(0.0, 0.012), 2.0).rgb * 0.22;
            r += textureLod(tMirror, m + vec2(0.004, 0.028), 3.0).rgb * 0.13;
            r += textureLod(tMirror, m - vec2(0.004, 0.028), 3.0).rgb * 0.13;
            outgoingLight = outgoingLight * (1.0 - fres * 0.75) + min(r, vec3(3.0)) * fres * (0.85 + 0.3 * grain);
          }
          #include <opaque_fragment>`);
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, L), mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(W / 2, 0, L / 2);
    this.group.add(this.mesh);

    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.ShadowMaterial({ color: 0x1a0d04, opacity: 0.42, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(W / 2, 0.002, L / 2);
    this.shadow.receiveShadow = true;
    this.shadow.renderOrder = 1;
    this.group.add(this.shadow);

    this.camera = new THREE.PerspectiveCamera();
    this._eye = new THREE.Vector3(); this._look = new THREE.Vector3(); this._up = new THREE.Vector3();
    this._bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  }

  /** Size of the mirror image, from the drawing buffer size. */
  setSize(w, h) {
    const s = Math.min(0.5, 640 / Math.max(w, h));
    this.target.setSize(Math.max(16, Math.round(w * s)), Math.max(16, Math.round(h * s)));
  }

  /**
   * Render the mirror image for this frame.
   * @param {THREE.WebGLRenderer} gl
   * @param {THREE.Scene} scene
   * @param {THREE.PerspectiveCamera} camera
   * @param {THREE.Object3D[]} hide objects that lie on the floor or do not belong in the reflection
   */
  update(gl, scene, camera, hide) {
    this.uniforms.mirrorOn.value = this.reflective ? 1 : 0;
    if (!this.reflective) return;
    // Mirror the camera in y = 0: reflected position, target and up vector.
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    const eye = this._eye.setFromMatrixPosition(camera.matrixWorld);
    const look = this._look.set(eye.x - e[8], -(eye.y - e[9]), eye.z - e[10]);
    const cam = this.camera;
    cam.position.set(eye.x, -eye.y, eye.z);
    cam.up.copy(this._up.set(e[4], -e[5], e[6]));
    cam.lookAt(look);
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    this.uniforms.mirrorMatrix.value.copy(this._bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

    const shown = [];
    for (const o of [this.group, ...hide]) if (o.visible) { shown.push(o); o.visible = false; }
    const auto = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(this.target);
    gl.clear();
    gl.render(scene, cam);
    gl.setRenderTarget(null);
    gl.shadowMap.autoUpdate = auto;
    for (const o of shown) o.visible = true;
  }
}
