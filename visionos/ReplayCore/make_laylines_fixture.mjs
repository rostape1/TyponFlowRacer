// The page's laylines (static/js/laylines.js: legMode, layline, countdown) on fixed cases, for LaylineTests: the
// app's copy in Sources/ReplayCore/Laylines.swift must agree (P20).
//   node visionos/ReplayCore/make_laylines_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/laylines.json
// The current is an analytic field written out in both languages (LaylineTests.field), null west of -122.47.
import { legMode, layline, countdown } from '../../static/js/laylines.js';
let s = 7;
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;    // fixed seed: the same fixture each run
const field = (lat, lon, t) => lon < -122.47 ? null : { e: 0.8 * Math.sin(lat * 900 + t / 3000), n: 0.5 * Math.cos(lon * 700) };
const lines = [];
for (let i = 0; i < 40; i++) {
    const mark = { lat: 37.8 + 0.05 * rnd(), lon: -122.46 + 0.08 * rnd() }, twd = 360 * rnd(), side = rnd() < 0.5 ? 1 : -1;
    const twa = i % 2 ? 35 + 10 * rnd() : 140 + 25 * rnd(), speed = 3 + 5 * rnd(), tNow = 1000 * rnd(), tMark = tNow + 1800 * rnd();
    const maxS = 300 + 900 * rnd(), stepS = [5, 10, 15][i % 3];
    lines.push({ mark, twd, side, twa, speed, tMark, tNow, maxS, stepS, ...layline({ mark, twd, side, twa, speed, current: field, tMark, tNow, maxS, stepS }) });
}
const countdowns = [];
for (let i = 0; i < 40; i++) {
    const L = lines[i], [lat, lon] = L.pts[Math.floor(L.pts.length / 2)];
    const boat = { lat: lat + (rnd() - 0.5) * 0.02, lon: lon + (rnd() - 0.5) * 0.02 }, inside = { lat: L.mark.lat + (rnd() - 0.5) * 0.002, lon: L.mark.lon + (rnd() - 0.5) * 0.002 };
    const cogDeg = 360 * rnd(), sogKn = i % 9 === 0 ? 0 : 1 + 7 * rnd(), kind = i % 2 ? 'TACK' : 'GYBE';
    countdowns.push({ line: i, boat, inside, cogDeg, sogKn, kind, ...countdown({ boat, cogDeg, sogKn, line: L.pts, inside, kind }) });
}
const modes = [];
for (let i = 0; i < 60; i++) {
    const brg = 360 * rnd(), twd = 360 * rnd(), beat = 35 + 10 * rnd(), gybe = 140 + 25 * rnd();
    modes.push({ brg, twd, beat, gybe, mode: legMode(brg, twd, beat, gybe) });
}
console.log(JSON.stringify({ lines, countdowns, modes }));
