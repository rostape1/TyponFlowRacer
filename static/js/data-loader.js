/**
 * Data loader — fetches environmental data from public APIs
 * and provides client-side interpolation for tides and currents.
 *
 * Tides & currents: direct NOAA CO-OPS API
 * Wind grid: our hourly file from NOAA's HRRR, else the batched Open-Meteo API
 * SFBOFS & NDBC: static JSON from GitHub Pages (server-side processing)
 */

// Station metadata (embedded from backend Python files)
const TIDE_STATIONS = {
    '9414290': { name: 'San Francisco (Golden Gate)', lat: 37.8063, lon: -122.4659 },
    '9414750': { name: 'Alameda', lat: 37.7720, lon: -122.3003 },
    '9414764': { name: 'Oakland Inner Harbor', lat: 37.7950, lon: -122.2820 },
    '9414816': { name: 'Berkeley', lat: 37.8650, lon: -122.3070 },
    '9414874': { name: 'Corte Madera Creek', lat: 37.9433, lon: -122.5130 },
    '9414688': { name: 'San Leandro Marina', lat: 37.6950, lon: -122.1920 },
    '9414523': { name: 'Redwood City', lat: 37.5068, lon: -122.2119 },
    '9414458': { name: 'San Mateo Bridge (West)', lat: 37.5800, lon: -122.2530 },
    '9414509': { name: 'Dumbarton Bridge', lat: 37.5067, lon: -122.1150 },
    '9414131': { name: 'Half Moon Bay', lat: 37.5025, lon: -122.4822 },
    '9413663': { name: 'Elkhorn Slough', lat: 36.8567, lon: -121.7550 },
    '9413450': { name: 'Monterey Harbor', lat: 36.6050, lon: -121.8883 },
    '9414863': { name: 'Richmond (Chevron Pier)', lat: 37.9283, lon: -122.4000 },
    '9415056': { name: 'Pinole Point', lat: 38.0150, lon: -122.3630 },
    '9415102': { name: 'Martinez', lat: 38.0346, lon: -122.1252 },
    '9415144': { name: 'Port Chicago', lat: 38.0560, lon: -122.0395 },
};

const CURRENT_STATIONS = {
    'SFB1201': { name: 'Golden Gate Bridge', lat: 37.8117, lon: -122.4717 },
    'SFB1203': { name: 'Alcatraz (North)', lat: 37.8317, lon: -122.4217 },
    'SFB1204': { name: 'Alcatraz (South)', lat: 37.8183, lon: -122.4200 },
    'SFB1205': { name: 'Angel Island (East)', lat: 37.8633, lon: -122.4217 },
    'SFB1206': { name: 'Raccoon Strait', lat: 37.8567, lon: -122.4467 },
    'SFB1211': { name: 'Bay Bridge', lat: 37.8033, lon: -122.3633 },
};

// Stations that have real-time water level gauges
const WATER_LEVEL_STATIONS = new Set([
    '9414290', // San Francisco (Golden Gate)
    '9414750', // Alameda
    '9414523', // Redwood City
    '9414863', // Richmond (Chevron Pier)
    '9415102', // Martinez
    '9415144', // Port Chicago
]);

// Cache for fetched station data
const _tideCache = new Map();   // stationId → { predictions, fetchedAt }
const _currentCache = new Map();
const _waterLevelCache = new Map(); // stationId → { value, time, fetchedAt }

// API endpoints — read from window.APP_CONFIG at call time so the boat-mode
// /config.json bootstrap can redirect them to the Pi reverse-proxy. In web
// mode (no /config.json) these return today's absolute URLs unchanged.
// Single-sourced dotted-path read of the runtime config, so the three
// endpoint resolvers below don't each repeat the same existence guards.
function _cfg(path) {
    const cfg = (typeof window !== 'undefined' && window.APP_CONFIG) || null;
    if (!cfg) return null;
    return path.split('.').reduce((o, k) => (o == null ? null : o[k]), cfg) || null;
}

function dataBase() {
    return _cfg('dataBase') || 'data';
}

function noaaApi() {
    return _cfg('apiBase.noaa') || 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
}

function openMeteoApi() {
    return _cfg('apiBase.openMeteo') || 'https://api.open-meteo.com/v1/forecast';
}

// router.js is a separate classic script that also fetches static data files.
// Expose the resolver so it can't drift back to a hardcoded 'data' prefix.
if (typeof window !== 'undefined') window.dataBase = dataBase;

// --- Fetch helper with timeout ---
// Default timeouts tuned for the boat-mode case where the Pi reverse-proxies
// upstream APIs over a flaky satcom link. Without a timeout, fetch() can hang
// for minutes if the Pi's upstream connection stalls — UI shows "Loading…"
// forever. With AbortController, we fail fast and surface an error.
// The time is how long nothing may arrive, to the end of the answer: a link that dies half way ends, one that is only slow
// finishes. A limit on the whole file cut off slow links that worked; one on the headers alone hung for ever (P61).
// -> {res, json (null when not ok)}
async function _fetchJsonWithTimeout(url, timeoutMs, options = {}) {
    const controller = new AbortController();
    let timer, giveUp;
    const late = new Promise((_, no) => { giveUp = () => { controller.abort(); no(new Error('timeout')); }; });
    const alive = () => { clearTimeout(timer); timer = setTimeout(giveUp, timeoutMs); };
    alive();
    try {
        return await Promise.race([late, (async () => {
            const res = await fetch(url, { ...options, signal: controller.signal });
            if (!res.ok) return { res, json: null };
            if (!res.body || !res.body.getReader || typeof TextDecoder === 'undefined') return { res, json: await res.json() };
            const reader = res.body.getReader(), decoder = new TextDecoder();
            let text = '';
            for (;;) {
                alive();
                const { done, value } = await reader.read();
                if (done) break;
                text += decoder.decode(value, { stream: true });
            }
            return { res, json: JSON.parse(text + decoder.decode()) };
        })()]);
    } finally {
        clearTimeout(timer);
    }
}

// Read Pi proxy cache headers from a Response so the UI can flag stale data.
// Returns null when the Pi didn't add headers (e.g. direct CDN fetch on web mode).
function _readCacheMeta(res) {
    if (!res || !res.headers) return null;
    const state = res.headers.get('X-Cache');  // HIT|MISS|STALE|LOCAL
    if (!state) return null;
    const ageSecRaw = res.headers.get('X-Cache-Age');
    return {
        state,
        ageSec: ageSecRaw ? parseInt(ageSecRaw, 10) : null,
        reason: res.headers.get('X-Cache-Reason') || null,
    };
}

