// The 3D replay's buildings (static/js/city3d.js): read from a vector tile, walls facing out, roofs whole, the same every time.
import assert from 'node:assert/strict';
import { buildingsOf, cityMesh, cityTiles, ears, area, tileAt, tileMetres, KIND } from '../static/js/city3d.js';

// a small vector tile, written by hand: two row houses sharing a wall, one lower, and an L-shaped one with a mapped colour
const vi = n => { const o = []; do { o.push(n > 127 ? (n & 127) | 128 : n); n >>>= 7; } while (n); return o; };
const len = (f, b) => [...vi(f << 3 | 2), ...vi(b.length), ...b], txt = s => [...new TextEncoder().encode(s)], num = (f, v) => [...vi(f << 3), ...vi(v)];
const zig = n => (n << 1) ^ (n >> 31), ring = r => { let x = 0, y = 0; const o = []; r.forEach((p, i) => { if (i === 0) o.push(9); if (i === 1) o.push((r.length - 1) << 3 | 2); o.push(...vi(zig(p[0] - x)), ...vi(zig(p[1] - y))); [x, y] = p; }); return [...o, 15]; };
const feat = (tags, r) => len(2, [...len(2, tags.flatMap(vi)), ...num(3, 3), ...len(4, ring(r))]);
const L = [[1000, 1000], [1090, 1000], [1090, 1040], [1040, 1040], [1040, 1100], [1000, 1100]];
const tile = new Uint8Array(len(3, [...len(1, txt('building')), ...feat([0, 0], [[100, 100], [120, 100], [120, 140], [100, 140]]), ...feat([0, 1], [[120, 100], [140, 100], [140, 140], [120, 140]]), ...feat([0, 0, 1, 2], L),
    ...len(3, txt('render_height')), ...len(3, txt('colour')), ...len(4, num(4, 10)), ...len(4, num(4, 7)), ...len(4, len(1, txt('#112233'))), ...num(5, 4096), ...num(15, 2)]));
const B = buildingsOf(tile);
assert.deepEqual(B.map(b => [b.ring.length, b.h, b.colour]), [[4, 10, undefined], [4, 7, undefined], [6, 10, '#112233']]);

const [x, y] = tileAt(-122.437, 37.804).map(Math.floor), M = tileMetres(y), make = (b, o) => cityMesh(b, x, y, () => 5, o), m = make(B);
assert.equal(m.count, 3);
const V = i => [...m.pos.slice(i * 3, i * 3 + 3)], tri = [];
for (let i = 0; i < m.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map(k => V(m.idx[i + k])), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
    tri.push({ a, b, c, n: [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], kind: m.col[m.idx[i] * 4 + 3] }); }
// roofs face up and cover each footprint once; the walls face away from the middle of a house on its own
for (const t of tri) if (t.kind === KIND.ROOF) assert.ok(t.n[1] > 0, 'a roof faces down');
const flat = tri.filter(t => t.kind === KIND.ROOF).reduce((s, t) => s + t.n[1] / 2, 0), want = B.reduce((s, b) => s + area(b.ring) / 2 * M * M, 0);
assert.ok(Math.abs(flat - want) < 0.01 * want, `roofs cover ${flat.toFixed(0)} m2 of ${want.toFixed(0)}`);
const one = make([B[0]]), mid = [110 / 4096 * M, 120 / 4096 * M];
for (let i = 0; i < one.idx.length; i += 3) { if (one.col[one.idx[i] * 4 + 3] === KIND.ROOF) continue;
    const [a, b, c] = [0, 1, 2].map(k => [...one.pos.slice(one.idx[i + k] * 3, one.idx[i + k] * 3 + 3)]), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
    assert.ok((u[1] * w[2] - u[2] * w[1]) * (a[0] - mid[0]) + (u[0] * w[1] - u[1] * w[0]) * (a[2] - mid[1]) > 0, 'a wall faces in'); }
// the shared wall: only the taller house's, and only over the lower one's roof
const shared = tri.filter(t => [t.a, t.b, t.c].every(p => Math.abs(p[0] - 120 / 4096 * M) < 0.01) && t.kind !== KIND.ROOF);
assert.equal(shared.length, 2); assert.ok(shared.every(t => Math.min(t.a[1], t.b[1], t.c[1]) > 11.9));
assert.deepEqual(make(B).col, m.col, 'the same colours every time');
assert.equal(make(B, { least: 9 }).count, 2);
assert.equal(ears(L).length / 3, 4);
const T = cityTiles([[-122.437, 37.804]], 2500, 9); assert.equal(T.length, 9); assert.deepEqual(T[0], [x, y, 0]);
console.log('city: ok');
