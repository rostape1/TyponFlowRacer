/**
 * The buildings along the shore, for the 3D replay (static/replay3d.html) and, by the same code, the Vision board:
 * OpenStreetMap's footprints and heights (OpenFreeMap's vector tiles, zoom 14, public) as walls with windows and
 * roofs, instead of the map's own plain grey blocks. Real: where each building stands, its outline, its height and,
 * where mapped, its colour. Made up, the same every time (from its position): the other colours, the windows and the
 * roofs' shape, so it reads as San Francisco's pale stucco and Marin's wooden houses, not as any one address.
 *
 * Pure (no three.js, no DOM): it runs in a worker (city-worker.js) and in node (tests/test_city.mjs).
 * Units: metres east (x), up (y) and south (z) of the tile's north-west corner.
 */
import { partOfBridge } from './landmarks3d.js';
export const CITY_ZOOM = 14;
export const tileAt = (lon, lat, z = CITY_ZOOM) => { const n = 2 ** z, r = lat * Math.PI / 180;
    return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
export const tileCorner = (x, y, z = CITY_ZOOM) => { const n = 2 ** z; return [x / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI]; };
export const tileMetres = (y, z = CITY_ZOOM) => 40075016.686 * Math.cos(tileCorner(0, y + 0.5, z)[1] * Math.PI / 180) / 2 ** z;

/** The tiles within `reach` metres of the points ([lon, lat]), nearest first, at most `most`: [x, y, metres away]. */
export function cityTiles(points, reach = 3000, most = 40) {
    const best = new Map();
    for (const [lon, lat] of points) {
        const [fx, fy] = tileAt(lon, lat), m = tileMetres(Math.floor(fy)), k = Math.ceil(reach / m);
        for (let x = Math.floor(fx) - k; x <= fx + k; x++) for (let y = Math.floor(fy) - k; y <= fy + k; y++) {
            const d = m * Math.hypot(Math.max(x - fx, 0, fx - x - 1), Math.max(y - fy, 0, fy - y - 1)), key = x + '/' + y;
            if (d <= reach && !(best.get(key)?.[2] <= d)) best.set(key, [x, y, d]);
        }
    }
    return [...best.values()].sort((a, b) => a[2] - b[2]).slice(0, most);
}

// ---- the vector tile (Mapbox Vector Tile 2.1, protobuf), only as much of it as buildings need ----
/** Every field of a protobuf message: f(number, value), value a number (varint) or its bytes. */
function fields(b, f, from = 0, to = b.length) {
    let p = from;
    const varint = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c > 127); return v; };
    while (p < to) {
        const k = varint(), n = k >>> 3, w = k & 7;
        if (w === 0) f(n, varint());
        else if (w === 2) { const l = varint(); f(n, b.subarray(p, p + l)); p += l; }
        else { const l = w === 1 ? 8 : 4; f(n, b.subarray(p, p + l)); p += l; }
    }
}
const packed = b => { const o = []; let v = 0, m = 1; for (const c of b) { v += (c & 127) * m; if (c > 127) m *= 128; else { o.push(v); v = 0; m = 1; } } return o; };
const TEXT = new TextDecoder();
function valueOf(b) {
    let v; const dv = q => new DataView(q.buffer, q.byteOffset, q.length);
    fields(b, (n, x) => { v = n === 1 ? TEXT.decode(x) : n === 2 ? dv(x).getFloat32(0, true) : n === 3 ? dv(x).getFloat64(0, true) : n === 6 ? (x % 2 ? -(x + 1) / 2 : x / 2) : n === 7 ? !!x : x; });
    return v;
}
/** The tile's buildings: [{ ring: [[x, y]...] (0..1 across the tile, y down), h, base, colour }]; courtyards left out. */
export function buildingsOf(bytes) {
    const out = [];
    fields(bytes, (n, layer) => {
        if (n !== 3) return;
        let name = '', extent = 4096; const keys = [], values = [], feats = [];
        fields(layer, (k, v) => { if (k === 1) name = TEXT.decode(v); else if (k === 2) feats.push(v); else if (k === 3) keys.push(TEXT.decode(v)); else if (k === 4) values.push(valueOf(v)); else if (k === 5) extent = v; });
        if (name !== 'building') return;
        for (const fb of feats) {
            let tags = [], geom = [], type = 0; fields(fb, (k, v) => { if (k === 2) tags = packed(v); else if (k === 3) type = v; else if (k === 4) geom = packed(v); });
            if (type !== 3) continue;
            const p = {}; for (let i = 0; i < tags.length; i += 2) p[keys[tags[i]]] = values[tags[i + 1]];
            if (p.hide_3d) continue;
            let x = 0, y = 0, ring = [];
            for (let i = 0; i < geom.length;) {
                const c = geom[i++], cmd = c & 7, m = c >> 3;
                if (cmd === 7) { if (area(ring) > 0) out.push({ ring: ring.map(q => [q[0] / extent, q[1] / extent]), h: p.render_height ?? 8, base: p.render_min_height ?? 0, colour: p.colour }); continue; }
                if (cmd === 1) ring = [];
                for (let j = 0; j < m; j++) { const a = geom[i++], b = geom[i++]; x += (a >> 1) ^ -(a & 1); y += (b >> 1) ^ -(b & 1); ring.push([x, y]); }
            }
        }
    });
    return out;
}
/** Twice a ring's signed area; positive for an outer ring (clockwise as seen with y down), as the format has it. */
export const area = r => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);