// When did these bytes actually leave the upstream API?
//
// Stamping Date.now() at parse time renders a green "fetched just now" dot over
// a body that came from the Pi's disk cache or the Service Worker cache, which
// is exactly the situation the freshness dot exists to expose. Prefer the Pi's
// X-Cache-Age, then the response Date header (replayed verbatim by the Cache
// API), and only fall back to now for a genuine uncached network fetch.
function _responseFetchedAt(res, cacheMeta) {
    let ms = null;
    if (cacheMeta && Number.isFinite(cacheMeta.ageSec)) {
        ms = Date.now() - cacheMeta.ageSec * 1000;
    }
    if (ms === null && res && res.headers) {
        const t = Date.parse(res.headers.get('Date') || '');
        if (!isNaN(t)) ms = t;
    }
    if (ms === null) ms = Date.now();
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

// --- Helpers ---

function _ymd(d) {
    return d.getUTCFullYear().toString() +
        String(d.getUTCMonth() + 1).padStart(2, '0') +
        String(d.getUTCDate()).padStart(2, '0');
}

function _noaaDateRange(minutesOffset = 0) {
    const now = new Date();
    const begin = _ymd(now);
    // Cover at least 3 days; extend if forecast goes beyond 48h
    const daysAhead = Math.max(3, Math.ceil(minutesOffset / 1440) + 1);
    const end = _ymd(new Date(now.getTime() + daysAhead * 86400000));
    return { begin, end };
}

// --- SFBOFS Current Field ---

// Cached model run time (UTC Date) — used to align forecast offset to file index.
// Seeded from localStorage on load so first fetch gets the correct file immediately.
let _sfbofsRunTime = null;

function _parseSfbofsRunTime(modelRun) {
    // modelRun format: "t15z 04/20"
    if (!modelRun) return null;
    const m = modelRun.match(/t(\d{2})z (\d{2})\/(\d{2})/);
    if (!m) return null;
    const now = new Date();
    let t = new Date(Date.UTC(now.getUTCFullYear(), +m[2] - 1, +m[3], +m[1], 0, 0));
    // If parsed time is more than 12h in the future, it must be last year
    if (t - now > 12 * 3600000) t.setUTCFullYear(t.getUTCFullYear() - 1);
    return t;
}

// Seed run time from localStorage so first fetch is already time-aligned
try {
    const stored = JSON.parse(localStorage.getItem('ais_dl_status') || '{}');
    if (stored.flow_model_run) _sfbofsRunTime = _parseSfbofsRunTime(stored.flow_model_run);
} catch (e) {}

// SFBOFS reruns every 6h (03z/09z/15z/21z). A run older than this means the
// fetch pipeline has stalled — every requested hour would alias to hour_48,
// silently presenting a dead forecast as current data. Refuse it instead.
// P01: past this age every forecast offset aliases to hour_48 and NOW renders
// identically to +4h. Guarded by tests/test_staleness.mjs.
const SFBOFS_RUN_STALE_HOURS = 12;

// Memoized discovery of the true run time. The router fires up to 49
// fetchCurrentField() calls concurrently (router.js), so this must NOT be a
// per-call read-modify-write on shared state: without memoizing, every caller
// independently discovers the run time and then refetches its corrected hour,
// doubling the request count on every cold load — worst on the satcom link
// this guard exists to protect.
let _sfbofsRunPromise = null;
let _sfbofsRunCheckedAt = 0;  // when the server last confirmed a run time

async function _resolveSfbofsRunTime() {
    const cachedIsFresh = _sfbofsRunTime &&
        (Date.now() - _sfbofsRunTime.getTime()) / 3600000 <= SFBOFS_RUN_STALE_HOURS;
    // A server-confirmed answer is trusted for 60 s even when the run itself is
    // old, so a genuinely stalled pipeline doesn't re-probe hour_00 every call.
    if (cachedIsFresh || (Date.now() - _sfbofsRunCheckedAt) < 60000) return _sfbofsRunTime;

    if (!_sfbofsRunPromise) {
        // hour_00 is the cheapest file that carries model_run metadata.
        _sfbofsRunPromise = _fetchSfbofsHour(0)
            .catch(() => null)
            .then(() => {
                _sfbofsRunCheckedAt = Date.now();
                _sfbofsRunPromise = null;
                return _sfbofsRunTime;
            });
    }
    return _sfbofsRunPromise;
}

// Age of the live run in hours, or null if unknown. Single source of truth for
// both the standard and high-res paths so they can never disagree about
// whether the pipeline is stalled.
async function _sfbofsRunAgeHours() {
    const runTime = await _resolveSfbofsRunTime();
    if (!runTime) return null;
    return Math.max(0, Math.floor((Date.now() - runTime.getTime()) / 3600000));
}

// Whole hours from a run's start to now + minutes: the file that holds that time. 1 PM is 1 PM's file, also when asked at 10:56.
function _runHour(run, minutes) { return Math.max(0, Math.floor((Date.now() + (minutes || 0) * 60000 - run.getTime()) / 3600000)); }

// A newer run replaces the one we know, never the other way: one old file from a cache must not turn the clock back (P55).
function _noteSfbofsRun(run) {
    if (run && (!_sfbofsRunTime || run > _sfbofsRunTime)) _sfbofsRunTime = run;
}

// Newer files reached the Service Worker's cache, or a download ended: look at the run again now, not in a minute.
function noteSfbofsRefreshed() { _sfbofsRunCheckedAt = 0; }

// The grid for now + offset from `dir`. Which file that is depends on the run the FILE is from, and caches can hold files
// of two runs, so the file is asked which run it is; if that makes it the wrong hour, the right hour of its run is fetched.
// A file is returned only when its own run and number say it is the hour asked for (P55).
async function _sfbofsGrid(dir, minutesOffset) {
    const ahead = Math.max(0, minutesOffset);
    const known = await _sfbofsRunAgeHours();
    const stale = (age) => ({ unavailable: true, stale: true, runAgeHours: age });
    if (known !== null && known > SFBOFS_RUN_STALE_HOURS) return stale(known);

    let index = Math.min(48, known === null ? Math.floor(ahead / 60) : _runHour(_sfbofsRunTime, ahead));
    for (let tries = 0; tries < 3; tries++) {
        const data = await _fetchSfbofsHour(index, dir);
        if (!data) return { unavailable: true, requestedHour: index };
        const run = _parseSfbofsRunTime(data.model_run);
        if (!run) return known === null ? data : { unavailable: true, requestedHour: index };
        const age = _runHour(run), hour = _runHour(run, ahead);
        if (age > SFBOFS_RUN_STALE_HOURS) return stale(age);
        const right = Math.min(48, hour);
        if (index === right) {
            data._t = run.getTime() / 1000 + index * 3600;    // the hour this grid is for, unix s
            data._pastEnd = hour > 48;           // clamped to the run's last hour
            return data;
        }
        index = right;
    }
    return { unavailable: true, requestedHour: index };
}

async function fetchCurrentField(minutesOffset = 0) { return _sfbofsGrid('sfbofs', minutesOffset); }

async function fetchCurrentFieldHighRes(minutesOffset = 0) {
    const data = await _sfbofsGrid('sfbofs_gg', minutesOffset);
    return data.unavailable ? null : data;
}

// Fetch one SFBOFS hour file, updating the known run time from its metadata.
// Returns null on any HTTP failure.
// Which run the site has now, as the files write it ("t15z 12/26"): one tiny file, from the network, asked once a minute.
// null: not known, and then every file is asked for as before.
let _siteRun = { at: 0, p: null };
function _siteSfbofsRun() {
    if (_siteRun.p && Date.now() - _siteRun.at < 60000) return _siteRun.p;
    _siteRun = { at: Date.now(), p: _fetchJsonWithTimeout(`${dataBase()}/meta.json`, 5000, { cache: 'reload' }).then(({ json }) => {
        const m = json && /^\d{4}(\d\d)(\d\d)_t(\d\d)z$/.exec(json.sfbofs_run);
        return m ? `t${m[3]}z ${m[1]}/${m[2]}` : null;
    }).catch(() => null) };
    return _siteRun.p;
}
async function _saved(url) {
    if (typeof caches === 'undefined') return null;       // the Pi over http: its server keeps the files
    try { const res = await caches.match(url); return res ? await res.json() : null; } catch (e) { return null; }
}
// A tide file saved on this device, when the site has no newer run: an hour of a run never changes (P57)
async function _savedSfbofs(url) {
    if (typeof caches === 'undefined') return null;
    const run = await _siteSfbofsRun();
    if (!run) return null;
    const data = await _saved(url);
    return data && data.model_run === run ? data : null;
}

async function _fetchSfbofsHour(fileIndex, dir = 'sfbofs') {
    const url = `${dataBase()}/${dir}/hour_${String(fileIndex).padStart(2, '0')}.json`;
    const held = await _savedSfbofs(url);
    if (held) { _noteSfbofsRun(_parseSfbofsRunTime(held.model_run)); return held; }
    // Swallow network/abort errors into the same null contract as an HTTP
    // failure, so callers get {unavailable:true} instead of a thrown abort.
    let res, data;
    try {
        ({ res, json: data } = await _fetchJsonWithTimeout(url, 30000));
    } catch (e) {
        return null;
    }
    if (!data) return null;
    _noteSfbofsRun(_parseSfbofsRunTime(data.model_run));
    // so the hi-res grid too can show the "⚠ Pi offline" prefix instead of silently looking live
    data._cache_meta = _readCacheMeta(res);
    return data;
}

// --- Wind Field ---

const WIND_BOUNDS = { south: 36.40, north: 38.10, west: -122.95, east: -121.80 };
const WIND_NX = 11;
const WIND_NY = 16;
let _windGridCache = null; // { grids: Map<hour, gridObj>, fetchedAt }

// When a wind answer was made: the hour the forecast counts from (a cache may not say how old its copy is), else when it came.
function _windMadeAt(held) {
    const g0 = held.grids.get(0), said = g0 && g0.model_obs_time ? Date.parse(g0.model_obs_time + 'Z') : NaN;
    return isNaN(said) ? held.fetchedAt : said;
}
function _windIsOld(held) { return Date.now() - _windMadeAt(held) > 3600000; }

// Ask again after half an hour, or after 5 minutes when what came was an old copy (P55).
function _windAskAgain() {
    return !_windGridCache || Date.now() - _windGridCache.fetchedAt > (_windIsOld(_windGridCache) ? 5 : 30) * 60000;
}

// A newer answer reached the Service Worker's cache: read it now if ours is old. If ours is fresh, asking again would go on for ever.
function noteWindRefreshed() { if (_windGridCache && _windIsOld(_windGridCache)) _windGridCache.fetchedAt = 0; }

// Our own file first: one small file made every hour from NOAA's HRRR (.github/scripts/fetch_wind.py). Open-Meteo, whose free
// tier counts 176 points a time against a daily limit that phones on one network share, is the reserve (P56).
const WIND_RUN_FRESH_MS = 6 * 3600000;       // the model run behind it, not when the file was written
async function _fetchWindGridFromAPI(options) {
    const made = (g) => Date.parse((g.get(0).model_run || g.get(0).model_obs_time) + 'Z') || 0;
    const begins = (g) => Date.parse(g.get(0).model_obs_time + 'Z') || 0;
    let ours = null;
    try {
        // made hourly: one under an hour old on this device is the newest there is
        const url = `${dataBase()}/wind/grid.json`, held = options ? null : await _saved(url);
        const age = held ? Date.now() - Date.parse(String(held.fetched_at).replace(' UTC', ':00Z').replace(' ', 'T')) : NaN;
        const { res, json: file } = age >= 0 && age < 3600000 ? { res: null, json: held } : await _fetchJsonWithTimeout(url, 20000, options);
        if (file) ours = _windGrids(file.points, file.source, file.fetched_at, _readCacheMeta(res), file.runs);
    } catch (e) { /* the reserve */ }
    if (ours && Date.now() - made(ours) < WIND_RUN_FRESH_MS && Date.now() - begins(ours) < 3 * 3600000) return ours;
    let theirs = null;
    if (Date.now() > _windRateLimitedUntil) try { theirs = await _fetchOpenMeteoWind(options); } catch (e) { if (!ours) throw e; }
    return ours && theirs ? (made(theirs) > made(ours) ? theirs : ours) : theirs || ours;
}

async function _fetchOpenMeteoWind(options) {
    // Generate lat/lon pairs in row-major order (iy,ix)
    const lats = [];
    const lons = [];
    for (let iy = 0; iy < WIND_NY; iy++) {
        const lat = WIND_BOUNDS.south + iy * (WIND_BOUNDS.north - WIND_BOUNDS.south) / (WIND_NY - 1);
        for (let ix = 0; ix < WIND_NX; ix++) {
            const lon = WIND_BOUNDS.west + ix * (WIND_BOUNDS.east - WIND_BOUNDS.west) / (WIND_NX - 1);
            lats.push(lat.toFixed(4));
            lons.push(lon.toFixed(4));
        }
    }

    const url = `${openMeteoApi()}?latitude=${lats.join(',')}&longitude=${lons.join(',')}`
        + '&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m'
        + '&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m'
        + '&models=gfs_seamless&wind_speed_unit=kn&forecast_hours=49';

    const { res, json } = await _fetchJsonWithTimeout(url, 20000, options);
    if (res.status === 429) {
        _windRateLimitedUntil = Date.now() + 5 * 60000;
        console.warn('Open-Meteo rate limited — backing off 5 min');
        return null;
    }
    if (!res.ok) return null;
    const cacheMeta = _readCacheMeta(res);
    return _windGrids(json, 'Open-Meteo', _responseFetchedAt(res, cacheMeta), cacheMeta);
}

// Both answers have one shape: a point each, row by row from the south west, hour 0 = current.time. -> Map<hour, grid>
function _windGrids(data, source, fetchedAtStr, cacheMeta, runs) {
    if (!Array.isArray(data) || data.length !== WIND_NX * WIND_NY) return null;
    const have = data[0].hourly && data[0].hourly.wind_speed_10m ? Math.min(49, data[0].hourly.wind_speed_10m.length) : 0;     // an hour it does not have is no hour, not a calm
    if (!have) return null;
    // Open-Meteo's `current.time` is the most recent assimilation/observation
    // time the model has — use it as the "model run" indicator so the user
    // sees which forecast snapshot they're looking at, not just when the
    // browser fetched the bytes.
    const obsTime = (data[0] && data[0].current && data[0].current.time) || null;
    const grids = new Map();

    for (let hour = 0; hour < have; hour++) {
        const u = Array.from({ length: WIND_NY }, () => new Array(WIND_NX).fill(0));
        const v = Array.from({ length: WIND_NY }, () => new Array(WIND_NX).fill(0));
        const gusts = Array.from({ length: WIND_NY }, () => new Array(WIND_NX).fill(0));

        for (let idx = 0; idx < data.length; idx++) {
            const iy = Math.floor(idx / WIND_NX);
            const ix = idx % WIND_NX;
            const point = data[idx];

            let spd, dir, gst;
            if (hour === 0 && point.current) {
                spd = point.current.wind_speed_10m || 0;
                dir = point.current.wind_direction_10m || 0;
                gst = point.current.wind_gusts_10m || 0;
            } else if (point.hourly) {
                spd = (point.hourly.wind_speed_10m && point.hourly.wind_speed_10m[hour]) || 0;
                dir = (point.hourly.wind_direction_10m && point.hourly.wind_direction_10m[hour]) || 0;
                gst = (point.hourly.wind_gusts_10m && point.hourly.wind_gusts_10m[hour]) || 0;
            } else {
                continue;
            }

            const rad = dir * Math.PI / 180;
            u[iy][ix] = Math.round(-spd * Math.sin(rad) * 100) / 100;
            v[iy][ix] = Math.round(-spd * Math.cos(rad) * 100) / 100;
            gusts[iy][ix] = Math.round(gst * 10) / 10;
        }

        grids.set(hour, {
            bounds: WIND_BOUNDS,
            nx: WIND_NX,
            ny: WIND_NY,
            model: source === 'Open-Meteo' ? 'GFS Seamless' : source,
            source,
            fetched_at: fetchedAtStr,
            model_obs_time: obsTime,
            model_run: runs && runs[hour] || null,
            forecast_hour: hour,
            u,
            v,
            gusts,
            _cache_meta: cacheMeta,
        });
    }

    return grids;
}

let _windRateLimitedUntil = 0;

// NOAA's shore stations round the race area: a reading every 6 min, straight from NOAA (our stations.json is hours old).
// Mirror of the Bay ones in .github/scripts/fetch_ndbc.py. The Golden Gate Bridge's own sensor stopped in 2012.
const SHORE_WIND_STATIONS = [
    { id: '9414290', ndbc: 'FTPC1', name: 'Fort Point', lat: 37.8063, lon: -122.4659 },
    { id: '9414311', ndbc: 'PXOC1', name: 'Pier 1', lat: 37.7980, lon: -122.3930 },
    { id: '9414769', ndbc: 'OMHC1', name: 'Oakland Middle Harbor', lat: 37.8006, lon: -122.3297 },
    { id: '9414776', ndbc: 'OKXC1', name: 'Oakland Berth 34', lat: 37.8106, lon: -122.3331 },
    { id: '9414750', ndbc: 'AAMC1', name: 'Alameda', lat: 37.7720, lon: -122.3003 },
    { id: '9414863', ndbc: 'RCMC1', name: 'Richmond', lat: 37.9230, lon: -122.4096 },
];
const SHORE_WIND_FRESH_MS = 5 * 60000;
let _shoreWinds = null;

/** The last hour at each: [{...station, wind: [{t: unix s, twd, tws, gust}]}], oldest first, over the ground in knots. A station that does
 *  not answer keeps the readings it had: whoever uses one looks at its t. One download for all callers, at most every 5 min. */
function fetchShoreWinds() {
    if (_shoreWinds && Date.now() - _shoreWinds.at < SHORE_WIND_FRESH_MS) return _shoreWinds.all;
    const had = _shoreWinds ? _shoreWinds.got : [];
    const mine = { at: Date.now(), got: had };
    mine.all = Promise.all(SHORE_WIND_STATIONS.map(async (s, i) => {
        try {
            const { json } = await _fetchJsonWithTimeout(`${noaaApi()}?range=1&station=${s.id}&product=wind&units=english&time_zone=gmt&format=json`, 10000);
            const wind = ((json || {}).data || []).map(d => ({ t: Date.parse(d.t.replace(' ', 'T') + 'Z') / 1000, twd: parseFloat(d.d), tws: parseFloat(d.s), gust: parseFloat(d.g) }))
                .filter(w => isFinite(w.t) && isFinite(w.twd) && isFinite(w.tws)).sort((a, b) => a.t - b.t);
            if (wind.length) return Object.assign({}, s, { wind });
        } catch (e) { /* keep what we had */ }
        return had[i] || Object.assign({}, s, { wind: [] });
    })).then(got => { mine.got = got; return got; });
    _shoreWinds = mine;
    return mine.all;
}

/** Stations for the Wind layer: NOAA's own answer and our file, the newer of the two where both have it, and none over 3 h old. */
function _mergeStations(file, shore, nowMs) {
    const live = shore.filter(s => s.wind.length).map(s => {
        const w = s.wind[s.wind.length - 1];
        return { id: s.ndbc, name: s.name, lat: s.lat, lon: s.lon, speed_kn: w.tws, gust_kn: isFinite(w.gust) ? w.gust : null, direction: w.twd, timestamp: new Date(w.t * 1000).toISOString() };
    });
    const age = s => nowMs - Date.parse(s.timestamp), other = (s, list) => list.filter(o => o.id === s.id)[0];
    return live.filter(s => !(other(s, file) && age(other(s, file)) < age(s))).concat(file.filter(s => !(other(s, live) && age(other(s, live)) <= age(s)))).filter(s => age(s) < 3 * 3600000);
}

async function fetchWindField(minutesOffset = 0) {
    const shoreWinds = minutesOffset === 0 ? fetchShoreWinds() : null;
    if (_windAskAgain()) {
        try {
            const grids = await _fetchWindGridFromAPI();
            if (grids) {
                _windGridCache = { grids, fetchedAt: Date.now() };
            }
        } catch (e) {
            console.log('Wind grid fetch failed:', e.message);
        }
    }

    // Hour 0 of the answer is the clock hour it was given in, which may not be this one any more.
    const grid = getWindGridAt(Date.now() + Math.max(0, minutesOffset) * 60000);

    // NDBC stations — still fetched from GitHub Pages static JSON
    let stations = [];
    if (minutesOffset === 0) {
        try {
            stations = (await _fetchJsonWithTimeout(`${dataBase()}/wind/stations.json`, 10000)).json || [];
        } catch (e) { /* optional */ }
        // the race plan waits for this answer: not for a slow station
        const shore = await Promise.race([shoreWinds, new Promise(done => setTimeout(() => done(_shoreWinds.got), 1500))]);
        stations = _mergeStations(stations, shore, Date.now());
    }

    if (!grid) return _windGridCache ? { pastEnd: true, error: 'past the end of the wind forecast' } : null;
    return { grid, stations, forecast_hour: grid.forecast_hour };
}

// --- Tide Height Interpolation ---

function _parsePredictions(predictions) {
    const result = [];
    for (const p of predictions) {
        try {
            const t = new Date(p.t.replace(' ', 'T') + 'Z');
            const v = parseFloat(p.v);
            if (!isNaN(t.getTime()) && !isNaN(v)) {
                result.push({ time: t, value: v });
            }
        } catch (e) { /* skip */ }
    }
    result.sort((a, b) => a.time - b.time);
    return result;
}

function _interpolateHeight(predictions, targetTime) {
    const parsed = _parsePredictions(predictions);
    if (!parsed.length) return null;

    for (let i = 0; i < parsed.length - 1; i++) {
        const t0 = parsed[i].time;
        const v0 = parsed[i].value;
        const t1 = parsed[i + 1].time;
        const v1 = parsed[i + 1].value;

        if (targetTime >= t0 && targetTime <= t1) {
            const total = t1 - t0;
            if (total === 0) return v0;
            const frac = (targetTime - t0) / total;
            return Math.round((v0 + frac * (v1 - v0)) * 100) / 100;
        }
    }

    // Outside range — return nearest
    if (targetTime <= parsed[0].time) return parsed[0].value;
    return parsed[parsed.length - 1].value;
}

function _findNextExtreme(predictions, targetTime) {
    const parsed = _parsePredictions(predictions);
    if (parsed.length < 3) return null;

    for (let i = 1; i < parsed.length - 1; i++) {
        const t = parsed[i].time;
        if (t <= targetTime) continue;

        const vPrev = parsed[i - 1].value;
        const v = parsed[i].value;
        const vNext = parsed[i + 1].value;

        if (v >= vPrev && v >= vNext && v > vPrev) {
            return {
                type: 'High',
                time: parsed[i].time.toISOString().slice(0, 16).replace('T', ' '),
                height_ft: Math.round(v * 100) / 100,
            };
        }
        if (v <= vPrev && v <= vNext && v < vPrev) {
            return {
                type: 'Low',
                time: parsed[i].time.toISOString().slice(0, 16).replace('T', ' '),
                height_ft: Math.round(v * 100) / 100,
            };
        }
    }
    return null;
}

async function fetchTideHeights(minutesOffset = 0) {
    const targetTime = new Date(Date.now() + minutesOffset * 60000);
    const { begin, end } = _noaaDateRange(minutesOffset);

    const fetches = Object.entries(TIDE_STATIONS).map(async ([stationId, info]) => {
        try {
            let data = _tideCache.get(stationId);
            if (!data || Date.now() - data.fetchedAt > 6 * 3600000) {
                const url = `${noaaApi()}?begin_date=${begin}&end_date=${end}&station=${stationId}&product=predictions&datum=MLLW&units=english&time_zone=gmt&format=json&interval=6`;
                const { json } = await _fetchJsonWithTimeout(url, 12000);
                if (!json) return null;
                data = { predictions: json.predictions || [], fetchedAt: Date.now() };
                _tideCache.set(stationId, data);
            }

            const height = _interpolateHeight(data.predictions, targetTime);
            const extreme = _findNextExtreme(data.predictions, targetTime);

            return {
                station_id: stationId,
                name: info.name,
                lat: info.lat,
                lon: info.lon,
                height_ft: height,
                next_extreme: extreme,
            };
        } catch (e) {
            return null;
        }
    });

    const all = await Promise.all(fetches);
    return all.filter(r => r !== null);
}

// --- Real-time Water Level Observations ---

async function fetchWaterLevels() {
    const fetches = [...WATER_LEVEL_STATIONS].map(async (stationId) => {
        const cached = _waterLevelCache.get(stationId);
        // On a failed refresh keep the last reading: compareGaugeToPrediction()
        // marks it stale by its own timestamp, so the legend says "stale"
        // instead of going blank (P44).
        const fallback = cached ? { station_id: stationId, ...cached } : null;
        try {
            if (cached && Date.now() - cached.fetchedAt < 10 * 60000) {
                return { station_id: stationId, ...cached };
            }

            const url = `${noaaApi()}?date=latest&station=${stationId}&product=water_level&datum=MLLW&units=english&time_zone=gmt&format=json`;
            const { res, json } = await _fetchJsonWithTimeout(url, 10000);
            if (!json) return fallback;
            if (json.error || !json.data || !json.data.length) return fallback;

            const d = json.data[0];
            const entry = {
                station_id: stationId,
                value: parseFloat(d.v),
                time: d.t,
                sigma: parseFloat(d.s),
                quality: d.q,
                fetchedAt: Date.now(),
            };
            _waterLevelCache.set(stationId, entry);
            return entry;
        } catch (e) {
            return fallback;
        }
    });

    const all = await Promise.all(fetches);
    const result = new Map();
    for (const r of all) {
        if (r && !isNaN(r.value)) result.set(r.station_id, r);
    }
    return result;
}

// A gauge reading older than this is not "real-time" and must not drive the
// flow-confidence verdict (P44). A reading stamped further than
// WATER_LEVEL_MAX_FUTURE_MS ahead of this device's clock means the clock is
// wrong, so its age is unknowable and it is not fresh either.
const WATER_LEVEL_MAX_AGE_MS = 30 * 60000;
const WATER_LEVEL_MAX_FUTURE_MS = 5 * 60000;

// Compare a gauge reading with the tide prediction AT THE READING'S OWN TIME.
// Comparing an old reading with the prediction for now inverts the answer on a
// moving tide: a 3-hour-old reading on a rising king tide read "1.8 ft lower"
// while the gauges were 1.2 ft higher (P44). Returns null for an unparseable
// time; predicted/delta are null when the reading falls outside the prediction
// window (no nearest-value guess).
function compareGaugeToPrediction(stationId, obs, now = Date.now()) {
    const t = new Date(String(obs.time).replace(' ', 'T') + 'Z');
    if (isNaN(t.getTime())) return null;
    const ageMs = now - t.getTime();

    let predicted = null;
    const data = _tideCache.get(stationId);
    if (data) {
        const parsed = _parsePredictions(data.predictions);
        if (parsed.length && t >= parsed[0].time && t <= parsed[parsed.length - 1].time) {
            predicted = _interpolateHeight(data.predictions, t);
        }
    }
    const clockMismatch = ageMs < -WATER_LEVEL_MAX_FUTURE_MS;
    return {
        observed: obs.value,
        predicted,
        delta: predicted == null ? null : Math.round((obs.value - predicted) * 100) / 100,
        ageMin: Math.round(ageMs / 60000),
        fresh: !clockMismatch && ageMs <= WATER_LEVEL_MAX_AGE_MS,
        clockMismatch,
    };
}

// The flow-legend verdict from stations carrying .gauge (compareGaugeToPrediction).
// Only fresh readings with a delta vote. Never returns "nothing": when no
// reading can vote it returns level 'unavailable' with the reason, so the
// legend says why instead of going blank (P44).
//   level:  'high' | 'moderate' | 'low' | 'unavailable'
//   reason: 'no-readings' | 'stale' | 'clock' | 'no-prediction'  (unavailable only)
function flowConfidenceVerdict(stations) {
    const withReading = (stations || []).filter(s => s && s.gauge);
    if (!withReading.length) return { level: 'unavailable', reason: 'no-readings' };

    const voting = withReading.filter(s => s.gauge.fresh && s.gauge.delta != null);
    if (!voting.length) {
        if (withReading.some(s => s.gauge.fresh)) return { level: 'unavailable', reason: 'no-prediction' };
        const aged = withReading.filter(s => !s.gauge.clockMismatch);
        if (!aged.length) return { level: 'unavailable', reason: 'clock' };
        return {
            level: 'unavailable', reason: 'stale',
            newestAgeMin: Math.min(...aged.map(s => s.gauge.ageMin)),
        };
    }

    const sum = voting.reduce((a, s) => a + s.gauge.delta, 0);
    const avgDelta = voting.reduce((a, s) => a + Math.abs(s.gauge.delta), 0) / voting.length;
    return {
        level: avgDelta <= 0.3 ? 'high' : avgDelta <= 0.5 ? 'moderate' : 'low',
        avgDelta,
        sign: sum > 0 ? 'higher' : 'lower',
        used: voting.length,
    };
}

// The number a tide-station marker shows. In real-time mode a FRESH gauge
// reading wins over the prediction — on a king tide or after heavy rain the
// prediction can be more than a foot wrong. A stale or clock-mismatched reading
// never takes over: it falls back to the prediction, labelled as such, rather
// than drawing an old measurement as current (P44). In forecast mode there is
// no measurement of the future, so it is always the prediction.
//   returns { value: number|null, source: 'measured'|'predicted', ageMin? }
function tideMarkerReading(station, forecastMinutes) {
    const g = station && station.gauge;
    if (forecastMinutes === 0 && g && g.fresh && Number.isFinite(g.observed)) {
        return { value: g.observed, source: 'measured', ageMin: g.ageMin };
    }
    const h = station ? station.height_ft : null;
    return { value: Number.isFinite(h) ? h : null, source: 'predicted' };
}

// --- Tidal Current Interpolation ---

function _interpolateCurrent(predictions, targetTime) {
    if (!predictions || !predictions.length) return null;

    const parsed = [];
    for (const p of predictions) {
        try {
            const t = new Date(p.Time.replace(' ', 'T') + 'Z');
            const vel = parseFloat(p.Velocity_Major);
            const floodDir = parseFloat(p.meanFloodDir || 0);
            const ebbDir = parseFloat(p.meanEbbDir || 180);
            if (!isNaN(t.getTime()) && !isNaN(vel)) {
                parsed.push({ time: t, velocity: vel, floodDir, ebbDir });
            }
        } catch (e) { /* skip */ }
    }

    parsed.sort((a, b) => a.time - b.time);
    if (!parsed.length) return null;

    // Find surrounding predictions
    let before = null;
    let after = null;

    for (let i = 0; i < parsed.length; i++) {
        if (parsed[i].time <= targetTime) {
            before = parsed[i];
            if (i + 1 < parsed.length) after = parsed[i + 1];
        } else if (before === null) {
            // targetTime is before all predictions
            const p = parsed[0];
            return {
                speed: Math.round(Math.abs(p.velocity) * 100) / 100,
                direction: p.velocity >= 0 ? p.floodDir : p.ebbDir,
                type: p.velocity >= 0 ? 'flood' : 'ebb',
                velocity: Math.round(p.velocity * 100) / 100,
            };
        } else {
            break;
        }
    }

    if (!before) return null;

    if (!after) {
        return {
            speed: Math.round(Math.abs(before.velocity) * 100) / 100,
            direction: before.velocity >= 0 ? before.floodDir : before.ebbDir,
            type: before.velocity >= 0 ? 'flood' : 'ebb',
            velocity: Math.round(before.velocity * 100) / 100,
        };
    }

    // Linear interpolation
    const total = after.time - before.time;
    if (total === 0) {
        const p = before;
        return {
            speed: Math.round(Math.abs(p.velocity) * 100) / 100,
            direction: p.velocity >= 0 ? p.floodDir : p.ebbDir,
            type: p.velocity >= 0 ? 'flood' : 'ebb',
            velocity: Math.round(p.velocity * 100) / 100,
        };
    }

    const frac = (targetTime - before.time) / total;
    const vel = before.velocity + frac * (after.velocity - before.velocity);
    const direction = vel >= 0 ? before.floodDir : before.ebbDir;

    return {
        speed: Math.round(Math.abs(vel) * 100) / 100,
        direction: direction,
        type: vel >= 0 ? 'flood' : 'ebb',
        velocity: Math.round(vel * 100) / 100,
    };
}

async function fetchCurrents(minutesOffset = 0) {
    const targetTime = new Date(Date.now() + minutesOffset * 60000);
    const { begin, end } = _noaaDateRange(minutesOffset);

    const fetches = Object.entries(CURRENT_STATIONS).map(async ([stationId, info]) => {
        try {
            let data = _currentCache.get(stationId);
            if (!data || Date.now() - data.fetchedAt > 6 * 3600000) {
                const url = `${noaaApi()}?begin_date=${begin}&end_date=${end}&station=${stationId}&product=currents_predictions&units=english&time_zone=gmt&format=json&interval=6`;
                const { json } = await _fetchJsonWithTimeout(url, 12000);
                if (!json) return null;
                const preds = (json.current_predictions && json.current_predictions.cp) || json.predictions || [];
                data = { predictions: preds, fetchedAt: Date.now() };
                _currentCache.set(stationId, data);
            }

            const current = _interpolateCurrent(data.predictions, targetTime);
            if (!current) return null;

            return {
                station_id: stationId,
                name: info.name,
                lat: info.lat,
                lon: info.lon,
                ...current,
            };
        } catch (e) {
            return null;
        }
    });

    const all = await Promise.all(fetches);
    return all.filter(r => r !== null);
}

// --- Data meta / freshness ---

async function fetchMeta() {
    try {
        return (await _fetchJsonWithTimeout(`${dataBase()}/meta.json`, 10000)).json;
    } catch (e) {
        return null;
    }
}

// --- Offline download ---

const DL_AT_ONCE = 3;              // files at a time: one by one, 100 of them wait a minute for nothing but the link's delay
const DL_FILE_MS = 30000;          // with nothing arriving
const DL_LOST = 6;                 // so many hours in a row not to be had: the link is gone, the rest are gaps

async function downloadAllForOffline(onProgress, onCategory) {
    const { begin, end } = _noaaDateRange(0);
    const HOURS = 49, totalItems = 2 * HOURS + 1 + Object.keys(TIDE_STATIONS).length + Object.keys(CURRENT_STATIONS).length + 3;
    let completed = 0;

    function tick(to = completed + 1) {
        completed = to;
        if (onProgress) onProgress(completed, totalItems);
    }

    async function _tryHour(h, dir) {
        // → { ok: true, data } | { notFound: true } | { failed: true }
        try {
            const url = `${dataBase()}/${dir}/hour_${String(h).padStart(2, '0')}.json`, held = await _savedSfbofs(url);
            if (held) return { ok: true, data: held };
            // 'reload': from the network, or not at all. A copy already on this device is not a download.
            const { res, json } = await _fetchJsonWithTimeout(url, DL_FILE_MS, { cache: 'reload' });
            if (res.status === 404) return { notFound: true };
            return json ? { ok: true, data: json } : { failed: true };
        } catch (e) {
            return { failed: true };
        }
    }

    // One run's hours 0-48. A 404 means the run genuinely has fewer hours: stop there. Anything else (timeout, 5xx) is a
    // transient fault: retry once, and if it still fails the hour is a GAP and the sweep goes on. Bailing out on a blip
    // at hour 20 silently capped coverage at 20 h and reported it as if that were the run's real extent.
    async function _sweep(dir, hours) {
        const got = new Map();     // hour -> model run
        let last = hours, lost = 0;
        const fetchHours = (todo, first) => Promise.all(Array.from({ length: DL_AT_ONCE }, async () => {
            while (todo.length && todo[0] < last && lost < DL_LOST) {
                const h = todo.shift();
                let r = await _tryHour(h, dir);
                if (r.failed) r = await _tryHour(h, dir);
                if (first) tick();
                if (r.notFound) last = Math.min(last, h);
                else if (r.ok) { got.set(h, r.data.model_run); lost = 0; }
                else lost++;
            }
        }));
        await fetchHours(Array.from({ length: hours }, (_, h) => h), true);
        // A new run came out on the way: the hours of the old one again, once. An hour number of another run is another
        // time, so what is still old counts as a gap.
        const at = (run) => +(_parseSfbofsRunTime(run) || 0), newest = Math.max(0, ...Array.from(got.values(), at));
        const old = () => Array.from(got.keys()).filter((h) => at(got.get(h)) < newest).sort((a, b) => a - b);
        if (old().length) await fetchHours(old(), false);
        for (const h of old()) got.delete(h);
        const hs = Array.from(got.keys()).filter((h) => h < last).sort((a, b) => a - b), gaps = [];
        for (let h = 0; h < last; h++) if (!got.has(h)) gaps.push(h);
        return { count: hs.length, maxHour: hs.length ? hs[hs.length - 1] : -1, gaps, modelRun: hs.length ? got.get(hs[0]) : null };
    }

    const flow = await _sweep('sfbofs', HOURS), flowOk = flow.count;
    if (flow.modelRun) _noteSfbofsRun(_parseSfbofsRunTime(flow.modelRun));
    tick(HOURS);
    await _sweep('sfbofs_gg', flow.maxHour + 1);      // the 100 m grid near the Gate, for the race plan
    tick(2 * HOURS);
    if (onCategory) onCategory('flow', flowOk > 0 ? flow : false);

    // NDBC stations (still static JSON)
    try { await _fetchJsonWithTimeout(`${dataBase()}/wind/stations.json`, 10000); } catch (e) {}
    tick();

    // current and wind down the coast, for the plan to Monterey
    for (const f of ['currents', 'wind']) {
        try { await _fetchJsonWithTimeout(`${dataBase()}/coast/${f}.json`, DL_FILE_MS, { cache: 'reload' }); } catch (e) {}
        tick();
    }

    // NOAA API (the SW caches each response). Counted only with a real answer: offline the SW says 503, which is no error thrown.
    async function _noaa(stations, product) {
        let n = 0;
        for (const stationId of Object.keys(stations)) {
            try {
                const { json } = await _fetchJsonWithTimeout(`${noaaApi()}?begin_date=${begin}&end_date=${end}&station=${stationId}&${product}&units=english&time_zone=gmt&format=json&interval=6`, 12000);
                if (json && !json.error) n++;
            } catch (e) {}
            tick();
        }
        return n;
    }
    const tidesOk = await _noaa(TIDE_STATIONS, 'product=predictions&datum=MLLW');
    if (onCategory) onCategory('tides', tidesOk > 0);
    const currOk = await _noaa(CURRENT_STATIONS, 'product=currents_predictions');
    if (onCategory) onCategory('currents', currOk > 0);

    // Wind grid
    let windOk = 0;
    try {
        const windResult = await _fetchWindGridFromAPI({ cache: 'reload' });
        if (windResult) { windOk++; _windGridCache = { grids: windResult, fetchedAt: Date.now() }; }
    } catch (e) {}
    tick();
    if (onCategory) onCategory('wind', windOk > 0);

    return { flowOk, tidesOk, currOk, windOk };
}

// The wind held for a time by the clock (ms), or null outside its hours. getWindGridForHour counts from when the forecast was made.
function getWindGridAt(ms) {
    if (!_windGridCache) return null;
    return getWindGridForHour(Math.max(0, Math.floor(ms / 3600000) - Math.floor(_windMadeAt(_windGridCache) / 3600000)));
}

function getWindGridForHour(hour) {
    if (_windGridCache && _windGridCache.grids.has(hour)) {
        return _windGridCache.grids.get(hour);
    }
    return null;
}

function getSfbofsRunTime() {
    return _sfbofsRunTime;
}

// --- The current down the coast to Monterey, for the race plan: NOAA's West Coast model (fetch_coast.py), one run a day ---

// Made at 03 UTC and out some hours later: the newest can rightly be a day and a half old, no more
const COAST_RUN_STALE_HOURS = 36;
let _coastCache = null; // { data, fetchedAt }
let _coastWind = null;

/** The wind down the coast, every 3 km (fetch_wind.py), or null. The caller looks at its age: runs[0].
 *  A refresh that fails gives the one we had, here and below: it carries its own clock. */
async function fetchCoastWind() {
    try {
        const { json } = await _fetchJsonWithTimeout(`${dataBase()}/coast/wind.json`, 30000);
        if (json && json.t && json.t.length > 1 && json.e.length === json.t.length) _coastWind = json;
    } catch (e) { /* the one we had */ }
    return _coastWind;
}

/** The file, or { stale: true, runAgeHours } for a run too old to use, or null. */
async function fetchCoastCurrents() {
    if (!_coastCache || Date.now() - _coastCache.fetchedAt > 3600000) {
        try {
            const { json } = await _fetchJsonWithTimeout(`${dataBase()}/coast/currents.json`, 30000);
            if (json && json.run && json.t && json.t.length === json.u.length) _coastCache = { data: json, fetchedAt: Date.now() };
        } catch (e) { /* the one we had */ }
        if (!_coastCache) return null;
    }
    const age = (Date.now() / 1000 - _coastCache.data.run) / 3600;
    if (age > COAST_RUN_STALE_HOURS) { _coastCache = null; return { stale: true, runAgeHours: Math.round(age) }; }
    return _coastCache.data;
}

// --- HYCOM Ocean Currents (for coastal routing outside SF Bay) ---
// Fetched server-side by GitHub Actions, deployed as static JSON.

let _hycomCache = null; // { grids: Map<hour, {u,v,bounds,nx,ny}>, fetchedAt }

async function fetchHycomCurrents() {
    if (_hycomCache && (Date.now() - _hycomCache.fetchedAt) < 3600000) {
        return _hycomCache;
    }

    try {
        const { json: data } = await _fetchJsonWithTimeout(`${dataBase()}/hycom/currents.json`, 15000);
        if (!data) return null;

        const grids = new Map();
        for (const [hourStr, grid] of Object.entries(data.hours)) {
            grids.set(parseInt(hourStr), grid);
        }

        _hycomCache = { grids, fetchedAt: Date.now() };
        console.log(`HYCOM loaded: ${grids.size} time steps, ${data.ny}x${data.nx} grid`);
        return _hycomCache;
    } catch (e) {
        console.warn('HYCOM fetch failed:', e);
        return null;
    }
}

function getHycomGridForHour(hour) {
    if (!_hycomCache) return null;
    const h = Math.round(hour / 3) * 3;
    return _hycomCache.grids.get(h) || null;
}
