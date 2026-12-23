// Typon's crew at work (static/js/crew.js) on fixed inputs, for CrewWorkTests: the app's copy in
// Sources/ReplayCore/CrewWork.swift must agree (P20).
//   node visionos/ReplayCore/make_crew_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/crew.json
import { crewAt, figure, crewMoment, stretch, lateStart, wheelFor, handleAt, kiteStation, TACK, GRIND } from '../../static/js/crew.js';
import { kiteAnchors, typonAnchors } from '../../static/js/sailboat3d.js';
const anchors = typonAnchors(), round = o => JSON.parse(JSON.stringify(o, (k, v) => typeof v === 'number' ? Math.round(v * 1e7) / 1e7 : v));
const crew = [], xs = [null]; for (let x = -9; x < 19.5; x += 0.37) xs.push(x);
xs.forEach((x, i) => { for (const [side, kite] of [[i % 2 ? 1 : -1, false], ...(i % 3 ? [] : [[i % 4 ? 1 : -1, true]])]) {
    const inp = { x, side, kite, clock: 3 + i * 0.41, wheel: 1.7 * Math.sin(i) }, heel = 25 * Math.sin(i * 0.7), r = crewAt({ ...inp, anchors }), who = ['helm', 'fwd', 'aft'];
    crew.push({ ...inp, heel, handle: handleAt(x, side, kite, inp.clock), poses: who.map(w => r[w]), figures: who.map(w => figure(r[w], heel)) });
} });
// with the kite's two aboard, on the rail, on the way and at work, tacking and not
const all = { ...anchors, ...kiteAnchors() }, five = [], WHO = ['helm', 'fwd', 'aft', 'trim', 'guy'];
[null, -0.7, 0.4, 1.3, 2.6, 3.4].forEach((x, i) => { for (const up of [0, 0.3, 0.64, 0.8, 1]) for (const side of [1, -1]) {
    const inp = { x, side, kite: up > 0.5, clock: 2 + i * 1.7 + up, wheel: 0.4, up }, heel = 20 * side, r = crewAt({ ...inp, anchors: all });
    five.push({ ...inp, heel, poses: WHO.map(w => r[w]), figures: WHO.map(w => figure(r[w], heel)) });
} });
const kitePts = Array.from({ length: 60 }, (_, i) => ({ t: 100 + 2 * i, spin: i > 10 && i < 30 || i === 40 ? 15 : null })), stations = [];
for (const k of [1, 2.5]) for (let t = 99; t < 222; t += 1.3) stations.push({ t, k, up: kiteStation(kitePts, t, k) });
const C = [{ t: 100, side: 1, kite: false }, { t: 130, side: -1, kite: false }, { t: 400, side: 1, kite: true }], moments = [];
for (const k of [1, 2.2, 3]) for (let t = 60; t < 480; t += 7) moments.push({ t, k, at: crewMoment(t, C, k) });
console.log(JSON.stringify(round({ tack: { from: TACK.from, to: TACK.to }, grind: GRIND, anchors, crew, crossings: C, moments, kiteAnchors: kiteAnchors(), five, kite: kitePts.map(p => p.spin != null), stations,
    stretch: [0.5, 5, 17, 60].map(rate => ({ rate, k: stretch(rate) })), late: [0, 1, 3, 5, 9].map(s => ({ s, x: lateStart(s) })), wheels: [-30, -4, 0, 6, 30].map((rate, i) => ({ rate, clock: i * 3.3, w: wheelFor(rate, i * 3.3) })) })));
