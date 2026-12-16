// The 3D replay's sea (static/js/sea3d.js): the boats ride the same waves the shader draws, and the sea never
// dips below the map's flat water (where the map's depth would cut holes in it).
import assert from 'node:assert/strict';
import { seaHeight, seaLift, seaState, WAVES } from '../static/js/sea3d.js';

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
console.log('all passed');