/** A simple ring's triangles (indices into it), by cutting ears; the ring wound as area() > 0. */
export function ears(r) {
    const v = r.map((_, i) => i), t = [], cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (let left = v.length * 2; v.length > 3 && left > 0; left--) {
        const n = v.length; let cut = -1;
        for (let i = 0; i < n && cut < 0; i++) {
            const a = r[v[(i + n - 1) % n]], b = r[v[i]], c = r[v[(i + 1) % n]];
            if (cr(a, b, c) <= 0) continue;
            if (!v.some(k => { const p = r[k]; return p !== a && p !== b && p !== c && cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0; })) cut = i;
        }
        if (cut < 0) break;                                     // a ring that crosses itself: what is cut so far, and its middle fanned
        const n2 = v.length; t.push(v[(cut + n2 - 1) % n2], v[cut], v[(cut + 1) % n2]); v.splice(cut, 1);
    }
    for (let i = 1; i + 1 < v.length; i++) t.push(v[0], v[i], v[i + 1]);
    return t;
}

// ---- the look ----
export const KIND = { ROOF: 0, HOUSE: 85, OFFICE: 170, GLASS: 255 };     // the vertex colour's alpha, for the shader's windows
// sRGB; San Francisco's stucco, Marin's shingle and paint, the towers, and the roofs
const SF = [0xe9e3d6, 0xddd3c0, 0xf0ece4, 0xd9c6ae, 0xcfd3d2, 0xe4d2c4, 0xc8cfc4, 0xe8dcb8, 0xb9c4cc, 0xd8b9a6, 0xf2efe9, 0xbfb5a6];
const MARIN = [0x8d7a66, 0xe8e4da, 0xa79a87, 0x6f6558, 0xd5cbb8, 0xb4b8b4, 0x9a8570, 0xf0ece4, 0x7d8a84];
const TOWER = [0xc9c4ba, 0xb5b2ac, 0xd6cfc2, 0x9da5aa, 0xa89c8e, 0x8b949a], PANE = [0x7d95a5, 0x6f8794, 0x8da0a8, 0x5f7480];
const FLAT = [0xb9b5ac, 0xa39f97, 0xc9c6bf, 0x8b8882, 0xafa89c], TILE = [0xa05a43, 0x94503c, 0xad6a50], SHINGLE = [0x6d6862, 0x7a7067, 0x5b5a58, 0x86796b];
/** Where roofs are pitched and houses are Marin's: north of the Gate; and the Presidio's and Fort Mason's red tiles. */
export const districtOf = (lon, lat) => lat > 37.828 && lon < -122.43 ? 'marin' : lat > 37.79 && lon < -122.449 ? 'presidio' : 'city';

