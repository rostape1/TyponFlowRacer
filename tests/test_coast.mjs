/** The Spinnaker Cup: a route down the coast that stays off it, and calls for in or out that are true. node tests/test_coast.mjs
 *  The wind here is made up so that the right answer is known: a lee close to the land, or none. */
import { createRequire } from 'module';
import { readFileSync } from 'fs';
const require = createRequire(import.meta.url), S = new URL('../static/', import.meta.url).pathname;
const E = require(S + 'js/nav-engine.js'), A = require(S + 'js/nav-advice.js'), F = require(S + 'js/nav-feed.js'), J = f => JSON.parse(readFileSync(S + f));
const box = {}; new Function('module', ['helm-targets', 'helm-logic'].map(f => readFileSync(S + 'js/' + f + '.js', 'utf8')).join('') + ';module.L=HelmLogic')(box);
const C5 = 6; let bad = 0; const check = (name, ok, more) => { if (!ok) bad++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok || more === undefined ? '' : ': ' + more)); };
const D = J('races/courses-bbs2026.json'), shore = J('races/bay_shore.json'), land = J('data/land_mask.json'), polar = E.makePolar(box.L), t0 = Date.UTC(2027, 4, 22, 18) / 1000;
const bayOnly = E.makeWater(shore, D.zones);
// no current down the coast; the Bay's, an ebb of 1 kn to the west
const bay = { t: [0, 1, 2].map(h => t0 + h * 86400 - 3600), south: 37.6, west: -122.78, dlat: 0.04, dlon: 0.04, nx: 18, ny: 14, u: [0, 1, 2].map(() => new Float32Array(252).fill(-1)), v: [0, 1, 2].map(() => new Float32Array(252).fill(0.01)) };
const dry = E.makeWater(land, [], 0), coastLon = lat => { let lon = -123; while (!dry.land(lat, lon) && lon < -121.8) lon += 0.005; return lon; };
const edge = {}; for (let k = 3640; k <= 3790; k++) edge[k] = coastLon(k / 100);
const off = (lat, lon) => ((edge[Math.round(lat * 100)] || -122.5) - lon) * 111195 * Math.cos(lat * Math.PI / 180) / 1852;      // nm from the land to the east
const wind = f => { const w = (la, lo, t) => ({ twd: 300, tws: f(la, lo, t) }); w.covers = () => true; return w; };
const race = (number, fc) => {
    const c = D.courses.find(c => c.number === number), water = E.makeCoast(E.makeWater(shore, D.zones.concat(c.zones)), land, { ...c.coast, zones: c.zones }), data = { water, polar, layers: [bay], fc }, w = fc(c.start.lat, c.start.lon, t0);
    const st = { t: t0, lat: c.start.lat, lon: c.start.lon, twd: w.twd, tws: w.tws, forecast: true }, x = A.prestart({ st, marks: c.marks }, data);
    return { c, data, st, x, calls: number === 'Spinnaker Cup' ? A.inOrOut(st, x.legs, c.marks, data) : [] };
};
const clock = t => Math.round((t - t0) / 60) + 'm', steady = wind(() => 16), lee = wind((la, lo) => la > 37.45 ? 16 : Math.max(4, Math.min(16, 4 + 2.4 * (off(la, lo) - 2))));

console.log('1. both courses, steady 16 kn');
const one = race('Spinnaker Cup', steady), two = race('Spinnaker Cup 2', steady);
for (const r of [one, two]) {
    const h = (r.x.eta - t0) / 3600, P = []; r.x.legs.forEach(l => l.path.forEach((b, i) => { if (!i) return; const a = l.path[i - 1]; for (let k = 0; k < 20; k++) P.push({ lat: a.lat + (b.lat - a.lat) * k / 20, lon: a.lon + (b.lon - a.lon) * k / 20 }); }));
    check(r.c.title + ': 84 to 87 nm in 9 to 13 h', r.x.eta && h > 9 && h < 13, r.x.why || h);
    const sea = P.filter(p => p.lat < 37.65 && E.dist(p, r.c.marks.at(-1)) > 4000), clear = Math.min(...sea.map(p => { let d = 9; for (let b = 0; b < 360; b += 15) for (let m = 200; m < 3000; m += 200) { const q = E.offset(p, b, m); if (r.data.water.land(q.lat, q.lon)) d = Math.min(d, m / 1852); } return d; }));
    check('  never nearer the land than 0.9 nm', clear > 0.9, clear.toFixed(2));
    for (const [n, la, lo, nm] of [['the reef off Pillar Point, buoy 1S', 37.4645, -122.4697, 0.4], ['Pigeon Point', 37.1819, -122.3935, 1.4], ['Ano Nuevo Island', 37.1091, -122.3383, 1.4], ['Mile Rock', 37.7928, -122.5103, 0.05]])
        check('  outside ' + n, Math.min(...P.map(p => E.dist(p, { lat: la, lon: lo }))) / 1852 > nm, Math.min(...P.map(p => E.dist(p, { lat: la, lon: lo }))) / 1852);
    check('  and to seaward of Mile Rock, not behind it', !P.some(p => p.lat < 37.7925 && p.lat > 37.785 && p.lon > -122.5115));
}
check('course 2 leaves buoy R8 to port', (() => { const a = two.x.legs[0].path.at(-1), b = two.x.legs[1].path[1]; return E.dist(a, two.c.marks[0]) < 50 && b.lat < a.lat; })());

