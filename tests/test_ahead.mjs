// Who's ahead of Typon (static/js/ahead.js): the 3D page draws it and export_ar.mjs writes it for the
// Vision Pro app, so both read this one copy (P20).
import assert from 'node:assert/strict';
import { aheadWind, aheadTracked, cumulative, metres } from '../static/js/ahead.js';
import { startLineAt, finishOf, headlineOf, brgTo, courseLegs } from '../static/js/course.js';
import { readFileSync } from 'node:fs';
import { roundings } from '../static/js/sailboat3d.js';
import { tideAt, tideArrows } from '../static/js/tide.js';

const N = 1 / 111320;                                   // a metre of latitude, in degrees
// upwind in a westerly (from 270°): a rival 300 m west is 300 m up the course, ahead; one east is behind
const me = { lat: 37.8, lon: -122.45, twd: 270, p: { mode: 'u', spd: 6, twa: 40 } };
const west = -300 * N / Math.cos(37.8 * Math.PI / 180), rivals = [{ i: 1, lat: 37.8, lon: -122.45 + west }, { i: 2, lat: 37.8, lon: -122.45 - west }];
const [a, b] = aheadWind(me, rivals);
assert.ok(Math.abs(a.du - 300) < 1 && Math.abs(b.du + 300) < 1, `up the wind: ${a.du}, ${b.du}`);
assert.ok(Math.abs(a.dt - 300 / (6 * 0.5144 * Math.cos(40 * Math.PI / 180))) < 0.5, 'seconds at her VMG');
assert.equal(aheadWind({ ...me, p: { ...me.p, mode: 'd' } }, rivals)[0].du < 0, true, 'downwind it turns round');
assert.deepEqual(aheadWind({ ...me, p: { ...me.p, mode: 'r' } }, rivals), [], 'nothing on a reach');
assert.deepEqual(aheadWind(me, [{ i: 1, lat: 37.8 + 2500 * N, lon: -122.45 }]), [], 'nothing past 2 km');

// from a tracker: Typon sails north 1 m/s; a rival on her track 200 m on is 200 s ahead, one 100 m back behind
const pts = Array.from({ length: 1001 }, (_, k) => ({ t: k, lat: 37.8 + k * N, lon: -122.45 }));
const tr = aheadTracked(pts, cumulative(pts), 300, pts[300], [{ i: 1, lat: pts[500].lat, lon: -122.45 }, { i: 2, lat: pts[200].lat, lon: -122.45 }], 60);
assert.ok(Math.abs(tr[0].dt - 200) < 1 && Math.abs(tr[0].du - 200) < 1, `along her track: ${tr[0].dt}`);
assert.ok(Math.abs(tr[1].dt + 100) < 1, 'behind');

// the course (static/js/course.js), shared the same way. Start: square to the wind through Typon, the committee
// boat to starboard looking upwind (in a westerly, north of her), at least 100 m each side
const [pin, cb] = startLineAt(me, []);
assert.ok(cb[1] > me.lat && pin[1] < me.lat && Math.abs(cb[0] - me.lon) < 1e-9, 'committee boat to starboard');
assert.ok(Math.abs(metres(pin, cb) - 200) < 1, `start line ${metres(pin, cb)} m`);
// finish: 250 m, square to her last 30 s (north here), through her last point
const f = finishOf(pts, 1000);
assert.ok(Math.abs(metres(...f.line) - 250) < 1 && Math.abs(f.crs) < 0.5 && Math.abs(brgTo(...f.line) - 90) < 0.5, 'finish line');
assert.equal(headlineOf('# R1\n\n## Headline\n\n**5th of 5,\n28 min *behind*.** More.'), '5th of 5, 28 min behind.');
// the tide (static/js/tide.js, tools/race_tide.py's files): a 3×3 grid, 0.01° apart, two hours; east 1 kn then
// 3 kn, so 2 kn half way; the north-east corner is land (0/0)
const land = a => a.map((v, i) => i === 8 ? 0 : v);
const tide = { bounds: { south: 37.8, west: -122.5 }, step: 0.01, nx: 3, ny: 3, hours: [0, 3600],
    u: [land(Array(9).fill(100)), land(Array(9).fill(300))], v: [Array(9).fill(0), Array(9).fill(0)] };
assert.ok(Math.abs(tideAt(tide, 1800, 37.805, -122.495).e - 2) < 1e-9, 'half way between the hours');
assert.equal(tideAt(tide, 1800, 37.815, -122.485), null, 'a corner on land');
assert.equal(tideAt(tide, 3601, 37.805, -122.495), null, 'after the last hour');
assert.ok(Math.abs(tideAt({ ...tide, fit: { k: 1.5 } }, 0, 37.805, -122.495).e - 1.5) < 1e-9, 'scaled to the measured current');
const ar = tideArrows(tide, 0, { every: 1, perKnot: 100 }).features;
const [[tail, tip]] = ar[0].geometry.coordinates;
assert.ok(ar.length === 1 && tip[0] > tail[0] && tip[1] === tail[1], 'one arrow, pointing east, with the current');
// the marks in the order Typon rounded them (courseLegs, for the Vision app's laylines): on the six BBS races, in
// time order inside the race, each a known mark or labelled an estimate, and at least two legs a race
{
    const d = JSON.parse(readFileSync(new URL('../static/races/bbs2026.json', import.meta.url), 'utf8'));
    const known = JSON.parse(readFileSync(new URL('../static/races/marks-bbs2026.json', import.meta.url), 'utf8')).marks;
    for (const r of d.races) {
        const pts = r.boats[0].pts.map(a => Object.fromEntries(d.fields.map((f, i) => [f, a[i]])));
        const L = courseLegs(pts, r.start / 1000, r.finish / 1000, known);
        const R = roundings(pts, r.start / 1000, r.finish / 1000);
        assert.ok(L.length >= 2 && L.length === R.length, `${r.id}: ${L.length} legs for ${R.length} roundings`);
        L.forEach((l, i) => assert.equal(l.t, R[i].p.t, `${r.id} leg ${i} at its rounding`));
        L.forEach((l, i) => {
            assert.ok(l.t > r.start / 1000 && l.t < r.finish / 1000 && (i === 0 || l.t > L[i - 1].t), `${r.id} leg ${i} in time order`);
            assert.ok(l.label === 'mark (est.)' || known.some(k => l.at[0] === k.lon && l.at[1] === k.lat && l.label === k.code + ' ' + k.name), `${r.id} leg ${i}: ${l.label}`);
        });
    }
}
console.log('ahead, course, tide: ok');
