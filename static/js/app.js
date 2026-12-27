// --- Config ---
const APP_BUILD = '6ea2bd0';  // git commit hash — updated on each deploy
let OWN_MMSI = 338361814;
window.OWN_MMSI = OWN_MMSI;
const OWN_NAME = 'TYPON';
const TRACK_HOURS = 0.5;
const STALE_MINUTES = 10;
const MAX_VESSELS = 50;

/**
 * The one place a vessel's label is decided, so the popup, the side panel, the
 * radar and the accessibility labels cannot drift apart.
 *
 * Goes through VesselNames, which resolves a name the receiver has not sent yet
 * from the local database — AIS broadcasts identity far more rarely than
 * position, and in replay the store resets at every file boundary, so without
 * this most contacts read as bare MMSIs.
 *
 * Returns a PLAIN string. Anything that interpolates it into HTML must use
 * vesselLabelHtml() instead — stripping angle brackets is not enough for
 * attribute context, which is where the reachable P19 sink is.
 */
// Load the name seed once, fire-and-forget. It resolves names the receiver has
// not broadcast yet. Never awaited and never fatal: a missing file must degrade
// to MMSI labels, not gate the map or the AIS feed (compare P14, where an
// un-timed config fetch wedged both).
if (typeof VesselNames !== 'undefined') {
    VesselNames.load('vessel_names.json').then((n) => {
        if (n) console.info(`[names] ${n} vessel names loaded;`,
            JSON.stringify(VesselNames.stats()));
    });
}

function vesselLabel(v) {
    if (!v) return 'Unknown vessel';
    if (v.mmsi === OWN_MMSI) return OWN_NAME;
    return typeof VesselNames !== 'undefined'
        ? VesselNames.displayName(v)
        : (v.name || v.shipname || `MMSI ${v.mmsi}`);
}

/**
 * The same label, escaped for interpolation into HTML.
 *
 * Use this — never vesselLabel() — anywhere the result lands in a template
 * literal that becomes innerHTML. The AIS 6-bit charset passes values 32-63
 * straight through, so `"` is a legal name byte; a name of `X" onclick=alert(1)`
 * fits the 20-char Type 5 field and escapes an aria-label="…" attribute without
 * needing a single angle bracket. It would also persist into localStorage and
 * the seed file, firing on every load. P19, one layer out from the legend.
 */
