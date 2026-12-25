# Rendering

The game renders with one WebGL renderer built on Three.js
(`src/render3d/`). Its interface to the game is:

```js
resize()                 // fit to the canvas CSS size and device pixel ratio
draw({ ball, players, effects, dt, inPlay, turn })
floorPoint(sx, sy)       // court {x, z} under a screen point, or null
dispose?()
```

If WebGL is unavailable the game shows an explanatory panel instead of
starting (the earlier 2-D canvas renderer was removed).

## 3D renderer (`src/render3d/`)

Built on Three.js (r170). Output is sRGB with ACES filmic tone mapping,
filtered shadow maps and MSAA.

### Scene (`court3d.js`)

| Element | Implementation |
| --- | --- |
| Floor (`floor3d.js`) | One maple texture for the whole court (`textures.woodTexture`, 76 boards, no repeats so no seam), lit by its light map. The red lines are computed in the shader from the floor position, sharp at any distance. A **mirror pass** renders the scene from below the floor into a small target (half resolution, at most 640 px); the shader smears it vertically and weights it by the Fresnel term, which gives the lacquer sheen. Shadows fall on a separate shadow-only plane. |
| Walls | Planes with their own plaster texture each (fine tooth, mottling, old ball marks), lit by light maps. Side walls carry a shadow-only plane up to 2.6 m. |
| Wall markings | Flat 5 cm strips (`bar(a, b, normal)`) lifted 4 mm off the surface, including the diagonal side-wall out lines. |
| Tin | Painted panel with the game's name, 2 cm proud of the wall, red top line. |
| Glass back wall | A faint sheen texture, hairline panel joints and a thin translucent out line: it stands between the camera and the players, so it must not hide them. Corner posts, beam, sill. |
| Ceiling | Dark plane with eight light panels in two rows. |
| Arena (`arena3d.js`) | Raked stands with a blurred, dim crowd on both sides, hall floor and lamps; unlit textures, seen past the court's edges. |

### Light (`lightbake.js`)

The court is an empty box lit by rectangular panels, so its light is **computed at start-up**
instead of approximated with real-time lamps: the surfaces are split into 0.8 m patches, the
panels light them, four bounces are exchanged between them (radiosity), and the result is gathered
into a small half-float light map per surface (24-36 texels a side, about 25 ms on a desktop). This is
where the darker corners, the brighter middle of the walls and the warm floor bounce come from.
The court's materials are then unlit (`MeshBasicMaterial` + `lightMap`) and cost almost nothing.

Players, rackets, ball and the metal frame are lit by an environment map captured from the same
solution (PMREM of a box with the baked average colours and the panels), one shadow-casting key
light from above (2048² map fitted to the court) and a weak cool rim light.

### Players (`player3d.js`)

A procedural humanoid built in `body3d.js`: an elliptical lathe torso
(waist, ribcage, chest, trapezius) wearing a jersey texture with a fabric
weave, chest band, side panels and a number on the back, deltoid caps, neck,
a head with skull, jaw, nose, eyes with pupils, brows, ears, hair and a
headband, striped shorts, muscled lathe limbs (biceps, forearm, quadriceps,
calf) with joint spheres, hands with a thumb, wrist bands, striped socks and
shoes with a toe cap, lace stripe and sole; the skin has a subtle noise
texture. Pivots: hips → torso → head, two shoulder → elbow → hand chains and
two hip → knee → foot chains. The two players get different jersey numbers,
skin and hair.

**Racket**: the game loads `public/models/racket.glb`, modelled in Blender
(`racket-model.js`; 14k triangles, materials `RacketFrame`, `RacketGrip`,
`RacketAccent`, `RacketStrings`; accent and strings are recoloured per
player). It was built by script through the Blender MCP connection to the measured
proportions of a real racket (Tecnifibre Carboflex photo in `ref/`): 685 mm
long, 178 mm octagonal grip with collar and butt cap, 130 mm shaft with two
accent bands, a slim flattened throat the two frame arms sink into, a 375 mm
teardrop head whose 210 mm maximum width sits 150 mm below the tip, a 13 ×
17 mm beam (deeper than wide), a bumper at the tip, a small throat bar and
real string tubes (14 mains × 18 crosses reaching down to the throat); 26k
triangles. Preview: `docs/design/racket-render.png`. If the file is
missing, the procedural racket below is used.

