/**
 * Contact sheet of the running game: close-ups of a player at chosen moments of a live match,
 * for checking the animation in context. From the console of the game page:
 *
 *   const { sheet, when } = await import('/dev/sheet.js');
 *   squash.startDemo();
 *   await sheet([{ t: 0, az: 150, at: (p) => p.swing > 0.72 && p.swing < 0.8 }]);
 *
 * `t` player index, `az` camera azimuth in degrees (0 = from the front wall, 180 = from behind),
 * `at(player, match, model)` the moment to capture (first frame it is true; gives up after 25 s).
 * Call `sheet(null)` to remove the sheet.
 */
export const when = (f, ms = 25000) => new Promise((done) => {
  const t0 = performance.now();
  const tick = () => (f() || performance.now() - t0 > ms ? done() : requestAnimationFrame(tick));
  tick();
});

export async function sheet(list, { w = 320, h = 420 } = {}) {
  document.getElementById('sheet')?.remove();
  if (!list) return;
  const { renderer: R, match } = window.squash;
  const out = document.createElement('canvas');
  out.id = 'sheet'; out.width = w * list.length; out.height = h;
  out.style.cssText = `position:fixed;left:0;top:0;z-index:9999;width:${out.width}px;height:${h}px`;
  document.body.appendChild(out);
  const ctx = out.getContext('2d');
  for (let i = 0; i < list.length; i++) {
    const { t = 0, az = 30, dist = 3.6, at = () => true } = list[i];
    const p = match.players[t];
    await when(() => at(p, match, R.models[t]));
    const cam = R.camera.clone();
    const a = az * Math.PI / 180;
    cam.fov = 34; cam.aspect = w / h; cam.near = 0.05;
    cam.position.set(p.x + Math.sin(a) * dist, 1.35, p.z - Math.cos(a) * dist);
    cam.lookAt(p.x, 0.95, p.z);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const glass = R.court.glass.filter((g) => g.visible);
    glass.forEach((g) => { g.visible = false; });
    R.gl.render(R.scene, cam);
    glass.forEach((g) => { g.visible = true; });
    ctx.drawImage(R.gl.domElement, i * w, 0, w, h);
  }
}

/**
 * The same, scripted instead of live (works in a hidden tab): poses player `t`'s model from a
 * made-up state. Each entry gives the state changes over time and the seconds to run before the
 * capture: `{ az, secs, p: (time) => ({...player fields}), ball: (time) => ({x,y,z,inPlay}), myTurn }`.
 * Pause the game first (`squash.pause()`).
 */
export function script(list, { w = 213, h = 300, t = 0, dist = 3.6 } = {}) {
  document.getElementById('sheet')?.remove();
  const { renderer: R } = window.squash;
  const m = R.models[t];
  R.models[1 - t].root.visible = false;
  const cols = Math.min(list.length, Math.floor(1280 / w)), rows = Math.ceil(list.length / cols);
  const out = document.createElement('canvas');
  out.id = 'sheet'; out.width = w * cols; out.height = h * rows;
  out.style.cssText = `position:fixed;left:0;top:0;z-index:9999;width:${out.width}px;height:${out.height}px`;
  document.body.appendChild(out);
  const ctx = out.getContext('2d');
  list.forEach((e, i) => {
    const base = { x: 3.2, z: 6, vx: 0, vz: 0, speed: 4.4, reach: 1.1, swing: 0, swingSide: 1, mood: null, stamina: 1 };
    let p, ball;
    for (let s = -0.6; s <= e.secs; s += 1 / 60) {
      p = { ...base, ...e.p?.(Math.max(0, s)) };
      p.targetX ??= p.x; p.targetZ ??= p.z;
      ball = { x: p.x + p.swingSide * 0.8, y: 0.5, z: p.z - 0.4, inPlay: true, ...e.ball?.(Math.max(0, s)) };
      m.update(p, ball, 1 / 60, undefined, e.myTurn ?? true);
    }
    const cam = R.camera.clone();
    const a = (e.az ?? 40) * Math.PI / 180;
    cam.fov = 32; cam.aspect = w / h; cam.near = 0.05;
    cam.position.set(p.x + Math.sin(a) * dist, 1.3, p.z - Math.cos(a) * dist);
    cam.lookAt(p.x, 0.95, p.z);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const off = [...R.court.glass, ...R.fx.flat].filter((g) => g.visible);
    off.forEach((g) => { g.visible = false; });
    R.fx.ball.position.set(ball.x, ball.y, ball.z);
    R.gl.render(R.scene, cam);
    off.forEach((g) => { g.visible = true; });
    ctx.drawImage(R.gl.domElement, (i % cols) * w, Math.floor(i / cols) * h, w, h);
  });
  R.models[1 - t].root.visible = true;
}