function vesselLabelHtml(v) {
    const s = vesselLabel(v);
    return typeof VesselNames !== 'undefined'
        ? VesselNames.escapeHtml(s)
        : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Boat-mode runtime config. Pi serves /config.json; GH Pages 404s, so the app
// falls through to today's web-mode defaults. Started immediately so the fetch
// is in flight while the rest of the script parses.
window.APP_CONFIG = window.APP_CONFIG || null;
const CONFIG_TIMEOUT_MS = 2500;
const _configPromise = (async () => {
    // P14. Hard abort budget. AIS, NMEA and the first environmental loads all wait
    // on this promise, and a *hanging* (not failing) request — captive-portal
    // marina WiFi is the canonical trigger — would leave the app with no AIS
    // and no NMEA indefinitely, with the status pill never updating.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS);
    try {
        const res = await fetch('/config.json', { cache: 'no-store', signal: controller.signal });
        if (res.ok) {
            window.APP_CONFIG = await res.json();
        }
    } catch (e) { /* offline, 404 or timed out — fall through to web mode */ }
    finally { clearTimeout(timer); }
    if (!window.APP_CONFIG) {
        window.APP_CONFIG = { mode: 'web', useCloudAIS: true };
    }
    if (Number.isFinite(window.APP_CONFIG.ownMmsi)) {
        OWN_MMSI = window.APP_CONFIG.ownMmsi;
        window.OWN_MMSI = OWN_MMSI;
    }
    return window.APP_CONFIG;
})();

// --- State ---
const vessels = new Map();       // mmsi → vessel data
const markers = new Map();       // mmsi → Leaflet marker
const trackLines = new Map();    // mmsi → Leaflet polyline
const currentMarkers = new Map(); // station_id → Leaflet marker
let currentStationsData = [];    // latest current station data from API
let currentLayer = null;         // Leaflet layer group for currents
let ownPosition = null;
window.ownPosition = null;
let ownVessel = null;  // full own vessel data (for SOG/COG)
let nmeaOwnPosition = null;  // from NMEA GPS for competitor labels
let competitorLabelsOn = false;  // toggle for competitor labels on map
let messageCount = 0;
const hiddenVessels = new Set();  // mmsi values of vessels hidden from map

// --- Forecast time shift ---
let forecastMinutes = 0;  // 0 = real-time, >0 = minutes into the future
let _forecastAsk = 0;     // goes up each time another time is asked for: an answer to an earlier ask is not drawn
let autoRefreshTimers = { currents: null, field: null, wind: null, tide: null };
let tidalFlow = null;  // initialized later after TidalFlowOverlay loads
let windOverlay = null;  // initialized later after WindOverlay loads

// --- Color mapping ---
const TYPE_COLORS = {
    'Sailing/Pleasure': '#3498db',
    'Cargo': '#2ecc71',
    'Tanker': '#e74c3c',
    'Passenger': '#9b59b6',
    'Fishing/Towing/Dredging': '#f1c40f',
    'High Speed Craft': '#e67e22',
    'Wing in Ground': '#1abc9c',
    'Special Craft': '#e67e22',
};
const DEFAULT_COLOR = '#95a5a6';
const OWN_COLOR = '#f39c12';

function _mapCenterPos() {
    const c = map.getCenter();
    return { lat: c.lat, lon: c.lng };
}

function getVesselColor(vessel) {
    if (vessel.mmsi === OWN_MMSI) return OWN_COLOR;
    return TYPE_COLORS[vessel.ship_category] || DEFAULT_COLOR;
}

function getTypeCssClass(category) {
    if (!category) return 'type-unknown';
    if (category.includes('Sailing') || category.includes('Pleasure')) return 'type-sailing';
    if (category.includes('Cargo')) return 'type-cargo';
    if (category.includes('Tanker')) return 'type-tanker';
    if (category.includes('Passenger')) return 'type-passenger';
    if (category.includes('Fishing')) return 'type-fishing';
    return 'type-other';
}

// --- Haversine distance (nautical miles) ---
function haversineNm(lat1, lon1, lat2, lon2) {
    const R = 3440.065; // Earth radius in nm
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
}

// --- Bearing from own vessel ---
function bearingTo(lat1, lon1, lat2, lon2) {
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const y = Math.sin(dLon) * Math.cos(lat2 * Math.PI / 180);
    const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
        Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos(dLon);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// --- CPA / TCPA calculation ---
// Returns { tcpa (minutes), cpa (nm), closing (bool), label (string) }
function computeCpaTcpa(own, target) {
    if (!own || !target) return null;
    if (own.lat == null || target.lat == null) return null;
    if (own.sog == null || target.sog == null) return null;
    if (own.cog == null || target.cog == null) return null;

    // Convert positions to flat nm coordinates (approximate, fine for short distances)
    const cosLat = Math.cos((own.lat + target.lat) / 2 * Math.PI / 180);
    const dx = (target.lon - own.lon) * 60 * cosLat;  // nm east
    const dy = (target.lat - own.lat) * 60;            // nm north

    // Velocity vectors (nm/min)
    const ownVx = own.sog / 60 * Math.sin(own.cog * Math.PI / 180);
    const ownVy = own.sog / 60 * Math.cos(own.cog * Math.PI / 180);
    const tgtVx = target.sog / 60 * Math.sin(target.cog * Math.PI / 180);
    const tgtVy = target.sog / 60 * Math.cos(target.cog * Math.PI / 180);

    // Relative position and velocity
    const rx = dx;
    const ry = dy;
    const rvx = tgtVx - ownVx;
    const rvy = tgtVy - ownVy;

    const rvSq = rvx * rvx + rvy * rvy;

    // Both stationary or same course/speed
    if (rvSq < 0.0000001) {
        const dist = Math.sqrt(dx * dx + dy * dy);
        return { tcpa: Infinity, cpa: dist, closing: false, label: 'Parallel' };
    }

    // TCPA = -(r · rv) / |rv|²
    const tcpa = -(rx * rvx + ry * rvy) / rvSq;  // in minutes

    // CPA distance
    const cpx = rx + rvx * tcpa;
    const cpy = ry + rvy * tcpa;
    const cpa = Math.sqrt(cpx * cpx + cpy * cpy);

    const currentDist = Math.sqrt(dx * dx + dy * dy);
    const closing = tcpa > 0;

    let label;
    if (tcpa <= 0) {
        label = 'Diverging';
    } else if (cpa < 0.1 && tcpa < 30) {
        // Very close approach within 30 min
        label = `COLLISION RISK ${formatTime(tcpa)}`;
    } else if (cpa < 0.5 && tcpa < 60) {
        label = `Close approach ${formatTime(tcpa)} (${cpa.toFixed(1)} nm)`;
    } else {
        label = `CPA ${formatTime(tcpa)} (${cpa.toFixed(1)} nm)`;
    }

    return { tcpa, cpa, closing, label };
}

function formatTime(minutes) {
    if (minutes === Infinity) return '--';
    if (minutes < 1) return '<1 min';
    if (minutes < 60) return `${Math.round(minutes)} min`;
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatAgo(timestamp) {
    const sec = Math.floor((Date.now() - timestamp) / 1000);
    if (sec < 5) return 'just now';
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    return `${hr}h ${min % 60}m ago`;
}

// --- Create vessel arrow icon ---
function createVesselIcon(vessel) {
    const color = getVesselColor(vessel);
    const isOwn = vessel.mmsi === OWN_MMSI;
    const size = isOwn ? 28 : 20;
    const heading = vessel.heading || vessel.cog || 0;

    if (!isOwn) {
        const svg = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <g transform="rotate(${heading}, 12, 12)">
                <path d="M12 2 L6 20 L12 16 L18 20 Z" fill="${color}" stroke="rgba(0,0,0,0.4)" stroke-width="1"/>
            </g>
        </svg>`;
        return L.divIcon({
            html: svg,
            className: 'vessel-icon' + (vessel.ship_category && !/^(Unknown|Sailing|Pleasure)/.test(vessel.ship_category) ? ' vessel-ship' : ''),
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
        });
    }

    // Own vessel: larger canvas with three directional arrows
    const ownSize = 150;
    const cx = ownSize / 2;
    const cy = ownSize / 2;
    const boatR = 14;  // vessel triangle size
    const headingDeg = vessel.heading != null && vessel.heading < 360 ? vessel.heading : null;
    const cogDeg = vessel.cog != null && vessel.cog < 360 ? vessel.cog : null;
    const boatRotation = headingDeg != null ? headingDeg : (cogDeg != null ? cogDeg : 0);

    // Get tidal current at own vessel position
    let tideDeg = null;
    let tideSpeed = 0;
    if (tidalFlow && vessel.lat != null) {
        const tc = tidalFlow._interpolateAt(vessel.lat, vessel.lon);
        if (tc && tc.speed > 0.05) {
            tideDeg = (Math.atan2(tc.vx, tc.vy) * 180 / Math.PI + 360) % 360;
            tideSpeed = tc.speed;
        }
    }

    // Get wind at own vessel position
    let windDeg = null;
    let windSpeed = 0;
    if (windOverlay && vessel.lat != null) {
        const w = windOverlay.interpolateAt(vessel.lat, vessel.lon);
        if (w && w.speed > 0.5) {
            windDeg = w.dir;
            windSpeed = w.speed;
        }
    }

    // Arrow line builder: from center outward at given angle
    const arrowLen = 55;
    function arrowAt(deg, len) {
        const rad = (deg - 90) * Math.PI / 180;  // SVG: 0° = up → rotate from east
        const ex = cx + Math.cos(rad) * len;
        const ey = cy + Math.sin(rad) * len;
        // Arrowhead
        const headLen = 10;
        const headAng = 25 * Math.PI / 180;
        const ax1 = ex - headLen * Math.cos(rad - headAng);
        const ay1 = ey - headLen * Math.sin(rad - headAng);
        const ax2 = ex - headLen * Math.cos(rad + headAng);
        const ay2 = ey - headLen * Math.sin(rad + headAng);
        return `<line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}"/>` +
               `<polygon points="${ex},${ey} ${ax1},${ay1} ${ax2},${ay2}"/>`;
    }

    // Build arrow SVG groups
    let arrows = '';
    // 1. Heading arrow (white, dashed) — where the bow is pointing
    if (headingDeg != null) {
        arrows += `<g class="own-arrow-heading" stroke="#ffffff" fill="#ffffff" stroke-width="1.5" stroke-dasharray="3 2" opacity="0.8">${arrowAt(headingDeg, arrowLen)}</g>`;
    }
    // 2. COG arrow (green, solid) — where the vessel is actually moving
    if (cogDeg != null) {
        arrows += `<g class="own-arrow-cog" stroke="#2ecc71" fill="#2ecc71" stroke-width="2" opacity="0.9">${arrowAt(cogDeg, arrowLen)}</g>`;
    }
    // 3. Tide arrow (cyan) — direction of tidal current push
    if (tideDeg != null) {
        const tideLen = Math.min(arrowLen, Math.max(25, tideSpeed * 20));
        arrows += `<g class="own-arrow-tide" stroke="#00d4ff" fill="#00d4ff" stroke-width="1.5" opacity="0.85">${arrowAt(tideDeg, tideLen)}</g>`;
    }
    // 4. Wind arrow (purple, dashed) — wind direction
    if (windDeg != null) {
        const windLen = Math.min(arrowLen, Math.max(25, windSpeed * 2.5));
        arrows += `<g class="own-arrow-wind" stroke="#aa46be" fill="#aa46be" stroke-width="1.5" stroke-dasharray="4 2" opacity="0.8">${arrowAt(windDeg, windLen)}</g>`;
    }

    const rings = `
        <circle class="own-ring-outer" cx="${cx}" cy="${cy}" r="26" fill="none"
                stroke="${color}" stroke-width="1.5" opacity="0.35"/>
        <circle class="own-ring-inner" cx="${cx}" cy="${cy}" r="19" fill="none"
                stroke="${color}" stroke-width="2" opacity="0.85"/>`;

    const svg = `<svg width="${ownSize}" height="${ownSize}" viewBox="0 0 ${ownSize} ${ownSize}" xmlns="http://www.w3.org/2000/svg">
        ${arrows}
        ${rings}
        <g transform="translate(${cx}, ${cy}) rotate(${boatRotation}) translate(-12, -12)">
            <path d="M12 2 L6 20 L12 16 L18 20 Z" fill="${color}" stroke="rgba(0,0,0,0.5)" stroke-width="1"/>
        </g>
    </svg>`;

    return L.divIcon({
        html: svg,
        className: 'vessel-icon own-vessel-icon',
        iconSize: [ownSize, ownSize],
        iconAnchor: [cx, cy],
    });
}

// --- Map setup ---
const map = L.map('map', {
    center: [37.81, -122.41],  // SF Bay default
    zoom: 13,
    zoomControl: true,
});

// Click anywhere on map to see tide, wind, distance info
map.on('click', (e) => {
    const lat = e.latlng.lat;
    const lon = e.latlng.lng;
    let rows = `<div class="popup-row"><span class="popup-label">Position</span><span class="popup-value">${lat.toFixed(5)}°, ${lon.toFixed(5)}°</span></div>`;

    // Forecast time
    if (forecastMinutes > 0) {
        const target = new Date(Date.now() + forecastMinutes * 60000);
        const fTime = target.toLocaleString('en-US', {
            weekday: 'short', month: 'short', day: 'numeric',
            hour: 'numeric', minute: '2-digit',
            timeZone: 'America/Los_Angeles'
        });
        rows += `<div class="popup-row"><span class="popup-label">Forecast time</span><span class="popup-value" style="color:#f39c12">${fTime}</span></div>`;
    } else {
        rows += `<div class="popup-row"><span class="popup-label">Forecast time</span><span class="popup-value">Now</span></div>`;
    }

    // Tidal current
    if (typeof tidalFlow !== 'undefined' && tidalFlow) {
        const tc = tidalFlow._interpolateAt(lat, lon);
        if (tc && tc.speed > 0.01) {
            const dir = (Math.atan2(tc.vx, tc.vy) * 180 / Math.PI + 360) % 360;
            rows += `<div class="popup-row"><span class="popup-label">Current</span><span class="popup-value">${tc.speed.toFixed(2)} kn / ${dir.toFixed(0)}°</span></div>`;
        } else {
            rows += `<div class="popup-row"><span class="popup-label">Current</span><span class="popup-value">—</span></div>`;
        }
    }

    // Wind
    if (forecastMinutes > 48 * 60) {
        rows += `<div class="popup-row"><span class="popup-label">Wind</span><span class="popup-value" style="color:#4a6a8a">Not available beyond 48h</span></div>`;
    } else if (windOverlay) {
        const w = windOverlay.interpolateAt(lat, lon);
        if (w) {
            const gustStr = w.gust > 0 ? ` (gust ${w.gust.toFixed(0)})` : '';
            rows += `<div class="popup-row"><span class="popup-label">Wind</span><span class="popup-value">${w.speed.toFixed(1)} kn / ${w.dir.toFixed(0)}°${gustStr}</span></div>`;
        } else {
            rows += `<div class="popup-row"><span class="popup-label">Wind</span><span class="popup-value">—</span></div>`;
        }
    }

    // Distance & ETA from own vessel
    if (ownPosition) {
        const dist = haversineNm(ownPosition.lat, ownPosition.lon, lat, lon);
        const brg = bearingTo(ownPosition.lat, ownPosition.lon, lat, lon);
        rows += `<div class="popup-row"><span class="popup-label">Distance</span><span class="popup-value">${dist.toFixed(2)} nm / ${brg.toFixed(0)}°</span></div>`;

        if (ownVessel && ownVessel.sog > 0.5) {
            const hours = dist / ownVessel.sog;
            const h = Math.floor(hours);
            const m = Math.round((hours - h) * 60);
            rows += `<div class="popup-row"><span class="popup-label">ETA</span><span class="popup-value">${h}h ${m}m @ ${ownVessel.sog.toFixed(1)} kn</span></div>`;
        }
    }

    L.popup({ className: 'vessel-popup', maxWidth: 240 })
        .setLatLng(e.latlng)
        .setContent(`<div class="popup-content"><h3>Map Info</h3>${rows}</div>`)
        .openOn(map);
});

// Tile layers — CDN URLs on the deployed site and in local dev, Pi-served
// on-disk tiles on the boat.
//
// `download_offline.py` only downloads DEFAULT_ZOOM_RANGE = (10, 15), so when
// we serve from disk every layer is clamped with min/maxNativeZoom: Leaflet
// then upscales z15 imagery past 15 instead of 404ing every tile and painting
// a black canvas (routine when zooming in to pick a slip or a mark).
const LOCAL_TILE_MIN_Z = 10;
const LOCAL_TILE_MAX_Z = 15;

// P15. True only when the basemap should come from static/tiles/. That directory is
// gitignored and empty unless download_offline.py has been run, so localhost
// dev (`python -m http.server --directory static`) must keep hitting the CDN —
// the old `!hostname.endsWith('github.io')` test captured it and showed a blank
// basemap with no explanation.
//
// /config.json is authoritative but resolves *after* this file parses (the
// layers below are constructed at module scope and added to the map
// immediately), so consult it if it happens to be there and otherwise fall back
// to the hostname test. The two agree for both real deployments; the
// reconciliation below covers the case where they don't.
function _serveTilesFromDisk() {
    const cfg = window.APP_CONFIG;
    if (cfg && cfg.mode) return cfg.mode === 'boat';
    const h = location.hostname;
    if (!h || h.endsWith('github.io')) return false;
    if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return false;
    return true;
}

function _tileTemplates(fromDisk) {
    return {
        // Dark base: Esri World Dark Gray Canvas. CartoDB's dark_all now stamps
        // "API KEY REQUIRED" over unregistered traffic; Esri's tiles are keyless.
        dark: fromDisk ? 'tiles/dark/{z}/{x}/{y}.png' : 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        osm:  fromDisk ? 'tiles/osm/{z}/{x}/{y}.png'  : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        sea:  fromDisk ? 'tiles/sea/{z}/{x}/{y}.png'  : 'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png',
    };
}

// "No clamp" must be undefined, Leaflet's default. Its _clampZoom tests
// `!== undefined`, so null passes and `null < 13` clamps every request to z0:
// Dark and Street drew one world tile on the web from 0aab17b until this fix.
// cdn.maxZ: deepest zoom the CDN serves; past it Leaflet scales tiles up.
// On disk, minZoom stops the layer one level below the local tiles: below
// minNativeZoom Leaflet fetches z10 tiles over an area 4x larger per level
// out (~1,300 at z7), which froze the tab and flooded the Pi.
function _nativeZoomOpts(fromDisk, cdn = {}) {
    return fromDisk
        ? { minNativeZoom: LOCAL_TILE_MIN_Z, maxNativeZoom: LOCAL_TILE_MAX_Z, minZoom: LOCAL_TILE_MIN_Z - 1 }
        : { minNativeZoom: undefined, maxNativeZoom: cdn.maxZ, minZoom: cdn.minZ ?? 0 };
}

let _tilesFromDisk = _serveTilesFromDisk();
const _tpl = _tileTemplates(_tilesFromDisk);

const darkLayer = L.tileLayer(_tpl.dark, {
    attribution: '&copy; Esri',
    maxZoom: 16,
    ..._nativeZoomOpts(_tilesFromDisk),
});

const osmLayer = L.tileLayer(_tpl.osm, {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
    ..._nativeZoomOpts(_tilesFromDisk),
});

const seaLayer = L.tileLayer(_tpl.sea, {
    attribution: '&copy; OpenSeaMap',
    maxZoom: 18,
    opacity: 0.8,
    ..._nativeZoomOpts(_tilesFromDisk),
});

// NOAA Nautical Charts — ENC display with traditional paper chart symbols
// Online: ArcGIS MapServer tile cache (lod = Leaflet z - 2, y-then-x ordering).
// Offline: local tiles saved as /tiles/noaa/{z}/{x}/{y}.png by download_offline.py.
const noaaChart = L.TileLayer.extend({
    getTileUrl: function(coords) {
        if (_tilesFromDisk) {
            return `tiles/noaa/${coords.z}/${coords.x}/${coords.y}.png`;
        }
        const lod = coords.z - 2;
        if (lod < 0) return '';
        return `https://gis.charttools.noaa.gov/arcgis/rest/services/MarineChart_Services/NOAACharts/MapServer/tile/${lod}/${coords.y}/${coords.x}`;
    }
});
// NOAA's tile cache is lod = z - 2, and stops at lod 14 (z16); z17+ is 404,
// so scale z16 up.
const NOAA_CDN_ZOOM = { minZ: 2, maxZ: 16 };
// TileLayer's signature is (url, options): passing options first silently
// dropped all of them, including the offline z10-15 clamp (P15).
const noaaChartLayer = new noaaChart('', {
    attribution: '&copy; NOAA',
    maxZoom: 18,
    ..._nativeZoomOpts(_tilesFromDisk, NOAA_CDN_ZOOM),
});

// /config.json lands after the layers above were built from the hostname guess.
// If it disagrees, re-point them rather than leaving the basemap wrong.
_configPromise.then(() => {
    const fromDisk = _serveTilesFromDisk();
    if (fromDisk === _tilesFromDisk) return;
    _tilesFromDisk = fromDisk;
    const tpl = _tileTemplates(fromDisk);
    const nz = _nativeZoomOpts(fromDisk);
    for (const [layer, url] of [[darkLayer, tpl.dark], [osmLayer, tpl.osm], [seaLayer, tpl.sea]]) {
        Object.assign(layer.options, nz);
        layer.setUrl(url);
    }
    Object.assign(noaaChartLayer.options, _nativeZoomOpts(fromDisk, NOAA_CDN_ZOOM));
    noaaChartLayer.redraw();
});


// Current arrows layer group
currentLayer = L.layerGroup().addTo(map);

// Default: NOAA chart base only
noaaChartLayer.addTo(map);

L.control.layers({
    'NOAA Chart': noaaChartLayer,
    'Dark': darkLayer,
    'Street': osmLayer,
}, {
    'Nautical Marks': seaLayer,
    'Currents': currentLayer,
}, { position: 'topleft' }).addTo(map);

// --- Popup content ---
function buildPopupHtml(v) {
    const distNm = ownPosition && v.mmsi !== OWN_MMSI
        ? haversineNm(ownPosition.lat, ownPosition.lon, v.lat, v.lon) : null;
    const dist = distNm != null ? distNm.toFixed(1) + ' nm' : '—';
    const bearing = ownPosition && v.mmsi !== OWN_MMSI
        ? bearingTo(ownPosition.lat, ownPosition.lon, v.lat, v.lon).toFixed(0) + '°'
        : '—';
    const eta = (distNm != null && ownVessel && ownVessel.sog > 0.5)
        ? formatTime(distNm / ownVessel.sog * 60) : null;

    const speedDiff = (v.mmsi !== OWN_MMSI && ownVessel && ownVessel.sog != null && v.sog != null)
        ? (v.sog - ownVessel.sog) : null;
    const speedDiffStr = speedDiff != null
        ? (speedDiff >= 0 ? '+' : '') + speedDiff.toFixed(1) + ' kn'
        : '—';

    const cpaInfo = (v.mmsi !== OWN_MMSI && ownVessel) ? computeCpaTcpa(ownVessel, v) : null;
    const cpaClass = cpaInfo && cpaInfo.cpa < 0.1 && cpaInfo.tcpa > 0 && cpaInfo.tcpa < 30
        ? 'popup-value cpa-danger'
        : cpaInfo && cpaInfo.cpa < 0.5 && cpaInfo.tcpa > 0 && cpaInfo.tcpa < 60
            ? 'popup-value cpa-warn'
            : 'popup-value';

    // Get tidal current at vessel position
    let tideStr = '—';
    if (v.lat != null && tidalFlow) {
        const tc = tidalFlow._interpolateAt(v.lat, v.lon);
        if (tc && tc.speed > 0.01) {
            const tidDir = (Math.atan2(tc.vx, tc.vy) * 180 / Math.PI + 360) % 360;
            tideStr = tc.speed.toFixed(1) + ' kn / ' + tidDir.toFixed(0) + '°';
        }
    }

    // Get wind at vessel position (for all vessels)
    let windStr = '—';
    if (windOverlay && v.lat != null) {
        const w = windOverlay.interpolateAt(v.lat, v.lon);
        if (w && w.speed > 0.5) {
            windStr = w.speed.toFixed(1) + ' kn / ' + w.dir.toFixed(0) + '°';
            if (w.gust > w.speed + 1) {
                windStr += ' (G' + w.gust.toFixed(0) + ')';
            }
        }
    }

    const lastPing = v._lastUpdate ? formatAgo(v._lastUpdate) : '—';

    return `<div class="popup-content">
        <h3>${vesselLabelHtml(v)}${v.mmsi === OWN_MMSI ? ' (You)' : ''}</h3>
        <div class="popup-row"><span class="popup-label">MMSI</span><span class="popup-value">${v.mmsi}</span></div>
        ${v.ship_category && v.ship_category !== 'Unknown' ? `<div class="popup-row"><span class="popup-label">Type</span><span class="popup-value">${v.ship_category}</span></div>` : ''}
        <div class="popup-row"><span class="popup-label">SOG</span><span class="popup-value">${v.sog != null ? v.sog.toFixed(1) + ' kn' : '—'}</span></div>
        <div class="popup-row"><span class="popup-label">COG</span><span class="popup-value">${v.cog != null ? v.cog.toFixed(0) + '°' : '—'}</span></div>
                <div class="popup-row"><span class="popup-label">Current</span><span class="popup-value" style="color:#00d4ff">${tideStr}</span></div>
        <div class="popup-row"><span class="popup-label">Wind</span><span class="popup-value" style="color:#aa46be">${windStr}</span></div>
        <div class="popup-row"><span class="popup-label">Avg Speed</span><span class="popup-value">${(() => { const a = vesselStore.getAvgSpeed(v.mmsi); return a != null ? a + ' kn' : '—'; })()}</span></div>
        <div class="popup-row"><span class="popup-label">Distance</span><span class="popup-value">${dist}</span></div>
        <div class="popup-row"><span class="popup-label">Bearing</span><span class="popup-value">${bearing}</span></div>
        ${eta ? `<div class="popup-row"><span class="popup-label">ETA from ${OWN_NAME}</span><span class="popup-value">${eta}</span></div>` : ''}
        ${cpaInfo ? `<div class="popup-row"><span class="popup-label">CPA/TCPA</span><span class="${cpaClass}">${cpaInfo.label}</span></div>` : ''}
        ${v.mmsi !== OWN_MMSI ? `<div class="popup-row"><span class="popup-label">Speed Diff</span><span class="popup-value">${speedDiffStr}</span></div>` : ''}
        ${v.destination ? `<div class="popup-row"><span class="popup-label">Dest</span><span class="popup-value">${v.destination}</span></div>` : ''}
        <div class="popup-row"><span class="popup-label">Last AIS</span><span class="popup-value">${lastPing}</span></div>
        <div class="popup-chart" id="chart-${v.mmsi}">
            <div class="popup-chart-label">Speed History</div>
            <div class="popup-chart-loading">Loading...</div>
        </div>
    </div>`;
}

// --- Speed history chart (pure SVG) ---
function buildSpeedChart(points, color) {
    if (!points || points.length < 2) return '<div class="popup-chart-empty">Not enough data</div>';

    const W = 220, H = 90, PAD = 22;
    const speeds = points.map(p => p.sog != null ? p.sog : 0);
    const times = points.map(p => {
        if (p.time) return typeof p.time === 'number' ? p.time : new Date(p.time).getTime();
        if (p.timestamp) return new Date(p.timestamp + 'Z').getTime();
        return Date.now();
    });

    // Auto-scale Y axis to actual speed range with 10% padding
    const rawMin = Math.min(...speeds);
    const rawMax = Math.max(...speeds);
    const range = rawMax - rawMin || 1;
    const minSpeed = Math.max(0, rawMin - range * 0.1);
    const maxSpeed = rawMax + range * 0.1;
    const speedRange = maxSpeed - minSpeed || 1;

    const minTime = Math.min(...times);
    const maxTime = Math.max(...times);
    const timeRange = maxTime - minTime || 1;

    // Build individual segments colored by acceleration/deceleration
    const midSpeed = (minSpeed + maxSpeed) / 2;
    const coords = speeds.map((s, i) => ({
        x: PAD + (times[i] - minTime) / timeRange * (W - PAD * 2),
        y: H - PAD - ((s - minSpeed) / speedRange) * (H - PAD * 2),
        speed: s,
    }));

    // Full path for fill area (use neutral color)
    const fullPath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const fillPath = fullPath + ` L${coords[coords.length - 1].x.toFixed(1)},${H - PAD} L${coords[0].x.toFixed(1)},${H - PAD} Z`;

    // Colored line segments
    const segments = [];
    for (let i = 1; i < coords.length; i++) {
        const diff = coords[i].speed - coords[i - 1].speed;
        const segColor = diff > 0.05 ? '#2ecc71' : diff < -0.05 ? '#e74c3c' : '#7a8fa6';
        segments.push(`<line x1="${coords[i-1].x.toFixed(1)}" y1="${coords[i-1].y.toFixed(1)}" x2="${coords[i].x.toFixed(1)}" y2="${coords[i].y.toFixed(1)}" stroke="${segColor}" stroke-width="1.8" stroke-linecap="round"/>`);
    }

    // Time labels
    const startLabel = new Date(minTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Los_Angeles' });
    const endLabel = new Date(maxTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Los_Angeles' });

    return `<svg width="${W}" height="${H + 14}" viewBox="0 0 ${W} ${H + 14}">
        <!-- Grid lines -->
        <line x1="${PAD}" y1="${PAD}" x2="${W - PAD}" y2="${PAD}" stroke="rgba(100,150,200,0.1)" stroke-width="0.5"/>
        <line x1="${PAD}" y1="${H / 2}" x2="${W - PAD}" y2="${H / 2}" stroke="rgba(100,150,200,0.1)" stroke-width="0.5"/>
        <line x1="${PAD}" y1="${H - PAD}" x2="${W - PAD}" y2="${H - PAD}" stroke="rgba(100,150,200,0.15)" stroke-width="0.5"/>
        <!-- Fill -->
        <path d="${fillPath}" fill="${color}" opacity="0.08"/>
        <!-- Colored segments: green=accelerating, red=slowing, grey=steady -->
        ${segments.join('\n        ')}
        <!-- Y axis labels -->
        <text x="${PAD - 3}" y="${PAD + 3}" text-anchor="end" fill="#5a7a9a" font-size="8">${maxSpeed.toFixed(1)}</text>
        <text x="${PAD - 3}" y="${H / 2 + 3}" text-anchor="end" fill="#5a7a9a" font-size="7">${midSpeed.toFixed(1)}</text>
        <text x="${PAD - 3}" y="${H - PAD + 3}" text-anchor="end" fill="#5a7a9a" font-size="8">${minSpeed.toFixed(1)}</text>
        <!-- X axis time labels -->
        <text x="${PAD}" y="${H + 10}" text-anchor="start" fill="#5a7a9a" font-size="8">${startLabel}</text>
        <text x="${W - PAD}" y="${H + 10}" text-anchor="end" fill="#5a7a9a" font-size="8">${endLabel}</text>
        <!-- Unit -->
        <text x="${W / 2}" y="${PAD - 4}" text-anchor="middle" fill="#5a7a9a" font-size="8">kn</text>
    </svg>`;
}

async function loadSpeedChart(mmsi) {
    // Small delay to ensure popup DOM is rendered
    await new Promise(r => setTimeout(r, 50));
    const chartEl = document.getElementById(`chart-${mmsi}`);
    if (!chartEl) return;

    try {
        const trackPoints = vesselStore.getTrack(mmsi, 2);
        const withSpeed = trackPoints.filter(p => p.sog != null);

        const color = getVesselColor(vessels.get(mmsi) || { mmsi });
        chartEl.innerHTML = `<div class="popup-chart-label">Speed History (2h)</div>` + buildSpeedChart(withSpeed, color);
    } catch (e) {
        console.error('Chart load error:', e);
        chartEl.innerHTML = `<div class="popup-chart-empty">Failed to load: ${e.message}</div>`;
    }
}

// --- Update or create marker ---
function updateMarker(v) {
    if (v.lat == null || v.lon == null) return;

    const latlng = [v.lat, v.lon];
    const isHidden = hiddenVessels.has(v.mmsi);

    if (markers.has(v.mmsi)) {
        const marker = markers.get(v.mmsi);
        marker.setLatLng(latlng);
        marker.setIcon(createVesselIcon(v));
        // Only update popup content if it's NOT currently open (avoids resetting the chart)
        if (!marker.isPopupOpen()) {
            marker.getPopup().setContent(buildPopupHtml(v));
        }
        // Sync visibility
        if (isHidden && map.hasLayer(marker)) {
            map.removeLayer(marker);
        } else if (!isHidden && !map.hasLayer(marker)) {
            marker.addTo(map);
        }
    } else {
        const marker = L.marker(latlng, {
            icon: createVesselIcon(v),
            zIndexOffset: v.mmsi === OWN_MMSI ? 1000 : 0,
        })
            .bindPopup(buildPopupHtml(v), { className: 'vessel-popup', maxWidth: 260 })
            .on('popupopen', (e) => {
                // Rebuild popup content on open to get latest current/wind data
                const mmsi = v.mmsi;
                const vessel = vessels.get ? vessels.get(mmsi) : v;
                if (vessel) e.target.getPopup().setContent(buildPopupHtml(vessel));
                loadSpeedChart(mmsi);
            });

        if (v.mmsi === OWN_MMSI) {
            marker.bindTooltip(v.name || OWN_NAME || 'OWN', {
                permanent: true,
                direction: 'right',
                offset: [16, 0],
                className: 'own-vessel-label',
            });
        }
        if (!isHidden) marker.addTo(map);
        markers.set(v.mmsi, marker);
    }

    // Update track trail
    if (!trackLines.has(v.mmsi)) {
        const color = getVesselColor(v);
        const line = L.polyline([], {
            color: color,
            weight: v.mmsi === OWN_MMSI ? 2.5 : 1.5,
            opacity: 0.6,
            dashArray: v.mmsi === OWN_MMSI ? null : '4 4',
        });
        if (!isHidden) line.addTo(map);
        trackLines.set(v.mmsi, { line, points: [] });
    }

    const track = trackLines.get(v.mmsi);
    track.points.push({ lat: v.lat, lon: v.lon, time: Date.now() });

    // Prune points older than TRACK_HOURS
    const cutoff = Date.now() - TRACK_HOURS * 3600 * 1000;
    track.points = track.points.filter(p => p.time >= cutoff);
    track.line.setLatLngs(track.points.map(p => [p.lat, p.lon]));

    if (typeof CompetitorLabels !== 'undefined' && competitorLabelsOn) {
        const own = nmeaOwnPosition || ownPosition || _mapCenterPos();
        if (own) {
            const marker = markers.get(v.mmsi);
            if (marker) CompetitorLabels.update(v, own.lat, own.lon, marker);
        }
    }
}

// --- Toggle vessel visibility on map ---
function toggleVessel(mmsi) {
    if (hiddenVessels.has(mmsi)) {
        hiddenVessels.delete(mmsi);
        const marker = markers.get(mmsi);
        if (marker) marker.addTo(map);
        const track = trackLines.get(mmsi);
        if (track) track.line.addTo(map);
    } else {
        hiddenVessels.add(mmsi);
        const marker = markers.get(mmsi);
        if (marker) map.removeLayer(marker);
        const track = trackLines.get(mmsi);
        if (track) map.removeLayer(track.line);
    }
    updatePanel();
}

// --- Side panel ---
function updatePanel() {
    const list = document.getElementById('vessel-list');
    const searchInput = document.getElementById('vessel-search');
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();
    let vesselArray = Array.from(vessels.values()).filter(v => v.lat != null);

    // Filter by search query
    if (query) {
        vesselArray = vesselArray.filter(v => {
            // Includes the locally-resolved name, so a vessel named only in
            // vessel_names.json is still findable by name.
            const name = vesselLabel(v).toLowerCase();
            const mmsi = String(v.mmsi);
            return name.includes(query) || mmsi.includes(query);
        });
    }

    // Sort: own vessel first, then by distance
    vesselArray.sort((a, b) => {
        if (a.mmsi === OWN_MMSI) return -1;
        if (b.mmsi === OWN_MMSI) return 1;
        if (!ownPosition) return 0;
        const da = haversineNm(ownPosition.lat, ownPosition.lon, a.lat, a.lon);
        const db = haversineNm(ownPosition.lat, ownPosition.lon, b.lat, b.lon);
        return da - db;
    });

    // Prune vessels beyond MAX_VESSELS — remove farthest from map and data
    if (vesselArray.length > MAX_VESSELS) {
        const toPrune = vesselArray.splice(MAX_VESSELS);
        for (const v of toPrune) {
            const marker = markers.get(v.mmsi);
            if (marker) { map.removeLayer(marker); markers.delete(v.mmsi); }
            const track = trackLines.get(v.mmsi);
            if (track) { map.removeLayer(track.line); trackLines.delete(v.mmsi); }
            vessels.delete(v.mmsi);
        }
    }

    list.innerHTML = vesselArray.map(v => {
        const isOwn = v.mmsi === OWN_MMSI;
        const lastUpdate = v._lastUpdate || 0;
        const isStale = (Date.now() - lastUpdate) > STALE_MINUTES * 60 * 1000;

        const dist = ownPosition && !isOwn
            ? haversineNm(ownPosition.lat, ownPosition.lon, v.lat, v.lon).toFixed(1)
            : null;
        const bearing = ownPosition && !isOwn
            ? bearingTo(ownPosition.lat, ownPosition.lon, v.lat, v.lon).toFixed(0)
            : null;

        const typeClass = getTypeCssClass(v.ship_category);
        const cpa = (!isOwn && ownVessel) ? computeCpaTcpa(ownVessel, v) : null;
        const cpaHtml = cpa ? `<span class="${cpa.cpa < 0.1 && cpa.tcpa > 0 && cpa.tcpa < 30 ? 'cpa-danger' : cpa.cpa < 0.5 && cpa.tcpa > 0 && cpa.tcpa < 60 ? 'cpa-warn' : ''}">${cpa.label}</span>` : '';

        const isVisible = !hiddenVessels.has(v.mmsi);

        return `<div class="vessel-card ${isOwn ? 'own-vessel' : ''} ${isStale ? 'stale' : ''} ${!isVisible ? 'vessel-hidden' : ''}"
                     data-mmsi="${v.mmsi}">
            <div class="vessel-name">
                ${vesselLabelHtml(v)}
                ${v.ship_category && v.ship_category !== 'Unknown' ? `<span class="vessel-type-badge ${typeClass}">${v.ship_category}</span>` : ''}
                <button class="vessel-toggle ${isVisible ? '' : 'toggled-off'}" data-mmsi="${v.mmsi}" title="${isVisible ? 'Hide from map' : 'Show on map'}" aria-pressed="${isVisible}" aria-label="${isVisible ? 'Hide' : 'Show'} ${vesselLabelHtml(v)} on map">
                    ${isVisible ? '&#9673;' : '&#9675;'}
                </button>
            </div>
            <div class="vessel-meta">
                ${v.sog != null ? `<span>${v.sog.toFixed(1)} kn</span>` : ''}
                ${(() => { const a = vesselStore.getAvgSpeed(v.mmsi); return a != null ? `<span>avg ${a} kn</span>` : ''; })()}
                ${dist ? `<span>${dist} nm</span>` : ''}
                ${bearing ? `<span>${bearing}°</span>` : ''}
            </div>
            ${cpaHtml ? `<div class="vessel-cpa">${cpaHtml}</div>` : ''}
        </div>`;
    }).join('');

    // Click handlers — zoom to vessel
    list.querySelectorAll('.vessel-card').forEach(card => {
        card.addEventListener('click', (e) => {
            if (e.target.closest('.vessel-toggle')) return; // don't zoom when toggling
            const mmsi = parseInt(card.dataset.mmsi);
            const v = vessels.get(mmsi);
            if (v && v.lat != null) {
                map.setView([v.lat, v.lon], Math.max(map.getZoom(), 14));
                const marker = markers.get(mmsi);
                if (marker) marker.openPopup();
            }
        });
    });

    // Toggle visibility handlers
    list.querySelectorAll('.vessel-toggle').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleVessel(parseInt(btn.dataset.mmsi));
        });
    });

    // Update status bar
    document.getElementById('vessel-count').textContent = `${vesselArray.length} vessels`;
    document.getElementById('message-count').textContent = `${messageCount} msgs`;
    if (_mobileVesselsOn) updateMobileVesselList();
}

