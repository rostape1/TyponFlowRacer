const APP_BUILD = 'dev';  // git commit hash — updated on each deploy
const CACHE_NAME = 'ais-tracker-' + APP_BUILD;
const DATA_CACHE = 'ais-data-v10';
// Bump this version whenever a tile CDN in TILE_HOSTS changes, or the old
// host's tiles are served cache-first forever (P17).
const TILE_CACHE = 'ais-tiles-v2';  // v2: dark base moved CartoDB → ArcGIS

// External tile CDN hosts to cache
const TILE_HOSTS = [
  'services.arcgisonline.com',
  'tile.openstreetmap.org',
  'gis.charttools.noaa.gov',
  'tiles.openseamap.org',
  'cdn.jsdelivr.net',
];

// External environmental API hosts to cache for offline
const ENV_API_HOSTS = [
  'api.tidesandcurrents.noaa.gov',
  'api.open-meteo.com',
];

// Host matching is exact, or a true subdomain. A bare endsWith() would also
// match evilservices.arcgisonline.com and let an attacker's host be served
// cache-first from our tile cache (P18). Hoisted out of the fetch handler so
// tests/test_invariants.mjs can call them directly.
function isTileHost(hostname) {
  return TILE_HOSTS.some((h) => hostname === h || hostname.endsWith('.' + h));
}

function isEnvApiHost(hostname) {
  return ENV_API_HOSTS.some((h) => hostname === h);
}

// May this env-API request be served cache-first after an offline download?
// Only if the answer is fixed for its URL. This is an ALLOWLIST: an unlisted
// request goes network-first, so a new real-time endpoint on a shared host
// fails visibly offline instead of serving an old answer as live. `date=latest`
// water levels have one URL and a new answer every 6 minutes; matched by host
// alone they were served hours old, and the flow-confidence check said "water
// much lower" during a king tide (P44).
// The Open-Meteo forecast counts its hours from now under one URL, so it is not fixed either: see networkOrCopy (P55).
const CACHE_FIRST_NOAA_PRODUCTS = ['predictions', 'currents_predictions'];

function isCacheFirstSafe(url) {
  const date = url.searchParams.get('date');
  if (date === 'latest' || date === 'recent') return false;
  if (url.hostname === 'api.tidesandcurrents.noaa.gov') {
    return CACHE_FIRST_NOAA_PRODUCTS.includes(url.searchParams.get('product'));
  }
  return false;
}

const ASSETS = [
  './',
  'css/style.css',
  'js/app.js',
  'js/tidal-flow.js',
  'js/wind-overlay.js',
  'js/aisstream.js',
  'js/vessel-store.js',
  'js/vessel-names.js',
  'js/data-loader.js',
  'js/router.js',
  'js/route-worker.js',
  'lib/leaflet.js',
  'lib/leaflet.css',
  'lib/images/layers.png',
  'lib/images/layers-2x.png',
  'lib/images/marker-icon.png',
  'lib/images/marker-icon-2x.png',
  'lib/images/marker-shadow.png',
  'manifest.json',
];

// Cache static assets on install
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Clean old caches on activate
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== DATA_CACHE && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// Stale-while-revalidate flag for downloaded data
let _dataCacheFirst = false;

// cache.put with quota-aware eviction.
//
// P16. Never evict from CACHE_NAME: the Cache API preserves insertion order, so its
// oldest entries are the install-time ASSETS (leaflet.js, app.js, style.css) —
// dropping those silently destroys offline bootability. The unbounded tile
// cache is what creates the pressure in the first place, and tiles are always
// re-fetchable, so free space there instead.
async function safeCachePut(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  try {
    await cache.put(request, response);
  } catch (err) {
    const quota = err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''));
    if (!quota) return;
    await evictForQuota(cacheName);
    // Don't retry: response.clone() may already be consumed; next request will succeed.
  }
}

async function evictForQuota(cacheName) {
  await evictOldestTiles();
  if (cacheName === DATA_CACHE) await evictFarthestForecast();
}

async function evictOldestTiles() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (!keys.length) return;
  const toDelete = Math.max(1, Math.floor(keys.length * 0.2));
  await Promise.all(keys.slice(0, toDelete).map((k) => cache.delete(k)));
}

