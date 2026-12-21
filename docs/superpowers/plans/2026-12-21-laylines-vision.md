# Laylines (core + Vision Pro) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tide-bent laylines and a tack/gybe countdown, as one JS core with a Swift copy, shown in the Vision Pro
app's Take Helm, where the same tide now also moves your boat.

**Architecture:** `static/js/laylines.js` is pure (no DOM, no fetch): it integrates backwards from the mark through
a current function and returns polylines; a countdown function intersects the boat's course with them. Swift's
`ReplayCore/Laylines.swift` is a line-for-line copy held by a fixture (`P20`). The app downloads the race's tide file
(already published at `races/tide/<id>.json`), ports `tideAt`, and draws the lines and the countdown in Take Helm.
Part 2 (the boat: Map view, courses file, Helm tab countdown) is a separate plan after this ships.

**Tech Stack:** vanilla ES modules (Node test runner style of `tests/*.mjs`), Swift 5 / XCTest (`ReplayCore`),
RealityKit/SwiftUI (`visionos/TyponReplay`).

**Spec:** `docs/superpowers/specs/2026-12-21-laylines-design.md`

## Global Constraints

- Work in this worktree (`../AIS-Tracker-laylines`, branch `laylines`); another session edits `visionos/` on
  `main`. Keep Swift changes in **new files** where possible; touch `RaceScene.swift`, `ImmersiveView.swift`,
  `InstrumentsView.swift`, `Playback.swift` as little as the feature allows, so the merge stays small.
- JS↔Swift copies are held by fixtures written by a `make_*_fixture.mjs` (as `make_sea_fixture.mjs`), `P20`.
- Units: positions lat/lon degrees; local metres x east, z south (as `Sailing.swift`); speeds knots
  (1 kn = 0.514444 m/s); angles degrees, TWD = where the wind comes **from**; current `{e, n}` knots.
- Fail visibly: a missing wind or mark → no line, a reason string; tide source always labelled
  (`'forecast' | 'measured' | 'none'`; on Vision Pro the race file's tide is `'forecast'`'s place, labelled `'tide'`).
- Countdown copy, exactly: `TACK in m:ss`, `TACK NOW`, `OVERSTOOD +m:ss`, and `GYBE` for `TACK` downwind.
- The iPad/Helm constraint (old Safari) does not apply to `laylines.js` in this plan, but write it without syntax
  newer than `helm-logic.js` uses (no `??=`, no optional chaining) so Part 2 can load it on the boat's iPads.
- New test files must be added to `deploy.yml`'s test job (smoke check 6, `P22`) and to CLAUDE.md's Tests table.

## Review Focus

1. **Mark straight upwind / straight downwind of the boat** (bearing = TWD): both laylines exist, the countdown
   picks the tack she is *not* on; no division by zero when the course is parallel to a layline.
2. **Current stronger than the boat speed** (3 kn ebb, 2 kn breeze): the backward integration can run away or loop;
   it must stop at `maxS` and return what it has, never hang.
