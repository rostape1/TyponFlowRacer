# Take Helm, phase 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Vision Pro app, take Typon's helm at any moment of a race and sail her with buttons: speed from the ORC polar times trim, the Helm tab's guidance on a panel, jib and main trim buttons, the real Typon as a ghost, every rival as logged.

**Architecture:** All numbers live in ReplayCore (Foundation only, tested with `swift test`): the polar, the Helm tab's rules, the sailing model. Each copy of JS logic has a parity fixture written by a node script that runs the original (`P20`). The app (TyponReplay) only drives the model each frame and draws: Typon's rig from the model, a second, see-through Typon from her log, and a SwiftUI panel.

**Tech Stack:** Swift 6 package `visionos/ReplayCore`, SwiftUI + RealityKit app `visionos/TyponReplay` (visionOS 2), node for fixtures, XcodeGen for the project.

**Spec:** `docs/superpowers/specs/2026-12-15-take-helm-design.md` (phase 1 of its "Phases"; read it first).

## Global Constraints

- ReplayCore stays Foundation only. Tests: `cd visionos/ReplayCore && swift test --disable-sandbox` (SwiftPM's sandbox fails on this Mac).
- Every value copied from JS gets a parity test against a fixture written by running the JS (`P20`). Never hand-edit a fixture.
- The trim losses are estimates: one table, `TrimLoss.estimates`, with a comment saying so; the panel shows "trim losses: estimates".
- Fail visibly: no wind, no polar, or the race's end makes Take Helm unavailable or ends it, with the reason shown. Never sail on made-up wind.
- Units: degrees, knots, metres, seconds. x east, z south. `side` = sign of `wrap180(hdg − twd)`, as the page's `prepareRace` (e.g. heading 090 with wind from 000 gives +1): `boom = side·|boom|`, `jib = side·|jib|`, `heel` has the sign of `side`.
- New app source files: `brew install xcodegen`, then `cd visionos && xcodegen`; never edit `project.pbxproj` by hand or in Xcode. Commit the regenerated project.
- App builds: `xcodebuild -project visionos/TyponReplay.xcodeproj -scheme TyponReplay -destination 'id=<sim>' -derivedDataPath /tmp/typon-dd build` → `** BUILD SUCCEEDED **`.

## Review Focus

1. **Take Helm where Typon's log has no wind** (before her first fix, a gap): the button is disabled with "no wind logged here". Test in Task 3 (`testNoWindNoHelm`).
2. **The race's end reached at the helm** (clock past `replay.t1`): the session ends itself and the panel says "race over". Test in Task 4 (`testSessionEndsAtRaceEnd`).
3. **Stopped head to wind** (speed 0): the boat must still turn with the rudder, or you are stuck forever. Test in Task 3 (`testTurnsFromStandstill`).
4. **Wind outside the table** (under 4 kn, over 24 kn, TWA under 30°): speeds stay finite and sensible (clamped over 24; scaled under 4; falling to 0 at TWA 0). Tests in Task 1 (`testPolarEdges`) and Task 3 (`testHeadToWindStops`).
5. **Scrubbing, the highlight buttons or a speed change while at the helm**: they would move the race clock under a sailing boat. While at the helm they are disabled, and the clock is held at 1× (pause allowed). Test in Task 4 (`testHelmHoldsOneX`).

---

### Task 1: The polar, bundled, and the parity fixture

**Files:**
- Create: `visionos/ReplayCore/make_helm_fixture.mjs`
- Create: `visionos/ReplayCore/Sources/ReplayCore/Resources/polar.json`
- Create: `visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/helm.json` (generated)
- Create: `visionos/ReplayCore/Sources/ReplayCore/Polar.swift`
- Modify: `visionos/ReplayCore/Package.swift` (target `ReplayCore` gets `resources: [.copy("Resources")]`)
- Test: `visionos/ReplayCore/Tests/ReplayCoreTests/HelmTests.swift`

**Interfaces:**
- Produces:
  - `public struct Polar: Codable, Sendable` with the `orc` block's fields `tws, beatAngle, beatVmg, runVmg, gybeAngle: [Double]` and `polar: Table { twa, tws: [Double]; bsp: [[Double]] }` (bsp rows by TWA, columns by TWS).
  - `public static func bundled() throws -> Polar` (reads `Bundle.module` `Resources/polar.json`).
  - `public func speed(twa: Double, tws: Double) -> Double` — `polarSpeed`: |twa| clamped to the table, bilinear, TWS clamped to 4…24 by `interp`'s end clamping.
  - `public func targets(tws: Double, up: Bool) -> (twa: Double, vmg: Double, speed: Double)`.
  - `public func awaByBow(twa: Double, tws: Double, stw: Double) -> Double` — `helm-logic.js` `awaByBow` with `twsTo10m = 1`, `lee = 0` (spec §2).
  - `func interp(_ x: Double, _ xs: [Double], _ ys: [Double]) -> Double` (internal, `helm-logic.js` `interp`: clamped at the ends).

- [ ] **Step 1: Write `make_helm_fixture.mjs`.** It loads `static/js/helm-targets.js` and `static/js/helm-logic.js` the way `tests/test_helm.mjs` does, calls `HelmLogic.setTargets({...HELM_TARGETS, cal: {...HELM_TARGETS.cal, twsTo10m: 1}})`, imports `trimFor` and `SPIN_TWA` from `static/js/sailboat3d.js`, and prints one JSON object: `orc` (the block as is), `speed` (200 `[twa, tws, polarSpeed]`, twa −10…185, tws 0…30, fixed seed), `targets` (`[tws, up, twa, vmg, speed]` for tws 2…28 step 1, both modes), `awa` (100 `[twa, tws, stw, awaByBow(twa,tws,stw,0)]`), `decide` (every combination of up ∈ {true,false}, reach ∈ {true,false}, dA ∈ {−5,−2,−1,0,1,2,4}, dS ∈ {−1,−0.3,−0.2,0,0.5}, vmgPct ∈ {95,100,105}, sinceTack ∈ {10,100} → the returned object), `label` (main ∈ {'BEAR OFF','POINT HIGHER'}, steer ∈ {−1,0,1}, up, side ∈ {−1,1} → string), `hold` (a list of `[t ms, key, now]` steps and the key `bannerHold().next` shows after each), `trimFor` (`[twa, boom, jib, spin|null]` for twa 0…180 step 5) and `SPIN_TWA`.
- [ ] **Step 2: Generate.** `node visionos/ReplayCore/make_helm_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/helm.json`, then write `Sources/ReplayCore/Resources/polar.json` as the fixture's `orc` object alone (`node -e` or `jq '.orc'`).
- [ ] **Step 3: Write the failing tests** in `HelmTests.swift`:
  - `testBundledPolarIsTheHelmTabs`: `try Polar.bundled()` encoded and decoded equals the fixture's `orc` (field by field, exact).
  - `testSpeedLikeThePage`: every fixture `speed` sample within 1e-9.
  - `testTargetsLikeThePage`, `testAwaByBowLikeThePage`: within 1e-9.
  - `testPolarEdges`: `speed(twa: 0, tws: 10)` equals the table's TWA-30 speed (the clamp, as the JS; the model handles under-30 in Task 3); `speed(twa: 90, tws: 40) == speed(twa: 90, tws: 24)`; all finite for tws 0…50.
- [ ] **Step 4: Run** `swift test --disable-sandbox --filter HelmTests` → fails (no `Polar`).
- [ ] **Step 5: Implement `Polar.swift`** with the interfaces above; `Package.swift` resources.
- [ ] **Step 6: Run** the filter again → PASS; then the whole suite → 0 failures.
- [ ] **Step 7: Commit** `git add visionos/ReplayCore && git commit -m "Vision: Typon's ORC polar in ReplayCore, bundled, held to helm-targets.js"`

### Task 2: The Helm tab's rules in Swift

**Files:**
- Create: `visionos/ReplayCore/Sources/ReplayCore/HelmRules.swift`
- Test: `visionos/ReplayCore/Tests/ReplayCoreTests/HelmTests.swift` (add)

**Interfaces:**
- Consumes: `Polar` (Task 1).
- Produces:
  - `public enum HelmC` with the constants of `helm-logic.js` `C` used here: `FLOOR 0.3, GROOVE_UP 1.5, WIDE_UP 3, HOT_DOWN 2, TACK_S 60, VMG_S 15, HOLD_S 3, MODE_DOWN 100, MODE_UP 80, REACH_IN 25, REACH_OUT 20`.
  - `public struct Advice: Equatable, Sendable { key, main, kind: String; steer: Int }`.
  - `public func decide(up: Bool, reach: Bool, dA: Double, dS: Double, vmgPct: Double, sinceTack: Double) -> Advice`.
  - `public func helmLabel(_ main: String, steer: Int, up: Bool, side: Int) -> String`.
  - `public struct BannerHold { public mutating func next(_ d: Advice, t: Double, now: Bool) -> Advice }` (t in seconds).
  - `public struct HelmGuide` — the stateful part of `create().update`, fed the model's numbers: `public mutating func update(t: Double, twa: Double, tws: Double, stw: Double, awa: Double, side: Int, tacked: Bool) -> HelmView?` where `public struct HelmView { main: String; kind: String; up, reach: Bool; tAwa, dA, tSpeed, dS, polarPct, vmgPct: Double }`. Mode with hysteresis (down past TWA 100, up under 80), reach in past 25° from the target TWA and out under 20°, the switch held 3 s, `sinceTack` from `tacked`, VMG % the mean over the last 15 s, `dA` = |awa| − awaByBow(target TWA, tws, stw) (0 when reaching), banner through `BannerHold`. Returns nil under 4 kn of wind (the Helm tab's `MIN_TWS`).

