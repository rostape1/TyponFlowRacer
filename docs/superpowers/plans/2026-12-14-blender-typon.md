# Typon from Blender — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Typon's hull, deck and fixed fittings come from a Blender script as `static/models/typon.glb`, and the 3D replay hangs the existing code-built sails, boom, crew and mainsheet on it.

**Architecture:** The hull tables move to module scope in `sailboat3d.js` as `TYPON_LINES`, with a pure `typonAnchors()` that computes the attachment points. Node dumps both to JSON; `tools/build_boat.py` (Blender, headless) builds the body from that JSON and writes the `.glb` with named empty nodes at the anchors. The page reads the `.glb` with the repo's own reader (`parseGlb`, extended) and passes it to `makeSailboat({ body })`, which then builds only the moving parts.

**Tech Stack:** Blender 5.3.1 (Python `bpy`, run as `blender -b -P`), vanilla JS ES modules, three.js 0.187.0 from cdnjs (page only), Node test scripts with no dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-blender-typon-design.md` (approved 2026-12-14).

## Execution (owner, 2026-12-14)

- **Native:** one session implements every task (superpowers:executing-plans), then one fresh reviewer checks the
  branch at the end.
- **Start in a fresh session**, not the one that wrote this plan.
- **Hull first (milestone 1):** Tasks 1, 2, 3, 4, then **Task 6H** below. Stop after Task 6H and report. Task 5,
  the full Task 6 and Task 7 are milestone 2, started only on the owner's go.
- **Keep image cost down:** renders at most 800 px on the long side; compare two or three views per round, not all
  five; read a render only when it changed.

### Task 6H (milestone 1 only): the page uses the Blender hull, today's deck on top

Same files, interfaces and tests as Task 6, with one difference: the option is `makeSailboat(THREE, { ..., hull
= null })`, where `hull` is a group from `makeTyponBody` holding only the hull-stage nodes (`hull`, `keel`,
`rudder`, `propeller`, `stripes`). With `hull`, `makeSailboat` skips its own hull, keel, rudder and topside bands,
and builds everything else (deck, fittings, rig, moving parts) as today. The two fit by construction, because
`build_boat.py` builds the hull from the same `TYPON_LINES`. The browser check (Task 6 Step 5) also looks at the
deck edge and the toerail from close up, for gaps or overlap between the Blender hull and the code deck. A
`docs/logging-and-playback.md` paragraph says the hull now comes from Blender (Task 7's doc step, cut down to
that). Milestone 2 replaces `hull` with `body`.

## Global Constraints

- Nothing from `~/Documents/typon-photos/` is ever committed or published, and neither is a render that contains one. Renders go only to `~/Documents/typon-photos/renders/`; `build_boat.py` exits with an error if asked to write a render inside the repo.
- The hull tables have one source: `TYPON_LINES` in `static/js/sailboat3d.js`. No Python copy of any table value.
- `typon.glb` ≤ 3 MB and ≤ 150 000 triangles.
- Attachment points in the `.glb` agree with `typonAnchors()` within 1 cm.
- Called without `body`, `makeSailboat` keeps working for rivals, the page fallback and `tools/export_ar.mjs`. Until a task deliberately changes the tables, `node tools/export_ar.mjs` output stays byte-identical.
- The page's live lighting stays (sun at race time, shadows, sky, cloud dimming). Only ambient occlusion is baked.
- Bottom paint dark navy; built 1976; hull 47/014.
- **Call made while planning (changes one line of the spec):** the occlusion is baked into **vertex colours** (`COLOR_0`), not a texture atlas. The repo reads `.glb` files with its own `parseGlb` (`rival3d.js`), which has no texture or UV support, and the page does not load three's `GLTFLoader`. Vertex colours need neither. Lettering (TYPON, the logo) is geometry, as in today's `lettering()`. The spec's "Budgets" line is updated in Task 7.
- Commits go on branch `blender-typon`. Never `git add -A`; add files by name.

## Review Focus

1. **The model fails to load or is missing** (404, truncated file, offline on the Pi): Typon must appear as the code-built boat, with one console warning, and the replay must run. Test in Task 6.
2. **A future table edit without a rebuild of `typon.glb`**: the body and the moving parts disagree, and the crew float. The anchor-parity test in Task 5 must fail in CI. Test in Task 5 (mutation: change one table value, see it fail).
3. **The windward pole on the other tack and gybe**: `setSails` must hide `pole_stowed_port` or `pole_stowed_stbd` from the body, as it does today with its own poles. Test in Task 6.
4. **Rivals after the `parseGlb` change**: the J/105 and the generic model must parse to the same parts as before. Golden test in Task 3.
5. **Shadows on the Blender body**: it must cast and receive real-time shadows like today's boat (the page's `traverse` sets `castShadow`). Browser check in Task 6.

---

### Task 1: Hull tables and attachment points at module scope

**Files:**
- Modify: `static/js/sailboat3d.js` (lines ~226-249, 343, 360-361, 489, 556-564, 641-644, 784-804: the tables, `sheer`, the trunk, the rig constants, the traveller, the forestay, the crew places)
- Create: `tests/test_boat_model.mjs`
- Modify: `.github/workflows/deploy.yml` (add the new test after `test_helm.mjs`)

**Interfaces:**
- Produces: `export const TYPON_LINES` — a plain object: `{ LOA, ZC, HB: [[zb, m]...], S, KB, MID, NX, FWD, TW, TIP, TOPC, TH, T0, T1, DH, BD, FW0, FW1, MAST_ZB: 6.45, BAS: 1.55, MASTHEAD: 19.0, TRZ: 10.06, keel: {...}, rudder: {...}, crew: {...} }` — every number `makeSailboat` uses for the body or for placing a moving part. Values copied, not changed.
- Produces: `export function linesFns(lines) -> { HB, S, KB, MID, NX, FWD, TW, Z, sheer, half, zAt }` — the same interpolating functions `makeSailboat` uses today (`table()` moves to module scope).
- Produces: `export const ANCHOR_NAMES` — `['mast_foot', 'gooseneck', 'masthead', 'forestay_tack', 'forestay_head', 'traveller_port', 'traveller_stbd', 'sheet_block_port', 'sheet_block_stbd', 'primary_winch_port', 'primary_winch_stbd', 'crew_helm', 'crew_trim_fwd', 'crew_trim_aft', 'backstay_flag']`.
- Produces: `export function typonAnchors(lines = TYPON_LINES) -> { [name]: [x, y, z] }` — no THREE. Model frame: metres, x starboard, y up from the waterline, bow toward −z. Crew points are on the port (windward-when-sails-to-starboard) side, as built today.

- [ ] **Step 1: Record the golden AR export before any change**

Run: `(cd tools && npm i -q --no-save --no-package-lock three@0.187.0) && node tools/export_ar.mjs > /tmp/ar_before.json && shasum /tmp/ar_before.json`
Expected: a hash; keep the file.

- [ ] **Step 2: Write the failing tests** in `tests/test_boat_model.mjs`, in the `ok/eq/section` style of `tests/test_invariants.mjs`, importing `sailboat3d.js` through a `data:` URL as `tools/export_ar.mjs` does:

```js
section('TYPON_LINES and typonAnchors');
eq('anchor names', Object.keys(typonAnchors()).join(), ANCHOR_NAMES.join());
const a = typonAnchors(), F = linesFns(TYPON_LINES);
near('gooseneck', a.gooseneck, [0, F.sheer(0.4) + 1.55, F.Z(6.45)], 0.001);
near('masthead', a.masthead, [0, F.sheer(0.4) + 19.0, F.Z(6.45)], 0.001);          // TOP = DECK + 19.0
ok('crew on the port side', a.crew_trim_fwd[0] < 0 && a.crew_helm[0] < 0);
ok('typonAnchors needs no THREE', !/THREE/.test(typonAnchors.toString()));
```

(`near(label, got, want, tol)` compares each coordinate.)

- [ ] **Step 3: Run it to see it fail**

Run: `node tests/test_boat_model.mjs`
Expected: FAIL, `TYPON_LINES` / `typonAnchors` not exported.

- [ ] **Step 4: Move the tables and helpers to module scope**, and make `makeSailboat` read them through `linesFns(TYPON_LINES)`. Implement `typonAnchors` from the same expressions `makeSailboat` uses today for each point (e.g. the traveller ends from `TRZ`, `TRY`, `TRX`; the crew from lines 802-804).

- [ ] **Step 5: Run the tests**

Run: `node tests/test_boat_model.mjs && node tools/export_ar.mjs > /tmp/ar_after.json && cmp /tmp/ar_before.json /tmp/ar_after.json`
Expected: all ok; `cmp` prints nothing (byte-identical).

- [ ] **Step 6: Add the test to CI** — a `node tests/test_boat_model.mjs` step in `deploy.yml`'s test job, after `test_helm.mjs`.

- [ ] **Step 7: Commit**

```bash
git add static/js/sailboat3d.js tests/test_boat_model.mjs .github/workflows/deploy.yml
git commit -m "Typon's hull tables and attachment points at module scope"
```

---

### Task 2: The tables as JSON for Blender

**Files:**
- Create: `tools/boat_lines.mjs`
- Modify: `tests/test_boat_model.mjs`

**Interfaces:**
- Consumes: `TYPON_LINES`, `typonAnchors`, `ANCHOR_NAMES` (Task 1).
- Produces: `node tools/boat_lines.mjs` prints `{ "lines": TYPON_LINES, "anchors": typonAnchors(), "anchorNames": ANCHOR_NAMES, "source": "static/js/sailboat3d.js" }` as JSON to stdout. No arguments, no dependencies (it must run without `three`).

- [ ] **Step 1: Write the failing test**: run the script with `execFileSync('node', ['tools/boat_lines.mjs'])`, parse it, and assert `eq('lines LOA', j.lines.LOA, 14.58)`, `eq('anchor count', Object.keys(j.anchors).length, 15)`, and that `j.anchors.gooseneck` equals `typonAnchors().gooseneck`.
- [ ] **Step 2: Run it to see it fail.** Expected: FAIL, script not found.
- [ ] **Step 3: Write `tools/boat_lines.mjs`.** Import `sailboat3d.js` by `data:` URL. `sailboat3d.js` must not need `three` at import time; if it does, fix that import, not the script.
- [ ] **Step 4: Run** `node tests/test_boat_model.mjs`. Expected: all ok.
- [ ] **Step 5: Commit** `tools/boat_lines.mjs tests/test_boat_model.mjs`: "boat_lines.mjs: Typon's tables as JSON for the Blender script".

---

### Task 3: `parseGlb` reads what the Blender body needs

**Files:**
- Modify: `static/js/rival3d.js:46-64` (`parseGlb`)
- Modify: `tests/test_boat_model.mjs`

**Interfaces:**
- Produces: `export function parseGlbScene(buf) -> { parts: [{ node, material, pos: Float32Array, idx, nrm?: Float32Array, col?: Float32Array /* RGB 0..1 */, matrix: number[16] }], anchors: { [nodeName]: [x, y, z] }, materials: { [name]: { color: [r,g,b], roughness, metalness } } }`. Node transforms are full TRS and nested (children), applied to `pos`/`nrm`. `anchors` holds every node with no mesh, at its world position. `COLOR_0` as float or normalised unsigned byte/short.
- Produces: `parseGlb(buf)` stays, as `parseGlbScene(buf).parts` mapped to today's shape `{ node, material, pos, idx }`. Its output for today's two models must not change.

- [ ] **Step 1: Golden snapshot first.** In the test, before changing `rival3d.js`, compute for `static/models/j105.glb` and `sailboat.glb`: part count, and per part `node`, `material`, vertex count, and the sum of `pos`. Write the expected values into the test as literals.
- [ ] **Step 2: Write the failing tests** for `parseGlbScene` with a glb built in the test (a helper `makeGlb({ nodes, meshes, materials })` that writes the JSON and BIN chunks): a parent node rotated 90° about y with a child mesh translated by `[1, 0, 0]` must land at `x ≈ 0, z ≈ −1`; a node with no mesh named `gooseneck` at `[0, 2, 3]` appears in `anchors`; a `COLOR_0` of unsigned bytes `[255, 128, 0]` reads as `[1, 0.502, 0]`.
- [ ] **Step 3: Run** `node tests/test_boat_model.mjs`. Expected: the golden checks pass, the new ones FAIL.
- [ ] **Step 4: Implement `parseGlbScene`; reimplement `parseGlb` on it.**
- [ ] **Step 5: Run** `node tests/test_boat_model.mjs`. Expected: all ok, the golden checks unchanged.
- [ ] **Step 6: Commit** `static/js/rival3d.js tests/test_boat_model.mjs`: "parseGlb: nested transforms, normals, vertex colours, empty nodes".

---

### Task 4: The Blender hull — checkpoint 1

**Files:**
- Create: `tools/build_boat.py`
- Modify: `static/js/sailboat3d.js` (`TYPON_LINES` section values, measured)
- Create: `static/models/typon.glb`
- Modify: `tests/test_boat_model.mjs`

**Interfaces:**
- Consumes: `node tools/boat_lines.mjs` (Task 2); the script runs it with `subprocess` from the repo root.
- Produces: `blender -b -P tools/build_boat.py -- [--stage hull|body] [--renders DIR] [--no-glb]`. Default `--stage body`, default renders `~/Documents/typon-photos/renders/`. Writes `static/models/typon.glb` (Y-up, metres, bow toward −z: the glTF exporter's `export_yup=True` with the hull built bow toward +y in Blender's Z-up frame, so the result matches the model frame of Task 1) and PNG renders. Exits non-zero if `DIR` is inside the repo, or if Blender is not 5.3.x.
- Produces: mesh node names `hull`, `keel`, `rudder`, `propeller`, `stripes`, materials named `gelcoat_white`, `navy`, `antifouling`, `teak`, `stainless`, `aluminium`, `dark`, `glass` (the page maps them in Task 6).

- [ ] **Step 1: Measure the sections.** From `drawing-ss-2201-construction-plan.pdf`, measure each drawn section (half-breadth by height, against the station scale on the base). Convert the largest to the tables' form (`MID` as a fraction of `HB` by `t`), and add per-station sections where the drawing has them. Keep LOA, beam and draft at the repo's values (spec: the certificate wins). Write what was measured, and how, in the commit message.
- [ ] **Step 2: Write the failing tests:** `static/models/typon.glb` exists; parsed by `parseGlbScene`, the hull's bounding box gives length `14.58 ± 0.01`, beam `2·max(HB) ± 0.01`, draft (lowest keel point) `2.33 ± 0.01`; node names include `hull keel rudder propeller`.
- [ ] **Step 3: Run** `node tests/test_boat_model.mjs`. Expected: FAIL, no `typon.glb`.
- [ ] **Step 4: Write `build_boat.py`, hull stage:** clear the default scene (it holds a cube that hides the boat); build the hull surface from the tables (subdivision of the code's rings, or a loft — builder's choice), keel, rudder, a two-blade propeller on its shaft aft of the keel, the cove stripe with the Swan arrow, the double boot stripe, dark navy bottom paint; the transom name and logo, and the small mid-topsides name, as geometry. Renders: orthographic port profile and stern-on, plus perspective views at the hard-stand and travel-lift photo angles.
- [ ] **Step 5: Build and test**

Run: `blender -b -P tools/build_boat.py -- --stage hull && node tests/test_boat_model.mjs`
Expected: all ok; renders in `~/Documents/typon-photos/renders/`.

- [ ] **Step 6: Compare with the photos.** In the renders folder, put each render side by side with its photo (`hull-hardstand-port-profile-2019.jpg`, `hull-travel-lift-stern-on-fullres.jpeg`, `hull-travel-lift-bow-quarter.jpeg`). Measure freeboard, sheer, both overhangs, transom, keel and rudder outlines; each must be within 5 cm at full scale. Fix and rebuild until they are.
- [ ] **Step 7: Check the AR export changed only as the tables did**: `node tools/export_ar.mjs > /tmp/ar_hull.json` runs without error.
- [ ] **Step 8: STOP — checkpoint 1.** Report to the owner: the measured differences, and the paths of the side-by-side images (do not attach them anywhere outside this machine). Wait for confirmation before Task 5.
- [ ] **Step 9: Commit** `tools/build_boat.py static/js/sailboat3d.js static/models/typon.glb tests/test_boat_model.mjs`: "Typon's hull from Blender; sections measured off the S&S construction plan".

---

### Task 5: The Blender body — deck, fittings, rig, anchors

**Files:**
- Modify: `tools/build_boat.py`
- Modify: `static/models/typon.glb`
- Modify: `tests/test_boat_model.mjs`

**Interfaces:**
- Consumes: `anchors` and `anchorNames` from `boat_lines.mjs`.
- Produces: in `typon.glb`, one empty node per name in `ANCHOR_NAMES` at its anchor; mesh nodes `pole_stowed_port`, `pole_stowed_stbd` (each its own node); every fixed fitting in the spec's "Facts" list; occlusion baked into `COLOR_0` on every mesh (Cycles bake to a colour attribute).

- [ ] **Step 1: Write the failing tests:**
  - every name in `ANCHOR_NAMES` is in `parseGlbScene(glb).anchors`, each within 0.01 m of `typonAnchors()`;
  - nodes `pole_stowed_port` and `pole_stowed_stbd` exist;
  - file size ≤ 3 000 000 bytes, triangle count (sum of `idx.length / 3`) ≤ 150 000;
  - every mesh part has `col`.
- [ ] **Step 2: Run** `node tests/test_boat_model.mjs`. Expected: FAIL on the anchors and poles.
- [ ] **Step 3: Build the body in `build_boat.py`:** deck, trunk with navy bands and long ports, doghouse and cowls, bridge deck, footwell, benches, helm platform and its curved coaming; 16 winches (6 a side in the coaming row, one on the mast and one aft of the mast each side); clutches and turning blocks; foredeck hatches, dorade box with guard, flush plates, windlass; genoa tracks; toerail, stanchions, lifelines, pulpits with nav lights, pushpit with Lifesling and white box, backstay adjuster, vents, transom ladder; wheel, pedestal, compass, grab rail; traveller track (not the car); fixed rig (mast, two spreader sets, shrouds, stays). Then the empties, then the bake.
- [ ] **Step 4: Build and test.** Run: `blender -b -P tools/build_boat.py && node tests/test_boat_model.mjs`. Expected: all ok.
- [ ] **Step 5: Mutation check (Review Focus 2):** change one `TYPON_LINES` value that moves the gooseneck by 5 cm, run the test without rebuilding the glb, see `gooseneck` FAIL, then revert.
- [ ] **Step 6: Commit** `tools/build_boat.py static/models/typon.glb tests/test_boat_model.mjs`: "Typon's body from Blender: deck, 16 winches, fittings, rig, attachment points".

---

### Task 6: The page uses the Blender body

**Files:**
- Create: `static/js/typon3d.js`
- Modify: `static/js/sailboat3d.js` (`makeSailboat`, `setSails`)
- Modify: `static/replay3d.html:~398-421`
- Modify: `tests/test_boat_model.mjs`

**Interfaces:**
- Consumes: `parseGlbScene` (Task 3), `typonAnchors`, `surface()` (existing, for the finishes).
- Produces: `export function loadTyponBody() -> Promise<{ parts, anchors, materials }>` in `typon3d.js` — fetches `models/typon.glb`, rejects on HTTP error or parse error.
- Produces: `export function makeTyponBody(THREE, scene) -> THREE.Group` in `typon3d.js` — meshes with `MeshStandardMaterial` from the material map (finish per name via `surface()`), `vertexColors: true`, the two pole nodes reachable as `group.userData.poles = [port, stbd]`.
- Produces: `makeSailboat(THREE, { ..., body = null })` — with `body` (a group from `makeTyponBody`), it adds `body` and skips building the hull, deck, fittings, fixed rig and stowed poles; it builds the moving parts exactly as now, at the anchors; `setSails` toggles `body.userData.poles` as it does its own poles today. Without `body`, unchanged.

- [ ] **Step 1: Write the failing tests** (pure, no THREE): `loadTyponBody` with a stubbed `fetch` returning 404 rejects with a message containing `typon.glb`; returning a truncated buffer rejects.
- [ ] **Step 2: Run** `node tests/test_boat_model.mjs`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement `typon3d.js`, the `body` option and the page wiring.** On the page: `const typonBody = await loadTyponBody().catch(e => (console.warn('typon model:', e.message), null));` next to the rival loading, then `b.own ? makeSailboat(THREE, { ...b.style, body: typonBody && makeTyponBody(THREE, typonBody) })`.
- [ ] **Step 4: Run all tests:** `node tests/test_boat_model.mjs && node tests/test_invariants.mjs && node tools/export_ar.mjs > /tmp/ar_t6.json && cmp /tmp/ar_hull.json /tmp/ar_t6.json`. Expected: all ok; the AR export unchanged by this task.
- [ ] **Step 5: Browser check (CLAUDE.md: visual changes must be seen).** `python3 -m http.server 8888 --directory static`, open `replay3d.html` with the gstack `/browse` tool: confirm `typon.glb` is fetched (200), no console errors, and screenshots of Typon on port and starboard tack, kite up on both gybes (windward stowed pole hidden), blooper, and close up in the cockpit; shadows of the sails on the deck. Then rename `typon.glb` temporarily, reload, and confirm the code-built Typon appears with one `typon model:` warning (Review Focus 1). Restore the file.
- [ ] **Step 6: Commit** `static/js/typon3d.js static/js/sailboat3d.js static/replay3d.html tests/test_boat_model.mjs`: "3D replay: Typon from the Blender body, the code boat as fallback".

---

### Task 7: Docs and checkpoint 2

**Files:**
- Modify: `docs/logging-and-playback.md` (the 3D replay's model section, ~lines 536-575)
- Modify: `CLAUDE.md` (File Map rows; Tests table and the "eight" count; enforced list if a pitfall is added)
- Modify: `docs/superpowers/specs/2026-12-14-blender-typon-design.md` ("Budgets": vertex colours instead of a texture atlas)

- [ ] **Step 1: Write the docs.** In `logging-and-playback.md`: how the body is built (`build_boat.py`, `boat_lines.mjs`, the anchors and their test), how to rebuild after a table edit, the facts (47/014, February 1976 — replace "1975" everywhere it is stated as the build year), the S&S spec differences and why the certificate's values are kept, that the photos and drawings live in `~/Documents/typon-photos/` and never in the repo. In CLAUDE.md: File Map rows for `tools/build_boat.py`, `tools/boat_lines.mjs`, `static/js/typon3d.js`; a Tests row for `tests/test_boat_model.mjs`; "CI runs all nine".
- [ ] **Step 2: Run every suite.** `node tests/test_physics.mjs && node tests/test_staleness.mjs && node tests/test_invariants.mjs && node tests/test_replay.mjs && node tests/test_vessel_names.mjs && node tests/test_helm.mjs && node tests/test_boat_model.mjs && python3 tests/test_boat_server.py && python3 tests/test_log_clock.py`. Expected: all pass.
- [ ] **Step 3: Check no private file is tracked:** `git ls-files | grep -iE 'typon-photos|renders/|hardstand|travel-lift|sharon|2201'` prints nothing.
- [ ] **Step 4: STOP — checkpoint 2.** Report to the owner: every fitting present (the list against the five views), the browser screenshots, file size and triangle count, the tests. Wait for confirmation.
- [ ] **Step 5: Commit** the three docs: "docs: Typon's Blender body; built 1976, hull 47/014".