console.log('2. in or out: a lee close to the land below Pillar Point');
// the real one of 3 Jan 2027: a lee below the Santa Cruz mountains only, so in to Ano Nuevo, out round it, and a turn
const hole = race('Spinnaker Cup', wind((la, lo) => la > 37.08 ? 16 : Math.max(3, Math.min(16, 3 + 1.3 * (off(la, lo) - 2)))));
const wet = race('Spinnaker Cup', lee), at = (r, n) => r.calls.find(k => k.name === n);
check('steady wind: nobody gains by going further out', one.calls.every(k => !k.far || k.far.loss > 60), JSON.stringify(one.calls.map(k => [k.name, k.far && k.far.loss])));
check('with a lee the route stays further out at Pigeon Point', at(wet, 'Pigeon Point').off > at(one, 'Pigeon Point').off + 1.5, at(wet, 'Pigeon Point').off + ' against ' + at(one, 'Pigeon Point').off);
check('and says what going in costs: less wind there, and minutes', at(wet, 'Pigeon Point').near && at(wet, 'Pigeon Point').near.loss > 60 && at(wet, 'Pigeon Point').near.tws < at(wet, 'Pigeon Point').tws, JSON.stringify(at(wet, 'Pigeon Point')));
check('a beach in the way: no "closer in" at all', at(one, 'Pigeon Point').near === null && at(one, 'Pigeon Point').far);
const turnL = hole.calls.find(k => k.turn || k.name === 'Santa Cruz'), turnS = one.calls.find(k => k.turn || k.name === 'Santa Cruz');
check('and turns for Monterey further off Santa Cruz', turnL.turn === true && turnL.off > turnS.off + 0.5, turnL.turn + ' ' + turnL.off + ' against ' + turnS.off);
// the same by another road: our route sailed 3 nm further in, by hand, is slower in the lee
check('its route beats one kept by force close to the land all the way', (() => { const k = at(wet, 'Ano Nuevo'); return !k.near || k.near.loss > 0; })());

