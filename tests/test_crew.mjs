// Typon's crew in a tack (static/js/crew.js): nobody jumps, both hands reach what they work, and all end up to windward.
import assert from 'node:assert/strict';
import { crewAt, crossings, figure, handleAt, HANDLE, kiteStation, TACK } from '../static/js/crew.js';
import { kiteAnchors, sideWires, typonAnchors } from '../static/js/sailboat3d.js';

const anchors = { ...typonAnchors(), ...kiteAnchors() }, WHO = ['helm', 'fwd', 'aft', 'trim', 'guy'], dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
for (const kite of [false, true]) for (const side of [1, -1]) {
    let was = null;
    for (let x = TACK.from - 1; x < TACK.to + 1; x += 0.02) {
        const p = crewAt({ x, side, kite, clock: x + 50, wheel: 0.1, anchors });
        for (const w of WHO) {
            assert.ok(Math.hypot(...p[w].feet[0].map((v, i) => v - p[w].hip[i])) < 1.15, `${w} at ${x.toFixed(2)} s: a foot out of reach`);
            if (was) for (const [k, a, b] of [['hip', p[w].hip, was[w].hip], ...[0, 1].map(i => ['hand', p[w].hands[i], was[w].hands[i]])])
                assert.ok(dist(a, b) < 0.13, `${w}'s ${k} jumps ${dist(a, b).toFixed(2)} m at ${x.toFixed(2)} s (side ${side}, kite ${kite})`);
        }
        // the arms stay in front of the body, below the shoulders and between them, never through it
        for (const w of WHO) for (const [k, [, elbow, hand]] of figure(p[w]).arms.entries()) for (const u of [0.4, 0.6, 0.8, 1]) {
            const { right, up, back } = figure(p[w]), q = elbow.map((v, i) => v + (hand[i] - v) * u), d = e => q.reduce((s, v, i) => s + v * e[i], 0);
            if (d(up) > 0 && d(up) < 0.45 && Math.abs(d(right)) < 0.15) assert.ok(-d(back) > 0.04, `${w} at ${x.toFixed(2)} s: the ${k ? 'right' : 'left'} arm goes through the body`);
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
const H = handleAt(11, 1, false, 3), grip = [w[0] + HANDLE.arm * Math.cos(H.angle), w[1] + HANDLE.up, w[2] + HANDLE.arm * Math.sin(H.angle)];
assert.equal(H.side, -1, 'the handle is in the leeward winch');
for (const h of figure(g).arms) assert.ok(dist(h[2].map((v, i) => v + g.hip[i]), grip) < 0.12, 'a hand off the winch handle');
// the kite's two: on the rail till it is up, then to work without a jump, the guy's hands by the windward winch
{
    const pts = Array.from({ length: 41 }, (_, i) => ({ t: i, spin: i >= 10 && i < 30 ? 20 : null }));
    assert.deepEqual([5, 20, 38].map(t => kiteStation(pts, t)), [0, 1, 0]);
    let was = null;
    for (let t = 8; t < 38; t += 0.02) { const p = crewAt({ side: 1, kite: true, up: kiteStation(pts, t), clock: t, anchors }); for (const w of ['trim', 'guy']) if (was) assert.ok(dist(p[w].hip, was[w].hip) < 0.06, `${w} jumps going to work`); was = p; }
    const p = crewAt({ side: 1, kite: true, clock: 3, anchors }), W = anchors.kite_winch_port;
    assert.ok(dist(p.guy.hands[0], W) < 0.25 && p.trim.hip[0] < -1 && p.trim.nod < -0.4, 'the guy at its winch, the trimmer to windward looking up');
    for (const [i, a] of WHO.entries()) for (const b of WHO.slice(i + 1)) assert.ok(dist(p[a].hip, p[b].hip) > 0.6, `${a} and ${b} in the same place`);
    for (let up = 0; up <= 1; up += 0.02) for (const kite of [false, true]) {      // and on the way there nobody walks through anybody
        const p = crewAt({ side: 1, kite, up, clock: 3, anchors }), flat = q => [q.hip[0], q.hip[2]];
        for (const w of ['trim', 'guy']) for (const o of WHO) if (o !== w) { const d = Math.hypot(...flat(p[w]).map((v, i) => v - flat(p[o])[i])); assert.ok(d > 0.42, `${w} walks through ${o} (${d.toFixed(2)} m, ${(up * 100).toFixed(0)}% of the way)`); }
    }
    assert.deepEqual(crewAt({ side: 1, kite: true, clock: 3, anchors: typonAnchors() }).trim, undefined);
}
// on the rail nothing of the rig goes through them: every wire and stanchion against the body, head and limbs, both sides
{
    const seg = (p, q, r, s) => { let m = 9; for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) m = Math.min(m, Math.hypot(...p.map((v, k) => v + (q[k] - v) * i / 40 - r[k] - (s[k] - r[k]) * j / 40))); return m; };
    const W = sideWires(), wires = [['cap shroud', W.cap], ...W.lowers.map(l => ['lower shroud', l]), ...W.stanchions.map(l => ['stanchion', l]), ...W.lifelines.map(l => ['lifeline', l])];
    let least = 9;
    for (const side of [1, -1]) for (const heel of [0, 15, 30]) for (let clock = 0; clock < 40; clock += 2.7) for (const who of ['trim', 'guy']) {
        const q = crewAt({ side, clock, anchors })[who], f = figure(q, side * heel), at = v => v.map((x, i) => x + q.hip[i]), up = k => f.up.map(v => v * k);
        const parts = [['body', at(up(0.05)), at(up(0.5)), 0.17], ['head', at(up(0.72)), at(up(0.78)), 0.115], ...f.arms.flatMap(([a, j, e]) => [['arm', at(a), at(j), 0.057], ['arm', at(j), at(e), 0.057]]), ...f.legs.flatMap(([a, j, e]) => [['leg', at(a), at(j), 0.077], ['leg', at(j), at(e), 0.067]])];
        for (const [n, line] of wires) for (let i = 1; i < line.length; i++) { const [a, b] = [line[i - 1], line[i]].map(p => [-side * p[0], p[1], p[2]]);
            if (Math.min(a[2], b[2]) > q.hip[2] + 1 || Math.max(a[2], b[2]) < q.hip[2] - 1) continue;
            for (const [part, c, d, r] of parts) { const gap = seg(a, b, c, d) - r; least = Math.min(least, gap); assert.ok(gap > 0.004, `${who}, side ${side}, heel ${heel}: the ${n} goes through the ${part} (${gap.toFixed(3)} m)`); } }
    }
    for (let clock = 0; clock < 40; clock += 1.7) {                // nor their elbows into each other
        const p = crewAt({ side: 1, clock, anchors }), arms = w => figure(p[w], 20).arms.flatMap(([a, j, e]) => [[a, j], [j, e]]).map(l => l.map(v => v.map((x, i) => x + p[w].hip[i])));
        for (const [a, b] of arms('trim')) for (const [c, d] of arms('guy')) assert.ok(seg(a, b, c, d) > 0.12, `the two sit into each other (${seg(a, b, c, d).toFixed(3)} m)`);
    }
    const p = crewAt({ side: 1, anchors }), d = dist(p.trim.hip, p.guy.hip); assert.ok(d > 0.5 && d < 0.7, 'the two sit side by side');
}
// the boom's crossings from the track, not across a gap in it
const C = crossings([{ t: 0, boom: -5 }, { t: 2, boom: 5 }, { t: 60, boom: -5 }, { t: 61, boom: 5, spin: 1 }]);
assert.deepEqual(C, [{ t: 1, side: 1, kite: false }, { t: 60.5, side: 1, kite: true }]);
console.log('crew: ok');
