# Critical pitfalls — solved problems, do not re-investigate

Every entry here cost real debugging time or shipped a real failure. Re-"optimizing" one
re-introduces a bug already paid for.

> **Retrieval: fetch entries by ID, never read this file whole.** The grouped index in
> [CLAUDE.md](../CLAUDE.md#critical-pitfalls--do-not-re-investigate) tells you *which* IDs apply
> to what you're touching. Then:
>
> ```bash
> grep -n '\[P06\]' docs/pitfalls.md          # -> line number, then Read with offset/limit
> # or print exactly that entry:
> awk 'index($0,"[P06]")&&/^## /{f=1;print;next} f&&/^## /{exit} f' docs/pitfalls.md
> ```
>
> IDs are permanent. Never renumber. New pitfalls take the next unused number, even if an
> earlier one is retired.
>
> **20 of these are mechanically enforced** — `P01` `P03` `P06` `P07` `P08` `P10` `P11` `P15` `P16`
> `P18` `P20` `P21` `P22` `P24` `P33` `P34` `P36` `P37` `P40` `P41` have a test that fails if the fix is undone. Entries marked
> **`ENFORCED`** name the test. The rest rely on this file being read, so if you touch a doc-only
> pitfall's code area, ask whether an assertion could promote it.
>
> Code implementing a guarded pitfall cites its ID in a comment
> (`grep -rn 'P[0-9][0-9]' pi/ static/js/ static/sw.js`), so a trap is discoverable from the code
> and not only from the index.

---

## SFBOFS pipeline and the forecast timeline

## A stale model run makes every forecast offset render identically [P01]

**`ENFORCED`** — `tests/test_staleness.mjs`: refuses a stalled run, and NOW vs +4h must resolve to different hours.

`fetchCurrentField()` indexes files as `min(48, elapsedHours + offsetHours)`. Once a run is old
enough that `elapsedHours >= 48`, *every* offset clamps to `hour_48.json` — NOW, +2h and +4h all
draw the same field, and the app presents a dead forecast as live data with no visual difference.

This is the 2026-08 outage: GitHub auto-disabled the cron workflows for inactivity, the field
froze, and it read as normal for **three weeks**.

The gate: `fetchCurrentField()` refuses to return a grid when the run is older than
`SFBOFS_RUN_STALE_HOURS` (12h — SFBOFS reruns every 6h), returning
`{unavailable:true, stale:true, runAgeHours}`. The flow legend shows a red "model run is Nh old —
fetch pipeline stalled" and the grid is **cleared, not drawn**. Guarded by
`tests/test_staleness.mjs`, which also covers the aliasing case directly (NOW and +4h must resolve
to different hours). Do not "simplify" the gate away because the data looks present. See also
[P02].

## Scheduled workflows are disabled after 60 days without a push [P02]

GitHub disables cron workflows after 60 days with no repo **pushes**. Cron runs and cache writes
do not count. This is the root cause of [P01]'s three-week freeze.

`ndbc.yml` commits `.github/data-heartbeat` once a week purely to reset that clock. The filename is
extension-less on purpose — `.gitignore` used to carry a bare `*.txt` that would have swallowed it
([P23]).

**When data goes stale, check this first:**
```bash
gh api repos/:owner/:repo/actions/workflows --jq '.workflows[] | {name, state}'
gh workflow enable <name>   # if state is disabled_inactivity
```

## A 404 in the download sweep is normal; anything else is not [P03]

**`ENFORCED`** — `tests/test_staleness.mjs`: 404 breaks cleanly and is not a gap; transient faults retry once then record a gap.

NOAA model runs don't always publish all 49 hours, so a **404 means "this hour was never
published"** and breaking the sweep there is correct. Every *other* fault — timeout, 5xx,
cold-cache miss — is transient and must not be treated the same way.

Before the fix, any error broke the loop: one blip at hour 20 silently capped coverage at 20h and
reported it as though 20h were the run's real extent. Now a non-404 fault is retried once, and if it
still fails the hour is recorded in `flow_gaps` and the sweep **continues**.

This is why the Pi proxy must pass a real 404 through untouched ([P08]) — swallowing it into a 504
or a stale body would make the sweep read "never published" as "keep going" or vice versa.

## The download badge counts reach, not files [P04]

`Flow +Nh` is how far ahead of *now* the cached forecast reaches, computed from `flow_max_hour` —
**not** from the file count. With gaps the two diverge and the count understates reach. It counts
down as the run ages and jumps back up on the next NOAA cycle.

If any hour is missing the badge turns amber and reads `Flow +Nh ⚠<n>`, with a tooltip naming the
missing hours. An incomplete sweep must never render as the green all-clear — that is the whole
point of the badge, and it is the same failure shape as [P01]: present-looking data that is not
what it claims.

## Fetch the `f` files, not the `n` files [P05]

NOAA publishes nowcast files (`n000`-`n006`, hindcast/analysis) and forecast files (`f000`-`f048`,
actual forecasts). We fetch only `f`: `f000` = cycle time, `f048` = +48h. Mixing in `n` files gives
you past-looking analysis where the UI promises forecast.

## `ndbc.yml`'s `restore-keys` is what puts SFBOFS data in the deploy [P32]

The two data workflows share one `static/data` cache. `ndbc.yml` runs every 10 minutes and saves
under `env-data-${{ github.run_id }}-ndbc`, but it **restores** with:

```yaml
key: env-data
restore-keys: |
  env-data-
```

The prefix `restore-keys` is what makes it pick up the newest cache from *any* run, including
`sfbofs.yml`'s. Remove it, or "tidy" it to an exact key, and the NDBC job restores nothing, saves a
cache containing only buoy data, and the next deploy ships **without any SFBOFS current field** — the
map loses its currents with every workflow green. Same silent-success shape as [P12].

---

## Pi reverse proxy and disk cache

## A date in the cache key defeats the entire stale-on-error window [P06]

**`ENFORCED`** — `tests/test_boat_server.py`: the rollover serves yesterday's window, **and** a second test asserts it still 504s *without* the alias.

NOAA prediction URLs embed `begin_date=<today UTC>`, and `DiskCache` keys on SHA1 of the **full
URL**. So at 00:00 UTC every pre-warmed tide and current entry became a cache miss, upstream was
unreachable, and the proxy returned 504 — **every tide and current station blank on day 2 offline**,
with nothing in the UI explaining why. `MAX_STALE_TIDES_S` / `MAX_STALE_CURRENTS_S` (30 days) were
unreachable dead code: stale-on-error could only ever help within the same UTC day.

Fix: each NOAA entry also writes an **alias pointer** keyed on (station, product, interval, datum)
with the dates stripped (`_noaa_alias`, `DiskCache.get_alias`). When the exact key misses *and*
upstream is down, the stale branch falls back to the alias and sets
`X-Cache-Reason: upstream-error-date-shift`. `env_prewarm_loop` also warms tomorrow's window each
cycle.

`tests/test_boat_server.py` guards this, including a check that it still 504s **without** the alias —
so the fix cannot be quietly removed. Tides are the one dataset that should never fail offline;
harmonic predictions stay valid for weeks.

## Captive portals answer 200 with HTML, and it gets cached as truth [P07]

**`ENFORCED`** — `tests/test_boat_server.py`: a 200 text/html body is neither cached nor served.

Marina and satcom WiFi intercept requests and return `200 text/html` login pages. Any body cached
without a content-type check overwrites good JSON and is then re-served as `X-Cache: STALE` for up
to the source's ceiling — 30 days for tides. The boat shows a login page's worth of nothing where
the tide curve was.

`_acceptable_json()` gates it: a non-JSON 200 is **neither cached nor served**, and falls through to
the stale branch like any other failure. Accepts `application/json`, `text/json`, `*+json`, with or
without a charset.

## Only 404 passes through; 5xx and other 4xx must fall back to cache [P08]

**`ENFORCED`** — `tests/test_boat_server.py`: 404 passes through; 503 serves stale and never leaks the error body.

Stale-on-error originally fired only on exceptions (`ClientError`, `TimeoutError`), so a NOAA 503 or
a GH-Pages 500 was proxied straight through to the browser while a perfectly good cached prediction
sat on disk unused.

Now `status >= 500` and non-404 4xx both fall through to the stale branch. **404 still passes
through untouched** because the browser's download sweep depends on that exact signal ([P03]).
Getting this backwards breaks one of the two.

## A total timeout makes satcom pre-warm mathematically impossible [P09]

`UPSTREAM_TIMEOUT_S = 10.0` was applied as aiohttp's **total** timeout, including body transfer. An
SFBOFS hour is ~1.2 MB. Over satcom every single hour aborted at 10s → `cycle_failed` → 60s
backoff → the whole 49-file sweep restarted from hour 0 and aborted again. Net effect: roughly
**1.4 GB/day** of metered bandwidth burned while the cache never populated once.

`/data/*` bodies now use `DATA_TIMEOUT` with `sock_connect` / `sock_read` instead of `total`, skip
hours still within TTL, and send `If-Modified-Since` from the cached meta (304 → `DiskCache.touch`).
Never reintroduce a total timeout on a large-body route.

## Cache writes must be atomic, and concurrent fetches must be coalesced [P10]

**`ENFORCED`** — `tests/test_boat_server.py`: 20 concurrent requests cause 1 upstream fetch; no `.tmp` files left behind.

`body_path.write_bytes()` truncates in place, so a reader could see torn JSON mid-write, and a crash
between the body and meta writes left a fresh timestamp pointing at a half-written body. Writes now
go to a `.tmp` sibling then `os.replace()`.

Separately there was no single-flight: a cold cache meant **49 simultaneous upstream fetches per
client**, multiplied by every browser on the boat WiFi — a request storm on the one link the whole
design exists to protect, while the docs claimed clients shared one fetch. `_fetch_upstream` +
`app["inflight"]` now make concurrent callers for the same URL await the first fetch.

## An unbounded cache fills the SD card and takes NMEA logging with it [P11]

**`ENFORCED`** — `tests/test_boat_server.py`: prune removes over-age entries and evicts oldest-first under the byte cap.

Keys include the query string, and `_noaa_date_range_utc()` embeds the date, so ~22 new NOAA entries
appear per day and nothing was ever deleted. Any unauthenticated client on the boat WiFi could also
mint unlimited entries with junk query params. A full SD card also stops `nmea_capture.py` writing
logs, so you lose the voyage record as collateral.

`DiskCache.prune()` runs once per SFBOFS cycle: age sweep at `CACHE_MAX_AGE_S`, then oldest-first
until under `CACHE_MAX_BYTES`. Note the contrast with NMEA logs, which are **never** pruned ([P34]):
cache entries are refetchable, recordings are not.

## "Pre-warm complete: 0 hours cached" was logged as success [P12]

A 404 at `hour_00` ended the pre-warm cycle without setting `cycle_failed`, so the loop logged
completion, reported zero hours, and slept a full hour instead of backing off and retrying. A 404 on
`hour_00` specifically is now a failed cycle; later hours missing still breaks cleanly per [P03].

---

## Browser bootstrap, tiles and the Service Worker

## Module-scope code runs before `/config.json` resolves [P13]

`window.APP_CONFIG` is populated by an async fetch, but the tile layers and the first environmental
loads are constructed at module scope. `loadCurrents()`, `loadCurrentField()`, `loadWindField()` and
`loadTideHeight()` were invoked synchronously at the bottom of the file, so on that first pass
`noaaApi()` / `openMeteoApi()` still returned the hardcoded `api.tidesandcurrents.noaa.gov` and
`api.open-meteo.com` URLs — **the first load at sea bypassed the Pi proxy entirely**, hung for the
full timeout, and showed "unavailable" until the next refresh tick.

Anything that must honour boat mode has to be gated on `_configPromise`, as AIS and the NMEA socket
already were. Tile layers can't wait (they're constructed at module scope), so
`_serveTilesFromDisk()` guesses from the hostname and a `_configPromise.then()` reconciler re-points
them if the config disagrees — see [P15].