// --- AISstream.io Direct WebSocket ---
const vesselStore = new VesselStore({ staleMinutes: STALE_MINUTES, persist: true });

// Restore any persisted vessels to the map
for (const v of vesselStore.getAll()) {
    vessels.set(v.mmsi, v);
    if (v.mmsi === OWN_MMSI && v.lat != null) {
        ownPosition = { lat: v.lat, lon: v.lon };
        window.ownPosition = ownPosition;
        ownVessel = v;
    }
    updateMarker(v);
}

// Default API key — embedded for convenience (free AISstream.io service)
const DEFAULT_AISSTREAM_KEY = '75cbc4d8d7acd0067399b35830a59d4a74696d64';

function getAISStreamApiKey() {
    return localStorage.getItem('aisstream_api_key') || DEFAULT_AISSTREAM_KEY;
}

let aisClient = null;

function connectAISStream() {
    // Boat mode: AIS comes from local NMEA only — no cloud, no key prompt.
    if (window.APP_CONFIG && window.APP_CONFIG.useCloudAIS === false) {
        const statusEl = document.getElementById('connection-status');
        if (statusEl) {
            statusEl.textContent = 'AIS: local NMEA';
            statusEl.className = 'status-connected';
        }
        return;
    }
    const apiKey = getAISStreamApiKey();
    if (!apiKey) {
        const statusEl = document.getElementById('connection-status');
        statusEl.textContent = 'AIS: tap to connect';
        statusEl.className = 'status-disconnected needs-key';
        statusEl.style.cursor = 'pointer';
        statusEl.onclick = () => {
            const key = prompt('Enter your AISstream.io API key:');
            if (key) {
                localStorage.setItem('aisstream_api_key', key.trim());
                statusEl.onclick = null;
                statusEl.style.cursor = '';
                statusEl.classList.remove('needs-key');
                connectAISStream();
            }
        };
        return;
    }

    _aisFeed.startedAt = Date.now();
    aisClient = new AISStreamClient({
        apiKey: apiKey,
        bbox: [[36.4, -122.8], [38.2, -121.8]],
        ownMmsi: OWN_MMSI,
        onMessage: (data) => {
            messageCount++;
            _aisFeed.lastMsgAt = Date.now();
            const merged = vesselStore.upsert(data);
            vessels.set(data.mmsi, merged);

            if (data.mmsi === OWN_MMSI && data.lat != null) {
                ownPosition = { lat: data.lat, lon: data.lon };
                window.ownPosition = ownPosition;
                ownVessel = merged;
            }

            // Update track line
            const trackPoints = vesselStore.getTrack(data.mmsi, TRACK_HOURS);
            if (trackPoints.length > 1) {
                const color = getVesselColor(merged);
                const existing = trackLines.get(data.mmsi);
                if (existing) {
                    existing.line.setLatLngs(trackPoints.map(p => [p.lat, p.lon]));
                    existing.points = trackPoints;
                } else {
                    const line = L.polyline(
                        trackPoints.map(p => [p.lat, p.lon]),
                        {
                            color: color,
                            weight: data.mmsi === OWN_MMSI ? 2.5 : 1.5,
                            opacity: 0.6,
                            dashArray: data.mmsi === OWN_MMSI ? null : '4 4',
                        }
                    );
                    if (!hiddenVessels.has(data.mmsi)) line.addTo(map);
                    trackLines.set(data.mmsi, { line, points: trackPoints });
                }
            }

            updateMarker(merged);
            updatePanel();
        },
        onStatus: (status) => {
            _aisFeed.status = status;
            const el = document.getElementById('connection-status');
            if (status === 'connected') {
                el.textContent = 'Connected';
                el.className = 'status-connected';
            } else {
                el.textContent = 'Disconnected';
                el.className = 'status-disconnected';
            }
        },
    });
    aisClient.connect();
    setInterval(updateAisFeedBanner, 5000);
}

// Cloud AIS liveness, for the map note. Web mode only: in boat mode AIS comes
// from the local NMEA feed, which has its own status.
const _aisFeed = { status: null, startedAt: 0, lastMsgAt: 0 };

// Say on the map when the vessels drawn are not live. Without this a dead
// AISstream connection looks like a quiet bay (CLAUDE.md: fail visibly).
function updateAisFeedBanner() {
    const el = document.getElementById('ais-feed-banner');
    if (!el) return;
    let newest = 0, count = 0;
    for (const v of vessels.values()) {
        if (v.lat == null) continue;
        count++;
        if ((v._lastUpdate || 0) > newest) newest = v._lastUpdate;
    }
    const text = aisFeedNotice({ ..._aisFeed, newestVesselAt: newest, vesselCount: count });
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
}

// Periodically save vessel store and prune stale vessels/markers
setInterval(() => {
    vesselStore.saveIfNeeded();
    const pruned = vesselStore.prune();
    for (const mmsi of pruned) removeVesselFromMap(mmsi);
    if (pruned.length > 0) updatePanel();
}, 30000);

/** Drop one vessel's marker, track line and map-layer state. */
function removeVesselFromMap(mmsi) {
    vessels.delete(mmsi);
    const m = markers.get(mmsi);
    if (m) { map.removeLayer(m); markers.delete(mmsi); }
    const t = trackLines.get(mmsi);
    if (t) { map.removeLayer(t.line); trackLines.delete(mmsi); }
}

/**
 * Clear every AIS contact from the store AND the map.
 *
 * vesselStore.clearAll() only empties the data structures; the Leaflet markers
 * and track polylines live in app.js and have to be removed here too. Without
 * this, entering replay / seeking / returning to Live left the previous
 * contacts drawn on the chart — a replayed race presenting as live traffic.
 */
function clearAllVessels() {
    for (const mmsi of vesselStore.clearAll()) removeVesselFromMap(mmsi);
    // Anything still tracked locally (own-ship, cloud AIS) goes too.
    for (const mmsi of Array.from(vessels.keys())) removeVesselFromMap(mmsi);
    updatePanel();
    if (window._radarView && window._radarView.render) window._radarView.render();
}
window._clearAllVessels = clearAllVessels;

// --- Panel toggle ---
const _isMobile = window.innerWidth <= 600;

function getPanelArrow(collapsed) {
    if (_isMobile) return collapsed ? '\u2630' : '\u2715';  // ☰ / ✕
    return collapsed ? '\u2039' : '\u203A';  // ‹ (open) / › (close)
}

document.getElementById('panel-toggle').addEventListener('click', () => {
    const panel = document.getElementById('panel');
    panel.classList.toggle('collapsed');
    document.body.classList.toggle('panel-collapsed');
    const btn = document.getElementById('panel-toggle');
    btn.textContent = getPanelArrow(panel.classList.contains('collapsed'));
});

// Auto-collapse panel on mobile to maximize map space
if (_isMobile) {
    const panel = document.getElementById('panel');
    panel.classList.add('collapsed');
    document.body.classList.add('panel-collapsed');
    document.getElementById('panel-toggle').textContent = getPanelArrow(true);
}

// --- Layers tray + forecast quick buttons toggle (mobile) ---
const _layersBtn = document.getElementById('layers-btn');
const _layersTray = document.getElementById('layers-tray');

// On a phone the map comes first: the tray opens with its button. The time slider stays.
if (window.innerWidth <= 600 && _layersTray) _layersTray.classList.add('hidden');

// ...and the legend is short, with the gauge check's reasons a tap away
document.getElementById('flow-legend').addEventListener('click', function() { this.classList.toggle('open'); });

if (_layersBtn && _layersTray) {
    _layersBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = document.body.classList.toggle('mobile-controls-open');
        _layersTray.classList.toggle('hidden', !isOpen);
        // Hide vessel list when closing the tray
        if (!isOpen && _mobileVesselsOn) {
            _mobileVesselsOn = false;
            if (_vesselsBtn) {
                _vesselsBtn.textContent = 'Vessel list';
                _vesselsBtn.classList.add('vessels-off');
            }
            if (_mobileVesselList) _mobileVesselList.classList.add('hidden');
        }
        // Also collapse desktop panel if open (handles resize-to-mobile scenario)
        if (!isOpen) {
            const panel = document.getElementById('panel');
            if (panel && !panel.classList.contains('collapsed')) {
                panel.classList.add('collapsed');
                document.body.classList.add('panel-collapsed');
            }
        }
    });
    // Do NOT auto-close on outside click — user must tap ☰ to collapse
}

// --- Responsive resize handling ---
// _isMobile is set once at load; this handler corrects state when window is resized
// across the 600px breakpoint (e.g. DevTools responsive mode, browser drag)
let _wasNarrow = window.innerWidth <= 600;
window.addEventListener('resize', () => {
    const isNarrow = window.innerWidth <= 600;
    if (isNarrow === _wasNarrow) return;
    _wasNarrow = isNarrow;

    const panel = document.getElementById('panel');
    if (isNarrow) {
        // Went mobile: collapse desktop panel so it doesn't overlap mobile UI
        panel.classList.add('collapsed');
        document.body.classList.add('panel-collapsed');
    } else {
        // Went desktop: hide mobile vessel list to avoid duplicate
        if (_mobileVesselsOn) {
            _mobileVesselsOn = false;
            if (_vesselsBtn) { _vesselsBtn.textContent = 'Vessel list'; _vesselsBtn.classList.add('vessels-off'); }
            if (_mobileVesselList) _mobileVesselList.classList.add('hidden');
        }
    }
});

// --- Mobile vessels toggle ---
const _vesselsBtn = document.getElementById('vessels-toggle');
const _mobileVesselList = document.getElementById('mobile-vessel-list');
let _mobileVesselsOn = false;

function updateMobileVesselList() {
    if (!_mobileVesselList || !_mobileVesselsOn) return;
    let vesselArray = Array.from(vessels.values()).filter(v => v.lat != null);
    vesselArray.sort((a, b) => {
        if (a.mmsi === OWN_MMSI) return -1;
        if (b.mmsi === OWN_MMSI) return 1;
        if (!ownPosition) return 0;
        const da = haversineNm(ownPosition.lat, ownPosition.lon, a.lat, a.lon);
        const db = haversineNm(ownPosition.lat, ownPosition.lon, b.lat, b.lon);
        return da - db;
    });
    _mobileVesselList.innerHTML = vesselArray.map(v => {
        const isOwn = v.mmsi === OWN_MMSI;
        const isStale = (Date.now() - (v._lastUpdate || 0)) > STALE_MINUTES * 60 * 1000;
        const typeClass = getTypeCssClass(v.ship_category);
        const dist = ownPosition && !isOwn
            ? haversineNm(ownPosition.lat, ownPosition.lon, v.lat, v.lon).toFixed(1) : null;
        return `<div class="vessel-card ${isOwn ? 'own-vessel' : ''} ${isStale ? 'stale' : ''}" data-mmsi="${v.mmsi}">
            <div class="vessel-name">
                ${vesselLabelHtml(v)}
                ${v.ship_category && v.ship_category !== 'Unknown' ? `<span class="vessel-type-badge ${typeClass}">${v.ship_category}</span>` : ''}
            </div>
            <div class="vessel-meta">
                ${v.sog != null ? `<span>${v.sog.toFixed(1)} kn</span>` : ''}
                ${dist ? `<span>${dist} nm</span>` : ''}
            </div>
        </div>`;
    }).join('');
    _mobileVesselList.querySelectorAll('.vessel-card').forEach(card => {
        card.addEventListener('click', () => {
            const mmsi = parseInt(card.dataset.mmsi);
            const v = vessels.get(mmsi);
            if (v && v.lat != null) {
                map.setView([v.lat, v.lon], Math.max(map.getZoom(), 14));
                const marker = markers.get(mmsi);
                if (marker) marker.openPopup();
            }
            closeMobileVesselList();
        });
    });
}

function closeMobileVesselList() {
    _mobileVesselsOn = false;
    if (_vesselsBtn) {
        _vesselsBtn.textContent = 'Vessel list';
        _vesselsBtn.classList.add('vessels-off');
    }
    if (_mobileVesselList) _mobileVesselList.classList.add('hidden');
}

let _vesselListTimer = null;

if (_vesselsBtn) {
    _vesselsBtn.classList.add('vessels-off');
    _vesselsBtn.addEventListener('click', () => {
        _mobileVesselsOn = !_mobileVesselsOn;
        _vesselsBtn.textContent = 'Vessel list';
        _vesselsBtn.classList.toggle('vessels-off', !_mobileVesselsOn);
        if (_mobileVesselList) {
            _mobileVesselList.classList.toggle('hidden', !_mobileVesselsOn);
            if (_mobileVesselsOn) {
                updateMobileVesselList();
                // Auto-close after 5 seconds
                clearTimeout(_vesselListTimer);
                _vesselListTimer = setTimeout(() => closeMobileVesselList(), 5000);
            } else {
                clearTimeout(_vesselListTimer);
            }
        }
    });
}

// Reset auto-close timer when interacting with the list
if (_mobileVesselList) {
    _mobileVesselList.addEventListener('touchstart', () => {
        if (_mobileVesselsOn) {
            clearTimeout(_vesselListTimer);
            _vesselListTimer = setTimeout(() => closeMobileVesselList(), 5000);
        }
    });
}

// Close vessel list when tapping the map
map.on('click', (e) => {
    if (_mobileVesselsOn) closeMobileVesselList();
    if (_routeMode) { _handleRouteClick(e); return; }
});
// Dragging the map does NOT close the list: it is a list, not a map layer,
// and closing it on drag made the button look like it switched vessels off.

// --- Competitor Labels Toggle ---
const _labelsToggle = document.getElementById('labels-toggle');
if (_labelsToggle) {
    _labelsToggle.addEventListener('click', () => {
        competitorLabelsOn = !competitorLabelsOn;
        _labelsToggle.textContent = competitorLabelsOn ? 'Labels: ON' : 'Labels: OFF';
        _labelsToggle.className = competitorLabelsOn ? '' : 'labels-off';
        if (!competitorLabelsOn) {
            markers.forEach((marker, mmsi) => {
                if (mmsi !== OWN_MMSI && marker._competitorTooltip) {
                    marker.unbindTooltip();
                    marker._competitorTooltip = false;
                }
            });
        } else {
            const own = nmeaOwnPosition || ownPosition || _mapCenterPos();
            vessels.forEach(v => {
                const marker = markers.get(v.mmsi);
                if (marker && v.lat != null && typeof CompetitorLabels !== 'undefined') {
                    CompetitorLabels.update(v, own.lat, own.lon, marker);
                }
            });
        }
    });
}

// --- Route Planner ---
let _routeMode = false;  // 'start' | 'end' | false
let _routeRenderer = null;
let _routeStart = null;
let _routeEnd = null;

const _routeToggle = document.getElementById('route-toggle');
const _routePanel = document.getElementById('route-panel');
const _routeStatus = document.getElementById('route-status');
const _routeResult = document.getElementById('route-result');
const _routeEta = document.getElementById('route-eta');
const _routeDistance = document.getElementById('route-distance');
const _routeClear = document.getElementById('route-clear');
const _routePerf = document.getElementById('route-perf');
const _routePerfVal = document.getElementById('route-perf-val');
const _routeDetailsBtn = document.getElementById('route-details-btn');
const _routeDetailsModal = document.getElementById('route-details-modal');
const _routeDetailsBody = document.getElementById('route-details-body');
const _routeDetailsClose = document.getElementById('route-details-close');
let _lastRouteResult = null;

const _routeVariant = document.getElementById('route-variant');
if (_routeVariant) {
    _routeVariant.addEventListener('change', () => {
        if (_routeStart && _routeEnd) _runRoute();
    });
}

if (_routePerf) {
    _routePerf.addEventListener('input', () => {
        if (_routePerfVal) _routePerfVal.textContent = _routePerf.value + '%';
    });
}

if (_routeToggle) {
    _routeToggle.addEventListener('click', () => {
        if (_routeMode) {
            _exitRouteMode();
        } else {
            _enterRouteMode();
        }
    });
}

if (_routeClear) {
    _routeClear.addEventListener('click', () => {
        _clearRoute();
        _routeStatus.textContent = 'Click start point on map';
        _routeMode = 'start';
        map.getContainer().classList.add('route-mode');
    });
}

if (_routeDetailsBtn) {
    _routeDetailsBtn.addEventListener('click', () => {
        if (!_lastRouteResult || !_lastRouteResult.path) return;
        const path = _lastRouteResult.path;
        const twsColor = s => s < 6 ? '#a0b0c0' : s < 12 ? '#2ecc71' : s < 18 ? '#f39c12' : '#e74c3c';
        const awaColor = a => { a = Math.abs(a); return a < 45 ? '#e74c3c' : a < 70 ? '#f39c12' : a < 110 ? '#2ecc71' : '#3498db'; };
        let html = '<table><thead><tr><th>Time</th><th>BSP</th><th>TWS</th><th>TWA</th><th>AWS</th><th>AWA</th></tr></thead><tbody>';
        for (const pt of path) {
            const d = new Date(pt.timeMs);
            const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const awa = Math.round(Math.abs(pt.awa));
            html += `<tr><td>${timeStr}</td><td>${pt.bsp.toFixed(1)}</td><td style="color:${twsColor(pt.tws)}">${pt.tws.toFixed(1)}</td><td>${Math.round(pt.twa)}\u00b0</td><td style="color:${twsColor(pt.aws)}">${pt.aws.toFixed(1)}</td><td style="color:${awaColor(pt.awa)}">${awa}\u00b0</td></tr>`;
        }
        html += '</tbody></table>';
        _routeDetailsBody.innerHTML = html;
        _routeDetailsModal.classList.remove('hidden');
        if (_routePanel) _routePanel.classList.add('hidden');
    });
}

if (_routeDetailsClose) {
    _routeDetailsClose.addEventListener('click', () => {
        _routeDetailsModal.classList.add('hidden');
        // Panel was visible when modal opened (open path unconditionally hides it),
        // so always restore it on close — handles both active route-mode and completed-route states.
        if (_routePanel) _routePanel.classList.remove('hidden');
    });
}