// Data-cache insertion order is ascending SFBOFS hour, so evicting "oldest"
// would delete hour_00..09 — the hours actually being sailed — and keep +40h.
// Drop the farthest-out forecast hours instead. Entries with no hour in the URL
// (meta.json, land_mask.json, station lists) rank as hour 0 and are kept last.
async function evictFarthestForecast() {
  const cache = await caches.open(DATA_CACHE);
  const keys = await cache.keys();
  if (!keys.length) return;
  const ranked = keys
    .map((k) => {
      const m = /hour_(\d+)/.exec(k.url);
      return { key: k, hour: m ? parseInt(m[1], 10) : 0 };
    })
    .sort((a, b) => b.hour - a.hour);
  const toDelete = Math.max(1, Math.floor(ranked.length * 0.2));
  await Promise.all(ranked.slice(0, toDelete).map((e) => cache.delete(e.key)));
}

// After an offline download, how long a data file may take before the copy on this device is used instead.
const DATA_WAIT_MS = 3000;

// The page re-reads a layer when told of fresh bytes, which fetches again: say so only when they did change, or it never ends.
function sameBytes(a, b) {
  const tag = (r) => (r && r.headers && r.headers.get && (r.headers.get('ETag') || r.headers.get('Last-Modified'))) || null;
  return tag(a) !== null && tag(a) === tag(b);
}

// A model's answer under a URL that stays the same (tide and wind forecasts): the network if it answers within DATA_WAIT_MS,
// else the copy on this device, and then the page is told when the network does land (P55).
function networkOrCopy(event) {
  const request = event.request;
  return caches.open(DATA_CACHE).then((cache) => cache.match(request).then((cached) => {
    let servedCached = false;
    const network = fetchWhole(request).then((got) => {
      // told only once the new bytes are in the cache, or the page reads the old copy again, and again
      const told = got.stored.then(() => {
        if (servedCached && got.response.ok && !sameBytes(cached, got.response)) return notifyClientsRefreshed(request.url);
      });
      if (event.waitUntil) event.waitUntil(told);
      return got.response.clone();
    }).catch(() => null);
    if (event.waitUntil) event.waitUntil(network);

    if (cached) {
      return Promise.race([network, new Promise((done) => setTimeout(done, DATA_WAIT_MS, null))]).then((resp) => {
        if (resp && resp.ok) return resp;
        servedCached = true;
        return cached;
      });
    }
    return network.then((resp) => resp || offlineAnswer());
  }));
}

// The whole answer, not just its first bytes: on a weak link the headers come in a second and the rest in a minute.
// One request at a time for one URL. -> { response, stored: when it is in the cache }
const _inFlight = new Map();
function fetchWhole(request) {
  const url = request.url;
  if (_inFlight.has(url)) return _inFlight.get(url);
  const p = fetch(request).then((response) => {
    if (!response.ok) return { response, stored: Promise.resolve() };
    return response.arrayBuffer().then((body) => {
      const whole = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      return { response: whole, stored: safeCachePut(DATA_CACHE, request, whole.clone()) };
    });
  });
  _inFlight.set(url, p);
  const over = () => { _inFlight.delete(url); };
  p.then(over, over);
  return p;
}

// A download: from the network, or it did not happen.
function networkOnly(request) {
  return fetch(request).then((response) => {
    if (response.ok) safeCachePut(DATA_CACHE, request, response.clone());
    return response;
  }).catch(offlineAnswer);
}

