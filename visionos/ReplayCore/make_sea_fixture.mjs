// The 3D page's sea (static/js/sea3d.js seaHeight, seaState, seaLift) at a spread of points, times and winds,
// for SeaTests: the app's copy in Sources/ReplayCore/Sea.swift must agree (P20).
//   node visionos/ReplayCore/make_sea_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/sea.json
import { seaHeight, seaState, seaLift, WAVES } from '../../static/js/sea3d.js';
const samples = [];
let s = 1;
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;   // fixed seed: the fixture is the same each run
for (let i = 0; i < 200; i++) {
    const x = (rnd() - 0.5) * 400, z = (rnd() - 0.5) * 400, t = rnd() * 600;
    const twd = i % 17 === 0 ? null : rnd() * 360, tws = i % 13 === 0 ? null : rnd() * 30, amp = i % 5 === 0 ? rnd() : 1;
    samples.push({ x, z, t, twd, tws, amp, h: seaHeight(x, z, t, twd, tws, amp) });
}
const states = [null, 0, 3, 8, 15, 20, 24, 40].map(tws => ({ tws, ...seaState(tws), lift: seaLift(tws) }));
console.log(JSON.stringify({ waves: WAVES, states, samples }));