function _enterRouteMode() {
    _routeMode = 'start';
    _routeStart = null;
    _routeEnd = null;
    if (!_routeRenderer) _routeRenderer = new RouteRenderer(map);
    _routeRenderer.clear();
    _routeToggle.textContent = 'Route: ON';
    _routeToggle.classList.remove('route-off');
    if (_routePanel) _routePanel.classList.remove('hidden');
    if (_routeResult) _routeResult.classList.add('hidden');
    if (_routeClear) _routeClear.classList.add('hidden');
    _routeStatus.textContent = 'Click start point on map';
    map.getContainer().classList.add('route-mode');
}

function _exitRouteMode() {
    _routeMode = false;
    _clearRoute();
    _routeToggle.textContent = 'Route';
    _routeToggle.classList.add('route-off');
    if (_routePanel) _routePanel.classList.add('hidden');
    map.getContainer().classList.remove('route-mode');
}

function _clearRoute() {
    if (_routeRenderer) _routeRenderer.clear();
    _routeStart = null;
    _routeEnd = null;
    _lastRouteResult = null;
    if (_routeResult) _routeResult.classList.add('hidden');
    if (_routeClear) _routeClear.classList.add('hidden');
    if (_routeDetailsModal) _routeDetailsModal.classList.add('hidden');
}

async function _handleRouteClick(e) {
    const { lat, lng: lon } = e.latlng;

    if (_routeMode === 'start') {
        _routeStart = { lat, lon };
        _routeRenderer.setStart(lat, lon);
        _routeStatus.textContent = 'Click end point on map';
        _routeMode = 'end';
    } else if (_routeMode === 'end') {
        _routeEnd = { lat, lon };
        _routeRenderer.setEnd(lat, lon);
        map.getContainer().classList.remove('route-mode');
        _routeMode = false;
        await _runRoute();
    }
}

async function _runRoute() {
    const perf = (_routePerf ? parseInt(_routePerf.value) : 85) / 100;
    const variantEl = document.getElementById('route-variant');
    const variant = variantEl ? variantEl.value : 'baseline';
    _routeStatus.innerHTML = '<span style="color:#f39c12">Computing route...</span>';

    const startTime = Date.now() + forecastMinutes * 60000;

    try {
        const result = await computeRoute(
            _routeStart.lat, _routeStart.lon,
            _routeEnd.lat, _routeEnd.lon,
            startTime, perf,
            (step, total) => {
                // Show elapsed sailing time (the time the simulated boat has
                // accumulated), not raw search progress — h/m is more useful
                // to a user than "25%" when they're waiting on a long route.
                const elapsedH = Math.floor(step / 3600);
                const elapsedM = Math.floor((step % 3600) / 60);
                const totalH = Math.round(total / 3600);
                const elapsedStr = elapsedH > 0 ? `${elapsedH}h ${elapsedM}m` : `${elapsedM}m`;
                _routeStatus.innerHTML = `<span style="color:#f39c12">Computing... ${elapsedStr} of ${totalH}h budget</span>`;
            },
            variant
        );

        if (result.error) {
            _routeStatus.innerHTML = `<span style="color:#e74c3c">${result.error}</span>`;
            // Clear the previous variant's result so the panel doesn't show stale
            // ETA / Distance numbers from the last successful run alongside the
            // error message.
            if (_routeResult) _routeResult.classList.add('hidden');
            if (_routeRenderer) _routeRenderer.routeLayer.clearLayers();
            if (_routeClear) _routeClear.classList.remove('hidden');
            return;
        }

        _routeRenderer.drawRoute(result);
        _routeStatus.innerHTML = '<span style="color:#2ecc71">Route computed</span>';
        _lastRouteResult = result;

        if (_routeEta) {
            const etaH = Math.floor(result.elapsedMin / 60);
            const etaM = result.elapsedMin % 60;
            const etaDur = etaH > 0 ? `${etaH}h ${etaM}m` : `${etaM}m`;
            // Arrival clocks off the route's start, not now — in forecast mode
            // startTime is hours ahead of Date.now(), so using Date.now() here
            // reports an arrival earlier than the route actually reaches.
            const arrivalMs = startTime + result.elapsedMin * 60000;
            const arrivalTime = new Date(arrivalMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            _routeEta.innerHTML = `<span style="color:#a0b0c0">ETA</span><span style="color:#f39c12;font-weight:600">${etaDur}</span><span style="color:#a0b0c0;margin-left:6px">→</span><span style="color:#f39c12;font-weight:600;margin-left:4px">${arrivalTime}</span>`;
        }
        if (_routeDistance) _routeDistance.innerHTML = `<span style="color:#a0b0c0">Distance</span><span>${result.distanceNm} nm</span>`;
        const _routeEfficiency = document.getElementById('route-efficiency');
        if (_routeEfficiency && _routeStart && _routeEnd) {
            const rhumb = haversineNm(_routeStart.lat, _routeStart.lon, _routeEnd.lat, _routeEnd.lon);
            const ratio = (result.distanceNm / rhumb).toFixed(2);
            const avgSpd = (result.distanceNm / (result.elapsedMin / 60)).toFixed(1);
            _routeEfficiency.innerHTML = `<span style="color:#a0b0c0">Avg</span><span>${avgSpd} kn</span><span style="color:#a0b0c0;margin-left:8px">Ratio</span><span>${ratio}x (${rhumb.toFixed(1)} nm rhumb)</span>`;
        }
        if (_routeResult) _routeResult.classList.remove('hidden');
        if (_routeClear) _routeClear.classList.remove('hidden');
    } catch (e) {
        _routeStatus.innerHTML = `<span style="color:#e74c3c">Error: ${e.message}</span>`;
        if (_routeClear) _routeClear.classList.remove('hidden');
    }
}

// --- Vessel search ---
document.getElementById('vessel-search').addEventListener('input', () => updatePanel());

// --- Init ---
// Center on SF Bay (vessels will appear as AISstream data arrives)
if (!ownPosition) {
    map.setView([37.81, -122.42], 12);
}
_configPromise.then(() => connectAISStream());
updatePanel();

// Auto-download with retry on failure
let _autoRetryTimer = null;
let _autoRetryDelay = 30000; // 30s, doubles each failure up to 5min

function _allCategoriesDone() {
    const s = _getDlStatus();
    const sixHours = 6 * 3600 * 1000;
    return DL_CATEGORIES.every(cat => {
        const ts = s[cat] ? new Date(s[cat]).getTime() : 0;
        return ts && (Date.now() - ts < sixHours);
    });
}

async function _autoDownload() {
    if (_downloadingOffline) return;
    // the race plan's own hours first: both at once on a phone's link and the plan waits for a day nobody asked about
    if (window._raceView && window._raceView.tideBusy && performance.now() < 120000) { setTimeout(_autoDownload, 5000); return; }
    await downloadForOffline(true);
    if (!_allCategoriesDone()) {
        // Some categories failed — schedule retry with backoff
        _autoRetryTimer = setTimeout(() => {
            _autoRetryDelay = Math.min(_autoRetryDelay * 2, 5 * 60000);
            _autoDownload();
        }, _autoRetryDelay);
    } else {
        _autoRetryDelay = 30000; // reset for next session
    }
}

// Retry immediately (after 3s grace) when network comes back
window.addEventListener('online', () => {
    if (_autoRetryTimer) { clearTimeout(_autoRetryTimer); _autoRetryTimer = null; }
    _autoRetryDelay = 30000;
    if (!_allCategoriesDone()) setTimeout(_autoDownload, 3000);
});

// Kick off initial download 8s after page load
setTimeout(_autoDownload, 8000);
console.log(`AIS Tracker build: ${APP_BUILD}`);

// Refresh panel periodically to update stale status
setInterval(updatePanel, 30000);

// --- Tidal Currents ---
function createCurrentArrow(station) {
    const size = 36;
    const speed = station.speed;
    const dir = station.direction;
    const isFlood = station.type === 'flood';
    const color = isFlood ? '#3498db' : '#e67e22';
    // Arrow length proportional to speed (min 8, max 22)
    const arrowLen = Math.min(22, Math.max(8, speed * 12));

    const svg = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
        <g transform="rotate(${dir}, ${size/2}, ${size/2})">
            <!-- Arrow shaft -->
            <line x1="${size/2}" y1="${size/2 + arrowLen/2}" x2="${size/2}" y2="${size/2 - arrowLen/2}"
                  stroke="${color}" stroke-width="2.5" stroke-linecap="round"/>
            <!-- Arrow head -->
            <polygon points="${size/2},${size/2 - arrowLen/2} ${size/2 - 5},${size/2 - arrowLen/2 + 7} ${size/2 + 5},${size/2 - arrowLen/2 + 7}"
                     fill="${color}"/>
        </g>
        <!-- Speed label -->
        <text x="${size/2}" y="${size - 2}" text-anchor="middle" fill="${color}" font-size="8" font-weight="bold">${speed.toFixed(1)}</text>
    </svg>`;

    return L.divIcon({
        html: svg,
        className: 'current-icon',
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
    });
}

async function loadCurrents() {
    try {
        const ask = _forecastAsk;
        const stations = await fetchCurrents(forecastMinutes);
        if (ask !== _forecastAsk) return;
        currentStationsData = stations;

        // Clear old markers
        currentLayer.clearLayers();
        currentMarkers.clear();

        stations.forEach(s => {
            const marker = L.marker([s.lat, s.lon], {
                icon: createCurrentArrow(s),
                zIndexOffset: -100,
            })
                .bindPopup(`<div class="popup-content">
                    <h3>${s.name}</h3>
                    <div class="popup-row"><span class="popup-label">Speed</span><span class="popup-value">${s.speed.toFixed(2)} kn</span></div>
                    <div class="popup-row"><span class="popup-label">Direction</span><span class="popup-value">${s.direction.toFixed(0)}°</span></div>
                    <div class="popup-row"><span class="popup-label">Type</span><span class="popup-value" style="color: ${s.type === 'flood' ? '#3498db' : '#e67e22'}">${s.type === 'flood' ? 'Flood (incoming)' : 'Ebb (outgoing)'}</span></div>
                </div>`, { className: 'vessel-popup', maxWidth: 200 });

            currentLayer.addLayer(marker);
            currentMarkers.set(s.station_id, marker);
        });

        // Update tidal flow overlay
        if (stations.length > 0 && tidalFlow) {
            tidalFlow.setStations(stations);
            // Show legend with station source if no grid loaded yet
            if (!tidalFlow.grid) {
                const legend = document.getElementById('flow-legend');
                const source = document.getElementById('flow-legend-source');
                if (legend) legend.classList.add('visible');
                if (source && !source.textContent) source.textContent = 'NOAA Tidal Stations';
            }
        }
    } catch (e) {
        // Currents are optional — fail silently
    }
}

// --- Tidal Flow Overlay ---
if (typeof TidalFlowOverlay !== 'undefined') {
    tidalFlow = new TidalFlowOverlay(map, {
        particleCount: 3000,
        particleAge: 140,
        speedFactor: 0.003,
        fadeOpacity: 0.96,
        lineWidth: 2.0,
        useWaterMask: false,
    });
    tidalFlow.start();
    map.on('baselayerchange', e => tidalFlow.setBasemapLight(e.layer !== darkLayer));
}

// Load currents on startup and refresh every 60 seconds.
//
// The first load must wait for /config.json: until it resolves, data-loader's
// noaaApi()/openMeteoApi() still return the hardcoded api.tidesandcurrents.noaa.gov
// URLs, so on the boat with no internet this request would bypass the Pi's disk
// cache entirely, hang its full timeout, and render "unavailable" until the next
// refresh tick.
_configPromise.then(() => loadCurrents());
autoRefreshTimers.currents = setInterval(loadCurrents, 60000);

// Load SFBOFS grid data for high-resolution tidal flow
function initFlowLegend() {
    const bar = document.getElementById('flow-legend-bar');
    if (bar && tidalFlow) {
        // Each stop at its real speed on the 0–4 kn bar, so the ticks agree with the map.
        const stops = tidalFlow.colorStops.map(s =>
            `rgb(${s.color.join(',')}) ${(Math.min(s.speed, 4) / 4 * 100).toFixed(1)}%`);
        bar.style.background = `linear-gradient(to right, ${stops.join(', ')})`;
    }
}
initFlowLegend();

async function loadCurrentField() {
    if (window._raceView && window._raceView.visible) return;      // race mode draws the tide of the time on its slider
    const flowLegendEl = document.getElementById('flow-legend');
    const flowSourceEl = document.getElementById('flow-legend-source');
    // Also make the legend visible: an error written into a still-hidden
    // element defeats the whole point of the message.
    const showErr = (msg) => {
        setLegendError(flowSourceEl, msg);
        if (flowLegendEl) flowLegendEl.classList.add('visible');
    };
    try {
        // Show loading state in legend immediately
        if (flowSourceEl && !flowSourceEl.textContent) {
            flowSourceEl.innerHTML = '<span style="opacity:0.6">Loading current data\u2026</span>';
        }
        const ask = _forecastAsk;
        const data = await fetchCurrentField(forecastMinutes);
        if (ask !== _forecastAsk || window._raceView && window._raceView.visible) return;
        if (!data) {
            if (tidalFlow) tidalFlow.setGrid(null);
            showErr('Currents unavailable \u2014 Pi offline?');
            return;
        }
        if (data.error) {
            console.log('SFBOFS not available:', data.error);
            if (tidalFlow) tidalFlow.setGrid(null);
            showErr('Currents unavailable');
            return;
        }

        if (data.unavailable || data._pastEnd) {
            if (tidalFlow) tidalFlow.setGrid(null);
            if (data.stale) {
                showErr(`Tide forecast is ${data.runAgeHours} h old, too old to show`);
            } else if (data._pastEnd) {
                showErr(`Tide forecast ends ${new Date(data._t * 1000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', timeZone: 'America/Los_Angeles' })}`);
            } else {
                showErr(`No tide forecast for ${forecastTargetLabel()}`);
            }
            return;
        }

        if (tidalFlow) {
            tidalFlow.setGrid(data);
        }
        // Update legend
        if (flowLegendEl) flowLegendEl.classList.add('visible');
        const src = data.source || 'NOAA Stations';
        const run = data.model_run ? ` ${data.model_run}` : '';
        const fcst = forecastMinutes > 0 ? ` · forecast: ${forecastTargetLabel()}` : '';
        renderLegendSource(flowSourceEl, {
            text: `${src}${run}${fcst}`,
            age: formatDataAge(data.fetched_at),
            cacheMeta: data._cache_meta,
        });
    } catch (e) {
        console.log('Current field fetch failed (optional)');
        if (tidalFlow) tidalFlow.setGrid(null);
        showErr('Currents fetch failed — retrying when online');
    }
}

// Gated on /config.json for the same reason as loadCurrents() above — the
// dataBase() prefix isn't Pi-relative until the config lands.
_configPromise.then(() => loadCurrentField());
autoRefreshTimers.field = setInterval(loadCurrentField, 300000);  // Refresh every 5 minutes

// Load HYCOM ocean currents for tidal flow visualization outside SF Bay
async function loadHycomForOverlay() {
    if (!tidalFlow) return;
    try {
        const cache = await fetchHycomCurrents();
        if (cache && cache.grids.size > 0) {
            const grid = cache.grids.values().next().value;
            if (grid) tidalFlow.setHycomGrid(grid);
        }
    } catch (e) {}
}
loadHycomForOverlay();

// Tide Flow toggle — controls flow animation + heatmap together
document.getElementById('flow-toggle').addEventListener('click', () => {
    if (!tidalFlow) return;
    const btn = document.getElementById('flow-toggle');
    const legend = document.getElementById('flow-legend');
    if (tidalFlow.animating) {
        tidalFlow.stop();
        tidalFlow.setHeatmapEnabled(false);
        btn.textContent = 'Tide Flow: OFF';
        btn.classList.add('flow-off');
        if (legend) legend.classList.remove('visible');
    } else {
        tidalFlow.start();
        tidalFlow.setHeatmapEnabled(true);
        btn.textContent = 'Tide Flow: ON';
        btn.classList.remove('flow-off');
        if (legend) legend.classList.add('visible');
    }
});

// --- Data freshness indicator ---
function formatDataAge(fetchedAtStr) {
    if (!fetchedAtStr) return null;
    const fetched = new Date(fetchedAtStr.replace(' UTC', 'Z'));
    if (isNaN(fetched)) return null;
    const ageMs = Date.now() - fetched.getTime();
    const ageMins = Math.floor(ageMs / 60000);
    // green < 45 min, yellow < 6 h, red ≥ 6 h. >6h is the "you may be looking
    // at last night's wind" case the sailor needs to spot at a glance.
    let dotColor;
    if (ageMins < 45) dotColor = '#27ae60';
    else if (ageMins < 360) dotColor = '#f1c40f';
    else dotColor = '#e74c3c';
    let ageText;
    if (ageMins < 1) ageText = 'just now';
    else if (ageMins < 60) ageText = `${ageMins}m ago`;
    else {
        const h = Math.floor(ageMins / 60);
        const m = ageMins % 60;
        ageText = m > 0 ? `${h}h ${m}m ago` : `${h}h ago`;
    }
    const dot = document.createElement('span');
    dot.style.cssText = `display:inline-block;width:6px;height:6px;border-radius:50%;background:${dotColor};box-shadow:0 0 4px ${dotColor};margin-right:3px;vertical-align:middle;`;
    return { dot, ageText };
}

// The red "⚠ …" warning line shared by the flow and wind legends.
function setLegendError(el, msg) {
    if (!el) return;
    el.textContent = '';
    if (el.parentNode) el.parentNode.classList.add('has-err');      // a phone shows it over the open tray too
    const span = document.createElement('span');
    span.style.color = '#ff7b6b';
    span.textContent = `⚠ ${msg}`;
    el.appendChild(span);
}

/**
 * Render a legend's source line.
 *
 * `text` comes straight out of fetched JSON (data.source, data.model_run,
 * model_obs_time), so it goes in as a text node — never innerHTML.
 */
function renderLegendSource(el, { text, age, cacheMeta }) {
    if (!el) return;
    if (el.parentNode) el.parentNode.classList.remove('has-err');
    el.textContent = '';
    if (cacheMeta && cacheMeta.state === 'STALE') {
        const warn = document.createElement('span');
        warn.style.color = '#e74c3c';
        warn.textContent = '⚠ Pi offline';
        el.appendChild(warn);
        el.appendChild(document.createTextNode(' · '));
    }
    el.appendChild(document.createTextNode(text));
    if (age) {
        el.appendChild(document.createTextNode(' · '));
        el.appendChild(age.dot);
        el.appendChild(document.createTextNode(`fetched ${age.ageText}`));
    }
}

/** Forecast target time as a short local (PT) string, e.g. "Tue 3:00 PM". */
function forecastTargetLabel() {
    return new Date(Date.now() + forecastMinutes * 60000).toLocaleString('en-US', {
        weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles',
    });
}

/** Pretty-format a UTC ISO timestamp ("2026-05-18T02:00") as local HH:mm (PT). */
function formatModelTime(iso) {
    if (!iso) return '';
    const d = new Date(iso.endsWith('Z') ? iso : iso + 'Z');
    if (isNaN(d)) return '';
    return d.toLocaleString('en-US', {
        hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric',
        timeZone: 'America/Los_Angeles',
    });
}

// --- Wind Overlay ---
let windStationMarkers = null;

if (typeof WindOverlay !== 'undefined') {
    windOverlay = new WindOverlay(map, {
        particleCount: 800,
        particleAge: 120,
        speedFactor: 0.001,
        fadeOpacity: 0.96,
        lineWidth: 1.5,
    });
    // Start OFF by default — wind is opt-in
}

if (typeof WindStationMarkers !== 'undefined') {
    windStationMarkers = new WindStationMarkers(map, windOverlay);
}

// Wind legend gradient
function initWindLegend() {
    const bar = document.getElementById('wind-legend-bar');
    if (bar) {
        const scheme = windOverlay ? windOverlay.scheme : 'green';
        if (scheme === 'purple') {
            bar.style.background = 'linear-gradient(to right, rgb(140,120,180), rgb(160,100,200), rgb(190,80,220), rgb(220,120,220), rgb(240,190,230), rgb(255,255,255))';
        } else {
            bar.style.background = 'linear-gradient(to right, rgb(60,80,30), rgb(80,140,20), rgb(120,200,30), rgb(170,230,50), rgb(210,250,100), rgb(255,255,255))';
        }
    }
}
initWindLegend();