function offlineAnswer() {
  return new Response('{"error":"offline"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
}

// Tell every open client that a stale-while-revalidate background fetch
// produced fresh bytes. Clients can re-render the affected layer instead of
// waiting up to 5 minutes for the next periodic refresh tick.
async function notifyClientsRefreshed(url) {
  try {
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const c of clients) c.postMessage({ type: 'DATA_REFRESHED', url });
  } catch (e) { /* best-effort */ }
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_ENV_CACHE') {
    _dataCacheFirst = false;
    caches.delete(DATA_CACHE).then(() => {
      if (event.ports[0]) event.ports[0].postMessage({ cleared: true });
    });
  }
  if (event.data && event.data.type === 'ENV_CACHE_READY') {
    _dataCacheFirst = true;
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // /config.json is the boat-mode runtime config. It must always reflect the
  // serving origin's truth — never serve a stale cached config when the Pi
  // briefly flaps. Bypass the SW entirely.
  if (url.pathname === '/config.json') return;

  // Data JSON files (data/**/*.json) — after a download: the network for DATA_WAIT_MS, then the copy
  // The same URL gets a new answer with every model run, so the copy on this device is for a slow link, not a fast one (P55).
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    if (event.request.cache === 'reload') {
      event.respondWith(networkOnly(event.request));
    } else if (_dataCacheFirst) {
      event.respondWith(networkOrCopy(event));
    } else {
      // Network-first with cache fallback
      event.respondWith(
        fetch(event.request).then((response) => {
          if (response.ok) {
            safeCachePut(DATA_CACHE, event.request, response.clone());
          }
          return response;
        }).catch(() =>
          caches.open(DATA_CACHE).then((cache) =>
            cache.match(event.request).then((cached) => {
              if (cached) return cached;
              return new Response('{"error":"offline"}', {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            })
          )
        )
      );
    }
    return;
  }

  // External environmental APIs — network-first, never cache errors.
  // Cache-first after an offline download only for answers fixed per URL (P44).
  if (isEnvApiHost(url.hostname)) {
    if (event.request.cache === 'reload') {
      event.respondWith(networkOnly(event.request));
    } else if (_dataCacheFirst && url.hostname === 'api.open-meteo.com') {
      event.respondWith(networkOrCopy(event));
    } else if (_dataCacheFirst && isCacheFirstSafe(url)) {
      event.respondWith(
        caches.open(DATA_CACHE).then((cache) =>
          cache.match(event.request).then((cached) => {
            const networkFetch = fetch(event.request).then((response) => {
              if (response.ok) {
                safeCachePut(DATA_CACHE, event.request, response.clone());
                if (cached) notifyClientsRefreshed(event.request.url);
              }
              return response;
            }).catch(() => null);

            if (cached) {
              networkFetch;
              return cached;
            }
            return networkFetch.then((resp) => {
              if (resp && resp.ok) return resp;
              if (resp && !resp.ok && cached) return cached;
              if (resp) return resp;
              return new Response('{"error":"offline"}', {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            });
          })
        )
      );
    } else {
      event.respondWith(
        fetch(event.request).then((response) => {
          if (response.ok) {
            safeCachePut(DATA_CACHE, event.request, response.clone());
          }
          if (!response.ok) {
            return caches.open(DATA_CACHE).then((cache) =>
              cache.match(event.request).then((cached) => cached || response)
            );
          }
          return response;
        }).catch(() =>
          caches.open(DATA_CACHE).then((cache) =>
            cache.match(event.request).then((cached) => {
              if (cached) return cached;
              return new Response('{"error":"offline"}', {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            })
          )
        )
      );
    }
    return;
  }

  // External CDN tiles: cache-first (tiles don't change).
  // Exact host, or a subdomain of one (OSM serves from {a,b,c}.tile.…) —
  // a bare endsWith() would also match evilservices.arcgisonline.com.
  if (isTileHost(url.hostname)) {
    event.respondWith(
      caches.open(TILE_CACHE).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((response) => {
            if (response.ok) safeCachePut(TILE_CACHE, event.request, response.clone());
            return response;
          }).catch(() => new Response('', { status: 404 }));
        })
      )
    );
    return;
  }

  // Network-first for everything else (HTML, JS, CSS)
  event.respondWith(
    fetch(event.request).then((response) => {
      if (response.ok && url.origin === self.location.origin) {
        safeCachePut(CACHE_NAME, event.request, response.clone());
      }
      return response;
    }).catch(() =>
      // caches.match resolves undefined on a miss, and respondWith() throws on
      // old Safari when handed undefined. Always resolve to a real Response.
      caches.match(event.request, { ignoreSearch: true })
        .then((cached) => cached || new Response('', { status: 503 }))
    )
  );
});
