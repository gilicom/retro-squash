# Development

## Requirements

- Node 18 or newer (uses `node:test`, ES modules, `structuredClone`-free code).
- A browser with WebGL for the 3D renderer; any browser for the classic one.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm install` | Installs `three` and `vite`. |
| `npm run dev` | Vite dev server on port 5173 with `--host` (reachable from phones on the LAN). |
| `npm run build` | Production bundle in `dist/` with `base: './'` so it works from any sub-path (GitHub Pages, S3, itch.io). Source maps included. |
| `npm run preview` | Serves `dist/`. |
| `npm test` | Runs `tests/**/*.test.js` with Node's test runner. No test framework to install. |
| `npm run simulate` | Shot/serve landing tables (`tools/simulate.js`). |
| `node tools/play-match.js [difficulty] [n]` | Headless bot-vs-AI matches with statistics. |
| `node tools/rally-trace.mjs [difficulty]` | Headless rally traces: event sequences with player positions, endings, serve returns off the back wall. |
| `node tools/stride-check.mjs` | Footfalls per run from the T to each corner and back, and on keyboard-style runs, through the animation solver (expect 2-4 strides, `R L R` into the back-left corner, no shuffles; `VERBOSE=1` prints where each footfall lands). |
| `node tools/t-and-corners.mjs [difficulty]` | How well the computer holds the T (distance at the opponent's strike), where its shots first bounce by shot type, and rally endings by the last shot played. |
| `node tools/shot-depth.mjs` | Clean landing of each shot type from mid-court and ty/speed sweeps for the drive and the cross. |
| `node tools/match-log.mjs [seed] [difficulty]` | One match rally by rally: winner, fault, last shot, racket contacts, stamina. |
| `node tools/make-icons.js` | Regenerates `public/icons/*.png` (PWA icons) from the favicon design; no image library needed. |
| `npm run deploy` | Builds and force-pushes `dist/` to the `gh-pages` branch (`tools/deploy-pages.js`). |

## PWA build

`tools/vite-plugin-sw.js` runs after the bundle is written: it lists every
file in `dist/` (except source maps), hashes them into a version string and
writes `dist/sw.js` from the template `src/pwa/sw.js`. The worker is
registered only in production builds (`import.meta.env.PROD`), so the dev
server never caches anything. To test offline behaviour: `npm run build`,
`npm run preview`, open the page once, then stop the network in DevTools
(Application → Service workers → Offline) and reload. After a new build the
page shows "A new version is ready"; pressing Update activates the new
worker and reloads. `npm run build` prints the precache size.

The ranking backend is configured in `src/config/backend.js` (public keys
only); while it still holds the placeholders the ranking screen says it is
unavailable and results stay queued in `localStorage`. The database schema
is `supabase/schema.sql`; docs/RANKING.md has the setup steps.

## Tests

| File | Covers |
| --- | --- |
| `tests/ball.test.js` | Bounce decay, containment, collision event data, drag. |
| `tests/shots.test.js` | `aimAt` accuracy under drag, every shot legal from the back, x clamping. |
| `tests/referee.test.js` | Every fault type, serve rules, box alternation, server change, 11/2-point margin, match structure. |
| `tests/match.test.js` | Full seeded games: completion, rally length, variety of endings, both sides scoring, difficulty ordering, stamina use, serve set-up after a point. |
| `tests/ranking.test.js` | Rating formula properties, nickname validation, identity persistence, the offline queue against a fake adapter, aimed-shot targeting. |

Tests are deterministic (seeded `mulberry32` PRNG injected into `Match` and
`AIController`). When a balance change breaks `match.test.js`, run
`tools/play-match.js` to see what moved.

## Balancing workflow

1. Change a constant (`config/physics.js`, `config/difficulty.js`,
   `physics/shots.js`).
2. `npm run simulate` — make sure every shot still lands legally and serves
   reach the receiving quarter.
3. `node tools/play-match.js` — check win ratios (easy > normal > hard), rally
   length, and that rallies end for several reasons.
4. `npm test`.
5. Play it: `npm run dev`, try all three difficulties and both paces.

## Debugging in the browser

`window.squash` is the `Game` instance. Useful:

```js
squash.match.state            // 'serve' | 'rally' | 'point' | ...
squash.match.referee.history  // every rally so far
squash.match.human.stamina
squash.rendererKind           // '3d' | 'classic'
squash.match.serve('lobServe')
```

The browser pauses the game when the tab is hidden (`visibilitychange`); to
drive it from DevTools while hidden, stub `squash.pause = () => {}` and step
with `squash.update(1/60, 1/60)` followed by
`squash.renderer.draw({...})`.

## Pose viewer

`http://localhost:5173/dev/poses.html` renders one player model large, at a
chosen stroke phase, from any angle, with a single render per load (works in
throttled background tabs):

| Parameter | Meaning |
| --- | --- |
| `side` | 1 forehand (default), -1 backhand |
| `phase` | 0..1 position in the swing (0 backswing, 0.22 contact, 0.6 follow-through); omit for the ready pose |
| `prep` | 0..1 backswing preparation blend (ready pose only) |
| `ballY` | ball height in metres (default 0.3) |
| `cam` | camera azimuth in degrees (0 from the front wall, 90 from the player's right) |
| `lunge`, `run` | force lunge depth / running intensity |
| `model`, `file` | `model=1` shows the rigged glTF character driven by the same solver; `file` picks it from public/models (default Xbot.glb) |
| `split` | seconds after the opponent (at the back of the court) starts a swing: 0.05 load, 0.17 in the air, 0.33 landing |
| `push` | seconds after this player's own follow-through begins (the push-off hop): 0.09 in the air |

Example: `dev/poses.html?side=1&phase=0.22&cam=35&ballY=0.3`. Put reference
photographs in `ref/` (git-ignored) and compare.

### Contact sheets of the running game

`dev/sheet.js` captures close-ups inside the real court: `sheet([...])` waits for moments of a live
match, `script([...])` poses a player from made-up state (works in a hidden tab). From the console
of the game page:

```js
const { sheet, script } = await import('/dev/sheet.js');
squash.startDemo();
await sheet([{ t: 0, az: 150, at: (p) => p.swing > 0.72 && p.swing < 0.8 }]);
```

## Conventions

- ES modules, no transpilation, no framework. Plain classes and functions.
- Every module starts with a `@module` JSDoc block explaining its role; public
  functions document parameters with units.
- SI units everywhere (m, s, m/s). Angles in radians.
- Pure core must not import from `render*`, `ui`, `input`, `audio` or touch
  `window`/`document`. The test suite enforces this indirectly by running it in
  Node.
- Formatting: 2 spaces, single quotes, semicolons, trailing commas
  (`.editorconfig`). Line length ~120.
- Strings for the UI go in `ui/i18n.js` in both languages.

## Adding a language

Add a key to `STRINGS` in `src/ui/i18n.js` with every string from `en`, add
`'xx'` to `LANGS`, and a button in the language segment in `index.html`. Set
`dir` handling in `UI.applyLanguage` if the language is right-to-left.

## Deployment

The game is a static site: no server code, no environment variables. The web
manifest and theme colour let it be added to a phone's home screen as a
full-screen app.

- **GitHub Pages (current)**: `npm run deploy` builds and force-pushes `dist/`
  to the `gh-pages` branch, which Pages serves at
  https://gilicom.github.io/retro-squash/. Needs only push rights.
- **Automatic on push**: `.github/workflows/deploy.yml` (kept untracked until
  the `gh` token has the `workflow` scope: `gh auth refresh -s workflow`)
  runs tests, builds and deploys through GitHub Actions; switch Pages to the
  "GitHub Actions" source when committing it.
- **Anywhere else**: `npm run build` and upload `dist/` (relative asset paths,
  works from any sub-folder).

## Versioning

Semantic versioning in `package.json`; notable changes in `CHANGELOG.md`.
