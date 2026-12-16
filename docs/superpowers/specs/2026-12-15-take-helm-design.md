# Take Helm: sail Typon yourself in the Vision Pro app

Status: design, approved approaches (2026-12-15). Builds on the Vision Pro race replay (`docs/visionos.md`).

## Why

The owner wants two things from one mode:

1. **Learn to drive and trim to the polar.** Steer by the Helm tab's guidance and set the jib and the main,
   and see the boat's speed answer, as a percentage of Typon's ORC polar.
2. **Test tactics against the real race.** Tack or bear away sooner or later than the crew did, and see how
   the race would have gone, with every other boat still sailing exactly as it did.

For both, the boat's speed **must** depend on how she is steered and trimmed. A mode where the speed is the
polar whatever you do teaches nothing and tests nothing.

## Goals

- A **Take Helm** button in the immersive Onboard view. Pressed at any moment of a race, you take over Typon
  from her logged position, heading and speed at that moment.
- From then on the race clock runs at 1x (pause allowed). The wind is **Typon's logged true wind** at that
  race time (`Track.wind`). Every rival sails its logged track, unchanged.
- You steer with the wheel. Speed comes from the polar at your true wind angle, multiplied by how well
  each sail is trimmed, eased so the boat speeds up and slows down over seconds.
- Buttons: **Jib in**, **Jib out**, **Main in**, **Main out**. The crew trims (the existing trimmer and
  sheet animations).
- Sails that are eased too far flutter; head up past close-hauled and everything flutters and she slows.
  On a reach she heels.
- The Helm tab's guidance (BEAR OFF, POINT HIGHER, IN THE GROOVE, ...) and VMG as % of ORC on the panel,
  from the same rules as the Helm tab.
- The real Typon sails on as a see-through ghost on her logged track.
- Marks at Typon's real rounding points and the finish. At each mark: your time against the real Typon and
  each rival.

## Non-goals (for this design)

- Voice commands (buttons first; voice may come later).
- Spinnaker trim. Downwind, the crew hoists, trims and drops the kite **by your wind angle, not the logged
  clock** (builder's call: the logged kite follows the real Typon, so a late rounding would put it up on the
  beat): up once TWA has stayed past `trimFor`'s `SPIN_TWA` for 15 s, down 10 s after it comes back under.
  The ORC downwind numbers assume the kite; while it is not yet up, the polar is taken at the jib's
  reaching numbers, i.e. no extra penalty beyond the delay. Your trim buttons set the main and, with no kite,
  the jib.
- Current, leeway, and waves acting on the boat (the waves stay for the look).
- Collisions and right of way with the rivals.
- Any change to the replay itself when you are not at the helm.

## Anti-goals (a failure even if it works)

- **Numbers that look measured but are not.** The polar is Typon's real certificate. The trim losses are
  estimates: we log no sheet positions, so no data sets them. They must be one table, labelled as
  estimates in code, docs and the panel (a small "trim losses: estimates" note), and easy to tune.
- **A second copy of logic that drifts** from the page or the Helm tab (pitfall `P20`). Every copied rule
  or table has a parity test against the original.
- A mode that cannot be tested without the headset for its main loop.

## Constraints

- visionOS, SwiftUI + RealityKit, in `visionos/TyponReplay`. Logic without graphics goes in
  `visionos/ReplayCore` (Foundation only, `swift test --disable-sandbox` on the Mac), with tests.
- The race logic stays in the export (`tools/export_ar.mjs`, `docs/visionos.md`). New data the app needs
  comes through `tools/make_vision.py` into `static/races/vision/`, published with the site.
- The Simulator has no hand tracking. Steering by pinch-and-turn must work there.
- Typon's wheel is part of the hull in `static/models/typon.glb`. To turn, it must become its own node,
  built by `tools/build_boat.py` (Blender). After any change there, rebuild `typon.glb` and commit it (`P48`).
- XcodeGen is not installed on the Mac. New app source files need `brew install xcodegen`, then
  `cd visionos && xcodegen` (do not edit the project in Xcode).

## Approaches considered

**Speed model**
- **A. Polar times trim (picked).** Speed = polar(TWS, TWA) x jib factor x main factor, eased. Steering
  costs speed through the polar itself (pinch: lower polar speed; foot: lower VMG). Simple, the polar stays
  the truth, and the trim part is one table of estimates.
- B. Forces on sails and hull. Feels more real, but would not match the polar, and the goal is sailing to
  the polar. Rejected.

**Helm guidance**
- **A. Copy the rules into Swift with a parity test (picked).** A node script runs `helm-logic.js` on a set of
  inputs and writes a fixture; the Swift copy must agree (the way the sea is held to `sea3d.js` today).
- B. Run the Helm tab's JavaScript in the app (JavaScriptCore). One copy, but `helm-logic.js` starts from raw
  NMEA and corrects it; the simulator has corrected values only. Rejected.

**The wheel**
- **A. Look, pinch and turn your hand first (picked)**, testable in the Simulator; then a two-hand grab with
  hand tracking, headset only.
- B. Hand grab from the start. Testable only on the headset. Rejected.

**What-if**
- Marks at Typon's real rounding points and the finish, times compared at each (picked; the only approach
  that needs no course data we do not have).

## Design

### 1. The sailing model (ReplayCore, `Sailing.swift`; tested)

State: position (metres east/south from where you took over), heading, boat speed, heel, rudder angle,
jib angle and main angle (degrees off the centre line, as `Frame.jib` / `Frame.boom`), which tack.

