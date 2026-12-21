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
    const twa = i % 2 ? 35 + 10 * rnd() : 140 + 25 * rnd(), speed = i % 7 === 0 ? 0.3 + 0.4 * rnd() : 3 + 5 * rnd(), tNow = 1000 * rnd(), tMark = tNow + 1800 * rnd();   // every 7th slower than the field: blocked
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
// on her own layline, fetching the mark: pairs of lines to one mark, the boat on one sailing at its heading
for (let i = 0; i < 10; i++) {
    const mark = { lat: 37.8 + 0.05 * rnd(), lon: -122.44 + 0.05 * rnd() }, twd = 360 * rnd(), twa = 35 + 10 * rnd(), speed = 4 + 3 * rnd();
    const o = { mark, twd, twa, speed, tMark: 3600, tNow: 0, maxS: 1200, stepS: 10 }, none = () => ({ e: 0, n: 0 });
    const k = lines.length;
    for (const side of [1, -1]) lines.push({ ...o, side, still: true, ...layline({ ...o, side, current: none }) });   // still: no current
    const [lat, lon] = lines[k].pts[30], inside = { lat: mark.lat - 0.0009 * Math.cos(twd * Math.PI / 180), lon: mark.lon - 0.0009 * Math.sin(twd * Math.PI / 180) };
    const cogDeg = (twd + twa + 360) % 360;
    countdowns.push({ line: k + 1, boat: { lat, lon }, inside, cogDeg, sogKn: speed, kind: 'TACK', ...countdown({ boat: { lat, lon }, cogDeg, sogKn: speed, line: lines[k + 1].pts, inside, kind: 'TACK' }) });
}
const modes = [];
for (let i = 0; i < 60; i++) {
    const brg = 360 * rnd(), twd = 360 * rnd(), beat = 35 + 10 * rnd(), gybe = 140 + 25 * rnd();
    modes.push({ brg, twd, beat, gybe, mode: legMode(brg, twd, beat, gybe) });
}
console.log(JSON.stringify({ lines, countdowns, modes }));
