# Laylines and the tack countdown: Vision Pro first, then the boat

Status: Part 1 (core + Vision Pro) built on branch `laylines` (2026-12-21); Part 2 (the boat) not started. Approach C chosen by the owner. Builds on Take Helm (`2026-12-15-take-helm-design.md`,
`docs/visionos.md`), the Helm tab (`docs/helm.md`) and the race files' tide (`static/js/tide.js`, `tools/race_tide.py`).

## Why

Two uses, in the owner's order:

1. **Vision Pro, as a game.** In Take Helm, see the recommended line to the next mark, sail it yourself, and find
   out whether you can beat the real Typon on a race the crew actually sailed.
2. **On the boat, in a race.** Open the Map view and see the laylines to the next mark and a countdown to the
   tack. The Helm tab shows only the countdown, so the helmsman sees it at a glance; the map shows why.

The 3D web replay is out of scope for now (it has no steering).

## Goals

- **One layline core**, in JS with a Swift copy held to it by a parity fixture (`P20`), as the sea and the trim are.
- **Laylines bent by the tide (approach C).** From the mark, sail *backwards* at Typon's ORC tacking angle on each
  tack, step by step, the current carrying the boat at each step. Each tack gives one curved line. Downwind the
  same with the ORC gybe angle.
- **Countdown:** the time until the boat, at her present speed and course over the ground, reaches the layline for
  the other tack: "TACK in 1:20". At the line: "TACK NOW". Past it: "OVERSTOOD +0:15". Downwind: GYBE.
- **The mark to sail to** from the regatta's course: you pick the course number the committee signals, the app
  steps to the next mark at each rounding by itself, and you can step forward or back by hand.
- **Dropped marks (W, O, G):** taken from the regatta's online course map when it is posted and the device is
  online; otherwise entered as the bearing and distance the signal boat displays, or by a tap on the chart. Manual
  entry works offline.
- **Fail visibly** (CLAUDE.md): no wind or no mark means no line, and the screen says why. **The tide falls back,
  labelled** (the owner, 2026-12-21), best first:
  1. the SFBOFS forecast for the hours she will sail (the Pi pre-warms 48 h of it, so it lasts at sea);
  2. the current she measures herself now (GPS over the ground minus speed and heading through the water, as
     `race_tracks.py` measures it), taken as the same over the whole leg;
  3. none: straight laylines.
  The line and the countdown always show which ("tide: forecast", "tide: measured", "no tide: straight lines").
  Never a line from numbers older than their source allows without saying so.

## Non-goals

- The route optimizer. It still sails ~1.4× the rhumb line (`docs/router-next-session.md`) and is too slow to run
  every few seconds.
- The 3D web replay.
- Wind shifts forecast ahead: the line is redrawn from the wind now, as it changes.
- Starting-line tactics (the start's own laylines, time-to-burn).

## Anti-goals: a failure even if it works

- A line that looks right but is drawn from an hour-old wind or a missing tide, with nothing on screen saying so.
- A countdown that jumps by minutes with each wind reading. It must be smoothed as the Helm tab smooths (`helm-logic.js`).
- On the boat, the raw B&G numbers: the core takes the *corrected* true wind and speed, the Helm tab's frame
  (`feedback: corrected numbers, not B&G`).

## Approaches considered

- **A. Straight laylines:** two lines from the mark at the ORC tacking angle, shifted by the current at the mark.
  Simple, but in the Bay the current changes along one leg (the Gate's ebb), so a straight line can be hundreds
  of metres out.
- **B. The route optimizer:** in principle the best, but over-detours and is too slow to redo live.
- **C. Laylines bent by the tide (chosen):** the backward integration above. Cheap enough to redo every few seconds;
  works from each past race's tide on Vision Pro and from the live forecast on the boat.

## The core (`static/js/laylines.js`, Swift copy in `ReplayCore`)

- **Input:** the mark (lat, lon), the true wind (TWD, TWS) — one value for the whole leg, the wind now —, the
  tacking and gybe angles and target speeds from the ORC polar at that TWS (`helm-targets.js` `beatAngle`,
  `gybeAngle` and their speeds), a current function `(lat, lon, t) → {e, n}` or null, and the time now.
- **Layline:** for each tack, step back from the mark in time (about 10 s steps, up to the leg's length plus a
  margin): the boat's velocity through the water at the target angle and speed, plus the current there and then,
  reversed. The points form a polyline in lat/lon. The tide is taken at the time the boat would be there
  (the time now plus the time still to sail), so a line on a long leg uses the tide of the hour she gets there.
- **Countdown:** intersect the boat's present course over the ground (from her speed through the water, heading and
  the current) with the other tack's layline; the time to that crossing is the countdown. Smoothed over a few
  seconds. On the layline (within a boat length, or a few seconds): TACK NOW. On the far side: overstood, with
  the time.
- **Which mode:** upwind when the mark is within the beat's range of the wind (the bearing to the mark within
  ~ the tacking angle plus a margin of the true wind direction), downwind likewise for the gybe angle, otherwise
  reaching: no layline, the line straight to the mark and no countdown.
