// The page's "Sail it yourself" (static/js/sail.js) sailed round a made-up course by a robot that does what the guide
// says, for SailItYourselfTests: the app's copy in Sources/ReplayCore/SailItYourself.swift must do the same (P20).
// It has an early start, a shifting wind, a tide, marks upwind, abeam and downwind, a minute of trimming by hand and
// one spell of hands on the wheel.
//   node visionos/ReplayCore/make_sail_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/sail.json
import { readFileSync } from 'fs';
import { Boat, Helmsman, Course, Guide } from '../../static/js/sail.js';
import { wrap } from '../../static/js/sailboat3d.js';
const read = f => readFileSync(new URL('../../static/js/' + f, import.meta.url), 'utf8'), box = {};
new Function('module', read('helm-targets.js') + read('helm-logic.js') + ';module.L = HelmLogic')(box);
const H = box.L, M = 111320, lat0 = 37.82, lon0 = -122.42, ll = (e, n) => [lon0 + e / (M * Math.cos(lat0 * Math.PI / 180)), lat0 + n / M];
const winds = Array.from({ length: 401 }, (_, i) => [250 + 12 * Math.sin(i / 9), 13 + 3 * Math.sin(i / 23)]), T0 = 1000, DT = 10;
const wind = t => { const x = Math.min(Math.max((t - T0) / DT, 0), winds.length - 1), i = Math.min(Math.floor(x), winds.length - 2), f = x - i, p = winds[i], q = winds[i + 1];
    return { twd: (p[0] + wrap(q[0] - p[0]) * f + 360) % 360, tws: p[1] + (q[1] - p[1]) * f }; };
const current = (la, lo, t) => ({ e: 1.1 * Math.sin(t / 1500), n: 0.4 + (la - lat0) * 20 });
const legs = [{ at: ll(-2300, -700), label: 'Top', t: 1500 }, { at: ll(-2200, 900), label: 'Side', t: 1800 }, { at: ll(600, 500), label: 'Bottom', t: 2200 }, { at: ll(-1500, 0), label: 'Top again', t: 2600 }];
const gun = { t: T0 + 60, line: [ll(60, -150), ll(0, 150)], twd: wind(T0 + 60).twd }, fin = { at: ll(100, 100), crs: 80 };
const start = ll(150, 20), b = new Boat({ polar: H.polarSpeed, heels: [[45, 13, 18], [90, 13, 12], [150, 13, 4]], at: { lat: start[1], lon: start[0], hdg: 290, stw: 5, heel: 10, wind: wind(T0) } });
const h = new Helmsman(), c = new Course({ legs, from: start, after: gun.t, finish: fin, gun }), guide = new Guide(H), steps = [], events = [];
let act = -99, t = T0; const dt = 0.5, beat = w => ({ up: H.targets(w.tws, true).twa, down: H.targets(w.tws, false).twa });
for (let i = 0; c.done == null && i < 12000; i++, t += dt) {
    const auto = !(t >= 1300 && t < 1360), g = guide.update({ b, t, now: t * 1000, at: c.next?.at ?? fin.at, current, turning: h.turning?.kind, gun, early: c.early, auto, shore: t >= 1420 && t < 1421 });
    if (i % 20 === 0 || g.act) steps.push([i, b.lat, b.lon, b.hdg, b.stw, b.heel, b.boom, b.jib, h.wheel, c.index, g.key, g.text, g.line, g.act, g.slow]);
    const back = c.early || g.key === 'over';
    if (g.act && !h.turning && t - act > 20) { h.turn(b, beat(b.wind), g.act); act = t; }
    if (auto) b.autoTrim(dt); else if (t === 1300) b.trim(9, 0); else if (t === 1330) b.trim(-20, -20);
    const keys = back ? 1 : h.turning ? 0 : t >= 1700 && t < 1704 ? 1 : g.dir * 0.12;
    b.step(dt, t, h.step(dt, b, keys), wind(t), current(b.lat, b.lon, t));
    const e = c.update(t, b.lon, b.lat); if (e) events.push([i, e]);
}
if (c.done == null) throw new Error('the robot did not finish: mark ' + c.index);
console.error(events.map(e => e.join(' ')).join(', '), '·', [...new Set(steps.map(s => s[10]))].join(' '));
console.log(JSON.stringify({ T0, DT, dt, winds, legs, gun, fin, start, steps: steps.map(s => ({ i: s[0], n: s.slice(1, 9), index: s[9], key: s[10], text: s[11], line: s[12], act: s[13], slow: s[14] })), events: events.map(([i, e]) => ({ i, e })) }));