## The `/config.json` fetch gates AIS and NMEA, so it needs a timeout [P14]

The cloud AIS (gone since) and the NMEA auto-connect both awaited `_configPromise`. The bootstrap was a bare
`fetch()` with no `AbortController`, so a **hanging** (not failing) request left the app with no AIS
and no NMEA *indefinitely*, status pill never updating. Captive-portal WiFi that accepts the
connection and then stalls is the canonical trigger — the same class as [P07].

Now bounded by `CONFIG_TIMEOUT_MS` (2.5s) and falls through to web-mode defaults on abort. Every
other fetch in the repo uses `_fetchJsonWithTimeout` for exactly this reason; a new one that doesn't is a
bug.

## Local tiles exist only at z10-15, and "not github.io" is not "on the boat" [P15]

**`ENFORCED`** — `tests/test_invariants.mjs`: `LOCAL_TILE_*_Z` must equal `DEFAULT_ZOOM_RANGE`, the clamp must be wired into layer options **and behave correctly under Leaflet's real `_clampZoom`**, the NOAA layer must pass options second, and localhost must be excluded.

`download_offline.py` fetches `DEFAULT_ZOOM_RANGE = (10, 15)`. The Leaflet layers declared `maxZoom`
16-19 with no `maxNativeZoom`, so zooming past 15 — routine when picking a slip or a mark — 404'd
every tile and painted a **black canvas** with no CDN fallback. Layers now set
`minNativeZoom`/`maxNativeZoom` to `LOCAL_TILE_MIN_Z`/`LOCAL_TILE_MAX_Z` so Leaflet upscales instead.

Separately, the switch was `!location.hostname.endsWith('github.io')`, which is "not GitHub Pages",
not "local tiles exist". That captured **localhost**, so the documented local-dev flow
(`python -m http.server --directory static`) requested `tiles/*` from a gitignored, empty directory
and showed a blank basemap with no explanation. `_serveTilesFromDisk()` now prefers
`APP_CONFIG.mode === 'boat'` and excludes localhost.

