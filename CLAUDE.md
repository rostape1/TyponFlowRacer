# AIS Tracker

Real-time maritime vessel tracking for San Francisco Bay. AIS ship data plus NOAA tidal currents,
wind forecasts and tide predictions on an interactive Leaflet map with particle animations. Runs
both as a public web app and as an offline-capable navigation aid on the boat.

**This file is a lean index — detail lives in `docs/`.** Load the relevant doc from the
[Documentation Map](#documentation-map) before working in an area:
[docs/offline-cache.md](docs/offline-cache.md) before touching the Pi proxy or `sw.js`,
[docs/router.md](docs/router.md) before the route optimizer,
[docs/pitfalls.md](docs/pitfalls.md) **by ID** before editing anything with a pitfall filed against
it.

> **Load `docs/pitfalls.md` by SECTION, never whole.** It is a lookup table, not a document. The
> grouped index in [Critical pitfalls](#critical-pitfalls--do-not-re-investigate) tells you which
> IDs apply to what you're touching; fetch those two or three:
> ```bash
> grep -n '\[P06\]' docs/pitfalls.md          # -> line, then Read with offset/limit
> awk 'index($0,"[P06]")&&/^## /{f=1;print;next} f&&/^## /{exit} f' docs/pitfalls.md
> ```
> Every other doc in `docs/` is small enough to read whole.

---

## How to work here

Only what's specific to this repo. General scope, length and correction behavior come from the
harness and are deliberately not restated.

**This is a navigation aid used offshore.** The characteristic failure here is not a crash — it is
data that *looks* live and isn't (`P01` `P04` `P06`). Prefer failing visibly and loudly over
degrading silently. A layer that can't get fresh data must say so in the UI, not draw the last thing
it had.

**Which process for which job.** Pick one lane per job rather than a different one each session.

- **Planning → the superpowers chain.** `brainstorming` first; let its classification pick the
  ceremony. Most work here is *Bounded* (a scoped change to code that already exists) → short design
  in chat, then build. Reserve spec + `writing-plans` for genuinely new subsystems. Plan mode is
  the gate and `brainstorming` is the content; `ExitPlanMode` *is* its approval. One gate, not two.
- **Debugging → grep the pitfall index FIRST, then `superpowers:systematic-debugging`.** Look up
  your area's `[Pnn]` entries before forming a hypothesis. The expensive failure here is
  re-investigating something already solved. Use **one** debugging skill — gstack `investigate` has
  the same root-cause-first premise at greater length; running both is duplication.
- **Review → `/pre-ship-review` is the gate, and the only one.** Do not also run gstack's review
  family (`autoplan`, `review`, `devex-review`, `health`, `cso`), and do not run bare
  `5-pass-review`. The gate **starts with a script, not a reviewer**:
  `.claude/skills/pre-ship-review/bin/smoke.sh` runs the whole mechanical class in ~5s with no LLM,
  and `SMOKE_FINDINGS` must be 0 before any agent is dispatched. Then **two** passes, not five (one under ~150 inserted lines), each
  capped at 5 findings, with **a measurement as the admission ticket**. Rebuilt 2026-09-24 from a
  measured run: three of five passes found the same four defects, the worst was reachable by one
  `git ls-files` call, and the readability pass had the lowest action rate — that is `/simplify`'s
  job. When a review finds a *mechanical* defect, add a check to `smoke.sh`; that is what makes the
  gate cheaper next time.
- **Verification → targeted, not generic.** Don't add "double-check your work" passes or spawn
  subagents to re-read your own diff. **Do** verify the named risk paths: run the test suites, and
  when you change something a test can't see (rendering, the Pi at sea), say plainly that you
  couldn't verify it rather than implying you did. Mutation-test a new test suite once — that is how
  `P21` was found.
- **Subagents.** Delegate only large, genuinely independent, parallelizable work. Don't delegate what
  you can finish in a handful of tool calls. When agents run in parallel on the same repo, partition
  by file — two agents editing one file corrupt each other, and a doc agent running beside a code
  agent will document behavior the code agent is still changing.

**Where detail goes.** New detail belongs in `docs/*.md`, never in this file — see
[Documentation maintenance](#documentation-maintenance).

---

## ⚠️ MANDATORY rules

### At the start of every session — load `english-not-claudish`

Invoke `english-not-claudish:english-not-claudish` before the first substantive response, and
follow it for everything written here: chat replies, docs, commit messages.

### Verify visual changes in a browser — code reading proves nothing

This is a Leaflet + Canvas app. For any change to the map, overlays, legends, charts or radar, load
it and look. `python3 -m http.server 8888 --directory static` then the gstack `/browse` tool
(`$B goto`, `$B console --errors`, `$B screenshot`). Confirm the edited file is actually being served
before concluding anything — a hard reload, or a temporary `console.log`.

`_serveTilesFromDisk()` excludes localhost, so **local dev exercises the same CDN path as GitHub
Pages** (`P15`). If `/browse` is wedged, say the change is unverified rather than reasoning about it
from source.

### Words on the screen — the owner's rule (2 Jan 2027)

Say each thing once, and nothing the crew can see for themselves ("no data" needs no "no advice" after it; a time picked on the slider needs
no "not now"). Big letters are for what to do now, never for a fault. Settings go in Edit or Layers, not on the map or as a big button.

### Test real situations, and whether it is any use — the owner's rule (2 Jan 2027)

A test that the code runs, or that a word appears, is not a test of the feature. Before saying something works:

- **Use it as it will be used**: real race days and the live forecast, every kind of case (all courses, in and out of the Gate,
  flood and ebb, light wind), and the awkward moments: still loading, half the data missing, a phone held sideways.
- **Check that what it says is true**, worked out again by other code from the data, not by the code under test (`tests/test_brief.mjs`).
- **Read or look at the result as the crew would** and ask of each line: is it true, and does it help them? If not, fix or drop it.
- **Say what was checked and what was not**, with the numbers. "All good" after a few samples is not a report. Why: `P63`.

### Adding an environmental data layer — 5-file checklist

The Pi's cache key is SHA1 of the upstream URL, so a layer that is not mirrored *exactly* on both
sides silently never pre-warms (`P20`). When adding one, update **all five**:

1. `static/js/data-loader.js` — the fetcher, its in-memory TTL, and the URL builder.
2. `pi/boat_server.py` — the proxy route, its `_ttl_for_*`, its `MAX_STALE_*` ceiling, **and** the
   pre-warm loop. Its generated URL must be byte-identical to (1).
3. `static/sw.js` — **always check it**, even for an online-only layer: its rules match by host, so it
   already catches your request. Add the request to `isCacheFirstSafe()` only if its answer is fixed
   for that URL (`P44`).
4. The [coverage matrix](#data-source--offline-coverage-matrix) below — the row is the audit trail.
5. `tests/test_boat_server.py` — add it to the parity assertions, so drift fails CI instead of
   surfacing as "no data at sea" weeks later.

### After each risky edit — the 30-second check, at the keyboard

The cheapest defect is the one caught before a reviewer exists. Immediately after one of these
edits, before moving to the next file:

- **Edited one side of a mirror** (station lists, wind grid, polar, helm calibration)? Run the parity
  suite now: `python3 tests/test_boat_server.py` or `node tests/test_helm.mjs` — `P20`.
- **Added or changed a request to a host `sw.js` already handles** (NOAA, Open-Meteo, `/data/`)?
  Read what `sw.js` does to that exact URL today. Its rules match by host, so a real-time endpoint
  inherits cache-first and serves hours-old readings as live — `P44`.
- **Touched `sw.js`'s `ASSETS`?** `node tests/test_invariants.mjs` — `P43`.
- **Touched a port, scheme or Pi URL?** Check the [ports table](#ports-and-who-owns-them) — `P24`.

These are edit-time checks, not a self-review pass; the no-extra-verification rule above still holds.
When one of them catches something, make it a `smoke.sh` check so nobody has to remember it.

### Before shipping a change to an offline or data path — run `/pre-ship-review`

Required for material changes to `pi/boat_server.py`, `static/js/data-loader.js`, `static/sw.js`,
`download_offline.py`, or the `.github/workflows/` data pipeline. `.claude/skills/pre-ship-review/`.

### Know which branch you're pushing to

`boat-mode` is the boat's **live deploy branch** — `pi/startup.sh` runs
`git reset --hard origin/boat-mode` on every restart. GitHub Pages serves the **`live`** branch, not
`main`. They are separate decisions; `git push origin HEAD:main` puts code on `main` for the web app
while leaving the boat on known-good code. Prefer that when you're not at the boat (`P25`). Python changes need
`systemctl restart`; static changes don't (`P26`).

**Publishing is the owner's call, and one at a time** (`P47`). A push to `main` runs the tests and
publishes nothing. The site goes live only when the owner says go: then `tools/publish.sh`, which waits
for any running deploy or AR build, moves `live` up to `main` and starts one deploy. Never push `live` or
start a deploy by hand. Push to `main` in batches, after `tools/wait_for_deploys.sh`.

---

## Ports and who owns them

| Port | Owner | Notes |
|---|---|---|
| **8080** | `pi/boat_server.py` via `start_boat.sh` | HTTP. The boat server. `PORT` env overrides. Also the port `play_logs.sh` uses for **Mac-local replay**, so the local bookmark stays stable |
| 8081 | `nmea_capture.py` status page | `--web-port`, set explicitly in `startup.sh`. Also the disk-space alert (`P34`) |
| 8888 | local dev static server, and legacy `main.py` | `python3 -m http.server 8888 --directory static` |
| 10110 | AIS receiver (`192.168.47.10`) | **UDP broadcast since 2026-09-14 — this is the live path.** The Pi listens on `0.0.0.0:10110`, accepting only from `--tcp-host`. The TCP client still runs as a fallback and fails by design; `ECONNREFUSED` there is now normal (`P40`) |
| 8443 | *nothing* — historical HTTPS default | Source of a five-file drift bug (`P24`). Only used if you pass `--ssl-cert`. |
| 8765 / 8766 | legacy `nmea_ws_proxy.py` standalone | Superseded. Still the last-resort NMEA fallback in `app.js`: **8765 for `ws://`, 8766 for `wss://`**, picked from `location.protocol`. On GitHub Pages (HTTPS) it therefore probes `wss://raspberrypi.local:8766` and logs a benign `ERR_NAME_NOT_RESOLVED` off-boat. |

---

## Tech Stack

- **Frontend:** Vanilla JS (ES6+), Leaflet 1.9.4, Canvas particle animations, **no build step**
- **Data pipeline:** GitHub Actions (SFBOFS + NDBC only); tides, currents and wind are fetched
  directly from APIs in the browser, or via the Pi reverse proxy on the boat
- **AIS:** the boat's own VHF receiver (NMEA) only; the website shows no ships since AISstream.io closed (31 Dec 2026) `P61`
- **PWA:** `sw.js` registers only on GitHub Pages: the Pi is plain HTTP, and localhost skips it unless `?sw=1` — see
  [docs/offline-cache.md](docs/offline-cache.md)

## Deployment

| Where you push | What happens | Where it shows up |
|---|---|---|
| `main` | `.github/workflows/deploy.yml` runs the tests. **Publishes nothing** | — |
| `live` (moved by `tools/publish.sh`, only on the owner's go) | `deploy.yml` → tests → deploys `live`'s `static/` + assembled `data/`. The data jobs redeploy `live` with fresh data | `https://rostape1.github.io/TyponFlowRacer` |
| `boat-mode` | Nothing automatic. On next boot or `sudo systemctl restart ais-tracker`, `pi/startup.sh` does `git fetch && git reset --hard origin/boat-mode` | `http://typonrpi4.local:8080/` on boat WiFi |

SSH to Pi: `ssh rostape1@TyponRpi4.local`

## Architecture

```
                                  ┌─────────────────────────────────┐
GitHub Actions (scheduled)        │  GitHub Pages                   │
├── SFBOFS: 4x/day (NetCDF→JSON)  │  ├── index.html + JS/CSS        │
└── NDBC buoys: every 10min       │  ├── data/sfbofs/hour_00..48    │
                                  │  └── data/wind/stations.json    │
                                  └────────────┬────────────────────┘
                                               │ Pi pre-warms cache from here
                                               ▼
                          ┌────────────────────────────────────────┐
                          │  Raspberry Pi — pi/boat_server.py      │
                          │  (systemd: pi/ais-tracker.service)     │
                          │  HTTP :8080  (HTTPS optional via cert) │
                          │                                        │
                          │  GET /             → static/index.html │
                          │  GET /js/...       → static/js/...     │
                          │  GET /config.json  → boat-mode config  │
                          │  GET /api/noaa/*   → reverse-proxy +   │
                          │  GET /api/open-meteo/* disk cache      │
                          │  GET /data/*       → GH Pages + cache  │
                          │                      + local fallback  │
                          │  GET /hub          → navigation hub    │
                          │  GET /logs         → NMEA log browser  │
                          │  GET /api/logs     → log index (JSON)  │
                          │  WS  /nmea         → TCP 192.168.47.10 │
                          │                      :10110 bridge     │
                          │                      + UDP :10110      │
                          │                                        │
                          │  Background: SFBOFS pre-warm loop      │
                          │  + env pre-warm (wind/tides/currents)  │
                          │  (1h cycle, exp backoff on failure)    │
                          └────────────────────────────────────────┘

Browser-side modules (same code both contexts, behavior switches on /config.json):
├── ais-decoder.js   (boat-mode: local AIS from NMEA VHF receiver)
├── nmea-client.js   (WebSocket to /nmea on Pi, or replay)
├── nmea-parser.js → nmea-store.js → sailing-charts.js, competitor-labels.js, radar-view.js
├── data-loader.js   (NOAA tides/currents/water-levels, Open-Meteo wind)
├── router.js + route-worker.js  (isochrone route optimizer)
├── tidal-flow.js    (SFBOFS particle animation)
└── wind-overlay.js  (wind particle animation)
```

### Two URLs, one codebase

| URL | Hosting | When | What's different |
|---|---|---|---|
| `https://rostape1.github.io/TyponFlowRacer` | GitHub Pages (HTTPS) | Dock, shore, anywhere with internet | `/config.json` 404s → web mode (cloud AIS, direct CDN tiles, direct API fetches). Service Worker active. |
| `http://typonrpi4.local:8080/` | Raspberry Pi (HTTP) | On boat WiFi | `/config.json` sets `mode:'boat'`, `useCloudAIS:false`, API base `/api/noaa` + `/api/open-meteo`, NMEA `/nmea`. No Service Worker. |

## Data Source & Offline Coverage Matrix

Ground truth for every external data source: what proxies it, what pre-caches it, where the user sees
its freshness. **Audit before changing offline behavior.** Mechanics and rationale:
[docs/offline-cache.md](docs/offline-cache.md).

| Layer | Pi proxy route | Pre-warmed | Age shown in UI | Notes |
|---|---|---|---|---|
| SFBOFS currents | `/data/sfbofs/{hour}.json` | ✓ hours 0-48 | ✓ flow legend | GH Pages → Pi cache |
| SFBOFS GG hi-res | `/data/sfbofs_gg/{hour}.json` | ✓ hours 0-24 | ✓ | the race navigator's fine tide near the Gate |
| HYCOM currents | `/data/hycom/*` | ✗ | ✗ | optional, outside SF Bay |
| Coast current (NOAA WCOFS) | `/data/coast/currents.json` | ✓ | ✓ race mode, Forecasts | Spinnaker Cup only; one run a day, made in `sfbofs.yml`; refused over 36 h old |
| Coast wind (NOAA HRRR, 3 km) | `/data/coast/wind.json` | ✓ | ✓ race mode, Forecasts | Spinnaker Cup only; written with the wind grid; left out over 6 h old |
| Wind grid (NOAA HRRR) | `/data/wind/grid.json` | ✓ `env_prewarm_loop` | ✓ wind legend | made hourly in `sfbofs.yml`, 176 points |
| Wind grid in reserve (Open-Meteo) | `/api/open-meteo/v1/forecast` | ✓ `env_prewarm_loop` | ✓ wind legend | when ours is missing or 3 h old |
| Wind stations (NDBC) | `/data/wind/stations.json` | ✓ | ✗ | static JSON |
| Tide predictions | `/api/noaa/api/prod/datagetter` | ✓ `env_prewarm_loop` | ✗ ← **gap** | 16 stations |
| Currents predictions | `/api/noaa/api/prod/datagetter` | ✓ `env_prewarm_loop` | ✗ ← **gap** | 6 stations |
| Water levels (real-time) | `/api/noaa/api/prod/datagetter` | ✗ (intentional, 10-min TTL) | ✓ popup + legend; >30 min = stale, no verdict | 6 stations. SW: network-first, never cache-first (`P44`) |
| Land mask | `/data/land_mask.json` | ✓ | n/a | [docs/land-mask.md](docs/land-mask.md) |
| Meta JSON | `/data/meta.json` | ✓ | n/a | 60s TTL |
| **NOAA chart tiles** | filesystem `/tiles/noaa/{z}/{x}/{y}.png` | `download_offline.py` | n/a | **default layer**; ArcGIS REST upstream |
| Esri Dark Gray / OSM / OpenSeaMap tiles | filesystem `/tiles/{dark,osm,sea}/…` | `download_offline.py` | n/a | z10-15 only (`P15`) |
| Local NMEA stream | `/nmea` (WebSocket) | n/a | ✓ `/api/health` `nmea.transport` | **UDP broadcast** from 192.168.47.10:10110 → WS bridge; TCP client is the standing fallback (`P40`) |

---

## Critical pitfalls — DO NOT re-investigate

**These are SOLVED problems.** Re-"optimizing" one re-introduces a bug already paid for. This is an
**index, not an explanation** — a line tells you *that* a trap exists, never enough to work around it
safely. Look up your group's IDs in [docs/pitfalls.md](docs/pitfalls.md), by ID, one at a time.

### Touching SFBOFS, the forecast timeline or the data pipeline
- A stale run makes every forecast offset alias to `hour_48` and render identically `P01`
- GitHub disables cron workflows after 60 days with no *pushes*; the heartbeat exists for that `P02`
- In the download sweep a 404 is normal and breaks cleanly; anything else is transient `P03`
- The download badge counts forecast *reach*, never file count; gaps must go amber `P04`
- Fetch NOAA's `f` files (forecast), never the `n` files (nowcast/analysis) `P05`
- `ndbc.yml`'s prefix `restore-keys` is what puts SFBOFS data in the deploy `P32`
- GitHub's timer drops hourly jobs; `forecast-clock.yml` starts them in a chain that must not run away `P59`
- 3D replay: our sea must win over the map's flat water, and nothing below the view may resize it while playing `P62`
- The plan in words (`NavAdvice.brief`): every sentence needs its reason to hold; `test_brief.mjs` works each one out again `P63`
- A light is green only for what arrives, never for "connected"; a time limit is "nothing arrived for N s", to the end of the reply (`_fetchJsonWithTimeout`) `P61`
- `deploy.yml` is main's but tests `live`: name no test or script in it, or hourly forecasts stop until a publish `P60`

### Touching the Pi reverse proxy or disk cache
- A date in the cache key made the 30-day stale window unreachable and blanked tides `P06`
- Captive portals answer `200 text/html`; caching that shadows good JSON for weeks `P07`
- Only 404 passes through — 5xx and other 4xx must fall back to cache `P08`
- A *total* timeout on a 1.2 MB body makes satcom pre-warm impossible `P09`
- Cache writes must be atomic, and concurrent fetches for one URL coalesced `P10`
- An unbounded cache fills the SD card and stops NMEA logging with it `P11`
- A 404 at `hour_00` used to log "pre-warm complete: 0 hours" as success `P12`

### Touching browser bootstrap, tiles or the Service Worker
- Module-scope code runs before `/config.json` resolves, so it bypasses the Pi proxy `P13`
- The `/config.json` fetch gates AIS *and* NMEA — without a timeout it wedges both `P14`
- Local tiles exist only at z10-15, and "not github.io" wrongly captured localhost `P15`
- SW quota eviction deleted the app shell, and the forecast hours being sailed `P16`
- SW cache-first by host served 3-hour-old tide gauges as live, inverting the verdict `P44`
- Forecast URLs outlive their answers: check each file's own run, never trust the cached copy's hour `P55`
- Wind is our own HRRR file first (winds turned to true north); Open-Meteo refuses shared addresses `P56`
- Saved tide files are reused only when `meta.json` names their very run `P57`
- Bump `TILE_CACHE`'s version when the tile CDN changes, or dead tiles serve forever `P17`
- `hostname.endsWith(host)` also matches `evil<host>` — use exact or `'.'+host` `P18`
- Legend text interpolates fetched JSON, so `innerHTML` there is an injection sink `P19`

### Touching the JS ↔ Python mirror, tests or CI
- Station lists and the wind grid exist twice and must agree byte-for-byte `P20`
- A stale `.pyc` can make a test pass against a bug it was written to catch `P21`
- CI's `paths` filter excluded `tests/**` and `pi/**` — commits landed unreviewed `P22`

### Touching git, ports or deploys
- `.gitignore` patterns are unanchored: a bare `*.txt` swallowed every `requirements.txt` `P23`
- The Pi's port/scheme drifted across five files; check the ports table first `P24`
- `boat-mode` is a live deploy branch — pushing stages code onto the boat `P25`
- Pages serves `live`; publish only on the owner's go, with `tools/publish.sh`: overlapping deploys are refused `P47`
- Static changes reload from disk; Python changes need `systemctl restart` `P26`

### Touching the route optimizer
- TWA is against wind-over-**water** (`wind − current`), not wind-over-ground `P27`
- A tack penalty added as *time* breaks the equal-time isochrone — reduce speed `P28`
- A point with no legal heading must still advance, as a drift point `P29`
- A pruning score must stay strictly monotonic in distance `P30`
- The 200 m land buffer must be dropped near the destination or harbors are unreachable `P31`

### Touching NMEA logging, the capture status page or playback
- The Pi has no RTC, so any duration from wall clock counts the NTP step as elapsed `P33`
- NMEA logs are race data and are never deleted; the guard is a free-space alert `P34`
- The replay transport measures the visible bottom bars; `offsetParent` is null when fixed `P35`
- A closed WebSocket's handlers fire late and clobbered replay status mid-playback `P36`
- Own-ship marker needs bulk-coalescing plus a movement deadband or it shakes `P37`
- `startup.sh` git-pulls itself, so shell/systemd changes land one boot late `P38`
- A dead logger and a silent NMEA source look identical; `/api/health` separates them `P39`
- The receiver is a single-client-TCP Lantronix XPort; any power cut can lock the Pi out `P40`
- The Pi's clock invented the dates on 52 of 76 recordings; GPS time in `$..RMC` is truth `P42`
- AR Quick Look ignores `doubleSided`: the diorama sails vanished until back faces were written `P46`

### Touching static serving, the browser cache or the boot script chain
- Unversioned JS with no `Cache-Control` let Chrome run last week's app against today's Pi `P41`
- An untracked file in `sw.js`'s `ASSETS` makes `addAll` reject and kills ALL offline caching `P43`
- A Service Worker on localhost ran old code after edits and re-installed itself; `?sw=1` only `P45`

### Touching the 3D boat model (`TYPON_LINES`, `typon.glb`)
- A table edit without rebuilding `typon.glb` leaves the crew and boom floating off the body `P48`
- Table points pasted in as measured made the deck edge wave in at the quarter `P49`
- A replay's sail shake fired at the helm: the jib shook while the panel said POINT HIGHER `P51`
- Vision app code pushed uncompiled: every test green, the app didn't build; build it on a Mac `P52`
- Hunyuan on the Mac ran out of memory at step 9 of 30 until `index_add_` was swapped `P53`
- ComfyUI's Hunyuan meshes have folded triangles; Blender's reducer stalled at 513,626 of 5,000 `P54`

---

## File Map

### Data pipeline (`.github/`)

| File | Purpose |
|------|---------|
| `scripts/fetch_sfbofs.py` | Download NOAA SFBOFS NetCDF (f000-f048), regrid (netCDF4+scipy), write per-hour JSON |
| `scripts/fetch_coast.py` | The current from the Gate to Monterey (NOAA WCOFS, h5py byte ranges), one file, once a day — [docs/navigator.md](docs/navigator.md) |
| `scripts/fetch_ndbc.py` | NDBC buoy real-time observations (9 stations) |
| `workflows/sfbofs.yml` | :31 and :47 past 04/10/16/22z (NOAA posts ~cycle+1h23m), plus hourly at :20 as fallback; retries until all 48h fetched |
| `workflows/ndbc.yml` | Every 10 min; also commits the weekly keepalive heartbeat (`P02`) |
| `workflows/forecast-clock.yml` | Starts `sfbofs.yml` and `ndbc.yml` hourly, by a chain of runs, as GitHub's timer drops many (`P59`). Needs the environment `forecast-clock` with a 30 min wait timer |
| `workflows/ar.yml` | AR race dioramas: `tools/export_ar.mjs` → `tools/make_ar.py` → commits `static/races/ar/*.usdz` to `main` (published with the next `tools/publish.sh`). On race-file or boat-model changes — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `workflows/deploy.yml` | Tests (JS + Python + `py_compile` + `bash -n`) on every `main` push; on a dispatch, tests → assemble data → deploy the **`live`** branch to Pages (`P47`) |

### Frontend (`static/`)

| File | Purpose |
|------|---------|
| `index.html` | Single page: tab bar (Map/Charts/Radar), map, side panel, legends, timeline, modals, playback transport |
| `hub.html` | Navigation hub at `/hub` — links every view plus live storage figures from `/api/logs` |
| `race.html` + `js/race-player.js` + `js/review-text.js` | **Crew race page**, static (works on GitHub Pages): races played on a clock over the coloured tracks, the fleet, Typon's instrument strip, and the race review with clickable times — [docs/polar.md](docs/polar.md) §7 |
| `replay3d.html` + `js/sailboat3d.js` + `js/typon3d.js` + `js/rival3d.js` + `js/landmarks3d.js` + `js/wind3d.js` + `js/sea3d.js` + `js/sky3d.js` + `js/sky-worker.js` + `js/tide.js` + `js/spray.js` + `js/city3d.js` + `js/city-worker.js` + `js/trees3d.js` (with `land/*.bin`) + `js/ahead.js` + `js/course.js` + `js/sail.js` | **3D race replay**, and **Sail it yourself** (`sail.js`: take Typon's helm in it), static: the race files in 3D (MapLibre + three.js), the tide under each race (`tools/race_tide.py`), boats heeling and trimming (Typon's body from `models/typon.glb`, the moving parts from code; rivals from `models/*.glb`), the Golden Gate Bridge, wind arrows, sea and wakes, chase/side/above/free cameras, View in AR — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `crew/index.html` + `crew/config.js` | **Crew signup page**, static: coming races, who sails, calendar entries. Names live in a Google Sheet behind `tools/crew/Code.gs` — [docs/crew-signup.md](docs/crew-signup.md) |
| `calibration.html` + `calibration-plan.md` | The on-water instrument calibration session (paddlewheel, compass, vane, rudder), rendered with `review-text.js`, linked from the hub |
| `js/app.js` (~3300 lines) | Leaflet map, vessel markers, popups, CPA/TCPA, search, forecast UI, offline pre-fetch, config bootstrap, tile-layer selection |
| `js/vessel-store.js` | In-memory vessel DB, track history, localStorage persistence |
| `js/vessel-names.js` | Local MMSI→name database: seed file + names learned from AIS + manual entries. Resolved at display time — [docs/vessel-names.md](docs/vessel-names.md) |
| `js/data-loader.js` | NOAA CO-OPS tides/currents/water levels + Open-Meteo wind, client-side interpolation, SFBOFS staleness gate |
| `js/router.js` + `js/route-worker.js` | Isochrone route optimizer; polar table is generated, never hand-edited — [docs/router.md](docs/router.md) |
| `js/nmea-parser.js` | NMEA 0183 parser (GGA, RMC, HCHDG, MWV, MWD, VHW, DPT, VTG, ROT, XDR) |
| `js/ais-decoder.js` | Browser AIS 6-bit decoder for !AIVDM/!AIVDO, types 1/2/3/5/18/19/24 |
| `js/nmea-store.js` | NMEA state manager (EventTarget), ring buffers, true-wind computation |
| `js/nmea-client.js` | Live WebSocket to `/nmea`, or file replay with speed control |
| `js/race-tracks.js` | Replay's race picker: tracks coloured by % of ORC, the live race box, hover/click-to-jump — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `js/laylines.js` | Laylines to a mark bent by the tide, and the countdown to the tack or gybe; pure, copied in the Vision app's `Laylines.swift` (`P20`). Take Helm uses it; the boat's Map view and Helm tab are next — [docs/visionos.md](docs/visionos.md) |
| `js/sailing-charts.js` | Charts view: 8 gauges + Chart.js time-series |
| `js/competitor-labels.js` | Leaflet tooltips: distance/speed/bearing relative to Typon |
| `js/radar-view.js` | Radar tab: polar plot, bow up (course up with no compass, north up and amber with neither), canvas rings, DOM labels, manual zoom 0.25–32nm |
| `js/helm.js` + `js/helm-logic.js` + `js/helm-targets.js` | **Helm tab**: steering instruction from corrected AWA/speed vs ORC targets; `helm-targets.js` is generated by `build_polar.py --write-js` — [docs/helm.md](docs/helm.md) |
| `js/race-view.js` + `js/nav-worker.js` + `js/nav-engine.js` + `js/nav-advice.js` + `js/nav-feed.js` | **Race mode of the Map** (its button, `#race`): one time slider for the boat and the tide; routes round the course with tide, shifts and other boats, says when to tack and why; optional AI opinion (`/api/race-ai`) — [docs/navigator.md](docs/navigator.md) |
| `js/tidal-flow.js` | SFBOFS particle animation + speed heatmap |
| `js/wind-overlay.js` | Wind particle animation + NDBC station markers |
| `css/style.css` | Dark nautical theme, glassmorphism, responsive mobile layout |
| `sw.js` | Service Worker — [docs/offline-cache.md](docs/offline-cache.md) |

### Pi / NMEA tooling

| File | Purpose |
|------|---------|
| `pi/boat_server.py` | **The boat server.** aiohttp: serves `static/`, reverse-proxies + disk-caches NOAA/Open-Meteo/GH-Pages, bridges NMEA (TCP client **and** UDP listener) → WS at `/nmea`, synthesizes `/config.json`, runs both pre-warm loops. HTTP :8080. |
| `pi/startup.sh` | systemd entrypoint: `git reset --hard origin/boat-mode`, start `nmea_capture.py`, exec `start_boat.sh` |
| `pi/ais-tracker.service` | systemd unit, runs as `rostape1`, `Restart=on-failure` |
| `pi/requirements.txt` | `aiohttp`, `websockets` |
| `start_boat.sh` | Foreground launcher, `PORT=8080` default |
| `play_logs.sh` | Replay recordings on a **Mac**: runs `boat_server.py` against `~/Documents/typon-nmea-logs`. A static server cannot do this — `/api/logs` and `/logs/` are `boat_server.py` routes, and without them auto-advance has no list to step through |
| `nmea_capture.py` | Hourly-rotated NMEA logger into `logs/`, browsable at `/logs`. Timestamps come from a **GPS-derived clock**, never the Pi's own (`P42`) |
| `pi/ais-set-clock.sh` | Root helper to step the *system* clock onto GPS time. Optional, needs a one-time sudoers entry; logs are correct without it (`P42`) |
| `nmea_ws_proxy.py` | Legacy standalone TCP→WS proxy (:8765). Superseded, but `nmea_tcp_broadcast()` and `nmea_udp_broadcast()` are still imported by `boat_server.py`. |
| `download_offline.py` | Manual idempotent tile + asset pre-fetch into `static/tiles/`. `DEFAULT_BOUNDS` is authoritative. |
| `tools/vessel_names_overrides.json` | Hand-known vessel names, merged over the archive at build time. The durable home for the 7% that never broadcast one — localStorage is per-browser, and editing the generated file is wiped by the next build |
| `tools/build_vessel_names.mjs` | Builds `static/vessel_names.json` from the log archive, reusing `ais-decoder.js` rather than a second decoder (`P20`) |
| `tools/build_polar.py` | Router polar = Typon's **ORC certificate** (`--write-js` writes both JS copies, plus the Helm tab's `helm-targets.js`). Also measures race sailing against it from the logs (self-calibrating) and renders `docs/polar/` charts + crib sheet — [docs/polar.md](docs/polar.md) |
| `tools/trim/` | Upwind sail trim model (vortex lattice + speed prediction, fitted to the certificate): jib furl and track, traveller and twist, reef, main depth, genoa (`reef.py`) — [docs/trim.md](docs/trim.md) |
| `tools/upwind_losses.py` | A regatta's upwind time lost against ORC: speed, angle, tacks, route, and what a flat main or a reef would save — [docs/polar.md](docs/polar.md) §11 |
| `static/trim.html` + `trim-plan.md` + `js/trim-log.js` | Trim card and on-the-water test log (kept on the phone, works offline) — [docs/trim.md](docs/trim.md) |
| `tools/race_review.py` | Leg-by-leg race review: each leg against ORC for the leg actually sailed (beat/run/reach by rhumb line), and against AIS rivals timed between our rounding points. Reuses `build_polar.py`'s calibration — [docs/polar.md](docs/polar.md) §6 |
| `tools/regattas.json` + `regattas.py` | **The one place races are defined**: regattas, races, results, handicaps, rivals, sailing windows; local time via zoneinfo. Every analysis tool reads it — new regatta checklist in [docs/polar.md](docs/polar.md) §10 |
| `tools/race_tracks.py` | Writes `static/races/<regatta>.json` + `index.json` for replay's race picker and `race.html` (plus per-race `-fleet.json`, and `docs/reviews/*.md` copied to `static/reviews/`): each boat's track scored against its own ORC cert (Typon: full calibration; rivals: AIS + our wind/current), with ORC target angle/speed per point — [docs/polar.md](docs/polar.md) §7 |
| `tools/build_boat.py` + `tools/boat_lines.mjs` | **Typon's body in Blender** (`blender -b --python-exit-code 1 -P tools/build_boat.py`): reads `TYPON_LINES` from `sailboat3d.js` as JSON, writes `static/models/typon.glb` (hull, deck, fittings, fixed rig, poles, attachment points, baked occlusion). Rebuild after any table edit (`P48`); renders go outside the repo — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `tools/make_trees.py` + `tools/shore_tiles.mjs` | The trees and roof heights along the race shore, from the USGS laser surveys → `static/land/` (by hand, only when the races reach new shore) |
| `tools/race_tide.py` | The tide under each past race: NOAA's SFBOFS archive per race hour (fetched once, cached outside the repo), scaled to the current Typon measured, → `static/races/tide/` for the 3D replay — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `tools/tracker_race.py` | A race the Pi did not log, from a race tracker's download (positions every ~30 s): wind from Open-Meteo set by the fleet's tacks, heel and trim estimated, who's ahead along Typon's track — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `tools/upwind_insights.py` | Reruns the upwind follow-up analyses (leeway per heel, helm, gusts, tacks vs waves, inside/outside the Gate, best vs worst moments, port vs stbd, masthead wind asymmetry) on every regatta — [docs/polar.md](docs/polar.md) §9 |
| `tools/sea_state.py` | Sea state from our own 20 Hz pitch (spread + encounter period), and whether it explains upwind % of ORC at the same wind, with Wowla as control — [docs/polar.md](docs/polar.md) §8 |
| `tools/make_vision.py` + `visionos/` | **Vision Pro app** (SwiftUI + RealityKit): the race files as a diorama in a volume. The race logic stays in `export_ar.mjs` (`replayOf`); `make_vision.py` writes the models, boards and replays to `static/races/vision/`, which the app downloads. `visionos/ReplayCore` is a Foundation-only Swift package with parity tests (`swift test`, runs on Linux) — [docs/visionos.md](docs/visionos.md) |
| `tools/asset-gen/` | **Props from a picture, on a Mac** (buoys, marks, dock items): ComfyUI + Hunyuan3D 2.1 → GLB → Blender → USDZ. **Crew figures that move** too: `crew_cutout.py`, `crew_texture.py`, `crew_rig.py` (a skeleton measured from the body). The licence bars the output from the EU, UK and South Korea, so never commit or publish it — [tools/asset-gen/README.md](tools/asset-gen/README.md) |
| `tools/export_ar.mjs` + `tools/make_ar.py` | AR race dioramas (USDZ for AR Quick Look): the Node half samples the boats with the 3D replay's own code, the Python half draws the chart and writes USD. Built by `ar.yml` — [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `tools/pose_capture.swift` | **Crew motion from video, on a Mac**: Apple Vision's 3D body pose per frame → `.pose.json`, for the crew figures' moves. Filming guide in [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| `tools/publish.sh` | **Publishes the site, only on the owner's go**: waits for running deploys, moves `live` up to `main`, starts one deploy (`P47`) |
| `tools/wait_for_deploys.sh` | Waits until no Pages deploy or AR build is running; run before pushing to main, and by `publish.sh` (`P47`) |
| `tools/fix_log_times.py` | Repairs recordings mis-dated by the Pi's clock: shifts prefixes, splits mid-file clock steps, renames to GPS truth. Never modifies its input (`P42`) |

### Legacy backend (root, reference / local dev only)

`main.py`, `server.py`, `sfbofs.py`, `wind.py`, `currents.py`, `tides.py` — the original FastAPI
server and the sources the `.github/scripts/` fetchers were derived from. Not deployed anywhere. The
SQLite schema they use (`vessels`, `positions`, WAL mode) is superseded in the browser by
`vessel-store.js`.

## Tests

| File | Purpose |
|------|---------|
| `tests/test_physics.mjs` | `route-worker.js` polar lookup + apparent wind math, `new Function` sandbox with stubbed `self`. In CI. |
| `tests/test_coast.mjs` | The Spinnaker Cup: off the land and the reefs, in or out with known answers, spinnaker words. In CI. |
| `tests/test_staleness.mjs` | SFBOFS staleness gate (`P01`) + download sweep (`P03`): stale-seed deadlock, NOW-vs-+4h aliasing, high-res parity, 49-call request budget. Sandboxed `fetch`, no network. In CI. |
| `tests/test_invariants.mjs` | Cross-file invariants — the traps that live in the gap between two files. Includes the `sw.js` precache manifest (`P43`): every `ASSETS` path must exist **and be tracked in git**. `sw.js` host matching (`P18`) and quota eviction (`P16`) are **functional**: `sw.js` is loaded in a sandbox with a fake Cache API and its real functions called. Tile zoom range (`P15`) and the Pi port/scheme (`P24`) are cross-file source assertions, because the thing under test *is* agreement between two files' literals. In CI. |
| `tests/test_boat_server.py` | Pi proxy + cache: JS↔Python parity (`P20`, incl. `toFixed` comparison against real `node`), UTC-rollover alias (`P06`), captive portals (`P07`), 404-vs-5xx (`P08`), stale ceilings, single-flight, prune, allowlists. Also the NMEA transports (`P40`): UDP reassembly, source filtering, bridge-task liveness in `/api/health`. In CI; needs `pip install -r pi/requirements.txt`. |
| `tests/test_replay.mjs` | Playback scrub (`nmea-client.js`) in a sandbox with a fake store and controllable clock. The invariant: seeking to N leaves the store identical to playing through to N. Mutation-tested. In CI. |
| `tests/test_vessel_names.mjs` | The MMSI→name database: layer precedence, cleaning, persistence and its failure paths, replay learning, pasted-reference parsing, `P19`. In CI. |
| `tests/test_log_clock.py` | The GPS-derived log clock (`P42`): checksum + fix-status rejection, two-reading adoption, rotation on a clock step, the `_noclock` marker, and the optional system-clock push. Mutation-tested with seven bugs. In CI. |
| `tests/test_wind_forecast.py` | The hourly wind file (`P56`): HRRR cells against eccodes, winds turned to true north, the grid equal to the app's, which run each hour comes from. In CI. |
| `tests/test_forecast_clock.py` | The hourly chain (`P59`): what is started when, one chain only, no running away without a wait timer. In CI. |
| `tests/test_helm.mjs` | Helm tab: Python↔JS parity of the calibration chain, target angle and polar (fixture from `build_polar.py --write-js`, `P20`), every rule and boundary, the engine (fail-visible states, banner hold, tack/reach detection, replay seek), heel sign on a real log line. Mutation-tested. In CI. |
| `tests/test_nav.mjs` | Race navigator: routes against arithmetic, tide by the hour and its clock, land and closed areas on every course, when it may say tack, the plan before the start, nothing from the future in a past race, stale inputs. Mutation-checked. In CI. |
| `tests/test_brief.mjs` | Is what the plan's words say true: real courses, wind and tide, each claim worked out again (`ALL=1/4`..`4/4` for every course, `SAY=1` to read them) |
| `tests/test_boat_model.mjs` | Typon's 3D model: `TYPON_LINES` and `typonAnchors()`, `boat_lines.mjs`, `parseGlbScene` (nested transforms, vertex colours, empty nodes; the rival models golden), and `typon.glb` against the tables: size, beam, draft, nodes, budgets, every attachment point within 1 cm (`P48`), the load failing loudly. Mutation-checked. In CI. |
| `tests/test_ahead.mjs` | Who's ahead (`ahead.js`), the course (`course.js`) and the tide (`tide.js`), shared by the 3D page and the Vision Pro export: up/down the wind, nothing on a reach or past 2 km, along the track from a tracker; the start and finish lines, the review's headline. Mutation-checked. In CI. |
| `tests/test_laylines.mjs` | The laylines (`laylines.js`): straight with no tide, pushed upstream by a current, the tide at the time she gets there, a current stronger than the boat, no tide off the grid, the leg's mode with the 0/360 wrap, every countdown state. Mutation-checked. In CI. |
| `tests/test_crew.mjs` | Typon's crew in the 3D replay (`crew.js`): in a tack or gybe nobody jumps, feet stay in reach, hands are on the winch, all end up to windward. Mutation-checked. In CI. |
| `tests/test_sail.mjs` | Sail it yourself (`sail.js`): the model, tacks, the start, marks and finish, the guidance case by case, and a robot that obeys only the guidance finishes every race. Mutation-checked. In CI. |
| `tests/test_crew_signup.mjs` | The crew signup backend (`tools/crew/Code.gs`) on fake Google services: joining, no email ever sent to the page, removal only by the emailed link, race dates; and the iCal and Google Calendar entries. In CI. |
| `tests/test_trees.mjs` | The 3D replay's trees and measured roofs (`trees3d.js`, `static/land/`): files whole and small, roofs matched, and trees drawn only while playback stays smooth. In CI. |
| `tests/test_city.mjs` | The 3D replay's buildings (`city3d.js`): read from a tile, walls face out, roofs whole, shared walls dropped. Mutation-checked. In CI. |
| `tests/test_sea.mjs` | The 3D replay's sea (`sea3d.js`): `seaHeight` never below the map's water (`seaLift`), real waves at every wind, flat when faded. Mutation-checked. In CI. |
| `tests/test_route.mjs` | End-to-end route runs against live SFBOFS + Open-Meteo. Prints ETA/distance/avg/ratio per variant, ~13s for four. **Use this instead of screenshots for router work.** Not in CI (network). |
| `pi/test_boat_server.sh` | Curl smoke test against a running Pi: proxy byte-parity, local fallback, SSRF rejection, `X-Cache` MISS→HIT, `/nmea` upgrade. Not in CI (live server). |

```bash
node tests/test_physics.mjs        # polar + apparent wind
node tests/test_staleness.mjs      # staleness gate + download sweep
node tests/test_invariants.mjs     # cross-file invariants (sw.js, zoom range, ports)
node tests/test_replay.mjs         # playback seek/scrub invariant
python3 tests/test_boat_server.py  # Pi proxy/cache + JS↔Python parity
node tests/test_vessel_names.mjs   # MMSI→name database
python3 tests/test_log_clock.py    # GPS-derived log clock
python3 tests/test_wind_forecast.py # hourly wind file
python3 tests/test_forecast_clock.py # hourly forecast jobs
node tests/test_helm.mjs           # Helm tab rules + Python parity
node tests/test_nav.mjs            # Race navigator
node tests/test_brief.mjs          # Is what the plan's words say true
node tests/test_boat_model.mjs     # boat tables, typon.glb, attachment points
node tests/test_crew.mjs           # Typon's crew in a tack
node tests/test_city.mjs           # the buildings along the shore
node tests/test_trees.mjs          # the trees along the shore, and that they give way to smooth playback
node tests/test_sea.mjs            # the 3D replay's waves (boats ride them, never below the map) and its sky
node tests/test_ahead.mjs          # who's ahead, the course and the tide, the page's and the Vision app's
node tests/test_laylines.mjs       # laylines bent by the tide, and the tack countdown
```

CI runs every `tests/test_*` in `deploy.yml`'s `test` job (a new one needs no step), plus `py_compile` on all Python and `bash -n`
on all shell scripts.

**26 of the 49 pitfalls are mechanically enforced** — a test fails if you undo the fix. Those are
`P01` `P03` `P06` `P07` `P08` `P10` `P11` `P15` `P16` `P18` `P20` `P21` `P22` `P24` `P33` `P34` `P36` `P37` `P40` `P41` `P42` `P43` `P44` `P45` `P48` `P49` `P55` `P56` `P57` `P58` `P59` `P60` `P61` `P62` `P63`. The rest are
documentation-only: the index is the only thing standing between you and re-introducing them. If you
fix a doc-only pitfall's code area, consider whether an assertion could move it into the enforced set.

Code that implements a guarded pitfall **cites its ID in a comment**
(`grep -rnE 'P[0-4][0-9]' pi/ static/js/ nmea_ws_proxy.py` — a `P0[0-9]` pattern silently misses everything past P09),
so the trap is discoverable from the code, not only from this file.

## Data and services

| Static file | Description |
|------|-------------|
| `data/sfbofs/hour_XX.json` | SFBOFS current grid (276×325), one per forecast hour (0-48; `hour_00` = cycle time) |
| `data/wind/stations.json` | NDBC buoy observations (9 stations) |
| `data/meta.json` | Timestamps of latest SFBOFS/NDBC updates |
| `data/land_mask.json` | TIGER/Line land polygons for water/land detection — [docs/land-mask.md](docs/land-mask.md) |

| Browser-fetched | API | Data |
|--------|-----|------|
| Tides (16 stations) | NOAA CO-OPS | 3-day predictions, 6-min interval, 6h TTL |
| Water levels (6 stations) | NOAA CO-OPS `product=water_level` | Latest gauge reading, 10-min TTL |
| Currents (6 stations) | NOAA CO-OPS | 3-day predictions, 6-min interval, 6h TTL |
| Wind grid (11×16 = 176 points) | NOAA HRRR from S3 (`fetch_wind.py`), else Open-Meteo | 48 forecast hours, one 41 KB file |

| External service | Auth |
|---------|------|
| NOAA SFBOFS (~57MB NetCDF), CO-OPS, NDBC | none, public |
| Open-Meteo | none (free tier, non-commercial) |

## Configuration

Env vars or `.env` (see `config.py`) — these drive the **legacy** backend; the browser reads
`/config.json` instead.

```
AIS_HOST=192.168.47.10    AIS_PORT=10110    AIS_PROTOCOL=auto
AISSTREAM_API_KEY=        OWN_MMSI=338361814
DB_PATH=ais_tracker.db    SERVER_HOST=127.0.0.1    SERVER_PORT=8888
```

## Running

```bash
# Local dev — tides/currents/wind fetch from live APIs, tiles from CDN
python3 -m http.server 8888 --directory static      # → http://localhost:8888

# Optional: generate SFBOFS data locally
pip install -r .github/scripts/requirements.txt && python .github/scripts/fetch_sfbofs.py

# On the Pi
sudo systemctl status|restart ais-tracker
sudo journalctl -u ais-tracker -f
```

---

## Notable behaviors

- **Four-view tab system** — Map (vessels + environment), Charts (NMEA instruments), Radar (polar
  plot), Helm (steering instruction). All views stay in DOM for instant switching.
- **Helm tab** — one banner instruction from *corrected* AWA/speed vs ORC targets; the B&G's raw numbers
  are never shown. [docs/helm.md](docs/helm.md)
- **Strategic Radar** — canvas range rings + crosshairs, DOM vessel labels, 15min track trails,
  manual zoom 0.25–32nm, speed-coloured icons. Falls back to map center with no own position.
- **NMEA pipeline** — `nmea-parser.js` → `nmea-store.js` → `sailing-charts.js` + `competitor-labels.js`.
  Live WebSocket or file replay.
- **NMEA AIS decoding** — `ais-decoder.js` decodes the boat's VHF receiver directly, so AIS works
  offline at sea. There is no internet source.
- **NMEA auto-connect** — source priority: `nmeaWsUrl` from `/config.json`, then localStorage, then
  `ws://raspberrypi.local:8765` (or `wss://…:8766` when the page is HTTPS). Fails silently if
  unreachable — on GitHub Pages that failure is expected and logs one console error.
- **True wind computation** — from apparent (AWA/AWS `$IIMWV-R`) plus BSP and heading when `$IIMWD`
  is absent; `$IIMWD` overrides when present.
- **Instrument gauges** — SOG, BSP, HDG, Depth, AWA, TWA, TWD, TWS. TWA coloured green (VMG 30-50°),
  yellow (close-hauled 15-30°), red (in irons <15°).
- **Competitor labels** — distance/speed/bearing relative to Typon, toggleable, click to open the
  vessel popup.
- **50 vessel cap** — cloud AIS mode keeps only the 50 closest.
- **Vessel names resolved locally** — AIS sends identity far more rarely than position, so contacts
  arrive as bare MMSIs; a local database fills them in. Manual entry is API-only so far.
  [docs/vessel-names.md](docs/vessel-names.md)
- **Forecast range asymmetry** — tides are unlimited (harmonic math, no model). Wind caps at 49h
  (Open-Meteo), current field at 48h (SFBOFS).
- **Auto-download on load** — `_autoDownload()` fires 8s after load, pre-fetches everything, retries
  with exponential backoff (30s→5min) and immediately (3s grace) when the network returns.
- **Per-category download badges** — Flow/Wind/Tide/Curr chips, green on a verified HTTP response
  (not merely loop completion), persisted in localStorage, reset after 6h. See `P04` for what the
  Flow number means.
- **Data freshness indicators** — flow and wind legends show a green/yellow dot plus relative age;
  green under 45 min. Failures render red text in the legend, not a blank.
- **Real-time water levels** — 6 of 16 tide stations have gauges. Popups show
  Predicted/Observed/Difference; dashed green ring on gauge markers. Real-time mode only
  (`forecastMinutes === 0`).
- **SFBOFS confidence indicator** — `updateFlowConfidence()` averages observed-vs-predicted delta
  across gauges: green ≤0.3ft, yellow ≤0.5ft, red above. Higher water → stronger currents and
  earlier slack.
- **Position data kept permanently** — for post-voyage analysis.
- **NMEA logs kept permanently too** — no retention sweep; a free-space alert on `:8081`
  guards the card, and a failing write says "disk", not "disconnected" (`P34`).

- **Navigation hub** at `/hub` — links every view; map stays at `/`.
- **Race playback** — pick a Pi recording, scrub to any moment; drives Map, Charts and Radar alike.
  Rolls into the next recording by itself when one runs out, but only if it is genuinely contiguous —
  a distant successor stops playback and says how far away it is.
  Details: [docs/logging-and-playback.md](docs/logging-and-playback.md).

## Key patterns

- **All Python I/O is async** — `asyncio.Queue` between tasks, `asyncio.Lock` for DB writes,
  `run_in_executor` for blocking calls.
- **Network failures auto-reconnect** with 5s backoff.
- **SFBOFS unavailable** → station-based IDW interpolation fallback (but not when *stale* — `P01`).
- **Frontend markers** — `Map<mmsi, Marker>` for O(1) updates.
- **Canvas overlays** reposition on pan/zoom. Panes: tidal heatmap 449, wind 450, particles 451.
- **Forecast** — a single `forecastMinutes` offset is applied to every environmental query.

## UI conventions

- Dark theme `#0a1628` / text `#c8d6e5`; glassmorphism `backdrop-filter: blur(12px)`.
- Ship colors: Sailing `#3498db`, Cargo `#2ecc71`, Tanker `#e74c3c`, Own `#f39c12`.
- Button colors: Tide Flow blue, Wind purple, Tide cyan, Vessels orange, Route `#27ae60`, NOW blue,
  Calendar magenta, Download green; active forecast hour `#e85ab4`; OFF is dim gray.
- Wind particles purple arrow-tipped trails, every 5th flashing its speed. Tidal flow particles
  blue→cyan→green→yellow→red by speed.
- **Desktop bottom bar** — timeline strip (scrollable hours + GO) above the status bar, button bar
  above that; all buttons 28px.
- **Mobile bottom bar** — a time slider (now + 24 clock hours) over the status bar, always there; ☰ opens the tray
  (download + layer toggles), closed at first. Legends are thin strips above the slider. No timeline strip.
- **Mobile status bar** — `● AIS` · vessel count · [Flow][Wind][Tide][Curr] · DL age · ☰; the build replaces the count while the tray is open
- **Tide Flow button** is one toggle for particles + heatmap.

---

## Documentation maintenance

Two tiers, and the rule is **structural, not a byte count**:

- **CLAUDE.md** = lean index: always-on rules, ports, commands, tables that are ground truth,
  one-line pitfall/behavior summaries, pointers. A bullet here is one or two sentences; the moment it
  becomes a paragraph it belongs in a doc.
- **`docs/*.md`** = the in-depth reference for one topic.

**Do not word-shave.** This file was 41 KB as a monolith, and the fix was never to trim adjectives —
it was to move the three sections that had turned into prose (a 2.2 KB single bullet on the router,
the Pi cache semantics, the offline behavior) into `docs/`. If it feels bloated again, find the
*section that turned into prose* and move that section out. Rewriting a line tighter is not
maintenance. Rough tripwire: past ~30 KB, go looking.

**Adding a pitfall.** Writeup in [docs/pitfalls.md](docs/pitfalls.md) under a new heading with the
next unused `[Pnn]` (never renumber). CLAUDE.md gets **at most one ~15-word line** ending in that ID,
filed under the "Touching …" group for the area it traps. State the cost, not just the rule.
**When:** every bug fix, revert or regression fix that reveals a new trap — not only review
findings. A `PostToolUse` hook in `.claude/settings.local.json` prompts for this, and for the doc
reconciliation below, after every `git commit`. **Index budget:** when a group passes ~15 lines,
merge overlapping entries in the same commit; the index must not grow without bound.

**Splitting a doc** breaks inbound `file.md#anchor` links and bare relative paths silently. Before
committing a split, grep for `<file>.md#`, and diff the substantive lines old-vs-new.

**When you change behavior**, put the detail in the doc and adjust the one-liner + pointer here. A
new topic doc gets a row in the map below.

## Documentation Map

| Topic | File |
|-------|------|
| **Critical pitfalls** — solved traps, full writeups, retrieve by ID | [docs/pitfalls.md](docs/pitfalls.md) |
| **Offline caching** — both layers, TTLs, stale-on-error, the date alias, SW eviction | [docs/offline-cache.md](docs/offline-cache.md) |
| **Route optimizer** — isochrone search, wind frame, pruning, polars, variants | [docs/router.md](docs/router.md) |
| **Logging, hub and playback** — retention, the disk alert, the transport, seek semantics | [docs/logging-and-playback.md](docs/logging-and-playback.md) |
| **NMEA receiver hardware** — the XPort, why a refusal is ambiguous, safe probing, TCP↔UDP | [docs/nmea-hardware.md](docs/nmea-hardware.md) |
| **Vessel names** — why contacts show as MMSIs, the three layers, what is not automated | [docs/vessel-names.md](docs/vessel-names.md) |
| **Polar** — ORC cert as router polar, log calibration, how we sail vs the cert, heel/helm, crib sheet, race tracks, sea state | [docs/polar.md](docs/polar.md) |
| Land mask — TIGER/Line polygons, water/land detection | [docs/land-mask.md](docs/land-mask.md) |
| **Helm tab** — the rules, corrected numbers, recalibrating after a race, limitations | [docs/helm.md](docs/helm.md) |
| **Race navigator** — using it, how it decides, how good it is, adding courses, the AI option and its key | [docs/navigator.md](docs/navigator.md) |
| Router open work / next session notes | [docs/router-next-session.md](docs/router-next-session.md) |
| **Pre-ship review gate** — the `smoke.sh` prepass, 2 passes, measurement-as-admission-ticket, mechanical-vs-judgment triage | [.claude/skills/pre-ship-review/SKILL.md](.claude/skills/pre-ship-review/SKILL.md) |
| **Vision Pro app** — architecture, the files, how parts move, building on a Mac, next | [docs/visionos.md](docs/visionos.md) |
| **Crew signup page** — setting up the Google side, changing races, limits | [docs/crew-signup.md](docs/crew-signup.md) |
| End-user documentation | [USER_GUIDE.md](USER_GUIDE.md) |
