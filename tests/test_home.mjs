/** Home from Monterey: under sail while that makes 4 kn, else the engine. In winds made up so that the right answer is known. node tests/test_home.mjs */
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
const wind = (f, twd = 300) => { const w = (la, lo, t) => ({ twd, tws: f(la, lo, t) }); w.covers = () => true; return w; };
const clock = t => Math.round((t - t0) / 60) + 'm', steady = wind(() => 16);
{
    const c = D.courses.find(c => c.coast && c.coast.home), water = E.makeCoast(E.makeWater(shore, D.zones.concat(c.zones)), land, { ...c.coast, zones: c.zones }), flood = { ...bay, u: bay.u.map(a => a.map(x => -x)) };
    const S1 = D.courses.find(c => c.number === 'Spinnaker Cup'), down = E.makeCoast(E.makeWater(shore, D.zones), land, { ...S1.coast, zones: S1.zones });
    const go = (fc, layers = [flood]) => { const w = fc(c.start.lat, c.start.lon, t0), data = { water, polar, layers, fc }, st = { t: t0, lat: c.start.lat, lon: c.start.lon, twd: w.twd, tws: w.tws, forecast: true }, x = A.prestart({ st, marks: c.marks }, data); return { data, st, x, h: x.eta ? (x.eta - t0) / 3600 : 0, engine: x.legs ? A.stretches(x.legs[0].path) : [] }; };
    const breeze = go(steady), calm = go(wind(() => 2)), hole = go(wind(la => la > 36.9 && la < 37.2 ? 2 : 14)), run = m => m.reduce((a, x) => a + x.to - x.from, 0) / 3600;
    check('16 kn on the nose: under sail all the way, 14 to 20 h', breeze.h > 14 && breeze.h < 20 && !breeze.engine.length, breeze.x.why || breeze.h + ' ' + JSON.stringify(breeze.engine));
    check('2 kn: the engine all the way, 84 nm at 6.25 kn, no tacks', calm.engine.length === 1 && calm.h > 13 && calm.h < 15 && run(calm.engine) > calm.h - 0.2 && !calm.x.turns.length, calm.h + ' ' + JSON.stringify(calm.engine));
    check('a hole of 18 nm: the engine through it, once, and sails again after', hole.engine.length === 1 && run(hole.engine) > 2 && hole.x.legs[0].path.every(p => !p.motor || p.lat > 36.88 && p.lat < 37.23), JSON.stringify(hole.engine));
    for (const r of [breeze, calm, hole]) check('  off the land and the reefs, in through the Gate', r.x.legs[0].path.every((p, i, P) => !i || i > P.length - 2 || water.at(p.lat, p.lon) !== 2 && !water.land(p.lat, p.lon)) && r.x.legs[0].path.some(p => p.lon > -122.49 && p.lon < -122.47 && p.lat > 37.805));
    const k = A.inOrOut(breeze.st, breeze.x.legs, c.marks, breeze.data);
    check('headlands called in the order we meet them, no turn for Monterey', k.map(x => x.name).join() === 'Ano Nuevo,Pigeon Point,Pillar Point,Point San Pedro' && k.every((x, i) => !x.turn && !x.straight && (!i || x.t > k[i - 1].t)), JSON.stringify(k.map(x => x.name)));
    const words = r => JSON.stringify(A.brief({ title: 'x', start: 'X', from: 'f', wind: r.st, eta: r.x.eta, legs: r.x.legs, marks: c.marks, calls: [], why: r.x.say.why, clock, tideAt: E.makeTide(r.data.layers).raw, windAt: r.data.fc }));
    check('the words: engine, and the tide in the Gate', /Engine .*too little wind to sail at 4 kn/.test(words(hole)) && /In through the Gate about \d+m with 1.0 kn of tide behind us/.test(words(hole)) && !/Engine/.test(words(breeze)), words(hole));
    { const q = go(wind(la => la > 36.9 && la < 37.2 ? 2 : 14, 170)); check('with the wind behind: no spinnaker while the engine runs', q.engine.length && /hoist/.test(words(q)) && !/hoist (off|past|before) (Ano Nuevo|Santa Cruz)/.test(words(q)), words(q)); }
    check('no tide forecast for the Gate is said', /no tide forecast/.test(words(go(steady, []))));
    check('under engine all the way: 84 nm at 6.25 kn, and the words say so', Math.abs(breeze.x.legs[0].engine / 3600 - calm.h) < 0.3 && /Under engine all the way/.test(words(breeze)) && !/Under engine all the way/.test(words(calm)), breeze.x.legs[0].engine);
    // 27 May 2023, 11:01: we passed the Gate inside the closed area off the south tower
    const g = { lat: 37.814697, lon: -122.478188 }, r = E.solveLeg({ ...g, t: t0, side: 0 }, D.courses.find(c => c.number === 'Spinnaker Cup').marks[0], { water: down, polar, tide: E.makeTide([bay]), wind: steady }, { worth: 5 });
    check('inside a closed area: a way out of it, not "no route"', down.at(g.lat, g.lon) === 2 && r.ok && r.path.every(p => down.at(p.lat, p.lon) !== 2 || E.dist(p, g) < 500), r.why);
    // 25 May 2025, 6:38, past the harbor: no wind, and Point Pinos's mile in the way
    for (const [la, lo] of [[36.6313, -121.9025], [36.9, -122.2], [37.2, -122.5], [37.5, -122.6], [37.77, -122.56]]) {
        const r = E.solveLeg({ lat: la, lon: lo, t: t0, side: 0 }, c.marks[0], { water, polar, tide: E.makeTide([flood]), wind: wind(() => 2) }, { slow: true });
        check('no wind at ' + la + ': home under engine', r.ok && r.path.slice(1).every(p => p.motor) && (r.t - t0) * 6.25 / 3600 < 1.2 * E.dist({ lat: la, lon: lo }, c.marks[0]) / 1852 + 1, r.why || (r.t - t0) / 3600);
    }
    // 20 kn until the 6th hour, then a gale: an early start is not sent into it for being quick
    const gale = wind((la, lo, t) => t > t0 + 16 * 3600 ? 36 : 12); gale.covers = t => t < t0 + 60 * 3600;
    const L = A.leave(c.start, c.marks, [0, 6, 12].map(h => t0 + h * 3600), { water, polar, layers: [flood], fc: gale }), W = A.leaveWords(L, clock);
    check('when to leave: each start with its strongest wind', L.length === 3 && L[2].top === 36 && W.length === 4 && W.slice(1).every(s => /wind up to \d+ kn/.test(s)), JSON.stringify(W));
    check('all in a gale: no start is praised', /^Every start meets 36 kn/.test(A.leaveWords(L.slice(1), clock)[0]), A.leaveWords(L.slice(1), clock)[0]);
    gale.covers = t => t < t0 + 20 * 3600;
    check('a start that outlasts the forecast is left out', A.leave(c.start, c.marks, [0, 6, 12].map(h => t0 + h * 3600), { water, polar, layers: [flood], fc: gale }).length === 1);
}
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