- [ ] **Step 1: Failing tests:** `testDecideLikeThePage` (every fixture case equal), `testLabelLikeThePage`, `testHoldLikeThePage` (the fixture sequence), `testGuideModeHysteresis` (TWA 95 after 70 stays up; 101 goes down; 85 stays down; 79 goes up), `testGuideReachHolds3s` (a reach entry shorter than 3 s does not change `reach`), `testGuideNoWindNoAdvice` (tws 3 → nil).
- [ ] **Step 2: Run** → fails.
- [ ] **Step 3: Implement** `HelmRules.swift`.
- [ ] **Step 4: Run** → PASS, whole suite 0 failures. Mutation check once: change `GROOVE_UP` to 2.0 and `MODE_DOWN` to 95; each must fail a test; restore.
- [ ] **Step 5: Commit** `"Vision: the Helm tab's rules in ReplayCore, held to helm-logic.js"`

### Task 3: The sailing model

**Files:**
- Create: `visionos/ReplayCore/Sources/ReplayCore/Sailing.swift`
- Test: `visionos/ReplayCore/Tests/ReplayCoreTests/SailingTests.swift`

**Interfaces:**
- Consumes: `Polar` (Task 1), `Track` (`wind(at:t0:)`, `state(at:t0:)`), `wrap180`.
- Produces:
  - `public func trimFor(twa: Double) -> (boom: Double, jib: Double, spin: Double?)` and `public let spinTWA = 110.0` — copies of `sailboat3d.js`.
  - `public struct TrimLoss` with `public static let estimates` — **estimates, not measured** (comment says so): luff (eased) factor points `[(0,1), (5,0.85), (12,0.5), (20,0.2), (40,0)]`, stall (sheeted in) points `[(0,1), (5,0.95), (12,0.8), (30,0.6)]`, jib weight upwind 0.6 → 0.3 on a reach (TWA 90+), extra heel 0.6° per degree over-sheeted, build time 8 s, lose time 4 s; `func factor(error: Double) -> Double` (error > 0 eased, < 0 sheeted in; linear between points).
  - `public struct SailState: Sendable { x, z, hdg, stw, heel, rudder, boom, jib: Double; spin: Double?; side: Int; tackedAt: Double? }` (`boom`, `jib`: the set magnitudes; the drawn angle is `side·` that, eased by the existing `BoomSpring` in the app).
  - `public struct Sailing` — `public init(polar: Polar, own: Track, t0: Double, at t: Double, lat0: Double, lon0: Double) throws` (throws `HelmError.noWind` / `.notOnWater` when Typon's log has no wind or no frame at t; starts from her logged state at t with the sails at `trimFor`); `public private(set) var s: SailState`; `public mutating func step(seconds: Double, t: Double, wheel: Double)` (wheel −1…1 = full lock); `public mutating func trim(jib: Double, main: Double)` (degrees to ease (+) or sheet in (−), clamped `jib` 8…50, `boom` 2…85); `public var polarPct: Double`; `public func frame() -> Frame` (lat/lon from x, z about lat0/lon0; boom/jib signed by side; spin from the kite state); `public var luff: (jib: Double, main: Double)` 0…1 for the shake.
  - `public enum HelmError: Error { case noWind, notOnWater }`.
- Model per step (spec §1): wind from `own.wind(at: t)` (no wind → speed eases to 0 and `luff` 1); TWA = wrap180(twd − hdg) signed, `side` from it; target = `polar.speed(|twa|, tws)`, under TWA 30 scaled by `|twa|/30` down to 0; under 4 kn the 4 kn column × tws/4; factor = jib^w × main^(1−w) with w the jib weight (kite up: main only); `stw` eases toward target × factor with the build/lose times; rudder = 30° × wheel; yaw rate (°/s) = rudder × max(stw, 1.5) × 0.35 (proposal; one constant `turnRate`); heel = Typon's mean logged |heel| at TWA ±10° and TWS ±3 kn from her own frames (built once in `init`), signed by `side`, plus the over-sheet heel; the kite up after |TWA| ≥ `spinTWA` for 15 s, down 10 s after it comes under; a tack or gybe when `side` changes (the jib keeps its magnitude; `tackedAt = t`).

- [ ] **Step 1: Failing tests** with a synthetic `Track` (dt 2, frames on a line, a constant wind of 12 kn from 0°, heel 15 on the frames):
  - `testTrimForLikeThePage` (fixture `trimFor`, exact) and `testSpinTWAMatches`.
  - `testReachesPolarWhenTrimmed`: heading 90 (beam reach), sails at `trimFor`, 60 s of `step(0.05)` → `stw` within 1% of `polar.speed(90, 12)`, `polarPct` 99–101.
  - `testEasedJibLoses`: same with `trim(jib: +12)` → `stw` ≈ polar × 0.5^w within 2%.
  - `testOverSheetedHeelsMore`: `trim(main: −12)` → heel greater than trimmed by about 7°.
  - `testHeadToWindStops`: heading 0 (into the wind) → `stw` under 0.2 kn after 60 s.
  - `testTurnsFromStandstill`: from `stw` 0, `wheel 1` for 5 s turns the bow at least 10°.
  - `testTackSwapsSide`: wheel to port through head to wind → `side` flips, `tackedAt` set, jib magnitude kept.
  - `testKiteFollowsAngle`: TWA 140 for 16 s → spin set; back to TWA 90 for 11 s → spin nil.
  - `testNoWindNoHelm`: `init` at a t with no wind throws `.noWind`.
  - `testFramePosition`: 100 m east → `frame().lon` = lon0 + 100/(111320·cos lat0) within 1e-7.
- [ ] **Step 2: Run** `swift test --disable-sandbox --filter SailingTests` → fails.
- [ ] **Step 3: Implement** `Sailing.swift`.
- [ ] **Step 4: Run** → PASS; whole suite 0 failures. Mutation check once: drop the `max(stw, 1.5)` floor; drop the under-30° scaling; each must fail a test; restore.
- [ ] **Step 5: Commit** `"Vision: the sailing model for Take Helm (polar x trim, estimates labelled)"`

### Task 4: Take Helm in the scene

**Files:**
- Create: `visionos/TyponReplay/HelmSession.swift`
- Modify: `visionos/TyponReplay/RaceScene.swift` (`apply`, `tick`, `load`), `visionos/TyponReplay/Playback.swift`
- Modify: `visionos/project.yml` only if needed; regenerate the project (`xcodegen`)
- Test: `visionos/ReplayCore/Tests/ReplayCoreTests/SailingTests.swift` (the two clock tests below go in ReplayCore as `HelmClock`, so they run without the app)

**Interfaces:**
- Consumes: `Sailing`, `HelmGuide`, `Polar.bundled()`.
- Produces:
  - ReplayCore `public struct HelmClock { public static func allowed(t: Double, end: Double) -> Bool; public static let speed = 1.0 }` — tests `testSessionEndsAtRaceEnd` (`allowed(t: end + 0.1, end:)` false) and `testHelmHoldsOneX` (`speed == 1`).
  - `@MainActor final class HelmSession` in the app: `init(scene: RaceScene) throws`, `var wheel: Double` (−1…1; the panel's buttons step it by 0.1 and it springs back toward 0 at 0.5/s when no button is held), `func trim(jib: Double, main: Double)`, `var view: HelmView?`, `var polarPct: Double`, `var ghostAhead: Double` (metres, + you ahead, along her logged heading), `var ended: String?` ("race over", "no wind logged here").
  - `RaceScene.takeHelm() throws -> HelmSession`, `RaceScene.leaveHelm()`, `RaceScene.helm: HelmSession?`.
- Behaviour: `takeHelm` sets the clock to 1× and playing, sets `playback.slowTacks = false`, creates `Sailing` at `clock.t`. Each `tick`: `session.step(seconds)`; Typon's rig gets `sailing.frame()` instead of her track's `smoothState`; her crew and sheets follow it as now (the boom through `BoomSpring`, the genoa shake from `luff.jib`, the same shake on the main from `luff.main`). A **ghost**: a second Typon rig loaded like the first, with every model entity given `OpacityComponent(opacity: 0.35)` and its crew hidden, placed from her logged track. The sea's drift (`SeaDrift`) uses your boat's velocity. `leaveHelm` removes the ghost and returns Typon's rig to her log. Seeking, the highlight buttons and the speed picker are disabled while `helm != nil`.

- [ ] **Step 1:** HelmClock failing tests; run; implement; PASS.
- [ ] **Step 2:** `brew install xcodegen`, then `cd visionos && xcodegen`; build → SUCCEEDED (no code change yet; proves the regenerated project builds).
- [ ] **Step 3:** Implement `HelmSession.swift` and the `RaceScene` changes; build → SUCCEEDED.
- [ ] **Step 4: Commit** `"Vision: Take Helm drives Typon from the sailing model, her log as a ghost"`

### Task 5: The panel and the button

**Files:**
- Create: `visionos/TyponReplay/HelmPanel.swift`
- Modify: `visionos/TyponReplay/DioramaView.swift` (`ControlsView`: the **Take Helm** / **Leave helm** button, enabled when immersed Onboard and the race has wind at the current time; disabled seek, highlights and speed while at the helm), `visionos/TyponReplay/InstrumentsView.swift` (shows `HelmPanel` instead while at the helm)
- Regenerate the project.

**Interfaces:**
- Consumes: `HelmSession` (Task 4).
- Produces: `struct HelmPanel: View` showing, top to bottom: the banner (`view.main`, coloured by `kind` as the Helm tab: groove green, build amber, spend white), `VMG nn% ORC` (or `nnn% polar` reaching), `nn% polar`, the ghost line ("12 m ahead of Typon" / "30 m behind"), the trim block — **Jib in**, **Jib out**, **Main in**, **Main out** (each `trim` by 2°) with each sail's set angle as a small bar, no "right" marker — the steering buttons **◀ Port** / **Starboard ▶** (press and hold steps `wheel`), and the footnote "trim losses: estimates" (plus "wind and heel estimated (tracker race)" when the race id starts `trk-`). When `ended` is set, it shows that text and a **Back to replay** button.

- [ ] **Step 1:** Implement; build → SUCCEEDED.
- [ ] **Step 2:** Add debug launch option `-demoHelm` (with the existing `-demoRace`/`-demoAt`): opens the immersive space Onboard and takes the helm, so the Simulator can show it without clicks.
- [ ] **Step 3: Verify in the Simulator:** `xcrun simctl launch <sim> com.typonflowracer.replay -demoRace BBS2026-R5 -demoAt 0.3 -demoHelm`, wait 25 s, `xcrun simctl io <sim> screenshot`. Expected: the panel with a banner, a % polar near 100 (the model starts trimmed at her logged speed), the trim buttons, the ghost close by. Any failure here is a bug to fix before the commit, not a note.
- [ ] **Step 4: Commit** `"Vision: the Take Helm panel: guidance, % polar, trim and steering buttons"`

### Task 6: Docs

**Files:**
- Modify: `docs/visionos.md` (a "Take Helm" section: what it does, the model in five lines, the estimates table and where to tune it, the fixtures and how to regenerate them: `node visionos/ReplayCore/make_helm_fixture.mjs > …/helm.json`, and the bundled polar to regenerate after `build_polar.py --write-js`), `docs/helm.md` ("Files and tests": the Swift copy and its fixture, so a rule change there knows to regenerate).

- [ ] **Step 1:** Write the sections.
- [ ] **Step 2: Commit** `"Docs: Take Helm in the Vision Pro app"`
