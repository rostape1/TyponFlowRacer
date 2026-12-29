// The 3D replay's sea (static/js/sea3d.js): the boats ride the same waves the shader draws, and the sea never
// dips below the map's flat water (where the map's depth would cut holes in it).
import assert from 'node:assert/strict';
import { seaHeight, seaLift, seaState, seaDrift, seaNoise, DRIFT_FOAM, WAVES, RIPPLES, RIPPLE_STEEP, RIPPLE_TILE } from '../static/js/sea3d.js';
import { readFileSync } from 'node:fs';
import { visionSky } from '../static/js/sky3d.js';

for (const tws of [3, 10, 18, 30]) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 4000; i++) {
        const h = seaHeight(Math.sin(i * 7.3) * 300, Math.cos(i * 3.1) * 300, i * 0.37, 230, tws);
        lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    assert.ok(lo >= 0, `tws ${tws}: the sea dips below the map's water (${lo})`);
    assert.ok(hi - lo > seaState(tws).A, `tws ${tws}: barely any waves (${hi - lo} m)`);
    assert.ok(hi <= 2 * seaLift(tws) + 1e-9, `tws ${tws}: higher than its own trains allow`);
}
assert.equal(seaHeight(10, 20, 5, 230, 15, 0), 0, 'flattened (zoomed out): the plain water');
assert.ok(WAVES.every(w => w.length === 4));
// the ripples: no two run the same way or length (a grid)
{
    const ang = RIPPLES.map(([x, z]) => Math.atan2(z, x)), len = RIPPLES.map(([x, z]) => Math.hypot(x, z));
    for (let i = 0; i < RIPPLES.length; i++) for (let j = 0; j < i; j++)
        assert.ok(Math.abs(Math.sin(ang[i] - ang[j])) > 0.05 || Math.abs(len[i] - len[j]) > 1, `ripples ${i} and ${j} line up`);
}
// the sky (sky3d.js), the page's and the Vision app's: the sun in the middle column at its height; cloud hides it
{
    const brightest = k => { let b = 0; for (let i = 1; i < k.rgb.length / 3; i++) if (k.rgb[i * 3] > k.rgb[b * 3]) b = i; return [b % k.w, Math.floor(b / k.w), k.rgb[b * 3]]; };
    const [x, y, sun] = brightest(visionSky(30 * Math.PI / 180));
    assert.ok(Math.abs(x - 31.5) <= 1 && Math.abs(y - 10.7) <= 1, `the sun at column ${x}, row ${y}`);
    assert.ok(brightest(visionSky(30 * Math.PI / 180, 1))[2] < sun / 4, 'overcast: the sun behind the cloud');
}
// The drifting foam (seaDrift): it stays with the water, so the boat sails past it at her own speed (the owner: at 1x
// she looked parked, every wave running at about her speed). None in a calm; some in a breeze; carried downwind only
// at the wind drift; and the shader draws the very same streaks (its expressions are seaDrift's, one source file).
{
    const pts = Array.from({ length: 4000 }, (_, i) => [((i * 7919) % 400) - 200, ((i * 104729) % 400) - 200]);
    assert.ok(pts.every(([x, z]) => seaDrift(x, z, 100, 240, DRIFT_FOAM.TWS - 0.5) === 0), 'no drifting foam under DRIFT_FOAM.TWS');
    const share = tws => pts.filter(([x, z]) => seaDrift(x, z, 100, 240, tws) > 0.05).length / pts.length;
    assert.ok(share(20) > 0.1 && share(20) < 0.5, `20 kn: ${(share(20) * 100).toFixed(0)}% of the water has drifting foam`);
    // over 2 s the pattern moves with the water: downwind (wind from 270, so toward +x) by the wind drift, not with the waves
    const tws = 20, v = DRIFT_FOAM.DRIFT * tws * 0.5144, d = (dx, t) => pts.reduce((s, [x, z]) => s + Math.abs(seaDrift(x + dx, z, 100 + t, 270, tws) - seaDrift(x, z, 100, 270, tws)), 0);
    assert.ok(d(v * 2, 2) < 0.05 * d(3, 0), `drifts at ${v.toFixed(2)} m/s: ${d(v * 2, 2).toFixed(3)} vs ${d(3, 0).toFixed(3)} for a 3 m shift`);
    const src = readFileSync(new URL('../static/js/sea3d.js', import.meta.url), 'utf8');
    for (const e of ['sin(ac * 0.93 + al * 0.11)', 'sin(al * 0.061 + ac * 0.037 + ev)', 'sin(al * 0.51 - ac * 3.7 + 2.3)'])
        assert.equal(src.split(e).length - 1, 2, `the shader and seaDrift share ${e}`);
}
// The fine detail's tile (seaNoise): no seam where it repeats (the step across the edge is no bigger than inside), the
// ripples lean no way on average, and every channel is used.
{
    const n = 256, px = seaNoise(n), at = (x, y, c) => px[(((y + n) % n) * n + (x + n) % n) * 4 + c];
    for (let c = 0; c < 4; c++) {
        const step = (x, dx) => { let q = 0; for (let k = 0; k < n; k++) q += dx ? Math.abs(at(x, k, c) - at(x - 1, k, c)) : Math.abs(at(k, x, c) - at(k, x - 1, c)); return q / n; };
        for (const dx of [1, 0]) { let most = 0; for (let x = 1; x < n; x++) most = Math.max(most, step(x, dx)); assert.ok(step(0, dx) <= most, `channel ${c}: a seam`); }
        let sum = 0, lo = 255, hi = 0; for (let i = c; i < px.length; i += 4) { sum += px[i]; lo = Math.min(lo, px[i]); hi = Math.max(hi, px[i]); }
        assert.ok(hi - lo > 120, `channel ${c} flat: ${lo}..${hi}`);
        if (c < 2) assert.ok(Math.abs(sum / n / n - 127.5) < 3, `channel ${c} leans: ${sum / n / n}`);
    }
}
// the map's flat water must not show through the troughs, nor the numbers resize the view (P62)
{
    const src = readFileSync(new URL('../static/js/sea3d.js', import.meta.url), 'utf8'), page = readFileSync(new URL('../static/replay3d.html', import.meta.url), 'utf8');
    assert.match(src, /DEPTH_LIFT = 0\.[4-9]/); assert.match(src, /gl_Position\.z = \(projectionMatrix \* viewMatrix \* vec4\(mix\(uEye, vP, s\), 1\.0\)\)\.z \/ s;/);
    // the same sum here: the water's depth is that of the point on the line of sight at the raised height
    const eye = 9, near = 0.92, far = 3650, z = (w) => (far + near) / (far - near) * w - 2 * far * near / (far - near), lift = 0.6;
    for (const w of [15, 60, 400]) for (const h of [0.02, 0.5]) { const s = 1 - lift / (eye - h), ndc = z(s * w) / s / w, flat = w * (eye - 0.35) / (eye - h);
        assert.ok(ndc < z(flat) / flat, `at ${w} m the sea is in front of flat water 35 cm up`); assert.ok(Math.abs(ndc - z(s * w) / (s * w)) < 1e-9); }
    assert.match(page, /readRoom = h; \$\('read'\)\.style\.minHeight/);
}
console.log('all passed');
