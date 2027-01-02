/**
 * The race navigator (static/js/nav-engine.js, nav-advice.js, nav-feed.js). Run: node tests/test_nav.mjs
 * No network. docs/navigator.md
 */
import { createRequire } from 'module'; import { readFileSync } from 'fs';
const q = createRequire(import.meta.url), J = f => JSON.parse(readFileSync(new URL('../static/' + f, import.meta.url)));
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), F = q('../static/js/nav-feed.js');
const src = f => readFileSync(new URL('../static/js/' + f, import.meta.url), 'utf8');
const box = {}; new Function('module', src('helm-targets.js') + src('helm-logic.js') + ';module.L=HelmLogic')(box);
const logic = box.L, polar = E.makePolar(logic), courses = J('races/courses-bbs2026.json'), shore = J('races/bay_shore.json'), water = E.makeWater(shore, courses.zones);
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('  FAIL: ' + m); } }, near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m}: ${a} not within ${tol} of ${b}`);
const open = { at: () => 0, land: () => false }, tideOf = f => ({ at: f, raw: f }), still = tideOf(() => ({ e: 0, n: 0 })), blow = (twd, tws) => () => ({ twd, tws });
const at = { lat: 37.82, lon: -122.45, t: 0, side: -1 }, env = o => ({ water: open, tide: still, wind: blow(0, 12), polar, ...o }), tg = polar.target(12);

// 1. The search finds what arithmetic says, in open water and steady wind
{
    const up = E.solveLeg(at, E.offset(at, 0, 3704), env()), dn = E.solveLeg(at, E.offset(at, 180, 3704), env()), east = E.offset(at, 90, 3704), rch = E.solveLeg({ ...at, side: 1 }, east, env());
    ok(E.turnsOf(E.solveLeg(at, east, env()).path)[0].t - at.t < 1, 'on the wrong tack: the turn is now');
    ok(!E.turnsOf(E.solveLeg({ ...at, side: 0 }, east, env()).path).length, 'no tack known: no turn invented');
    near(up.t, 3704 / (tg.vmgUp * E.KN), 60, 'beat 2 nm');
    near(dn.t, 3704 / (tg.vmgDown * E.KN), 60, 'run 2 nm');
    near(rch.t, 3704 / (polar.speed(90, 12) * E.KN), 20, 'reach 2 nm');
    ok(E.turnsOf(up.path).length <= 2 && E.turnsOf(rch.path).length === 0, 'no turns that do not pay');
    const drift = E.solveLeg(at, E.offset(at, 90, 3704), env({ tide: tideOf(() => ({ e: 1, n: 0 })) }));
    near(drift.t, 3704 / ((polar.speed(90, 12) + 1) * E.KN), 25, 'a knot with us');
}
// 1b. The least time wins, each turn at what it costs: in the slack by the shore extra tacks are taken when they pay, not when they do not
{
    ok(E.tackCost(10) === 10 && E.tackCost(10, true) < E.tackCost(10) && E.tackCost(3) > E.tackCost(10), 'a gybe costs less than a tack, light air more');
    const m = E.offset(at, 0, 4000), strip = foul => tideOf((lat, lon) => ({ e: 0, n: Math.abs(lon + 122.452) < 0.0035 ? 0 : -foul })), from = { lat: at.lat, lon: -122.452, t: 0, side: 1 };
    const go = (foul, worth) => E.solveLeg(from, m, env({ tide: strip(foul) }), worth ? { worth } : {}), n = r => E.turnsOf(r.path).length, strong = go(1.5), none = go(0.05), shy = go(1.5, 120);
    ok(n(strong) > n(none), `turns pay in 1.5 kn of foul tide (${n(strong)}), not in none (${n(none)})`);
    ok(strong.t < shy.t - 20, `and the route is the quicker one: ${Math.round(strong.t)} s, ${Math.round(shy.t)} when shy of turns`);
}
// 2. Tide: it crosses to the relief, and it uses the tide of the hour it gets there
{
    const foul = tideOf((lat, lon) => ({ e: 0, n: lon > -122.45 + 0.003 ? 0 : -2 })), r = E.solveLeg(at, E.offset(at, 0, 5000), env({ tide: foul }));
    ok(r.path.filter(p => p.lon > -122.447).length > r.path.length / 2, 'beats in the slack water to the right');
    const L = { t: [0, 3600, 7200], south: 37.7, west: -122.6, dlat: 0.1, dlon: 0.1, nx: 4, ny: 4, u: [0, 1, 2].map(k => new Float32Array(16).fill(k || 0.001)), v: [0, 0, 0].map(() => new Float32Array(16)) };
    near(E.makeTide([L]).at(37.82, -122.45, 5400).e, 1.5, 0.01, 'between the hours');
    near(E.makeTide([L], { shiftS: 1800 }).at(37.82, -122.45, 3600).e, 1.5, 0.01, 'a tide 30 min early is the forecast of 30 min later');
    const loc = E.makeTide([L], { local: { e: 0.5, n: 0, lat: 37.82, lon: -122.45, t: 3600 } });
    near(loc.at(37.82, -122.45, 3600).e, 1.5, 0.01, 'our measurement, here and now');
    ok(loc.at(37.82, -122.45, 5400).e < 1.52, 'and gone half an hour on');
    ok(E.makeTide([L]).at(37.82, -122.45, 9000) === null, 'past the forecast: none, not the last one');
}
// 3. The clock: samples from a tide 30 min early are recognised; noise alone moves nothing
{
    const tide = E.makeTide([F.tideFile(J('races/tide/BBS2026-R4.json'))]), t0 = J('races/tide/BBS2026-R4.json').hours[1], S = sh => Array.from({ length: 200 }, (_, i) => {
        const t = t0 + i * 25, lat = 37.85, lon = -122.39 - 0.00004 * i, c = tide.raw(lat, lon, t + sh); return { t, lat, lon, e: c.e, n: c.n, side: i % 40 < 20 ? 1 : -1 }; });
    ok(A.tideTiming(S(1800), tide, t0 + 5000).shiftS >= 1080, 'early tide seen');
    ok(A.tideTiming(S(-1800), tide, t0 + 5000).shiftS <= -1080, 'late tide seen');
    const n = A.tideTiming(S(0).map((s, i) => ({ ...s, e: s.e + 0.3 * Math.sin(i * 7.3), n: s.n + 0.3 * Math.cos(i * 5.1) })), tide, t0 + 5000);
    ok(n.shiftS === 0 && n.known, 'noise is not a shift');
    ok(!A.tideTiming(S(1800).slice(0, 40), tide, t0 + 1000).known, 'too little to say');
}
// 4. Land, the margin and the closed zone; every course can be sailed without touching them
{
    ok(water.at(37.80, -122.44) === 1 && water.at(37.8262, -122.4229) === 1, 'the city and Alcatraz are land');
    ok(water.at(37.8200, -122.4500) === 0 && water.at(37.8135, -122.4778) === 2 && water.at(37.808, -122.4535) === 2 && water.at(37.8095, -122.4565) === 0 && water.at(37.8075, -122.462) === 2 && water.at(37.812, -122.4568) === 0 && water.at(40, -122) === 3, 'open water, the south tower, off the map');
    courses.courses.filter(c => c.race).forEach(c => {
        const tide = E.makeTide([F.tideFile(J('races/tide/' + c.race + '.json'))]), t = J('races/tide/' + c.race + '.json').hours[1], r = E.solveCourse({ ...c.start, t, side: -1 }, c.marks, { water, tide, wind: blow(235, 14), polar });
        ok(r.ok, `course ${c.number}: ${r.why}`);
        r.legs.forEach((l, i) => l.path.forEach(p => ok(!water.land(p.lat, p.lon) && water.at(p.lat, p.lon) !== 2, `course ${c.number} leg ${i + 1} crosses land or a closed area at ${p.lat},${p.lon}`)));
        c.marks.forEach(k => ok(k.finish || k.side === 'P' || k.side === 'S', 'a side for ' + k.name));
    });
{ // the plan in words: says only what the plan shows
        const P = (t, lat, lon, side, twa) => ({ t, lat, lon, side, twa }), marks = [{ name: 'PB Four Fathom Bank', lat: 37.82, lon: -122.50 }, { name: 'Finish, X', lat: 37.82, lon: -122.44, finish: true }];
        const legs = [{ t: 3600, path: [P(0, 37.82, -122.44, 1, 42), P(1800, 37.835, -122.47, 1, 42), P(3600, 37.82, -122.50, -1, 42)] }, { t: 5400, path: [P(3600, 37.82, -122.50, 1, 150), P(5400, 37.82, -122.44, 1, 150)] }];
        const o = { title: 'Course 1', start: 'Sat', wind: { twd: 270, tws: 10 }, eta: 5400, legs, marks, clock: t => t + 's', tideAt: () => ({ e: 1, n: 0 }), why: [] };
        const b = A.brief(o), all = JSON.stringify(b), none = JSON.stringify(A.brief({ ...o, tideAt: null }));
        ok(b[2][0] === 'Four Fathom Bank, 3600s' && /against us/.test(b[2][1][0]) && /behind us/.test(b[3][1][0]) && /Yellow Bluff \(1800s\), then tack and lay the mark/.test(all) && /Starboard hoist at Four Fathom Bank/.test(all), 'brief: marks, tide, tack and spinnaker in words');
        ok(!/undefined|NaN|null|shadow/.test(all + none) && /no tide forecast/.test(none) && !/against us/.test(none), 'brief: nothing made up without a tide');
    }
    ok(A.hm(14100) === '3 h 55 min' && A.hm(3599) === '1 h 0 min' && A.NOTES.every(n => n[0] && n[1].every(x => x && !/undefined|NaN/.test(x))), 'the notes for the crew are whole');
    // 4c. The whole Bay: Berkeley and Richmond have shoreline and tide, and a leg to Vallejo is not too long
    {
        const tide = E.makeTide([F.tideFile(J('races/tide/BBS2026-R1.json'))]), t = J('races/tide/BBS2026-R1.json').hours[1], e = env({ water, tide, wind: blow(250, 14) }), B = { lat: 37.863, lon: -122.325 }, R = { lat: 37.9, lon: -122.385 }, S = { lat: 37.811, lon: -122.446 }, V = { lat: 38.07, lon: -122.24 };
        for (const [a, b] of [[B, S], [S, B], [R, S], [B, R]]) { const r = E.solveLeg({ ...a, t, side: 0 }, b, e, { worth: 45 }); ok(r.ok && r.noTide < 0.05 && r.path.every(p => !water.land(p.lat, p.lon)), 'Berkeley and Richmond: ' + (r.why || r.noTide)); }
        const v = E.solveLeg({ ...R, t, side: 0 }, V, e, { worth: 45 }); ok(v.ok, 'Richmond to Vallejo: ' + v.why);
    }
    // 4d. Hours missing from the tide are no tide, not a straight line through the turn; two grid sizes never mix
    {
        const g = (h, n, v) => ({ t: h * 3600, g: { bounds: { south: 37, north: 38, west: -123, east: -122 }, nx: n, ny: n, u: Array(n).fill(Array(n).fill(v)), v: Array(n).fill(Array(n).fill(0)) } });
        const T = E.makeTide([F.tideGrids([g(0, 5, 2), g(1, 5, 2), g(4, 5, -2), g(5, 5, -2)])]);
        ok(T.raw(37.5, -122.5, 1800).e === 2 && T.raw(37.5, -122.5, 9000) === null && T.raw(37.5, -122.5, 15000).e === -2, 'missing hours are not guessed');
        const L = F.tideGrids([g(0, 5, 1), g(1, 6, 1), g(2, 6, 1)]); ok(L.nx === 6 && L.t.length === 2, 'the commonest grid is kept');
    }
    // 4b. Offshore: the Lightship and Duxship courses plan in light and fresh wind, keep off the land, and say where the tide forecast ends
    const sea = F.tideFile(J('races/tide/BBS2026-R1.json')), t0 = sea.t[0];       // the boat has this file too
    for (const [c, twd, tws] of [[6, 255, 7.8], [6, 290, 18], [7, 255, 12]]) {
        const C = courses.courses[c], p = A.prestart({ st: { t: t0, ...C.start, twd, tws, forecast: true }, marks: C.marks }, { water, polar, layers: [sea] });
        ok(p.eta && p.legs.length === C.marks.length, `${C.title} ${twd}/${tws}: ${p.why}`);
        p.legs.forEach((l, i) => { ok(Math.abs(l.path[l.path.length - 1].t - l.t) < 1 && (!i || Math.abs(l.path[0].t - p.legs[i - 1].t) < 1), C.title + ': each leg starts when the one before ends');
            l.path.forEach(q => ok(!water.land(q.lat, q.lon) && water.at(q.lat, q.lon) !== 2, `${C.title} leg ${i + 1} on land or in a closed area at ${q.lat},${q.lon}`)); });
        ok(p.home && A.doorWords(p.home.doors, t0).length >= 3 && (p.doors || c === 7), C.title + ': the sides of the Gate, out and home');
        ok(p.say.why.some(x => /no tide forecast/.test(x)), C.title + ': says where there is no tide forecast');
        ok(/depth and swell/.test(p.say.why[0]), C.title + ': says what it does not know');
    }
    ok(!E.solveLeg(at, { lat: 37.78, lon: -122.45 }, env({ water })).ok, 'a mark in the city is refused');
}
// 5. What it says: a tack only for a clear gain net of its cost, twice running; silence when the inputs are bad
{
    const mark = { ...E.offset(at, 0, 4000), name: 'M' }, st = o => ({ t: 1000, lat: at.lat, lon: at.lon, side: 1, twd: 0, tws: 12, ...o });
    const plan = (gain, agree) => ({ ok: true, tideNow: still, turns: [], course: { legs: [{ path: [{ ...at }, { ...mark, t: 900 }] }] }, tack: { gain, agree, hold: 0, cost: 7.5, gains: [gain] } });
    const say = (v, t, p, o) => v.say(st({ t, ...o }), mark, p, null, null).kind;
    let v = A.create(); say(v, 0, plan(40, 1));
    ok(say(v, 100, plan(40, 1)) === 'hold' && say(v, 160, plan(40, 1)) === 'tack', 'a clear gain, on the second look');
    ok(say(v, 170, plan(40, 1), { side: -1 }) === 'none', 'quiet after the tack');
    ok(say(v, 240, plan(40, 1), { side: -1 }) === 'hold' && say(v, 300, plan(40, 1), { side: -1 }) === 'hold', 'no change of mind within 3 min');
    v = A.create(); say(v, 0, plan(15, 1)); say(v, 100, plan(15, 1)); ok(say(v, 160, plan(15, 1)) === 'hold', '15 s is not worth a tack');
    v = A.create(); say(v, 0, plan(40, 0.6)); say(v, 100, plan(40, 0.6)); ok(say(v, 160, plan(40, 0.6)) === 'hold', 'nor a gain the what-ifs dispute');
    v = A.create(); say(v, 0, plan(40, 1)); say(v, 100, plan(40, 1)); ok(say(v, 160, plan(40, 1), { bad: 'GPS position is 20 s old' }) === 'none', 'nothing on stale inputs');
    // the route's own next turn: counted down, but not when making it now would lose; a shore or layline makes its own case
    const next = (inS, why, gain, more) => { const v = A.create(); say(v, 0, plan(gain, 0)); return v.say(st({ t: 160 }), mark, { ...plan(gain, 0), turns: [{ t: 160 + inS, why, up: true }].concat(more || []) }, null, null); };
    ok(next(100, 'tide', -60).kind === 'hold' && next(100, 'tide', -5).kind === 'count', 'no countdown to a turn for tide that loses now');
    ok(next(400, 'tide', -60).kind === 'count' && next(100, 'layline', -60).kind === 'count', 'one further off, or on the layline, is counted down');
    ok(next(0, 'layline', 5).kind === 'tack' && next(0, 'layline', -60).kind !== 'tack', 'on the layline now: turn, unless every what-if loses by it');
    const later = next(0, 'tide', 5, [{ t: 560, why: 'layline', up: true }]); ok(later.kind === 'count' && later.at === 560, 'no clear gain now: count to the one after');
}
// 6. A header is worth tacking on when shifts swing back, and a lift is not
{
    const m = E.offset(at, 0, 4000), T = shift => { const wind = E.makeWind({ twd: shift, mean: 0, tws: 12, lat: at.lat, lon: at.lon, t: 0 }), e = env({ wind }); return E.solveLeg(at, m, e, { hold: 150 }).t - E.solveLeg(at, m, e, { hold: 150, turn: true }).t; };
    ok(T(-12) > 20, 'starboard, wind 12 left: headed, tack ' + T(-12)); ok(T(12) < -20, 'wind 12 right: lifted, hold ' + T(12));
}
// 7. Past races use nothing from the future, and count the marks as they were rounded
{
    const doc = J('races/bbs2026.json'), race = doc.races.find(r => r.id === 'BBS2026-R3'), feed = F.replay(race, doc.fields, J('races/BBS2026-R3-fleet.json')), t = feed.start + 3000, inp = feed.at(t);
    ok(inp.tide.at(-1).t > t - 60 && inp.tide.every(p => feed.at(p.t - 1).tide.every(q => q.t < p.t)), 'a measured tide is known only when its average is complete');
    ok([inp.tide, inp.wind, inp.own, ...inp.boats.map(b => b.pts)].every(l => l.every(p => p.t <= t)) && inp.tide.length > 50, 'nothing after now');
    const C = courses.courses[2], g = A.progress(feed.track, C.marks, 0, feed.start);
    ok(g.idx === C.marks.length, 'round the course: ' + g.idx); [81, 131, 181, 184].forEach((m, i) => near((g.at[i] - feed.start) / 60, m, 2, 'mark ' + (i + 1)));
    inp.marks = C.marks; const r = A.look(inp, { water, polar, layers: [F.tideFile(J('races/tide/BBS2026-R3.json'))] }, A.create());
    ok(r.legs.length === 4 && r.eta > t && r.fleet.n > 0, 'a whole look');
    inp.marks = C.marks; ok(A.look(feed.at(t).st && { ...feed.at(t), marks: C.marks }, { water, polar, layers: [] }, A.create()).say.sub.includes('No tide forecast'), 'no forecast is said');
}
// 7b. Before the start: the side with the better tide, both ways round; no forecast is said
{
    const grid = east => ({ t: [0, 36000], south: 37.7, west: -122.6, dlat: 0.01, dlon: 0.005, nx: 60, ny: 30, u: [0, 0].map(() => new Float32Array(1800)), v: [0, 0].map(() => Float32Array.from({ length: 1800 }, (_, i) => (i % 60 * 0.005 > 0.15) === east ? -0.1 : -2)) });
    const m = [{ ...E.offset(at, 0, 4000), name: 'M' }], P = l => A.prestart({ st: { t: 3600, lat: at.lat, lon: at.lon, twd: 0, tws: 12 }, marks: m }, { water: open, polar, layers: l });
    ok(/go right/.test(P([grid(true)]).say.sub) && P([grid(true)]).alt, 'relief on the right: ' + P([grid(true)]).say.sub);
    ok(/go left/.test(P([grid(false)]).say.sub), 'relief on the left: ' + P([grid(false)]).say.sub);
    ok(/No tide forecast/.test(P([]).say.sub), 'no forecast');
}
// 7d. The boat's speed is hers, not the certificate's: ground made upwind and down as a share of the rating (docs/polar.md)
{
    const P = [[8, 0.93, 0.97, 0.97, 1.02], [11.5, 0.89, 0.93, 0.98, 1.05], [16, 0.83, 0.88, 0.95, 1.02]];
    P.forEach(([w, u0, u1, d0, d1]) => { const t = polar.target(w), u = t.vmgUp / logic.targets(w, true).vmg, d = t.vmgDown / logic.targets(w, false).vmg; ok(u >= u0 && u <= u1 && d >= d0 && d <= d1, `${w} kn: up ${u.toFixed(3)}, down ${d.toFixed(3)} of rated`); });
    for (let w = 4; w <= 25; w += 0.5) { const t = polar.target(w); let b = 0; for (let a = 120; a < 180; a++) b = Math.max(b, -polar.speed(a, w) * Math.cos(a * Math.PI / 180)); ok(Math.abs(b / t.vmgDown - 1) < 0.005, 'best run at ' + w); }
}
// 7e. Light wind: slow over the ground is still a way; too much tide is said, with its strength; a plan stops with the forecast
{
    const m = { ...E.offset(at, 270, 3000), name: 'M' }, B = { ...at, t: 0, side: 0 }, go = (e, k) => E.solveLeg(B, m, env({ water: open, wind: blow(0, k), tide: tideOf(() => ({ e, n: 0 })) }));
    const v = polar.speed(90, 4), slow = go(v - 0.7, 4); ok(slow.ok && slow.t < 3000 / (0.6 * E.KN), '0.7 kn over the ground gets there: ' + (slow.t || slow.why));
    ok(/^the tide \(5\.\d kn\) is too strong for this wind$/.test(go(5.5, 4).why), 'too much tide: ' + go(5.5, 4).why);
    const grid = (e, end) => ({ t: [0, end], south: 37.7, west: -122.6, dlat: 0.01, dlon: 0.005, nx: 60, ny: 30, u: [0, 0].map(() => Float32Array.from({ length: 1800 }, (_, i) => e(37.7 + Math.floor(i / 60) * 0.01, i % 60 * 0.005 - 122.6))), v: [0, 0].map(() => new Float32Array(1800).fill(0.01)) });
    const plan = (e, k, end, twd = 90) => A.prestart({ st: { t: 0, lat: at.lat, lon: at.lon, twd, tws: k }, marks: [m, { ...at, name: 'N' }] }, { water: open, polar, layers: [grid(e, end)] });
    const short = plan(() => 0.1, 6, 600); ok(short.stuck && short.stuck.ends === 600 && short.stuck.leg === 1 && !short.eta && /forecast/.test(short.say.why[0]), 'no made-up slack water: ' + JSON.stringify(short.stuck));
    const turn = grid(() => 5.5, 90000), weak = grid(() => 0.1, 90000).u[0]; turn.t = [0, 3600, 4500, 90000]; turn.u = [turn.u[0], turn.u[0], weak, weak]; turn.v = [0, 1, 2, 3].map(() => turn.v[0]);
    const eases = A.prestart({ st: { t: 0, lat: at.lat, lon: at.lon, twd: 90, tws: 4 }, marks: [m] }, { water: open, polar, layers: [turn] }); ok(!eases.stuck && eases.wait >= 3600 && eases.wait <= 5400 && /anchor/.test(eases.say.why[0]), 'too little wind for the tide: the plan waits till it eases ' + JSON.stringify([eases.stuck, eases.wait]));
    const fc = (la, lo, t) => t < 3600 ? { twd: 0, tws: 2 } : { twd: 150, tws: 12 }, W = o => E.makeWind({ twd: 0, tws: 2, lat: 37.8, lon: -122.4, t: 0, fc, ...o })(37.8, -122.4, 7200);
    ok(W({ plain: true }).tws === 12 && W({ plain: true }).twd === 150 && W({}).tws < 4 && W({}).twd === 40, 'a plan follows the forecast as it is; in the race its change is limited');
    const foul = plan(() => 5.5, 4, 90000); ok(foul.stuck && foul.stuck.leg === 0 && foul.stuck.foul > 5, 'the leg it could not plan is named');
}
// 7e1. The forecast's shifts: the side the wind goes to is taken first; while we measure the wind, all of how it differs by place, half of a change to come
{
    const fc = (la, lo, t) => ({ twd: 270 + (lo < -122.5 ? 30 : 0) + 20 * Math.min(1, t / 3600), tws: 14 }), w = E.makeWind({ twd: 260, tws: 12, lat: 37.8, lon: -122.4, t: 0, fc });
    near(w(37.8, -122.4, 3600).twd, 270, 0.01, 'half of 20 to come'); near(w(37.8, -122.6, 0).twd, 290, 0.01, 'all of the 30 that differ over there');
    const off = (d, lo, t, mean) => E.wrap(E.makeWind({ twd: 270 - d, mean, tws: 12, lat: 37.8, lon: -122.4, t: 0, fc })(37.8, lo, t).twd - 270 + d);
    near(off(35, -122.4, 3600), 0, 0.01, 'the forecast 35 off our wind: its shift is not counted'); near(off(35, -122.6, 0), 30, 0.01, 'the difference by place still is'); near(off(-120, -122.6, 3600), 0, 0.01, '120 off: none of it');
    near(off(22.5, -122.4, 3600), 5, 0.01, 'halfway: a quarter of the shift');
    const from = { lat: 37.7, lon: -122.7, t: 0, side: 0 }, to = E.offset(from, 270, 7400), wet = { at: () => 0, land: () => false }, go = s => { const r = E.solveLeg(from, to, env({ water: wet, tide: tideOf(() => ({ e: 0, n: 0 })), wind: (a, o, t) => ({ twd: 270 + s * Math.min(1, t / 3600), tws: 14 }) }), { worth: 25 }); return r.path[1].lat - from.lat; };
    ok(go(15) > 0 && go(-15) < 0, 'a veer coming: right first; a back: left');
}
// 7e2. Light air: a long way that only wins in exactly the forecast wind is not taken; one that wins in more wind too is
{
    const f = { ...at, t: 0, side: 0 }, m = { ...E.offset(at, 270, 6000), name: 'M' }, W = { at: () => 0, land: () => false }, tide = foul => tideOf(lat => ({ e: Math.abs(lat - at.lat) < 0.022 ? foul : -0.6, n: 0 }));
    const go = (kn, foul, more) => { const e = env({ water: W, wind: blow(0, kn), tide: tide(foul) }); if (more) e.more = k => env({ water: W, wind: blow(0, kn + k), tide: tide(foul) }); return E.solveCourse(f, [m], e, { slow: true, worth: 120, plain: true }).legs[0]; };
    const far = l => Math.max(...l.path.map(p => Math.abs(p.lat - at.lat))) > 0.02, a = go(2.5, 1.4, 1), b = go(2.5, 2.6, 1);
    ok(far(go(2.5, 1.4)) && !far(a) && a.other && a.other.long && a.other.by[1] < 0, 'near the line, the long way named with what it can cost: ' + JSON.stringify([far(a), a.other && a.other.by]));
    ok(far(b), 'a tide too strong in every one of the winds: the long way');
    // the same with the wind coming back: at anchor till then and straight there, unless that costs over a quarter more time
    const back = T => { const w = k => (la, lo, t) => ({ twd: 0, tws: (t < T ? 2.5 : 9) + k }), e = k => env({ water: W, wind: w(k), tide: tide(2.6) }); return E.solveCourse(f, [m], { ...e(0), more: e }, { slow: true, worth: 120, plain: true }).legs[0]; };
    const soon = back(b.t * 0.8), late = back(b.t * 1.3);
    ok(soon.wait && !far(soon) && soon.drift && soon.t < b.t * 1.25 && soon.path[1].t === soon.wait, 'wind on its way: anchor, then straight, not round and round: ' + JSON.stringify([soon.wait, Math.round(soon.t), Math.round(b.t)]));
    ok(!late.wait && far(late), 'wind too long in coming: sails on');
}
// 7e3. A forecast is wind over the ground; the sails feel it over the water. 5 kn from the west: 7 on a 2 kn ebb running into it, 3 on the flood
{
    const g = { twd: 270, tws: 5 }, ebb = { e: -2, n: 0 }, a = E.overWater(g, ebb, 1), b = E.overWater(g, { e: 2, n: 0 }, 1), c = E.overWater(g, { e: 0, n: 2 }, 1), r = E.overWater(a, ebb, -1);
    ok(Math.abs(a.tws - 7) < 0.01 && Math.abs(a.twd - 270) < 0.1 && Math.abs(b.tws - 3) < 0.01, 'wind over water: ' + a.tws + ', ' + b.tws);
    ok(c.twd > 285 && c.twd < 295 && Math.abs(r.tws - 5) < 1e-6 && E.overWater(g, null, 1) === g, 'a north-setting tide turns a westerly to the north; back again; no tide, no change');
    // the plan does it: the same forecast takes longer with the tide's wind taken off. The instruments' wind is right as it is where we are
    const L = foul => [{ t: [-1e9, 1e9], south: 37, west: -124, dlat: 2, dlon: 3, nx: 2, ny: 2, u: [0, 0].map(() => new Float32Array(4).fill(foul)), v: [0, 0].map(() => new Float32Array(4)) }], m = { ...E.offset(at, 90, 5000), name: 'M' };
    const D = foul => ({ water: open, polar, layers: L(foul), fc: null }), p = A.prestart({ st: { ...at, t: 0, ...g, forecast: true }, marks: [m] }, D(1));
    const still = E.solveLeg({ ...at, t: 0, side: 0 }, m, env({ water: open, wind: blow(270, 4), tide: tideOf(() => ({ e: 1, n: 0 })) }), { coarse: 1.4 }).t;
    ok(p.legs && Math.abs(p.legs[0].t / still - 1) < 0.05, '5 kn over the ground, running with 1 kn: sails as in 4: ' + [p.legs && p.legs[0].t, still].map(Math.round));
}
// 7e4. Fort Point's live wind: the last three readings as one, round north too; an old one is not shown
{
    const S = { name: 'Fort Point', wind: [[10, 350], [16, 0], [22, 10]].map(m => ({ t: m[0] * 60, twd: m[1], tws: 10 })) }, f = A.shoreNow(S, 1500);
    ok(Math.abs(E.wrap(f.twd)) < 0.1 && f.t === 1320 && Math.abs(f.gate.twd - 20) < 0.1 && f.gate.tws > 15 && !A.shoreNow({ ...S, name: 'Pier 1' }, 1500).gate, 'one wind of three: ' + JSON.stringify(f));
    ok(A.shoreNow(S, 22 * 60 + 1501) === null && A.shoreNow(undefined, 0) === null && A.shoreNow(S, 0) === null, 'over 25 min old, none, or from the future: nothing');
}
// 7f. A long way round has to be clearly faster, and says so either way
{
    const f = { ...at, t: 0, side: 0 }, D = 6000, m = { ...E.offset(at, 270, D), name: 'M' }, lee = 0.022, W = { at: () => 0, land: () => false };
    const run = e => E.solveCourse(f, [m], env({ water: W, wind: blow(0, 8), tide: tideOf(lat => ({ e: Math.abs(lat - at.lat) < lee ? e : -1, n: 0 })) }), { plain: true }).legs[0];
    const wide = l => Math.max(...l.path.map(p => Math.abs(p.lat - at.lat))) > lee;
    const big = run(4); ok(wide(big) && big.short !== undefined && (!big.short || big.short.t > big.t * 1.09), 'worth it: kept, with the short way beside it');
    let kept = 0; for (let e = 0; e <= 4; e += 0.25) { const l = run(e); if (l.long) { kept++; ok(!wide(l) && l.t - l.long.t < Math.max(20, 0.1 * l.long.t), 'little gained: the short way, at ' + e); } else if (wide(l)) ok(l.short !== undefined, 'a detour is always explained, at ' + e); }
    ok(kept > 0, 'and the case comes up');
}
// 7c. City or north: the foul tide's lee wins, on either shore; nothing to choose when the mark is on our side
{
    const west = { lat: 37.818, lon: -122.51, name: 'W' }, from = { lat: 37.818, lon: -122.455, t: 0, side: -1 }, T = f => env({ water, wind: blow(270, 14), tide: tideOf(lat => ({ e: f(lat) ? 0.2 : 3, n: 0 })) });
    const c = A.doors(from, west, T(l => l < 37.817)), n = A.doors(from, west, T(l => l > 37.822));
    ok(c.loss[0] === 0 && c.loss[2] > 60, 'relief by the city: ' + c.loss); ok(n.loss[2] < 80 && n.loss[0] > 80, 'relief to the north: ' + n.loss);
    ok(Math.abs(c.tide[2] + 3) < 0.01 && /north side: [^|]*slower(, \d fewer turns)?, tide 3.0 kn against/.test(A.doorWords(c, 0).join('|')), A.doorWords(c, 0).join('|'));
    ok(!/No real difference|as good/.test(A.doorWords(A.doors(from, west, T(() => true)), 0).join('|')), 'level sides still get a pick');
    // foul everywhere but along the city as far as the front, and to the north at the bridge: hug the city, then cross
    const far = { ...from, lon: -122.425, lat: 37.813 }, late = A.doors(far, { ...west, lat: 37.8235 }, { ...T(), tide: tideOf((lat, lon) => ({ e: lon > -122.455 ? lat < 37.816 ? 0 : 3 : lat > 37.821 ? 0 : 3, n: 0 })) });
    ok(late.lines.length === 2 && late.best[0] === 0 && late.best[1] === 2, 'city, then across: ' + late.best); ok(late.cross && late.cross.to === 2 && /Cross to the north side in about \d+ min/.test(A.doorWords(late, 0)[1]), 'and when');
    A.DOORS.forEach(d => d.at.forEach(l => ok(water.at(l, d.lon) === 0, `door in open water: ${l}, ${d.lon}`)));
    ok(A.doors(from, { lat: 37.82, lon: -122.46 }, env({ water })) === null, 'no door on the way');
}
// 8. The boat's own numbers: tide = over the ground less through the water; a stopped sensor stops the advice
{
    const L = F.live(box.L), s = { lat: 37.82, lon: -122.45, awa: 45, aws: 18, bsp: 6, roll: -15, heading: 30, sog: 7, cog: 45 };
    for (let i = 0; i < 200; i++) { const n = 1e12 + i * 1000; L.feed({ ...s, lat: s.lat + i * 1e-5, lastUpdate: n, awaAt: n, bspAt: n, rollAt: n, headingAt: n }, n); }
    const g = L.at(1e9 + 199), c = box.L.chain(45, 18, 6, -15), h = (30 + 15.1 + F.deviation(45.1) - c.lee) * Math.PI / 180, z = g.tide.at(-1);
    ok(!g.st.bad && g.st.side === -1, 'starboard tack: ' + g.st.side + ' ' + g.st.bad);
    near(z.e, 7 * Math.sin(Math.PI / 4) - c.stw * Math.sin(h), 0.01, 'tide east'); near(z.n, 7 * Math.cos(Math.PI / 4) - c.stw * Math.cos(h), 0.01, 'tide north');
    near(g.wind.at(-1).twd, E.norm(45.1 + c.twa), 0.1, 'true wind from true heading');
    // the backup: device GPS and typed wind stand in only while the boat is silent, and go stale too
    const B = F.live(box.L), W = { twd: 240, tws: 15 }; ok(B.at(1e9, W).st.bad, 'no position, no backup');
    B.gps({ lat: 37.82, lon: -122.45, sog: 6, cog: 280 }, 1e12); const b = B.at(1e9 + 2, W);
    ok(b.st.backup && b.st.side === 1 && b.wind[0].twd === 240 && !b.tide.length, 'wind 40 to port: port tack'); ok(B.at(1e9 + 30, W).st.bad && B.at(1e9 + 2).st.bad, 'old GPS, or no wind: no advice');
    L.gps({ lat: 37.9, lon: -122.45, sog: 6, cog: 280 }, 1e12 + 199500); ok(L.at(1e9 + 200, W).st.lat < 37.83 && !L.at(1e9 + 200, W).st.backup, 'the boat comes first');
    ok(/old|stopped/.test(L.at(1e9 + 230).st.bad || ''), 'stale after 30 s');
}
// 8b. The Forecasts card: ready only when every hour of the race is there and fresh
{
    const H = 3600, hrs = (a, b, skip) => { const o = []; for (let h = a; h <= b; h++) if (h !== skip) o.push(h * H); return o; }, all = hrs(100, 108), base = { now: 100.5 * H, from: 102.2 * H, to: 105.5 * H, tide: { run: 96 * H, t: all, fine: all }, wind: { got: 100 * H, t: all } };
    const f = o => F.forecasts({ ...base, ...o }, t => 'h' + t / H), T = o => f({ tide: { ...base.tide, ...o } })[0], W = o => f({ wind: { ...base.wind, ...o } })[1];
    ok(f({}).every(x => x.state === 'ok') && f({})[0].text === 'ready: NOAA run h96, 5 h old, covers h100 to h108', f({})[0].text);
    ok(T({ t: hrs(100, 108, 104) }).state === 'bad' && /1 HOUR MISSING, from h104/.test(T({ t: hrs(100, 108, 104) }).text), 'a hole in the race');
    ok(T({ t: hrs(100, 108, 101) }).state === 'ok', 'a hole before the start does not matter'); ok(/DOES NOT COVER/.test(T({ t: hrs(100, 105) }).text) && T({ t: hrs(100, 106) }).state === 'ok', 'to the hour after the finish');
    ok(/FINE GRID/.test(T({ fine: hrs(100, 104) }).text) && T({ fine: [] }).state === 'bad', 'the fine grid too');
    ok(/TOO OLD/.test(T({ run: 88 * H }).text) && T({ run: 89 * H }).state === 'ok', 'tide: 12 h'); ok(/TOO OLD/.test(W({ got: 94 * H }).text) && W({ got: 95 * H }).state === 'ok', 'wind: 6 h');
    ok(f({ tide: null })[0].text === 'NOT LOADED' && f({ wind: null })[1].text === 'NOT LOADED' && /14 h old/.test(f({ tide: { refused: 14 } })[0].text), 'nothing there'); ok(/TOO EARLY: .*h148/.test(f({ tide: { ends: 148 * H } })[0].text), 'a start past the end of the forecast');
    ok(f({ tide: null, tideBusy: true })[0].state === 'wait' && f({ tideBusy: true })[0].state === 'ok', 'loading; a refresh does not hide what is held');
    const g = F.windGrid({ t: [0, H], south: 37, west: -123, dlat: 1, dlon: 1, nx: 2, ny: 2, e: [[0, 0, 0, 0], [0, 0, 0, 0]], n: [[5, 5, 5, 5], [5, 5, 5, 5]] }); ok(g.covers(H) && !g.covers(2 * H), 'the wind forecast knows its hours');
}
// 9. Wiring: the page loads them in order, the worker loads the same files, nothing too new for the old iPads
{
    const html = readFileSync(new URL('../static/index.html', import.meta.url), 'utf8'), order = ['helm-targets', 'helm-logic', 'helm', 'nav-engine', 'nav-advice', 'nav-feed', 'race-view', 'app'].map(f => html.indexOf(`loadScript('js/${f}.js`));
    ok(order.every((x, i) => x > 0 && (!i || x > order[i - 1])), 'script order');
    ['nav-engine.js', 'nav-advice.js', 'nav-feed.js', 'nav-worker.js', 'race-view.js'].forEach(f => ok(!/\?\.[a-zA-Z([]|\?\?|\.at\(-|\.flat\(|replaceAll|\*\*/.test(src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), f + ' uses syntax older iPads lack'));
    ok(!/innerHTML/.test(src('race-view.js')), 'no innerHTML (P19)');
    // the slider: where the plan has us, and the tide of that minute
    const V = new Function('NavEngine', src('race-view.js') + '\n;return RaceView;')(E), legs = [{ path: [{ lat: 37.8, lon: -122.4, t: 1000 }, { lat: 37.81, lon: -122.4, t: 1600 }] }, { path: [{ lat: 37.81, lon: -122.4, t: 1600 }, { lat: 37.81, lon: -122.38, t: 2200 }] }];
    const g = V.along(legs, 1300), g2 = V.along(legs, 1900);
    ok(Math.abs(g.lat - 37.805) < 1e-9 && Math.abs(g.hdg) < 0.01 && Math.abs(g2.lon + 122.39) < 1e-9 && Math.abs(g2.hdg - 90) < 0.1, 'half way along each leg');
    ok(V.along(legs, 900) === null && V.along(legs, 2300) === null && V.along([], 1) === null, 'no boat before the start or after the finish');
    const lay = { t: [0, 3600], south: 37, west: -123, dlat: 1, dlon: 1, nx: 2, ny: 2, u: [[0, 1, 2, 3], [0, 3, 2, 1]], v: [[0, 0, 0, 0], [0, 4, 0, 0]] }, tm = V.tideMap(lay, 900);
    ok(tm.u[0][1] === 1.5 && tm.v[0][1] === 1 && tm.u[1][0] === 2 && tm.u[0][0] === 0 && tm.bounds.north === 38, 'the tide a quarter past the hour is a quarter of the way');
    ok(V.tideMap(lay, 3700) === null && V.tideMap(lay, -100) === null, 'no tide drawn past the forecast');
    // the start is San Francisco's time on a phone in any zone, summer and winter
    const zone = process.env.TZ, R = new Function(src('race-view.js') + '\n;return RaceView;')();
    ok(R.hourOf('2026-12-27T01:00') === Date.UTC(2026, 11, 27, 1) && [null, undefined, '', '01'].every(x => isNaN(R.hourOf(x))), 'a forecast that names no run has no run time, not the year 2000');
    ['America/Denver', 'Europe/Budapest', 'America/Los_Angeles'].forEach(z => {
        process.env.TZ = z;
        ok(R.at('2026-12-27T09:00') === Date.UTC(2026, 11, 27, 17) && R.at('2026-07-04T09:00') === Date.UTC(2026, 6, 4, 16), 'the start read on a phone in ' + z);
        ok(R.local(Date.UTC(2026, 11, 27, 8, 5)) === '2026-12-27T00:05', 'and shown there, midnight too: ' + R.local(Date.UTC(2026, 11, 27, 8, 5)));
    });
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    ok(R.tomorrow('2026-12-26T09:00', Date.UTC(2026, 11, 27, 6)) === '2026-12-27T09:00' && R.tomorrow('', Date.UTC(2026, 11, 26, 17)) === '2026-12-27T10:00', 'Tomorrow is San Francisco\'s');
    ok(isNaN(R.at('')), 'no time is no start');
}
console.log(bad ? `${bad} failed` : 'nav: all passed'); process.exit(bad ? 1 : 0);
