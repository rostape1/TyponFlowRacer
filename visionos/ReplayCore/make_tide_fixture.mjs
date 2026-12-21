// The page's tide under a race (static/js/tide.js tideAt) on a crop of BBS2026-R3's file, for TideTests: the app's
// copy in Sources/ReplayCore/Tide.swift must agree (P20). The crop (16 x 16 cells, every hour) is itself a valid
// tide file, so both sides read the same thing; samples fall inside it, outside it, on land and outside its hours.
//   node visionos/ReplayCore/make_tide_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/tide.json
import { readFileSync } from 'node:fs';
import { tideAt } from '../../static/js/tide.js';
const full = JSON.parse(readFileSync(new URL('../../static/races/tide/BBS2026-R3.json', import.meta.url), 'utf8'));
const X0 = 30, Y0 = 5, N = 16, B = full.bounds;
const crop = { bounds: { south: B.south + Y0 * full.step, west: B.west + X0 * full.step, north: B.south + (Y0 + N - 1) * full.step, east: B.west + (X0 + N - 1) * full.step },
    step: full.step, nx: N, ny: N, hours: full.hours, fit: full.fit,
    u: full.u.map(h => Array.from({ length: N * N }, (_, i) => h[(Y0 + Math.floor(i / N)) * full.nx + X0 + i % N])),
    v: full.v.map(h => Array.from({ length: N * N }, (_, i) => h[(Y0 + Math.floor(i / N)) * full.nx + X0 + i % N])) };
let s = 3;
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
const C = crop.bounds, H = crop.hours, samples = [];
for (let i = 0; i < 200; i++) {
    const lat = C.south - 0.005 + (C.north - C.south + 0.01) * rnd(), lon = C.west - 0.005 + (C.east - C.west + 0.01) * rnd();
    const t = H[0] - 1800 + (H.at(-1) - H[0] + 3600) * rnd();
    samples.push({ t, lat, lon, c: tideAt(crop, t, lat, lon) });
}
console.log(JSON.stringify({ file: crop, samples }));
