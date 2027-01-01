# NMEA logging, the hub, and race playback

Everything about what gets recorded on the boat, how you find it, and how you watch it back.
Companion to the [pitfall index](pitfalls.md) entries `P33` `P34` `P35` `P36` `P37`.

---

## What records what

| Piece | Where | Job |
|---|---|---|
| `nmea_capture.py` | Pi, port **8081** | Subscribes to the boat server's `/nmea` WebSocket, writes every sentence to an hourly-rotated file in `logs/`, serves a status page |
| `pi/boat_server.py` | Pi, port **8080** | Bridges the receiver's NMEA stream — TCP client *and* UDP listener (`P40`) — to `/nmea`, serves `/logs`, `/logs/<file>`, `/api/logs`, `/hub` |
| `static/js/nmea-client.js` | Browser | Live WebSocket **or** file replay, into one shared store |

`nmea_capture.py` deliberately reads from the boat server rather than the receiver directly, so
everything fans out from `/nmea`.

Over **TCP** the receiver accepts one client at a time and the Pi holds it, so `nc`-ing
`192.168.47.10:10110` from a laptop while the Pi is running is refused — that much is by design.
But do **not** read a refusal as proof the system is healthy: the same refusal is what a wedged
receiver looks like, and it is indistinguishable from outside. That ambiguity cost ~10 hours of
recording on 2026-09-13/14. See [`P40`](pitfalls.md) and
[nmea-hardware.md](nmea-hardware.md) before drawing any conclusion from that port.

Over **UDP** nothing holds a slot at all, so a refusal there means nothing whatsoever. Check
`/api/health` — `nmea.transport` names the transport actually feeding the boat, and
`nmea.tcp.state` / `nmea.udp.state` say why the other one isn't.

---

## Retention: nothing is ever deleted

There is no age sweep. `KEEP_DAYS`, `cleanup_old_logs()` and `cleanup_loop()` were removed — see
`P34` for what that nearly cost. Logs are the only record of a race and the input to playback.

This is the **opposite** of the HTTP disk cache in `boat_server.py`, which still prunes hard by age
and by byte cap (`P11`). The distinction is refetchability: a cached NOAA response can always be
downloaded again, a recording of last Saturday cannot.

### The guard

"Keep forever" on an SD card fails eventually, and it fails silently: writes start erroring and
capture stops. So the status page carries a storage card:

```
Logs on disk   229.9 MB
Free space     🟢 158.5 GB
Headroom       ~273 days left
```

| Free space | State | Page shows |
|---|---|---|
| ≥ 5 GB | 🟢 ok | figures only |
| 1–5 GB | 🟡 low | amber banner: copy logs off when convenient |
| < 1 GB | 🔴 critical | red banner: capture will stop; copy off and delete by hand |
| unreadable | ⚪ unknown | amber banner: check the card is still mounted |

Thresholds are `DISK_WARN_BYTES` / `DISK_CRIT_BYTES` in `nmea_capture.py`. They are absolute byte
counts, not percentages — what matters is how many more hours of sentences fit, and a percentage of
an unknown card size does not answer that. **`static/hub.html` mirrors these two values**, so change
both or the hub and the status page will disagree.

"Headroom" divides free space by `stats["bytes_written"] / uptime` — bytes **this process** wrote,
never the log directory total. Dividing the directory total reported a just-restarted Pi as filling
the card at hundreds of MB/s (`P34`). Nothing is shown until `HEADROOM_MIN_SAMPLE_S` (10 min) of
uptime; `disk_stats()` is memoised for `DISK_STATS_TTL_S` (30s) because the page refreshes every 5s
over a directory that now grows without bound.

**Clearing space is a manual, deliberate act.** Copy files off, then delete them yourself.

---

## Timezones

Three surfaces, one rule: **store UTC, display local.** A fourth question — *whose* clock — is
answered in [The clock](#the-clock) below, and it is the one that actually went wrong.

| Where | Zone | Notes |
|---|---|---|
| Sentence timestamps inside a log | **UTC**, explicit trailing `Z` | Unambiguous, DST-proof, comparable across the archive, and what the replay parser expects |
| Log filenames | local | `nmea_2026-09-13_120000.txt` is local noon |
| `/logs` listing, capture status page, playback clock | local, labelled | `PDT`/`PST` named explicitly |

The `Z` is a later addition. Before it, a line read `2026-09-13 19:03:12` inside a file named
`120000` — a seven-hour inconsistency with nothing saying which was which. Logs written before the
change have no `Z` and are parsed as UTC, which is what they are, so the archive stays readable.

Do not switch stored timestamps to local time. It would split the archive into two conventions,
break `nmea-client.js`'s parser (which appends `Z` when absent), and reintroduce DST ambiguity for
one hour every autumn.

## The clock

Getting the zone right is worthless if the clock itself is wrong, and for ten days it was. See
[`P42`](pitfalls.md) for the full account; the operational summary:

**The logger derives its own clock from GPS and never trusts the Pi's.** The Pi has no RTC, and at
sea there is no internet, so NTP never runs and `fake-hwclock` restores the time from the last
shutdown — leaving the clock behind by however long the Pi was off, cumulatively across boots. It
reached **115 hours wrong**, which invented the dates on 52 of 76 recordings. Nothing looked broken,
because the filename and the line prefixes share the bad clock and therefore agree with each other.

`$..RMC` is the only usable source: it carries a date as well as a time. `$GPGGA` has time only, and
this bus emits no `$ZDA`.

| Concern | How it is handled |
|---|---|
| A corrupt sentence setting the clock | Checksum validated, and status must be `A` — an invalid fix may carry the receiver's own uninitialised clock |
| One bad sentence redating a whole file | Adoption requires **two agreeing readings** within `CLOCK_STEP_TOLERANCE_S` (2 s) |
| The clock changing part-way through a file | **Rotates.** One file must never hold two clocks, or replay sees time run backwards and auto-advance compares meaningless gaps |
| No GPS fix at all | Logging continues — losing sentences is worse — but the filename gets `_noclock`, the header says the times are unverified, and the `:8081` status page goes red |
| Durations | Untouched. `uptime_seconds()` stays on `time.monotonic()`; a GPS step is exactly the jump `P33` is about. Asserted in `tests/test_log_clock.py` |

**Optionally, the system clock too.** `--set-system-clock` plus `pi/ais-set-clock.sh` steps the
system clock onto GPS truth, fixing what the log offset cannot reach: file mtimes,
`boat_server.py`'s own log lines, `/api/logs` ordering. Off by default, because it needs a one-time
privileged setup and the logs are already correct without it:

```bash
sudo install -m 755 -o root -g root pi/ais-set-clock.sh /usr/local/sbin/ais-set-clock
echo 'rostape1 ALL=(root) NOPASSWD: /usr/local/sbin/ais-set-clock' \
    | sudo tee /etc/sudoers.d/ais-set-clock
sudo chmod 440 /etc/sudoers.d/ais-set-clock
sudo visudo -c
```

Then add `--set-system-clock` to `nmea_capture.py`'s invocation in `pi/startup.sh`. The helper
validates its argument's shape, bounds the year to 2024-2040 (a GPS rollover could otherwise name
1999), and stands down if NTP is actually synchronised rather than fighting it.

**The permanent fix is hardware** — a DS3231 RTC on the I²C header, so the Pi boots knowing the time
with neither GPS nor internet. Everything above is the software half.

### Repairing recordings already on disk

```bash
python3 tools/fix_log_times.py ~/Documents/typon-nmea-logs-raw            # survey
python3 tools/fix_log_times.py ~/Documents/typon-nmea-logs-raw \
    -o ~/Documents/typon-nmea-logs --apply
```

Measures the offset per file from GPS, **splits** where the clock stepped mid-recording, shifts every
line prefix, and renames to true local time. It never modifies or deletes its input (`P34`) and never
guesses: a file with no valid fix is copied to `no-gps/` and listed in `manifest.json` as unresolved.
Output is line-count-audited — a repair that loses sentences is far worse than a wrong filename.

Run on the real archive 2026-09-23: 76 files → 84 (six had mid-file clock steps), 21.8 M lines in and
out, worst residual drift 0.000 s.

Corrected names land at odd minutes past the hour (`nmea_2026-09-19_095204.txt`) because the original
rotation boundaries were aligned to the wrong clock. That is truthful, not a new defect.

The convention on the Mac: **`typon-nmea-logs-raw/` holds the untouched originals, `typon-nmea-logs/`
holds the corrected copies and is what `play_logs.sh` serves.** Pull from the Pi into `-raw`, then
re-run the repair.

## Uptime and the missing clock

A Raspberry Pi has no battery-backed RTC. See `P33` for the full trap. The short version:
`uptime_seconds()` uses `time.monotonic()`, and every duration must. There is deliberately no
wall-clock start timestamp in `stats` for anyone to subtract. Filenames and sentence timestamps are
still wall-clock, and are correct, because they are written after NTP has settled.

---

## The hub (`/hub`)

A static page, `static/hub.html`, self-contained like the other Pi-served pages. Links Map, Charts,
Radar, Playback, the capture status page on `:8081`, and the log browser.

Two rules it follows, both deliberate:

- **Map stays at `/`.** The hub is additive; the existing bookmark and muscle memory are unchanged.
- **Every fetch is `no-store`, and failure is visible.** A cached recording count would claim
  recordings exist that do not. On error the cards read `unavailable` in red and the footer names
  the error, rather than leaving a hopeful placeholder.

Values are written with `textContent`, never `innerHTML` — filenames and counts come from fetched
JSON, and `P19` applies to a status page as much as to the map legend.

---

## Playback

### The data path

Replay is not a separate rendering mode. `nmea-client.js` feeds `nmea-store.js`, whose `ingest()`
decodes AIS via `AISDecoder.processSentence` and dispatches the same events the live WebSocket
produces. Map markers, instrument gauges, competitor labels and the radar plot therefore
animate from a recording without knowing one is playing.

```
/logs/<file>  ──fetch──▶  NmeaClient.loadUrl
local file    ──────────▶  NmeaClient.loadFile ──▶ loadText
                                                     │
                                        startReplay / seek
                                                     ▼
                                   nmea-store  ──▶  Map · Charts · Radar
```

### Transport controls

