# Take Helm, phase 2: the wheel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (chosen: inline). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Typon's wheel is a part of its own that turns with the rudder, and at the helm you turn it by pinching it and moving your hand round its hub.

**Architecture:** The Blender body puts the wheel's rim, spokes and hub in their own node, with a `wheel_hub` anchor; the page hangs that node on a pivot at the hub (so the export makes it a part with a pivot, as the boom); the app finds the `wheel` entity, turns it from the session's wheel, and a drag gesture on it sets the wheel from the hand's angle round the hub. The angle maths is in ReplayCore, tested.

**Tech Stack:** Blender 5.3 (`tools/build_boat.py`), three.js page code (`static/js/sailboat3d.js`), `tools/export_ar.mjs`, Swift/RealityKit app.

**Spec:** `docs/superpowers/specs/2026-12-15-take-helm-design.md` (phase 2; §3 "The wheel").

## Global Constraints

- After any change to `TYPON_LINES`, `typonAnchors` or `ANCHOR_NAMES`: `blender -b --python-exit-code 1 -P tools/build_boat.py` and commit `static/models/typon.glb` (`P48`); `node tests/test_boat_model.mjs` checks every anchor within 1 cm.
- The wheel turns about the boat's fore-and-aft axis (model +z, toward the stern). One wheel unit (−1…+1) = one full turn of the wheel each way (lock to lock two turns). + = starboard = clockwise seen from the helm (looking forward), i.e. a negative angle about +z.
- Pinch steering leaves the wheel where you let go (a real wheel stays); the ◀/▶ buttons still spring back.
- The app picks up the new model only after an AR build on `main` and a publish (or the debug `-baseURL`, not built yet: out of scope here).

## Review Focus

1. **A drag across the wheel's 12 o'clock** (angle wrapping from +180° to −180°): the wheel must not jump a whole turn. Test in Task 1 (`testDragAcrossTheWrap`).
2. **A drag that winds past full lock**: clamped at ±1. Test in Task 1 (`testDragClampsAtLock`).
3. **A pinch on the wheel while not at the helm** (replay): nothing turns. Behaviour in Task 3.
4. **A models.json with no wheel part** (before the AR rebuild): the app still runs, no wheel to turn, buttons still steer. Behaviour in Task 3.

---

### Task 1: The wheel's angle maths (ReplayCore)

**Files:** Modify `visionos/ReplayCore/Sources/ReplayCore/Sailing.swift`; Test `visionos/ReplayCore/Tests/ReplayCoreTests/SailingTests.swift`.

**Produces:** `public struct WheelGrip { public init(handAngle: Double, wheel: Double); public func wheel(handAngle: Double) -> Double }` — angles in radians round the hub, counter-clockwise seen from the helm; the wheel follows the hand: + hand angle (counter-clockwise) turns it to port (−). Keeps the hand's turning since the grip, unwrapped across ±π, clamped to ±1. `public func wheelAngle(_ wheel: Double) -> Double` = −2π·wheel (radians about +z).

- [ ] Failing tests: `testGripFollowsTheHand` (grip at 0 with wheel 0; hand at −π/2 → wheel +0.25), `testDragAcrossTheWrap` (grip at 3.0; hand to −3.0, i.e. 0.28 rad counter-clockwise through π → wheel −0.045, not ≈ +0.95), `testDragClampsAtLock` (wind clockwise 1.5 turns in steps → +1), `testWheelAngle` (wheelAngle(0.25) = −π/2).
- [ ] Implement; run; PASS; commit.

### Task 2: The wheel as a part

**Files:** `static/js/sailboat3d.js` (`ANCHOR_NAMES` + `typonAnchors`: `wheel_hub` = [0, S(12.85) + 0.42, Z(12.85)]; in `makeSailboat` with a body: the body's `wheel` node on a pivot group at the hub, `userData.parts.wheel`, `userData.setWheel(rad)`), `tools/build_boat.py` (the rim, spokes and hub to node `wheel`; the axle stays in `fittings`), `tools/export_ar.mjs` (`wheel` in `exportParts`, `parts.wheel.axis = [0, 0, 1]`), `tests/test_boat_model.mjs`, `static/models/typon.glb` (rebuilt).

- [ ] Failing tests in `test_boat_model.mjs`: `typon.glb has a wheel node`, `the wheel's vertices are round the wheel_hub anchor (all within 0.65 m of it)`, `makeSailboat with the body gives parts.wheel, pivoted at the hub`.
- [ ] Implement; rebuild `typon.glb`; `node tests/test_boat_model.mjs` → all passed; all JS suites pass.
- [ ] Look: render the cockpit (`blender … --no-glb --renders /tmp/typon-renders`, `cockpit_from_backstay`): the wheel unchanged.
- [ ] Commit.

### Task 3: Turning it in the app

**Files:** `visionos/TyponReplay/RaceScene.swift` (the rig's `wheel` entity; at the helm `wheelAngle(helm.wheel)` about the model's +z at its pivot; in the replay 0; immersed, a collision sphere and input target on it), `visionos/TyponReplay/ImmersiveView.swift` (a drag gesture targeted at the wheel: on start `WheelGrip(handAngle:wheel:)`, on change `helm.grip(wheel)`, on end release), `visionos/TyponReplay/Playback.swift` (`HelmSession.grip(_ wheel: Double?)`: while gripped the wheel is set and does not spring back; after release it stays).

- [ ] Build → SUCCEEDED. Simulator: the demo at the helm; hold ◀ Port → screenshot shows the wheel turned. (The pinch drag itself needs a click-drag in the Simulator or the headset: say so.)
- [ ] Commit; docs (`docs/visionos.md` Take Helm: the wheel) in the same commit.
