# Vision Pro race replay (`visionos/`)

A native visionOS app (SwiftUI + RealityKit) that plays the race files as a diorama in a volume: the board
(aerial photos on the land's relief, the chart on the water, the Golden Gate Bridge), every boat from the 3D page's own models in its own
colours, trim, heel, crew and main names, with play, pause, scrub and speed. Started Dec 2026; the owner's
headset is the target. **Status:** built and run in the Simulator (Dec 2026); the parts added since are listed
under [Known gaps and next](#known-gaps-and-next) until they have been seen there. The Swift package's tests
run on Linux (`swift test`).

## Architecture: the race logic stays in one place

```
static/races/*.json ──► tools/export_ar.mjs ──► ar.json ──► tools/make_ar.py     ──► static/races/ar/*.usdz (AR Quick Look)
  (race files)          (the 3D page's own                 └► tools/make_vision.py ──► static/races/vision/  (this app)
                         sailboat3d.js / rival3d.js)                                         │
                                                                                             ▼ downloaded over HTTPS
                                                         visionos/ReplayCore (Swift, Foundation only)
                                                         visionos/TyponReplay (SwiftUI + RealityKit)
```

- **No race logic in Swift.** `export_ar.mjs` already samples every boat with the page's own `stateAt` and
  trim; `replayOf` there adds an even clock in real time (Typon every 2 s with the true wind, rivals every
  5 s). The app only interpolates between frames, the same way `stateAt` does. A second copy of `prepareRace`
  would drift from the page: pitfall `P20`.
- **The models are the page's.** `make_vision.py` writes the Swan, the J/105 and the generic boat as USDZ in
  their rest pose, each moving part (boom, jib, spin, crew) an Xform at its pivot, exactly the parts the AR
  dioramas animate. Meshes that take a boat's colours are named for their role (`hull_*`, `stripe_*`,
  `kite0_*`, `kite1_*`, `marks_*`, `own_*`); the app repaints them. Each rival's crew and the name on its main
  come from `<race>.extras.usdz`, built by `rival3d.js`, so the hash that picks crew colours lives only there.
  Typon is the page's Typon: her body is `static/models/typon.glb` (the Blender model, loaded by
  `export_ar.mjs` through `typon3d.js`'s `makeTyponBody`), her moving parts from `sailboat3d.js`. The body
  carries its own paint (teak, navy stripes, name), so only her sails take role names.
- **The board is the AR diorama's,** without the boats (`make_ar.build(..., boats=False)`), plus its
  projection (`board` in `<race>.json`): x east, z south of its centre, metres; boats at `boat_scale`.
- **The website hosts the files** (`static/races/vision/`, published with the site), so a new race needs no
  app update. GitHub's AR build (`ar.yml`) writes them after `make_ar.py`. A 3D file is rewritten only when
  what it is made of changed (`board_key`, `extras_key`, the models' `key`), so the repo doesn't fill with
  identical copies; the app checks the same keys against its cached copies.

### The files (`static/races/vision/`)

| File | What |
|---|---|
| `index.json` | the races, newest first, each with `board_key` and `extras_key`; `version` = layout version |
| `models.json` | per model: pivots, jib hinge axis, `boomMirror`, `asymKite`, length; `key` |
| `models/<swan|generic|j105>.usdz` | the boat models, parts at their pivots |
| `<race>.board.usdz` | aerial photos on the relief, chart on the water, edge, bridge (2–6 MB) |
| `<race>.extras.usdz` | per rival `R<i>`: `crew`, `name0` / `name1` (0.3–3 MB) |
| `<race>.json` | label, `board` projection, each boat's look, `replay` frames (0.1–3.3 MB; gzipped by Pages) |

A frame is `[lat, lon, hdg, heel, boom, jib, spin]`, degrees, `spin` null with no kite, the frame null when
the boat is not on the water. Bump `VERSION` in `make_vision.py` and `filesVersion` in
`ReplayCore/Files.swift` together when the layout changes; the app refuses a newer layout and says so.

### How the parts move (`BoatPose`, as `make_ar.py` `add_boat`)

Boat: translate to the board point, turn `-hdg` about +y, then `-heel` about +z, scale `boat_scale`.
Boom: `boom` about +y at its pivot, mirrored (scale x -1) with the boom to port on the rivals (`boomMirror`).
Jib: `jib` about the model's jib axis, mirrored when `jib < 0`, hidden under the kite. Kite: its lead about
+y (the J/105's: `side * (|lead| - 20) / 2` on the sprit), mirrored by side, hidden with no kite. Crew:
mirrored with the boom to port (to windward). Rival main names: `name0` with the boom to starboard, `name1`
to port.

## The Swift side

- `visionos/ReplayCore/`: Swift package, Foundation only: the file types (`Files.swift`), interpolation and
  the board projection (`Replay.swift`), `BoatPose` and `ReplayClock` (`Pose.swift`). Builds on Linux:
  `swift test` there runs the tests. Tests: angles, gaps, the kite through a gybe, the poses, the clock, and
  **parity**: the fixtures (`Tests/ReplayCoreTests/Fixtures/`, written by `make_fixture.mjs` from the vision
  files and the race files) hold what the page's `stateAt` says between frames; the app's interpolation must
  agree (BBS R5: within 0.8 m and 0.7°; Lightship: 2.5 m, and 1 of 1109 samples past 6°, a nearly stopped
  boat swinging round between two fixes). Mutation-tested: dropping the angle wrap, or rounding the frame
  index, fails them. Regenerate the fixtures when the layout changes:
  `node visionos/ReplayCore/make_fixture.mjs <vision race.json> <regatta file> 900 > Tests/.../Fixtures/x.json`.
- `visionos/TyponReplay/`: the app. `ReplayStore` (downloads and caches), `RaceListView` (the races),
  `DioramaView` (the volume, 1 x 0.6 x 1 m, the board 0.22 m below its centre; drag turns it; the controls
  in an ornament underneath), `RaceScene` (loads and paints the boats, attaches the extras, applies the
  poses each frame from `SceneEvents.Update`), `SoundEngine` (the sound, below), `HandGrab` (the hands on
  the wheel, Take Helm).
- `visionos/project.yml`: XcodeGen; `TyponReplay.xcodeproj` is generated from it and committed. Change the
  yml and regenerate (`cd visionos && xcodegen`) rather than editing the project in Xcode. `SoundEngine.swift`
  and `HandGrab.swift` were added to the project by hand, as XcodeGen writes them (no XcodeGen on Linux): a
  regenerate on the Mac gives the same project.

## Building and running (on a Mac)

1. Xcode 16 or later with the visionOS platform (Xcode → Settings → Components).
2. Open `visionos/TyponReplay.xcodeproj`, pick your team under Signing & Capabilities (bundle id
   `com.typonflowracer.replay`, change it if taken), run on the Apple Vision Pro simulator.
3. On the headset: a free Apple account installs it for 7 days; the paid developer programme for a year and
   TestFlight.

The app reads `https://rostape1.github.io/TyponFlowRacer/races/vision/`, so the files must be published
(`tools/publish.sh`) before it shows anything.

## Looks: follow, sun, textures

- **Opens at the first fix.** The replay starts a minute before the gun, often before any boat has a position;
  the app opens at `Replay.firstFix`, so the board is not empty until you press play.
- **Follow Typon** (the View menu: whole race, 4×, 16×, 64×). The board is drawn that much larger around
  Typon and eased after her (`Follow`), and the volume crops the rest. The boats are drawn bigger than life on
  the whole board so they show at all (`boat_scale`); zoomed in that shrinks with the square root of the zoom,
  never below true size (`BoatPose.boatScale`), so at 64× they are about twice life size against the water.
- **Zoomed in, a sea and ribbons.** The board's picture turns to coarse blocks past about 4x, so zoomed in a sea
  surface covers its water, a metre and a half over it, under the land, which rises through it; the boats float on it.
  The tracks are ribbons on the water, in their own colours.
- **The water's look** (Dec 2026) is the page's close water as a RealityKit shader graph: ripples from the page's noise
  tile (`seaNoise`, held to it by `SeaTests`), gust patches, foam broken into lace on the crests and in old streaks along
  the wind, the Bay's grey-green, greener through a crest. RealityKit lights it (the race's sky mirrored, the sun's
  glitter). `tools/make_water.py` writes it as `TyponReplay/WaterGraph.swift` (`--check` looks every node up in the
  MaterialX library, `--glsl` gives the same maths to look at in a browser); `WaterLook` says how the wind drives it. If
  it does not load the water is plain and the console says why. Written on Linux: build it on a Mac.
- **The land is photographed**: the board's land is the USGS aerial photos the page uses (`make_ar.py` `aerial`), its
  water the chart, darkened to match, with its names; hills on a 320-point grid. The AR dioramas keep the paper chart.
  Not there yet: the page's buildings and trees (`city3d.js`, `trees3d.js`).
- **The sun** where it stood at the middle of the race (`sun` in `<race>.json`: azimuth and elevation from
  NOAA's low-precision formulas in `make_vision.py`), a directional light with shadows; none after dark.
- **Typon's textures are the page's** (also in the AR files): her teak planks from `typon.glb` and her worn sails
  from `sailPixels()` (`sailboat3d.js`), carried by `export_ar.mjs` (`model.textures`, meshes with `tex` and
  `uv`) and written by `make_ar.py textured()`. One source, so a change on the page reaches the headset.
- **The rivals' textures** (not in the AR files, which stay smaller): teak planking with caulked seams on
  wood, and sailcloth with panel seams and a laminate scrim on the sails, each a greyscale tile drawn by
  `make_vision.py` (no images in git) plus a normal map, tinted with the mesh's colour through
  `UsdUVTexture`'s `scale`, and mapped by a flat projection in the part's frame. The app tints a textured kite
  rather than replacing its material. Bump `DETAIL_REV` when a tile changes, so the models are written again.

## Views, panel and the immersive mode

- **Which way the board turns** (ReplayCore `Heading`, `boardPlacement`): North up; Wind up (the default),
  the race's mean wind (`Track.meanWind`, from Typon's track) blowing from the far side, so upwind legs sail
  away from you; Chase, Typon's bow away from you, her heading eased (`AngleFilter`, about 2 s) so a tack
  turns the board rather than jumping it. Chase follows her, so it zooms in from the whole board. A board that
  swings round fast is uncomfortable in a headset; Wind up moves nothing but the boats.
- **Highlights**: the start, each bear-away and round-up and the finish (`highlights` in `<race>.json`,
  the same moments the 3D page slows down for); a button jumps to 30 s before each.
- **Instruments** (the panel beside the diorama): Typon's speed over the ground (`Track.knots`, from the
  frames either side), heel, the true wind's angle and speed, and her speed through the race as a chart; tap
  it to go to that moment. Below the numbers, who's ahead, as the page's corner box: `export_ar.mjs` runs the
  page's own `static/js/ahead.js` every 2 s and writes Typon's `ahead` rows, `[boat, metres, seconds|null]`
  (`P20`); `Track.ahead(t0:at:)` picks the six closest in time, leaders first, red ahead and green behind.
- **The course** (`RaceFile.course`, from the page's own `static/js/course.js` run in `export_ar.mjs`): the
  marks Typon rounded as buoys in their colours (banded if two), the estimated start and finish ends in
  orange, each named over it; drawn at the boats' scale, the names a constant size in the view. Over each
  rival its tag: who's ahead in the page's colours when the page shows one, otherwise its name. Past
  Typon's finish the instruments panel shows the page's finish card: the review's headline and each
  rival's gap on the water.
- **Wind arrows** (the **Wind on / off** button, as the page's Wind box): eight on the water round Typon, blowing the way the true wind at her blows, longer in
  more wind.
- **Immersed** (`ImmersiveView`, an ImmersiveSpace, full or progressive): the same scene at true size
  (zoom = 1 / board metres per metre), turned after her heading, with you at her helm (5.9 m aft of the mast,
  her crew hidden) or 30 m behind her with your eyes 8 m over the water. The race's sky stands 20 km round you; the sun casts shadows within 80 m. The diorama's controls drive it: both views share
  one clock (`Playback`), which moves on by real time once a frame whoever ticks it. Immersed, the diorama's board is hidden; its controls and instruments stay. The race list closes on the way in and comes back on the way out. Immersed, the hills and the bridge stand at their real height (the board's `bridge_vex`, the diorama's exaggeration, divided out) and the tracks are thin lines (1.2 m, 0.8 m for the rivals). The waves' pattern follows the zoom (40 m a tile immersed; in the diorama about an eighth of the water in view), and immersed everything is lit by the page's sky (`ImageBasedLightComponent`): `export_ar.mjs` writes each race's `sky` with `sky3d.js` `visionSky` at the sun's height and the race's cloud cover (Open-Meteo's history), 64x32 linear floats with the sun's azimuth in the middle column; the app turns the light to face the sun (`lightWithSky`). Older files without one get the plain gradient. Not yet seen on the headset: if the sun's glint is on the wrong side, RealityKit's middle column is +z, not -z.

- **Riding the waves** (`Sea.swift` in ReplayCore): the 3D page's sea, the same wave trains and `seaHeight`
  (a test holds them to the page's `sea3d.js` within 1e-9 m at 200 points, fixture from `make_sea_fixture.mjs`:
  regenerate it when `WAVES` or `seaState` change there), sized from Typon's wind over the last 10 minutes
  (`seaWind`). Each boat rises and falls on the sea's height where it is, eased the more the faster the water
  goes past (0.15 s at 1x, 0.9 s at 6x), less its mean height; with the waves drawn, at their true height, so
  the boats sit on the surface (on the flat sea, at the boats' drawn scale, so they still visibly ride). Typon pitches
  as she logged it (`pitch` in `<race>.json`, the 3D page's pitchAt, matched to 12 places in a test); the
  rivals pitch on the same swell out of step; a tracker race with no pitch log gets a swell sized by the wind.
  All on real time, so the boats move when paused. Immersed, white foam (particles) trails from each stern.
- **Foam on the crests** (`seaFold`, `seaFoam` and `Foam` in `Sea.swift`, from `sea3d.js` `FOAM`, held by
  `SeaTests`): where the disc folds at a crest from about 12 kn, and white caps. The disc works it out per
  point each frame and the material breaks it into lace.
- **Drifting foam** (`seaDrift` and `DriftFoam` in `Sea.swift`, from `sea3d.js` `DRIFT_FOAM`, held by
  `SeaTests`): the streaks that stay with the water, so the boat is seen to move at 1x. In `ReplayCore` and
  tested; the water's shader graph draws streaks of its own along the wind, at the same drift.
- **Wet bow** (`spray.js` `WET_ZONE`): `make_vision.py` writes a shell over her bow, `wetPort` and `wetStbd`
  in her hull, 3 mm out, its u how wet each point gets; the app draws it black and glossy, see-through by a
  ramp along u, and fades each side with `SprayPool.wet` times `DARK`. The page's shader reads the same zone.
- **Rivals' crews** cross one at a time in a tack, as Typon's (`crewCrossing`): `export_ar.mjs` `peopleOf`
  writes each person apart (`R<i>/crew/p<k>` in the extras), the helm with the boom and the crew a little apart.
- **Bow spray** (`Spray.swift` in ReplayCore, drawn by `RaceScene.stepSpray`): the 3D page's rules from
  `static/js/spray.js` (when the bow slams, how much, which side, each puff's flight, the wetness), held to the
  page by `SprayTests` (fixture `make_spray_fixture.mjs`: regenerate it when `spray.js` changes). Typon only,
  immersed or zoomed in where the waves are drawn; up to 200 puffs as billboards with a soft disc of mist
  (the page's flipbook is not used). The wetness darkens her bow (Wet bow, below).
- **The water moves past Typon** at the replay's rate, at most 6 times her real speed (`SeaDrift`, the page's
  `SEA_PACE`), 3x through a slowed tack, still when paused; at 1x (the speed menu's first choice: the race as
  sailed) her real speed: the water's material is told where `SeaDrift` has it, the same point the
  boats' heave is worked out from, so they ride the waves you see.
- **The waves themselves** (`SeaSurface` in `RaceScene.swift`; `seaSurface`, `seaDisc` in ReplayCore): a disc
  of sea 350 m round Typon, rings close together near her (110 x 160 points), its points moved every frame by
  the page's Gerstner waves (the page's vertex shader, on the CPU, into a `LowLevelMesh`), sharp crests and
  broad troughs. The waves fade to flat toward the disc's edge, where it comes down to the flat sea plane
  under it, and a wave shorter than about three point spacings fades out, or the mesh draws it as facets.
  Drawn only where the main wave is at least 1-3 cm in the view: at Follow 64x and immersed, not at 16x and
  out. The tracks and wind arrows rise over the crests. The flat plane carries the same material past the
  disc's edge. Foam on the crests: above. In the simulator the app takes most of a CPU core in a Debug build; not yet
  measured on the headset.
- **Checking in the simulator** (debug builds only): launch with `-demoRace <id> -demoZoom 64 -demoAt 0.3
  -demoSpeed 10` to open that race, Follow Typon, at 30% of it, playing. With `xcrun simctl launch <sim>
  com.typonflowracer.replay -demoRace BBS2026-R5 …` and `xcrun simctl io <sim> screenshot`, a change can be
  looked at without the headset. `swift test --disable-sandbox` on a Mac (SwiftPM's sandbox fails there).

- **Turns and tacks** (`Crew.swift`, tested on Linux): the boats sail a smooth curve through the 2 s frames
  (Catmull-Rom on position, heading, heel, boom and jib), so the bow swings through a tack without a jerk
  at each frame. Typon's helm and two trimmers are parts of their own (`export_ar.mjs` splits them out;
  `make_ar.py` nests them back in the crew group, so AR is unchanged) and go across the cockpit as the boom
  crosses, up off the seat on the way: the trimmer for the new sheet first, the other half a second after the
  boom. Onboard only the helm is hidden (you are the helm). Her genoa sheets are drawn from the page's points
  (`sheet` in `models.json`: the clew, then car, turning block, primary winch): the working sheet slackens as
  the genoa crosses (released), the lazy one sags to the other side, and the winch handle on the new side turns
  while the jib angle is opening back up (sheeted in). Both from the logged jib angle, nothing else.

- **Typon's crew at work** (Dec 2026): as on the page. The rules are `static/js/crew.js`, copied in `CrewWork.swift`
  and held to it by `CrewWorkTests` (P20; regenerate with `node visionos/ReplayCore/make_crew_fixture.mjs >
  visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/crew.json`). The figures come in pieces from the page's model
  (`crewRig` in `models.json`, `export_ar.mjs` `crewRigOf`); `CrewEntity.swift` bends them, the winch handle goes
  in and turns as on the page (`handleAt`), and the wheel turns in the replay. In Take Helm they work your tacks: they cannot know of
  one before the boom crosses, so they start late and hurry (`lateStart`), and a second tack before they are done
  blends over a second. With a `models.json` from before `crewRig`, the crossing described above is still used, as
  it is for the rivals. Not yet seen running: written on Linux, build it on a Mac.
- **The sky you see** (2027-01-01) is the page's, clouds and sun (`skydome3d.js` `SKY_SEEN`), as it was half way through the race:
  `tools/bake_sky.mjs` draws it once into `tools/skies/<race>.jpg` (run by hand for a new race or a new look; its head says how),
  `make_vision.py` puts it on a dome (`<id>.sky.usdz`, `sky_key` in the index), `ImmersiveView.dress` shows it. It does not
  change during the race, as the page's does. No image yet: the plain gradient.
- **On the page only so far:** the boats' reflection in the sea (`mirror3d.js`), the buildings (`city3d.js`) and the trees (`trees3d.js`).
- **The kite's two** (Dec 2026), as on the page: its trimmer on the windward side deck and one on the guy at the windward
  aft winch, side by side on the rail when the kite is down. `CrewWork.crew` returns five when the model has their anchors
  (`kite_*` in `crewRig.anchors`), three with an older `models.json`. `KiteLog` says how far they are to their places, from
  the log or, at the helm, from the kite since you took over. `crewRig.torsos` stays three long, or the app from
  before them would drop its working crew: the two wear the second one's clothes. The guy leaves the pole's end at
  `spinSheet.tack`; the tails follow `CrewWork.tail` (`guyLines` in `RaceScene.swift`). Not seen in the headset yet.
- **A tack you can watch**: immersed, the replay slows to 3x from 8 race seconds before each of Typon's tacks
  and gybes to 8 after (`Playback.tacks`, the boom's crossings). The boom swings across on a spring (`BoomSpring`,
  about 10% overshoot), the genoa shakes as it crosses the centreline, the forward trimmer's arms go round
  with the winch handle while the other tails (their arms are parts of their own, `trimFwdArms` and
  `trimAftArms`, swung about the axis across the shoulders; nested back in AR), and the lazy sheet stirs.
  Also drawn: the traveller's car with two round black blocks side by side on it and a block under the boom
  (the page's, which the export leaves out, so the app draws them as the page does), the mainsheet's three parts
  between them, and the kite's sheet through
  its turning block to the winch (`mainsheet`, `spinSheet` in `models.json`, from the page's own points).
  The sheets are cylinders in the page's rope colour and thickness (`rope` in `models.json`, from `ROPE`);
  the braid itself shows on the wraps round her primaries and the coils, which are in her model.
  The wheel turns with the rudder at the helm (Take Helm, below).
- **Typon's kite** is textured in the Vision model (`own_panels` in the swan's spin): `export_ar.mjs` panelOf
  exports the sail's texture coordinates and its panels as an image (`panelPixels`, the page's own drawing), so
  the edges are smooth. The AR dioramas keep one colour a triangle.

## Take Helm (sail Typon yourself)

Design: `docs/superpowers/specs/2026-12-15-take-helm-design.md`; phase 1 plan beside it in `plans/`.
**Take Helm** (immersed, at her wheel or from behind her) is the page's "Sail it yourself" (`static/js/sail.js`, `docs/logging-and-playback.md`),
brought over whole on 2027-01-01: you start a minute before the gun (or where she is, once the race is under way), sail
the course round every mark and across the finish, against the real Typon as a see-through ghost and the rivals where they
sailed. The guide, the helmsman, auto trim, the marks, the results and the best time are the page's rules
(`SailItYourself.swift`), held to it by `testSailsLikeThePage` (fixture: `make_sail_fixture.mjs`); `SailSession.swift` puts
them together and is tested on Linux, where a robot that does only what the guide says sails every race to the finish
(`VISION_RACES=<a folder of race files> swift test -c release --filter testEveryRaceCanBeSailed`; without it, the two
shortest). The course comes in the race file as `course.sail` (`export_ar.mjs` `sailOf`): a file from before says "no course".

- **The panel** (`HelmPanel`): one big instruction, the layline line, speed, AWA, true wind, polar %, the next mark's distance and
  bearing, the gap to Typon; Tack or Gybe (orange when it is time), ◀ Port, Starboard ▶; 1×, 2×, 5×, 10× (eases to 2× near
  marks, tacks and the shore, and says so); Auto trim, Helmsman (holds her angle when you let go of the wheel), Voice. At the
  finish, the table, and your best time, kept on the headset.
- **More than the page has:** the voice (`SailCaller` decides what to say, `SoundEngine.say` speaks it), your hands on the
  wheel, and a way round land: with land between you and the mark the guide steers for the furthest point of Typon's own
  track you can see (`SailSession.aim`).
- **The shore** is `static/races/bay_shore.json`. The guide warns 35 s ahead. Aground (on land with more ahead of the bow) she
  stops and the helmsman turns her to open water; with water ahead she sails off. The page has the same test of "aground".
- **The next mark** is a 70 m orange beacon with its name and distance (`tagsAtHelm`); the six nearest rivals and the real
  Typon carry their names and how far off they are. The chart draws the course, numbered, F the finish.

- **The model** (`Sailing.swift`): speed = her ORC polar at your true wind angle (taken down to 0 head to
  wind under the table's 30°) × a factor for each sail's trim against `trimFor` (copied from
  `sailboat3d.js`, parity-tested), the jib's share 0.6 upwind to 0.3 on a reach, the main's alone with the
  kite up; eased (95% in 45 s up, 20 s down: from her logged tacks, as the page's
  `sail.js`, which must stay the same: `testLikeThePage`). The rudder turns her at 0.07°/s per degree per knot (a 1.5 kn
  floor, so she turns at a stop). Heel is her own logged heel at that angle and wind, scaled by speed, plus
  0.6° per degree over-sheeted. The crew hoist the kite after 15 s past TWA 110 and drop it 10 s after.
- **The genoa close-hauled** (the owner, 2026-12-18): under 50° apparent (`JIB_INSIDE_AWA` in `sailboat3d.js`,
  `jibInsideAWA` here) it is sheeted at 13.5° (`JIB_UPWIND`, `jibUpwind` here) to 13.8°, its clew at the rail
  just inside the lifelines; from 50° out, the old angles. `prepareRace` works out the apparent angle from each
  point's TWA, TWS and speed (`awaOf`), so the replay, the AR files and the app all follow it; the app picks
  the sheet's lead by the genoa's angle (`Sheet.lead(jib:)`, inner at 11° or less, so close-hauled it is now
  the outer track). The foot runs along the deck inside the lifelines and outside the shrouds (`footShift`),
  flat at the foot and twisted open up the luff (`JIB_FLAT_FOOT`, `JIB_TWIST`): the sail's mesh carries it, so
  the page, AR and the app all show it. This replaced the 9° inner lead with its foot wrapped round the shrouds.
- **The panel's wind angle is apparent** (AWA, from the bow; the owner, 2026-12-21), what you steer by and
  what the guidance works from. **The genoa luffs** only when eased past its trim, or pointing too high: from
  25° apparent and under, fully head to wind; over-sheeting slows her and heels her more but never shakes it.
  At the helm the shake as the jib crosses the centreline is only under 8° (sheeted at 10° it shook all the time).
- **The trim losses are estimates** (`TrimLoss.estimates`, one table): we log no sheet positions. The panel says so.
- **The guidance**: `SailGuide` over the Helm tab's rules (`HelmRules.swift`) on the model's numbers, no correction chain: one
  sample per 0.2 s, circular means of the signed angles, a tack only after 10 s with the wind on the new side.
- The race's clock runs on past Typon's finish until yours (`ReplayClock.open`).
- **The gap to the real Typon** is a fair race when the race has a tide file: the race's tide carries your boat
  (`Sailing.current`, from `ReplayStore.tide`: `races/tide/<id>.json` on the website, `Tide.swift` a copy of
  `tide.js` held by `TideTests`), as it carried Typon over the ground. With no tide file (tracker races) it
  does not, and the panel says so.
- **"Wowla tacked"** (2026-12-21): a short orange note above the race title on the controls when a rival tacks or
  gybes, for about 6 s of real time at any replay speed. A turn is the wind changing sides on her and staying
  changed 20 s each side, judged against Typon's logged wind (the only wind in the race files); a tack when the
  new side is under 90° off the wind, else a gybe (`Turns.swift` `turnEvents`, found once per race,
  `TurnTests`). Typon herself is not announced. `-demoChart NO` (debug) opens a race without the chart window.
- **The chart window** (2026-12-21; design `docs/superpowers/specs/2026-12-21-minimap-design.md`): a window of its
  own (`ChartWindow`, id `chart`), so you move it by its bar and resize it from a corner, in the replay and at
  the helm; it opens with the race, closing it closes the chart, the controls' **Map** button opens it again
  (`ReplayStore.chartOpen`, `chartScene`). **+** and **−** zoom (the following region times a factor), the
  scope goes back to Typon and the next mark; a pinch works too (Option-drag in the Simulator). NOAA's nautical chart (the web app's default layer, tiles
  where lod = zoom − 2, zooms 2–16; `noaaTileURL`) over Apple's map, which shows where NOAA has no tile or there
  is no network. Typon in orange on her heading, at the helm her real self as a faded ghost, every other boat with
  a position then in blue with its name (`chartBoats`), the marks with the next one ringed, the laylines, and
  her last 10 minutes as drawn. North up, following her and the next mark (`chartRegion`); a pinch or drag
  pauses that for 15 s. `ChartView.swift` (MapKit), `ReplayCore/Chart.swift` (the pure parts, `ChartTests`).
- **Laylines** (2026-12-21; design `docs/superpowers/specs/2026-12-21-laylines-design.md`, plan beside it): the
  two laylines to the next mark on the water (port tack red, starboard green; `LaylineEntity.swift`) and the
  countdown onto the other tack under the guidance ("TACK in 1:20 · 520 m": the time at her speed over the ground,
  so slowing down lengthens it, and the distance, which only closes; "TACK NOW", "OVERSTOOD +0:15 · 40 m", and "ON
  THE LAYLINE" when her course already fetches the mark; GYBE downwind), with the tide's source in small type
  ("tide", "tide missing on part of the line", "no tide: straight lines"). Every leg here is a beat or a run
  (`legHalf`: which half of the wind the mark is in), so the lines stay when she has overstood or the tide has
  bent them; a tack the tide carries her backwards on stops short (`blocked`). Each line reaches back to about the
  boat (1.5 times her distance from the mark, plus a minute), so "tide missing" means missing near her, or over land. The lines are found backwards from the
  mark at Typon's ORC beat or gybe angle and speed, the tide at each point taken when she would be there
  (`static/js/laylines.js`, copied in `Laylines.swift`, held by `LaylineTests`; regenerate with
  `node visionos/ReplayCore/make_laylines_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/laylines.json`,
  and the tide's with `make_tide_fixture.mjs`). The next mark is the course's legs in the order Typon rounded
  them (`course.legs`, `course.js` `courseLegs`), skipping those rounded before you took the helm (`SailCourse`). A reaching mark
  with no switch between upwind and downwind is not a leg. Recomputed every 0.2 s; the countdown's seconds the
  mean of the last 3 s (`SailSession`).
- **The polar is bundled** (`ReplayCore/Sources/ReplayCore/Resources/polar.json`), not downloaded, so it
  works before a publish. The package copies the file itself (`.process`): a folder named `Resources`
  inside the visionOS resource bundle fails code signing ("bundle format unrecognized").
- **The session lives in `Playback`**, shared by the diorama's and the immersive view's scenes, and steps
  once a frame of real time, like the clock.
- **Fixtures:** `node visionos/ReplayCore/make_helm_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/helm.json`;
  regenerate after `build_polar.py --write-js` or a rule change in `helm-logic.js` (`docs/helm.md`).
- **Checking in the Simulator:** `-demoRace <id> -demoAt 0.3 -demoHelm YES` goes aboard and takes the helm.
- **The display** (Typon's B&G on the starboard vent box): a part of its own; the app puts a screen on it drawn
  from models.json's `display` (the page's `DISPLAY`) with AWS, POLAR % and BSP, redrawn when a number changes.
  Speed is her logged speed (at the helm, the model's), POLAR the replay's `pct` per wind row (at the helm, the
  model's `polarPct`). Needs the new `swan.usdz` and replays (AR build + publish). Not checked on a headset yet.
- **The wheel** (phase 2): a part of its own (the Blender body's `wheel` node round the `wheel_hub` anchor,
  `TYPON_LINES.wheel`; the page hangs it on a pivot there, `setWheel`; the export makes it a part with
  `axis` [0, 0, 1]). At the helm it turns with your steering, half a turn each way at full lock (a whole turn
  was too slow to steer by, the owner); still in the replay. **Pinch it and move your hand round the hub** (immersed): it follows (`WheelGrip`, each step
  the short way round, so crossing 12 o'clock does not jump a turn) and stays where you let go. The panel's
  **◀ Port** / **Starboard ▶** move it a step a tap (5° of rudder), **Centre** puts it back; with the helmsman on, letting go holds her wind angle, off, it stays where set. Needs the new `swan.usdz` (AR build + publish); a models.json from before has no
  wheel part and the buttons still steer.
- **Onboard you move with her** (Take Helm or not): her heave and pitch are taken out of the whole world, and
  half her heel (`onboardHeelShare`), about the point on the water under her, eased over ~0.2 s. She stays
  still round you and the wheel where your hand is; the sea and the horizon move. All of the heel tilted the
  horizon 20-30°, hard on the stomach in a headset.
- **Your hands on the wheel** (phase 4, headset only: the Simulator has no hand tracking, where the pinch
  still steers): `HandGrab.swift` runs ARKit's hand tracking while immersed (the wearer is asked once,
  `NSHandsTrackingUsageDescription`). A closed hand (`RimGrab.closed`: index, middle and ring tips within
  7 cm of the palm) on the rim (`RimGrab.onRim`: within 9 cm of it in the wheel's plane, the rim's radius
  from the wheel's own size) holds it; the wheel follows the hands round the hub, one or both, by their
  mean turn (`RimGrip`, each hand the short way round as `WheelGrip`); a hand taking hold or letting go
  starts the grip again from where the wheel is, so it never jumps. `RimGripTests`.
- **Next:** phase 3, your times at the marks against the real Typon and the fleet (the course's buoys are
  drawn, the timing is not built).

## Sound

Vision only (the 3D page has none). `Sound.swift` in ReplayCore: `SoundMix` turns the moment (the apparent
wind, her speed through the water, the bow's slam from `Spray.slam`, the winch being ground as the sheets
show it, the genoa shaking) into levels, and `SoundSynth` makes the sounds from noise, so no audio files:
wind in the rig (gusting, brighter as it blows harder, a whisper at 5 kn apparent, loud at 25), the water
past the hull (swelling with the waves), a splash when the bow slams (over 2 of the bow's usual spread), the
winch's ratchet while grinding (14 clicks a second), the genoa flogging as it crosses. The levels ease over
0.15 s, so nothing clicks. `SoundEngine.swift` plays it through `AVAudioEngine` (one `AVAudioSourceNode`),
in the ambient category: it mixes with other sound and keeps to the silent setting. The immersive view's
scene drives it while it is open, otherwise the diorama's at 0.3 of the level. Paused, only the wind. At the
helm, from the model's speed and wind. **Sound on / off** in the controls. `SoundTests` (levels, loudness,
full scale, the splash dying away, the ratchet's rate).

## Props from a picture (`tools/asset-gen/`)

Buoys, marks and dock items can be made on a Mac from one picture: ComfyUI with Hunyuan3D 2.1, then a Blender
script that sets the size in metres, reduces the triangles, paints and writes a USDZ in the app's frame (y up, metres,
y = 0 at the waterline). **The model's licence excludes the EU, the UK and South Korea for the props too**, so they
go neither into this public repo nor into `static/races/vision/`, which Pages serves worldwide. Steps, licence and
what was tested: [tools/asset-gen/README.md](../tools/asset-gen/README.md). First real run on a Mac 21 Dec 2026:
a buoy and a crew figure, after two fixes (`P53` memory on the Mac, `P54` ComfyUI's folded meshes). No prop is in
the app yet.

**Crew figures that move** (Dec 2026): a crew member's photo becomes a figure with a skeleton measured from its own
body (`crew_rig.py`, 24 joints, 19 that bend), a cleaned photo texture (`crew_texture.py`) and a test move; steps
in the README. The first, the helmsman, is in `~/Documents/typon-props/` on the owner's Mac, outside the repo for
the licence. Next: drive it from `CrewWork.swift`'s poses, with a switch between it and the code-built crew.

## Known gaps and next

- Compiled and run in the simulator (Dec 2026). Not yet checked there: the sun's light and shadows, the
  textures (that RealityKit honours `UsdUVTexture`'s scale as the tint), Follow Typon.
- Not yet seen in the simulator: the bow spray, who's ahead, the buoys, tags, finish card, the rivals' crews
  crossing, the foam and the wet bow, the sheets in rope colour, the sound. Not yet on the headset: the
  hands on the wheel.
- Next: the frame time on the headset (the disc now also works out the foam per point each frame); the
  light through the crests. Take Helm as the page's (2027-01-01) and the cloudy sky were written on Linux: the app itself has
  not been built since, nor seen.