Each step (the app's frame time, a few ms to 1/30 s):

1. **Wind:** TWD, TWS from Typon's logged wind at race time. TWA = TWD - heading.
2. **Target speed:** polar(TWS, |TWA|), bilinear in the ORC table (`helm-targets.js` `orc.polar`: TWA 30-180,
   TWS 4-24 kn). Below TWA 30, where the table stops, speed target falls to 0 at TWA 0 (head to wind, every
   sail flapping). Below TWS 4: the 4 kn column, scaled down with the wind.
3. **Trim factors** (the estimates table): for each sail, error = set angle - right angle, the right angle
   from `trimFor(twa)` (`sailboat3d.js`; copied, with parity). Eased past the right angle: the sail
   luffs, factor falls fast (proposal: 1 at 0, 0.85 at 5° out, 0.5 at 12°, 0.2 at 20°). Sheeted in past it:
   it stalls, factor falls slower (0.95 at 5°, 0.8 at 12°) and heel rises. The jib carries more of the loss
   upwind, the main more on a reach (weights in the same table). Kite up: the jib is furled and only the
   main counts.
4. **Speed:** v → target x factors, first-order, about 8 s to build and 4 s to lose (in the table).
5. **Turning:** rudder angle from the wheel (proposal: 1 wheel turn = 30° rudder), yaw rate proportional to
   rudder angle x speed, with a floor so she still turns slowly at a crawl.
6. **Heel:** from Typon's own logged heel at a similar TWA and TWS (a table binned from her frames in the
   race file), plus extra heel when over-sheeted. Sign by tack.
7. **Through the wind:** passing head to wind is a tack; downwind, a gybe. The crew moves across (existing
   `Crew` animation), the jib sheet swaps sides and comes in to its last setting, the boom crosses on its
   spring.
8. **Apparent wind**, from TWS, TWA and boat speed, for the guidance and the panel.

### 2. The guidance (ReplayCore, `HelmRules.swift`; parity-tested)

**Which wind angle** (builder's call): the model has no leeway and no upwash, so the guidance compares
the model's own apparent wind angle against the ORC target angle turned into apparent wind by the same
plain vector sum the model uses (`awaByBow` with leeway 0 and upwash 0). The Helm tab's corrections exist
for the real instruments' errors, which the simulator does not have. The parity fixture therefore drives
the decision part (`targets`, `decide`, `label`, the 3 s hold and the mode hysteresis) with given numbers,
not `create().update` with raw NMEA.


The Helm tab's instruction rules (`docs/helm.md` "The instruction": targets, upwind/downwind/reach modes
with hysteresis, the 0.3 kn floor, the groove band, the 3 s hold, VMG % over 15 s) copied to Swift. Inputs
are the model's numbers directly (no calibration chain: the simulator's numbers are already "corrected").
A node script (`visionos/ReplayCore/make_helm_fixture.mjs`) drives `helm-logic.js`'s decision part over a
spread of inputs and writes a fixture; the test requires the same instruction and numbers.

### 3. The scene (TyponReplay)

- **Take Helm** in the controls, enabled only when immersed Onboard. **Leave helm** returns to the replay at
  the current race time.
- Your boat is the Typon model, driven by the model. The **ghost** is a second Typon at her logged state,
  see-through (opacity about 0.35), no crew.
- The trim buttons in the panel, each sail's angle shown as a small bar (no "right" marker: you learn from
  the sails and the speed). Next to them: the guidance banner, % polar, VMG % of ORC, distance ahead or
  behind the ghost.
- Luffing: the existing genoa shake, driven by the trim error; the main gets the same. Telltales on the jib
  are a later addition.
- The wheel: a pinch on it, then turning the hand turns it (a rotate or drag gesture targeted at the wheel
  entity). Phase 2: ARKit hand tracking in the immersive space, grab with one or two hands on the rim.

### 4. Marks and results

- Marks at Typon's position at each `highlights` moment after the start (bear-aways, round-ups), and the
  finish. Drawn as buoys. A mark counts as rounded when you pass within 20 m of it (proposal); the finish,
  within 30 m.
- Each mark: your time, the real Typon's, each rival's (their time of closest approach to that point).
- At the finish: the line "you would have finished 1 min 12 s ahead of the real Typon, 2nd of 3".

**Results** (builder's call): times run from the gun. Marks the real Typon rounded before you took the helm
are skipped. You may take the helm before the gun; the start is not judged (no line data), and your times
still run from the gun.

**Tracker races** (`tools/tracker_race.py`, wind from Open-Meteo, heel estimated): Take Helm is allowed,
with "wind and heel estimated (tracker race)" on the panel, so nothing estimated looks measured.

### 5. Data the app needs (make_vision.py)

- **The polar is bundled in the app** (builder's call), not downloaded: the site is published only on the
  owner's go (`P47`), and phase 1 must be testable before that. `make_vision.py` (or a small script) writes
  `visionos/TyponReplay/polar.json` from the `orc` block of `helm-targets.js`; a test checks the two are the
  same data (`P20`). A missing or unreadable polar disables Take Helm and says why.
- **A debug-only base URL** (`-baseURL http://<mac>.local:8888/` launch option, like the `-demo...` options),
  so a rebuilt `swan.usdz` with the wheel part can be tried in the Simulator from a local
  `python3 -m http.server 8888 --directory static` before it is published.
- The wheel as a model part (`wheel`, with its pivot and axis), from the split-out node in `typon.glb`.

## Phases

1. Sailing model + guidance in ReplayCore, with tests and fixtures. Take Helm with **buttons** for the wheel
   (port/starboard, a few degrees a press) so the loop works before the wheel does. Ghost, panel, trim buttons.
2. The wheel as its own part; pinch-and-turn steering.
3. Marks and results.
4. Hand-tracking grab (headset).

## Branch

All of this builds on `main`: the Blender body, the sea and today's fixes are on `main` as of 2026-12-15.

## Left to the builder

File layout inside the app, the exact gesture API, the panel layout, how the ghost is made see-through,
the buoy model, test structure.
