// The 3D replay's sky and the boats' reflection (static/js/skydome3d.js, mirror3d.js): what can be checked without a
// graphics card. The look, and that the low cloud hides about its share of the sky, was fitted by eye and by count.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cloudLevel, skyUv, dice, DOME } from '../static/js/skydome3d.js';

// a clear day has no cloud at all; more cover, more cloud
assert.ok(cloudLevel(0) > 1 && cloudLevel(0.02) > 1, 'a clear day is clear');
for (let c = 0.04; c <= 1; c += 0.02) assert.ok(cloudLevel(c) < cloudLevel(c - 0.02), `more cloud at ${c.toFixed(2)}`);
// the texture holds every direction once: north at the edge, east a quarter on, the zenith at the top; the bake turns
// the same place back into the same direction
for (const [d, u] of [[[0, 0, -1], 0], [[1, 0, 0], 0.25], [[0, 0, 1], 0.5], [[-1, 0, 0], 0.75]]) assert.ok(Math.abs(skyUv(d)[0] - u) < 1e-9 && skyUv(d)[1] === 0);
assert.ok(Math.abs(skyUv([0, 1, 0])[1] - 1) < 1e-9);
for (let i = 0; i < 50; i++) {
    const el = 0.01 + i / 50 * 1.5, az = i * 0.7 % 6.28, d = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)], [u, v] = skyUv(d);
    assert.ok(Math.abs(v ** DOME.POW * Math.PI / 2 - el) < 1e-9 && Math.abs(u * 2 * Math.PI - az) < 1e-9);
}
// the noise tile: green is red moved by (37, 17), which is what makes it a 3D noise without seams between layers
{ const n = 256, px = dice(n); for (let i = 0; i < 500; i++) { const x = i * 31 % n, y = i * 17 % n;
    assert.equal(px[(y * n + x) * 4 + 1], px[(((y - 17 + n) % n) * n + (x - 37 + n) % n) * 4]); } }
// the page draws the sky first and gives the water the same one; the sea looks its boats up from the other side, as
// mirror3d.js draws them turned over left to right
const read = f => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8'), page = read('replay3d.html'), m = read('js/mirror3d.js');
assert.ok(page.indexOf('dome.draw(renderer') < page.indexOf('renderer.render(bridge, camera)') && page.indexOf('dome.draw(renderer') > 0);
assert.match(page, /makeSea\(THREE, \{ dome, mirror \}\)/);
assert.ok(m.includes('makeScale(-1, 1, 1)') && m.includes('vec2(1.0 - u.x, u.y)'));
// the boats' reflections: worked out in the worker once there is a first one (0.2 s that froze the replay), by the page's own numbers
const replay = readFileSync(new URL('../static/replay3d.html', import.meta.url), 'utf8'), wk = readFileSync(new URL('../static/js/sky-worker.js', import.meta.url), 'utf8');
assert.ok(replay.includes("if (envMap && envWorker !== false) {") && replay.includes("new URL('./js/sky-worker.js', location.href)") && replay.includes('if (!envBusy) envReady = skyEquirect('));
assert.ok(wk.includes('skyEquirect(w, h, sun, cloud, threeDir)'));
console.log('sky: ok');
