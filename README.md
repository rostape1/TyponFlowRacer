# AIS Tracker

The navigation and racing app of the sailing yacht Typon (S&S Swan 47) on San Francisco Bay. It plans a race from the wind and tide forecasts, guides the crew while racing, shows live instruments and ships on board, and replays past races in 3D.

It runs in two places: as a website on GitHub Pages, for planning at home, and on a Raspberry Pi on the boat, which also works with no internet and adds the boat's own instruments and AIS receiver.

## Race planning

Open **[the race screen](https://rostape1.github.io/TyponFlowRacer/#race)**, choose a course (Big Boat Series, Lightship, Duxship, the Spinnaker Cup to Monterey and others) and a start time.

- **Route for the whole course** in the forecast wind and tide, leg by leg, with the next best way and how much slower it is
- **Time slider** — where the boat should be at any time, with the wind, tide, boat speed, spinnaker side and time of day there
- **"i" button** — the plan in plain words: where to go, when to turn, and the hard part
- **Down the coast to Monterey**: at each headland how far off to pass, what closer in or further out would cost, when to turn for the harbor, and when the spinnaker has to come down
- **During the race**, with the boat's instruments: when to tack or gybe and what it gains, laylines, and the time to the next mark

**How it chooses.** The route with the shortest total time wins, every turn included at what it costs Typon: 10 to 16 seconds for a tack, depending on the wind, and 5 for a gybe. The tacks are measured in our 2026 Big Boat Series races; the gybe figure rests on only five clean ones. Boat speeds come from Typon's own polar.

**What it does not know:** depth, swell, other boats' wind shadow, and wind the forecast misses. West of NOAA's tide model it has no tide and says so; south of Pacifica no current is in the plan. It is an aid for the crew, not a replacement for a chart and a lookout. Details: [docs/navigator.md](docs/navigator.md).

## More

- **[Past races in 3D](https://rostape1.github.io/TyponFlowRacer/replay3d.html?race=BBS2026-R1)** — with the fleet, wind and tide of the day
- **[Trim card](https://rostape1.github.io/TyponFlowRacer/trim.html)** — sail settings for Typon, and a [log](https://rostape1.github.io/TyponFlowRacer/trim.html#log) to fill in on the water
- **Helm** — big numbers for the iPad at the wheel: target speed and angle against the real ones
- **Vision Pro app** — the races on a table, in [`vision/`](vision); built with Xcode ([docs/visionos.md](docs/visionos.md))

## Map and instruments

- **Real-time AIS vessel tracking** — from the boat's own VHF receiver (none on the website: AISstream.io closed on 31 Dec 2026)
- **Strategic radar** — polar plot of nearby vessels relative to own ship. Range rings, crosshairs, auto-colored speed labels, track trails. Scroll wheel or +/- buttons to zoom (0.25–32nm range). Falls back to map center when no own position
- **Sailing dashboard** — the Charts tab shows live NMEA instrument gauges (SOG, BSP, HDG, Depth, AWA, TWA, TWD, TWS) and Chart.js time-series for wind shifts and tacking decisions
- **NMEA instruments** — parses 10 sentence types from boat instruments ($GPGGA, $HCHDG, $IIMWV, $IIMWD, $IIVHW, $IIDPT, etc.). Live via WebSocket proxy on Raspberry Pi, or replay from saved log files
- **Local AIS decoding** — decodes raw !AIVDM/!AIVDO sentences from the boat's VHF receiver. Works offline at sea, no internet needed
- **Competitor labels** — toggleable labels on each vessel showing distance, speed, bearing, and trends relative to Typon. Click a label to open the vessel detail popup
- **Tidal flow animation** — NOAA SFBOFS hydrodynamic model (276×325 grid), animated particles + speed heatmap toggled together via "Tide Flow" button
- **Wind overlay** — 72-point Open-Meteo grid, animated arrow-tipped particles with flashing speed numbers
- **Tide height stations** — 14 NOAA CO-OPS stations across SF Bay, toggleable markers. 6 stations have real-time gauges showing observed vs predicted height with difference
- **SFBOFS confidence indicator** — flow legend shows green/yellow/red confidence based on observed-vs-predicted tide gauge deltas, with explanation of expected current strength and slack time shifts
- **Current stations** — 6 NOAA CO-OPS stations with live arrows
- **Route optimizer** — isochrone-based optimal routing through time-varying currents and wind. Swan 47 polars with adjustable performance factor. Click start/end on map, shows fastest path colored by current benefit (green=favorable, red=adverse) with time labels. Correctly uses forecast-time environmental data when routing in forecast mode. Land detection via NOAA ENC S-57 polygons. **Details table** shows BSP, TWS, TWA, AWS, AWA at each waypoint with color coding (wind strength + point of sail)
- **48-hour forecast timeline** — scrollable timeline on desktop; NOW/+1h/+2h/+3h/+4h quick buttons on mobile; calendar picker for unlimited range (tides only beyond 48h)
- **Auto-download on load** — silently pre-fetches all data 8s after page open, retries with exponential backoff if offline; per-category badges (Flow/Wind/Tide/Curr) turn green as each finishes. Flow badge shows `Flow +Xh` — hours of forward forecast remaining from now.
- **PWA** — installable on iPhone via "Add to Home Screen", service worker caches tiles + API responses for offline use
- **CPA/TCPA collision warnings** — color-coded alerts, speed history charts
- **Data freshness indicators** — green/yellow dot with relative age on current + wind legends

## Live App

**[rostape1.github.io/TyponFlowRacer](https://rostape1.github.io/TyponFlowRacer)**

No setup needed — opens and connects automatically. On the boat, use the Raspberry Pi's own address instead (below).

## Architecture

```
GitHub Actions (scheduled)          GitHub Pages (static hosting)
├── SFBOFS: 4x/day (NetCDF→JSON)   ├── index.html + JS/CSS
└── NDBC buoys: every 10min        ├── data/sfbofs/hour_00..48.json
                                   └── data/wind/stations.json

Browser (PWA) — direct API fetches
├── NOAA CO-OPS API → tides (14 stations) + currents (6 stations)
├── Open-Meteo API → wind grid (9×8 = 72 points, 1 batched request)
├── Static JSON → SFBOFS current field + NDBC buoy observations
└── Service Worker → offline caching for tiles + API responses

Boat (Raspberry Pi) — NMEA instruments
├── boat_server.py (the app on port 8080, cached forecasts, TCP 192.168.47.10:10110 → WebSocket /nmea)
├── Browser WebSocket → nmea-client.js → nmea-parser.js → nmea-store.js
├── nmea-store.js → sailing-charts.js (instruments + Chart.js time-series)
├── nmea-store.js → ais-decoder.js → vessel-store.js (local AIS, no internet)
└── nmea-store.js → competitor-labels.js (distance/speed/bearing from Typon)
```

## On the Boat (Raspberry Pi)

```bash
# One-time setup
git clone https://github.com/rostape1/TyponFlowRacer.git
cd TyponFlowRacer
pip install websockets

# Start it
./start_boat.sh
```

The Pi serves the whole app and the boat's instruments (from `192.168.47.10:10110`). On the boat's WiFi, open **http://raspberrypi.local:8080**. It keeps the last forecasts it fetched and shows how old they are. The boat runs the `boat-mode` branch, and picks up a new version when the Pi starts with internet.

## Mobile UI

Three-row collapsible bottom bar:
1. **Layers tray** — Download (full-width), then: Tide Flow · Wind · Tide · Vessels · Labels · Route
2. **Forecast buttons** — NOW · +1h · +2h · +3h · +4h · Set FCST TIME
3. **Status bar** — `● AIS · 0 vessels · [Flow][Wind][Tide][Curr] · DL: Xm ago · ☰`

Tab bar at top: **Map** (vessel tracking + environmental overlays) · **Charts** (NMEA instruments + time-series) · **Radar** (polar plot of nearby vessels with range rings, zoom, and track trails) · **Helm** (big numbers for the wheel) · **Replay** (past races)

## Data Sources

| Source | Data | Update frequency |
|--------|------|-----------------|
| NOAA SFBOFS | Current field (276×325 grid) | 4×/day (03z/09z/15z/21z) |
| NOAA CO-OPS | Tides (14 stations), Currents (6 stations), Water levels (6 gauge stations) | Direct browser fetch, tides/currents 6h cache, water levels 10min cache |
| Open-Meteo | Wind grid (72 points, 49h forecast) | Direct browser fetch, 30min cache |
| NDBC | Buoy observations (9 stations) | Every 10 min via GitHub Actions |

## SFBOFS Tidal Flow Refresh Pipeline

NOAA publishes the SF Bay hydrodynamic model 4× per day (03z / 09z / 15z / 21z UTC). Files appear on S3 progressively as the model computes each forecast hour — not all at once.

**GitHub Actions cron: every hour at :20**

1. `_find_latest_run()` scans NOAA S3 newest-first for the latest available forecast run.
2. Runs that started less than 1 hour ago are skipped (model is still initialising).
3. **New run:** clears old hour files, downloads all 49 forecast hours (`f000`–`f048`) in parallel (4 workers), saves `sfbofs_run` in `meta.json` as soon as any hours succeed. Note: SFBOFS also publishes nowcast files (`n000`–`n006`, hindcast/analysis) — we only fetch the `f` (forecast) files where `f000` = cycle time.
4. **Same run, hours missing:** downloads only the missing `hour_XX.json` files — incremental fill until all 48h are present.
5. **Same run, complete (≥48h):** skips entirely, no download or deploy.
6. Triggers GitHub Pages deploy after each fetch.

**NDBC cron: every 10 minutes**

Restores the latest combined cache (including SFBOFS files) before updating `wind/stations.json`, so NDBC deploys never wipe tidal flow data.

**Typical data freshness**

| Scenario | Age when you see it |
|----------|-------------------|
| Best case | ~1h after NOAA run time |
| Typical (full 48h) | ~2h after NOAA run time |
| Worst case | ~7h (6h between runs + 1h buffer) |

**Flow badge in the app**

The `Flow +Xh` badge shows hours of **forward forecast remaining from now**, computed from the model run time stored in `hour_00.json`. It recomputes on every page reload so it decreases as time passes. Grey = nothing downloaded. Yellow pulse = downloading. Green `Flow +Xh` = X hours of future tidal forecast available.

## Local Development

```bash
# Serve the static site (APIs fetch automatically from browser)
python -m http.server 8888 --directory static
```

Open **http://localhost:8888**. Tides, currents, and wind fetch live from public APIs. SFBOFS data uses whatever is currently deployed to GitHub Pages.

### Generate SFBOFS data locally (optional)

```bash
pip install -r .github/scripts/requirements.txt
python .github/scripts/fetch_sfbofs.py
```

Requires `netCDF4`, `scipy`, `numpy`. Downloads ~57MB NetCDF from NOAA S3 and outputs `data/sfbofs/hour_00..48.json`.

## Legacy Backend

The original Python/FastAPI/SQLite backend (`main.py`, `server.py`, etc.) is kept in the project root for reference and local development. It supported local AIS receivers, Raspberry Pi deployment, and Fly.io cloud hosting. The current production app is fully static.

```bash
pip install -r requirements.txt
python main.py --demo      # Demo mode (simulated vessels)
python main.py --aisstream # Cloud AIS (needs AISSTREAM_API_KEY in .env)
```