**Procedural racket** (`racket3d.js`, fallback): built to real proportions (68.5 cm): a 21 cm grip
with a wrapped-tape texture, collar and coloured butt cap, slim clear-coated
graphite shaft with accent bands, open throat with two struts, a bridge and a
dampener, a teardrop head swept as an aero (wider than deep) tube along a
Catmull-Rom outline (27 × 20 cm), a bumper strip in the player's colour, and
a string bed cut to the head shape with a 14 × 18 string texture. In both
rackets the group origin is the butt of the grip; the head is along −y and the
string normal is +z.

**Grip** (`skinned-player.js`): the solver gives the racket direction (hand
−y) and the string normal (hand +z). The character's hand is turned so that
the handle crosses the palm at `GRIP_ANGLE` (18°) above the knuckle line,
toward the thumb, and the strings face the palm; the butt of the grip is then
placed at `GRIP_BUTT` in the palm frame (lateral toward the thumb, along the
fingers, out of the palm), the values measured on the Blender character whose
fingers are exported already curled around the handle. The palm side of a
rest pose is detected as the side facing the hips (A-pose and T-pose hands
hang palm-in / palm-down). The free hand continues the forearm. Stroke
keyframes keep the racket 55-70° off the forearm, the cocked wrist of a real
squash grip, never in line with the arm.

**Arm posing** is direction based rather than Euler based: a stroke keyframe
gives, in the torso's yaw frame, where the elbow is relative to the shoulder
(E), where the wrist is relative to the elbow (W), where the racket points
(R) and which way the strings face (N), plus the free arm (LE, LW), body yaw
and forward lean, hip drop, stance width and knee bend. `_poseArm` converts
the vectors to joint quaternions (`setFromUnitVectors` for the segments, a
basis matrix for the racket) and compensates the torso's forward lean so a
level racket stays level when the body bends over the ball. Keyframes can be
read straight off a photograph.

**Stroke keyframes** were taken from three reference frames of a forehand
filmed from behind (kept out of the repository):

| Phase (t) | Forehand pose |
| --- | --- |
| 0 preparation (frame 1) | Hips and feet turned **90° to the right side wall**, shoulders a little further; left foot forward toward the front wall and right foot back with the heel up, knees bent; elbow at shoulder height out to the side, forearm vertical, racket head straight up above the shoulder; free hand pointing forward-down at the ball; eyes on the ball. |
| 0.24 contact (frame 2) | Hips still side-on, shoulders opening to the front wall; **both** knees bent deep, hips ~55 cm, body bent ~45° over the front (left) foot; arm extended to the ball at ankle height, racket level with the ball, strings facing the front wall; free arm trailing behind. Lower balls pull the arm and the body further down; head-high balls (volleys) are played standing taller with the extended arm at shoulder height. |
| 0.62 follow-through (frame 3) | Body rotates to face the front wall, racket comes up high on the left side with the elbow bent, weight on the front foot, back leg trailing; free arm tucked back. |
| 1 ready | Square to the front wall, racket up in front with the free hand near the throat, knees bent, feet wide. |

The backhand mirrors the set and turns the body 90° to the **left** wall; its
preparation comes from backhand volley frames: elbow bent across the chest at
shoulder height, racket head up and back behind the head, free arm bent in
front. The swing lasts 0.5 s; the ball is launched at t = 0 by the
simulation, so contact at t = 0.24 is 0.12 s later.

**Stroke timing** (`DOWN`, `THROUGH` in player3d.js): the channels do not move together. Hips
lead, shoulders follow, then elbow, forearm and last the racket, which is still laid back late
in the downswing and whips through the ball (progress = u^p with p from 1.15 for the hips to 2.4 for
the racket). Every channel is on the contact pose at contact and at its highest speed there,
then spends it in the follow-through; earlier the swing eased to a stop at the ball.

**Between and around strokes**: the trunk leans into a start and back against a stop (smoothed
acceleration), the shoulders and the free arm swing against the striding legs, the gaze moves
smoothly, a waiting player bobs on the balls of the feet. `Player.mood` ('serve', 'won', 'lost', set by the
match) drives the serve stance, a fist and raised head after a won rally, dropped
shoulders after a lost one.