Reachable from `/#playback`, from the hub, or by loading a local file in the Charts tab. The bar is
global rather than living inside a view, because you watch a race on the map.

Getting in: the **Boat logs** button at the top of Charts, the `/#playback` deep link, or
the hub. The button is a toggle and lights pink while the transport is open — it is the only way back
in after leaving, so do not remove it.

| Control | Notes |
|---|---|
| Recording picker | Populated from `/api/logs`; shows name and size. Names are **local** date/time |
| ⏮ | `seek(0)` |
| ▶ Play / ⏸ Pause | Labelled deliberately: a bare glyph read as decoration and users could not find it |
| Speed | 1x, 2x, 5x, 10x, 30x, 60x, Max. `Max` is speed `0`, and `beginReplay` must call `setReplaySpeed` after `startReplay` or `speed \|\| 1` silently coerces Max to 1x |
| Scrubber | Seeks on release, not on drag — see below |
| Clock | The recording's own time, rendered **local** (PDT/PST) |
| Exit to Live | Leaves replay entirely: clears the store and the map, reconnects the live WebSocket |

Loading a recording pans the map to own position as soon as the log reveals a fix (polled, because a
log can run thousands of lines before the first one). Typon carries a permanent name label and a
pulsing ring so she is findable among 50 contacts — see `P37` for why the marker also has a movement
deadband.

### Environmental layers are OFF during replay

The overlays are driven by `forecastMinutes` as an offset from `Date.now()`. Nothing in
`data-loader.js`, `tidal-flow.js` or `wind-overlay.js` knows a replay is running, so left alone they
draw **today's** current, wind and tide under a historical track — and the flow legend happily reads
today's model run. That is a wrong conclusion waiting to happen about a tidal gate that did not exist
on the day.

So `suspendEnvLayersForReplay()` switches Tide Flow, Wind and Tide off when a recording loads,
disables their buttons, and shows an amber banner saying why.
`restoreEnvLayersAfterReplay()` puts back exactly what was on before. Both drive the real toggle
handlers rather than reimplementing their teardown.

Why not just fetch the historical data? Per layer:

| Layer | Historical availability |
|---|---|
| Tide heights, station currents | **Available.** NOAA CO-OPS predictions are harmonic; `begin_date`/`end_date` accept past dates. |
| Wind grid | Available, but via Open-Meteo's **archive** API — a different endpoint from the forecast one. |
| SFBOFS current field | **Not available.** Only the newest run exists; `hour_00..48` is overwritten every cycle and the pipeline keeps no archive. |

### Future work: replay with the conditions that were actually there

Two routes, and the second is better than the first.

**1. Fetch historical predictions.** For tides and station currents, request the recording's own date
range instead of today's. Both are harmonic so the data is real, not interpolated. The SFBOFS particle
field cannot follow without archiving runs, so it would stay off.

**2. Use the boat's own measurements — already in every log.** The instrument bus records what the
boat actually experienced, which beats any model along the track:

| Sentence | Rate | Carries | Parsed today? |
|---|---|---|---|
| `$IIMWD` | ~390/h | true wind direction + speed | yes (`MWD`) |
| `$IIMWV` | ~390/h | apparent wind angle + speed | yes (`MWV`) |
| `$IIVHW` | ~390/h | speed through water | yes (`VHW`) |
| `$GPRMC` / `$IIVTG` | ~1000/h | SOG, COG | yes |
| **`$IIVDR`** | **~1000/h** | **current set and drift, already computed by the instruments** | **NO** |

`$IIVDR,12.73,T,,M,0.00,N` is set 12.73°T, drift 0.00 kn — the boat computes the current from SOG
versus speed-through-water and broadcasts it once a second, and `nmea-parser.js` has no `VDR` case,
so it is logged and discarded. Adding that case would give measured current along the whole track for
every recording already on disk, with no new external data source. It is ground truth where SFBOFS is
a model.

(Both are future work. Nothing below the `$IIVDR` row is implemented.)

### Race picker: tracks coloured by % of ORC

The **Race** dropdown (first on the replay bar) lists every race of every regatta in `static/races/index.json`
(one `<regatta>.json` per entry in `tools/regattas.json`, written by `tools/race_tracks.py`).
Picking one:

- draws each boat's whole race track, coloured red → yellow → green by % of its own ORC
  certificate (scoring and calibration: [polar.md](polar.md) §7), and frames the map on Typon's track;
- loads the recording holding the gun (`RaceTracks.fileForTime`) and seeks to it;
- adds a **race box** to the legend that follows the replay clock: per boat, % of ORC, TWA against
  the ORC target angle ("4° low (footing)"), and speed against the target speed with the delta.
  Hovering a track shows the same lines for that point, and clicking it jumps the replay there.

The tracks are Leaflet layers, not store state, so they survive the hourly store resets at each
auto-advance. With them drawn, a new recording does not re-centre the map on the boat. Picking a
recording by hand, loading a local file, or Exit to Live removes them.

For the crew there is a second, lighter way in: `race.html`, which plays the same race files on a
clock with no recordings or server behind it, so it works on GitHub Pages ([polar.md](polar.md) §7).

The tab bar's **Replay** opens the 3D replay; the 2D / 3D switch there goes to `race.html` and back, keeping the race. Both pages
carry the app's tabs as plain links (`css/site-nav.css`): add a tab to `index.html` and `test_invariants` asks for it on both.

**Jumps re-read only 10 minutes.** A race-day recording is ~450k lines an hour (AIS plus 20 Hz
attitude), and the full re-read to a gun 40 minutes into one froze the tab for over a minute. So
race jumps call `seek(idx, { warmupMs: 10 min })`: position, wind and every contact that reported in
those 10 minutes are right, and a contact last heard earlier is missing until it next reports. The
scrubber still does the full re-read, and `tests/test_replay.mjs` still asserts "seek == play
through" for it. The warmup path has its own assertions, mutation-checked.

### Auto-advance into the next recording

Recordings rotate hourly, so a three-hour race is three files and used to mean reaching for the
picker twice. When playback runs out, it rolls into the recording that continues the current one.

Three things make this safe rather than merely convenient.

**It never trusts the picker's order.** `/api/logs` returns **newest first**, so the `<option>`
below the current one is an hour *earlier*. "Advance to the next item in the list" plays a race
backwards. `NmeaClient.nextContiguousLog()` sorts by the filename's own timestamp instead and
ignores list order entirely.

**It measures against the log's real last sentence, not an assumed hour.** The logger does not only
rotate on the hour — it also restarts, which produces `nmea_2026-09-18_021420.txt` directly after
`nmea_2026-09-18_020000.txt`. "Next = +1 h" rejects a pair that is in truth seconds apart. So the
gap is `successor's filename time − current log's last sentence timestamp`, and must be within
`NmeaClient.MAX_LOG_GAP_MS` (15 min). The tolerance is **symmetric**: real files overlap by a minute
or so when a restart happens mid-second, and that is still one continuous run.

Filenames are local, sentences are UTC — the "store UTC, display local" rule above — so
`logStartTime()` builds its epoch from local date components. It returns `null`, never `NaN`, for
anything unparseable: `NaN` is not `null`, so it survives null checks and then compares false
against every threshold.

**A successor that is too far away stops playback and says so.** The clock reads
`end — next is 4d later` rather than silently chaining a Saturday race into an unrelated Tuesday
delivery, which would look perfectly continuous on the map. That message is sticky
(`replayEndNote` in `app.js`) because `syncReplayUi` runs on a 250 ms timer and would otherwise
overwrite it before it could be read.

Two deliberate non-triggers:

- **Scrubbing to the end does not advance.** `_finishReplay(reason)` is reached both by playback
  running out (`'end'`) and by dragging the scrubber to max (`'seek'`); only the former advances.
  Having the next hour launch itself because you dragged the slider is startling, not helpful.
- **A local file opened from disk never advances** — there is no list to step through.

The recording list is **refetched before each advance**. Start watching the 22:00 file while 23:00
is still being written and the list fetched when the bar opened does not contain the file you now
want. The current URL is captured *before* that refetch, because a failed refetch rebuilds the
picker with a placeholder and blanks `.value`.

At the boundary the store resets, so competitor tracks and trails restart and rebuild over the next
few seconds. That is the honest option: carrying tracks across would be wiped by the first scrub
anyway, since the scrubber only ever spans the current file.

`tests/test_replay.mjs` covers the selector directly — newest-first ordering, the mid-hour restart,
the threshold either side, unparseable names, an unknown current file, and scrub-to-end not
advancing. Mutation-tested with six deliberate bugs, including "trust the list order" and "parse the
filename as UTC".

### 3D race replay (`replay3d.html`)

The races of the race picker in 3D: Typon and the AIS rivals as Swan 47 models over the Bay,
with chase, side, overhead and free cameras (drag to orbit, pinch or scroll to zoom). It plays the
same `static/races/*.json` files as `race.html`, so it is static and works on GitHub Pages, and it
loads `js/race-tracks.js` for the % of ORC colours rather than copying them. Opened from the hub or the **3D** link in the main
page's tab bar (a link to the page, not a view, so the tab handlers skip `.tab-link`). A 2D overview
in the top right (a second, flat MapLibre map, `#mini`) shows the whole race with every boat's position,
Typon orange and rivals in their kite colours; the **2D map** box hides it. Built on the BOE flight
tracker's `replay3d.html`: MapLibre GL 5.24 with a three.js custom layer, one scene per boat.

- **Director view:** cuts between shots like TV sailing coverage, with the shot's name in a caption.
  A circling drone over the start; a low close-up off the bow at each bear-away and round-up, and abeam
  at the finish (the moments are `raceMoments` in `sailboat3d.js`, the same ones the AR dioramas slow
  down for); a side-on two-shot when a rival is within 160 m (until 260 m); a low shot with the Golden
  Gate behind when Typon is within 1.6 km of it; otherwise a new angle every 12 s. Roundings and close
  rivals play at a quarter of the chosen speed. A shot holds at least 4 s unless a moment starts.