**"No clamp" is `undefined`, never `null`.** The fix above returned `{minNativeZoom: null, …}` for CDN
mode, on the belief that null is Leaflet's default. In 1.9.4 the default is `undefined` and
`_clampZoom` tests `!== undefined`, so `null` passes and `null < 13` clamps every request to **z0**:
from 2026-08-26 to 2026-10-05 Dark and Street drew one world tile on GitHub Pages and local dev, and
the test asserted the `null`. The same review's NOAA layer was built `new noaaChart({…})` — but
`TileLayer` is `(url, options)`, so all its options, including this clamp, were silently dropped and
the boat's chart went blank past z15. Now `new noaaChart('', {…})`, with `maxNativeZoom` 16 on the
CDN (NOAA's tile cache stops at lod 14; z17+ 404s). The test runs Leaflet's real `_clampZoom` from
`static/lib/leaflet.js` against `_nativeZoomOpts`, rather than pattern-matching the literal.

**And the clamp needs a floor.** Below `minNativeZoom`, Leaflet fetches z10 tiles over an area 4×
larger per level out — 345 at z8, 1,260 at z7, tens of thousands by z4 — which freezes the tab and
floods the Pi (AIS and own-ship stop updating, no error). Once NOAA's options started applying, the
default chart had it. Disk mode now sets `minZoom: LOCAL_TILE_MIN_Z - 1`; the map stops zooming out at
z9 on the boat. The test bounds the gap and asserts every constructor and the `/config.json`
reconciler apply `_nativeZoomOpts` (11 mutants, all killed).

## Service Worker quota eviction deleted the app shell [P16]

**`ENFORCED`** — `tests/test_invariants.mjs`: loads `sw.js` with a fake Cache API; the app shell survives a quota event and `hour_00` outlives `hour_48`.

On `QuotaExceededError`, `safeCachePut` dropped the oldest 20% of the **same** cache. Two distinct
disasters, because the Cache API preserves insertion order:

- For `CACHE_NAME` the oldest entries are the install-time `ASSETS` — `leaflet.js`, `app.js`,
  `style.css`. A quota error while caching any HTML/JS response silently destroyed offline
  bootability.
- For `DATA_CACHE` insertion order is **ascending SFBOFS hour**, so it evicted `hour_00..09` — the
  hours actually being sailed — and kept +40h.

The unbounded `TILE_CACHE` is what creates the pressure, and tiles are always re-fetchable. Eviction
now frees space there, never from `CACHE_NAME`, and `DATA_CACHE` drops the **farthest** forecast
hours.

## Bump the tile cache name when the tile CDN changes [P17]

The dark base moved CartoDB → ArcGIS while `TILE_CACHE` stayed `ais-tiles-v1`, and `activate`
explicitly preserves known cache names. Every previously cached CartoDB tile became unreachable
dead weight consuming quota (accelerating [P16]), and users kept getting CartoDB's
"API KEY REQUIRED" watermarked tiles served **cache-first, forever**. Bumped to `ais-tiles-v2`; the
`activate` handler deletes unknown names automatically.

## `hostname.endsWith(host)` matches an attacker's subdomain [P18]

**`ENFORCED`** — `tests/test_invariants.mjs`: `isTileHost` rejects `evilservices.arcgisonline.com` and accepts `a.tile.openstreetmap.org`.

`TILE_HOSTS.some(h => url.hostname.endsWith(h))` also matches
`evilservices.arcgisonline.com`. Use `hostname === h || hostname.endsWith('.' + h)` — which still
covers OSM's `{a,b,c}.tile.openstreetmap.org`.

## Legend text is fetched data, so it is an injection sink [P19]

The flow and wind legends moved from `textContent` to `innerHTML` to add a coloured freshness dot,
which made `data.source`, `data.model_run` and `model_obs_time` — all read from fetched JSON — an
injection sink. Build the dot as an element and keep the model strings as text nodes.

---

## The JS ↔ Python mirror, tests and CI

## The two station lists and the wind grid are a hand-maintained mirror [P20]

**`ENFORCED`** — `tests/test_boat_server.py`: station lists and grid constants must match, and coordinates are compared against real `node` `toFixed(4)`.

`TIDE_STATIONS`, `CURRENT_STATIONS`, `WIND_BOUNDS`/`WIND_NX`/`WIND_NY` and the NOAA + Open-Meteo URL
shapes exist **twice**: `static/js/data-loader.js` and `pi/boat_server.py`. The disk cache is keyed
on SHA1(url), so pre-warming only helps if the Pi's URL is **byte-identical** to the browser's. A
one-character drift doesn't error — it silently turns the entire pre-warm into a no-op that surfaces
only as "no wind at sea", weeks later.

The float formatting is the subtle part: JS `.toFixed(4)` and Python `f"{x:.4f}"` round differently
at a tie (half-up vs half-even). `tests/test_boat_server.py` compares the generated coordinates
against `node`'s actual `toFixed(4)` output rather than assuming they agree.

Counts, for reference: 16 tide stations, 6 current stations, 11×16 = 176 wind points. Don't put a
count in a comment — the test asserts the lists match, and a wrong count in prose is exactly what
lets real drift go unnoticed.

## A stale `.pyc` can make a test pass against a bug [P21]

**`ENFORCED`** — `tests/test_boat_server.py` sets `sys.dont_write_bytecode`; found by mutation-testing that suite.

`importlib.spec_from_file_location` uses `__pycache__`, validated on source **mtime + size**. A
mutation that changes the byte count not at all — `WIND_NX = 11` → `WIND_NX = 12` — can be served
from a cached `.pyc`, so the test reads stale code and passes against a bug it is designed to catch.
Found while mutation-testing the suite.

`tests/test_boat_server.py` sets `sys.dont_write_bytecode = True` before loading `boat_server`. If
you write another Python test that imports repo code by path, do the same.

## CI could not see most of the repo [P22]

**`ENFORCED`** — indirectly: CI now runs on `pi/**` and `tests/**`, so the other enforced tests actually execute.

`deploy.yml`'s push trigger was `paths: ['static/**', '.github/workflows/deploy.yml']`. So a commit
touching only `tests/**` never ran the test job — which is exactly the shape of the two "Fix flaky
staleness test" commits, both of which landed **without CI**. `pi/boat_server.py`,
`download_offline.py` and `nmea_*.py` had no coverage and could not trigger CI at all.

`paths` now includes `tests/**`, `pi/**`, `download_offline.py`, `nmea_*.py`. When you add a new
top-level script or directory that CI should gate, add it here too.

---

## Git, ports and the two deploy targets

## `.gitignore` patterns are unanchored by default [P23]

A bare `*.txt`, added to keep NMEA captures out, also matched `requirements.txt`,
`pi/requirements.txt` and `.github/scripts/requirements.txt`. Those three survived only because they
were already tracked — any regenerated or new `.txt` would have been silently dropped by `git add`,
with no error. It's also why the Actions keepalive file had to be extension-less ([P02]).

Now `logs/*.txt` + `nmea_*.txt` with a `!**/requirements.txt` guard. Verify any new ignore rule:
```bash
git check-ignore -v --no-index <path>   # prints the rule that matched, or nothing
```

Related: narrowing an ignore rule does **not** untrack files already in the index — that needs
`git rm --cached`, and history keeps them regardless.

## The Pi's port and scheme drifted across five files [P24]

**`ENFORCED`** — `tests/test_invariants.mjs`: the `--port` default, `start_boat.sh`'s `PORT`, the smoke test's `TARGET` default and scheme derivation, and `nmea_capture`'s ws URL and web port must all agree.

`start_boat.sh` launches plain **HTTP on 8080**, but `boat_server.py --port` defaulted to `8443`
(an HTTPS-by-convention port) with an HTTPS-only docstring, `pi/test_boat_server.sh` defaulted to
`https://localhost:8443` and hardcoded the scheme so **all ten of its checks failed** against the
shipped server, `nmea_capture.py --ws-url` defaulted to `wss://…:8443/nmea`, and `USER_GUIDE.md`
still said `:8888`. All now 8080/HTTP. See the ports table in
[CLAUDE.md](../CLAUDE.md#ports-and-who-owns-them) before adding or changing one.

## `boat-mode` is a live deploy branch, not a working branch [P25]

`pi/startup.sh` runs `git fetch && git reset --hard origin/boat-mode` on **every** boot and
`systemctl restart`. Pushing to `boat-mode` therefore stages code onto the boat's live navigation
server, to be picked up the next time it restarts — possibly while under way, and with no
opportunity to verify at sea first.

GitHub Pages serves the `live` branch, which `tools/publish.sh` moves up to `main` on the owner's go
(`P47`). The two are separate decisions: you can push to `main` alone (`git push origin HEAD:main`)
for the web version while leaving the boat on known-good code.
Prefer that when you are not physically at the boat.

## Static changes reload themselves; Python changes do not [P26]

aiohttp's `add_static` reads from disk per request, so a `git pull` is enough for HTML/JS/CSS on the
Pi. Any change to `pi/boat_server.py` needs `sudo systemctl restart ais-tracker` — a pull alone
leaves the old module in memory and you will debug behavior that is no longer in the file.

---

## Route optimizer

## TWA is computed against wind-over-water, not wind-over-ground [P27]

The polar describes what the sails feel, which is `wind − current`, not the ground-frame wind. Using
ground-frame wind in a 3kn Golden Gate ebb produces a boat speed the boat cannot achieve and a route
that depends on it. Details: [docs/router.md](router.md).

## A tack penalty added as time breaks the isochrone [P28]

The wavefront is an **equal-time** contour. Adding 60s to one branch puts that point on a different
clock from its siblings, so the isochrone stops meaning anything and pruning compares
non-comparable points. The penalty is applied as a *speed reduction during the step* instead.

## A wavefront point with no legal heading must still advance [P29]

If a point has wind < 0.5kn, or every heading from it hits land, it used to contribute nothing and
the wavefront could silently empty — reported to the user as "no reachable path" in open water. A
single **drift point** is now pushed at the same wall-clock advance, displaced only by the current.

## A pruning score must be strictly monotonic in distance [P30]

The VMC variant biases by `dist * (1 + 0.5·cos(brg − destBrg))`, deliberately bounded to
0.5–1.5× dist so it stays strictly increasing in `dist`. An earlier version let a
closer-but-better-aimed point beat a further one, which collapsed back-sector points into the coast
and lost the wavefront's spread. `bestToDest` is always carried forward regardless of pruning.

## The land buffer has to be dropped near the destination [P31]

The 200m land buffer that keeps routes off the shore also makes every harbor and shoreline waypoint
unreachable. Within `DEST_APPROACH_NM` (1nm) of the destination the buffer is dropped and strict
`_isLand` is used instead. Monterey harbor was unreachable at 2.8nm before this.

---

## NMEA logging, the capture status page and playback

## Elapsed time must be monotonic — the Pi has no clock [P33]

**`ENFORCED`** — `tests/test_boat_server.py` AST-walks `nmea_capture.py`: no `start_time` subscript
exists anywhere, and `status_html()` must call `uptime_seconds()` and must not call `time.time()`.
Verified by mutation: reintroducing the bug fails two assertions.

A Raspberry Pi has no battery-backed RTC. It boots believing whatever `fake-hwclock` last wrote to
the SD card, then NTP steps the clock — possibly by months — once the network comes up. Anything
that measures a duration as `time.time()` now minus a `time.time()` captured at startup counts that
correction as elapsed time.

The status page reported **`112d 16h 12m` uptime for a process 35 minutes old**, after the Pi had
been unplugged for a week — the gap from the last `fake-hwclock` save (May 23) to the real date
(Sep 13). Nobody would have noticed the number was fiction, and it invites exactly the wrong
conclusion: "capture has been running continuously, so the feed is fine."

Use `time.monotonic()` for every duration; wall clock is only for timestamps you intend to display.
There is deliberately **no wall-clock start timestamp in `stats`** — leaving one there is an
invitation for the next person to subtract it. The same trap applies to any age-based sweep — see
[P34].

## NMEA logs are never deleted, and that needs a guard [P34]

**`ENFORCED`** — `tests/test_boat_server.py` asserts `nmea_capture.py` defines no `cleanup_old_logs`
/ `cleanup_loop`, has no `KEEP_DAYS`, and calls no `os.remove` / `os.unlink` / `shutil.rmtree`; plus
ten functional assertions on the alert itself (headroom numerator, minimum sample, the write-error
headline, memoisation).

`nmea_capture.py` used to delete logs older than `KEEP_DAYS = 28`. They are race recordings — the
only copy of what actually happened, and the input to the playback viewer. Four months of sailing
data survived only because the sweep ran with the wrong clock ([P33]); once the clock corrected,
the next hourly pass would have deleted 27 files.

The sweep is gone. Nothing in `nmea_capture.py` deletes a file. **This is the opposite of the HTTP
cache**, which still prunes hard ([P11]) because every byte in it is refetchable.

"Keep forever" on an SD card is its own hazard, so the guard is an alert, not a deletion: the status
page shows total log size, free space and a projected headroom in days, going amber under 5 GB and
red under 1 GB. If the card fills, writes fail and capture stops silently — the alert is the only
thing standing between the operator and that.

Three things about that alert are load-bearing, and all three were wrong on the first attempt:

- **A failing write is reported as a storage fault, not a link fault.** `_outfile.write()` raising
  `OSError` used to unwind into `capture_ws()`'s `except (OSError, …)` reconnect handler, so a full
  card displayed 🔴 **Disconnected** — indistinguishable from a VHF or receiver failure, and the
  first thing an operator would go and power-cycle. `log_sentence()` now catches it, sets
  `stats["write_error"]`, and that outranks the connection dot.
- **The headroom projection divides bytes written by *this process* by its own uptime.** Dividing
  the log *directory* total instead reported a Pi restarted a minute ago as filling the card at
  hundreds of MB/s — "~0 hours left" beside a green 🟢 158 GB row. A gauge that cries wolf on every
  restart is a gauge nobody reads, which defeats the whole point.
- **Nothing is projected before `HEADROOM_MIN_SAMPLE_S`** (10 min). No number beats a wrong one here.

`disk_stats()` is memoised for 30s: the page self-refreshes every 5s over a directory that now grows
without bound (~8.8k files/year), in the same process writing the live NMEA stream.

## The transport bar is positioned against measured bars, not a fixed offset [P35]

The bottom of the map is a stack of independently-toggled fixed elements — `layers-tray`,
`timeline-strip`, `status-bar`, `forecast-quick-btns` — and which are visible depends on the active
tab and the viewport. A hardcoded `bottom:` for `#replay-bar` overlapped the Vessels/Labels/Route
buttons on desktop and the layer toggles on mobile.

`positionReplayBar()` in `app.js` measures the topmost visible bar and sets `bottom` from it. Two
traps if you rewrite it:

- **`offsetParent` is `null` for `position: fixed` elements**, by spec, even when fully visible.
  Using it as the visibility test skips every bar and collapses the transport onto the status bar.
  Test with `getComputedStyle(el).display === 'none'` instead.
- The mobile stack collapses via the hamburger **without firing `resize`**, so a `ResizeObserver` on
  those bars is what keeps it correct, not the window event alone.

## A closed WebSocket's handlers fire late and clobber replay state [P36]

**`ENFORCED`** — `tests/test_replay.mjs`: a stale socket's `onclose` must not change status, and its
`onmessage` must not ingest into a running replay.

`startReplay()` calls `disconnect()`, which closes the live socket. But `close()` is asynchronous:
the socket's `onclose` fires *afterwards*, and the handlers were bound to `this`, so it set the
client status to `'disconnected'` **while the recording was playing**. The header read
"Disconnected" over a visibly advancing scrubber, which is what made the transport look broken —
the user reported "there was no play button" because nothing on screen said playback was running.

`onmessage` was the more dangerous half: a late-arriving live sentence would ingest into the middle
of a replay, mixing present-day instrument data into a historical picture.

Fix: `_doConnect()` captures the socket in a local and every handler checks
`this.ws === sock && !this._stopped` before acting. Do not "simplify" that back to `this.ws`.

## The own-ship marker needs a deadband, or it shakes [P37]

**`ENFORCED`** — `tests/test_replay.mjs` covers the coalescing half (one bulk span per playback
frame); the deadband itself is doc-only.

Two compounding causes, both of which have to stay fixed:

1. **Coalescing.** `nmea-store` dispatches `'ais'` synchronously per sentence, and its listener
   calls `updateMarker()` + `updatePanel()` (a full `innerHTML` rebuild of up to 50 cards). Replay
   ingests in bulk, so every replay ingest — the per-frame batch **and** a seek — runs inside
   `beginBulk()`/`endBulk()`, which coalesces to one `'ais-batch'` event. Without it a scrub froze
   the tab for minutes and normal playback redrew hundreds of times a second.
2. **A deadband on own position.** GPS arrives at ~10 Hz and a boat at the dock has a couple of
   metres of noise; its AIS position is coarser and disagrees. Redrawing on every event made the
   icon visibly shake. `ownMarkerNeedsUpdate()` holds the marker unless it moved >2 m
   (`OWN_MOVE_DEG`), turned >2° (`OWN_TURN_DEG`), and at least 200 ms has passed.

The deadband is not cosmetic: a jittering own-ship icon on a navigation display is actively
misleading about your own position. If you raise the thresholds, check a moving boat still tracks
smoothly — at 6 kn the marker updates ~1.5×/s, which is the intended floor.

## A shell script that git-pulls itself deploys one boot late [P38]

`pi/startup.sh` does `git reset --hard origin/boat-mode` and is *itself* under
that reset. bash reads a script incrementally as it executes, so the running
instance keeps following the version it started with. Python files are read when
their process starts — which happens *after* the pull — so they DO get the new
code immediately.

Net effect: after one power-cycle, `boat_server.py` was on the new commit
(`/api/health` existed) while `startup.sh` was still the old one (no boot log, no
logger supervision, SSH key not installed). It looks like a partial or corrupted
deploy and is neither.

**Anything you change in `startup.sh`, `start_boat.sh`, or the systemd unit takes
effect on the boot *after* the one that pulls it.** Two power-cycles, or verify
with something the new shell code produces — `logs/startup.log` existing is the
cheap tell.

## "The logger is dead" and "the logger has nothing to log" look identical [P39]

On 2026-09-13 recording stopped and the first conclusion was that
`nmea_capture.py` had crashed: `:8081` was refusing connections and the log file
had frozen. It had not crashed — it was running, connected, and receiving zero
sentences, because the NMEA source had stopped sending.

The two states are indistinguishable from outside unless something reports the
*feed*, not just the process and the file. `/api/health` therefore reports
`nmea.lines`, `nmea.last_line_age_s` and the source `host:port` alongside logger
liveness, and `recording` is computed from whether the newest log is actually
growing — not from whether a process exists.

Note the subtlety in how those line counts are collected: `nmea_tcp_broadcast`
invokes `send_fn` once per connected client, so counting inside the send path
sees nothing when no browser is attached — precisely the situation you are
debugging. A stats-only pseudo-client sits permanently in the client snapshot so
every line is observed regardless.

Also: the receiver answering ARP proves its network interface is powered, and
nothing more. An MDA-5 with the instrument bus off is present on the LAN and
silent on TCP.

---

## A single-client TCP feed lets any power cut lock the Pi out [P40]

**`ENFORCED`** — `tests/test_boat_server.py` asserts `on_startup` really starts both transports,
that the UDP source filter defaults closed and resolves hostnames, that reassembly is per-source
and bounded, that a broadcast copy is dropped only when another interface already delivered it, and
that shedding drops the oldest line. `tests/test_replay.mjs` asserts AIS
sentences are checksum-validated. Verified by mutation: each fix reverted fails the suite.

The NMEA source at `192.168.47.10:10110` is a **Lantronix XPort** serial-to-Ethernet bridge with
its own power switch — not the MDA-5's own network stack. It serves TCP to **one client at a
time** and answers everyone else with `ECONNREFUSED`, so a refusal means *either* "another client
holds the slot" *or* "the box isn't listening", and nothing observable from outside separates
them. Device identification, safe probing and the config procedure live in
[nmea-hardware.md](nmea-hardware.md) — read it before touching the receiver.

On 2026-09-13/14 this cost ~10 hours of recording. The Pi logged `ECONNREFUSED` every 5 seconds
for hours while every layer we own — bridge task, logger, disk, server — was healthy. An abrupt
Pi power-off sends no FIN, so a session the Pi no longer owns can stay claimed on the receiver,
and the Pi is then locked out for an unbounded time. That directly violates a hard requirement:
the boat's Pi gets shut down whenever nobody is aboard.

**The fix is the transport, not the retry logic.** No amount of Pi-side code helps, because the
damage is done after the Pi is already dead. UDP datagram mode is connectionless: no session to
orphan, no single-client slot. `boat_server.py` runs `nmea_udp_broadcast()` *and*
`nmea_tcp_broadcast()` simultaneously — the XPort speaks one protocol at a time, so only one can
ever deliver, and a reverted config keeps working with no redeploy.

**The receiver was switched to UDP broadcast on 2026-09-14 and that is what the boat runs on.**
Verified: rebooting the Pi now restores the feed in ~12 seconds unattended, where the same reboot
previously locked the receiver for 20+ minutes and needed a physical power-cycle. Settings and the
revert procedure: [nmea-hardware.md](nmea-hardware.md). Two XPort settings caused the lockout —
`Hard Disconnect: No` and `Inactivity Timeout: 0:0` — so nothing ever reaped a dead session; if you
ever revert to TCP, set the inactivity timeout.

Consequence to keep in mind: with the receiver in UDP mode the TCP client fails **forever by
design**. Its retry therefore backs off (`retry_delay()`, 5s → 60s) and logs only when the backoff
step changes. A fixed 5s retry would put ~17k lines a day into `startup.log`, which shares a
directory with the race recordings and has no rotation (`P11`, `P34`).

Six things that are easy to get wrong here (the first five shipped as bugs in the first draft):

- **A datagram is not a line.** One packet may carry several sentences or split one across two, so
  a remainder is carried between packets — **per source address**, or two senders splice into each
  other. Bound only the *remainder*, after splitting: bounding the whole buffer discards the
  complete sentences in front of it and resyncs mid-sentence, manufacturing the very splice you
  are trying to avoid.
- **Lossy framing means AIS must be checksum-validated.** `nmea-parser.js` used to return `!`
  sentences unvalidated, which was safe only because TCP framing made splices impossible. Over UDP
  one dropped datagram yields a syntactically perfect AIVDM carrying garbage, which decodes to a
  vessel with an arbitrary MMSI at an arbitrary position — on the map, the radar, in CPA/TCPA, and
  permanently in the race log.
- **An open UDP listener on the boat LAN is not a neutral default.** Position and AIS data steer a
  boat. Accept only from `--tcp-host`, **resolved to literal IPs** — a hostname compared against a
  datagram's dotted-quad source matches nothing and silently discards the entire feed. Count
  rejections into `/api/health`: "refusing every datagram" and "receiver is silent" otherwise read
  identically, which is the `P39` failure all over again.
- **Shed the oldest line, never the newest.** A full queue of stale positions walks own-ship
  through a 40-second-old track while health shows lines flowing and `last_line_age_s` near zero.
- **No `SO_REUSEADDR` on the UDP socket.** UDP has no `TIME_WAIT`, so it buys nothing; on Linux it
  lets a second process bind the same port, after which each datagram reaches only one of them and
  both report "listening". A hard `EADDRINUSE` is the better outcome.
- **Broadcast to a dual-homed Pi arrives once per interface.** Wired and WiFi are both on the boat
  LAN, so from the UDP switch ~49% of logged sentences were doubled (found 2026-09-30). Keep the
  first copy of each datagram and drop the *other interface's* copy within 0.5 s, one-for-one, per
  source. Two tempting fixes are both wrong: a text dedupe deletes real readings (a steady heading
  repeats exactly at 20 Hz), and sticking to one interface — the first draft — throws away each
  link's cover for the other's losses, so one cable blip left the feed on WiFi dropping ~3% for
  good. The listener reads its own socket because asyncio's datagram transport discards the
  interface.

Finally, the TCP path must **close its socket before reconnecting**. `asyncio.open_connection`
returns a writer; discarding it leaves the old socket ESTABLISHED because the event loop still
holds the transport, so after a 30-second read timeout the Pi reconnects while its own previous
session is still open and is refused by its own receiver — this lockout with no power cut
involved.

---

## Unversioned static URLs with no Cache-Control ship a deploy that never arrives [P41]

**`ENFORCED`** — `tests/test_boat_server.py` asserts `revalidate_static` sets `no-cache` on
`.html/.js/.css`, leaves tiles and images cacheable, and never downgrades a handler's own
`no-store`. Verified by mutation: removing the header fails four assertions.

On 2026-09-14 the Replay button "did nothing" on the Pi. Everything checked out — the Pi was
serving the current `app.js` (verified by SHA), `/api/logs` returned 18 recordings, and a *fresh*
headless browser drove the whole flow correctly. Chrome was running an `app.js` from before the
replay feature existed. `Cmd+Shift+R` fixed it instantly.

`static/index.html` loads every module with an **unversioned** URL (`js/app.js`, not
`js/app.<hash>.js`), and aiohttp's `add_static` sets only `ETag` and `Last-Modified`. **With no
`Cache-Control` at all, a browser applies heuristic caching** — it may reuse its stored copy
without revalidating, for an interval it chooses. So the Pi had the new code and the browser ran
the old one, with nothing in the console to say so.

`revalidate_static` now sets `Cache-Control: no-cache` on `.html`, `.js`, `.css`, `.webmanifest`,
`.json`, and on `/` and `/hub`. `no-cache` still *stores* the file — it forces an ETag
revalidation, which is a 304 on the boat LAN. **Chart tiles and images are deliberately excluded**:
they are large, effectively immutable, and must stay cacheable for offline use.

Two things follow from this:

- When a UI change "isn't there", check what the *browser* is running before you check the server.
  CLAUDE.md's browser rule says this already; this is the failure it was written for.
- `APP_BUILD` in `static/js/app.js` is a **hand-edited** constant and has been stale for dozens of
  commits, so the hash in the status bar cannot be used to tell what is deployed. Either wire it to
  the real commit at deploy time or delete it — a version indicator that lies is worse than none.

Same family: `loadScript()` in `index.html` used to swallow `onerror` and resolve, so a module that
failed to load produced an app where the dependent feature silently did nothing. Failures now log
and are recorded in `window.__bootFailures`.

---

## The Pi's clock invents log filenames, and nothing looks wrong [P42]

**`ENFORCED`** — `tests/test_log_clock.py` pins the GPS-derived log clock: two-reading adoption,
checksum and fix-status rejection, rotation on a clock step, and the `_noclock` marker. Verified by
mutation with seven deliberate bugs.

On 2026-09-23 a recording named `nmea_2026-09-17_080000.txt` — read as 08:00 Thursday — turned out
to hold 09:52 **Saturday the 19th**. A survey of the archive found **52 of 76 files mis-stamped**,
by between 6 minutes and **115 hours**.

The mechanism is `P33`'s, with a worse consequence. The Pi has no RTC. At sea there is no internet,
so NTP never runs and `fake-hwclock` restores whatever time the Pi had at its last shutdown — the
clock is then behind by however long it was powered off, and the deficit **accumulates across
boots**. Observed offsets climbed 6.6h → 18.4h → 26.9h → 35.1h → 49.9h → 65.6h → 115.3h.

**Why nobody noticed for ten days: the filename and the line prefixes agree with each other.** Both
come from `datetime.now()`, so an internally consistent file carries a completely invented date.
Every cross-check inside the log passes. The only ground truth is the GPS time in `$..RMC`, straight
off the satellites — `$GPGGA` will not do, it carries time but no date, and this bus has no `$ZDA`.

Three things this broke:

- Finding a race by filename. The whole point of the naming convention.
- The playback clock, which reads the line prefixes.
- **Playback's auto-advance gap check**, which compares filename times to decide whether two
  recordings are contiguous. Across a clock jump it reads a 2-day gap as 14 minutes and cheerfully
  chains them. The guard was defeated by its input, not by its logic.

`nmea_capture.py` now keeps its own clock: `observe_gps_time()` derives an offset from
checksum-validated, valid-fix RMCs, requires **two agreeing readings** before adopting one (a single
corrupt sentence must not redate a recording), and `ts()`/`make_filename()` read `clock_now()`
rather than the system clock. An offset change **rotates the file** — one file must never hold two
clocks, or replay sees time run backwards. With no fix yet, logging continues but the filename gets
`_noclock`, the header says the times are unverified, and the `:8081` status page goes red.

`tools/fix_log_times.py` repairs the existing archive: it measures the offset per file, splits where
the clock stepped mid-recording, shifts every prefix and renames to GPS truth. It never modifies its
input (`P34`) and never guesses — a file with no fix goes to `no-gps/` unresolved. Verified on the
real archive: 21.8 M lines in, 21.8 M out, worst residual drift 0.000 s.

`pi/ais-set-clock.sh` plus `--set-system-clock` optionally steps the *system* clock too, fixing what
the offset cannot reach (file mtimes, `boat_server.py`'s own log lines, `/api/logs` ordering). It is
off by default and needs a one-time sudoers entry; the logs are correct without it.

**Do not "simplify" this back to `datetime.now()`.** And note the corrected filenames land at odd
minutes past the hour (`..._095204`) because the original rotation boundaries were aligned to the
wrong clock. That is truthful, not a new bug.

The permanent fix is hardware: a DS3231 RTC on the I²C header, so the Pi boots knowing the time
with neither GPS nor internet.

---

## An untracked file in sw.js's ASSETS destroys ALL offline capability [P43]

**`ENFORCED`** — `tests/test_invariants.mjs` asserts every relative path in `ASSETS` both exists on
disk **and is tracked in git**. Verified by mutation: re-adding the untracked entry fails two
assertions.

`install` is `caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS))`. **`cache.addAll()` rejects as a
unit.** One 404 and the promise rejects, `waitUntil` rejects, the Service Worker never activates —
so the app shell, `DATA_CACHE` and `TILE_CACHE` are *all* gone. Not the one missing asset: all of
`docs/offline-cache.md`.

It is invisible while online. Everything renders normally from the network; the loss is discovered
offshore.

On 2026-09-24 a generated seed file (`static/vessel_names.json`) was added to `ASSETS` while still
untracked in git. A deploy is a fresh checkout, so Pages would have served a 404 for it to every
client. Worse, the *source* file `static/js/vessel-names.js` was untracked too — two instances of
the same mistake in one change, and the second was found only because the new assertion existed.

Two rules follow:

- **On disk is not enough.** A local check passes for an untracked file; the deploy checkout does
  not have it. Assert `git ls-files --error-unmatch`, not just readability.
- **Never put a generated artifact in an atomic precache.** Source files are always present in a
  checkout; build outputs are exactly the class that can go missing. `vessel_names.json` is now
  omitted from `ASSETS` and lands in `CACHE_NAME` through the network-first fallthrough instead, so
  its absence costs vessel names and nothing else.

Five zero-context review agents found this. The assertion finds it in 0.2 seconds. Prefer the
assertion — that is the whole argument for the smoke-prepass model.

## The Service Worker served hours-old gauge readings as live, and inverted the verdict [P44]

**`ENFORCED`** — `tests/test_invariants.mjs` calls `sw.js`'s real fetch handler after an offline
download and asserts a `water_level` request goes to the network; it also fails if `data-loader.js`
requests a NOAA product that `isCacheFirstSafe()` has no decided answer for.
`tests/test_staleness.mjs` asserts `compareGaugeToPrediction()` compares at the reading's own time,
marks readings over 30 minutes old (or over 5 minutes in the future) as not fresh, and that
`flowConfidenceVerdict()` lets only fresh readings vote and never returns "nothing";
`fetchWaterLevels()` keeps the last reading on a failed refresh. `test_invariants.mjs` also asserts
`updateFlowConfidence()` renders that verdict instead of computing its own. Verified by mutation:
host-only cache-first, a denylist, comparing against now, no age check, stale readings voting,
future timestamps, a blank legend, and recomputing in `app.js` each fail.

On 2026-11-24, during a king tide with heavy rain, the flow legend said "🔴 Low confidence (avg
Δ1.8ft lower) — water much lower, expect weaker currents & later slack". The gauges were
0.5–1.2 ft **higher** than predicted. A crew acting on it would expect the opposite of what the
water was doing.

Two decisions a week apart, each reasonable alone:

1. **2026-04-19** — `sw.js` began caching env-API responses, and after an offline download served
   them **cache-first, matched by host**. Every NOAA request then was a *prediction*, which is fixed
   for its URL, so this was safe.
2. **2026-04-26** — real-time water levels were added on the **same host**, as `date=latest`. That
   URL never changes while its answer changes every 6 minutes. It inherited cache-first, so a page
   reopened hours later got the reading from its last visit. The confidence check then compared
   that reading with the prediction for **now**, never with the prediction at the reading's own
   time. It stored `obs_time` and never used it. On a rising tide an old reading always looks low.

A reading ~3 h old reproduces the reported −1.8 ft against live NOAA data.

Why nothing caught it: the Pi got the right rule (10-min TTL, a 24 h stale ceiling, "a stale
real-time gauge reading is worse than none") and the browser did not. The 5-file checklist said
"`sw.js` — if it should work offline", so a layer meant to be online-only skipped it. But `sw.js`
matches by host and catches the request anyway. Local dev and the Pi run no Service Worker, so it
appeared only on GitHub Pages, after a download, hours later, on a moving tide.

Rules:

- **`sw.js` cache-first is an allowlist of requests whose answer is fixed per URL**
  (`isCacheFirstSafe()`), never a host match. Anything unlisted is network-first, so a new
  real-time endpoint fails visibly offline instead of serving an old answer as live.
- **Compare a reading with the prediction at the reading's own time, and check its age.** A reading
  past `WATER_LEVEL_MAX_AGE_MS`, or stamped ahead of the device clock, gives no verdict. The legend
  then says *why* the gauge check is unavailable (stale, no readings, device clock, no prediction
  covering the reading time); it never goes blank, and the popup shows the prediction the
  difference was taken against.
- **The verdict lives in `data-loader.js` (`flowConfidenceVerdict()`), where it is tested.**
  `app.js` only renders it. The original inversion was in untested legend code.
- **A new layer on a host `sw.js` already handles must check what `sw.js` does to its URL**, even if
  the layer is not meant to work offline.

The Pi side still uses a denylist: `_ttl_for_noaa()` gives any unknown NOAA product the 6 h
prediction TTL. Harmless today, the same trap for the next real-time product.

## A Service Worker on localhost ran old code after every edit, and re-installed itself [P45]

**`ENFORCED`** — `tests/test_invariants.mjs` asserts `index.html` skips `register('sw.js')` on
localhost unless the URL has `?sw=1`. Verified by mutation: dropping the check fails it.

Browsers allow Service Workers on HTTPS **and on `localhost`**, and `index.html` registered one
wherever it could. So local dev had one, while the Pi (plain HTTP) did not. Locally `APP_BUILD` is
always `'dev'`, so `CACHE_NAME` never rotates the way it does per deploy on Pages.

On 2026-11-24 a local check of a new `aisstream.js` function ran the old file: the function was
undefined in the page, with the new file on disk. After the fix, removing the installed worker took
three tries. Each time the page that loaded was the **old** `index.html`, which registered the
worker again. `python3 -m http.server` sends no `Cache-Control`, so Chrome's HTTP cache reused old
files by heuristic freshness (the `P41` mechanism, on the dev server). Only unregistering, deleting
the caches **and** refetching `index.html` with `cache: 'reload'` broke the loop.

Rules:

- **No Service Worker in local dev by default.** `?sw=1` opts in, for testing offline behaviour.
  Without it, the page unregisters any worker and deletes the `ais-*` caches.
- **A guard in a cached page cannot remove the cache that hides it.** A browser that already has
  the old worker needs one manual "Clear site data". Expect this whenever a fix ships in the file the
  cache is serving.
- When a local check shows old behaviour, first confirm the page is running the edited file
  (`typeof newFunction`, or the page source), before you debug the code.

## AR Quick Look drew the boats with masts and booms but no sails [P46]

Documentation-only. The check is the `two_sided()` call in `tools/make_ar.py`.

The first AR race dioramas (2026-12-13) opened on an iPhone with hulls, masts and booms, but no
mainsail, jib or spinnaker on any boat. Each sail is a single sheet of triangles. `make_ar.py` set USD's
`doubleSided = true` on them, and AR Quick Look ignores that: it draws a triangle from its front only.
Closed solids (hull, boxes, the bridge's tubes) always show a front, so nothing else gave it away. The
pre-ship check missed it because the Python preview renderer drew both sides.

Rules:

- **Anything that is a single surface in a USDZ for Quick Look gets real back faces**: the triangles
  again with the winding reversed and the normals negated (`two_sided()`). `doubleSided` is not enough.
- **Check a diorama in Quick Look itself** (on a phone or with Reality Composer) before calling it
  done. A renderer of your own proves the geometry, not what Quick Look shows.

## Two Pages deploys in a row: the second was refused, and the site kept the old race files [P47]

Documentation-only. The guards are the `live` branch with `tools/publish.sh` (below), and the retried
"Deploy to GitHub Pages" steps in `deploy.yml`.

On 2026-12-13 a push of new race files (69afdb8) and the AR workflow's own commit right after it
(ef3a183) both failed to deploy, and so did two reruns: "Deployment request failed ... due to in
progress deployment. Please cancel cae1c70 first". The `pages-deploy` concurrency group had queued
them correctly, and the deployments API already showed cae1c70's deployment as `success`, but Pages
itself still counted it in progress for several minutes (that day a single deploy step also took 5
minutes instead of 30 s). Nothing retried a refused deploy, so the live site would have stayed on the
older race files until the next push.

Rules:

- **Retry `deploy-pages` after a refusal** (`deploy.yml` tries three times: at once, after 2 min,
  after 5 more). Waiting on the deployments API is no use: it reads success while Pages still refuses.
- **By hand: `gh run rerun <id>` a few minutes later.** Nothing is wrong with the build itself.

It happened again the same day (46f5182, the teak deck and the sun): that push started a deploy, its
AR build committed new dioramas a minute later and dispatched a second deploy, which replaced the first
in the queue, and Pages refused the second one's first attempt because the deploy before them was
still finishing. The site sat on the older version for over 10 minutes, while more pushes were waiting.
The retry only recovers from a clash. Since 2026-12-13, as in the BOE flight tracker, pushes don't publish:

- **GitHub Pages serves the `live` branch.** A push to `main` runs the tests and nothing else. Every
  deploy runs on `main`'s ref (so the `github-pages` environment only sees `main`) and checks `live` out.
- **Publish only when the owner says go, with `tools/publish.sh`.** It runs `tools/wait_for_deploys.sh`
  (no deploy or AR build queued or running, then a minute for Pages to let go of the last deployment),
  fast-forwards `live` to `origin/main`, and starts one deploy. A batch of commits goes live together.
- **Never push `live` or start a deploy by hand**, and don't publish past a running deploy.
- **The data jobs still deploy** (`ndbc.yml` every ~10 min, `sfbofs.yml`, `hycom.yml`): fresh data on
  `live`'s code. `ar.yml` no longer dispatches a deploy: its dioramas land on `main` and go live with the
  next publish, which waits for a running AR build first.
- **Push to `main` in batches, after `tools/wait_for_deploys.sh`**, so the AR builds don't pile up.

## A table edit without a rebuild of typon.glb leaves the crew and boom off the body [P48]

Enforced: `tests/test_boat_model.mjs`. Two checks: "typon.glb was built from the current TYPON_LINES" (the
file records the SHA-1 of `boat_lines.mjs`'s output in its scene's extras, so any table edit fails), and "anchor
... in typon.glb, within 1 cm of typonAnchors()" (says which attachment point drifted).

Typon's body on the 3D page is a file, `static/models/typon.glb`, built by Blender (`tools/build_boat.py`) from
`TYPON_LINES` in `sailboat3d.js`. The moving parts (boom, sheets, crew, flag) are code, placed from the same
tables at run time by `typonAnchors()`. Edit a table and the code moves at once, but the body stays where the last
build put it: the crew sit in the air, the boom floats off the mast, and nothing errors. CI has no Blender, so it
cannot rebuild for you.

Rules:

- **After any edit to `TYPON_LINES`, run `blender -b --python-exit-code 1 -P tools/build_boat.py` and commit `typon.glb`
  with it.** Without `--python-exit-code 1` Blender exits 0 even when the script fails.
- Mutation-checked: `BAS` 1.55 -> 1.60 without a rebuild fails the fingerprint and `anchor gooseneck`;
  `sheet.GX` 0.2 -> 0.4 (the genoa track, no anchor) fails the fingerprint. The anchor check alone missed that
  one, and edits to `LEAD`, the winch row and `KB` (found in review, 2026-12-14).

## A deck edge measured point by point waved in at the quarter [P49]

Enforced: `tests/test_boat_model.mjs` ("HB is one convex curve").

`HB`, the deck's half-breadth, was a straight line between points measured off the drawings. Aft of the widest beam
its slope went -0.27, then -0.20, then -0.32 per metre: one point sat 6 cm inboard of a fair curve, and seen from
above the side bulged out, in and out again (the owner, 2026-12-14). Nothing failed; it only looked wrong.

Rules:

- **Keep `HB` convex: its slope may only fall from stem to stern.** After measuring new points, fit the nearest
  convex curve to them and write it back densely (every 0.25 m, as now), rather than pasting the points in.
- The same holds for any table drawn as a line seen from outside (`S` the sheer, `TW` the trunk), though only
  `HB` is tested.

## A replay's sail shake fired at the helm and contradicted the guidance [P51]

Doc-only (the luff rule itself is held by `SailingTests.testJibLuffsOnlyUnder25Apparent`).

The 3D replay shakes the genoa as it crosses the centreline in a tack: harder the nearer its angle is to 0, from
under 10°. In Take Helm the jib never crosses (the model flips its side at once) and the trim is the player's, with
an 8° minimum. Sheeted in to 8°, the genoa shook all the time while the panel said POINT HIGHER (the owner,
2026-12-21): the picture said "too high", the guidance said "too low", and the player could not tell which to trust.

Rules:

- **At the helm, only the sailing model's luff moves the sails** (`Sailing.luff`: eased past its trim, or pinching
  under 25° apparent). Replay-only cues keyed on a logged angle stay off for the boat you drive (`RaceScene`,
  `crossing`).
- A visual cue and the guidance must come from the same numbers; if one is an estimate for the replay, gate it
  off where the other is live.

## App code written where it can't be compiled broke the Vision Pro build [P52]

Doc-only.

`ReplayCore` is a Foundation-only package, so its tests run anywhere (`swift test`, Linux too), but the app target
(`visionos/TyponReplay/`, SwiftUI and RealityKit) only compiles in Xcode on a Mac. Two app edits made where it could
not be built reached `main` uncompiled: a `@State` moved out of the view that used it (`soundOn`), and
`m.specular = 1` where RealityKit wants its own type. Every test was green and the app did not build; found on
2026-12-21 only because a Simulator check was run.

Rules:

- **After any change to `visionos/TyponReplay/`, build the app on a Mac before pushing:**
  `cd visionos && xcodebuild -project TyponReplay.xcodeproj -scheme TyponReplay -destination 'generic/platform=visionOS Simulator' build`.
  Green `ReplayCore` tests say nothing about the app target.
- A session that cannot build it (cloud, Linux) says so in its commit message, so the next Mac session builds first.

## Hunyuan3D 2.1 ran out of memory on the Mac at step 9 of 30, every time [P53]

Doc-only.

On Apple's graphics chip (MPS, PyTorch 2.11), `index_add_` keeps about 1 GB of driver memory each time it is called
with a new number of rows, and `torch.mps.empty_cache()` does not give it back. Hunyuan3D 2.1's six
mixture-of-experts blocks (ComfyUI's `MoEBlock.moe_infer`) call it once per expert with a different row count every
step: about 6 GB lost per step, "MPS backend out of memory" at step 9 or 10 of 30 on a 48 GB M4 Max, while
PyTorch's own data stayed at 5.7 GB. Found 2026-12-21 after three failed runs; switching attention code and turning
off every custom node changed nothing. Measured per block: only blocks 15 to 20, the MoE ones, grew.

Rules:

- **Keep `tools/asset-gen/typon_mac_moe_fix.py`** (installed into ComfyUI by `setup_mac.sh`). It swaps in
  `index_put_(..., accumulate=True)`: the same output to the last bit, memory flat for 30 steps. It turns itself off
  when ComfyUI's code no longer uses `index_add_`, so it needs no removal after an upstream fix.
- `--disable-all-custom-nodes` also disables this fix. Don't diagnose memory with that flag on.

## ComfyUI's Hunyuan meshes have folded triangles, so Blender can't reduce them [P54]

Doc-only.

ComfyUI 0.37's "surface net" (`voxel_to_mesh_surfnet`) builds a square for every four neighbouring cells near the
surface, not only where the surface crosses, so its meshes carry inner and folded triangles: a real figure had
289,000 of 587,000 edges shared by three or four triangles. Blender's decimate will not collapse those edges and
stops at once: `glb_to_usdz.py` asked for 5,000 triangles and got stuck at 513,626. Even a perfect test buoy had
174 such edges.

Rules:

- **Keep the voxel remesh in `glb_to_usdz.py` (`rebuild`)**, which runs when any edge has more than two triangles.
  Don't "speed it up" by reducing first; the reducer is what fails.
- A stand-in mesh is not a test of this script: it passed on Linux with clean shapes and failed on its first
  real Hunyuan output.

## A forecast's URL stays the same while its answer changes: ask the file which hour it is [P55]

A phone showed "SFBOFS model run is 20h old" and "Wind TOO OLD, 11 h" on 2026-12-25 while the site served a 9 h old
run and Open-Meteo a fresh one. After an offline download `sw.js` answered `/data/*.json` and the Open-Meteo forecast
from its cache first. The page then believed that copy for 60 s (tide) or 30 min (wind), and the Race tab for an hour.

The worse half was silent. `hour_09.json` means "9 h after the run", and Open-Meteo's hour 0 means "when I was asked".
The page worked out the file number from one run and could be handed a file of another, so it drew **the tide or wind
of the wrong hour as now**, and each old file set the known run back again.

Rules:

- **`networkOrCopy()` in `sw.js`** serves both: the network for 3 s, then the copy, then a message when the network
  lands. `isCacheFirstSafe()` must not list the Open-Meteo forecast.
- **`_sfbofsGrid()` returns a grid only when the file's own `model_run` and number give the hour asked for**; it carries
  that hour in `_t`. The known run only moves forward. Wind hours count from the answer's own `current.time`.
- **A download uses `{ cache: 'reload' }`**, which the Service Worker answers from the network or with a 503. A copy
  already on the device had counted as downloaded.
- **Race the whole body, not `fetch()`**, which resolves at the headers: on a weak link the first bytes win the 3 s and the
  rest takes a minute. Tell the page only after the cache holds the new bytes.
- The router, the map and the Race tab index tide and wind by **clock hour** (`getWindGridAt`, `_t`); `_pastEnd` grids are
  the run's last hour under a later time, so nothing draws or routes with them.
- A layer with no data for the hour asked is wiped, not left showing the last one.
- A refresh message makes the page fetch again. Send it only when a copy was served and the bytes differ, or it loops.

Guarded by `test_staleness.mjs` (files of two runs, an old wind) and `test_invariants.mjs` (the real `fetch` handler).

## The free weather service refuses a phone, and the plan has no wind [P56]

Planning a race at home showed "enter the wind to plan with", no tide colours and no track. Two causes. Open-Meteo's free
tier counts each of our 176 points against a daily limit per internet address, and phones on one network share an address:
it answered 429 on the first request of the day. And the plan asked for the wind only after 18 tide files, one by one.

- **`static/data/wind/grid.json` comes first**: NOAA's HRRR (3 km), made hourly by `.github/scripts/fetch_wind.py` in
  `sfbofs.yml` (one job, so two do not overwrite each other's `env-data` cache). `_fetchWindGridFromAPI()` asks Open-Meteo
  only when that file is missing, 3 h old or from a model run over 6 h old, and keeps whichever was made last.
- The age is the **model run's** (`runs`, `model_run`), never the hour the file was written: a job that finds no new run
  rewrites the file with old wind and a new time. `current.time` only says which hour the first one is.
- Limit the whole body, not the headers (`_fetchJsonWithTimeout`), or a stalled file keeps the reserve from being asked.
- HRRR's u and v lie along its own grid, 15 deg off true here. Unturned, the wind is 15 deg wrong and looks fine: checked
  over 339 places against NOAA's global model (4 deg apart as made, 21 unturned).
- The file holds 48 hours or fewer: an hour it lacks is no wind (`null`), never 0 kn.
- Never ask the user for what the app can fetch. Say what is loading, what failed, and that it is trying again.

Guarded by `test_wind_forecast.py` and `test_staleness.mjs` (our file first, Open-Meteo in reserve).

## The plan downloaded tide files the device already had [P57]

The app saves the next 48 h of tide after opening, then the race plan and the next page load downloaded the same files again.

- `meta.json` (300 bytes, from the network, once a minute) says which run the site has. A saved file whose own `model_run`
  is that run is used without asking: an hour of a run never changes. Any other file, or no answer, goes the P55 way.
- A saved wind file under an hour old is used as it is. A download (`{ cache: 'reload' }`) always asks.
- Never skip the comparison: a saved file of an older run is a wrong tide that looks live.

Guarded by `test_staleness.mjs`.

## GitHub's timer drops the hourly forecast job [P59]

`sfbofs.yml` is set to run hourly, but on 26 Dec 2026 its scheduled runs came up to 5 h apart, and the app rightly called the wind too
old. GitHub delays or drops scheduled runs. A run started by another run (`workflow_dispatch` with the job's own token) begins at once.

- **`forecast-clock.yml`** waits 30 min by the wait timer of the environment `forecast-clock` (no machine runs meanwhile), starts the one
  forecast job that is due, then the next clock. Its own `schedule` only restarts a broken chain.
- **It must not run away.** Without the timer (Settings > Environments) a run would start the next at once, for ever, so one that did not
  wait starts none; nor does one that sees another waiting. Then the forecasts are as before, on GitHub's timer.
- Never start `sfbofs.yml` and `ndbc.yml` together: they share one cache and the last to save wins (P32).

Guarded by `tests/test_forecast_clock.py`, with a simulated day.

## Adding a pitfall

Writeup goes here under a new `## <one-line title> [Pnn]` heading with the next unused number.
[CLAUDE.md](../CLAUDE.md#critical-pitfalls--do-not-re-investigate) gets **at most one ~15-word
line** ending in that ID, filed under the "Touching …" group for the code area it traps. If a group
passes ~15 lines, merge overlapping entries rather than letting the index grow without bound.

State the cost. "X is wrong, do Y" is a rule; "X shipped a three-week silent outage, because Z" is
a reason someone won't undo it.

## The 3D sea came out in grey patches on a phone while it was loading [P62]

On 29 Dec 2026 an iPhone showed the replay's sea torn by flat grey: the map's own water, drawn through the troughs of ours, which are 2 cm above
it. It cleared once all had loaded. What moved the flat water was not found (the terrain there is 0 at every zoom; holding tiles back does not do
it), but 35 cm of false height gives the same picture. In the same session the numbers under the view took 2 lines, then 3: each change
resized the view and its buffers, and playback stuttered.

- `DEPTH_LIFT` (sea3d.js): for the depth test alone the sea counts as 0.6 m higher, along the line of sight. The shore still hides it.
- `#read` only grows (`readRoom`, replay3d.html), and its texts are changed in place, not rebuilt every frame.

Guarded by `test_sea.mjs`.

## A green light that meant "connected", and a time limit that ended at the headers [P61]

On 28 Dec 2026 the website showed a green AIS dot and no ships. AISstream.io still accepted our key and our area but had nothing for the
Bay (0 ships in 55 s, 1,666 in Europe), and closed for good three days later. The note that should have said so was drawn under another one.
Open Waters, the free successor, had 288 fresh ships in the Bay, all but 5 from AISHub, which left it on 1 Jan 2027. So: no ships on the
website, and the page says so.

The same day the offline download could hang for ever: `_fetchWithTimeout` stopped its clock at the headers, and a link that dies in the
body never ends. It is gone; `_fetchJsonWithTimeout` ends when
nothing arrives for its time. (A limit on the whole file was tried first: the review measured 0 of 49 hours at 30 kbit/s where the old code got
them all, and a route planned with no tide that said "Route computed". The planner now fetches four at a time and names the hours without tide.)

- `shipsStatus` (app.js): green only while other ships are being heard; grey is a recording; red is the boat's feed gone.
- Say it once: the website has only "NMEA: Off" in the menu bar; the light and the note on the map are for the boat, where it is a fault.
- The Pi still sends `useCloudAIS: false`: a phone with an old copy of the page would otherwise dial the closed service.

Guarded by `test_invariants.mjs` (Ships) and `test_download.mjs`.

## A new test on main stopped the website's hourly forecasts [P60]

`deploy.yml` always runs as `main` has it, but tests what it checks out, and for the hourly data deploys that is `live`. On 27 Dec 2026 the
step for `test_forecast_clock.py` was pushed to `main` and not yet published, so `live` had no such file: every data deploy failed for two
hours (21:29 to 23:16 UTC) and the site's forecasts stood still, with nobody told.

- The `test` job names no file: it runs every `tests/test_*` in the checkout (all but `test_route.mjs`, which needs the network), and
  compiles every tracked `.py` and `.sh`. A new test needs no step.
- After any push that touches `deploy.yml` without a publish, watch the next `repository_dispatch` run.

Guarded by `test_invariants.mjs` (P22 section).

## The forecast wind went straight into the polar [P58]

The plan of 27 Dec 2026 sailed 3 kn of forecast wind as 3 kn in up to 2.6 kn of tide. A forecast, a shore station and a typed wind are
over the **ground**; the polar and our instruments' true wind are over the **water**. The plan stalled for an hour where she would have sailed.

- A wind for `nav-engine.js` that came from a forecast, a station or a hand goes through `E.waterWind` (ground, tide), once:
  `prestart`, and `plan` with `st.backup`. Our instruments' wind does not: it is over the water already.
- The race benchmark does the same with the logged wind, or it would judge the router by the wrong wind.

Guarded by `test_nav.mjs` (7e3).

## [P63] The plan's words were tested for words, not for truth

**Symptom (2 Jan 2027).** "The hard part: the beat to Duxbury Reef, 125 min, 1.7 kn of tide behind us." The owner's first look at it found it.

**Cause.** The hard leg was mostly the longest one, whatever the tide did. Around it: one spot with 1.2 kn against us was called the worst of a
leg with the tide behind it; "the worst of it" was said of helping tide; a mean was given when the forecast covered only half of the leg (1.7 said,
0.8 met); the straight line was called shorter where it crosses land; "we keep the spinnaker up" when it was down. The test looked for words, on
one course, and seven briefings had been read for tone, none of them offshore.

**Rule.** A leg is hard only for a reason (tide against us, light wind, a shadow or a turn to hit, a side that costs), and where no leg is, it says
so. A mean needs 90 % of the leg covered. A tide that changes by 0.6 kn or more is told in halves. "Worst" is ten minutes long.
`tests/test_brief.mjs` works every claim out again with its own code. A new sentence in `brief` needs its check there.
