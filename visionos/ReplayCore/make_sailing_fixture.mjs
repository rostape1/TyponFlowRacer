// The page's sailing model (static/js/sail.js Boat) sailed through a script, for SailingTests.testLikeThePage: the app's
// copy in Sources/ReplayCore/Sailing.swift must agree (P20). Wind 12 kn from north, her log a steady 15 degrees of heel.
//   node visionos/ReplayCore/make_sailing_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/sailing.json
import { readFileSync } from 'fs';
import { Boat } from '../../static/js/sail.js';
const read = f => readFileSync(new URL('../../static/js/' + f, import.meta.url), 'utf8'), box = {};
new Function('module', read('helm-targets.js') + read('helm-logic.js') + ';module.L = HelmLogic')(box);
const W = { twd: 0, tws: 12 }, dt = 0.1, b = new Boat({ polar: box.L.polarSpeed, heels: [[45, 12, 15]], at: { lat: 37.8, lon: -122.4, hdg: 45, stw: 6, heel: 15, wind: W } }), steps = [];
for (let i = 0; i < 110; i++) {         // a step is a second: [from, wheel], then the sheets
    const wheel = [[0, 0], [10, 0.9], [20, 0], [50, -0.9], [60, 0], [75, -0.8], [90, 0]].findLast(w => i >= w[0])[1], jib = i === 5 ? 9 : i === 30 ? -15 : 0, main = i === 7 ? -6 : i === 40 ? 30 : 0;
    b.trim(jib, main); for (let k = 0; k < 10; k++) b.step(dt, 100, wheel, W);
    steps.push({ wheel, jib, main, hdg: b.hdg, stw: b.stw, heel: b.heel, boom: b.boom, jibNow: b.jib, pct: b.pct, spin: b.spin });
}
console.log(JSON.stringify({ dt, steps }));