// Wind color scheme toggle
const windColorToggle = document.getElementById('wind-color-toggle');
if (windColorToggle) {
    function updateColorDots() {
        windColorToggle.querySelectorAll('.color-dot').forEach(dot => {
            dot.classList.toggle('active', dot.dataset.scheme === (windOverlay ? windOverlay.scheme : 'purple'));
        });
    }
    updateColorDots();

    windColorToggle.addEventListener('click', (e) => {
        const dot = e.target.closest('.color-dot');
        if (!dot || !windOverlay) return;
        windOverlay.setColorScheme(dot.dataset.scheme);
        if (windStationMarkers) windStationMarkers._updateMarkers();
        initWindLegend();
        updateColorDots();
    });
}

async function loadWindField() {
    const sourceEl = document.getElementById('wind-legend-source');
    // an error leaves no wind on the map: what was there is for another hour
    const showWindErr = (msg) => { if (windOverlay) windOverlay.setGrid(null); setLegendError(sourceEl, msg); };
    try {
        // Wind forecasts limited to 48h (HRRR model limit)
        if (forecastMinutes > 48 * 60) {
            // Beyond wind forecast range — show note in legend
            if (sourceEl) sourceEl.textContent = 'Wind forecast unavailable beyond 48h';
            return;
        }
        // Show loading state in legend immediately
        if (sourceEl && !sourceEl.textContent) {
            sourceEl.innerHTML = '<span style="opacity:0.6">Loading wind data\u2026</span>';
        }
        const ask = _forecastAsk;
        const data = await fetchWindField(forecastMinutes);
        if (ask !== _forecastAsk) return;
        if (!data) {
            showWindErr('Wind unavailable — Pi offline?');
            return;
        }
        if (data.error) {
            console.log('Wind data not available:', data.error);
            showWindErr(data.pastEnd ? `Wind forecast ends before ${forecastTargetLabel()}` : 'Wind unavailable');
            return;
        }

        // Feed grid to wind overlay
        if (windOverlay && data.grid) {
            windOverlay.setGrid(data.grid);
        }

        // Feed stations to markers
        if (windStationMarkers && data.stations) {
            windStationMarkers.setStations(data.stations);
        }

        // Update wind legend source text
        if (data.grid) {
            const src = data.grid.source || 'HRRR';
            const stationCount = data.stations ? data.stations.length : 0;
            const stationStr = stationCount ? ` · ${stationCount} stations` : '';
            const obs = data.grid.model_run || data.grid.model_obs_time
                ? ` · model: ${formatModelTime(data.grid.model_run || data.grid.model_obs_time)}`
                : '';
            const fcst = forecastMinutes > 0 ? ` · forecast: ${forecastTargetLabel()}` : '';
            renderLegendSource(sourceEl, {
                text: `${src}${obs}${fcst}`,
                age: formatDataAge(data.grid.fetched_at),
                cacheMeta: data.grid._cache_meta,
            });
            if (sourceEl && stationStr) sourceEl.appendChild(document.createTextNode(stationStr));
        }
    } catch (e) {
        console.log('Wind field fetch failed (optional)');
        showWindErr('Wind fetch failed — retrying when online');
    }
}

// Load wind data on startup (after /config.json, so the Open-Meteo request goes
// through the Pi proxy at sea) and refresh every 5 minutes
_configPromise.then(() => loadWindField());

// --- Tide Height Stations ---
let tideStations = [];  // array of {station_id, name, lat, lon, height_ft, next_extreme, observed_ft?, obs_time?, gauge? (compareGaugeToPrediction)}
let tideStationMarkers = null;  // L.layerGroup
let tideMarkersVisible = false;

async function loadTideHeight() {
    try {
        const ask = _forecastAsk;
        const data = await fetchTideHeights(forecastMinutes);
        if (ask !== _forecastAsk) return;
        if (Array.isArray(data)) {
            tideStations = data;
            // Fetch real-time observations only in real-time mode
            if (forecastMinutes === 0) {
                try {
                    const obs = await fetchWaterLevels();
                    if (ask !== _forecastAsk) return;
                    for (const s of tideStations) {
                        const wl = obs.get(s.station_id);
                        if (wl) {
                            s.observed_ft = wl.value;
                            s.obs_time = wl.time;
                            // Against the prediction at the reading's own time,
                            // with its age — never against now's prediction (P44).
                            s.gauge = compareGaugeToPrediction(s.station_id, wl);
                        }
                    }
                } catch (e) {
                    console.log('Water level fetch failed:', e);
                }
            }
            updateTideMarkers();
            updateFlowConfidence();
        }
    } catch (e) {
        console.log('Tide height fetch failed:', e);
    }
}