- **Gates (2gate, 18gate):** two marks; lines to the nearer end, or to both ends as the builder judges clearest.
- **Rounding side (p/s)** decides on which side of the mark the line ends; a few metres, mostly for the display.

## Part 1: Vision Pro, in Take Helm

- The marks in the order sailed (builder check; builder's call): `course.marks` (`course.js` `courseMarks`) is
  built from Typon's track but lists named marks first and guessed ones after, a mark rounded twice once, with no
  rounding side. The export rebuilds the order from her rounding times (`roundings()`), a mark once per rounding.
  When a past race's course number is known (`regattas.json`), the courses file (Part 2) gives the order and
  sides instead. The line is drawn to the next unrounded mark; rounding is detected when you pass it.
- **Wind:** the race's logged true wind at the time (`Track.wind`), as Take Helm already uses.
- **Tide:** the app has none today (Take Helm's gap to the ghost "includes the tide: the model has no current").
  Add the race's tide file (`static/races/tide/<id>.json`) to what the app downloads, and port `tideAt` to Swift
  with a parity fixture. Then the same current also moves the boat in Take Helm, so the gap to the ghost becomes a
  fair comparison.
- **What you see:** the two laylines on the water as soft lines, the mark ahead, and the countdown on the panel
  next to the Helm guidance. At each mark, the gap to the real Typon (already there).
- **Beating the race:** the existing gap-to-ghost and finish timing are the score.

## Part 2: the boat

- **Course data:** a file per regatta, `static/races/courses-<regatta>.json`, beside `marks-<regatta>.json`: each
  course number with its marks in order, the rounding side and the finish area. Each mark in it is named by a key
  unique in the regatta, never by its bare code: `marks-bbs2026.json` has two marks under codes 1, 8 and 19, and
  Harding Rock twice under 9 (builder check). The courses file is transcribed from the sailing instructions'
  Attachment C (the 2016 BBS SI the owner sent; the 2026 numbers to be checked against this year's SI). The
  marks' positions from `marks-<regatta>.json`; dropped marks (W, O, G) have none.
- **Map view (`app.js`):** a Course control: pick the regatta and the course number. The laylines to the next mark
  on the chart, the countdown on the map, the mark list with the next one highlighted, step forward/back. Enter a
  dropped mark by bearing and distance from the signal boat (the signal boat's position: a tap, or Typon's own
  position when she passes it), or by a tap.
- **Live inputs:** the corrected true wind angle and boat speed as the Helm tab computes them (`helm-logic.js`),
  position from the NMEA store. **The true wind direction** (builder check; builder's call): heading + corrected
  TWA, with the heading made true as the race files make it (`build_polar.py`: the compass's calibration, then the
  variation `VAR_E` = 15.1° E; the live `$GPRMC` variation when present). The constant is written to JS by
  `build_polar.py --write-js` with the Helm targets, so Python and JS agree (`P20`). A 15° error would turn both
  laylines by 15°, so a test pins it; the tide from the SFBOFS current field the app already loads (the
  `data-loader.js` / router `RouterDataStore` grids), with its staleness gate (`P01`): a stale field means no tide,
  said on screen.
- **Helm tab:** one line under the banner, the countdown only: TACK in 1:20, TACK NOW, OVERSTOOD. Nothing when no
  course is set.
- **Works on the boat's own WiFi with no internet:** the course and marks files are static files served by the Pi
  (pre-warm them as the other `/data/` files); the online course map is only tried when reachable.

## Constraints

- No build step; vanilla JS modules (`static/js/`).
- The JS↔Swift copies held by fixtures, as `make_sea_fixture.mjs` and `make_helm_fixture.mjs` (`P20`).
- The live path must keep working at sea with no internet; a new static file the Pi serves follows the 5-file
  checklist in CLAUDE.md if it is fetched from upstream.
- The iPads on board run old Safari (the Helm tab runs on iOS 12): no syntax newer than the Helm tab's.

## Left to the builder

- The step size, the stopping length, and how the line is drawn on the water and on the chart.
- How the countdown is smoothed (match the Helm tab's sampling).
- Gate display, and how rounding is detected.
- The order inside each part.

## Open, to be settled with the owner

- How the online course map can be read (RegattaLog's embedded viewer: the marks file was copied from it by hand).

## Settled with the owner (2026-12-21)

- **No 2026 sailing instructions:** the courses come from the 2016 list, and are checked against this year's
  six BBS 2026 race tracks: for each race, the marks Typon rounded must be a course on the list, in order. The
  same check settles the duplicate codes (which "1" or "8" the courses meant: the one she went round). Courses
  the tracks don't confirm are marked "from 2016, unchecked" in the picker.
