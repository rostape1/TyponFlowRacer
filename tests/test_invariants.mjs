#!/usr/bin/env node
/**
 * Cross-file invariants — the traps that live in the gap between two files.
 *
 * These promote four pitfalls from documentation-only to mechanically enforced.
 * Each one shipped a real bug; see docs/pitfalls.md by ID.
 *
 *   P15  Local tiles exist only at z10-15, and the layers must clamp to that
 *        range or zooming past 15 paints a black canvas. The range lives in
 *        download_offline.py; the clamp lives in app.js. Nothing connected them.
 *   P16  Service Worker quota eviction must never target CACHE_NAME (the app
 *        shell) and must drop the FARTHEST forecast hours from DATA_CACHE, not
 *        the oldest — insertion order is ascending hour, so "oldest" is the
 *        hours being sailed.
 *   P18  Tile host matching must be exact or a true subdomain. A bare
 *        endsWith() also matches evilservices.arcgisonline.com.
 *   P24  The Pi's port drifted across five files; the smoke test defaulted to a
 *        scheme and port the server never used and failed all ten of its checks.
 *   P43  Every relative path in sw.js's ASSETS must exist on disk. install does
 *        cache.addAll(ASSETS), which rejects as a UNIT, so one missing file means
 *        the Service Worker never activates and ALL offline capability is lost —
 *        silently, because everything looks normal while online.
 *   P44  sw.js may serve an env-API request cache-first only if its answer is
 *        fixed for that URL. `date=latest` water levels have one URL and a new
 *        answer every 6 minutes; served cache-first they showed hours-old gauge
 *        readings as live and inverted the flow-confidence verdict.
 *
 * P16, P18 and P44 are functional: sw.js is loaded in a sandbox with a fake Cache API
 * and its real functions are called. P15 and P24 are source assertions, because
 * the thing being checked IS agreement between two files' literals.
 *
 * Run: node tests/test_invariants.mjs      (no network, no deps)
 */

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

