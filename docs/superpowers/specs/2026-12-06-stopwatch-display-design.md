# StopWatch instrument display — design

Date: 2026-12-06. Status: phase C built. Phase A: [its own design](2026-12-06-stopwatch-phase-a-design.md), which replaces the replay tool below with `tools/nmea_udp_replay.py`.

## Intent

An M5Stack StopWatch (ESP32-S3, 1.75" round 466 px AMOLED) **mounted on the boat** as a
glanceable instrument. Large, clean numbers, readable at a distance. Peter's words: "large numbers,
clean to read", "use corrected numbers".

Three pages, switched with the keys:

1. **TWS**, with the Helm tab's steering instruction below it.
2. **BSP**.
3. **AWA**.

## Goals, non-goals, anti-goals

- Goal: readable at a glance from a few metres, in daylight.
- Goal (final, phase A): the same corrected numbers and the same instruction as the Helm tab.
- Non-goal: map, AIS, settings UI on the watch, battery operation (it is mounted; assume USB power).
- **Anti-goal: data that looks live and isn't** (the repo's characteristic failure, `P01` `P04`
  `P06`). A stale input blanks its number and says so. Never the last good value.
- Anti-goal: uncorrected numbers that look corrected. Phase C numbers are the B&G's raw ones, so
  every page says **RAW** while phase C is running.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| **A** | Node program on the Pi runs the Helm tab's own JS (`nmea-parser`, `nmea-store`, `helm-logic`, `helm-targets`), reads `/nmea`, sends the watch a small JSON view model | One copy of the calibration and rules. Needs Node on the Pi, a `startup.sh` line (`P38`), a port or route |
| B | Same JS inside `boat_server.py` through an embedded JS engine | No Node, but a native library inside the server that also proxies and logs. Rejected |
| **C** | Watch reads raw `/nmea` itself, shows the B&G's numbers, labelled RAW, no instruction | Quick to see working; not the corrected frame |
| (C++ port) | Calibration and rules re-written in C++ on the watch | A third copy of the `P20` mirror. Rejected |

**Picked: C first, then A** (Peter). The watch's display code is shared; phase A swaps the data
source and fills in the instruction line.

## Phase C — raw NMEA (this build)

**Data path.** Watch joins Wi-Fi, opens a WebSocket to `ws://<host>:8080/nmea`. Host candidates, in
order: `typonrpi4.local`, `192.168.47.231`, then a Mac running
`tools/nmea_ws_replay.py` for testing at home. One line per message, the raw sentence.

**Parsing** (C++ on the watch, only three sentences, no calculation):

| Value | Sentence | Field |
|---|---|---|
| TWS | `$IIMWD` | knots (field 5). The H1000's own true wind |
| AWA | `$IIMWV,…,R` | angle (field 1), relative; 0–180 shown with P/S |
| BSP | `$IIVHW` | knots (field 5) |

Strip a TAG block first (`P46`), find the `$`, verify the checksum, drop anything that fails. Empty
fields mean "no value", not zero. This duplicates three field indexes from `nmea-parser.js`; it is
throwaway once phase A lands, so no parity test.

**Staleness**, same limits as the Helm tab (measured send rates, `docs/helm.md`): NO NMEA after 5 s
of nothing, NO WIND after 12 s without `MWV`/`MWD`, NO SPEED after 8 s without `VHW`. A stale value
is replaced by a grey "NO WIND" etc., the number blanked. No Wi-Fi / no socket shows as NO LINK with
the host it is trying.

**Layout** (466 px round). Big digits are the page; everything else is small and grey.

```
        ╭──────────────╮
      ╱      TWS        ╲         label, small grey caps
     │                    │
     │      14.2          │       digits ~180 px tall, white, anti-aliased
     │                    │
     │       kn           │       unit, small grey
      ╲  RAW    ● ○ ○    ╱        RAW tag + page dots; link dot green/red
        ╰──────────────╯
```

- Page 1 (TWS): the instruction band sits under the number. In phase C it is empty.
- Page 3 (AWA): `34°` with **P** red / **S** green (nautical convention) beside the number.
- One decimal for TWS and BSP, whole degrees for AWA (the instruments send integer degrees).
- Black background (AMOLED pixels off = less glare, less power). The whole layout shifts a few
  pixels every minute so static text does not burn in.
- KEYA (yellow) = next page, KEYB (blue) = previous. The page is remembered across restarts.
- Brightness fixed high for daylight; tunable constant.

**Wi-Fi credentials** live in `firmware/stopwatch/include/secrets.h`, gitignored, with a committed
`secrets.example.h`. Several networks allowed (boat, home for testing).

## Phase A — corrected numbers (later, own design pass)

Node sidecar on the Pi loads the four browser files unchanged (the way `tests/test_helm.mjs` already
does), subscribes to `/nmea`, runs `HelmLogic.create().update(state, now)` and publishes about once a
second: `{state, tws, instruction, colour, bsp, awa, side, ages}`. The watch drops its parser and
draws the view model; the instruction band on page 1 fills in, RAW disappears. Open for that pass:
Node on the Pi, port vs a `boat_server.py` route (ports table, `P24`), how the sidecar itself
fails visibly.

## Left to the builder

Font choice for the digits (must be smooth at ~180 px), WebSocket library, exact grey levels,
reconnect back-off.

## Testing

- On the Mac: `firmware/stopwatch/tools/nmea_ws_replay.py` plays a recording over `/nmea` on 8080
  (`./play_logs.sh` replays in the browser, so its `/nmea` is silent). Watch on home Wi-Fi pointed at
  the Mac; the numbers must match the raw B&G values in the log.
- Unplug the replay: each page must go to NO NMEA within 5 s; stop wind only: NO WIND within 12 s.
- At the boat: on the Pi's `/nmea`. Not verifiable from here.