console.log('3. in the race, off Pillar Point');
{
    const p = { lat: 37.45, lon: -122.60 }, T = t0 + 4 * 3600, hist = []; for (let i = -1500; i <= 0; i += 10) hist.push({ t: T + i, twd: 300, tws: 16 });
    const inp = { st: { t: T, ...p, side: -1, sog: 7, cog: 160 }, wind: hist, tide: [], boats: [], own: [], marks: one.c.marks }, r = A.look(inp, wet.data, A.create());
    check('a route from where we are', r.legs && r.eta > T, r.why || JSON.stringify(r.say));
    for (const [la, lo] of [[37.45, -122.6], [37.2, -122.55]]) { const x = A.look({ ...inp, st: { ...inp.st, lat: la, lon: lo } }, one.data, A.create()); check('no word about the Gate from ' + la, x.legs && !x.doors, JSON.stringify(x.doors)); }
    // south of the Bay's tide the calls on deck go on: no current known there is not a fault
    for (const [la, lo] of [[37.45, -122.6], [36.9, -122.2]]) {
        const V = A.create(); let x; for (let s = 0; s <= 60; s += 10) x = A.look({ ...inp, st: { ...inp.st, t: T + s, lat: la, lon: lo, bad: '' }, wind: hist.concat([{ t: T + s, twd: 300, tws: 16 }]) }, one.data, V);
        check('from ' + la + ' a call, not a fault', x.say.kind !== 'none' && x.say.main && !/tide|current/i.test(x.say.sub), JSON.stringify(x.say));
        check('  and its reasons hold no broken numbers', !/NaN|null|undefined/.test(JSON.stringify(x.say.why)), JSON.stringify(x.say.why));
    }
    { const x = A.look({ ...inp, st: { ...inp.st, lat: 37.7, lon: -122.6, bad: '' } }, { ...one.data, layers: [] }, A.create()); check('in the Bay\'s waters a missing tide is still a fault', /No tide forecast/.test(x.say.sub), JSON.stringify(x.say)); }
    // the turn for Monterey is called until it is made, and not after
    {
        const P = hole.x.legs[0].path, from = s => { const i = P.findIndex(p => p.t >= turnL.t + s), q = P[i]; return A.inOrOut({ ...inp.st, ...q, twd: 300, tws: 10 }, [{ t: P.at(-1).t, path: P.slice(i) }], one.c.marks, hole.data).filter(k => k.turn); };
        const k = from(-1200);
        check('20 min before the turn it is still called, with no price for a choice now past', k.length === 1 && !k[0].near && !k[0].far && Math.abs(k[0].t - turnL.t) < 300, JSON.stringify(k));
        check('and 15 min after it is not', from(900).length === 0);
    }
    // inside the mile we keep: the way on, and out of it
    for (const [la, nm] of [[37.60, 0.5], [37.35, 0.8], [37.25, 0.5], [37.0, 0.8], [37.18, 1.25], [37.11, 1.25]]) {
        const lon = la === 37.18 ? -122.3935 - nm / 47.9 : la === 37.11 ? -122.3383 - nm / 47.9 : edge[Math.round(la * 100)] - nm / 47.9, r = E.solveLeg({ lat: la, lon, t: t0, side: 0 }, one.c.marks[0], { water: one.data.water, polar, tide: E.makeTide([bay]), wind: steady }, { worth: 5 });
        check('a way from ' + nm + ' nm off at ' + la, r.ok && r.path.every(p => !one.data.water.land(p.lat, p.lon)), r.why);
    }
    check('none from the rocks at Ano Nuevo Island', one.data.water.at(37.1091, -122.3383) === 2);
    // the other way shown beside the route is never a quicker one, and a route stitched from two searches runs on without a jump
    for (const d of [one.data, wet.data]) for (const [la, lo] of [[37.4, -122.6], [36.87, -122.13]]) {
        const x = A.look({ ...inp, st: { ...inp.st, lat: la, lon: lo } }, d, A.create()), P = x.legs[0].path;
        check('from ' + la + ': no "faster" other way', !x.alt || x.alt.loss > -C5, x.alt && x.alt.says);
        check('  time and place run on', P.every((p, i) => !i || p.t > P[i - 1].t && E.dist(p, P[i - 1]) / (p.t - P[i - 1].t) < 9) && Math.abs(P.at(-1).t - x.eta) < 2);
    }
    const k = r.legs ? A.inOrOut(inp.st, r.legs, one.c.marks, wet.data) : [];
    check('only headlands still ahead are called, in order', k.length >= 2 && k[0].name === 'Pigeon Point' && k.every((x, i) => x.t > T && (!i || x.t > k[i - 1].t)), k.map(x => x.name).join());
}
{
    // in the lee, 2 to 4 kn of wind: short steps once never got out of it, and the finish came out an hour late
    const e = { water: wet.data.water, polar, tide: E.makeTide([bay]), wind: lee };
    for (const [la, lo] of [[37.2, -122.5], [36.95, -122.2], [36.8, -122.0], [36.68, -121.97]]) {
        const T = [undefined, 0.7].map(coarse => E.solveLeg({ lat: la, lon: lo, t: t0, side: 0 }, one.c.marks[0], e, { worth: 5, coarse }).t - t0);
        check('from ' + la + ', ' + lo + ': the same time in fine steps, within 2%', Math.abs(T[0] / T[1] - 1) < 0.02, T.map(x => Math.round(x / 60)).join(' and ') + ' min');
    }
}
{
    // the Bay's tide missing where the route sails is said all the same
    const r = E.solveLeg({ ...one.c.start, t: t0, side: 0 }, one.c.marks[0], { water: one.data.water, polar, tide: E.makeTide([]), wind: steady }, { worth: 5 });
    check('no Bay tide at all: it is missed from the start to Pacifica, no further', r.noTide > 0.1 && r.noTide < 0.35, r.noTide);
}
console.log('4. the words');
{
    const say = (r, fc) => A.brief({ title: 'x', start: 'X', from: 'f', wind: r.st, eta: r.x.eta, legs: r.x.legs, marks: r.c.marks, calls: r.calls, why: [], clock, tideAt: () => null, windAt: fc }), of = b => JSON.stringify(b);
    const low = of(say(one, steady)), some = of(say(one, wind(() => 26))), gale = of(say(one, wind((la) => la > 37.2 ? 18 : 33)));
    check('16 kn: a hoist, and no warning', /hoist/.test(low) && !/ripped|down by/.test(low), low);
    check('26 kn: it stays up, with the warning', /hoist/.test(some) && /ripped near 25/.test(some) && !/down by/.test(some));
    check('33 kn later: down before it, while it is still possible', /Spinnaker down by|Too much wind for the spinnaker/.test(gale), gale);
    check('33 kn from the start: no hoist at all', (g => /Too much wind/.test(g) && !/hoist/.test(g))(of(say(one, wind(() => 33)))));
    check('no current south of Pacifica: said once, and no fault', one.x.legs.every(l => !l.noTide) && (low.match(/Pacifica/g) || []).length === 1 && !/no tide forecast/i.test(low), low);
    check('in or out is said once, before the legs', say(one, steady).filter(s => s[0] === 'In or out').length === 1);
    const now = one.calls.map(k => ({ ...k }));
    check('a new forecast that changes nothing is not news', A.changed({ eta: one.x.eta, calls: one.calls }, { eta: one.x.eta + 60, calls: now }) === null);
    now[1].off += 3; check('one that moves us out is', /^New forecast: .*nm off/.test(A.changed({ eta: one.x.eta, calls: one.calls }, { eta: one.x.eta, calls: now })));
}
{
    // the big letters: nothing to turn for, so the call; a turn due keeps its own
    const R = new Function('NavAdvice', 'NavEngine', 'NavFeed', readFileSync(S + 'js/race-view.js', 'utf8') + ';return RaceView')(A, E, F), k = hole.calls.filter(k => k.turn), me = { calls: { key: 1, kite: 'Spinnaker down by 4:10 PM' }, _callsNow: () => k, _clock: clock, _coast: () => ({}) }, say = s => R.prototype._coastSay.call(me, t0, s);
    const hold = say({ kind: 'hold', main: 'HOLD', sub: 'next gybe in 343 min', why: [] });
    check('HOLD for hours gives way to the turn and the spinnaker', /^Turn at/.test(hold.main) && /Santa Cruz · Spinnaker down by/.test(hold.sub) && hold.why[0] === 'Next gybe in 343 min', JSON.stringify(hold));
    // a plan the evening before: with the slider at any time of the race its headlands are on the map; in the race calls not renewed for 30 min are gone
    const T0 = t0 - 12 * 3600, v = (now, at) => ({ _t: () => now, _isPre: t => t < t0, _startT: () => t0, course: { number: 'x' }, calls: { at, key: 'x,' + t0, calls: [{ t: t0 + 7200 }, { t: t0 + 14400 }] } }), n = (me, t) => R.prototype._callsNow.call(me, t).length;
    check('calls of a plan show at the start and along the slider', n(v(T0, T0), t0) === 2 && n(v(T0, T0), t0 + 9000) === 1);
    check('in the race they go when they are 30 min old', n(v(t0 + 3600, t0 + 3000), t0 + 3600) === 2 && n(v(t0 + 3600, t0 + 1000), t0 + 3600) === 0);
    check('GYBE NOW does not', say({ kind: 'tack', main: 'GYBE NOW', sub: 'x', why: [] }).main === 'GYBE NOW');
}
console.log('5. the other courses do not feel any of it');
{
    const c = D.courses.find(c => c.number === 'Lightship'), w = { water: bayOnly, polar, layers: [bay], fc: steady }, st = { t: t0, lat: c.start.lat, lon: c.start.lon, twd: 300, tws: 16, forecast: true }, x = A.prestart({ st, marks: c.marks }, w);
    check('no calls for in or out on the way to the Lightship', x.legs && A.inOrOut(st, x.legs, c.marks, w).length === 0);
}
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
