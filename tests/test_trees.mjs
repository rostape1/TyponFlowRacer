// The 3D replay's trees and measured roofs (static/js/trees3d.js): the files as written, and trees only while playback is smooth.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readShore, measured, treeArrays, share, pacer, STEPS, TREES_MOST, TREES_FAR } from '../static/js/trees3d.js';

const buf = new ArrayBuffer(8 + 6 + 12), d = new DataView(buf);
[1, 2].forEach((n, i) => d.setUint32(i * 4, n, true)); [32768, 16384, 123].forEach((n, i) => d.setUint16(8 + i * 2, n, true));
d.setUint16(14, 32768, true); d.setUint16(16, 0, true); d.setUint8(18, 30); d.setUint8(19, 16); d.setUint16(20, 0, true); d.setUint16(22, 49152, true); d.setUint8(24, 60); d.setUint8(25, 24 | 128);
const s = readShore(buf);
assert.deepEqual(s.roofs, [[0.5, 0.25, 12.3]]); assert.deepEqual([s.at(0), s.at(1)], [[0.5, 0, 10, 2, false], [0, 0.75, 20, 3, true]]);
assert.throws(() => readShore(buf.slice(0, 20)), /shore file/);                       // a cut-off download is not half a wood
const a = treeArrays(s, 1000, (u, v) => u * 10 + v); assert.deepEqual([...a.at], [500, 5, 0, 0, 0.75, 750]); assert.deepEqual([...a.size], [10, 2, 20, -3]);

// a roof is matched by its building's middle; a building that moved away or stands on a podium keeps the map's height
const box = (u, v, o = {}) => ({ ring: [[u - .001, v - .001], [u + .001, v - .001], [u + .001, v + .001], [u - .001, v + .001]], h: 5, base: 0, ...o });
const m = measured([box(0.5005, 0.25), box(0.503, 0.25), box(0.5, 0.25, { base: 3 })], s.roofs);
assert.deepEqual(m.buildings.map(b => b.h), [12.3, 5, 5]); assert.equal(m.n, 1);

// fewer the farther off, none past the horizon's haze, never more than the most
const [near, far, gone] = share([{ n: 1000, d: 200 }, { n: 1000, d: 5000 }, { n: 1000, d: TREES_FAR + 1 }], 1);
assert.equal(near, 1000); assert.ok(far > 200 && far < 500, far); assert.equal(gone, 0);
const lots = Array.from({ length: 30 }, () => ({ n: 9000, d: 500 })), sum = q => share(lots, q).reduce((x, y) => x + y, 0);
assert.ok(sum(1) <= TREES_MOST && sum(1) > TREES_MOST * 0.99); assert.ok(sum(0.25) <= TREES_MOST / 4); assert.equal(sum(0), 0);

// the pacer: cost(q) = a frame's length with that share of the trees
const run = (cost, n = 900, p = pacer()) => { for (let i = 0; i < n; i++) p.frame(cost(p.q, i), true); return p; };
assert.equal(run(() => 16.7).q, 1);                                                    // a quick phone gets them all
assert.equal(run(q => 25 + q * 1).q, 1);                                               // a slower one too, if they cost it nothing to speak of
assert.equal(run(q => 16.7 + (q > 0.3 ? 16.7 : 0)).q, 0.25);                           // the most that stays smooth
assert.equal(run(q => 16.7 + (q > 0 ? 16.7 : 0)).q, 0);
assert.equal(run(() => 60).q, 0);                                                      // too slow without them: none
assert.equal(run(q => q > 0 && Math.random() < 0.2 ? 50 : 16.7).q, 0);                 // stutter counts, not only the usual frame
const p = run(() => 16.7); run(q => 16.7 + 20 * q, 900, p); assert.equal(p.q, 0); run(() => 16.7, 900, p); assert.equal(p.q, 0);   // out for good: they do not come and go
assert.equal(run((q, i) => i > 400 && i < 440 ? 40 : 16.7).q, 1);                      // one hiccup
const busy = pacer(); for (let i = 0; i < 500; i++) busy.frame(16.7, false); assert.equal(busy.q, 0); assert.equal(busy.base, null);   // nothing measured while loading
assert.deepEqual(STEPS, [...STEPS].sort((x, y) => x - y));

// the files in the repo: every tile listed is there and whole, and they stay small
const dir = new URL('../static/land/', import.meta.url), ix = JSON.parse(fs.readFileSync(new URL('index.json', dir))); let trees = 0, bytes = 0, most = 0;
assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.bin')).sort(), ix.tiles.map(t => t.replace('/', '_') + '.bin').sort());
for (const t of ix.tiles) { const b = fs.readFileSync(new URL(t.replace('/', '_') + '.bin', dir)), r = readShore(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); trees += r.trees; bytes += b.length; most = Math.max(most, b.length); }
assert.ok(trees > 50000, 'only ' + trees + ' trees'); assert.ok(bytes < 4e6 && most < 2e5, bytes + ' bytes, the largest ' + most);
console.log(`trees: ok (${trees} trees, ${ix.tiles.length} tiles, ${(bytes / 1e6).toFixed(1)} MB)`);

// the Golden Gate Bridge (landmarks3d.js): the survey took its road for a wood, and the map draws its towers and pylons as buildings
const { bridgeXZ, partOfBridge, roadAt, GOLDEN_GATE } = await import('../static/js/landmarks3d.js');
let under = 0;
for (const [tx, ty] of [[2617, 6329], [2617, 6330]]) {
    const f = fs.readFileSync(new URL(`${tx}_${ty}.bin`, dir)), w = readShore(f.buffer.slice(f.byteOffset, f.byteOffset + f.length));
    for (let i = 0; i < w.trees; i++) { const [u, v] = w.at(i), [x, z] = bridgeXZ((tx + u) / 2 ** 14 * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + v) / 2 ** 14))) * 180 / Math.PI); if (z > -1400 && z < 1340 && Math.abs(x - roadAt(z)[1]) < 14) under++; }
}
assert.equal(under, 0, under + ' trees on the bridge');
for (const [lat, lon] of [GOLDEN_GATE.south, GOLDEN_GATE.north]) assert.ok(partOfBridge(lon, lat));
assert.ok(partOfBridge(-122.47743, 37.8111) && !partOfBridge(-122.47712, 37.81061));   // a pylon; Fort Point stays
assert.ok(roadAt(0)[2] === 81 && roadAt(1350)[1] > 80 && roadAt(-1412)[1] < -60);
