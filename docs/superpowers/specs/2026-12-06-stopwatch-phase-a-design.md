# StopWatch phase A: corrected numbers from the Pi (design)

Date: 2026-12-06. Status: approved and built 2026-12-06; not yet deployed to the Pi. Follows
[2026-12-06-stopwatch-display-design.md](2026-12-06-stopwatch-display-design.md) (phase C, built).

## Intent

Today the watch shows the raw B&G numbers, labelled RAW. Phase A gives it the same corrected
numbers and the same steering instruction as the Helm tab, so the watch and the tab never disagree.

**Wording rule (Peter):** never call the new part an "engine" in code names, logs, docs or on
screen. On board, "engine" means the diesel. It is the **helm calculator**.

## Pages (after phase A)

| # | Page | Value | Source |
|---|---|---|---|
| 1 | TWS + instruction | `tws10` (corrected true wind, 10 m height, as on the Helm tab) and the banner text below it | `chain()` + `update().main` |
| 2 | Helm | the instruction, large and coloured; corrected AWA small above it (Peter: AWA, not true wind); below it `92% VMG`, or `101% POLAR` on a reach, as on the Helm tab's banner | `update().main` + `chain()` + `vmgPct`/`polarPct` |
| 3 | Boat speed | `stw` (paddlewheel corrected for heel and calibration) | `chain()` |
| 4 | AWA + instruction | `awaCorr` (corrected apparent angle), 0–180, the instruction below it and PORT/STBD below that | `chain()` |
| 5 | AWS | apparent wind speed, heel-corrected | `heelCorrect()` |
| 6 | Logo | | |

The helm and AWA pages also draw a triangle at the screen's edge where the apparent wind comes
from: top = 0°, 3 o'clock = 90° (starboard, green), 9 o'clock = port (red), pointing in.

The helm page has no raw form: with `/helm` gone it says NO HELM, "raw numbers only".