/** Points closer than `tol` metres to the line through their neighbours taken out (a straight wall is one wall). */
function straighten(r, tol = 0.35) {
    let o = r.slice();
    for (let i = 0; i < o.length && o.length > 4;) {
        const a = o[(i + o.length - 1) % o.length], b = o[i], c = o[(i + 1) % o.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const d = l > 0.01 ? Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l : 0;
        if (d < tol) o.splice(i, 1); else i++;
    }
    return o;
}

/**
 * One tile's buildings as triangles: { pos: Float32 xyz (metres from the tile's corner), uv: Float32 (bays along the
 * wall; metres down from the eaves), col: Uint8 rgba (sRGB, KIND), idx }. groundAt(u, v): the land's height at 0..1
 * across the tile. least: buildings lower than this are left out (far tiles). A building whose middle is outside the
 * tile belongs to its neighbour (the tiles overlap a little).
 */
export function cityMesh(buildings, x, y, groundAt, { least = 0, skirt = 4 } = {}) {
    const M = tileMetres(y), pos = [], uv = [], col = [], idx = [], walls = new Map(), kept = [];
    const [lon0, lat0] = tileCorner(x, y), [lon1, lat1] = tileCorner(x + 1, y + 1);
    for (const b of buildings) {
        if (b.h < Math.max(2.5, least)) continue;
        const n = b.ring.length, mu = b.ring.reduce((s, p) => s + p[0], 0) / n, mv = b.ring.reduce((s, p) => s + p[1], 0) / n;
        if (mu < 0 || mu >= 1 || mv < 0 || mv >= 1 || partOfBridge(lon0 + (lon1 - lon0) * mu, lat0 + (lat1 - lat0) * mv)) continue;
        const r = straighten(b.ring.map(p => [p[0] * M, p[1] * M])), A = area(r) / 2;
        if (r.length < 3 || A < 12) continue;
        const gs = b.ring.map(p => groundAt(p[0], p[1])), low = Math.min(...gs), top = groundAt(mu, mv) + b.h;
        let seed = Math.imul(Math.round((x + mu) * 65536), 73856093) ^ Math.imul(Math.round((y + mv) * 65536), 19349663);
        const rnd = () => (seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9 | 0, ((seed ^ (seed >>> 13)) >>> 0) / 4294967296);
        rnd();
        kept.push({ r, A, h: b.h, foot: b.base > 0 ? groundAt(mu, mv) + b.base : low - skirt, top: Math.max(top, low + 2.5), rnd, colour: b.colour, where: districtOf(lon0 + (lon1 - lon0) * mu, lat0 + (lat1 - lat0) * mv) });
    }
    // a wall two buildings share (row houses) shows only as far as one stands over the other
    const key = (a, b) => [a, b].map(p => Math.round(p[0] / 0.4) + ',' + Math.round(p[1] / 0.4)).join('|');
    for (const b of kept) b.r.forEach((p, i) => { const k = key(p, b.r[(i + 1) % b.r.length]); walls.set(k, Math.max(walls.get(k) ?? -1e9, b.top)); });
    const pick = (l, r) => l[Math.floor(r * l.length)];
    const put = (p, u, v, c, kind) => { pos.push(p[0], p[1], p[2]); uv.push(u, v); col.push(c >> 16, (c >> 8) & 255, c & 255, kind); return pos.length / 3 - 1; };
    for (const b of kept) {
        const { r, A, h, rnd, where } = b, tower = h > 24 || (A > 1500 && h > 12), glass = h > 45 && rnd() < 0.45;
        const wash = rnd() * 0.12 + 0.92, tint = c => [16, 8, 0].reduce((s, q) => s | Math.min(255, Math.round(((c >> q) & 255) * wash)) << q, 0);
        const own = /^#[0-9a-f]{6}$/i.test(b.colour ?? '') ? parseInt(b.colour.slice(1), 16) : null;
        const wall = tint(own ?? pick(glass ? PANE : tower ? TOWER : where === 'marin' ? MARIN : SF, rnd())), kind = glass ? KIND.GLASS : tower ? KIND.OFFICE : KIND.HOUSE;
        const eaves = b.top, bay = glass ? 1.6 : tower ? 3.4 : 2.7;
        r.forEach((p, i) => {
            const q = r[(i + 1) % r.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
            const next = walls.get(key(q, p)) ?? -1e9, foot = Math.max(b.foot, next);
            if (len < 0.3 || foot >= eaves - 0.2) return;
            const bays = Math.max(1, Math.round(len / bay));
            const a = put([p[0], foot, p[1]], 0, eaves - foot, wall, kind), c = put([q[0], foot, q[1]], bays, eaves - foot, wall, kind);
            put([q[0], eaves, q[1]], bays, 0, wall, kind); put([p[0], eaves, p[1]], 0, 0, wall, kind);
            idx.push(a, a + 2, c, a, a + 3, a + 2);                        // facing out
        });
        const pitched = r.length === 4 && A < 420 && h < 14 && rnd() < (where === 'city' ? 0.15 : 0.85);
        const roof = tint(pitched ? pick(where === 'presidio' ? TILE : where === 'marin' ? SHINGLE.concat(TILE[1]) : rnd() < 0.4 ? TILE : SHINGLE, rnd()) : pick(where === 'presidio' && A < 900 ? TILE : FLAT, rnd()));
        if (pitched) {                                                     // a hip roof: a ridge along its length
            const l = i => Math.hypot(r[(i + 1) % 4][0] - r[i][0], r[(i + 1) % 4][1] - r[i][1]), s = l(0) + l(2) >= l(1) + l(3) ? 0 : 1;
            const [p0, p1, p2, p3] = [0, 1, 2, 3].map(i => r[(i + s) % 4]), wide = (l((1 + s) % 4) + l((3 + s) % 4)) / 2, long = (l(s) + l((2 + s) % 4)) / 2;
            const mid = (a, b2) => [(a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2], e0 = mid(p3, p0), e1 = mid(p1, p2), k = Math.min(0.45, 0.4 * wide / long), up = eaves + 0.3 * wide;
            const on = f => [e0[0] + (e1[0] - e0[0]) * f, up, e0[1] + (e1[1] - e0[1]) * f], c = p => [p[0], eaves, p[1]];
            const faces = [[c(p0), c(p1), on(1 - k), on(k)], [c(p2), c(p3), on(k), on(1 - k)], [c(p1), c(p2), on(1 - k)], [c(p3), c(p0), on(k)]];
            for (const f of faces) { const i = f.map(p => put(p, 0, 0, roof, KIND.ROOF)); idx.push(i[0], i[2], i[1]); if (i[3]) idx.push(i[0], i[3], i[2]); }
        } else {
            const i0 = pos.length / 3; for (const p of r) put([p[0], eaves, p[1]], 0, 0, roof, KIND.ROOF);
            const t = ears(r); for (let i = 0; i < t.length; i += 3) idx.push(i0 + t[i], i0 + t[i + 2], i0 + t[i + 1]);
        }
    }
    return { pos: new Float32Array(pos), uv: new Float32Array(uv), col: new Uint8Array(col), idx: new Uint32Array(idx), metres: M, count: kept.length };
}

/** The buildings' material: sun and sky on each face, windows drawn from the uv (they blur into the wall's average
 *  with distance, so nothing flickers), and the same haze as the water's. THREE is passed in. */
export function cityMaterial(THREE) {
    return new THREE.ShaderMaterial({ vertexColors: false, side: THREE.FrontSide,
        uniforms: { uSun: { value: new THREE.Vector3(-0.4, 0.8, -0.3) }, uSunK: { value: 1 }, uEye: { value: new THREE.Vector3() }, uHorizon: { value: new THREE.Color(0xa9c6e4) } },
        vertexShader: `attribute vec4 aCol; varying vec4 vC; varying vec2 vUv; varying vec3 vP;
void main() { vC = aCol; vUv = uv; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec4 vC; varying vec2 vUv; varying vec3 vP;
uniform vec3 uSun, uEye, uHorizon; uniform float uSunK;
const vec3 SHADE = vec3(0.60, 0.62, 0.66);   // the sky's light: from the water the city is mostly its shaded, north side
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// how much of this pixel lies between a and b of each cell of x: exact over the pixel's width, so it never flickers
float band(float x, float a, float b, float w) { w = max(w, 1e-4);
    float p = x - 0.5 * w, q = x + 0.5 * w;
    return clamp(((floor(q) * (b - a) + clamp(fract(q), a, b) - a) - (floor(p) * (b - a) + clamp(fract(p), a, b) - a)) / w, 0.0, 1.0); }
void main() {
    vec3 n = normalize(cross(dFdx(vP), dFdy(vP))), v = normalize(uEye - vP); if (dot(n, v) < 0.0) n = -n;
    vec3 base = lin(vC.rgb); float k = vC.a * 3.0, sun = max(dot(n, normalize(uSun)), 0.0) * uSunK;
    if (k > 0.5) {
        float office = step(1.5, k), glass = step(2.5, k), tall = mix(3.0, 3.7, office);
        float y = vUv.y / tall, wx = fwidth(vUv.x), wy = fwidth(y);
        float win = band(vUv.x, mix(mix(0.25, 0.12, office), 0.06, glass), mix(mix(0.75, 0.88, office), 0.94, glass), wx)
            * band(y, mix(mix(0.28, 0.25, office), 0.06, glass), mix(mix(0.78, 0.75, office), 0.9, glass), wy);
        float one = hash(floor(vec2(vUv.x, y)) + floor(vC.rg * 255.0)), near = 1.0 - smoothstep(0.3, 1.2, max(wx, wy));
        float mir = 0.4 + 0.45 * pow(1.0 - max(dot(n, v), 0.0), 3.0);                    // panes mirror the sky
        vec3 pane = mix(vec3(0.030, 0.036, 0.042) * (1.0 + 2.5 * near * step(0.72, one)), lin(uHorizon), mir * mix(0.45, 0.75, glass) * (0.75 + 0.5 * near * (one - 0.5)));
        base *= 0.84 + 0.16 * smoothstep(0.0, 0.35, vUv.y);                                // the eaves' shadow line
        vec3 lit = base * (SHADE + vec3(0.72, 0.68, 0.60) * sun);
        base = mix(lit, pane, win);
    } else base *= SHADE + vec3(0.60, 0.57, 0.50) * sun;
    base = mix(base, lin(uHorizon), 0.6 * (1.0 - exp(-length(uEye - vP) / 9000.0)));
    gl_FragColor = vec4(pow(clamp(base, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}` });
}