**Preparation while running**: as soon as it is a player's ball (the game
passes `referee.turn` to the renderer), the racket arm takes the frame-1
preparation on the side the ball is on, even at full run; the body turn,
stagger and knee bend of that pose fade with running speed so the legs keep
running until the lunge. The opponent, running back to the T, does not prepare.

A development page, `dev/poses.html`, renders the model large at any phase and
camera angle for side-by-side comparison with photographs (see
DEVELOPMENT.md).

`PlayerModel.update(player, ball, dt)` poses the rig from simulation state
only (position, velocity, target, swing, run phase). The poses are modelled on
squash movement as taught by coaches (split step, lunge, recovery to the T;
see Control the T, *A blueprint for moving like the pros*, and Squash
Magazine's movement series, both linked in the README):

| Situation | Pose |
| --- | --- |
| **Ready stance** (slow or still, ball in play) | A squat on the T: both feet toward the front wall, a little wider than the hips, knees well bent (hips ~13 cm lower than standing), forward lean, racket up in front, a slow breathing sway. While waiting for the opponent's shot the body stays square to the front wall and only the head turns to watch; the body turns toward the ball once it is this player's. A running body straightens the knees. |
| **Split step** (timed to the opponent's contact) | Triggered by the start of the opponent's swing (its contact comes 0.12 s later): the knees load for 0.09 s (3.5 cm dip), then both feet leave the floor for 0.2 s (6 cm hop, toes pointing down) so the player is in the air as the racket meets the ball and lands ~0.17 s after it, feet 9 cm wider each, the knees absorbing the landing (hips 7 cm down, 0.3 s). The first stride pushes straight off that landing (the run's first footfall leaves as soon as the feet are down). In the air the feet re-centre under the body; no footfall starts while airborne. Never on a timer. |
| **Side shuffle** (movement mostly along x) | Body stays square to the front wall; the lead leg steps out and the trailing leg closes; torso leans into the direction. No running stride. |
| **Running forward** (toward the front wall) | Short quick strides, strong knee fold behind, forward lean, left arm pumping; the racket is prepared early (raised further as speed grows). Vertical bob is kept small: good movement is quiet. |
| **Backpedalling** (toward the back wall) | Shorter strides under the body, body opened toward the corner it is moving to. |
| **Back corner** (ball within 1.7 m of the back wall, this player's ball) | The body turns further toward the back wall for the preparation (forehand 43°, backhand 26° past the usual turn) so the ball is dug out facing the corner, the turn unwinding through the swing; the hips are kept 0.5 m off the back wall and 0.45 m off the side walls (`BOUNDS`), so the body never backs through the glass. |
| **Push-off** (after this player's own shot, when the rally goes on) | A smaller hop (2.5 cm, 0.18 s) at the follow-through: the feet come out of the lunge and under the body (the lunge releases faster in the air), a light landing (hips 3 cm down, 0.22 s), then the jog back to the T. |
| **Lunge** (last 0.9 m before the target while moving fast, or reaching for a ball during the stroke) | Hips drop ~22 cm, the front leg extends toward the ball with a deep knee bend, the back leg trails extended behind along the lunge, torso over the front knee, free arm out for balance. When it is this player's ball the lunge is made on the stroke's front foot (right foot for a backhand), so no stance change is needed before the swing; arrived early, the lunge is held until the ball comes (no standing up and stepping about). In the stroke the lunge goes toward the front wall for a mid-court ball and toward the ball itself in a back corner. |
| **Stroke** | Shoulders and hips turn toward the side wall on the ball side; high backswing → contact out in front at 30 % → follow-through across the body at 75 % → back to ready. Lift adapts to ball height (low balls are scooped). Forehand and backhand are mirrored sets. |

**Footsteps**: feet never slide. Each foot has a planted world position.
Its rest position is computed under the hip (spread by the stance, staggered
and pushed by the stroke pose or lunge, led ahead by 0.12 s of velocity).
When the planted foot is farther from its rest than a stride threshold
(0.14 m + 0.08 m per m/s, up to 4 m/s) and the other foot is planted, it
lifts and swings in an arc (duration 0.14-0.30 s, shorter when faster;
height 4-16 cm) to the rest position and plants there. The legs are then
solved with two-bone IK from the hip height to the ankle (knee bending
forward), the foot kept flat with toes down during the swing and the back
heel raised in a stroke stance. The hips drop when the feet are far apart so
the legs can reach, which is what makes a lunge low. A teleport (new rally)
resets the feet under the body.

**Footfalls** (`player3d.js`, strides section and `_planStrides`): a run
is a sequence of discrete footfalls driven by the distance the hips have
covered, not by time, so a planted foot never slides and each footfall lands
exactly where the body is when it gets there (its landing point is re-aimed
every frame until it touches down). Squash footwork is economical: a split
step and then 2-4 footfalls from the T to any ball, the last one the lunge.
When a run starts (target more than 0.7 m away) the footfalls are laid out
from the distance: the last footfall is the lunge, landing where the stroke
stance wants its front foot (the right foot for a backhand, so into the
back-left corner it is right-left-right); the footfall before it ends about
0.6 m behind the hips as the back leg of that stance; the footfalls up to
there are spaced evenly, about 1.3 m apart (never more than 1.55 m), and
alternate back from the lunge foot. The first footfall leaves at once (off
the split-step landing), the following ones when the hips are 0.3 m past the
foot that made the one before last, each landing 0.3-0.4 m ahead of the hips
with a 9-16 cm heel lift and toes down; the hips are lowest at mid-stance and
a little up in flight. The plan is re-laid when the target moves by more than
0.6 m (footfalls already made keep their slot). Without a destination (the
keyboard keeps the target just ahead of the body) footfalls roll on at a
length set by the speed (0.8-1.35 m). No shuffle steps start while a run is
on or starting; the step system only takes over once the run is over, and
once settled in a stroke or lunge stance the feet stay where the last
footfall left them unless the stance has really moved (0.6 m). The physics
player overshoots its target by a few centimetres and drifts back at about
0.5 m/s; a run is never started on that. `node tools/stride-check.mjs`
counts footfalls per run (expect `R L R` into the back-left corner and no
shuffles; `VERBOSE=1` prints where each footfall lands).

**Body orientation**: the body follows the ball. When it is the player's
ball the hips turn 90° to the stroke's side wall as soon as they start
moving to it (the turn is reduced by only 30 % at full run); between shots
the body half-turns toward the ball and the head completes the turn.

Every other parameter (run, lateral, forward, backward, lunge, facing) is
smoothed with an exponential approach so poses blend instead of snapping.

Joint sign conventions are documented at the top of `player3d.js`; knees
only ever bend backwards.

### Rigged character (`skinned-player.js`)

When the character file (`CHARACTER_URL`, by default
`public/models/Xbot.glb`) loads, the procedural bodies are replaced by a
rigged glTF character on the standard **Mixamo** skeleton (bones named
`mixamorig<Name>`, T-pose). The rest facing (left hip → right hip × up)
and every bone's rest orientation are read from the file, so both +z and
-z facing exports and non-identity bone rotations work. The
procedural `PlayerModel` keeps running as an invisible **solver**, built
with the character's own bone lengths (thigh, shin, ankle height, hip
width, hip height read from the rest pose) so the footstep IK plants the
feet where the mesh's feet are.

After each solver update every body segment yields a world direction and a
bend axis (knee/elbow axis = cross of the two segments, with a fallback
when straight), and the matching bone is rotated so that its rest direction
and rest bend axis land on them: `world = frame(solved) · frame(rest)⁻¹ ·
restWorld`, applied top-down so each local rotation is relative to the
parent's actual rotation. Hips take the solver's position and facing; What
the solver keeps rigid is spread over the bones a body has: the trunk's lean and twist
runs up Hips 14 %, Spine 42 %, Spine1 74 %, Spine2 100 %, the neck takes 45 % of the head
turn, the shoulder blades lift with a raised arm and slide forward with a reaching one, the
toes stay flat while the heel lifts. The racket-hand fingers are exported around the grip; the
free hand curls into a fist after a won rally and, before a serve, holds the ball
(`_holdBall`, two-bone IK on the character's own arm).
The racket hangs from the right hand bone with the correction that makes
its world orientation equal the solver's hand (handle along the forearm,
strings facing the solver's palm normal).

**The player** (`public/models/player.glb`, 2 MB) was built in Blender
through the MCP connection from `docs/design/character-brief.md`:

- Body: MPFB (MakeHuman for Blender) base mesh, macros gender 1.0, age 0.45,
  muscle 0.8, weight 0.5, height 0.62, proportions 0.7; shape keys baked into
  the mesh (so the GLB carries no morph targets); MPFB's `mixamo` rig with
  weights (`mixamorig:*` bones, A-pose); the procedural v2 skin baked to a
  2048 px diffuse texture with Cycles and exported through a plain
  Principled material (JPEG in the GLB).
- Kit: shirt, shorts, socks and shoes are extracted from the body's own
  faces by height/width rules, offset along the vertex normals and given a
  Solidify thickness, so they fit exactly and share the body's weights;
  colours are **vertex colours** (black kit, lime piping on the shoulders,
  side seams, a chest patch, a shorts stripe, a sock ring, a shoe stripe).
  Hair is a solidified cap of scalp faces; eyes are MakeHuman's eye helper
  spheres with small iris spheres; headband and wristbands are tori weighted
  to the head and hand bones.
- Kit colours (`KITS` in skinned-player.js: cloth, accent and outsole per piece): you wear a lime
  shirt with navy panels, navy shorts, white shoes; the computer an orange shirt with white
  panels, black shorts, blue shoes. The shirt carries the team colour so the players stay telling
  apart; hair and skin tone are set per player.
- The shirt and shorts are painted **in 3D** (`kit-material.js`): the shader computes the design
  (side panels, raglan stripe, cuff, tonal hem pattern, chest mark, back number) from the
  garment's rest-pose position, plus a soft fold relief. No UV seams, sharp at any distance, no
  texture memory except the small number canvas. The shoes still recolour their painted texture
  (black cloth, lime accent). The Xbot mannequin is the fallback and is tinted as a whole.

The Blender scene is kept in `tools/blender/squash-assets.blend`
(git-ignored, large) for further work. Any other Mixamo-rig character can
replace the player: drop a GLB into `public/models/` and point
`CHARACTER_URL` at it. (Ready Player Me's avatar CDN no longer resolves.)

### Ball and effects (`effects3d.js`)

`BallEffects` owns everything transient; all of it is pooled. `Match.effects` is a list of events
since the last frame (`{x, y, z, kind: 'mark' | 'floor' | 'ring', speed}`) that the renderer empties.

- Ball: 5 cm black club ball, stretched along its flight with speed and squashed for a moment
  against whatever it hits.
- Streak: a tapered camera-facing ribbon through the last 15 positions, in the colour of the player
  who hit it, stronger with speed.
- Impacts: a ring and dust on the floor, dust off the walls, a flash ring and sparks on the
  strings, all scaled by the ball speed. The last 60 ball marks stay on the walls.
- Contact shadows: a soft blob under the ball, under each foot (fading as it lifts) and under
  each body, on top of the shadow map.
- T marker: a ring on the floor that fades in during play and pulses when the human is away
  from the T.

### Camera

A broadcast-style perspective from behind the glass. `resize()` places the
eye (landscape: 3.6 m high, 3.3 m behind the glass; portrait: 4.3 m / 2.0 m),
looks at a point near the front wall, then **fits the field of view**: it
measures the angular extent of the eight court corners in camera space, pitches
the camera to centre them, and sets `fov` from the larger of the vertical span
and the horizontal span converted through the aspect ratio. A small extra tilt
leaves room for the HUD. During play the camera drifts up to 38 cm sideways
toward the ball while turning back to the middle of the court (an orbit, not a
pan), and hard strokes give it a kick of up to 4.5 cm.

`floorPoint` ray-casts the pointer through the camera against the plane y = 0.

## Performance notes

- Measured on Intel integrated graphics at 1280 × 760, pixel ratio 1.5: 9.3 ms per frame with the
  floor reflection, 5.5 ms on the step without it. Pixel ratio is capped at 2.
- **Adaptive quality** (`Renderer3D._adapt`): when the median frame is longer than 21 ms the
  renderer steps down (resolution ×0.8, then no reflection, then ×0.62). Each step is a trial: if the
  frame time does not improve by 12 %, the GPU is not what is slow, and the step is taken back.
- Textures are generated once on a canvas (no network requests).
- `document.hidden` pauses the game, so background tabs do not burn battery.