3. **Tide missing mid-leg** (`current` returns null off the grid or on land, or outside the file's hours): treat
   that step as no current and mark the result `partial: true`, not throw.
4. **Wind direction wrap at 0/360** (TWD 355° vs 5°) in the mode test and the side test.
5. **Boat already past the mark** (rounded but not yet detected) or exactly on it: no NaN, the tracker moves on.

---

### Task 1: The layline core in JS

**Files:**
- Create: `static/js/laylines.js`
- Create: `tests/test_laylines.mjs`
- Modify: `.github/workflows/deploy.yml` (add `node tests/test_laylines.mjs` beside `test_sea.mjs`)

**Interfaces:**
- Produces (all exported):
  - `legMode(brgToMark, twd, beatTwa, gybeTwa, margin = 10) → 'up' | 'down' | 'reach'` — `'up'` when the
    angle between the bearing to the mark and TWD is under `beatTwa + margin`, `'down'` when the angle between the
    bearing and TWD+180 is under `180 - gybeTwa + margin`, else `'reach'`.
  - `layline({ mark: {lat, lon}, twd, side: 1 | -1, twa, speed, current, tMark, tNow, maxS = 3600, stepS = 10 })
    → { pts: [[lat, lon, tAt]], partial: boolean }` — side +1 = starboard tack (wind over the starboard bow).
    `twa`/`speed` are the target (beat or gybe) at this wind. `current(lat, lon, t) → {e, n} | null`.
    Points run **from the mark outward**. `tMark` = when she would reach the mark (`laylines` estimates it); the
    point k steps out is where she would be at `tAt = max(tNow, tMark − k·stepS)`, and the current is taken there
    and then: the spec's "tide of the hour she gets there".
  - `laylines(opts) → { mode, port, stbd, source }` — calls `legMode` then `layline` for both sides with the beat or
    gybe target; `mode === 'reach'` → `port = stbd = null`. `opts = { mark, boat: {lat, lon}, twd, tws, targets:
    { up: {twa, speed}, down: {twa, speed} }, current, source, t }`. `tMark = t + distance(boat, mark) /
    (speed · |cos twa| · 0.514444)` (the VMG), capped at `t + maxS`.
  - `countdown({ boat: {lat, lon}, cogDeg, sogKn, line, inside, kind = 'TACK' }) → { state: 'tack' | 'now' |
    'over' | 'none', s: number | null, text: string }` — `line` is the **other** tack's layline (`pts`); `inside`
    is a point known to be inside the two laylines (`laylines` passes a point 100 m from the mark straight
    downwind of it upwind, upwind of it downwind). The boat's signed distance `d` from the line is positive on
    `inside`'s side. `|d| ≤ 15 m` or `|d| / SOG ≤ 3 s` → `'now'`, `TACK NOW`. `d < −15` → `'over'`, `s = |d| / SOG`,
    `OVERSTOOD +m:ss`. Otherwise intersect the ray along COG with the polyline: a hit → `'tack'`, `s` = the
    distance along COG / SOG, `TACK in m:ss`; no hit (parallel, or heading away) → `'none'`, `text: ''`.
  - `fmt(s) → 'm:ss'`.
- Backward step (the algorithm the tests pin):

```js
// at each step, from the mark outward: the boat's velocity through the water at the target, plus the current,
// taken backwards in time. heading = twd + side * twa (degrees true) upwind; downwind the same with the gybe twa.
// water m/s: ve = speed*0.514444*sin(h), vn = speed*0.514444*cos(h); ground = water + current(e, n)*0.514444
// back one step: lat -= vn_g*dt/111320, lon -= ve_g*dt/(111320*cos(lat))
```

- [ ] **Step 1: Write the failing tests** in `tests/test_laylines.mjs` (style of `tests/test_sea.mjs`: plain
  `assert`, `console.log('all passed')` at the end):
  - `no current: straight lines at the beat angle` — mark at (37.82, −122.44), TWD 270, twa 40, speed 6, current
    `() => ({e: 0, n: 0})`: every point of the starboard line lies on the bearing 270+40+180 = 130° from the mark
    (± 0.5°), port on 270−40+180 = 50°... i.e. the reciprocal of each tack's heading; points spaced
    6·0.514444·10 m (± 1%).
  - `uniform current shifts the line upstream` — current {e: 1, n: 0}: every starboard point lies **west** of the
    no-current point at the same index by 1·0.514444·10·i m (± 1%).
  - `current stronger than the boat stops at maxS` — speed 1, current {e: −3, n: 0}, maxS 600: returns
    ≤ 61 points, `partial: false`, no NaN, returns within 100 ms.
  - `null current marks partial` — current returns null for lon < −122.45: `partial: true`, points still advance.
  - `legMode`: TWD 270, beat 40, gybe 150 (ORC gybe TWA): bearing 270 → `'up'`; 90 → `'down'`; 180 → `'reach'`;
    TWD 355, bearing 5 → `'up'` (wrap).
  - `countdown`: boat 500 m south of a starboard-tack layline running 130° from the mark, COG 220° → `'tack'`
    with `s` = distance along COG to the line / SOG (± 2 s); boat 10 m from it → `'now'` and text `TACK NOW`; boat
    100 m past it → `'over'`, text starts `OVERSTOOD +`; COG parallel to the line → `'none'`, no NaN.
  - `fmt(80) === '1:20'`, `fmt(5) === '0:05'`.
  - `laylines` with mode `'reach'` returns `port === null && stbd === null`.
- [ ] **Step 2: Run it to make sure it fails**
  Run: `node tests/test_laylines.mjs` — Expected: FAIL, cannot find module `../static/js/laylines.js`.
- [ ] **Step 3: Implement `static/js/laylines.js`** with the exports above, a header comment like `tide.js`'s
  (what, units, who shares it: "the Vision app's copy in ReplayCore/Laylines.swift must agree, P20").
- [ ] **Step 4: Run the tests** — `node tests/test_laylines.mjs` → `all passed`.
- [ ] **Step 5: Mutation-check once** (CLAUDE.md): flip the sign of the current in the backward step, confirm the
  `uniform current` test fails, restore.
- [ ] **Step 6: Wire into CI** — add the step to `deploy.yml`; run `.claude/skills/pre-ship-review/bin/smoke.sh`,
  check 6 reports `ok`.
- [ ] **Step 7: Commit** — `git add static/js/laylines.js tests/test_laylines.mjs .github/workflows/deploy.yml`,
  message `Laylines: the tide-bent layline and the tack countdown (laylines.js)`.

### Task 2: The Swift copy, held by a fixture

**Files:**
- Create: `visionos/ReplayCore/Sources/ReplayCore/Laylines.swift`
- Create: `visionos/ReplayCore/make_laylines_fixture.mjs`
- Create: `visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/laylines.json` (generated)
- Create: `visionos/ReplayCore/Tests/ReplayCoreTests/LaylineTests.swift`

**Interfaces:**
- Consumes: Task 1's exports.
- Produces (Swift, `public`):
  - `enum LegMode: String { case up, down, reach }`, `func legMode(brgToMark: Double, twd: Double, beatTwa: Double,
    gybeTwa: Double, margin: Double = 10) -> LegMode`
  - `struct Layline { let pts: [(lat: Double, lon: Double, t: Double)]; let partial: Bool }`
  - `func layline(mark: (lat: Double, lon: Double), twd: Double, side: Int, twa: Double, speed: Double,
    current: (Double, Double, Double) -> (e: Double, n: Double)?, tMark: Double, tNow: Double, maxS: Double = 3600,
    stepS: Double = 10) -> Layline`
  - `struct Countdown { let state: String; let s: Double?; let text: String }`,
    `func countdown(boat: (lat: Double, lon: Double), cog: Double, sog: Double, line: [(lat: Double, lon: Double,
    t: Double)], inside: (lat: Double, lon: Double), kind: String = "TACK") -> Countdown`
  - `func layline(mark:twd:side:twa:speed:current:tMark:tNow:maxS:stepS:)` takes `tMark`/`tNow` as the JS does.
- [ ] **Step 1: Write `make_laylines_fixture.mjs`**: fixed seed (as `make_sea_fixture.mjs`), 40 cases of random
  mark/TWD/side/twa/speed with a current function that is a fixed analytic field (`e = 0.8 sin(lat·900)`,
  `n = 0.5 cos(lon·700)`, null when `lon < −122.47`, written out in both languages), plus 40 countdown cases;
  `console.log(JSON.stringify({ laylines, countdowns, modes }))`.
- [ ] **Step 2: Generate** — `node visionos/ReplayCore/make_laylines_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/laylines.json`.
- [ ] **Step 3: Write `LaylineTests.swift`**: `testSameLaylinesAsThePage` (every point within 1e-9 deg),
  `testSameCountdownAsThePage` (state and text equal, `s` within 1e-6), `testSameModeAsThePage`.
- [ ] **Step 4: Run** — `cd visionos/ReplayCore && swift test --filter LaylineTests` → FAIL (no `layline`).
- [ ] **Step 5: Implement `Laylines.swift`** as a line-for-line copy of `laylines.js`.
- [ ] **Step 6: Run** — `swift test` → all pass (87 existing + 3 new).
- [ ] **Step 7: Mutation-check** — change one constant in the Swift step, confirm `testSameLaylinesAsThePage`
  fails, restore.
- [ ] **Step 8: Commit** — message `Vision: the laylines, copied from laylines.js and held by a fixture (P20)`.

### Task 3: The race's tide in the app

**Files:**
- Create: `visionos/ReplayCore/Sources/ReplayCore/Tide.swift`
- Create: `visionos/ReplayCore/make_tide_fixture.mjs`, `Tests/ReplayCoreTests/Fixtures/tide.json`,
  `Tests/ReplayCoreTests/TideTests.swift`
- Modify: `visionos/TyponReplay/ReplayStore.swift` (download `../tide/<race id>.json`)

**Interfaces:**
- Consumes: `static/js/tide.js` `tideAt(tide, t, lat, lon)` and its file format (header comment of `tide.js`).
- Produces: `public struct RaceTide: Decodable` (bounds, step, nx, ny, hours, u, v, fit.k) and
  `public func tideAt(_ tide: RaceTide, t: Double, lat: Double, lon: Double) -> (e: Double, n: Double)?`;
  `ReplayStore.tide(raceId: String) async -> RaceTide?` (nil on 404 or no network, never throws to the UI).
- [ ] **Step 1: Fixture** — `make_tide_fixture.mjs` reads `static/races/tide/BBS2026-R3.json`, samples 200 points
  (fixed seed) inside and outside the bounds and hours, writes `{ file, samples: [{t, lat, lon, e, n} | null] }`.
  The fixture embeds a **cropped** copy of the grid (the few cells the samples touch, re-indexed) so it stays small;
  the crop is part of the fixture script.
- [ ] **Step 2: `TideTests.testSameTideAsThePage`** — every sample equal within 1e-9 kn, nulls where JS has null.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement `Tide.swift`.** **Step 5: Run** → pass.
- [ ] **Step 6: `ReplayStore.tide(raceId:)`** — URL `Self.base.deletingLastPathComponent().appendingPathComponent("tide/\(id).json")`,
  cached as the other files are; trk- races have none (404 → nil).
- [ ] **Step 7: Commit** — `Vision: the race's tide, downloaded and read as tide.js reads it`.

### Task 4: The marks in the order sailed

**Files:**
- Modify: `static/js/course.js` (new export), `tools/export_ar.mjs:281` (add `legs` to the course),
  `visionos/ReplayCore/Sources/ReplayCore/Files.swift` (`Course.legs`), `tests/test_ahead.mjs`

**Interfaces:**
- Produces: JS `courseLegs(pts, start, finish, known) → [{ at: [lon, lat], label, t }]` — one entry per rounding
  from `roundings()` (`sailboat3d.js`), in time order, each at the nearest `known` mark within 400 m of the rounding
  point, else the rounding point labelled `mark (est.)`; `t` = the rounding time. The finish is not a leg.
  Swift: `public struct Leg: Codable, Sendable { let at: [Double]; let label: String; let t: Double }`,
  `Course.legs: [Leg]?` (optional: old files decode).
- [ ] **Step 1: Test in `tests/test_ahead.mjs`** — on BBS2026-R3's race file: `courseLegs` returns entries in
  strictly increasing `t`, a windward-leeward race returns the windward mark more than once when rounded twice,
  every `at` is a known mark or labelled `(est.)`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, add `legs` in `courseOf`. **Step 4: Run** → pass.
- [ ] **Step 5: `Files.swift`** — add `legs`; a decode test in `ReplayCoreTests` with and without `legs`.
- [ ] **Step 6: Commit** — `Course: the marks in the order Typon rounded them (courseLegs), for the laylines`.
  (The AR build on `main` regenerates `static/races/vision/*.json` with `legs` after the merge.)

### Task 5: Take Helm: the tide moves her, the next mark, the countdown

**Files:**
- Modify: `visionos/ReplayCore/Sources/ReplayCore/Sailing.swift` (`HelmState` takes an optional current)
- Create: `visionos/ReplayCore/Sources/ReplayCore/LegTracker.swift`
- Test: `visionos/ReplayCore/Tests/ReplayCoreTests/LegTrackerTests.swift`, extend the helm tests

**Interfaces:**
- Consumes: Tasks 2–4 (`layline`, `countdown`, `legMode`, `tideAt`, `Course.legs`), `Polar.targets(tws:up:)`.
- Produces:
  - `HelmState.current: ((Double, Double, Double) -> (e: Double, n: Double)?)?` — set by the session; `step`
    adds `e·0.514444·dt` to `s.x` and `−n·0.514444·dt` to `s.z` (z is south). Nil = no tide, as today.
  - `public struct LegTracker { init(legs: [Leg]); var next: Leg?; mutating func update(lat: Double, lon: Double)
    -> Bool }` — advances when the boat comes within 50 m of `next`, or crosses the line through `next` square to
    the leg from the previous mark; returns true on an advance.
  - `public struct LaylineView { let mode: LegMode; let port, stbd: Layline?; let countdown: Countdown;
    let source: String }`, built by `func laylineView(boat:cog:sog:hdg:mark:wind:polar:current:t:) -> LaylineView`
    in `LegTracker.swift`; `source` is `"tide"` when `current` is non-nil, else `"no tide: straight lines"`.
    The countdown uses the line for the tack she is **not** on (her side from `wrap180(hdg − twd)`).
- [ ] **Step 1: Tests** — `testTheTideCarriesHer` (a HelmState with a uniform 1 kn east current, wheel 0, 60 s:
  her x grows by 60·0.514444 m more than with no current, ± 0.5 m); `testLegTrackerAdvances` (a boat path through
  a mark advances once; one 200 m off does not); `testCountdownUsesTheOtherTack`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: `Playback.swift` `HelmSession`** — hold a `LegTracker` from `course.legs` (first leg after the
  session's start time), the race tide, and the latest `LaylineView`, recomputed every 2 s of race time
  (the line) and every frame (the countdown), smoothed as the Helm guidance is (one sample per 0.2 s, mean of the
  last 3 s of `s`).
- [ ] **Step 6: Commit** — `Take Helm: the tide carries her, and the laylines to the next mark`.

### Task 6: Drawing it in the app

**Files:**
- Create: `visionos/TyponReplay/LaylineEntity.swift` (the lines on the water)
- Modify (small): `RaceScene.swift` (add/update the entity), `InstrumentsView.swift` (the countdown row)

**Interfaces:**
- Consumes: `HelmSession.laylineView`.
- Produces: `final class LaylineEntity: Entity { func update(_ v: LaylineView?, origin: (lat: Double, lon: Double),
  seaY: Float) }` — two thin ribbons a few cm above the sea (the drawn sea's height, `seaHeight` at each point),
  port red, starboard green, 60% opacity; hidden when `v == nil` or mode is reach (then a single white line to the
  mark).
- [ ] **Step 1: Build** — `cd visionos && xcodebuild -scheme TyponReplay -destination 'generic/platform=visionOS Simulator' build`
  → succeeds. (Add the new file to the project as `SoundEngine.swift` was: by hand in the pbxproj, or
  `xcodegen` if installed.)
- [ ] **Step 2: Panel** — under the Helm guidance: the countdown `text`, and the `source` in small type.
- [ ] **Step 3: Check in the Simulator** — `xcrun simctl launch <sim> com.typonflowracer.replay -demoRace BBS2026-R3
  -demoAt 0.3 -demoHelm YES`, `xcrun simctl io <sim> screenshot /tmp/laylines.png`; look: two lines meeting at the
  next mark, the countdown on the panel. Say plainly in the report if the Simulator could not be run.
- [ ] **Step 4: Commit** — `Take Helm: the laylines on the water and the countdown on the panel`.

### Task 7: Docs

**Files:** `docs/visionos.md` (a Laylines section under Take Helm: the core, the tide now moving her, the legs,
the fixtures and how to regenerate them), `docs/logging-and-playback.md` (one line: `courseLegs`), CLAUDE.md
(File Map rows for `laylines.js` and the tests table row + "CI runs all twelve"), the spec's Status line
("Part 1 built").
- [ ] **Step 1:** write them. **Step 2:** `node tests/test_invariants.mjs` and `smoke.sh` → `SMOKE_FINDINGS=0`
  (ignoring the local `tools/node_modules` symlink finding, which is not tracked). **Step 3:** commit
  `Docs: the laylines in Take Helm`.

### Finishing

- Run every suite (`CLAUDE.md` Tests) and `swift test`; merge `main` into `laylines` (the other session's Vision
  work), rerun `swift test` and the build; then hand back for the owner's go to push to `main`.