When the calculator is up but cannot correct (NO HEEL, and the like), the watch shows the raw
numbers marked RAW, and goes back to corrected at the first message with numbers (Peter,
2026-12-06: "no heel can be normal"; the autopilot's compass sends heel, and it may be off). The
helm page then shows the calculator's state, "raw numbers only".

AWS was added on 2026-12-06 (raw, in phase C). It is already on the watch.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A1 (picked)** | `boat_server.py` starts the helm calculator as a Node child process. It gets NMEA lines on stdin and writes one JSON line a second on stdout. `boat_server.py` serves them on a new WebSocket route `/helm` on 8080 | One process for systemd to manage, no new port (`P24`). The server must restart the child if it dies |
| A2 | A separate Node service with its own port and its own systemd unit | Independent of `boat_server.py`, but a new port, a new unit and a `startup.sh` change that lands one boot late (`P38`) |
| Port to C++ on the watch | Rejected: a third copy of the calibration (`P20`) |

## Design

**Helm calculator, `pi/helm_calc.js`.** Node, no npm packages. It loads `nmea-parser.js`,
`nmea-store.js`, `helm-targets.js` and `helm-logic.js` unchanged, the way `tests/test_helm.mjs`
already loads them. It reads NMEA lines from stdin into the store. Once a second it writes one JSON
line:

```json
{"t": 1765050000, "ok": true, "state": "", "detail": "",
 "tws": 12.4, "stw": 6.82, "awa": -31, "aws": 17.9,
 "instruction": "SAIL HIGHER", "kind": "warn",
 "age": {"wind": 2.1, "speed": 0.4, "heel": 0.1}}
```

- The **instruction** comes from `HelmLogic.create().update(state, now)`, the same call as the tab.
- The **numbers** come from `chain()` and `heelCorrect()` on the latest readings, so they still show
  when the instruction cannot (for example TOO LIGHT under 4 kn, where `update()` gives no numbers).
- When `update()` gives a no-data state (NO WIND, NO SPEED, NO HEEL, NO NMEA, TOO LIGHT),
  `state` and `detail` carry its text, and the numbers it cannot support are `null`. A missing heel
  means no correction is possible, so all corrected numbers are `null`. The watch does not swap in
  raw values for these. The only raw fallback is when `/helm` itself is gone (see below), and it is
  always labelled RAW.

**`boat_server.py`.**
- Starts `node pi/helm_calc.js` with `asyncio.create_subprocess_exec` at startup.
- Writes every NMEA line it already broadcasts on `/nmea` to the child's stdin. If stdin is full,
  it drops lines and does not block the NMEA bridge.
- Restarts the child when it exits, with back-off 1 s → 30 s, and logs each restart.
- Serves `GET /helm` as a WebSocket and sends each JSON line to every client.
- If the calculator is down, or has sent nothing for 3 s, it sends
  `{"ok": false, "state": "NO HELM", "detail": "calculator stopped"}` once a second.
- If `node` is missing, the server logs it once and keeps running. `/helm` then reports NO HELM
  with "node not installed", and everything else works as before.

**Watch.**
- Connects to `/helm` and draws the JSON.
- Page 1 shows the instruction under TWS, coloured by `kind` the way the Helm tab colours it.
- While `/helm` is live there is no RAW tag.
- The watch keeps its own checks: NO WI-FI and NO LINK. A server state (NO WIND and so on)
  blanks the number, as it does today.

**Raw fallback when `/helm` is gone (Peter, 2026-12-06).** If the Pi is off, the calculator has
stopped, or `node` is missing, the watch still shows numbers: the raw B&G numbers, clearly marked.

- **Source:** the multiplexer at 192.168.47.10 already broadcasts every sentence over UDP on port
  10110; that is how the Pi receives them. The watch listens to that broadcast itself, so the
  fallback does not depend on the Pi. The watch accepts packets from 192.168.47.10 only, as the Pi
  does (`P40`). The phase C parser (`nmea.hpp` and its test) stays for this, and is no longer throwaway.
- **Switch to raw:** when no `/helm` message has arrived for 3 s, or `/helm` sends `ok: false` with
  NO HELM. Every page then shows **RAW** in amber, as in phase C. Page 1 shows RAW where the
  instruction goes. There is never an instruction from raw numbers.
- **Switch back:** at the first good `/helm` message. RAW disappears.
- **Both gone:** NO NMEA, as today. With `/helm` gone and no broadcast either, the raw staleness
  limits apply (NO WIND 12 s, NO SPEED 8 s, NO NMEA 5 s).
- **The watch never mixes sources:** a page shows all-corrected or all-raw, never one corrected
  value next to a raw one.
- **Checked 2026-12-06:** the broadcast reaches the boat Wi-Fi. The watch on Typon read raw wind
  and speed from it with no `/helm` on the Pi.

## Fail visibly

Every failure ends in a named state on screen, never in the last good number:

| Failure | Watch shows |
|---|---|
| No Wi-Fi / Pi unreachable | NO WI-FI / NO LINK |
| Calculator crashed, missing `node`, or silent | Raw B&G numbers, RAW in amber |
| Pi off | The same raw fallback, from the multiplexer's UDP broadcast |
| `/helm` gone and no broadcast either | NO NMEA |
| A sensor is stale | NO WIND / NO SPEED / NO HEEL (the Helm tab's limits) |
| Wind under the ORC range | TOO LIGHT. The numbers still show, with no instruction |

## Testing

- `tests/test_helm_calc.mjs` (in CI): feed a recorded log to `helm_calc.js` and compare its
  instruction and numbers with what `HelmLogic` gives directly for the same lines. Also test that
  missing heel gives null numbers, and that silence gives NO NMEA. Mutation-test once.
- `tests/test_boat_server.py`: child restart with back-off, NO HELM when the child is silent,
  `node` missing, and NMEA lines dropped rather than blocking when stdin is full.
- On the Mac: `tools/nmea_udp_replay.py` plays a log as UDP on 10110, like the multiplexer. Run
  `pi/boat_server.py --udp-allow-any` and both `/nmea` and `/helm` work. It replaces the phase C
  WebSocket replay tool. To test the watch's raw fallback at home, add the Mac's IP to
  `NMEA_UDP_FROM` in `secrets.h`.
- Fallback, at the boat: stop the service (`sudo systemctl stop ais-tracker`). Within ~3 s every
  page must switch to RAW with raw numbers that match the H1000. Start the service again and RAW must
  disappear. Then unplug the multiplexer's network cable: NO NMEA within 5 s.
- At the boat: Node on the Pi is **not checked yet** (the Mac was not on Typon). If it is missing:
  `sudo apt install nodejs`. Not verifiable from here.
- `/pre-ship-review` is required, because this changes `pi/boat_server.py`.

## Left to the builder

The JSON field names, stdin buffer size, exact back-off values, and the colour per `kind`.

Builder's calls, as built: `/api/health` has no `helm` entry (dropped to keep it small). The server
sends NO HELM at once when the calculator exits, not after 3 s, so a quick restart cannot hide a
crash. Colours are the Helm tab's (`HelmView.COLORS`). Page 1 shows the instruction where the
other pages show their unit. The helm page splits an instruction wider than 400 px onto two lines
at the space nearest the middle.

After review: the server kills a calculator that has been quiet for 10 s and restarts it (a hung
child is alive but useless). The calculator uses a monotonic clock, and a reading time stamped
more than 1 s in the future (the Pi's clock stepped back, `P33`) gives NO NMEA, "clock jumped
back", rather than numbers frozen at their last age.

Delay (2026-12-06, after Peter saw the watch lag the H1000): the H1000 sends apparent wind only
every ~5.2 s and boat speed every 2.6 s, so the watch can be up to ~5 s behind the H1000's own
display. NMEA 2000 would not help: the wind reaches it only through the MiniPlex, converted from
the same NMEA 0183. The calculator now sends a new wind or speed reading at once (at most one
message per 100 ms), and otherwise every 250 ms so AWA carried by the 20 Hz heading turns
smoothly. `--log` replay still gives one message per second of log time.

## Deploy

`pi/helm_calc.js` and the `boat_server.py` change go to `boat-mode` together. Python changes need
`systemctl restart` (`P26`). The watch firmware is flashed over USB.
