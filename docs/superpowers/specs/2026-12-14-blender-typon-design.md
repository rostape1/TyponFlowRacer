# Typon from Blender — design

Status: for approval, 2026-12-14. Approach A chosen by the owner.

## Why

The 3D replay (`static/replay3d.html`) draws Typon from basic shapes in code (`makeSailboat` in
`static/js/sailboat3d.js`). From a distance this is fine. Close up it looks like a toy: faceted hull,
sharp edges, flat lighting, few deck fittings. The owner wants the boat to look like Typon, first in the web
replay and later in the AR files and in a planned Vision Pro app (3DFlowracer). Blender gives what three.js
code does not: smooth surfaces, rounded edges, and soft contact shadows baked into textures (ambient
occlusion), which cost nothing at run time.

The owner does not model by hand. An LLM writes a Blender Python script, Blender runs it with no window,
and the result is checked by rendered images. The script is the source; the `.blend` file is never committed.

## Goals

1. A script, `tools/build_boat.py`, that builds Typon's body in Blender and writes `static/models/typon.glb`.
2. The web replay shows Typon with that body. The moving parts (boom and main, genoa, spinnaker and its pole in
   use, blooper, mainsheet car and tackle, genoa sheets and cars, crew, flag, telltales, sail marks) stay in
   code and work exactly as now.
3. The body matches the references in `~/Documents/typon-photos/` (see its README) and the facts below.

## Non-goals

- The sails. They stay as they are (owner: "we can worry about sails later").
- Rivals. They keep their `.glb` models (`rival3d.js`) or the code-built Swan.
- The AR files. They keep the code-built Typon until a later step (see "Later").
- An interior.
- The second spinnaker. The banded kite is a later change; it is not part of the body.

## Anti-goals (a failure even if it works)

- **Two hull shapes that drift apart.** The hull measurements must have one source (see "One source").
- **Parts that float or sink.** Crew, the traveller, the sheets and the boom hang on body geometry. If the
  Blender body puts the deck, the coaming or the mast in a different place, they float. The attachment points
  must agree with the body, and a test must fail if they don't.
- **A slower page.** The replay must not get noticeably slower to load or to draw.
- **Reference photos or drawings in the repo.** They are private: several photos are © Rolex / Sharon Green, and the
  S&S drawings are Mystic Seaport copies marked "do not reproduce". Nothing from `~/Documents/typon-photos/` is
  ever committed or published, and neither is a render that contains one.

## Facts about the boat (owner, 2026-12-14)