function updateTideMarkers() {
    if (!tideStationMarkers) {
        tideStationMarkers = L.layerGroup();
    }
    tideStationMarkers.clearLayers();
    console.log('Updating tide markers:', tideStations.length, 'stations');

    for (const s of tideStations) {
        // Fresh gauge reading if we have one, else the prediction (P44).
        const reading = tideMarkerReading(s, forecastMinutes);
        const measured = reading.source === 'measured';
        const h = reading.value;
        const hasData = h != null;
        const sign = hasData && h >= 0 ? '+' : '';
        const color = !hasData ? '#888' : (h >= 0 ? '#5dade2' : '#e74c3c');
        const size = 44;

        const label = hasData ? `${sign}${h.toFixed(1)}` : 'N/A';
        const textY = size / 2 + (hasData ? 1 : 5);
        const fontSize = hasData ? 11 : 12;
        // "ft" under a prediction, "meas" under a gauge reading, so the two can't be confused.
        const unit = measured ? 'meas' : 'ft';
        const ftLine = hasData ? `<text x="${size/2}" y="${size/2 + 13}" text-anchor="middle" fill="${color}" font-size="8">${unit}</text>` : '';
        const hasGauge = measured;
        const gaugeRing = hasGauge ? `<circle cx="${size/2}" cy="${size/2}" r="${size/2 - 0.5}" fill="none" stroke="#2ecc71" stroke-width="1.5" stroke-dasharray="3,2"/>` : '';
        const svg = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
            <circle cx="${size/2}" cy="${size/2}" r="${size/2 - 2}" fill="rgba(10,22,40,0.9)" stroke="${color}" stroke-width="2.5"/>
            ${gaugeRing}
            <text x="${size/2}" y="${textY}" text-anchor="middle" dominant-baseline="middle" fill="${color}" font-size="${fontSize}" font-weight="bold">${label}</text>
            ${ftLine}
        </svg>`;

        const icon = L.divIcon({
            html: svg,
            className: 'tide-station-icon',
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
        });

        // Build popup content
        let popupRows;
        if (!hasData) {
            popupRows = `<div class="popup-row"><span class="popup-label">Tide Height</span><span class="popup-value" style="color:#888">Data unavailable</span></div>`;
        } else {
            // A measured marker leads with the measurement; the comparison rows
            // below then give the prediction it was checked against.
            popupRows = measured ? ''
                : `<div class="popup-row"><span class="popup-label">Predicted</span><span class="popup-value" style="color:${color}">${sign}${h.toFixed(2)} ft</span></div>`;
            if (s.observed_ft != null && s.gauge) {
                const g = s.gauge;
                const obsSign = s.observed_ft >= 0 ? '+' : '';
                const obsColor = !g.fresh ? '#888' : (s.observed_ft >= 0 ? '#5dade2' : '#e74c3c');
                const age = g.clockMismatch ? 'time ahead of this device'
                    : g.ageMin < 90 ? `${g.ageMin} min ago` : `${(g.ageMin / 60).toFixed(1)} h ago`;
                popupRows += `<div class="popup-row"><span class="popup-label">${measured ? 'Measured' : 'Observed'}</span><span class="popup-value" style="color:${obsColor}">${obsSign}${s.observed_ft.toFixed(2)} ft · ${age}</span></div>`;
                if (g.clockMismatch) {
                    popupRows += `<div class="popup-row"><span class="popup-label">Difference</span><span class="popup-value" style="color:#e74c3c">device clock wrong — not compared</span></div>`;
                } else if (!g.fresh) {
                    popupRows += `<div class="popup-row"><span class="popup-label">Difference</span><span class="popup-value" style="color:#e74c3c">stale reading — not compared</span></div>`;
                } else if (g.delta != null) {
                    // Difference is against the prediction at the reading's time,
                    // so show that prediction too or the rows don't add up (P44).
                    const pSign = g.predicted >= 0 ? '+' : '';
                    const deltaSign = g.delta >= 0 ? '+' : '';
                    const deltaColor = Math.abs(g.delta) <= 0.3 ? '#2ecc71' : '#f39c12';
                    popupRows += `<div class="popup-row"><span class="popup-label">Predicted @ reading</span><span class="popup-value">${pSign}${g.predicted.toFixed(2)} ft</span></div>`;
                    popupRows += `<div class="popup-row"><span class="popup-label">Difference</span><span class="popup-value" style="color:${deltaColor}">${deltaSign}${g.delta.toFixed(2)} ft</span></div>`;
                }
            }
            if (s.next_extreme) {
                const ex = s.next_extreme;
                const exTime = new Date(ex.time + 'Z').toLocaleTimeString('en-US', {
                    hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles'
                });
                const exColor = ex.type === 'High' ? '#5dade2' : '#e74c3c';
                popupRows += `<div class="popup-row"><span class="popup-label">Next ${ex.type}</span><span class="popup-value" style="color:${exColor}">${ex.height_ft.toFixed(2)} ft @ ${exTime}</span></div>`;
            }
        }
        // Show forecast time if in forecast mode
        if (forecastMinutes > 0) {
            const target = new Date(Date.now() + forecastMinutes * 60000);
            const fTime = target.toLocaleString('en-US', {
                weekday: 'short', month: 'short', day: 'numeric',
                hour: 'numeric', minute: '2-digit',
                timeZone: 'America/Los_Angeles'
            });
            popupRows += `<div class="popup-row"><span class="popup-label">Forecast time</span><span class="popup-value" style="color:#f39c12">${fTime}</span></div>`;
        }
        if (hasData) popupRows += `<div class="popup-row"><span class="popup-label">Datum</span><span class="popup-value">MLLW</span></div>`;

        const marker = L.marker([s.lat, s.lon], { icon, zIndexOffset: 500 })
            .bindPopup(`<div class="popup-content"><h3>${s.name}</h3>${popupRows}</div>`, { className: 'vessel-popup', maxWidth: 240 });

        tideStationMarkers.addLayer(marker);
    }

    // Re-add to map if toggle is on
    if (tideMarkersVisible) {
        tideStationMarkers.addTo(map);
    }
}

function updateFlowConfidence() {
    const el = document.getElementById('flow-legend-confidence');
    if (!el) return;

    if (forecastMinutes !== 0) {
        el.innerHTML = '';
        return;
    }

    // The verdict lives in data-loader.js's flowConfidenceVerdict() so it is
    // tested; this only renders it. It never returns "nothing" (P44).
    const v = flowConfidenceVerdict(tideStations);
    const dim = (t) => `<span style="color:#4a6a8a">${t}</span>`;

    if (v.level === 'unavailable') {
        let why, detail;
        if (v.reason === 'stale') {
            const a = v.newestAgeMin;
            why = `(newest reading ${a < 90 ? `${a} min` : `${(a / 60).toFixed(1)} h`} old)`;
            detail = 'No live gauge data — can\'t confirm current predictions';
        } else if (v.reason === 'clock') {
            why = '(gauge times ahead of this device)';
            detail = 'Check this device\'s clock — readings can\'t be aged';
        } else if (v.reason === 'no-prediction') {
            why = '(readings are live)';
            detail = 'No tide prediction covers the reading time yet — retrying';
        } else {
            why = '(no gauge readings)';
            detail = 'Gauges unreachable — can\'t confirm current predictions';
        }
        el.innerHTML = `<span>⚪ Gauge check unavailable</span> <span class="flow-why">${dim(why)}<br>${dim(detail)}</span>`;
        return;
    }

    const avgDelta = v.avgDelta;
    const avgSign = v.sign;

    let dot, label, detail;
    if (v.level === 'high') {
        dot = '🟢';
        label = 'High confidence';
        detail = 'Gauges match predictions — current speed & timing reliable';
    } else if (v.level === 'moderate') {
        dot = '🟡';
        label = 'Moderate confidence';
        detail = avgSign === 'higher'
            ? 'Water higher than predicted — currents ~10-20% stronger, slack may come earlier'
            : 'Water lower than predicted — currents ~10-20% weaker, slack may come later';
    } else {
        dot = '🔴';
        label = 'Low confidence';
        detail = avgSign === 'higher'
            ? 'Water much higher — expect stronger currents & earlier slack times'
            : 'Water much lower — expect weaker currents & later slack times';
    }

    el.innerHTML = `<span>${dot} ${label}</span> <span style="color:#4a6a8a">(avg Δ${avgDelta.toFixed(1)}ft ${avgSign})</span><span class="flow-why"><br><span style="color:#4a6a8a">${detail}</span></span>`;
}

// Gated on /config.json so the NOAA tide/water-level requests resolve to the Pi
// proxy on the first pass instead of the hardcoded public API.
_configPromise.then(() => loadTideHeight());

// Tide toggle button
const tideToggleBtn = document.getElementById('tide-toggle');
if (tideToggleBtn) {
    tideToggleBtn.classList.add('tide-off');
    tideToggleBtn.addEventListener('click', () => {
        tideMarkersVisible = !tideMarkersVisible;
        if (tideMarkersVisible) {
            if (tideStationMarkers) tideStationMarkers.addTo(map);
            tideToggleBtn.textContent = 'Tide: ON';
            tideToggleBtn.classList.remove('tide-off');
        } else {
            if (tideStationMarkers) map.removeLayer(tideStationMarkers);
            tideToggleBtn.textContent = 'Tide: OFF';
            tideToggleBtn.classList.add('tide-off');
        }
    });
}

autoRefreshTimers.wind = setInterval(loadWindField, 300000);

// Wind toggle button
const windToggleBtn = document.getElementById('wind-toggle');
if (windToggleBtn) {
    windToggleBtn.classList.add('wind-off');  // Start OFF
    windToggleBtn.addEventListener('click', () => {
        const legend = document.getElementById('wind-legend');
        const isOn = windOverlay && windOverlay.animating;
        if (isOn) {
            if (windOverlay) windOverlay.stop();
            if (windStationMarkers) windStationMarkers.hide();
            windToggleBtn.textContent = 'Wind: OFF';
            windToggleBtn.classList.add('wind-off');
            if (legend) legend.classList.remove('visible');
        } else {
            if (windOverlay) windOverlay.start();
            // Only show station markers in real-time mode
            if (windStationMarkers && forecastMinutes === 0) windStationMarkers.show();
            windToggleBtn.textContent = 'Wind: ON';
            windToggleBtn.classList.remove('wind-off');
            if (legend) legend.classList.add('visible');
        }
    });
}

// --- Forecast Time Shift (Windy-style timeline) ---
const forecastBanner = document.getElementById('forecast-banner');
const forecastTimeDisplay = document.getElementById('forecast-time-display');
const forecastProgressBar = document.getElementById('forecast-progress-bar');
const timelineTrack = document.getElementById('timeline-track');
const timelineScroll = document.getElementById('timeline-scroll');
const timelineGoBtn = document.getElementById('timeline-go');
const timelineNowBtn = document.getElementById('timeline-now');
const timelineCalBtn = document.getElementById('timeline-calendar');
const timePickerPanel = document.getElementById('time-picker-panel');
const forecastDateInput = document.getElementById('forecast-date');
const forecastTimeInput = document.getElementById('forecast-time');
const forecastGoBtn = document.getElementById('forecast-go');
const forecastCancelBtn = document.getElementById('forecast-cancel');

let _forecastLoading = false;
let _selectedHourEl = null;  // currently highlighted hour element
let _windWasOn = false;      // track if wind was on before going beyond 48h

// --- Build the 48-hour timeline ---
function buildTimeline() {
    if (!timelineTrack) return;
    timelineTrack.innerHTML = '';

    const now = new Date();
    // Round down to the current hour
    const startHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours());
    const currentHourMs = startHour.getTime();

    // Group hours by day
    const dayGroups = {};  // key: "YYYY-MM-DD", value: [{hour, label, isNow, minutesFromNow}]
    for (let h = 0; h <= 48; h++) {
        const t = new Date(currentHourMs + h * 3600000);
        const dayKey = t.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
        if (!dayGroups[dayKey]) dayGroups[dayKey] = [];
        const hourLabel = t.toLocaleTimeString('en-US', {
            hour: 'numeric', hour12: true, timeZone: 'America/Los_Angeles'
        }).replace(' ', '').toLowerCase(); // "8pm", "11am"
        dayGroups[dayKey].push({
            date: t,
            label: h === 0 ? 'Now' : hourLabel,
            isNow: h === 0,
            minutesFromNow: h * 60
        });
    }

    // Render each day
    for (const [dayKey, hours] of Object.entries(dayGroups)) {
        const dayGroup = document.createElement('div');
        dayGroup.className = 'timeline-day-group';

        // Day label
        const dayLabel = document.createElement('div');
        dayLabel.className = 'timeline-day-label';
        const dayDate = new Date(dayKey + 'T12:00:00');
        dayLabel.textContent = dayDate.toLocaleDateString('en-US', {
            weekday: 'short', month: 'short', day: 'numeric',
            timeZone: 'America/Los_Angeles'
        });
        dayGroup.appendChild(dayLabel);

        // Hours row
        const hoursRow = document.createElement('div');
        hoursRow.className = 'timeline-hours-row';

        for (const hr of hours) {
            const el = document.createElement('div');
            el.className = 'timeline-hour';
            if (hr.isNow) el.classList.add('now');
            el.textContent = hr.label;
            el.dataset.minutes = hr.minutesFromNow;

            el.addEventListener('click', () => {
                selectTimelineHour(el, hr.minutesFromNow);
            });

            hoursRow.appendChild(el);
        }

        dayGroup.appendChild(hoursRow);
        timelineTrack.appendChild(dayGroup);
    }
}

function selectTimelineHour(el, minutes) {
    // Deselect previous
    if (_selectedHourEl) _selectedHourEl.classList.remove('selected');

    if (minutes === 0) {
        // Clicking "Now" resets
        _selectedHourEl = null;
        forecastMinutes = 0;
        timelineGoBtn.classList.add('hidden');
        updateTimeShiftUI();
        reloadEnvironmentalData();
        return;
    }

    _selectedHourEl = el;
    el.classList.add('selected');
    forecastMinutes = minutes;
    timelineGoBtn.classList.remove('hidden');
    updateTimeShiftUI();
    // Do NOT fetch yet — user must click GO
}

function updateTimeShiftUI() {
    _syncFcstSlider();
    const isForecast = forecastMinutes > 0;
    const statusBar = document.getElementById('status-bar');

    if (!isForecast) {
        forecastBanner.classList.add('hidden');
        statusBar.classList.remove('forecast-mode');
        // Restore wind if it was on before going beyond 48h
        if (_windWasOn && windOverlay && !windOverlay.animating) {
            windOverlay.start();
            const windLegend = document.getElementById('wind-legend');
            if (windLegend) windLegend.classList.add('visible');
            _windWasOn = false;
        }
        if (windStationMarkers && windOverlay && windOverlay.animating) {
            windStationMarkers.show();
        }
    } else {
        const target = new Date(Date.now() + forecastMinutes * 60000);
        const fullTime = target.toLocaleString('en-US', {
            weekday: 'long', month: 'short', day: 'numeric',
            hour: 'numeric', minute: '2-digit',
            timeZone: 'America/Los_Angeles'
        });
        forecastTimeDisplay.textContent = fullTime;
        forecastBanner.classList.remove('hidden');
        statusBar.classList.add('forecast-mode');
        if (windStationMarkers) windStationMarkers.hide();

        // Beyond 48h — no wind forecast available, turn off wind overlay
        const windLegend = document.getElementById('wind-legend');
        if (forecastMinutes > 48 * 60) {
            if (windOverlay && windOverlay.animating) {
                _windWasOn = true;
                windOverlay.stop();
                if (windLegend) windLegend.classList.remove('visible');
            }
        } else if (_windWasOn) {
            // Back within 48h — restore wind if user had it on
            if (windOverlay && !windOverlay.animating) {
                windOverlay.start();
                if (windLegend) windLegend.classList.add('visible');
            }
            _windWasOn = false;
        }
    }
}

function setForecastProgress(loaded, total) {
    if (!forecastProgressBar) return;
    const pct = Math.round((loaded / total) * 100);
    forecastProgressBar.style.width = pct + '%';
    if (forecastTimeDisplay && loaded < total) {
        const target = new Date(Date.now() + forecastMinutes * 60000);
        const fullTime = target.toLocaleString('en-US', {
            weekday: 'long', month: 'short', day: 'numeric',
            hour: 'numeric', minute: '2-digit',
            timeZone: 'America/Los_Angeles'
        });
        forecastTimeDisplay.textContent = fullTime + ' — ' + pct + '%';
    }
}

function setForecastLoading(loading) {
    _forecastLoading = loading;
    if (loading && forecastMinutes > 0) {
        forecastBanner.classList.remove('hidden');
        if (forecastProgressBar) forecastProgressBar.style.width = '0%';
        const target = new Date(Date.now() + forecastMinutes * 60000);
        const fullTime = target.toLocaleString('en-US', {
            weekday: 'long', month: 'short', day: 'numeric',
            hour: 'numeric', minute: '2-digit',
            timeZone: 'America/Los_Angeles'
        });
        forecastTimeDisplay.textContent = fullTime + ' — 0%';
    } else {
        if (forecastProgressBar) forecastProgressBar.style.width = '100%';
        if (forecastMinutes > 0) {
            const target = new Date(Date.now() + forecastMinutes * 60000);
            const fullTime = target.toLocaleString('en-US', {
                weekday: 'long', month: 'short', day: 'numeric',
                hour: 'numeric', minute: '2-digit',
                timeZone: 'America/Los_Angeles'
            });
            forecastTimeDisplay.textContent = fullTime + ' \u2714';
        }
        // Fade progress bar after completion
        setTimeout(() => {
            if (forecastProgressBar && !_forecastLoading) forecastProgressBar.style.width = '0%';
        }, 1500);
    }
}

function manageAutoRefresh() {
    clearInterval(autoRefreshTimers.currents);
    clearInterval(autoRefreshTimers.field);
    clearInterval(autoRefreshTimers.wind);
    clearInterval(autoRefreshTimers.tide);

    if (forecastMinutes === 0) {
        autoRefreshTimers.currents = setInterval(loadCurrents, 60000);
        autoRefreshTimers.field = setInterval(loadCurrentField, 300000);
        autoRefreshTimers.wind = setInterval(loadWindField, 300000);
        autoRefreshTimers.tide = setInterval(loadTideHeight, 300000);
    }
}

async function reloadEnvironmentalData() {
    _forecastAsk++;
    // until the new hour is drawn the map is still the last one
    ['flow-legend-source', 'wind-legend-source'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = forecastMinutes > 0 ? `Loading ${forecastTargetLabel()}\u2026` : 'Loading now\u2026';
    });
    manageAutoRefresh();
    const hasCachedDl = !!_getLastDlTime();
    if (!hasCachedDl) setForecastLoading(true);

    let loaded = 0;
    const total = forecastMinutes > 48 * 60 ? 3 : 4;  // currents + field + tide (+ wind if ≤48h)

    try {
        const promises = [
            loadCurrents().then(() => { loaded++; if (!hasCachedDl) setForecastProgress(loaded, total); }),
            loadCurrentField().then(() => { loaded++; if (!hasCachedDl) setForecastProgress(loaded, total); }),
            loadTideHeight().then(() => { loaded++; if (!hasCachedDl) setForecastProgress(loaded, total); }),
        ];
        if (forecastMinutes <= 48 * 60) {
            promises.push(loadWindField().then(() => { loaded++; if (!hasCachedDl) setForecastProgress(loaded, total); }));
        }
        await Promise.allSettled(promises);
    } finally {
        if (!hasCachedDl) setForecastLoading(false);
    }
}

// --- GO button ---
if (timelineGoBtn) {
    timelineGoBtn.addEventListener('click', () => {
        if (forecastMinutes > 0) {
            reloadEnvironmentalData();
        }
    });
}

// --- NOW button ---
if (timelineNowBtn) {
    timelineNowBtn.addEventListener('click', () => {
        forecastMinutes = 0;
        if (_selectedHourEl) _selectedHourEl.classList.remove('selected');
        _selectedHourEl = null;
        timelineGoBtn.classList.add('hidden');
        updateTimeShiftUI();
        reloadEnvironmentalData();
    });
}

// --- Calendar button — open date/time picker ---
if (timelineCalBtn) {
    timelineCalBtn.addEventListener('click', () => {
        const target = new Date(Date.now() + forecastMinutes * 60000);
        const laDate = target.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
        const laTime = target.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', timeZone: 'America/Los_Angeles' });
        if (forecastDateInput) forecastDateInput.value = laDate;
        if (forecastTimeInput) forecastTimeInput.value = laTime;

        // Min = today, no max (tides are unlimited)
        const now = new Date();
        const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
        if (forecastDateInput) {
            forecastDateInput.min = todayStr;
            forecastDateInput.removeAttribute('max');
        }

        if (timePickerPanel) timePickerPanel.classList.remove('hidden');
    });
}

// --- Date/time picker Go button ---
if (forecastGoBtn) {
    forecastGoBtn.addEventListener('click', () => {
        const dateVal = forecastDateInput ? forecastDateInput.value : '';
        const timeVal = forecastTimeInput ? forecastTimeInput.value : '12:00';
        if (!dateVal) return;

        const targetStr = `${dateVal}T${timeVal}:00`;
        const target = new Date(targetStr);
        const nowMs = Date.now();
        const diffMs = target.getTime() - nowMs;

        if (diffMs <= 0) {
            forecastMinutes = 0;
        } else {
            forecastMinutes = Math.round(diffMs / 60000);
        }

        // Highlight corresponding hour on the strip if within 48h
        if (_selectedHourEl) _selectedHourEl.classList.remove('selected');
        _selectedHourEl = null;
        if (forecastMinutes > 0 && forecastMinutes <= 48 * 60) {
            const hourSlot = Math.round(forecastMinutes / 60);
            const hourEls = timelineTrack.querySelectorAll('.timeline-hour');
            if (hourEls[hourSlot]) {
                _selectedHourEl = hourEls[hourSlot];
                _selectedHourEl.classList.add('selected');
            }
        }

        if (timePickerPanel) timePickerPanel.classList.add('hidden');
        timelineGoBtn.classList.add('hidden');
        updateTimeShiftUI();
        reloadEnvironmentalData();
    });
}

// --- Date/time picker Cancel ---
if (forecastCancelBtn) {
    forecastCancelBtn.addEventListener('click', () => {
        if (timePickerPanel) timePickerPanel.classList.add('hidden');
    });
}

// Build the timeline on load
buildTimeline();

// =============================================================================
// MOBILE FORECAST QUICK BUTTONS
// =============================================================================

// The phone's time slider: now, then the next 24 whole hours, by the clock. The time picked stays that time: as the minutes
// pass, forecastMinutes shrinks, and at the hour itself the map is live again.
let _syncFcstSlider = function() {};

(function() {
    const fcstNowBtn = document.getElementById('fcst-now');
    const fcstSetTimeBtn = document.getElementById('fcst-set-time');
    const slider = document.getElementById('fcst-slider');
    const label = document.getElementById('fcst-label');
    const ticks = document.getElementById('fcst-ticks');
    const HOUR = 3600000;
    let target = null;        // ms, the time picked on the slider; null = now, or a time set elsewhere
    let timer = null;

    const say = (ms, opts) => new Date(ms).toLocaleString('en-US', Object.assign({ timeZone: 'America/Los_Angeles' }, opts));
    const hourAt = (i) => (Math.floor(Date.now() / HOUR) + i) * HOUR;
    const minutesTo = (ms) => Math.max(0, Math.ceil((ms - Date.now()) / 60000));

    function showLabel(ms) {
        const now = ms === null;
        label.textContent = now ? 'Now, ' + say(Date.now(), { hour: 'numeric', minute: '2-digit' })
            : say(ms, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
        slider.setAttribute('aria-valuetext', label.textContent);
        label.classList.toggle('ahead', !now);
        if (fcstNowBtn) fcstNowBtn.classList.toggle('active', now);
    }
    function drawTicks() {
        ticks.textContent = '';
        for (let i = 1; i <= +slider.max; i++) {
            const h = parseInt(say(hourAt(i), { hour: 'numeric', hour12: false }), 10);
            if (h % 3) continue;
            const t = document.createElement('span');
            t.textContent = say(hourAt(i), { hour: 'numeric' }).replace(/\s/g, '').replace('M', '').toLowerCase();
            t.style.left = (i / +slider.max * 100) + '%';
            ticks.appendChild(t);
        }
    }
    function load() {
        if (_selectedHourEl) _selectedHourEl.classList.remove('selected');
        _selectedHourEl = null;
        timelineGoBtn.classList.add('hidden');
        updateTimeShiftUI();
        reloadEnvironmentalData();
    }
    function pick(ms) {
        target = ms;
        forecastMinutes = ms === null ? 0 : minutesTo(ms);
        load();
    }

    // Whatever set the time (this slider, the date picker, NOW), show it. A time past the slider's end stands at its end.
    _syncFcstSlider = function() {
        if (!slider) return;
        if (forecastMinutes === 0) target = null;
        else if (target === null || Math.abs(minutesTo(target) - forecastMinutes) > 1) target = Date.now() + forecastMinutes * 60000;
        slider.value = target === null ? 0 : Math.max(1, Math.min(+slider.max, Math.round((target - hourAt(0)) / HOUR)));
        drawTicks();
        showLabel(target);
    };

    if (slider) {
        // the time shows while it slides; the map loads when it rests
        slider.addEventListener('input', () => { clearTimeout(timer); showLabel(+slider.value ? hourAt(+slider.value) : null); });
        slider.addEventListener('change', () => {
            clearTimeout(timer);
            const i = +slider.value;
            timer = setTimeout(() => pick(i ? hourAt(i) : null), 200);
        });
        setInterval(() => {
            if (slider === document.activeElement && slider.matches(':active')) return;      // a finger is on it
            if (target !== null) {
                forecastMinutes = minutesTo(target);
                if (!forecastMinutes) { pick(null); return; }
            }
            _syncFcstSlider();
        }, 30000);
        _syncFcstSlider();
    }

    // NOW button
    if (fcstNowBtn) fcstNowBtn.addEventListener('click', () => pick(null));

    // Set FCST TIME button — opens the date/time picker
    if (fcstSetTimeBtn) {
        fcstSetTimeBtn.addEventListener('click', () => {
            // Same logic as the calendar button
            const target = new Date(Date.now() + forecastMinutes * 60000);
            const laDate = target.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
            const laTime = target.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', timeZone: 'America/Los_Angeles' });
            if (forecastDateInput) forecastDateInput.value = laDate;
            if (forecastTimeInput) forecastTimeInput.value = laTime;

            const now = new Date();
            const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
            if (forecastDateInput) {
                forecastDateInput.min = todayStr;
                forecastDateInput.removeAttribute('max');
            }

            if (timePickerPanel) timePickerPanel.classList.remove('hidden');
        });
    }
})();

// =============================================================================
// OFFLINE SUPPORT — pre-fetch environmental data for offline PWA use
// =============================================================================

// --- Download status badges ---
const DL_CATEGORIES = ['flow', 'wind', 'tides', 'currents'];
const DL_BADGE_IDS = { flow: 'dl-flow', wind: 'dl-wind', tides: 'dl-tide', currents: 'dl-curr' };

function _getDlStatus() {
    try { return JSON.parse(localStorage.getItem('ais_dl_status') || '{}'); } catch { return {}; }
}

// Compute hours of forward forecast remaining from stored model_run + file count
// How far ahead of now the cached flow data reaches, in hours.
// Keyed off the highest hour actually cached — NOT the count. With gaps the two
// diverge, and using the count would understate reach (reporting wrong info).
function _flowHoursAhead(modelRun, maxHour) {
    if (!modelRun || maxHour == null || maxHour < 0) return null;
    const m = modelRun.match(/t(\d{2})z (\d{2})\/(\d{2})/);
    if (!m) return null;
    const now = new Date();
    let runTime = new Date(Date.UTC(now.getUTCFullYear(), +m[2] - 1, +m[3], +m[1], 0, 0));
    // Guard against Dec/Jan year boundary: if runTime is >12h in future, it's last year
    if (runTime - now > 12 * 3600000) runTime.setUTCFullYear(runTime.getUTCFullYear() - 1);
    const lastHour = new Date(runTime.getTime() + maxHour * 3600000);
    return Math.max(0, Math.floor((lastHour - now) / 3600000));
}

function _setDlCategory(cat, success) {
    if (!success) {
        _updateDlBadge(cat, null); // revert to dim — needs retry
        return;
    }
    const s = _getDlStatus();
    s[cat] = new Date().toISOString();
    let hoursAhead = null;
    let gaps = null;
    if (cat === 'flow' && typeof success === 'object') {
        s['flow_count'] = success.count;
        s['flow_max_hour'] = success.maxHour;
        s['flow_gaps'] = success.gaps || [];
        s['flow_model_run'] = success.modelRun || null;
        gaps = s['flow_gaps'];
        hoursAhead = _flowHoursAhead(success.modelRun, success.maxHour);
        // If we can't compute hours (broken model_run), treat as failed download
        if (hoursAhead === null) { _updateDlBadge(cat, null); return; }
    }
    // A full quota must not swallow a download that actually succeeded. This used
    // to throw BEFORE _updateDlBadge, so an exhausted localStorage left every
    // badge dim after four successful fetches — the P04 failure: a badge that no
    // longer reflects verified data. The badge is the truth; persistence is the
    // convenience, so the badge goes first and the write may fail.
    _updateDlBadge(cat, 'done', hoursAhead, gaps);
    try {
        localStorage.setItem('ais_dl_status', JSON.stringify(s));
    } catch (e) {
        console.warn('[dl] could not persist download status (storage full?)', e);
    }
}

function _updateDlBadge(cat, state, hours, gaps) {
    const el = document.getElementById(DL_BADGE_IDS[cat]);
    if (!el) return;
    el.classList.remove('done', 'loading', 'partial');
    const nGaps = (gaps && gaps.length) || 0;
    // An incomplete sweep must never look like a clean one. A smaller "+Nh" on
    // its own is indistinguishable from a shorter model run, so flag the holes
    // explicitly instead of letting the number quietly imply completeness.
    if (state === 'done' && nGaps > 0) {
        el.classList.add('partial');
        el.title = `${nGaps} forecast hour${nGaps > 1 ? 's' : ''} missing (${gaps.join(', ')}) `
            + '— network errors during download. Tap download to retry.';
    } else {
        if (state) el.classList.add(state);
        el.removeAttribute('title');
    }
    if (cat === 'flow') {
        if (hours == null) el.textContent = 'Flow';
        else el.textContent = nGaps > 0 ? `Flow +${hours}h ⚠${nGaps}` : `Flow +${hours}h`;
    }
}

function _initDlBadges() {
    const s = _getDlStatus();
    const sixHours = 6 * 3600 * 1000;
    for (const cat of DL_CATEGORIES) {
        const ts = s[cat] ? new Date(s[cat]).getTime() : 0;
        let isDone = ts && (Date.now() - ts < sixHours);
        // Wind badge: only show green if data is actually cached in memory
        if (cat === 'wind' && isDone && typeof getWindGridForHour === 'function' && !getWindGridForHour(0)) {
            isDone = false;
        }
        // Older entries predate flow_max_hour; fall back to count-1, which is
        // correct for the gapless sweeps that were the only kind then possible.
        const maxHour = (s['flow_max_hour'] != null)
            ? s['flow_max_hour']
            : (s['flow_count'] ? s['flow_count'] - 1 : null);
        const hoursAhead = (cat === 'flow' && isDone)
            ? _flowHoursAhead(s['flow_model_run'], maxHour)
            : null;
        _updateDlBadge(cat, isDone ? 'done' : null, hoursAhead,
            cat === 'flow' ? s['flow_gaps'] : null);
    }
}

_initDlBadges();
const offlineBanner = document.getElementById('offline-banner');
const offlineCacheAge = document.getElementById('offline-cache-age');
const offlineDlBtn = document.getElementById('offline-download');
const offlineDlPanel = document.getElementById('offline-dl-panel');
const offlineDlBar = document.getElementById('offline-dl-bar');
const offlineDlStatus = document.getElementById('offline-dl-status');

let _isOffline = !navigator.onLine;
let _downloadingOffline = false;

// Called by load* functions when they get cached data from the service worker
function _notifyCachedData() {
    // Show banner if offline
    if (_isOffline && offlineBanner) {
        offlineBanner.classList.remove('hidden');
    }
}

// --- Offline/online detection ---
function updateOfflineBanner() {
    if (_isOffline) {
        if (offlineBanner) offlineBanner.classList.remove('hidden');
    } else {
        if (offlineBanner) offlineBanner.classList.add('hidden');
    }
}

window.addEventListener('offline', () => {
    _isOffline = true;
    updateOfflineBanner();
    // Stop auto-refresh timers — no point when offline
    clearInterval(autoRefreshTimers.currents);
    clearInterval(autoRefreshTimers.field);
    clearInterval(autoRefreshTimers.wind);
    clearInterval(autoRefreshTimers.tide);
});

window.addEventListener('online', () => {
    _isOffline = false;
    updateOfflineBanner();
    // Restart auto-refresh if in real-time mode
    if (forecastMinutes === 0) {
        manageAutoRefresh();
        // Refresh data now that we're back online
        reloadEnvironmentalData();
    }
});

updateOfflineBanner();

// --- Download 24h of environmental data for offline use ---

const offlineDlLast = document.getElementById('offline-dl-last');
const offlineDlAge = document.getElementById('offline-dl-age');
const appBuildEl = document.getElementById('app-build');
if (appBuildEl) appBuildEl.textContent = APP_BUILD;

function _notifySwCacheReady() {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'ENV_CACHE_READY' });
    }
}

// In cache-first mode the SW serves cached bytes immediately and refreshes in
// the background. Without this, the map keeps showing the stale field until the
// next periodic tick (up to 5 min) — a first load after going online renders
// old currents and looks broken. Re-render the affected layer as soon as the
// background fetch lands. Debounced: one refresh per layer per burst, since a
// download sweep fires many of these at once.
const _refreshPending = { flow: false, wind: false };
function _scheduleRefresh(layer) {
    if (_refreshPending[layer]) return;
    _refreshPending[layer] = true;
    setTimeout(() => {
        _refreshPending[layer] = false;
        if (layer === 'flow') loadCurrentField();
        else if (layer === 'wind') loadWindField();
    }, 250);
}

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
        if (!e.data || e.data.type !== 'DATA_REFRESHED') return;
        const url = e.data.url || '';
        if (url.includes('/data/sfbofs') || url.includes('/data/hycom')) { noteSfbofsRefreshed(); _scheduleRefresh('flow'); }
        else if (url.includes('/data/wind') || url.includes('open-meteo')) {
            noteWindRefreshed();
            _scheduleRefresh('wind');
            if (window._raceView) window._raceView.windTry = 1;      // it looks again if its own is old
        }
    });
}

// The page is one screen that never scrolls. A phone's keyboard pushes it up to show the box being typed in, and some browsers
// leave it there after: the top hidden behind the tabs, an empty strip below. Put it back when nobody is typing.
function _settlePage() {
    const a = document.activeElement;
    if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.tagName === 'INPUT' && !/^(range|checkbox|radio|button|file)$/.test(a.type))) return;
    const root = document.scrollingElement || document.documentElement;
    if (root.scrollTop) root.scrollTop = 0;
    if (document.body.scrollTop) document.body.scrollTop = 0;
}
(function() {
    let timer = null;
    const soon = () => { clearTimeout(timer); timer = setTimeout(_settlePage, 250); };
    document.addEventListener('focusout', soon);
    window.addEventListener('scroll', soon);
    window.addEventListener('resize', soon);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', soon);
})();

function _getLastDlTime() {
    return localStorage.getItem('ais_offline_dl_time');
}

// If a previous download exists, tell SW to use cache-first
if (_getLastDlTime()) _notifySwCacheReady();

function _updateLastDlDisplay() {
    const last = _getLastDlTime();
    if (!last) {
        if (offlineDlLast) offlineDlLast.textContent = '';
        if (offlineDlAge) offlineDlAge.textContent = '';
        if (offlineDlBtn) offlineDlBtn.title = 'Download 24h for offline use';
        return;
    }
    const ageMins = Math.floor((Date.now() - new Date(last).getTime()) / 60000);
    let ageText;
    if (ageMins < 1) ageText = 'just now';
    else if (ageMins < 60) ageText = `${ageMins}m ago`;
    else {
        const h = Math.floor(ageMins / 60);
        const m = ageMins % 60;
        ageText = m > 0 ? `${h}h ${m}m ago` : `${h}h ago`;
    }
    if (offlineDlLast) offlineDlLast.textContent = `Last downloaded: ${ageText}`;
    if (offlineDlAge) offlineDlAge.textContent = `DL: ${ageText}`;
    if (offlineDlBtn) offlineDlBtn.title = `Download 24h · Last: ${ageText}`;
}

// Show last download time on load
_updateLastDlDisplay();

async function downloadForOffline(silent = false) {
    if (_downloadingOffline) return;
    _downloadingOffline = true;

    const btn = offlineDlBtn;
    if (btn) btn.classList.add('downloading');
    if (!silent) {
        if (offlineDlPanel) offlineDlPanel.classList.remove('hidden');
        if (offlineDlStatus) offlineDlStatus.textContent = 'Downloading data for offline use\u2026';
        if (offlineDlBar) offlineDlBar.style.width = '0%';
    }

    // Only mark not-yet-done badges as loading (keep green ones green)
    const s0 = _getDlStatus(); const sixHours = 6 * 3600 * 1000;
    for (const cat of DL_CATEGORIES) {
        const ts = s0[cat] ? new Date(s0[cat]).getTime() : 0;
        if (!(ts && (Date.now() - ts < sixHours))) _updateDlBadge(cat, 'loading');
    }
    if (offlineDlAge) offlineDlAge.textContent = 'DL: downloading\u2026';

    try {
        await downloadAllForOffline(
            (completed, total) => {
                if (!silent) {
                    const pct = Math.round((completed / total) * 100);
                    if (offlineDlBar) offlineDlBar.style.width = pct + '%';
                    if (offlineDlStatus) offlineDlStatus.textContent = `${completed} / ${total}`;
                }
            },
            (cat, success) => _setDlCategory(cat, success)
        );
    } catch (e) {
        console.log('Offline download error:', e);
    }

    // Save timestamp only if at least one category succeeded; switch SW to cache-first
    if (_allCategoriesDone() || DL_CATEGORIES.some(cat => { const s = _getDlStatus(); return !!s[cat]; })) {
        localStorage.setItem('ais_offline_dl_time', new Date().toISOString());
    }
    _notifySwCacheReady();
    noteSfbofsRefreshed();
    loadCurrentField();                 // draw what was just downloaded

    // Done
    _downloadingOffline = false;
    if (btn) {
        btn.classList.remove('downloading');
        btn.classList.add('done');
        setTimeout(() => btn.classList.remove('done'), 3000);
    }
    if (!silent) {
        if (offlineDlStatus) offlineDlStatus.textContent = 'Done! Data cached for offline use.';
        _updateLastDlDisplay();
        setTimeout(() => {
            if (offlineDlPanel) offlineDlPanel.classList.add('hidden');
        }, 3000);
    } else {
        _updateLastDlDisplay();
    }
}

if (offlineDlBtn) {
    offlineDlBtn.addEventListener('click', downloadForOffline);
}

// === NMEA Sailing Dashboard Integration ===

const nmeaStore = typeof NmeaStore !== 'undefined' ? new NmeaStore() : null;
const nmeaClient = nmeaStore ? new NmeaClient(nmeaStore) : null;
const sailingCharts = nmeaStore && typeof SailingCharts !== 'undefined' ? new SailingCharts(nmeaStore) : null;

if (nmeaStore && nmeaClient) {
    // Race mode is the Map with the navigator laid over it (js/race-view.js). It stays on while other tabs are open.
    let _raceOn = false;
    function _syncRace() {
        const el = document.getElementById('race-view'), rv = window._raceView;
        const on = _raceOn && document.getElementById('map-view').style.display !== 'none';
        document.body.classList.toggle('race-on', on);
        if (el) el.style.display = on ? '' : 'none';
        if (rv && rv.visible !== on) { if (on) rv.show(); else rv.hide(); }
    }
    window._raceMode = on => {
        _raceOn = !!on;
        if (!on && location.hash === '#race') history.replaceState(null, '', location.pathname + location.search);
        _syncRace();
    };
    const raceModeBtn = document.getElementById('race-mode-btn');
    if (raceModeBtn) raceModeBtn.addEventListener('click', () => window._raceMode(true));

    // Tab switching
    document.querySelectorAll('.tab-btn:not(.tab-link)').forEach(btn => {    // .tab-link: a page link (Replay), not a view
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const targetId = btn.dataset.tab;
            document.getElementById('map-view').style.display = targetId === 'map-view' ? '' : 'none';
            document.getElementById('charts-view').style.display = targetId === 'charts-view' ? '' : 'none';
            const radarEl = document.getElementById('radar-view');
            if (radarEl) radarEl.style.display = targetId === 'radar-view' ? '' : 'none';
            const helmEl = document.getElementById('helm-view');
            if (helmEl) helmEl.style.display = targetId === 'helm-view' ? '' : 'none';
            if (window._helmView) {
                if (targetId === 'helm-view') window._helmView.show(); else window._helmView.hide();
            }
            // Remember the Helm tab so a home-screen launch at the wheel opens straight to it
            try { localStorage.setItem('helmTabOpen', targetId === 'helm-view' ? '1' : '0'); } catch (e) { /* private mode */ }

            // Map elements visibility
            const mapOnly = ['status-bar', 'timeline-strip', 'layers-tray', 'forecast-quick-btns',
                             'flow-legend', 'wind-legend', 'panel', 'panel-toggle'];
            mapOnly.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = targetId === 'map-view' ? '' : 'none';
            });

            if (targetId === 'map-view') map.invalidateSize();
            _syncRace();
            if (targetId === 'radar-view' && window._radarView) window._radarView.show();
        });
    });

    // Deep links from the hub page: /#charts, /#radar, /#playback. Playback
    // opens over the map, since that is what you watch a race on.
    function applyHash() {
        const hash = (location.hash || '').replace('#', '');
        if (!hash) return;
        const tabFor = { map: 'map-view', charts: 'charts-view', radar: 'radar-view',
                         helm: 'helm-view', race: 'map-view', playback: 'map-view' };
        const targetId = tabFor[hash];
        if (!targetId) return;
        const btn = document.querySelector(`.tab-btn[data-tab="${targetId}"]`);
        if (hash === 'race') _raceOn = true;
        if (hash === 'playback') _raceOn = false;
        if (btn) btn.click();
        if (hash === 'playback' && window._openPlayback) window._openPlayback();
    }
    window.addEventListener('hashchange', applyHash);
    // Run after the rest of this block has defined _openPlayback.
    setTimeout(applyHash, 0);

    // Initialize charts view
    if (sailingCharts) sailingCharts.init();

    // Initialize radar view
    if (typeof RadarView !== 'undefined') {
        window._radarView = new RadarView(vesselStore, nmeaStore);
        window._radarView.init();
    }

    // Initialize helm view (docs/helm.md); reopen it if it was the last tab used
    const helmReady = typeof HelmView !== 'undefined' && typeof HelmLogic !== 'undefined' && typeof HELM_TARGETS !== 'undefined';
    if (!helmReady) {
        // a file that failed to load or parse (an old browser) must not leave an empty dark tab
        const hv = document.getElementById('helm-view');
        if (hv) {
            hv.textContent = 'HELM UNAVAILABLE: its code did not load in this browser. Needs iOS 12 or later; reload once, then check window.__bootFailures.';
            hv.style.cssText += ';padding:24px;font-size:20px;color:#ff4fd8';
        }
    }
    if (helmReady) {
        window._helmView = new HelmView(nmeaStore, nmeaClient);
        window._helmView.init();
        let reopen = false;
        try { reopen = localStorage.getItem('helmTabOpen') === '1'; } catch (e) { /* private mode */ }
        if (reopen && !location.hash) {
            const b = document.querySelector('.tab-btn[data-tab="helm-view"]');
            if (b) setTimeout(() => b.click(), 0);
        }
    }

    // Race navigator (docs/navigator.md): runs with the tab hidden too, for its line on the Helm tab
    if (helmReady && typeof RaceView !== 'undefined' && typeof NavFeed !== 'undefined') {
        window._raceView = new RaceView(nmeaStore, nmeaClient);
        window._raceView.init();
    } else {
        const rv = document.getElementById('race-view');
        if (rv) { rv.textContent = 'RACE NAVIGATOR UNAVAILABLE: its code did not load in this browser.'; rv.style.cssText += ';padding:24px;font-size:20px;color:#ff4fd8'; }
    }

    // NMEA status display
    const nmeaStatusEl = document.getElementById('nmea-status');
    nmeaClient.setStatusCallback((status, rate) => {
        if (nmeaStatusEl) {
            nmeaStatusEl.className = 'nmea-status ' + status;
            if (status === 'connected') nmeaStatusEl.textContent = `NMEA: ${rate}/s`;
            else if (status === 'replaying') nmeaStatusEl.textContent = `Replay: ${rate}/s`;
            else if (status === 'replay-paused') nmeaStatusEl.textContent = 'Replay: Paused';
            else if (status === 'replay-done') nmeaStatusEl.textContent = 'Replay: Done';
            else if (status === 'replay-empty') nmeaStatusEl.textContent = 'Replay: empty recording';
            else nmeaStatusEl.textContent = 'NMEA: Off';
        }
    });

    // NMEA own position → map + competitor labels
    //
    // The own marker is synthesised from GPS, which arrives at ~10 Hz and is
    // coalesced to one event per animation frame. Redrawing on every one made
    // the icon shake: a boat at the dock has a couple of metres of GPS noise,
    // and at 60 fps (or a fast replay) that reads as violent jitter. So hold the
    // marker still unless it has actually moved or turned.
    const OWN_MOVE_DEG = 2e-5;      // ~2 m — below this it is noise, not motion
    const OWN_TURN_DEG = 2;         // heading/COG change worth redrawing for
    const OWN_MIN_INTERVAL_MS = 200;
    let _lastOwnRender = null;

    function ownMarkerNeedsUpdate(lat, lon, hdg, now) {
        if (!_lastOwnRender) return true;
        if (now - _lastOwnRender.t < OWN_MIN_INTERVAL_MS) return false;
        const moved = Math.abs(lat - _lastOwnRender.lat) > OWN_MOVE_DEG
                   || Math.abs(lon - _lastOwnRender.lon) > OWN_MOVE_DEG;
        const turned = hdg != null && _lastOwnRender.hdg != null
                    && Math.abs(hdg - _lastOwnRender.hdg) > OWN_TURN_DEG;
        return moved || turned;
    }

    nmeaStore.addEventListener('position', (e) => {
        nmeaOwnPosition = e.detail;
        if (e.detail.lat && e.detail.lon) {
            ownPosition = { lat: e.detail.lat, lon: e.detail.lon };
            window.ownPosition = ownPosition;
            const s = nmeaStore.getState();
            const v = {
                mmsi: OWN_MMSI, name: OWN_NAME, is_own_vessel: true,
                lat: e.detail.lat, lon: e.detail.lon,
                sog: s.sog, cog: s.cog, heading: s.heading,
                ship_category: 'Sailing/Pleasure',
            };
            vesselStore.upsert(v);
            ownVessel = v;
            const hdg = s.heading != null ? s.heading : s.cog;
            const now = performance.now();
            if (ownMarkerNeedsUpdate(e.detail.lat, e.detail.lon, hdg, now)) {
                _lastOwnRender = { lat: e.detail.lat, lon: e.detail.lon, hdg, t: now };
                updateMarker(v);
            }
        }
    });

    // NMEA AIS → vessel store
    nmeaStore.addEventListener('ais', (e) => {
        const v = e.detail;
        if (!v || !v.mmsi) return;
        vesselStore.upsert(v);
        const merged = vesselStore.get(v.mmsi);
        if (merged && merged.lat != null) {
            vessels.set(merged.mmsi, merged);
            updateMarker(merged);
            updatePanel();
            if (merged.is_own_vessel || merged.mmsi === OWN_MMSI) {
                ownPosition = { lat: merged.lat, lon: merged.lon };
                window.ownPosition = ownPosition;
                ownVessel = merged;
            }
        }
    });

    // Coalesced AIS from a replay seek. One event carries the latest state per
    // MMSI, so the panel is rebuilt once instead of once per sentence — a scrub
    // through a busy log used to fire tens of thousands of innerHTML rebuilds
    // and freeze the tab for minutes.
    nmeaStore.addEventListener('ais-batch', (e) => {
        const list = e.detail || [];
        for (const v of list) {
            if (!v || !v.mmsi) continue;
            vesselStore.upsert(v);
            const merged = vesselStore.get(v.mmsi);
            if (merged && merged.lat != null) {
                vessels.set(merged.mmsi, merged);
                updateMarker(merged);
                if (merged.is_own_vessel || merged.mmsi === OWN_MMSI) {
                    ownPosition = { lat: merged.lat, lon: merged.lon };
                    window.ownPosition = ownPosition;
                    ownVessel = merged;
                }
            }
        }
        if (list.length) updatePanel();
    });

    // WebSocket connect button
    const wsUrlInput = document.getElementById('nmea-ws-url');
    const connectBtn = document.getElementById('nmea-connect-btn');
    const savedUrl = localStorage.getItem('nmea_ws_url');

    if (connectBtn) {
        connectBtn.addEventListener('click', () => {
            if (nmeaClient._status === 'connected') {
                nmeaClient.disconnect();
                connectBtn.textContent = 'Connect';
                connectBtn.classList.remove('connected');
            } else {
                const url = wsUrlInput ? wsUrlInput.value.trim() : '';
                if (!url) return;
                localStorage.setItem('nmea_ws_url', url);
                nmeaClient.connect(url);
                connectBtn.textContent = 'Disconnect';
                connectBtn.classList.add('connected');
            }
        });
    }

    // Auto-connect: pick ws:// or wss:// based on page protocol
    const isSecure = location.protocol === 'https:';
    const defaultUrl = isSecure ? 'wss://raspberrypi.local:8766' : 'ws://raspberrypi.local:8765';
    let autoConnectUrl = savedUrl || defaultUrl;
    // Upgrade saved ws:// to wss:// on HTTPS (or downgrade wss:// on HTTP)
    if (isSecure && autoConnectUrl.startsWith('ws://')) {
        autoConnectUrl = autoConnectUrl.replace('ws://', 'wss://').replace(':8765', ':8766');
    } else if (!isSecure && autoConnectUrl.startsWith('wss://')) {
        autoConnectUrl = autoConnectUrl.replace('wss://', 'ws://').replace(':8766', ':8765');
    }
    if (wsUrlInput) wsUrlInput.value = autoConnectUrl;

    // Show cert trust link on HTTPS (first-time setup for self-signed Pi cert)
    const certLink = document.getElementById('cert-trust-link');
    if (certLink) certLink.style.display = location.protocol === 'https:' ? 'inline' : 'none';

    // In boat mode the Pi serves /config.json with the canonical NMEA URL
    // (e.g. wss://<pi>:8443/nmea). Honor that over saved/default values.
    _configPromise.then((cfg) => {
        if (cfg && cfg.nmeaWsUrl) {
            let url = cfg.nmeaWsUrl;
            // Resolve relative paths ("/nmea") against the page origin so the
            // server can stay agnostic about its public hostname.
            if (url.startsWith('/')) {
                const wsScheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
                url = `${wsScheme}//${location.host}${url}`;
            }
            autoConnectUrl = url;
            if (wsUrlInput) wsUrlInput.value = autoConnectUrl;
        }
    });

    setTimeout(async () => {
        // Make sure the config (and thus any boat-mode nmeaWsUrl) has resolved
        // before we open the test socket.
        await _configPromise;
        try {
            const testWs = new WebSocket(autoConnectUrl);
            testWs.onopen = () => {
                testWs.close();
                nmeaClient.connect(autoConnectUrl);
                localStorage.setItem('nmea_ws_url', autoConnectUrl);
                if (connectBtn) {
                    connectBtn.textContent = 'Disconnect';
                    connectBtn.classList.add('connected');
                }
                if (certLink) certLink.style.display = 'none';
            };
            testWs.onerror = () => { testWs.close(); };
        } catch (e) { /* silently fail */ }
    }, 2000);

    // --- Playback transport -------------------------------------------
    // Replay feeds the same nmea-store as the live WebSocket, so the Map,
    // Charts and Radar all animate from a recording without knowing where the
    // sentences came from. This block is only the transport UI.
    const fileInput = document.getElementById('nmea-file-input');
    const replayControls = document.getElementById('nmea-replay-controls');
    const replayBar = document.getElementById('replay-bar');
    const replayLogSel = document.getElementById('replay-log-select');
    const replayRestartBtn = document.getElementById('replay-restart');
    const replayPauseBtn = document.getElementById('replay-pause');
    const replaySpeedSel = document.getElementById('replay-speed');
    const replayScrub = document.getElementById('replay-scrub');
    const replayClock = document.getElementById('replay-clock');
    const replayLiveBtn = document.getElementById('replay-live');
    const replayProgressEl = document.getElementById('replay-progress');

    let replayUiTimer = null;
    let scrubbing = false;

    // The raw /api/logs array, kept so auto-advance can work out which recording
    // continues the current one. The <option> list alone is not enough: it is
    // ordered newest-first, so "the next option" is an hour earlier.
    let replayLogFiles = [];

    // Sticky message shown in place of the clock once a recording has ended and
    // playback is not continuing. Cleared whenever playback resumes.
    let replayEndNote = null;

    // Replay resets and seeks must clear the map's AIS layer, not just the NMEA
    // store — otherwise a replayed race's contacts stay drawn on the chart, and
    // survive into Live. And staleness/tracks must be measured in log time.
    nmeaClient.onReplayReset = () => clearAllVessels();
    nmeaClient.onReplayClock = (ms) => vesselStore.setReplayClock(ms);

    // Local time. Log files store UTC (with a Z); every display converts.
    const _tzLabel = (() => {
        try {
            return new Intl.DateTimeFormat([], { timeZoneName: 'short' })
                .formatToParts(new Date())
                .find(p => p.type === 'timeZoneName').value;
        } catch (e) { return 'local'; }
    })();
    const clockText = (ms) => Number.isFinite(ms)
        ? new Date(ms).toLocaleTimeString([], { hour12: false })
        : '--:--:--';
    if (replayClock) replayClock.title = `Time in the recording (${_tzLabel})`;

    function syncReplayUi() {
        const p = nmeaClient.getReplayProgress();
        if (!p) return;
        if (replayScrub && !scrubbing) {
            replayScrub.max = String(p.total);
            replayScrub.value = String(p.current);
        }
        if (replayProgressEl) replayProgressEl.textContent = p.pct + '%';
        if (replayClock && !scrubbing) {
            // A sticky end-of-recording note outranks the clock. Without this the
            // 250 ms timer below would overwrite "end — next is 3d later" before
            // it could be read.
            if (replayEndNote) {
                replayClock.textContent = replayEndNote;
            } else {
                const r = nmeaClient.getReplayTimeRange();
                replayClock.textContent = r ? clockText(r.current) : '--:--:--';
            }
        }
        if (replayPauseBtn) {
            replayPauseBtn.textContent = nmeaClient._replayPaused ? '▶ Play' : '⏸ Pause';
        }
        // The race box follows the playhead. Scrubbing previews without seeking,
        // so it waits for the seek like the rest of the map does.
        if (raceTracks && !scrubbing) {
            const r = nmeaClient.getReplayTimeRange();
            raceTracks.update(r ? r.current : null);
        }
    }

    // Pan to own position once, as soon as the recording reveals it. A log can
    // run for thousands of lines before the first fix, so poll briefly rather
    // than sampling once and giving up.
    function _recenterOnOwnWhenFound() {
        let tries = 0;
        const timer = setInterval(() => {
            if (++tries > 60) { clearInterval(timer); return; }
            const p = window.ownPosition;
            if (p && p.lat && p.lon) {
                clearInterval(timer);
                map.setView([p.lat, p.lon], Math.max(map.getZoom(), 13));
                if (replayClock) replayClock.title = 'Time in the recording (local)';
            }
        }, 500);
    }

    function startReplayUiSync() {
        if (replayUiTimer) clearInterval(replayUiTimer);
        replayUiTimer = setInterval(syncReplayUi, 250);
        syncReplayUi();
    }

    function stopReplayUiSync() {
        if (replayUiTimer) { clearInterval(replayUiTimer); replayUiTimer = null; }
    }

    // Sit directly above whatever bottom furniture is currently on screen.
    // The map-only bars (layers tray, timeline) are hidden on Charts and Radar,
    // so a fixed offset would either overlap the buttons on the map or float
    // in mid-air everywhere else.
    const REPLAY_BAR_STACK = ['layers-tray', 'timeline-strip', 'forecast-quick-btns', 'status-bar'];

    // How much of the screen bottom the transport covers, as --replay-cover. The
    // bar floats over the views so scrubbing never resizes a chart, but the Helm
    // tab pads itself by this much: its tiles and footer sat under the bar.
    function setReplayCover() {
        const shown = replayBar && !replayBar.classList.contains('hidden');
        const px = shown ? Math.max(0, window.innerHeight - replayBar.getBoundingClientRect().top) : 0;
        document.documentElement.style.setProperty('--replay-cover', px + 'px');
    }

    function positionReplayBar() {
        if (!replayBar || replayBar.classList.contains('hidden')) { setReplayCover(); return; }
        let topmost = window.innerHeight;
        for (const id of REPLAY_BAR_STACK) {
            const el = document.getElementById(id);
            if (!el) continue;
            // Three ways these bars go away, and only one is display:none:
            //  - tab switch sets inline display:none
            //  - the mobile hamburger adds .hidden, which is a transform +
            //    opacity:0 — display stays flex and the box keeps its size, so
            //    neither a display test nor a ResizeObserver can see it
            //  - opacity 0 generally
            const cs = getComputedStyle(el);
            if (cs.display === 'none') continue;
            if (el.classList.contains('hidden')) continue;
            if (parseFloat(cs.opacity) === 0) continue;
            const r = el.getBoundingClientRect();
            if (r.height > 0) topmost = Math.min(topmost, r.top);
        }
        replayBar.style.bottom = (window.innerHeight - topmost + 8) + 'px';
        setReplayCover();
    }
    window.addEventListener('resize', positionReplayBar);
    // The hamburger collapse is a CSS transform, invisible to both the resize
    // event and the ResizeObserver, so hook the button itself.
    const _layersBtn = document.getElementById('layers-btn');
    if (_layersBtn) _layersBtn.addEventListener('click', () => setTimeout(positionReplayBar, 320));
    document.querySelectorAll('.tab-btn:not(.tab-link)').forEach(b =>
        b.addEventListener('click', () => setTimeout(positionReplayBar, 0)));
    // The mobile bottom stack collapses and expands via the hamburger without
    // firing a resize, and the tray grows a row when the layer toggles wrap.
    // Observe it directly rather than hoping for a window event.
    if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => positionReplayBar());
        for (const id of REPLAY_BAR_STACK) {
            const el = document.getElementById(id);
            if (el) ro.observe(el);
        }
    }

    function beginReplay(lineCount) {
        scrubbing = false;
        replayEndNote = null;
        // A zero-byte file (the rotation just created one) or a raw dump with no
        // ISO timestamps cannot be replayed. Previously the bar appeared, read
        // NaN%, and sat there — indistinguishable from a working replay of an
        // empty stretch of water.
        if (!lineCount || !nmeaClient.getReplayTimeRange()) {
            if (replayBar) replayBar.classList.remove('hidden');
            positionReplayBar();
            if (replayClock) replayClock.textContent = 'empty';
            if (replayScrub) { replayScrub.max = '0'; replayScrub.value = '0'; }
            if (replayProgressEl) replayProgressEl.textContent = '—';
            stopReplayUiSync();
            console.warn('[playback] recording has no usable timestamps; not starting');
            return;
        }
        // Historical contacts must never be written to localStorage, or they come
        // back on the next page load as live traffic.
        vesselStore.setReplayMode(true);
        clearAllVessels();
        suspendEnvLayersForReplay();
        if (replayBar) replayBar.classList.remove('hidden');
        positionReplayBar();
        if (replayControls) replayControls.classList.remove('hidden');
        if (replayScrub) { replayScrub.max = String(lineCount); replayScrub.value = '0'; }
        nmeaClient.startReplay(parseInt(replaySpeedSel && replaySpeedSel.value) || 1);
        // Max (value 0) survives startReplay's `speed || 1` coercion only if set
        // explicitly afterwards, or the dropdown says Max while playing at 1x.
        if (replaySpeedSel) nmeaClient.setReplaySpeed(parseInt(replaySpeedSel.value));
        startReplayUiSync();
        // With race tracks drawn the map is already framed on the whole race;
        // panning to the boat at every hourly roll-over would undo that.
        if (!(raceTracks && raceTracks.layers.length)) _recenterOnOwnWhenFound();
    }

    // Populate the recording list from the Pi. Uncached on purpose, and an
    // outright failure is shown rather than leaving an empty-looking picker
    // that implies there are no recordings.
    const PLACEHOLDER = 'Select a recording…';

    // Refetched on every open, not cached for the session. Sail for three hours,
    // come back to Playback, and the recordings you actually want are the ones
    // written while the page was open — a once-per-load list would never show them.
    function loadLogList() {
        if (!replayLogSel) return Promise.resolve();
        const keep = replayLogSel.value;
        return fetch('/api/logs', { cache: 'no-store' })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(d => {
                replayLogFiles = d.files || [];
                replayLogSel.textContent = '';
                const ph = document.createElement('option');
                ph.value = '';
                ph.textContent = d.files.length ? PLACEHOLDER : 'No recordings on the Pi';
                replayLogSel.appendChild(ph);
                for (const f of d.files) {
                    const opt = document.createElement('option');
                    opt.value = f.url;
                    const mb = (f.bytes / 1048576).toFixed(1);
                    opt.textContent = `${f.name.replace(/^nmea_|\.txt$/g, '')} (${mb} MB)`;
                    replayLogSel.appendChild(opt);
                }
                // Keep the current selection if it is still on the Pi.
                if (keep) replayLogSel.value = keep;
            })
            .catch(err => {
                // Rebuild the placeholder so a later success is not still labelled
                // broken, and say plainly that the list failed.
                replayLogSel.textContent = '';
                const ph = document.createElement('option');
                ph.value = '';
                ph.textContent = 'Recording list unavailable';
                replayLogSel.appendChild(ph);
                console.error('[playback] could not list logs:', err);
            });
    }

    // --- auto-advance ---------------------------------------------------
    // Race recordings are hourly files, so watching a three-hour race used to mean
    // reaching for the picker twice. When a recording runs out, roll straight into
    // the one that continues it.
    //
    // "Continues it" is doing real work here. It must never chain into an
    // unrelated day's sailing, which would look perfectly continuous on the map —
    // so a successor that is not close in time stops playback and says how far
    // away it is. NmeaClient.nextContiguousLog owns that judgement and is tested.

    /** "3d", "2h 15m", "4m" — rough by design, it only has to convey distance. */
    function humanGap(ms) {
        const s = Math.round(Math.abs(ms) / 1000);
        if (s < 60) return `${s}s`;
        const m = Math.round(s / 60);
        if (m < 60) return `${m}m`;
        const h = Math.floor(m / 60);
        if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
        return `${Math.floor(h / 24)}d`;
    }

    function endReplayWithNote(note) {
        replayEndNote = note;
        syncReplayUi();
    }

    /**
     * Roll into the recording that continues the one that just finished.
     *
     * The list is refetched first, deliberately: start watching the 22:00 file
     * while 23:00 is still being written and the list fetched on open does not
     * contain the file we now want. Capture the current URL before the refetch —
     * a failed refetch rebuilds the picker with a placeholder and blanks .value.
     */
    function advanceToNextRecording() {
        if (!replayLogSel) return;
        const currentUrl = replayLogSel.value;
        // No URL means a local file opened from disk, or nothing selected. Neither
        // has a "next" on the Pi.
        if (!currentUrl) return;

        const range = nmeaClient.getReplayTimeRange();
        const endTs = range ? range.end : null;

        loadLogList().then(() => {
            const r = NmeaClient.nextContiguousLog(replayLogFiles, currentUrl, endTs);
            if (!r.ok) {
                if (r.reason === 'gap') {
                    endReplayWithNote(`end — next is ${humanGap(r.gapMs)} later`);
                    console.info('[playback] not advancing: next recording is',
                        humanGap(r.gapMs), 'later —', r.file.name);
                } else {
                    endReplayWithNote('end of recording');
                }
                return;
            }
            replayEndNote = null;
            replayLogSel.value = r.file.url;
            if (replayClock) replayClock.textContent = 'loading…';
            console.info('[playback] auto-advancing to', r.file.name,
                `(gap ${humanGap(r.gapMs)})`);
            nmeaClient.loadUrl(r.file.url, beginReplay, (err) => {
                endReplayWithNote('load failed');
                console.error('[playback] could not load next recording:', err);
            });
        });
    }

    // Only a recording genuinely running out advances. Dragging the scrubber to
    // the end also finishes the replay, and launching the next hour because of
    // that would be startling rather than helpful.
    nmeaClient.onReplayEnd = (reason) => {
        if (reason !== 'end') return;
        advanceToNextRecording();
    };

    // --- environmental layers during replay ---------------------------
    // The overlays are driven by forecastMinutes off Date.now() and know nothing
    // about the replay clock, so during replay they draw TODAY's tide, current
    // and wind under a historical track. SFBOFS keeps only its newest run, so a
    // past current field cannot be fetched at all. Switch them off and say why,
    // rather than let someone conclude something about a gate that wasn't there.
    const ENV_TOGGLE_IDS = ['flow-toggle', 'wind-toggle', 'tide-toggle'];
    const envBanner = document.getElementById('replay-env-banner');
    let _envStateBeforeReplay = null;

    function suspendEnvLayersForReplay() {
        if (_envStateBeforeReplay) return;           // already suspended
        _envStateBeforeReplay = {
            flow: !!(typeof tidalFlow !== 'undefined' && tidalFlow && tidalFlow.animating),
            wind: !!(typeof windOverlay !== 'undefined' && windOverlay && windOverlay.animating),
            tide: !!(typeof tideMarkersVisible !== 'undefined' && tideMarkersVisible),
        };
        // Drive the real handlers rather than reimplementing their teardown.
        if (_envStateBeforeReplay.flow) document.getElementById('flow-toggle').click();
        if (_envStateBeforeReplay.wind) document.getElementById('wind-toggle').click();
        if (_envStateBeforeReplay.tide) document.getElementById('tide-toggle').click();
        for (const id of ENV_TOGGLE_IDS) {
            const b = document.getElementById(id);
            if (b) { b.disabled = true; b.title = 'Unavailable during replay — would show present-day conditions'; }
        }
        if (envBanner) envBanner.classList.remove('hidden');
    }

    function restoreEnvLayersAfterReplay() {
        if (!_envStateBeforeReplay) return;
        for (const id of ENV_TOGGLE_IDS) {
            const b = document.getElementById(id);
            if (b) { b.disabled = false; b.title = ''; }
        }
        if (_envStateBeforeReplay.flow) document.getElementById('flow-toggle').click();
        if (_envStateBeforeReplay.wind) document.getElementById('wind-toggle').click();
        if (_envStateBeforeReplay.tide) document.getElementById('tide-toggle').click();
        _envStateBeforeReplay = null;
        if (envBanner) envBanner.classList.add('hidden');
    }

    // --- "no live feed" banner ----------------------------------------
    // Live mode with nothing arriving looks identical to a working app in an
    // empty stretch of water. Say which it is, and offer the way out.
    const nofeedBanner = document.getElementById('nofeed-banner');
    const NOFEED_GRACE_MS = 12000;
    let _liveSince = null;

    function updateNoFeedBanner() {
        if (!nofeedBanner) return;
        const st = nmeaClient._status;
        const replaying = st && st.startsWith('replay');
        // Only meaningful in live mode: during replay an empty map is just an
        // empty part of the recording.
        if (replaying) { nofeedBanner.classList.add('hidden'); _liveSince = null; return; }
        if (_liveSince == null) _liveSince = Date.now();
        const noData = nmeaClient._sentenceCount === 0;
        const graceOver = Date.now() - _liveSince > NOFEED_GRACE_MS;
        nofeedBanner.classList.toggle('hidden', !(noData && graceOver));
    }
    setInterval(updateNoFeedBanner, 2000);

    const nofeedReplayBtn = document.getElementById('nofeed-replay-btn');
    if (nofeedReplayBtn) {
        nofeedReplayBtn.addEventListener('click', () => window._openPlayback());
    }

    // Entry point used by the #playback hash, the hub link, and the Boat logs button on Charts.
    window._openPlayback = function () {
        if (replayBar) replayBar.classList.remove('hidden');
        positionReplayBar();
        loadLogList();
        loadRaceList();
        const btn = document.getElementById('replay-toggle');
        if (btn) { btn.classList.remove('replay-off'); btn.textContent = 'Boat logs: ON'; }
    };

    // Hide the transport without touching playback state, so the button is a
    // real toggle. Leaving replay entirely is what "Exit to Live" is for.
    function closePlaybackBar() {
        if (replayBar) replayBar.classList.add('hidden');
        setReplayCover();
        const btn = document.getElementById('replay-toggle');
        if (btn) { btn.classList.add('replay-off'); btn.textContent = 'Boat logs'; }
    }

    const replayToggleBtn = document.getElementById('replay-toggle');
    if (replayToggleBtn) {
        replayToggleBtn.addEventListener('click', () => {
            if (replayBar && replayBar.classList.contains('hidden')) window._openPlayback();
            else closePlaybackBar();
        });
    }

    // --- race picker ----------------------------------------------------
    // Draws each boat's race track coloured by % of its own ORC certificate
    // (race-tracks.js; the scoring and calibration are tools/race_tracks.py's)
    // and jumps the replay to the gun. The tracks do not come from the store,
    // so they survive the hourly recording boundaries that reset it.
    const replayRaceSel = document.getElementById('replay-race-select');
    // Race-day recordings are ~450k lines an hour, and a full re-read to a gun
    // 40 min into one froze the tab for over a minute. A jump re-reads only this
    // much before the target; see seek()'s warmupMs for what that gives up.
    const RACE_JUMP_WARMUP_MS = 10 * 60 * 1000;
    const raceTracks = (typeof RaceTracks !== 'undefined' && replayRaceSel)
        ? new RaceTracks(map, (ms) => replayJumpTo(ms)) : null;

    function loadRaceList() {
        if (!raceTracks || replayRaceSel.options.length > 1) return;
        raceTracks.load()
            .then(d => {
                for (const r of d.races) {
                    const opt = document.createElement('option');
                    opt.value = r.id;
                    opt.textContent = r.label;
                    replayRaceSel.appendChild(opt);
                }
            })
            .catch(err => {
                replayRaceSel.options[0].textContent = 'Races unavailable';
                console.error('[playback] could not load race tracks:', err);
            });
    }

    function clearRaceTracks() {
        if (raceTracks) raceTracks.clear();
        if (replayRaceSel) replayRaceSel.value = '';
    }

    /** Put the replay at moment `ms`: seek within the loaded recording, or load the one holding it. */
    function replayJumpTo(ms) {
        const range = nmeaClient.getReplayTimeRange();
        if (range && ms >= range.start && ms <= range.end) {
            replayEndNote = null;
            nmeaClient.seek(nmeaClient.indexAtTime(ms), { warmupMs: RACE_JUMP_WARMUP_MS });
            syncReplayUi();
            return;
        }
        loadLogList().then(() => {
            const f = RaceTracks.fileForTime(replayLogFiles, ms);
            if (!f) {
                // Say so rather than leave the previous recording looking like this race.
                replayEndNote = 'no recording then';
                if (replayClock) replayClock.textContent = replayEndNote;
                return;
            }
            replayLogSel.value = f.url;
            if (replayClock) replayClock.textContent = 'loading…';
            nmeaClient.loadUrl(f.url, (n) => {
                beginReplay(n);
                const idx = nmeaClient.indexAtTime(ms);
                if (idx != null) { nmeaClient.seek(idx, { warmupMs: RACE_JUMP_WARMUP_MS }); syncReplayUi(); }
            }, (err) => {
                endReplayWithNote('load failed');
                console.error('[playback] could not load recording for', new Date(ms), err);
            });
        });
    }

    if (replayRaceSel) {
        replayRaceSel.addEventListener('change', () => {
            const race = raceTracks && raceTracks.race(replayRaceSel.value);
            if (!race) { if (raceTracks) raceTracks.clear(); return; }
            raceTracks.show(race);
            replayJumpTo(race.start);
        });
    }

    if (replayLogSel) {
        replayLogSel.addEventListener('change', () => {
            const url = replayLogSel.value;
            if (!url) return;
            // A recording picked by hand is no longer "this race".
            clearRaceTracks();
            if (replayClock) replayClock.textContent = 'loading…';
            nmeaClient.loadUrl(url, beginReplay, (err) => {
                if (replayClock) replayClock.textContent = 'load failed';
                console.error('[playback] could not load recording:', err);
            });
        });
    }

    if (fileInput) {
        fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            clearRaceTracks();
            nmeaClient.loadFile(file, beginReplay);
        });
    }

    if (replayPauseBtn) {
        replayPauseBtn.addEventListener('click', () => {
            if (nmeaClient._replayPaused) nmeaClient.resumeReplay();
            else nmeaClient.pauseReplay();
            syncReplayUi();
        });
    }

    if (replayRestartBtn) {
        replayRestartBtn.addEventListener('click', () => {
            replayEndNote = null;
            nmeaClient.seek(0);
            syncReplayUi();
        });
    }

    if (replaySpeedSel) {
        replaySpeedSel.addEventListener('change', () => {
            nmeaClient.setReplaySpeed(parseInt(replaySpeedSel.value));
        });
    }

    if (replayScrub) {
        // Preview the time while dragging; only seek on release. Each seek
        // re-ingests from the start of the log, so seeking on every input
        // event would rebuild state dozens of times per drag.
        replayScrub.addEventListener('input', () => {
            scrubbing = true;
            const r = nmeaClient.getReplayTimeRange();
            const p = nmeaClient.getReplayProgress();
            if (r && p && p.total) {
                const frac = parseInt(replayScrub.value) / p.total;
                replayClock.textContent = clockText(r.start + frac * (r.end - r.start));
            }
        });
        replayScrub.addEventListener('change', () => {
            replayEndNote = null;
            nmeaClient.seek(parseInt(replayScrub.value));
            scrubbing = false;
            syncReplayUi();
        });
        // `change` is not guaranteed: a touch-cancel, or the bar being hidden
        // mid-drag, leaves `scrubbing` latched true — and syncReplayUi() then
        // stops updating the clock and scrubber while playback runs on
        // underneath. A frozen clock over a moving replay is the house failure.
        for (const ev of ['pointerup', 'pointercancel', 'blur', 'touchend', 'touchcancel']) {
            replayScrub.addEventListener(ev, () => { scrubbing = false; });
        }
    }

    if (replayLiveBtn) {
        replayLiveBtn.addEventListener('click', () => {
            nmeaClient.stopReplay();
            stopReplayUiSync();
            replayEndNote = null;
            closePlaybackBar();
            if (replayControls) replayControls.classList.add('hidden');
            if (replayLogSel) replayLogSel.value = '';
            clearRaceTracks();
            // Order matters: leave replay mode (which clears the store) and wipe
            // the map layer BEFORE reconnecting, so no replayed contact survives
            // into the live picture.
            vesselStore.setReplayMode(false);
            clearAllVessels();
            restoreEnvLayersAfterReplay();
            _liveSince = Date.now();
            if (location.hash === '#playback') {
                history.replaceState(null, '', location.pathname + location.search);
            }
            nmeaClient.connect(autoConnectUrl);
        });
    }
}