- **Sea and wakes** (`js/sea3d.js`): a disc of water 1.5 km in radius around Typon, over the map's flat
  water (the waves stand up to about 280 m out, `WAVE_REACH`; past that the shading carries them). Its surface moves: seven Gerstner wave trains running downwind (`WAVES`, one table for the shader
  and for `seaHeight`), longer and higher as the true wind rises (about 0.2 m crest to mean in 20 kn),
  sharp crests with white water where they fold from about 12 kn, white caps (the `FOAM` table and `seaFoam`,
  shared with the Vision Pro app; the streaks summed from three crossing sines, as multiplying two drew boxes),
  twelve short ripples for the sparkle (`RIPPLES`: whole waves across 40 m in lengths and directions that never
  line up, as two had drawn a grid; the Vision app's normal map draws the same), the sky reflected more at
  low angles and the sun's glint. The light is worked out per point from the camera's own place (`uEye`): you see
  into the dark water below you and the sky in it further off. Ripples too fine for a pixel count as roughness
  instead of being dropped (Cox and Munk's slopes for the wind), so the far sea dulls and the sun's glint spreads
  into a path. The finest ripples, the gusts' dark patches and the foam's lace come from one 256 px tile made in
  code (`seaNoise`). The water mirrors the race's sky, clouds and all (`skydome3d.js`),
  blurred by the ripples too small to see, and the boats: `mirror3d.js` draws Typon and up to three boats near the camera once more, turned over in
  the waterline, into a small picture that the sea's shader looks up along each wavelet's reflected ray, so the chop
  breaks it up; the water close under a hull is darker (`hullShade`). A phone mirrors Typon alone, smaller. The disc is a mesh of rings close together near Typon. It is raised by
  its deepest possible trough (`seaLift`), because where it dipped under the map's flat water the map's
  depth cut jagged holes in it; each boat and its wake are lifted onto the wave under them
  (`seaHeight`), and the waterline cut that hides the underbody moves with them (`b.heave`). The waves
  flatten as the view pulls back (`seaAmp`). `tests/test_sea.mjs` guards the lift. The sea is made of
  Typon's own logged wind averaged over the last 10 minutes of race time (`seaWind`: a sea builds and
  eases slowly, a gust does not raise it). The waves move in real time at any replay speed, and the
  pattern moves past Typon at the replay speed up to 6 times her real speed (`seaAt`, `SEA_PACE`): pinned to
  the map, at 30x she crossed the waves thirty times too fast and bobbed ten times a second; at her real
  speed she looked parked, with nothing else near to show her moving. Every wave runs at about her own speed
  (a 12 m wave at 4 m/s, she at 3), so the waves alone can never show her under way at 1x. Drifting foam does
  (`DRIFT_FOAM`, `seaDrift`; the owner, 2026-12-21): faint lacy streaks along the wind from 6 kn, in patches
  that slowly form and fade, which stay with the water, carried downwind only at 3% of the wind's speed, so
  she sails past them at her own speed. The shader and `seaDrift` share their expressions, and
  `tests/test_sea.mjs` checks that (and that the pattern drifts with the water, not the waves). The boats' heave is eased, from
  0.15 s at 1x to 0.9 s at 6x and over, so crossing the waves faster than life they ride through the chop rather than shake. The pattern is fixed to the world, so the boats sail through it, and
  it animates in real time, playing or paused. Waves shorter than a few pixels fade out (no moire), and
  the whole disc fades as you zoom out, leaving the map. The tracks are drawn again on the water
  (ribbons the map's line width), because the map's own lines are under the sea. Each boat has a
  foam wake along its own track for the last 80 s, from the stern, widening and fading with distance
  and stronger with speed: churned foam that breaks into lace as it ages and stays put in the water. From about
  3 kn a bow wave: a sheet on each side climbing the bow and curling over, as high as her speed squared, bigger
  on the lee side as she heels, thrown up for a moment by a slam, running into foam along the hull.
  Spray (`makeWake` in `sea3d.js`, its rules in `spray.js`, shared with the Vision app, a pool of 600 puffs flown on the CPU in real time): a fine steady spray
  at speed in a breeze (from 4.5 kn: a cloud at the bow in a slow tack hid her), and bursts when the sea rises fast at the bow against the hull (`windTick` samples
  `seaHeight` 6.5 m ahead of each boat; a rise over 1.7x her own rms rise of the last 8 s counts, so it
  fires as often at 1x as at 30x, at any frame rate). Upwind the windward bow throws it and the apparent
  wind carries it aft over the deck; reaching it goes to leeward; running there is little, blown forward.
  Each puff plays a flipbook when `static/textures/spray_atlas.png` is there: 64 frames of one burst (drops
  streaking inside a lumpy mist that swells and thins), rendered in Blender by `tools/spray_flipbook.py`
  (`blender -b --python-exit-code 1 -P tools/spray_flipbook.py -- --out DIR`; it renders outside the repo,
  to be looked at before it is copied in). Without the image the puffs are soft discs drawn in the shader.
  Spray wets her: each burst adds to a wetness per side (`makeWake`'s `userData.wet`, [port, stbd], drying
  over ~25 s), and `setTyponWet` (`typon3d.js`) darkens and glosses her body's surfaces forward on that side,
  up to her deck fittings and not the rig (`WET_ZONE` in `spray.js`, shared with the Vision Pro app's wet shell).
  On this page only (not yet in the Vision app), her teak takes water heeled past `WET_DECK_HEEL` (22°, the
  owner, `sea3d.js`): a burst then wets the teak forward on the side it came over, and her lee rail in the sea
  wets the outer side deck along its length; wet teak goes much darker (45%) than wet paint and dries over
  ~35 s. While she sails, the lower half of her topsides is wet and beaded with drops (a procedural pattern in
  `typon3d.js`), the lee side more as she heels; it wets in seconds and dries over a minute or so once she stops.
  Flying drops instead of the mist puffs were tried on 2026-12-18 and dropped in the merge: at 1 to 3 cm they
  were too small to see from the follow camera.
  Bursts need a breeze (none under ~9 kn).
  Light on the boats (the owner, 2026-12-18): the sun carries most of it (`SUN`), the sky (`SKY_ON_BOATS`, the
  scene's environment intensity) and a flat fill (`AMBIENT`) the shade, so the sails' and rig's shadows read on
  the deck without going black.
  All estimates for the picture: no wave data is logged. Not in the AR dioramas, which can't animate water.
- **Typon's pitching:** `tools/race_tracks.py` writes each race's `pitch`, Typon's logged pitch
  ($YXXDR, ~20 Hz) boiled down to its spread and encounter period every 30 s (`sea_state.motion_rows`,
  the same measures as docs/polar.md §8). The page rocks her in real time with two swells of that
  size and period, so it looks right at any playback speed; it is not the exact motion. A race file
  without `pitch` (built before this, or no pitch logged) leaves her level, and the note under the
  page's note says which. The logs live on the Mac, so `race_tracks.py` has to run there. Not in AR.
  Cuts are timed in real seconds, not race seconds, so they pace the same at any playback speed.
- **Model:** `js/sailboat3d.js`, kept separate so an AR export can build the same boat (the flight
  tracker's `export_plane.mjs` does this with its 777).
- **Attitude:** heading and heel are Typon's instruments (heel + = to starboard). Rivals have only
  AIS, so their heading is the track bearing and they sail upright.
- **Sails are an estimate, and the page says so.** The race file's TWA is unsigned. The tack comes
  from Typon's heel where it is 5° or more. That also gives a true wind direction
  (TWD = HDG − side × TWA), which decides the side for the rivals, and for Typon when she sails flat
  (runs). Trim is a rough curve on TWA (`trimFor`), not a measurement.
- **Spinnaker:** a symmetrical kite, shown from TWA 110° (`SPIN_TWA`) and up, with the jib down. Typon's kite
  follows a race photo of her (reference only, not in the repo): a red panel down from the head, a white band
  with her sail number 59855 (front and back; the photo shows her old S 5590) and a yellow eagle, and red below with a white chevron. The panels are an anti-aliased
  canvas texture in the browser (`panelTexture`); AR has per-triangle colours, and its number reads backwards on
  one gybe. Dead downwind (TWA ≥ `BLOOPER_TWA`, 170°) she also flies her **blooper**: tacked at the stem, flown to
  leeward well outside the main, its head close under the masthead, luff, leech and foot all curved, a size smaller
  than the kite (scaled 0.85 about the tack), red and white bands, while the kite is pulled to windward on its pole. Not in AR.
  The pole's inner end stays on its mast fitting in every state, and the pole keeps its 6.8 m length: `setSails` aims
  it at the kite's tack and never stretches it, so with the blooper up the tack sits ~1.9 m beyond the pole's end.
- **Typon's bow and deck details** (from photos of her): the cove stripe ends forward in the Swan arrow (a
  gap, a short dash, a gap, then an arrowhead about 0.9 m long pointing forward; `COVE_ARROW` holds the distances from the
  stem); the headsail furler (a drum at the stem and a foil up the forestay); hooded red and green navigation
  lights on the bow pulpit; two aluminium spinnaker poles stowed on the side decks, and the windward one leaves
  the deck while the kite is up. Telltales flutter on the genoa luff (red) and the main leech (green).
- **Materials, light and shadow:** physically based materials (`surface()` in `sailboat3d.js`: gloss,
  metal, cloth, wood, matte, satin, glass) lit by an environment map of `sky3d.js`'s sky (colours from the owner's photos of the Gate, the sun in a wide
  glare, broken cloud by the race's cloud cover that hides the sun when it passes; shared with the Vision app; PMREM, refreshed when the sun or the cloud cover moves), and neutral tone mapping, which keeps
  the white hull white. Each boat's sun light casts real shadows, onto the boat and, through a shadow-only
  plane, onto the water; the shadow box grows with the zoom scale. MapLibre's canvas is created with
  `antialias: true`, since three.js's own flag does nothing on a shared GL context. Bloom and screen-space
  ambient occlusion are not done: they need their own render passes, which a MapLibre custom layer can't have.
- **The hills' photos** are the US Geological Survey's aerial imagery (`basemap.nationalmap.gov`, public domain, no
  key, to zoom 16, about 2 m a pixel) over the vector colours, which are close to the photos' so a tile still loading
  hardly shows; if the photos fail, the colours stay. The water polygons are drawn over the photos in the far sea's
  colour. **How fine the tiles are goes by distance alone** (`tileZoom`): MapLibre's own rule thins them toward the
  horizon, so from a boat a headland 3 km off had 150 m steps, the water's colour climbed its cliffs and the houses
  behind it hung in the sky. It is set through the sources' `calculateTileZoom` (MapLibre 5.24; check it when
  upgrading). A first load from boat level is about 4 MB of tiles, against 2 before.
- **The land** is OpenFreeMap's vector tiles (OpenStreetMap data, OpenMapTiles schema, free, no key) in our own
  quiet colours: water, parks, woods and grass, built-up areas, main roads, city and island names, and the
  buildings extruded to their mapped heights from zoom 12, so the city has a skyline. If those tiles fail, the
  page falls back to the flat OpenStreetMap raster (a visibly different map, and a console warning).
- **The buildings** (`js/city3d.js`, Dec 2026) take the place of those plain blocks. The same OpenStreetMap footprints
  and heights, read at zoom 14 in a worker (`js/city-worker.js`, its own small tile reader), as walls with windows and
  roofs. Real: position, outline, height, and the colour where mapped. Made up, the same every time: the other colours,
  windows and roof shapes (stucco and flat roofs in the city, painted wood and hip roofs in Marin, red tile in the
  Presidio). Every building within 2.5 km of Typon's track and all of Marin's to 6 km; past that only those over 18 m.
  About 70 tiles and 0.7 million triangles, nearest first, kept between races. Windows blur into the wall's average with
  distance, so nothing flickers. If it fails, the map's blocks stay (one console warning).
- **The trees and the measured roofs** (`js/trees3d.js`, Dec 2026) come with the buildings' tiles, from
  `static/land/<x>_<y>.bin`: 332,602 trees and 69,816 roofs, 2.4 MB in all, of which a race loads the tiles near it.
  Real, from the USGS's laser surveys (`tools/make_trees.py`): where each tree stands, its height and its width; the
  roofs' heights. San Francisco's are of 2023; Marin's, Angel Island's and the coast's of 2010, so trees cut or grown
  since are wrong there. Made up: conifer or not (a guess from the crown's shape), the outline, the green.
  **Smooth playback comes before trees (the owner's call).** They are solid outlines of nine triangles that turn to the
  camera (no see-through pixels), at most 30,000 at once, fewer the farther off, none past 7 km. `pacer` first times the
  frames without them, then lets them in by steps, and takes them out for good if frames grow longer; a device that is
  slow without them gets none. `?trees=0` leaves them out and `?trees=1` forces them all, to compare.
  Far trees fade by the map's own fog formula (`fogOf`, from MapLibre 5.24's terrain shader; check it when upgrading):
  without it they stood sharp on a hill the map had already faded.
- **The sky the boats mirror** is worked out in `js/sky-worker.js`, all but the first: it is 0.2 s of arithmetic each
  time the sun has moved a degree (every few seconds at 30x), and the replay froze for it until Dec 2026.
- **The water past our own sea** goes grey with the race's cloud (`GREY_WATER`), or a blue strip showed at the shore.
- **The course** (marks, the estimated start and finish lines, the finish card's gaps) is worked out in
  `js/course.js`, shared with the Vision Pro export; the page only draws it. `courseLegs` gives the marks in
  the order Typon rounded them, one per rounding, for the Vision app's laylines (docs/visionos.md).
- **The start line** (estimated; nobody records it, and it moves from race to race): white dashes on the water
  square to the wind at the gun, through Typon at the gun (so she always starts on time: the owner's call,
  since the real line is unknown), as long as the rivals and the AIS fleet near her then (within 500 m of her
  and 80 m of the line), plus 40 m each end; orange buoys at the pin and the committee-boat end (starboard,
  looking upwind), labelled as estimates.
- **The countdown:** the replay opens 15 s before the gun when the race file has the minutes before it:
  `tools/race_tracks.py` keeps the last `PRESTART_S` (180 s) before the gun as each boat's `pre`, apart from
  `pts` so the race page's tracks and scores stay gun-to-finish; the 3D page puts it in front. From 60 s out,
  a box at the top shows the seconds to the gun, her distance square to the line in metres and her speed; at
  the gun, "GUN" and her speed there, for 6 s. Race files built before 2026-12-14 have no `pre`, so they open
  at the gun with "GUN" alone, until rebuilt on the Mac.
- **Full screen** (⛶, bottom right of the view): the 3D view alone, with a play button over it. The page
  hides its own header and controls (an iPhone has no full-screen API for a page) and asks the browser for
  full screen where it has one. The map is resized after; the three.js layer sets its viewport from the
  drawing buffer every frame, as a resize it missed drew every boat shifted up off its track (on phones).
- **Who's ahead** (checkbox, on by default): upwind and downwind only (Typon's mode `u` or `d`), for each
  rival with AIS within 2 km, the metres between them along the wind (Typon's TWD): up it on a beat, down it
  on a run. Two boats on opposite tacks at the same speed keep that difference until they meet, so it is how
  far ahead or behind she would cross if she tacked (or gybed) now; the time is that distance at her VMG now.
  Under each rival and, as rivals are often off the screen, in a box at the bottom left. It assumes equal
  speeds and a steady wind, and ignores the laylines and the marks: a guide, not a tactician. The working-out
  is in `js/ahead.js` (`aheadWind`, `aheadTracked`), shared with the Vision Pro export; the page only draws it.
- **The finish line** (estimated too): 250 m, square to Typon's course over her last 30 s, through where she
  was at the race's finish time (her track can stop short of it, by a minute in R4: carried on at her last
  speed).
- **The finish:** when playback reaches the end, a card: the review's headline (the bold opening of "##
  Headline" in `static/reviews/<race>.md`) and each rival's gap on the water, in elapsed time, from
  `race.finishes` (the rivals' finish times in `regattas.json`, written by `race_tracks.py`; for a rival with
  AIS and no time given, the end of its track if that is within 400 m of our finish), and for rivals with
  AIS, metres: how far the boat behind was from our finish point when the one ahead crossed (a straight
  line, so rough). In every view the crew stand on the windward side and wave at the camera (`celebrate()`
  in `sailboat3d.js`; left out of the AR export); in the Director view the camera first swings over 4 s so
  the city (downtown) is behind her, low and close. Play, seek, a new race or another view ends it.
- **The tack clock:** beside Typon, what each tack or gybe cost. Its time is to back up to speed: from when her
  heading leaves the old course by 10° to when she is back to 95% of her speed going in (BBS 2026 medians: 48
  to 68 s), with her speed going in and the lowest it got (up to 20 s after she is round, as it bottoms out
  late; median loss 1.1 to 2.1 kn a tack), roughly how many boat lengths it cost (her speed short of her speed
going in, added up until she is back, over her 14.58 m: a rough count, speed through the water and not VMG;
BBS 2026 medians 1.6 to 2.7 lengths) and the turn itself (10 to 15 s). Two lines, in a fixed place on the view in every view (top centre; bottom left and smaller on a phone; the "Tack stats" checkbox turns it off): pinned under
the boat, it went off the screen whenever the camera put her near an edge. At review speed (over 4x) a tack is
  over in a blink, so the result alone shows as she starts to turn and stays 5 s on screen: green if she got
  back to speed within 2 min, grey if not (a lull, or a slower new tack). At 4x and slower it plays out live,
  the time running and her speed now. Paused, the result shows from the turn to 20 s after.
  `manoeuvres()` in `sailboat3d.js` finds them where the wind changes sides (her heel flips) and stays changed
  30 s either way, with a turn of at least 50° (tack) or 30° (gybe), interpolating between the 5 s points:
  good to a second or two (the recovery to 5 s). Gybes are undercounted: downwind she sails nearly flat, and
  the side comes from the heel.
- **Haze:** always thin, out at the horizon, whatever the low cloud (the owner's choice, Dec 2026: drawn in
  close it hid the bridge, and with it where on the course the boats are). It used to come in close under
  low cloud and lift between noon and 1 pm.
- **On the water,** a boat's shadow is lighter than on deck and fades out from about 16 m (x the zoom scale)
  to the edge of its catcher, so a long low-sun sail shadow thins away; the shadow edge is softened (PCF
  radius 3). Boats are cut at the
  waterline by a clipping plane, not hidden by the map's depth buffer, which was too coarse on an iPhone.
  The attribution starts folded to its (i) button.
- **Spray** (`js/sea3d.js`): particles thrown up at the bow, more of them the faster the boat goes and the
  stronger the wind; only when zoomed in close.
  Each rival's is solid, picked to stand out from its hull (`RIVAL_STYLES`, the one
  colour table for the page and the AR export). It sits on a pole to windward and turns to leeward as the wind comes forward. The logs don't
  record sail changes, so when it goes up and comes down is an estimate too.
- **Wind** (`js/wind3d.js`, the Wind box): thin arrows drifting downwind through the air around Typon,
  at twice the true wind's speed, in real time whether playing or not. Their colour is the wind
  strength (`WIND_COLOURS`: pale blue in light air, navy around 13 kn, purple, red from 21 kn; a key sits
  beside the box), and they are longer in more wind. Direction is the TWD the page already works out
  for the sails (Typon's heading and heel, `prepareRace`), speed the race file's TWS; the readout shows
  TWD. They are 1-pixel lines and fade out near the boat, so they never hide it. Wind at Typon only:
  there is no wind field for the rest of the Bay. Not in the AR dioramas yet.
- **Current is not shown yet:** `race_tracks.py` measures it (GPS minus through-water) to score the
  rivals but does not write it to the race files; adding it needs a rerun on the logs.
- **Terrain:** the AWS terrarium tiles include bathymetry, which would put the bay tens of metres below
  sea level. A `dem0://` protocol handler clamps heights below 0 m to 0 before MapLibre sees them.
- **No made-up positions:** a boat is hidden across a hole in its track (`RaceTracks.GAP_BREAK_S`)
  and outside its track.
- **The Golden Gate Bridge** (`js/landmarks3d.js`) at true scale and position, whatever the zoom
  (it once grew taller and wider with the bigger-than-life boats when zoomed out, its length fixed, and
  the owner saw its proportions change with the zoom): towers 227 m, main span 1280 m. The road's plan is OpenStreetMap's
  and its height the 2023 laser survey's, all along: 73 m in Marin, 74 at the towers, 81 mid-span, 55 at the toll plaza.
  It curves onto the land at both ends, over the concrete pylons, the Fort Point arch and the viaducts (until Dec 2026 it
  stopped at a grey block). The AR boards take it only as far as the pylons (`reach`). What else drew the bridge is
  left out: the map's own "buildings" for its towers and pylons (`partOfBridge`, they had windows), the map's road on the
  water below, and the trees the laser survey made of the road (`BRIDGE` in `tools/make_trees.py`). Suspenders are lines,
  so the AR export leaves them out.
- **The sun** is where it was at that moment of the race (`sunAt`, the Astronomical Almanac's low-precision
  formula, checked against sunrise and solar noon at the Gate): it moves every scene's light, the sea's glint
  and the hills' shading, and goes weaker and warmer when low. Looking into it, the sails are backlit.
- **The weather of the day**: hourly cloud cover and low cloud from Open-Meteo's history
  (`archive-api.open-meteo.com`, about 25 km cells), fetched when a race loads. The sky you see (`skydome3d.js`, from the owner's photos) is a plain
  blue gradient with the sun on a clear day; the low cloud is drawn as heaps with grey bases that hide about their share
  of it (`cloudLevel`), the rest of the cover as thin high streaks. It is worked out into one texture, a strip a frame, and
  again only when the sun or the cover moves; the lowest few degrees stay the map's haze. Cloud also breaks up the sky
  the boats reflect (`sky3d.js` `cloudAt`, a coarser field of its own) and dims the sun. The haze stays thin (above). Not the forecast downloader (`data-loader.js` has
  only the next 49 h), and not cached by `sw.js` (its Open-Meteo rule is the exact host `api.open-meteo.com`).
  If the fetch fails the sky is clear and the note says so.
- Online only: MapLibre and three.js come from cdnjs and are not in `sw.js`'s `ASSETS`.
- **The tide** (the **Tide** box): arrows on the map under the boats, coloured by strength (pale teal under
  ½ kn, green ~1, yellow 2, red 3 kn), an arrow every ~40 px and 22 px long per knot whatever the zoom, redrawn
  every 2 race minutes. From `static/races/tide/<race id>.json`, written by `tools/race_tide.py`: NOAA's SF Bay
  model (SFBOFS) for each hour of the race, from its archive on AWS (the nowcast file of the cycle at or after the
  hour; each file's own time is checked), regridded by the live pipeline's `fetch_sfbofs.py` at 200 m over the
  boats' tracks, in knots × 100, ~150 KB for a 7-hour race. Each ~57 MB file is fetched once into
  `TIDE_CACHE` (outside the repo) and shared by races on the same day. The model shows where the tide is
  stronger; Typon's log says how strong: where her instrument rows carry the measured current
  (`race_tracks.py` inst `[heel, hdg, cur_e, cur_n]`, a Mac rerun), the file's `fit.k` scales the model to it
  (least squares along her track, held to 0.5–2, with the rms misfit before and after). `static/js/tide.js`
  reads it (`tideAt`, `tideArrows`), for the routing next. A tracker race has no measured current: the model
  as it is. Not on Vision yet.
- **Her B&G display** (from a photo): on the starboard vent box, a narrow black unit with three LCD windows
  and black bands between them: **AWS** (apparent wind from the logged true wind and her speed), **POLAR**
  (her % of ORC then; the race file's `pct`) in place of the real unit's depth, and **BSP**. `DISPLAY` and
  `drawDisplay()` in `sailboat3d.js` set its size, layout and colours (the numbers big and bold, outlined so
  they stay thick where no bold monospace font exists); `displayValues()` gives the numbers. The page draws it
  on a canvas, redrawn only when a shown number changes. The export makes it a part (`display`) and carries
  `DISPLAY` in models.json, so the Vision app draws the same face (`RaceScene.displayImage`).
- **Typon's looks** follow two photos of her (sailing, and from astern in the travel lift): white
  hull with dark antifouling, one navy boot stripe with a thin white gap below it, a thin navy cove stripe, an aluminium
  toerail and silver spars (the boom and mast matte and worn, `wornSparTexture()`: scratches, oxidation, rubbed bands where gear sits; the mast's on the .glb's own UVs, material `mast`), a weathered teak deck (laid planks with black caulking, a canvas texture drawn by `teakTexture()`; the AR export has no canvas and keeps the flat colour), a reverse transom with TYPON on it, bow and stern pulpits, a masthead rig with two spreader sets (cap shrouds, and fore and aft lowers from just under the lower spreaders, from a photo), an
  overlapping genoa with its clew well aft of the mast and low by the rail, cambered, its belly growing from a flat foot to full a sixth of the way up (`JIB_FLAT_FOOT`), and twisted a little open toward the head (`JIB_TWIST`). Close-hauled (under `JIB_INSIDE_AWA` apparent) it is sheeted at `JIB_UPWIND` (13.5°) on the outer track, its clew at the rail just inside the lifelines, and its foot runs along the deck inside the lifelines and outside the shrouds (`footShift`, blended out up the luff by `JIB_FOOT_BLEND`), so the shrouds and spreaders pass inside the sail; it touches the upper spreader and the shrouds from outside and clears the lower spreader by about 16 cm (the owner, 2026-12-18; spreaders in `TYPON_LINES.spreaders`, one copy for the page and Blender; the Vision app's `trimFor` in `Sailing.swift` mirrors the angle, its fixture from `make_helm_fixture.mjs`). Off the wind it bellies out past the lifelines, its aluminium tracks on both side decks with a car on each, and the leeward sheet from the clew through the car, aft to a black turning block on the side deck by the coaming and forward and up to the primary winch (from a race photo) (the sheet is a line, so not in AR), navy draft stripes, worn Dacron on Typon's sails (`sailPixels()`, plain pixels with no canvas, so `export_ar.mjs` sends the same cloth to the AR and Vision models: off-white
  mottled cloth, seams cut tri-radial as in the race photos (fans from head, clew and tack, a crosscut band between), tapes, corner patches, the main's batten pockets and clew creases, a greyed
  foot, and on the page only a small North Sails mark on the genoa up from the tack, drawn on the canvas (the owner; it reads mirrored from the far side); the AR export keeps plain cloth), 59855 high on the main (smooth stroke
  letters, `lettering()`) and her logo above it (`typonLogo()`, traced from a photo of it: the origami swan in outline, part
  hatched, TYPON in outlined letters found as the edge of thick strokes, and SWAN 47 between double rules; the
  swan faces the bow on both sides), and TYPON on the transom and on both sides amidships in smooth stroked
  letters, the swan from her logo under the name on the transom, part hidden by the ladder (the Blender body,
  from `typonSwan()`; the owner, 2026-12-18); all of it but the teak built as geometry, so the AR export needs no textures. The masthead (19.0 m) and the
  boom (1.55 m above the sheer) come from Typon's ORC certificate (BAS, P).
- **Crew and flag** (from a race photo of Typon, reference only): a helmsman standing aft of the wheel
  to windward, and two trimmers sitting on the windward coaming by the genoa winch, in grey jackets, dark
  trousers and caps; the Rolex Big Boat Series' green ROLEX flag on the backstay, flying aft and to
  leeward (every race file so far is from that regatta: a race from another one would need it taken off).
  The flag flaps in real time, a wave running aft that is quicker in more wind (`userData.flap`, called from
  the page's wind tick); the AR export keeps it still.
  They are one group that `setSails` mirrors with the boom's side, on every boat; the AR export keyframes
  the same mirror. The sail
  marks are `OWN_STYLE.marks`; rivals have none, and the AR export leaves those meshes off their boats.
- **Rivals** (`js/rival3d.js`) are ready-made models, not the Swan: the one nearest each boat's class
  (`RIVAL_MODEL`), scaled to its real length (`RIVAL_LOA`, from the class in `race_review.py`'s certificates:
  Wowla J/100 10.0 m, Frequent Flyer Farr 30 9.43 m). Wowla uses a J/105 built from its published dimensions
  (supplied by the owner, `static/models/j105.glb`), with its own asymmetric kite on the sprit; the others use
  "Sailboat" by vinish.dev (CC BY 4.0, `static/models/sailboat.glb`, credited in the map's attribution) with the
  Swan's symmetrical kite scaled to its rig (the Farr 30's certificate lists a symmetric spinnaker). A small
  reader in `rival3d.js` (`parseGlb`) loads them, so there is no loader library. Each part gets a role (hull,
  stripe, main, boom, jib, kite) that takes the rival's colours and the replay's trim. A black main carries the
  boat's name in white (one word a line, sized to the chord), and the name is amidships on both sides in the
  stripe colour. If a model fails to load, that rival falls back to the Swan. A boat not in `RIVAL_MODEL` (the
  tracker races' fleets) gets the J/105 or the generic model from a hash of its name (`rivalModelFor`), so
  only Typon is a Swan 47. `RIVAL_STYLES` has 14 schemes, mostly white hulls, with some dark blue, black and red;
  the first four are the BBS rivals' and stay first. The AR export uses the same models, colours and names
  (`userData.parts` in `rival3d.js`): each boat's main carries its name, one mesh per tack, shown so it reads
  the right way from the leeward side. The tracker diorama was 7.9 MB with Swan rivals; a local build of it
  with the new models, no chart and no relief, came to 12.1 MB without the names and 13.9 MB with them.
  **Crew on the rivals** (Dec 2026): a helm standing aft and two or three sitting on the windward seat, facing
  in, the same figures as Typon's; jackets and caps in red, yellow, grey or black (`CREW_COLOURS`), a mix per
  boat by its name. The places are each model's measured cockpit (`MODELS[key].crew`: sole and seat heights),
  scaled with the boat; the people are true size. Mirrored to windward with the boom. In AR each rival carries
  its own crew meshes (`crewOf` in `export_ar.mjs`): about 2 MB more on a tracker diorama (about 16 MB).
  Typon's crew is unchanged (the owner's choice).
- **Course marks**: `static/races/marks-<regatta>.json` holds the regatta's marks (code, name, position,
  colour), copied by hand from the RegattaLog course viewer embedded on the regatta's courses page. A race
  shows only the marks it rounded: Typon passed within 200 m and turned at least 45° (bearing 90 s before vs
  after), or a rounding (`roundings`, an upwind/downwind switch) lies within 400 m. A buoy in the mark's
  colours with a small `code name` label. A rounding with no charted mark (the W/L races' laid marks) gets a
  yellow buoy labelled "mark (est.)". A regatta with no marks file shows only those. Not in AR.
- **The note** sits under the chart: what is logged and what is estimated, the rivals, and the sky.
- **Hull, keel and rudder from the Swan 47 drawings.** Typon is a Sparkman & Stephens Swan 47, hull 47/014, built February 1976
  (14.58 m, beam 4.19 m, draft 2.33 m). The owner supplied the published sail plan, inboard profile and
  deck plan (reference only, not in the repo); they were measured at 88 px/m (the beam and the draft
  check out). They fix the deck outline seen from above, the sheer, the long raked stem, the canoe body
  (about 0.9 m deep), the IOR reverse transom (its top curving aft to the centre line, the face sloping
  aft to a point just above the water, as in the travel-lift photo), the swept S&S fin keel running on
  from the forefoot, the spade rudder under the counter, and the mast 6.45 m aft of the stem head. The
  section shape amidships and aft (`MID`) is measured off the body plan of S&S's lines plan (design
  2201, from a photo of a book page): firm topsides, then a V into the keel; forward it blends into a
  plain V. That photo was at an angle, folded and partly shadowed, so only the largest section was
  measured, each axis against its own scale. The lines plan gives a design waterline of 34.5 ft (10.5 m); the
  spec's waterline length is about 37 ft (11.3 m), and the model is cut to that: the canoe body aft
  rises to cross the water about 1.3 m forward of the transom's tip, from 11.7 m before. Typon floats
  a few inches below the top of the bottom paint (the owner). A flat, straight-on photo of the lines
  plan (or its table of offsets) would give every station. The tables are `HB`, `S`, `KB` and `MID` in `sailboat3d.js`.
- **Typon's body from Blender** (2026-12, `docs/superpowers/plans/2026-12-14-blender-typon.md`). On this page
  Typon's hull, deck and everything fixed come from `static/models/typon.glb`: the hull with its keel, skeg,
  rudder, propeller, stripes and lettering; the teak deck, the trunk with its navy bands and long ports, the
  doghouse, bridge deck, benches, footwell and helm platform; forward of the doghouse the trunk's top slopes down
  to the deck at 4.4 m, teak, with the mast, the dorade box and two hatches on it; aft of it the coamings' top is a
  wide white crown, the white doghouse roof ending forward in a curve (the trunk's outline and that curve are
  traced off the 47/043 deck plan, the owner's marks). 17 winches (8 a side: six on the white top, the primary the third from forward, two on the side
  deck by the doghouse; one more on the mast, starboard; positions from the 2021 photo from the backstay, the owner
  circled them), clutches, turning blocks,
  hatches with blue perspex, the dorade box, deck plates, windlass, two stainless cleats forward and 7 teak cleats a side, two genoa tracks a side, toerail,
  stanchions, lifelines, pulpits with nav lights, the pushpit (along the deck edge and round the stern) with the Lifesling, the vents, the transom ladder, the helm, the traveller
  track; mast, spreaders and standing rigging; and the two stowed poles, each its own node. Contact shadows are
  baked into its vertex colours (ambient occlusion); the sun, its shadows and the sky stay live. Metal parts
  drop it (`makeTyponBody()` leaves the colour off them, so AR and Vision drop it too): multiplied into a
  reflection it turned the winches black. The `metal` finish is dull chrome, roughness 0.42 and 0.8 metal, for the same reason; the aluminium (mast, boom, spreaders, toerail) is softer still, `ALUMINIUM` in `sailboat3d.js`.
  The code still draws every moving part (boom and main, genoa, sheets and cars, kite with its pole and its sheet
  to a block on the leeward quarter and the aft coaming winch, blooper,
  mainsheet car and tackle, crew, flag, telltales): `makeSailboat({ body })` hangs them on the body.
  - **How it is built.** `tools/build_boat.py` in Blender 5.3 (`blender -b --python-exit-code 1 -P tools/build_boat.py`;
    without `--python-exit-code 1` Blender exits 0 even when the script fails; `--stage hull` for the hull alone) reads the tables in `TYPON_LINES` (`sailboat3d.js`) as JSON through
    `tools/boat_lines.mjs`. The tables have one copy, so the Blender body and the code-built boat follow the
    same lines. The body carries an empty node at each of the 15 attachment points (`ANCHOR_NAMES`,
    `typonAnchors()`), where the code hangs the moving parts.
  - **Weathering** (`weather()`, after the occlusion bake, in the same COLOR_0, so the page, AR and Vision Pro
    get it): dirt where the occlusion is, a scum band above the waterline, streaks under the chainplates,
    the deck worn round the primary winches. Build `typon.glb` on the Mac: elsewhere the hull's name falls
    back from Rockwell to Blender's own font and the file comes out different.
  - **Teak planks** (`teak_image()`, `teak_uvs()`): one image in the .glb (6 cm planks with black caulking,
    staggered butt joints, grain), laid fore and aft on every teak face by UVs; a cleat takes the middle of a
    plank. The page reads it from the .glb (`parseGlbScene` → `materials[name].image`, `loadTyponBody` decodes
    it); without it (a bad image) the teak is its flat colour. AR and Vision take the same image:
    `export_ar.mjs` keeps the teak's UVs (meshes keyed `#colour~teak`, `tex`, `uv`) and puts the image in
    `model.textures` (base64); `make_ar.py textured()` writes it beside the stage and tints it by the baked
    occlusion; `make_vision.py` uses that for Typon (its own drawn planks stay for the rivals). Horn cleats (`cleat()`: legs, a bar, horns
    with a gap under them), the dorade cowls one smooth swept shell, the winches all dull metal (the owner).
  - **After editing a table, rebuild `typon.glb`** and commit it. CI has no Blender, so
    `tests/test_boat_model.mjs` checks the file instead (`P48`). The file records the SHA-1 of the tables it was
    built from, so any table edit without a rebuild fails. Each attachment point is also checked against
    `typonAnchors()` within 1 cm, which names the point that drifted.
  - **If the file fails to load** (404, a bad file, offline), Typon is the code-built boat and the console has
    one `typon model:` warning (`js/typon3d.js`). Rivals and the AR dioramas still use the code-built boat,
    which has the same 16 winches but no skeg and fewer fittings.
  - **The facts:** Swan 47 hull 47/014, built February 1976 (the builder's plaque). The sections and the
    profile were checked against the S&S construction plan (design 2201): `MID` is its station 6 section, `KB`
    forward of the keel and the skeg ahead of the rudder are traced off its profile, and the rest agreed within
    about 5 cm. LOA, beam and draft stay the ORC certificate's (14.58 m, 4.19 m, 2.33 m): S&S give 47'6",
    14'0" and 7'5½", but the certificate measures the boat as built.
  - **Photos and drawings are private.** The references live in `~/Documents/typon-photos/` (its README
    lists them) and never go in the repo; several are © Rolex / Sharon Green, the S&S drawings are marked
    "do not reproduce". Renders for comparison go to `~/Documents/typon-photos/renders/`, and
    `build_boat.py` refuses a render folder inside the repo.
- **Deck from Nautor's general arrangement** (drawing Swan 47/013, from classicswan.org, reference only):
  a flush foredeck with its hatches, and aft one long low trunk (outline `TW`): a doghouse, then the
  cockpit with winches on its coamings, the binnacle and wheel near the stern. The cockpit, from three
  more of the owner's photos (2026-12-14) and the owner's reading of them: a raised teak bridge deck between the
  coamings (`BD`, 0.2 m above the deck, below the coaming tops) runs from the front entrance (the companionway, a
  dark hatch on the roof of a short doghouse, `DH` 8.5, between its two cowl vents; plain teak aft of it) aft past the traveller to the back
  entrance (a blue perspex hatch in a raised white surround); it is long enough to lie on, where a step goes down to the benches; then a footwell
  0.9 m wide and 0.45 m deep between teak benches (white sides, teak sole; an opening in the deck,
  stations `FW0`..`FW1`), the white wheel pedestal standing in its after end with the compass on top
  and the wheel's rim dipping into it, and the helmsman's platform aft at deck level. From a photo of the helm: the compass is a stainless can
  with a black dome, the wheel a grey rim on four stainless spokes in an X, its hub on an axle from the
  pedestal, and a stainless grab rail loops aft round the pedestal. The mainsheet traveller crosses the bridge deck
  (zb 10.06, just forward of the back entrance): a steel track with end stops on a white riser, a car that follows the boom (clamped at the track ends), and a
  three-part tackle up to a block under the boom 3.6 m aft of the mast, set in `setSails`. The car and
  tackle are `parts.mainsheet`, left out of the AR export because they could not follow the boom there;
  the track stays. **Ropes** (the owner: one colour, white-grey, braided): every sheet and the mainsheet is
  a tube (`ropeTube`) with a 16-plait braid on it (`ropePixels`, u round the rope, v along it), radius and
  colour from `ROPE` in `sailboat3d.js`. The genoa sheet's lead ends where it meets the primary's drum
  (`winchWrap(...).entry`, the tangent point seen from the turning block); from there `winchWrap` takes it
  three turns clockwise round the drum (the winch's stack as `build_boat.py` draws it), up into the
  self-tailer, over the white top's inner edge and down to a coil on the cockpit bench (`ROPE.COIL`). The
  wraps are fixed in the hull on both sides, so the AR and Vision models carry them with the braid
  (`textures.rope`); the moving sheets are `parts.sheets`, left out of the export, which the apps draw.
  Stanchions and two
  lifelines between the pulpits. From three photos of Typon: the trunk's sides are white with two
  navy bands, the ports in the upper one; the roof tapers forward to a blunt front with angled corners
  just aft of the mast; the open
  companionway in its roof between two white cowl vents, and no sprayhood when racing; a hatch on deck
  between the mast and the doghouse; grey, weathered teak on deck and in the cockpit; TYPON, small, on
  both bows between the toerail and the cove stripe.

#### AR dioramas (`races/ar/<race>.usdz`)

**View in AR** on the 3D page opens the race as a diorama in AR Quick Look (iPhone, iPad, Vision Pro).
It's a chart base about 80 cm across with every boat's track coloured by % of ORC, a title strip along
the south edge, and the boats sailing the whole race in two minutes. Slow motion covers the start,
each bear-away and round-up (where the race file's scoring mode turns from upwind to downwind and
back) and the finish, numbered on the chart. The boats are 2 cm long, 10–30× true size, or you
couldn't see them. The Golden Gate Bridge is on every board (the board grows to take it in) at its true
length, so it spans the Gate on the chart, but taller (towers about 5.5 cm, about twice the masts; up
to 6×) and up to 2× wider (`bridge_vex`). Enlarging it as much as the boats (towers 11 masts tall) was
tried and made a tall, narrow wall that hid the board. The land is in relief, from the same AWS
Terrain Tiles as the 3D page, with the chart draped over it: the Marin Headlands, the Presidio, San
Francisco's hills and the islands rise out of the board, as much taller as the bridge so the towers
stand against the headlands as they really do. Below sea level is 0, so the water is flat; the title
strip steps down to flat too, and the board's sides follow the land. The title strip states both
scales. Small arrows drift downwind through the air around Typon, as on the 3D page: the true wind
at Typon (`export_ar.mjs` takes TWD and TWS from `stateAt`), coloured by `WIND_COLOURS` in steps
(Quick Look can't animate a colour, so each arrow carries one mesh per colour and shows one). They
grow in upwind and shrink away downwind and near the boat. The button only appears when the race has
a diorama. Surfaces have finishes that Quick Look lights with the room it is in: gloss
topsides and stripes with a clear coat, metal spars and rails, cloth sails and kites, matte teak,
antifouling and bridge concrete, satin bridge orange. Each three.js material in `sailboat3d.js` and
`landmarks3d.js` names its finish in `userData.finish`, and `make_ar.py`'s `FINISH` table turns that
into UsdPreviewSurface roughness, metallic and clearcoat. The water has a soft sheen and the land is
matte: a roughness map (`rough.png`) marks the chart's water colour as smooth.

- **Two steps, and the boat logic lives in one place.** `tools/export_ar.mjs` builds the model from
  `sailboat3d.js` and samples every boat's position, heading, heel, boom, jib and kite with
  `prepareRace`/`stateAt`, the page's own code, with the track colours from `RaceTracks`.
  `tools/make_ar.py` only stitches the OpenStreetMap chart and writes the USD. Don't add sail or tack
  logic to the Python: it would be a second copy to keep in step (`P20`).
- **Built by `.github/workflows/ar.yml`**, whenever a race file, the boat model or either tool changes
  on `main` (or by hand from the Actions tab). It commits the `.usdz` files to `main`; they go live with
  the next `tools/publish.sh` (the site is built from `live`, `P47`). It runs in Actions
  because the chart needs `tile.openstreetmap.org` (and the relief `s3.amazonaws.com`). A failed tile
  fetch fails the build, and no diorama ships without its chart or relief.
- `make_ar.py --no-map` draws flat water instead of the chart, `--no-relief` a flat board. They're for
  testing where those hosts can't be reached, and never for a file that ships.
- About 2.5–3.5 MB a race. A race removed from the race files loses its diorama on the next build.
- **Byte-identical rebuilds.** USD's zip writer stamps each entry with the time of writing, so every build
  committed every diorama again even when nothing in it had changed: 26 builds left about 236 MB of old copies
  in the history by Dec 2026. `fix_zip_times` in `make_ar.py` (also used by `make_vision.py`) stamps every
  entry with 1 Jan 2000, in place, keeping the 64-byte alignment; now an unchanged race writes the same bytes
  and git commits nothing for it. A real change (the boat model, a race) still adds a new copy of each file
  it touches.
- **Typon in AR is the Blender model** (`typon.glb`, as on the page, Dec 2026): about 82k triangles against
  9k for the code-built hull, so each diorama grew ~2 MB (BBS R5 7.0 → 9.3 MB without the chart). To keep
  that down the export writes a corner shared by several triangles once (indexed meshes) and keeps the
  model's own normals, so the hull stays smooth. Vertex colours are multiplied by the material colour, as
  three.js draws them; without that the teak, the stripes and the name came out white.

#### Races from a race tracker (`tools/tracker_race.py`)

For a race the Pi did not log, a race tracker's download (a text file: per boat its sail number, name,
MMSI, start and finish, then a fix every ~30 s) becomes a race of its own:

```bash
python3 tools/tracker_race.py <download.txt> [--label "Spring race"] [--id trk-2026-04-25]
```

It writes `static/races/<id>.json` (a regatta of one race, every boat in the file, Typon's start as the gun
and her finish as the finish, everyone's finish time for the finish card) and adds it to `index.json` with
`"source": "tracker"`; `race_tracks.py` keeps such entries when it rewrites the index. The times are the
club's local time as written in the file; the epochs beside them were 3 h out in the first file and are
ignored. Everything but the positions is estimated, and the page's note says so:

- **Speed and course over the ground**, from the fixes either side of each one. The readout says SOG, and
  there is no % of ORC (no speed through the water to score), so the tracks are grey.
- **The wind:** Open-Meteo's hindcast, inside and outside the Gate mixed by longitude, its direction
  corrected by the whole fleet's tacks and gybes: the middle of the courses before and after points into
  the wind (189 of them in the April race). The model's speed is kept, so TWS is the model's.
- **TWA and heel.** In a foul tide the course over the ground points closer to the wind than a boat sails
  (14–28° on the ebb out of the Gate), so upwind the boat is drawn at no less than 38°, her bow turned off
  her track. Heel from TWA and TWS on a rough curve (about 15° upwind in 7 kn), to leeward.
- **Who's ahead** (`aheadTracked` in `js/ahead.js`): not by the wind but along Typon's own track: the nearest place on it
  (within an hour of now and 1.5 km), when she was or will be there, and how far she sails to it. Her own
  pace, so the tide and the wind she had are in it. Tags on the four nearest boats; the box lists the six
  closest in time and how many within 3 km are ahead and behind. Elapsed time: the two starts (5 min apart
  in April) are not allowed for.

The first: Sat 25 April 2026, 18 boats in two starts (09:50 and 09:55), out the Gate to about 122.69° W and
back. The second: the Lightship race, Sat 19 April 2025 (`trk-2025-04-19`, download `trdl_T56b202ec736d0a.txt`),
19 boats in four starts (09:45 to 10:00, Typon's at 09:50), out to the Lightship at about 122.70° W and back,
104 tacks and gybes for the wind. A boat's class in brackets after its name (`LUCKY DUCK (J/90)`) is dropped.
Then two from 2024 (added 2026-12-21, from one download, `trdl_DP6b29f9ecbd2c8 (2).txt`, that held three races):
Sat 27 April 2024 (`trk-2024-04-27`, 8 boats, starts 09:50 to 10:00) and Sat 18 May 2024 (`trk-2024-05-18`,
10 boats, starts 10:00 to 10:15). `tracker_race.py` takes one race per file, so a download holding several days
is split by day first. The 2024 files write `Z_ FINH_Start` with a space, and put a sail prefix before some names
(`usa52 FREQUENT FLYER`); both are handled. Names the tracker spells oddly are fixed with `--rename`:
`--rename "Translated 9 Us=Translated 9" --rename "Io=IO"` (the owner: both are real boat names).
And Sat 29 April 2023 (`trk-2023-04-29`, `trdl_DP6b2a021179ee4.txt`, 7 boats, starts 09:45 to 09:55).

**Where the downloads come from:** Jibeset (jibeset.net), which runs the YRA's race tracking. Its GPS share
page, `https://www.jibeset.net/gpssharework.php?A0=YRA&A1=<event>&A2=<share>&A3=<key>`, offers the track
download (`trdl_<share>.txt`). The first was YRA event `T005922950`, share `SH6ac1ae7e7fdde`. The `A3` key
in the owner's link is left out here: ask the owner for the link of each new race. Other YRA races are
likely to have the same kind of page.

#### 3D replay and AR: ideas, next

Agreed with the owner (2026-12), roughly in order; none started unless marked.

- **AR, within AR Quick Look (no app):** land relief (done); proper materials (sailcloth, teak, glossy
  hull, a slightly reflective sea) (done); the wind arrows (done); boat-model improvements carry over
  by themselves.
- **Web, a "director" camera (done):** cuts like TV sailing coverage: a drone shot at the start, low close-ups
  at the roundings, slow motion at crosses, a long lens with the bridge behind.
- **Web, water (done):** a sea with waves and sun glints near Typon, wakes and bow waves. Typon pitching
  (done, once the race files are rebuilt on the Mac). Still open: the sea across the whole bay (cut at
  the coast with `land_mask.json`), static foam wakes in the AR dioramas.
- **Web, light and weather:** the real sun for the race date and time, fog through the Gate.
- **Web, photorealistic city and bridge:** Google's Photorealistic 3D Tiles. Needs a Google Cloud API
  key with billing, locked to the site's address; attribution must show, and the tiles can't go
  into the AR files.
- **A detailed Swan 47 model** (glTF from Blender, bought or made by a 3D artist), loaded instead of
  the code-built one, with its sails rigged to move. The hull outline from the drawings is done
  (above); what is left is deck detail (winches, hatches, the traveller) and the true sections, from
  the S&S Association's lines plan or a scan of Typon at her next haul-out.
- **Current at Typon:** `race_tracks.py` already measures it; write it to the race files (needs a rerun
  on the logs) and draw an arrow on the water.
- **Director's cut, the owner's list of 2026-12-14** (status kept here as each lands):
  - *The finish* (done, above): when Typon crosses, the camera swings round so the city is behind her and closes in;
    the crew stand up and wave at the camera. Then a short card: the review's headline, and for each
    rival how far ahead or behind she was, in metres (rivals with AIS) and in time (their finish
    times from `regattas.json`).
  - *The start:* begin 15 s before the gun, with the seconds to the gun on screen, and under it her
    distance to the (estimated) line in metres. Typon is taken to start on time; at the gun, her speed.
    (Done, above; needs the race files rebuilt with the minutes before the gun: `race_tracks.py`, **on the Mac**.)
  - *Slow motion:* a label on screen whenever the director slows playback (done: a yellow "slow motion ¼×"
    line under the shot's name).
  - *Who is ahead* (done, below): by the wind, not the distance: if Typon tacked now, would she cross
    ahead of or behind each rival, and by how much.
  - *Roundings:* keep the reaching marks among the director's moments.
- **Bigger steps, not planned:** a native iPhone app (RealityKit) for AR at the browser's quality;
  Unreal or Unity for film-quality renders of a race to video.

**The lens** (`LENS`, `shoot`): 50 degrees high, not MapLibre's 37, and a drag turns the view by the window's width (at
most 0.25 degrees a pixel). With the old lens and 0.4 degrees a pixel, dragging 100 px on a 1380 px window took 85% of the
scenery out of the picture; now 23%. The follow cameras come in closer, so the boat keeps her size.

#### Sail it yourself (`static/js/sail.js`)

The button **⛵ Sail it yourself** (Dec 2026) hands you Typon: from a minute before the gun, or later in the race from where
the replay is. Her logged wind (smoothed: `windOf`) and the race's tide, the rivals as they sailed, the real Typon
as a see-through ghost. Round the marks in her order and cross the finish: a table against her and every rival,
and your best time for the race (this browser only; not kept if you took over part way).

- **Keys:** ← → or A D steer, T tack or gybe, ↑ ↓ or W S sheet in and ease (the crew trims until you do; **Auto trim** gives it
  back, and one line says so), M the course map, space pause. On a phone the same as buttons. Let go of the helm and she holds that wind angle.
- **How it is drawn:** `own.pts` is written as you sail, one point a second, so wake, crew, cameras and sea are the
  replay's own code. `game` holds the session; `leaveHelm` puts everything back.
- **The screen:** everything of the replay's is hidden (`body.sailing`). Left: the instruments, a small chart, one line
  of guidance, name tags on the nearest six boats, the controls.
- **The clock** runs at 1 to 10x and eases to 2x while you turn, before the gun, and as a layline, a mark or the shore comes up.
- **The guidance** (`Guide`): the Helm tab's rules (`helm-logic.js` `decide`) and the laylines' countdown
  (`laylines.js`, bent by the tide), told by where the mark is: a beat, a run, or straight at it (crabbed for the tide).
  The most urgent line wins: aground, shore ahead (land within 35 s on her course), the start line, head to wind,
  trim, TACK / GYBE NOW, then steering. T does what the guide calls for.
  Aground means on land with more of it ahead of her bow: with water ahead she sails off (before 2027-01-01 a tide setting
  onshore could hold her there for good). The Vision Pro app sails by the same rules (`docs/visionos.md`), held by a fixture: a
  change to `sail.js` needs `node visionos/ReplayCore/make_sail_fixture.mjs` run again.
- **The model** is the Vision Pro's Take Helm (`Sailing.swift`), a second copy held to it by `make_sailing_fixture.mjs` and
  `SailingTests.testLikeThePage`. Speed is her ORC polar; what bad trim costs is an estimate. How fast she loses and
  builds speed (`LOSS` 20 s and 45 s) is set from her 74 logged tacks at BBS 2026: 12 s round and 37 m lost
  (medians); the model's are 12 s and 39 m. It was 4 s and 8 s, a guess, and a tack stopped her dead.
- **Not in it:** right of way, collisions, rivals that react, wind shadow. Marks are rounded within 50 m or by
  passing them within 300 m, on either side.
- `tests/test_sail.mjs`: a robot that does only what the guide says finishes every race in `static/races`, in its tide.

#### Typon's crew at work (`static/js/crew.js`)

The moves come from the owner's own clips of Typon (kept out of the repo). In a tack, by seconds from the boom's
crossing (`TACK`): one trimmer goes to the old winch, casts off, and is then already to windward; the other stays
low, pulls the new sheet in hand over hand (`PULLS`), winds the last of it on the primary winch, then climbs up.
The helm goes across with the boom, hands on the rim, taking a new hold as the wheel turns; the wheel follows her
turn rate. With the kite up two more take over the sheet and the guy (below). The genoa flogs meanwhile (`luff`).

- The winch handle (`HANDLE`, `handleAt`) goes into the new working winch when the sheet is in and stays there till the
  next tack; the trimmer's hands go round on its grip. The arms never pass through the body (`test_crew.mjs`).
- `crew.js` is plain numbers in the boat's frame (hip, lean, hands, feet); `setCrew` in `sailboat3d.js` bends
  elbows and knees to reach them. When a tack happens is race time; the strokes run in real time. Played fast, a
  tack is stretched, up to 3x, or it would be a blur (`moveCrew` in `replay3d.html`).
- `makeSailboat` alone still builds the resting crew, which the AR export uses. The Vision
  app has the same moves (`CrewWork.swift`, `docs/visionos.md`).
- **Two more for the kite** (`kitePose`, places in `kiteAnchors` of `sailboat3d.js`, agreed with the owner):
  the trimmer on the windward side deck by the coach roof, eyes on the luff, sheet in hand, and one in the cockpit at the
  windward aft winch on the guy. With the kite down both sit side by side
  on the windward rail midships (the owner), between the aft lower shroud and the stanchion at 8.6 m: `test_crew.mjs` measures
  every wire in `sideWires` against their bodies and limbs, heeled too. `kiteStation` walks them over in 6 s, the guy's hand
  aft along the side deck. The
  guy and both tails are drawn (`kiteLines`). The Vision app has them too (`docs/visionos.md`).
- They wear what the clips show: red lifejackets, sunglasses, gloves, deck boots, one yellow collar. No faces.

#### Crew motion from video (`tools/pose_capture.swift`, in progress)

The crew figures' moves (grinding, crossing in a tack, trimming, helming, hiking, the finish cheer) are to come
from real motion: someone acts each one out on video, and Apple's Vision framework finds the 3D body pose in
every frame (`VNDetectHumanBodyPose3DRequest`, macOS 14+, on the Mac itself: nothing is uploaded).

    swift tools/pose_capture.swift grinding.mov          # -> grinding.pose.json beside the clip
    swift tools/pose_capture.swift grinding.mov out.json --every 2

The JSON has 17 joints per frame: positions in metres relative to the root (between the hips), where each sits in
the picture (`uv`, for checking the fit against the video), the pose's confidence and the body height Vision
used, and Vision's camera matrix (`cam`). A frame with nobody found keeps its time alone. Vision gives one
confidence for the whole pose, none per joint, and the joints jitter frame to frame: the fitting step smooths them.

Filming, so the pose comes out clean: phone steady (tripod or wedged), landscape, 3-4 m away, the whole body in
shot head to feet throughout, one person in fitted clothes (foul-weather gear hides the joints), each move twice,
side-on and from about 45 degrees, at normal speed, standing still for a second at the start and end so it loops.
Props for the heights: a bucket or chair as the winch, a broom handle for its handle, a stool as the rail.

The clips stay off the repo (they are of people); the `.pose.json` files hold joint positions only. Next: smooth
each capture, fit it to the crew figures' joints in `sailboat3d.js`, and keep one loop per move, so the page and
the Vision Pro export play the same motion. Not yet compiled: the tool was written off the Mac, its Vision calls
checked against open-source code that uses them.

### Replaying on a Mac, away from the boat

`./play_logs.sh` — serves `~/Documents/typon-nmea-logs` (override with `LOG_DIR=`) at
`http://localhost:8080/#playback`. Same port as the Pi on purpose, so the local bookmark never
drifts; the script clears a previous instance off the port rather than failing to bind.

**A plain static server cannot do this, and neither can GitHub Pages.** The recording picker reads
`/api/logs` and files come from `/logs/<name>`, both routes in `pi/boat_server.py`. Without them the
picker reads "Recording list unavailable" and **auto-advance cannot work at all** — there is no list
to step through. Loading a file through the Charts tab's local-file input still works, but a local
file deliberately never auto-advances.

Running the real server also synthesises `/config.json` with `useCloudAIS:false`, which is what you
want: otherwise AISstream keeps injecting live traffic over the historical fleet.

Copy recordings off the Pi over HTTP — no SSH needed — by walking `/api/logs` and fetching each
`/logs/<name>`. Skip files already present at the same size and the copy is idempotent, so it can be
re-run to collect only what is new.

### Why seeking re-reads the log

Instrument state accumulates: position, heading, wind and AIS targets each persist until a later
sentence overwrites them. Moving an index alone would show the boat at 14:05 still carrying
readings from 14:50. So `seek(idx)` resets the store and re-ingests `[0, idx)` with no timing.

An hour of NMEA is ~12k lines and reseeks in milliseconds; the largest logs are ~150k lines. That
is why the scrubber seeks on `change` and only previews the clock on `input` — seeking on every
drag event would rebuild state dozens of times per second.

`tests/test_replay.mjs` asserts the invariant directly: **seeking to N leaves the store identical to
playing through to N**, verified in both directions. 57 assertions, mutation-tested with nine
deliberate bugs. See `P35` for the transport bar's positioning traps, `P36` for the stale-socket
guard, `P37` for the coalescing and deadband.

### Replayed contacts must never look live

This is the sharpest edge in the whole feature, and it shipped broken once. AIS targets do **not**
live in `nmea-store`: the `'ais'` listener feeds `vesselStore`, the `vessels` Map, Leaflet markers
and track polylines, none of which `NmeaStore.reset()` touches. So:

- `nmea-store` stamps every decoded vessel with `_reportedAt` — the sentence's own timestamp — and
  `VesselStore.upsert()` uses that for `_lastUpdate` and for track point times. Stamping `Date.now()`
  made a June race read as current traffic.
- `VesselStore.now()` returns the **log clock** in replay (published by `NmeaClient.onReplayClock`),
  so `prune()` and `getTrack()` do not delete historical contacts as instantly stale.
- Nothing persists to `localStorage` while replaying, or a reload would restore the fleet as live.
- `setReplayMode()` clears in **both** directions, and `NmeaClient.onReplayReset` lets `app.js` drop
  the Leaflet markers and track lines too. Clearing only on entry, and trusting the caller to tidy up
  on exit, is precisely how the leak happened.

### Speed `0` and `startReplay`

`startReplay(speed)` does `speed || 1`, so `startReplay(0)` silently becomes 1x. Max speed is
reachable through `setReplaySpeed(0)`, which is what the speed dropdown calls. Worth knowing if you
write a test that expects `startReplay(0)` to dump the whole log at once — it will not.