- Swan 47 hull **47/014**, built **February 1976** (builder's plaque). The docs say 1975; fix them in this work.
- Drawings: Nautor general arrangement 47/013 (the hull before Typon) and a profile and deck drawing of
  47/043 (a later hull). Use the drawings for shape and position. Where a drawing and a photo of Typon
  disagree on a fitting, the photo wins.
- **17 winches** (owner, corrected 2026-12-14 from the photo from the backstay, 2021): 8 a side, six on the white
  top of the coamings (the primary the third from forward) and two on the side deck by the doghouse; and one on the
  mast, starboard. The coamings' top is a wide, crowned white surface, and forward of the doghouse the trunk's top
  slopes down to the deck (teak), with the mast and two hatches on it. The companionway is open and flush.
- **Two spinnaker poles**, one stowed on each side deck by the toerail. The windward one leaves the deck when
  the kite is up (`setSails` already does this).
- Name: TYPON with a logo on the transom, and small TYPON letters on each side, mid-topsides. The code model
  puts the small name on the bows; move it.
- Fittings from the photos: rope clutches on the front of each coaming with turning blocks; dorade box with a
  cowl and guard rail on the foredeck, on the centreline between the large forward hatch and the small hatch
  forward of the mast; the doghouse cowls; small hatches with blue perspex in white frames; flush stainless
  deck plates; windlass on a teak pad at the stem; turning blocks at the mast foot; genoa tracks and cars;
  aluminium toerail; stanchions and two lifelines; bow pulpit with hooded nav lights; pushpit with a Lifesling
  bag and a white box; black backstay adjuster; white mushroom vent aft; stainless chimney vent on the
  starboard quarter; folding stainless ladder on the transom; curved white coaming round the helmsman's
  platform; wheel, pedestal, compass, grab rail and cup holder as now; footwell grille and winch-handle
  pocket; instrument displays in the starboard cockpit side and on the starboard doghouse vent box.
- Colours: white hull, navy cove stripe ending in the Swan arrow at the bow, double navy boot stripe, dark navy
  bottom paint (bright blue in 2019; dark navy now, from the newer travel-lift photos: use dark navy); trunk sides
  white with two navy bands, long ports in the upper one; grey weathered teak.
- Under water: the S&S fin keel, the spade rudder, and a propeller on its shaft aft of the keel (the code model
  has no propeller).
- Transom: TYPON in navy letters with a logo below it (`hull-travel-lift-stern-on-fullres.jpeg`).
- Main references for the hull, all full size: `hull-hardstand-port-profile-2019.jpg` (the whole hull out of the
  water, rig out: the primary profile reference), `hull-travel-lift-stern-on-fullres.jpeg`,
  `hull-travel-lift-bow-quarter.jpeg`. A flat copy of the S&S lines plan is still missing; until then the sections come from the S&S
  construction plan (next item).
- S&S drawings (owner, 2026-12-14): `drawing-ss-2201-construction-plan.pdf` has hull sections drawn at several
  stations, with the station scale along the base. They are the best section source until a lines plan arrives:
  measure them in this work. `drawing-ss-2201-scantling-comparison.pdf` (dwg 2201-10, 1974) shows one more
  section, with no scale. Its specs differ a little from the repo's: S&S give LOA 47'6", DWL 35'0", beam 14'0"
  (4.27 m), draft 7'5½" (2.27 m); the repo uses 14.58 m, 4.19 m and 2.33 m, from the spec and the ORC
  certificate. Keep the repo's values (the certificate measures the boat as built) and note the difference.
- Typon floats a few inches below the top of the bottom paint.

## Approaches

| | What | Trade-off |
|---|---|---|
| **A (chosen)** | Blender builds the body (everything that never moves). Code keeps the moving parts and hangs them on the body. | All sail logic keeps working. The seam between body and moving parts needs care. |
| B | Blender builds everything, sails with named parts, like the rivals. | Every sail movement written again; the blooper and the spinnaker set are hard. Much more work for sails that already look fine. |
| C | No Blender. Improve the code-built boat. | Cheapest, but no smooth surfaces, rounded edges or baked lighting: the reasons to use Blender. |

The owner chose A.

## Design

### One source for the hull's shape

The hull tables (`HB`, `S`, `KB`, `MID`, `NX`, `FWD`, `TW`, the transom and keel/rudder foils, `TH`, `BD`, the
cockpit stations, `MAST_Z`, `DECK`, `TOP`, `GOOSE`) stay in `sailboat3d.js` and stay the only copy.
`sailboat3d.js` exports them as one object (`TYPON_LINES`). A small Node script, `tools/boat_lines.mjs`, imports
`sailboat3d.js` the way `tools/export_ar.mjs` already does and writes them as JSON. `build_boat.py` reads that
JSON. A better lines plan later means editing the tables in one place; the code-built Swan (rivals, AR) and the
Blender Typon both follow.

Blender then adds what the tables can't: a smooth surface through them (subdivision or a lofted surface), rounded
edges, fittings, materials and baked lighting.

### The body: what Blender builds

Hull with keel and rudder; deck, trunk, doghouse, bridge deck, footwell, benches and helm platform; all the fixed
fittings in "Facts"; the fixed rig (mast, spreaders, shrouds, stays, backstay adjuster); pulpits, stanchions and
lifelines; the two stowed poles, each its own named node (`pole_stowed_port`, `pole_stowed_stbd`) so `setSails`
can still hide the one in use; the traveller track (the car stays in code, as it follows the boom); stripes,
bands and lettering.

### Attachment points

The body carries named empty nodes where code hangs the moving parts: mast foot and gooseneck, masthead, forestay
top and tack, traveller line, genoa tracks, sheet turning blocks, primary winches, crew positions, the backstay
point for the flag. Names are a fixed list in `build_boat.py` and in `sailboat3d.js`.

Since both sides compute these points from the same `TYPON_LINES`, they agree by construction. A test makes
it certain: `tests/test_invariants.mjs` reads the empties from `typon.glb` (the glTF JSON chunk, no three.js
needed) and checks each against the point `sailboat3d.js` computes, within 1 cm. It also checks that every name
the code expects exists.

### The page

`makeSailboat` gains an option, `body`: a loaded glTF scene. With `body`, it skips building its own body
and builds only the moving parts, hung on the body's attachment points. Without it, it works as today, for
rivals and the AR export.

The page loads `models/typon.glb` the way `rival3d.js` loads rival models. Until the model has loaded, or if it
fails to load, Typon is the code-built boat; a failure logs one console warning. That fallback is acceptable
here because the boat's look is not navigation data.

### Lighting (call made in review)

Bake **ambient occlusion only** (soft contact shadows in corners, under fittings, in the cockpit), as an
occlusion map on normal PBR materials. The page's live lighting stays: the sun set to the race's time, its
shadows (sails on the deck, boat on the water), the sky environment and the cloud dimming
(`replay3d.html`). A full lighting bake would fix the light to the hull, so it would not turn with the boat or
match the sun on the water, the bridge and the rivals. The body casts and receives real-time shadows like
today's boat.

### Changes to the code-built boat (call made in review)

The tables and the fitting positions may be corrected in this work, and the code-built Typon follows them.
That is what one source means: there is no frozen second copy. So:

- Measured shape corrections (sheer, beam, sections, trunk outline) go into the tables. They change the
  code-built Swan too, which is the page fallback, the AR Typon and the stand-in for rivals that have no model.
  The rival stand-in is not a model of those boats anyway, so a better Swan does it no harm.
- Fitting positions the moving parts need (the primary winches, the sheet turning blocks, the crew places, the
  traveller) move out of literal numbers in `makeSailboat` into `TYPON_LINES`, so the Blender body and the code
  read them from one place.
- The corrected layout (16 winches, name moved, double boot stripe) also goes into the code-built boat where it
  is cheap. Where it isn't, the code-built boat may stay simpler than the Blender body, but it must not
  disagree with it on any attachment point.
- `ar.yml` rebuilds the AR files when `sailboat3d.js` changes; check one of them after the change.

### Budgets

- `typon.glb` at most 3 MB, about 150 000 triangles at most.
- Baked lighting (ambient occlusion) in the vertex colours (`COLOR_0`), not a texture atlas: the repo reads `.glb`
  files with its own `parseGlb` (`rival3d.js`), which has no texture or UV support, and the page does not load
  three's `GLTFLoader` (changed while planning, 2026-12-14).
- No visible drop in frame rate in the replay on the owner's Mac.

### Building and checking

- `blender -b -P tools/build_boat.py` (Blender 5.3.1, pinned in the script's header) writes `static/models/typon.glb`
  and review renders to `~/Documents/typon-photos/renders/`, **outside the repo**.
- The renders use fixed cameras that match the main reference photos: port side profile (the hard-stand
  photo), starboard bow quarter, stern-on (the travel-lift photos), from the mast looking aft, from the bow
  looking aft. Each render is put side by side with its photo.

### Acceptance (owner, 2026-12-14)

The builder checks first, then the owner confirms. Two checkpoints:

1. **Hull shape.** The builder compares the port profile and stern-on renders with the hard-stand and
   travel-lift photos: freeboard, sheer, both overhangs, the transom, keel and rudder outlines within 5 cm at
   full scale, stripes and bottom paint in the right places. The builder reports the measured differences and
   the side-by-side images. The owner confirms or asks for changes.
2. **Whole body.** Every fitting in "Facts" is present and in about the right place in the five views, the
   replay works in a browser (both tacks, kite up and down, blooper), the budgets hold, and the tests pass. The
   builder reports, the owner confirms.

The renders and side-by-side images are written only to `~/Documents/typon-photos/renders/`, never inside the repo,
because they include the private photos (owner: no photos in git). The script refuses an output path inside the repo.
- The replay is checked in a browser (CLAUDE.md: visual changes must be seen).
- CI has no Blender. It runs only the attachment-point test against the committed `typon.glb`.

### Docs

- `docs/logging-and-playback.md`: how the Blender body is built, the attachment points, and the facts above
  (1976, 47/014, the name, the winches).
- CLAUDE.md file map: one row for `tools/build_boat.py` and `typon.glb`.

## Later (not in this work)

0. **Lines plan:** when a flat copy of the S&S lines plan arrives, measure every station into the tables.
1. **AR files:** `make_ar.py` takes Blender's own USD output for Typon.
2. **The banded kite** as a second, switchable spinnaker.
3. **3DFlowracer** loads the same body.

## Left to the builder

- Surface method in Blender (subdivision of the code's rings, or a lofted surface).
- UV layout and the bake setup.
- Fitting dimensions not given by the drawings or photos: take them from typical 1970s Swan hardware.
- How `makeSailboat` is split into body and moving parts, as long as the code-built boat keeps working for
  the fallback, the rivals and the AR export.
