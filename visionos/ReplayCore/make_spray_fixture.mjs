// The 3D page's bow spray rules (static/js/spray.js) on fixed inputs, for SprayTests: the app's copy in
// Sources/ReplayCore/Spray.swift must agree (P20).
//   node visionos/ReplayCore/make_spray_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/spray.json
import { SPRAY, slamStep, sprayDrive, burstOf, puff, flyPuff, wetBurst, wetDry } from '../../static/js/spray.js';
let s = 3;
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;   // fixed seed: the fixture is the same each run
const st = {}, slam = [];
for (let i = 0; i < 120; i++) { const hb = 0.6 * Math.sin(i * 0.37) + 0.2 * Math.sin(i * 1.3), dt = i % 9 === 0 ? 0 : 1 / 60 + 0.03 * rnd(); slam.push({ hb, dt, slam: slamStep(st, hb, dt) }); }
const drive = [];
for (const kn of [0, 3, 5.5, 8, 11]) for (const wind of [4, 9, 14, 22]) for (const twa of [-170, -100, -40, -5, 0, 5, 40, 74, 76, 120, 180]) for (const sl of [0, 1.6, 2.5, 4])
    drive.push({ kn, wind, twa, slam: sl, ...sprayDrive(kn, wind, twa, sl) });
const bursts = [0, 0.4, 1.5, 3].map(hit => ({ hit, ...burstOf(hit) }));
const puffs = [];
for (const k of [0, 0.3, 1]) for (const to of [-1, 0, 1]) { const r = Array.from({ length: 12 }, rnd); let q = 0; puffs.push({ k, to, kn: 7, r, ...puff(k, to, 7, () => r[q++]) }); }
const flights = puffs.slice(0, 4).map(({ p, v }, i) => {
    const P = p.slice(), V = v.slice(), steps = []; let alive = true;
    for (let n = 0; n < 40 && alive; n++) { alive = flyPuff(P, V, 1 / 30, -3 + i, 6); steps.push({ p: P.slice(), v: V.slice(), alive }); }
    return { p, v, dt: 1 / 30, ax: -3 + i, az: 6, steps };
});
const wet = [0, 0], wets = [];
for (const [to, k, dt] of [[1, 1, 0.5], [-1, 0.5, 2], [0, 0.2, 10], [1, 1, 0.1], [1, 1, 0.1], [-1, 1, 30]]) { wetBurst(wet, to, k); wetDry(wet, dt); wets.push({ to, k, dt, wet: wet.slice() }); }
console.log(JSON.stringify({ spray: SPRAY, slam, drive, bursts, puffs, flights, wets }));
