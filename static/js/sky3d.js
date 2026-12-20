/**
 * The sky the 3D replay's boats reflect, and the sun's place in it: one definition for the page
 * (replay3d.html: its environment map) and the Vision app (tools/export_ar.mjs writes it into each race).
 * Linear light; the sun a small disc 40 times brighter than the sky round it, in a wide glare; broken cloud by the
 * race's cloud cover, which hides the sun when it passes in front.
 */
const DEG = Math.PI / 180;

// Low-precision solar position (the Astronomical Almanac's, good to about 0.1°): alt and az in radians,
// az clockwise from north, at a unix time in seconds and a place.
export function sunAt(sec, lat, lon) {
    const d = sec / 86400 - 10957.5;                                   // days since J2000.0
    const g = (357.529 + 0.98560028 * d) * DEG, q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG, e = (23.439 - 0.00000036 * d) * DEG;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const H = ((280.46061837 + 360.98564736629 * d) + lon) * DEG - ra, la = lat * DEG;   // GMST + longitude - RA
    const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(H));
    return { alt, az };
}

// sRGB colours, from the owner's photos of the Gate: a deep blue overhead, paling to a light blue haze at the
// horizon, dark teal water; broken cloud white-grey, darker underneath; a wide glare round the sun
export const SKY = { zenith: [0.24, 0.40, 0.70], horizon: [0.68, 0.79, 0.90], sea: [0.08, 0.20, 0.24],
    cloud: [0.88, 0.89, 0.91], cloudBase: 0.62, sun: [1.0, 0.94, 0.85], sunPower: 400, sunGain: 40, glare: 0.25 };
const lin = c => c.map(v => v ** 2.2);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// value noise, 4 octaves, 0..1: the cloud field, the same every time
const hash = (x, y) => { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };
function noise(x, y) {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => (noise(x, y) * 8 + noise(x * 2.1, y * 2.1) * 4 + noise(x * 4.3, y * 4.3) * 2 + noise(x * 8.7, y * 8.7)) / 15;

/** How much cloud hides the sky in unit direction d, 0..1, for a cloud cover 0..1 (Open-Meteo's): broken patches
 * on a layer overhead, thinning to haze toward the horizon. */
export function cloudAt(d, cover) {
    if (cover <= 0.02 || d[1] <= 0.01) return 0;
    const k = 3 / d[1], n = fbm(d[0] * k + 7.3, d[2] * k - 2.1), t = 0.5 - (cover - 0.5) * 0.45;   // fbm spreads about 0.5 +- 0.2
    return smooth(t - 0.05, t + 0.05, n) * smooth(0.04, 0.3, d[1]);
}

/** The sky's light (linear RGB) coming from unit direction d ([x, y up, z]), the sun toward unit s, cloud cover 0..1. */
export function skyRadiance(d, s, cover = 0) {
    const h = d[1], mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    let c = lin(h > 0 ? mix(SKY.horizon, SKY.zenith, h ** 0.6) : mix(SKY.horizon, SKY.sea, (-h) ** 0.4));
    const cos = Math.max(d[0] * s[0] + d[1] * s[1] + d[2] * s[2], 0), m = cloudAt(d, cover);
    if (m > 0) {                                                    // the cloud: lit on top, greyer where it is thick
        const k = 6 / d[1], g = smooth(0.35, 0.7, fbm(d[0] * k - 3.1, d[2] * k + 5.7));   // mottled: grey where thick
        c = mix(c, lin(SKY.cloud).map(v => v * (1 - (1 - SKY.cloudBase) * g) * (1 + 0.5 * cos ** 8)), m);
    }
    const sun = (cos ** SKY.sunPower * SKY.sunGain + cos ** 8 * SKY.glare) * (1 - 0.95 * m) * (1 - 0.6 * cover);
    return c.map((v, i) => v + SKY.sun[i] * sun);
}

/**
 * The sky as a w x h equirectangular image, linear RGB floats, 3x3 samples a pixel (so the sun keeps its light at
 * any size). dirOf(u, v) gives the direction at image coordinates 0..1 (its own convention, top or bottom row first).
 */
export function skyEquirect(w, h, s, cloud, dirOf) {
    const out = new Float32Array(w * h * 3);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const acc = [0, 0, 0];
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
            const r = skyRadiance(dirOf((i + (a + 0.5) / 3) / w, (j + (b + 0.5) / 3) / h), s, cloud);
            for (let c = 0; c < 3; c++) acc[c] += r[c] / 9;
        }
        out.set(acc, (j * w + i) * 3);
    }
    return out;
}

// three.js's equirectangular layout: u = atan2(z, x) / 2π + 0.5, v = asin(y) / π + 0.5, row 0 at the bottom
export const threeDir = (u, v) => { const lo = (u - 0.5) * 2 * Math.PI, la = (v - 0.5) * Math.PI;
    return [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)]; };

/**
 * The Vision app's sky (RealityKit's equirectangular layout, row 0 at the top): the sun's azimuth in the middle
 * column, so the app need only turn the light to face the sun. At the sun's elevation and the race's cloud cover; [w, h, rgb] with rgb rounded for the file.
 */
export function visionSky(alt, cover = 0, w = 64, h = 32) {
    const s = [0, Math.sin(alt), -Math.cos(alt)];
    const dir = (u, v) => { const lo = (u - 0.5) * 2 * Math.PI, la = (0.5 - v) * Math.PI;
        return [Math.cos(la) * Math.sin(lo), Math.sin(la), -Math.cos(la) * Math.cos(lo)]; };
    return { w, h, rgb: Array.from(skyEquirect(w, h, s, cover, dir), v => +v.toPrecision(4)) };
}
