// Typon's crew in a tack (static/js/crew.js): nobody jumps, both hands reach what they work, and all end up to windward.
import assert from 'node:assert/strict';
import { crewAt, crossings, TACK } from '../static/js/crew.js';
import { typonAnchors } from '../static/js/sailboat3d.js';

const anchors = typonAnchors(), WHO = ['helm', 'fwd', 'aft'], dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
for (const kite of [false, true]) for (const side of [1, -1]) {
    let was = null;
    for (let x = TACK.from - 1; x < TACK.to + 1; x += 0.02) {
        const p = crewAt({ x, side, kite, clock: x + 50, wheel: 0.1, anchors });
        for (const w of WHO) {
            assert.ok(Math.hypot(...p[w].feet[0].map((v, i) => v - p[w].hip[i])) < 1.15, `${w} at ${x.toFixed(2)} s: a foot out of reach`);
            if (was) for (const [k, a, b] of [['hip', p[w].hip, was[w].hip], ...[0, 1].map(i => ['hand', p[w].hands[i], was[w].hands[i]])])
                assert.ok(dist(a, b) < 0.13, `${w}'s ${k} jumps ${dist(a, b).toFixed(2)} m at ${x.toFixed(2)} s (side ${side}, kite ${kite})`);
        }
        was = p;
    }
    for (const w of WHO) {
        assert.ok(crewAt({ x: TACK.from - 1, side, kite, anchors })[w].hip[0] * side > 0, `${w} starts on the old windward side`);
        assert.ok(crewAt({ x: TACK.to + 1, side, kite, anchors })[w].hip[0] * side < 0, `${w} ends on the new one`);
    }
}
// winding the sheet in: both hands on the new leeward winch's handle
const g = crewAt({ x: 11, side: 1, clock: 3, anchors }).aft, w = anchors.primary_winch_stbd;
for (const h of g.hands) assert.ok(Math.hypot(h[0] - w[0], h[2] - w[2]) < 0.35, 'a hand off the winch handle');
// the boom's crossings from the track, not across a gap in it
const C = crossings([{ t: 0, boom: -5 }, { t: 2, boom: 5 }, { t: 60, boom: -5 }, { t: 61, boom: 5, spin: 1 }]);
assert.deepEqual(C, [{ t: 1, side: 1, kite: false }, { t: 60.5, side: 1, kite: true }]);
console.log('crew: ok');