let failed = 0;
const ok = (label, cond, detail = '') => {
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); failed++; }
};
const eq = (label, a, b) => ok(label, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const section = (t) => console.log(`${t}:`);

// ─────────────────────────────────────────────────────────────────────────────
// Load sw.js in a sandbox with a fake Cache API.
// ─────────────────────────────────────────────────────────────────────────────

class FakeCache {
  constructor(urls = []) { this.entries = urls.map((url) => ({ url })); }
  async keys() { return this.entries.slice(); }          // insertion order, like the real Cache API
  async delete(key) {
    const i = this.entries.indexOf(key);
    if (i === -1) return false;
    this.entries.splice(i, 1);
    return true;
  }
  async put() { /* not exercised here */ }
  async match() { return undefined; }
  urls() { return this.entries.map((e) => e.url); }
}

function loadSw(caches, fetchImpl = () => {}) {
  const src = read('static/sw.js');
  const listeners = {};
  const self = {
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting() {},
    clients: { claim() {}, async matchAll() { return []; } },
  };
  // Expose the internals under test. sw.js is a classic script, not a module.
  const exportList = [
    'isTileHost', 'isEnvApiHost', 'isCacheFirstSafe', 'evictForQuota', 'evictOldestTiles',
    'evictFarthestForecast', 'CACHE_NAME', 'DATA_CACHE', 'TILE_CACHE', 'TILE_HOSTS',
  ];
  const factory = new Function(
    'self', 'caches', 'Response', 'fetch', 'URL',
    `${src}\n;return {${exportList.join(',')}};`
  );
  const sw = factory(self, caches, class { constructor(body, init) { this.body = body; Object.assign(this, init); this.ok = this.status === undefined || this.status < 300; } clone() { return this; } }, fetchImpl, URL);
  sw.listeners = listeners; sw.self = self;
  return sw;
}

// ─────────────────────────────────────────────────────────────────────────────
section('P18 — tile host matching (functional)');
// ─────────────────────────────────────────────────────────────────────────────
{
  const sw = loadSw({ async open() { return new FakeCache(); } });

  for (const h of sw.TILE_HOSTS) ok(`accepts the exact host ${h}`, sw.isTileHost(h));
  ok('accepts a true subdomain (OSM a./b./c.)', sw.isTileHost('a.tile.openstreetmap.org'));
  ok('accepts a deep subdomain', sw.isTileHost('x.y.services.arcgisonline.com'));

  // The bug: endsWith() alone matched these.
  for (const evil of [
    'evilservices.arcgisonline.com',
    'nottile.openstreetmap.org',
    'services.arcgisonline.com.attacker.test',
    'xcdn.jsdelivr.net',
  ]) ok(`rejects ${evil}`, !sw.isTileHost(evil), 'a bare endsWith() would match this');

  ok('rejects an unrelated host', !sw.isTileHost('example.test'));
  ok('rejects the empty host', !sw.isTileHost(''));

  // Env API hosts are exact-only by design — no subdomain wildcard at all.
  ok('env API accepts its exact host', sw.isEnvApiHost('api.open-meteo.com'));
  ok('env API rejects a subdomain', !sw.isEnvApiHost('evil.api.open-meteo.com'));
  ok('env API rejects a suffix match', !sw.isEnvApiHost('notapi.open-meteo.com'));
}

// ─────────────────────────────────────────────────────────────────────────────
section('P16 — quota eviction never touches the app shell (functional)');
// ─────────────────────────────────────────────────────────────────────────────
{
  // The app shell, in install order: the oldest entries are the ones that matter.
  const shell = new FakeCache([
    'https://x.test/lib/leaflet.js', 'https://x.test/js/app.js',
    'https://x.test/css/style.css', 'https://x.test/manifest.json',
    'https://x.test/js/router.js',
  ]);
  // Data cache in real insertion order: ascending forecast hour.
  const data = new FakeCache([
    ...Array.from({ length: 10 }, (_, i) => `https://x.test/data/sfbofs/hour_${String(i).padStart(2, '0')}.json`),
    'https://x.test/data/meta.json',
    ...Array.from({ length: 10 }, (_, i) => `https://x.test/data/sfbofs/hour_${39 + i}.json`),
  ]);
  const tiles = new FakeCache(Array.from({ length: 20 }, (_, i) => `https://tile.test/${i}.png`));

  const byName = { 'ais-tracker-dev': shell, 'ais-data-v10': data, 'ais-tiles-v2': tiles };
  const sw = loadSw({ async open(name) { return byName[name] || new FakeCache(); } });

  const shellBefore = shell.urls().length;
  const tilesBefore = tiles.urls().length;

  // Quota hit while writing to the APP SHELL cache — the original bug's trigger.
  await sw.evictForQuota(sw.CACHE_NAME);
  eq('app shell is untouched when the shell cache is full', shell.urls().length, shellBefore);
  ok('app shell still has leaflet.js', shell.urls().some((u) => u.endsWith('leaflet.js')));
  ok('app shell still has app.js', shell.urls().some((u) => u.endsWith('app.js')));
  ok('space is freed from the tile cache instead', tiles.urls().length < tilesBefore);

  // Quota hit while writing DATA: tiles are freed AND the farthest hours go.
  const dataBefore = data.urls().length;
  await sw.evictForQuota(sw.DATA_CACHE);
  ok('data cache shrank', data.urls().length < dataBefore);
  const hours = data.urls()
    .map((u) => /hour_(\d+)/.exec(u))
    .filter(Boolean).map((m) => parseInt(m[1], 10));
  ok('hour_00 survived — it is the hour being sailed', hours.includes(0));
  ok('hour_01 survived', hours.includes(1));
  ok('the farthest hour (48) was evicted first', !hours.includes(48));
  ok('meta.json survived (ranks as hour 0, kept last)',
     data.urls().some((u) => u.endsWith('meta.json')));
  eq('app shell STILL untouched after a data eviction', shell.urls().length, shellBefore);
}

// ─────────────────────────────────────────────────────────────────────────────
section('P15 — local tile zoom range agrees with what is downloaded');
// ─────────────────────────────────────────────────────────────────────────────
{
  const appJs = read('static/js/app.js');
  const dl = read('download_offline.py');

  const minZ = Number(/const LOCAL_TILE_MIN_Z = (\d+);/.exec(appJs)?.[1]);
  const maxZ = Number(/const LOCAL_TILE_MAX_Z = (\d+);/.exec(appJs)?.[1]);
  const range = /DEFAULT_ZOOM_RANGE\s*=\s*\((\d+),\s*(\d+)\)/.exec(dl);

  ok('app.js declares LOCAL_TILE_MIN_Z / MAX_Z', Number.isInteger(minZ) && Number.isInteger(maxZ));
  ok('download_offline.py declares DEFAULT_ZOOM_RANGE', !!range);
  eq('min zoom matches what the downloader fetches', minZ, Number(range?.[1]));
  eq('max zoom matches what the downloader fetches', maxZ, Number(range?.[2]));

  // The clamp has to be applied, not merely declared, and "no clamp" has to be
  // what Leaflet means by it. Run Leaflet's real _clampZoom (from the vendored
  // build) against the real _nativeZoomOpts: a regex here once *required*
  // `null`, which Leaflet reads as "clamp to z0" — Dark/Street drew one world tile.
  ok('the clamp is wired into layer options via minNativeZoom/maxNativeZoom',
     /minNativeZoom:\s*LOCAL_TILE_MIN_Z/.test(appJs) && /maxNativeZoom:\s*LOCAL_TILE_MAX_Z/.test(appJs));
  const optsFn = /function _nativeZoomOpts[\s\S]{0,400}?\n}/.exec(appJs)?.[0] || '';
  const clampSrc = /_clampZoom:(function\(\w+\)\{[^}]*\})/.exec(read('static/lib/leaflet.js'))?.[1];
  const noaaZoomSrc = /const NOAA_CDN_ZOOM = (\{[^}]*\});/.exec(appJs)?.[1];
  ok('found _nativeZoomOpts, NOAA_CDN_ZOOM and Leaflet\'s _clampZoom', !!optsFn && !!clampSrc && !!noaaZoomSrc);
  const nativeZoomOpts = new Function('LOCAL_TILE_MIN_Z', 'LOCAL_TILE_MAX_Z',
    `${optsFn}; return _nativeZoomOpts;`)(minZ, maxZ);
  const NOAA = new Function(`return ${noaaZoomSrc}`)();
  const clamp = new Function(`return ${clampSrc}`)();
  const clampWith = (opts, z) => clamp.call({ options: opts }, z);
  eq('CDN mode leaves z13 at z13', clampWith(nativeZoomOpts(false), 13), 13);
  eq('CDN mode leaves z18 at z18', clampWith(nativeZoomOpts(false), 18), 18);
  ok('NOAA_CDN_ZOOM.maxZ is an integer', Number.isInteger(NOAA.maxZ));
  eq('NOAA on the CDN leaves z13 at z13', clampWith(nativeZoomOpts(false, NOAA), 13), 13);
  eq('NOAA on the CDN scales z18 from its deepest tiles', clampWith(nativeZoomOpts(false, NOAA), 18), NOAA.maxZ);
  eq('disk mode scales z17 from the deepest local tiles', clampWith(nativeZoomOpts(true), 17), maxZ);
  for (const [name, o] of [['disk', nativeZoomOpts(true)], ['NOAA disk', nativeZoomOpts(true, NOAA)]]) {
    // Below minNativeZoom Leaflet requests minNativeZoom tiles over 4^(gap)
    // times the viewport; minZoom must cap that gap or the tab freezes.
    ok(`${name}: minZoom stops at most one level below the local tiles`,
       Number.isInteger(o.minZoom) && o.minNativeZoom - o.minZoom <= 1,
       `minZoom=${o.minZoom} minNativeZoom=${o.minNativeZoom}`);
    eq(`${name}: lowest drawn zoom uses the shallowest local tiles`, clampWith(o, o.minZoom), minZ);
  }
  eq('switching back to CDN resets minZoom', nativeZoomOpts(false).minZoom, 0);

  // Every layer has to actually receive the options, at construction and on
  // reconciliation. TileLayer is (url, options): options passed first are dropped.
  eq('all four basemap constructors spread _nativeZoomOpts(_tilesFromDisk…)',
     (appJs.match(/\.\.\._nativeZoomOpts\(_tilesFromDisk[,)]/g) || []).length, 4);
  ok('the NOAA layer gets its CDN limits',
     /\.\.\._nativeZoomOpts\(_tilesFromDisk, NOAA_CDN_ZOOM\)/.test(appJs));
  const reconciler = /_tilesFromDisk = fromDisk;[\s\S]*?\n\}\);/.exec(appJs)?.[0] || '';
  ok('found the config reconciler', reconciler.length > 0);
  ok('the reconciler re-applies _nativeZoomOpts to dark/osm/sea',
     /const nz = _nativeZoomOpts\(fromDisk\);/.test(reconciler) && /Object\.assign\(layer\.options, nz\)/.test(reconciler));
  ok('the reconciler re-applies NOAA\'s limits',
     /Object\.assign\(noaaChartLayer\.options, _nativeZoomOpts\(fromDisk, NOAA_CDN_ZOOM\)\)/.test(reconciler));
  ok('the NOAA layer passes its options as the second argument',
     /new noaaChart\(\s*(['"`]).*?\1\s*,\s*\{/.test(appJs));

  // localhost must NOT be treated as boat mode, or local dev shows a blank map.
  const fromDisk = /function _serveTilesFromDisk\(\)[\s\S]*?\n}/.exec(appJs)?.[0] || '';
  ok('_serveTilesFromDisk exists', fromDisk.length > 0);
  ok('localhost is excluded from disk-tile mode', /localhost/.test(fromDisk));
  ok('127.0.0.1 is excluded', /127\.0\.0\.1/.test(fromDisk));
  ok('github.io is excluded', /github\.io/.test(fromDisk));
  ok('boat mode is decided by APP_CONFIG first', /APP_CONFIG|cfg\.mode/.test(fromDisk));
}

// ─────────────────────────────────────────────────────────────────────────────
section('P24 — the Pi port and scheme agree across every file that names them');
// ─────────────────────────────────────────────────────────────────────────────
{
  const boatServer = read('pi/boat_server.py');
  const startBoat = read('start_boat.sh');
  const startup = read('pi/startup.sh');
  const smoke = read('pi/test_boat_server.sh');
  const capture = read('nmea_capture.py');
  const claude = read('CLAUDE.md');

  const PORT = 8080;

  const argPort = /--port["']?,\s*type=int,\s*default=(\d+)/.exec(boatServer)
               || /"--port"[\s\S]{0,120}?default=(\d+)/.exec(boatServer);
  eq('boat_server.py --port default', Number(argPort?.[1]), PORT);

  eq('start_boat.sh PORT default', Number(/PORT=\$\{PORT:-(\d+)\}/.exec(startBoat)?.[1]), PORT);
  ok('startup.sh does not hardcode a different port than it launches',
     !/localhost:(?!8080)\d{4}/.test(startup), 'found a port literal that is not 8080');

  // The smoke test has to default to a host:port the server actually serves,
  // and must not hardcode https:// — that is what failed all ten checks.
  // Assert on the TARGET default itself, not on "8080 appears somewhere": the
  // header comment also contains the URL, so a loose match passes even when the
  // real default has drifted.
  const target = /TARGET="\$\{1:-([^}"]+)\}"/.exec(smoke)?.[1];
  eq('smoke test TARGET default', target, `http://localhost:${PORT}`);
  ok('smoke test derives the scheme rather than hardcoding https',
     /BASE="\$TARGET"/.test(smoke) && /BASE="http:\/\/\$\{TARGET\}"/.test(smoke),
     'must accept http://, https:// or a bare host:port');
  ok('smoke test header comment agrees with its default',
     new RegExp(`http://localhost:${PORT}`).test(smoke.split('\n').slice(0, 12).join('\n')));

  // nmea_capture talks to the boat server over ws://, and its own status page
  // must not collide with the server's port.
  const wsUrl = /--ws-url[\s\S]{0,200}?default=["'](ws[s]?:\/\/[^"']+)["']/.exec(capture)?.[1] || '';
  ok('nmea_capture --ws-url default is ws:// on 8080', /^ws:\/\/[^/]*:8080\//.test(wsUrl), wsUrl || '(not found)');
  const webPort = Number(/--web-port[\s\S]{0,160}?default=(\d+)/.exec(capture)?.[1]);
  ok('nmea_capture --web-port does not collide with the boat server',
     Number.isInteger(webPort) && webPort !== PORT, `got ${webPort}`);

  // 8443 may only appear as the optional-TLS path, never as a default.
  ok('8443 is not a default anywhere in boat_server.py',
     !/default=8443/.test(boatServer));
  ok('CLAUDE.md ports table claims 8080', /\*\*8080\*\*/.test(claude));
}

// ─────────────────────────────────────────────────────────────────────────────
section('P22 — CI actually gates the code the tests cover');
// ─────────────────────────────────────────────────────────────────────────────
{
  const wf = read('.github/workflows/deploy.yml');

  // Parse the push `paths:` list from raw text — PyYAML/js-yaml both fold the
  // `on:` key to boolean true (YAML 1.1), so a real parse is more trouble here.
  const pathsBlock = /paths:\s*\n((?:\s*-\s*['"][^'"]+['"]\s*\n)+)/.exec(wf)?.[1] || '';
  const paths = [...pathsBlock.matchAll(/-\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);

  ok('deploy.yml declares a push paths filter', paths.length > 0);
  for (const needed of ['static/**', 'tests/**', 'pi/**', 'download_offline.py', 'nmea_*.py']) {
    ok(`CI triggers on ${needed}`, paths.includes(needed),
       `a change to ${needed} would land without CI (paths: ${paths.join(', ')})`);
  }

  // CI runs every test in the checkout, by pattern. A step that names a file breaks each hourly data deploy until the
  // next publish, for deploy.yml is main's while the checkout is `live` (P60).
  ok('CI runs every test there is', /for t in tests\/test_\*\.mjs tests\/test_\*\.py; do/.test(wf) && /\|\| bad=/.test(wf) && /exit 1; }/.test(wf));
  ok('CI leaves out only the network-dependent route test',
     (wf.match(/\*(test_\w+\.mjs|test_\w+\.py)\) continue/g) || []).join() === '*test_route.mjs) continue', 'test_route.mjs needs live SFBOFS + Open-Meteo');
  const testJob = wf.slice(wf.indexOf('  test:'), wf.indexOf('  deploy:\n')).replace(/^\s*#.*$/gm, '');
  const named = (testJob.match(/[\w./-]+\.(?:mjs|py|sh|js)\b/g) || []).filter((f) => !/test_route\.mjs$/.test(f));
  ok('the test job names no file of ours (P60)', named.length === 0, named.join(', '));
  ok('CI byte-compiles the Python', /ls-files -z '\*\.py' \| xargs -0 python3 -m py_compile/.test(wf));
  ok('CI syntax-checks the shell scripts', /ls-files -z '\*\.sh' \| xargs -0 -n1 bash -n/.test(wf));
}

// ─────────────────────────────────────────────────────────────────────────────
// P43 — every precached asset must actually exist.
//
// install() is `caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS))`, and
// addAll rejects as a unit: ONE 404 and the Service Worker never activates, so
// the app shell, DATA_CACHE and TILE_CACHE are all gone. It looks completely
// normal online and is discovered offshore.
//
// This nearly shipped on 2026-09-24: a generated file (vessel_names.json) was
// added to ASSETS while still untracked in git, so the deploy would have served
// a 404 for it to every client. Five review agents found it; this check would
// have found it in 0.2 seconds. Prefer the check.
// ─────────────────────────────────────────────────────────────────────────────
section('sw.js precache manifest (P43)');
{
  const src = read('static/sw.js');
  const block = /const ASSETS\s*=\s*\[([\s\S]*?)\]/.exec(src);
  ok('ASSETS array is parseable', !!block);
  if (block) {
    const paths = [...block[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    ok('ASSETS is non-empty', paths.length > 0, `found ${paths.length}`);
    for (const rel of paths) {
      if (/^(https?:)?\/\//.test(rel)) continue;         // absolute URL, not ours to check
      if (rel === './' || rel === '.') continue;          // the page itself
      let exists = true;
      try { readFileSync(join(ROOT, 'static', rel)); } catch (e) { exists = false; }
      ok(`precached asset exists: ${rel}`, exists,
        'addAll() rejects as a unit — a missing file kills the whole Service Worker');
      // On disk is not enough: the deploy is a fresh checkout, so an UNTRACKED
      // file is a 404 in production while passing every local check. That is
      // exactly how this nearly shipped.
      let tracked = true;
      try {
        execFileSync('git', ['ls-files', '--error-unmatch', `static/${rel}`],
          { cwd: ROOT, stdio: 'ignore' });
      } catch (e) { tracked = false; }
      ok(`precached asset is tracked in git: ${rel}`, tracked,
        'a fresh deploy checkout would 404 this and the Service Worker would never install');
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
section('P44 — real-time env-API answers are never served cache-first');
// ─────────────────────────────────────────────────────────────────────────────
{
  const NOAA = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
  const q = (s) => new URL(`${NOAA}?${s}&datum=MLLW&units=english&time_zone=gmt&format=json`);
  const swPlain = loadSw({ async open() { return new FakeCache(); } });

  // Unit: the classifier is an allowlist, so anything unlisted goes to the network.
  ok('tide predictions are cache-first safe',
    swPlain.isCacheFirstSafe(q('begin_date=20261124&end_date=20261127&station=9414290&product=predictions&interval=6')));
  ok('current predictions are cache-first safe',
    swPlain.isCacheFirstSafe(q('begin_date=20261124&end_date=20261127&station=SFB1201&product=currents_predictions&interval=6')));
  ok('the Open-Meteo forecast is NOT: its hours count from now under one URL (P55)',
    !swPlain.isCacheFirstSafe(new URL('https://api.open-meteo.com/v1/forecast?latitude=37.8&longitude=-122.4')));
  ok('date=latest water level is NOT cache-first safe',
    !swPlain.isCacheFirstSafe(q('date=latest&station=9414290&product=water_level')));
  ok('date=latest is unsafe whatever the product',
    !swPlain.isCacheFirstSafe(q('date=latest&station=9414290&product=predictions')));
  ok('an unlisted NOAA product is NOT cache-first safe (allowlist, not denylist)',
    !swPlain.isCacheFirstSafe(q('date=today&station=9414290&product=air_pressure')));
  ok('a NOAA request with no product is NOT cache-first safe',
    !swPlain.isCacheFirstSafe(q('station=9414290')));

  // Cross-file: every NOAA product data-loader.js requests must have a decided
  // answer here. A new product fails CI until someone says which kind it is.
  const DECIDED = { predictions: true, currents_predictions: true, water_level: false, wind: false };
  const products = [...new Set([...read('static/js/data-loader.js').matchAll(/product=([a-z_]+)/g)].map((m) => m[1]))];
  ok('data-loader.js requests at least the three known products', products.length >= 3, products.join(','));
  for (const p of products) {
    ok(`product=${p} has a decided cache-first answer in this test`, p in DECIDED,
      'classify it in DECIDED and in sw.js isCacheFirstSafe()');
    if (p in DECIDED) eq(`sw.js agrees on product=${p}`,
      swPlain.isCacheFirstSafe(q(`date=today&station=1&product=${p}`)), DECIDED[p]);
  }

  // Functional: the real fetch handler, after an offline download, with an old
  // reading in the cache and the network up. The bug served the cached copy.
  const cachedResp = { tag: 'cached-3h-old', ok: true, clone() { return this; } };
  const netResp = { tag: 'network-now', ok: true, clone() { return this; } };
  const data = new FakeCache();
  data.match = async () => cachedResp;
  const sw = loadSw({ async open() { return data; } }, async () => netResp);
  sw.listeners.message({ data: { type: 'ENV_CACHE_READY' }, ports: [] });

  const respond = async (url) => {
    let p;
    sw.listeners.fetch({ request: { url: url.href }, respondWith(x) { p = x; } });
    return p && (await p);
  };
  const wl = await respond(q('date=latest&station=9414290&product=water_level'));
  eq('water level after offline download comes from the network', wl && wl.tag, 'network-now');
  const pred = await respond(q('begin_date=20261124&end_date=20261127&station=9414290&product=predictions&interval=6'));
  eq('predictions after offline download still come from the cache', pred && pred.tag, 'cached-3h-old');

  // Offline: the cached reading is still served; the app's age check rejects it.
  const swOff = loadSw({ async open() { return data; } }, async () => { throw new TypeError('offline'); });
  swOff.listeners.message({ data: { type: 'ENV_CACHE_READY' }, ports: [] });
  let offP;
  swOff.listeners.fetch({ request: { url: q('date=latest&station=9414290&product=water_level').href }, respondWith(x) { offP = x; } });
  eq('offline, the last water level is the fallback', (await offP).tag, 'cached-3h-old');

  // The legend must render the tested verdict, not recompute one. The original
  // bug lived here: observed_ft - height_ft compared an old reading with NOW.
  const app = read('static/js/app.js');
  const body = (app.match(/function updateFlowConfidence\(\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  ok('updateFlowConfidence() exists', body.length > 0);
  ok('updateFlowConfidence() uses flowConfidenceVerdict()', /flowConfidenceVerdict\(/.test(body));
  ok('updateFlowConfidence() never touches observed_ft / height_ft itself',
    !/observed_ft|height_ft/.test(body), 'compute the verdict in data-loader.js, where it is tested');
  ok('updateFlowConfidence() never blanks the line in real-time mode',
    (body.match(/innerHTML\s*=\s*''/g) || []).length <= 1, 'only the forecast-mode branch may clear it');
}

// ─────────────────────────────────────────────────────────────────────────────
section('Cloud AIS feed — the map says when vessels are not live');
{
  const { aisFeedNotice } = new Function(read('static/js/aisstream.js') + '\n; return { aisFeedNotice };')();
  const now = 10 * 3600000, min = 60000;
  const base = { startedAt: now - 30 * min, newestVesselAt: now - 25 * min, vesselCount: 107, now };

  eq('first 15 s after start: no note (still connecting)',
    aisFeedNotice({ ...base, startedAt: now - 10000, status: null, lastMsgAt: 0 }), null);
  eq('connected and messages flowing: no note',
    aisFeedNotice({ ...base, status: 'connected', lastMsgAt: now - 20000 }), null);
  eq('disconnected with saved vessels: says so, with their age',
    aisFeedNotice({ ...base, status: 'disconnected', lastMsgAt: 0 }),
    'AIS feed not connected — vessel positions are from 25 min ago');
  eq('error status counts as not connected',
    aisFeedNotice({ ...base, status: 'error', lastMsgAt: 0 }),
    'AIS feed not connected — vessel positions are from 25 min ago');
  eq('connected but silent past 2 min: says so',
    aisFeedNotice({ ...base, status: 'connected', lastMsgAt: now - 5 * min }),
    'AIS feed silent for 5 min — vessel positions are from 25 min ago');
  eq('connected, never a message, 30 min in: silent since start',
    aisFeedNotice({ ...base, status: 'connected', lastMsgAt: 0 }),
    'AIS feed silent for 30 min — vessel positions are from 25 min ago');
  eq('no vessels at all: says there is nothing to show',
    aisFeedNotice({ ...base, status: 'disconnected', lastMsgAt: 0, vesselCount: 0, newestVesselAt: 0 }),
    'AIS feed not connected — no vessels to show');
  eq('old history is given in hours',
    aisFeedNotice({ ...base, status: 'disconnected', lastMsgAt: 0, newestVesselAt: now - 3 * 3600000 }),
    'AIS feed not connected — vessel positions are from 3.0 h ago');

  // The button is a list, not a map layer: it must not read as "vessels off",
  // and dragging the map must not close it.
  const app = read('static/js/app.js');
  ok('no "Vessels: OFF/ON" label left in app.js', !/Vessels: (OFF|ON)/.test(app));
  ok('no "Vessels: OFF/ON" label left in index.html', !/Vessels: (OFF|ON)/.test(read('static/index.html')));
  ok("map dragstart does not close the vessel list",
    !/map\.on\('dragstart'[^}]*closeMobileVesselList/.test(app));
  // Local dev must not run a Service Worker by default: APP_BUILD is 'dev' there,
  // so its cache never changes name and edits run as stale code.
  const html = read('static/index.html');
  ok('SW registration is skipped on localhost unless ?sw=1',
    /isLocalDev[\s\S]{0,200}has\('sw'\)[\s\S]{0,80}register\('sw\.js'\)/.test(html));
  ok('index.html has the #ais-feed-banner element', /id="ais-feed-banner"/.test(read('static/index.html')));
}

section('Radar — up is where we point, or it says it is not (functional)');
{
  const V = new Function(read('static/js/radar-view.js') + '\n;return RadarView;')(), now = 1e12, own = { cog: 200, sog: 6, _lastUpdate: now - 30000 };
  const up = (s, o) => { const r = V.orientation(s, o, now, 15); return r.how + ' ' + r.deg; };
  eq('the compass, magnetic made true', up({ heading: 350, headingAt: now - 500 }, own), 'HEAD 5');
  eq('a compass gone quiet: the course over the ground', up({ heading: 350, headingAt: now - 9000 }, own), 'COURSE 200');
  eq('lying still: north, not a random course', up(null, { ...own, sog: 0.3 }), 'NORTH 0');
  eq('an old course: north', up(null, { ...own, _lastUpdate: now - 600000 }), 'NORTH 0');
  ok('north up says there is no heading', /no heading/.test(V.orientation(null, null, now, 15).text));
}

section('P55 — after a download, model files come from the network when it answers (functional)');
{
  // the real Response is a stand-in here: its body is the tag, and arrives `slow` ms after the headers
  const body = (tag, etag, slow = 0) => ({ body: tag, tag, ok: true, headers: { get: (k) => k === 'ETag' ? etag : null }, clone() { return this; }, arrayBuffer: () => new Promise((d) => setTimeout(d, slow, tag)) });
  const old = body('old run', 'a'), told = [], cache = new FakeCache(); cache.match = async () => old;
  const get = async (net, how = 'default', url = 'https://x.test/data/sfbofs/hour_00.json') => {
    let out; const sw = loadSw({ async open() { return cache; } }, net);
    sw.self.clients.matchAll = async () => [{ postMessage: (m) => told.push(m) }];
    sw.listeners.message({ data: { type: 'ENV_CACHE_READY' }, ports: [] });
    sw.listeners.fetch({ request: { url, cache: how }, respondWith: (p) => { out = p; } });
    return out;
  };
  const late = (r, ms) => () => new Promise((d) => setTimeout(d, ms, r)), wait = (ms) => new Promise((d) => setTimeout(d, ms));
  eq('the network answers: the new run, not the copy', (await get(async () => body('new run', 'b'))).body, 'new run');
  eq('no network: the copy', (await get(async () => { throw new Error('offline'); })).tag, 'old run');
  const wind = 'https://api.open-meteo.com/v1/forecast?latitude=37.8&longitude=-122.4';
  eq('wind: the network answers', (await get(async () => body('new wind', null), 'default', wind)).body, 'new wind');
  eq('wind: no network, the copy', (await get(async () => { throw new Error('offline'); }, 'default', wind)).tag, 'old run');
  eq('wind: a download is never the copy', (await get(async () => { throw new Error('offline'); }, 'reload', wind)).status, 503);
  eq('a download is never the copy', (await get(async () => { throw new Error('offline'); }, 'reload')).status, 503);
  eq('nobody was told anything', told.length, 0);
  const [slow, same, drip] = await Promise.all([get(late(body('new run', 'b'), 3200)), get(late(body('same', 'a'), 3200)), get(async () => body('new run', 'b', 60000 / 18))]);
  eq('a slow link: the copy', slow.tag + ', ' + same.tag, 'old run, old run');
  eq('headers at once but the rest slow: the copy too', drip.tag, 'old run');
  await wait(500);
  eq('then the page is told, once each: only the bytes that changed', told.length, 2);
}

// ── The same tabs, in the same order, on every page a tab leads to: nobody gets stuck in a replay ──
{
  const app = read('static/js/app.js'), bar = /<div id="tab-bar">([\s\S]*?)<\/div>/.exec(read('static/index.html'))[1];
  const want = [...bar.matchAll(/class="tab-btn[^>]*>([^<]+)</g)].map(m => m[1]);
  ok('the tab bar has tabs: ' + want, String(want) === 'Map,Charts,Radar,Helm,Replay');
  ok('Race is a button on the Map, and #race opens it', /id="map-view"[^]*id="race-mode-btn"[^]*end map-view/.test(read('static/index.html')) && read('static/js/app.js').includes("if (hash === 'race') _raceOn = true;"));
  for (const f of ['race.html', 'replay3d.html']) {
    const h = read('static/' + f), nav = /<nav class="site-nav"[^>]*>([\s\S]*?)<\/nav>/.exec(h), links = nav ? [...nav[1].matchAll(/href="([^"]+)"[^>]*>([^<]+)</g)] : [];
    eq(f + ' has the same tabs', links.map(m => m[2]).join(), want.join());
    ok(f + ': each tab link opens its view', links.filter(m => m[1].startsWith('./#')).length === want.length - 1 && links.every(m => m[1] === 'replay3d.html' || new RegExp(`\\b${m[1].slice(3)}: '${m[2].toLowerCase()}-view'`).test(app)));
    ok(f + ' links the other replay', h.includes(f === 'race.html' ? 'id="to3d" href="replay3d.html"' : 'id="to2d" href="race.html"'));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
console.log();
console.log(failed ? `${failed} failed` : 'all passed');
if (failed) process.exit(1);
