/**
 * Beating up the city front against the flood: how far out before tacking back? Typon's speeds and the cost of a tack, NOAA's tide of past
 * race days (each half hour of flood held), short tacks between the shore line (100 m off, and the closed areas) and a fixed distance outside it. From Fort Mason to the
 * bridge. node tools/city_front.mjs [folder of hour files]   (docs/navigator.md)
 */
import { createRequire } from 'module'; import { readFileSync, readdirSync } from 'fs';
const q = createRequire(import.meta.url), R = new URL('../static/', import.meta.url), J = f => JSON.parse(readFileSync(new URL(f, R)));
const E = q('../static/js/nav-engine.js'), F = q('../static/js/nav-feed.js'), b = {};
new Function('module', ['helm-targets', 'helm-logic'].map(f => readFileSync(new URL('js/' + f + '.js', R), 'utf8')).join('') + ';module.L=HelmLogic')(b);
const C = J('races/courses-bbs2026.json'), water = E.makeWater(J('races/bay_shore.json'), C.zones), polar = E.makePolar(b.L), KN = E.KN, W = -122.4745, FROM = -122.432;
const edges = new Map(), edge = lon => { const k = Math.round(lon * 2e4); if (!edges.has(k)) { let la = 37.82; while (!water.at(la, lon)) la -= 0.0001; edges.set(k, la); } return edges.get(k); }, out = p => (p.lat - edge(p.lon)) * 111320;
const tides = [];
for (const r of ['BBS2026-R1', 'BBS2026-R2', 'BBS2026-R3', 'BBS2026-R4', 'BBS2026-R5', 'BBS2026-R6', 'trk-2025-04-19', 'trk-2026-04-25']) {
    const f = F.tideFile(J(`races/tide/${r}.json`)), T = E.makeTide([f]);
    for (let t = f.t[0]; t < f.t[f.t.length - 1] - 1800; t += 1800) { const m = T.raw(edge(-122.455) + 900 / 111320, -122.455, t); if (m && m.e > 0.3) tides.push({ r, t, T: { raw: (la, lo) => T.raw(la, lo, t) }, e: m.e }); }      // that half hour's tide, held
}
// more tides: a folder of the app's own hour files (data/sfbofs_gg), for stronger floods than the race days had
if (process.argv[2]) for (const f of readdirSync(process.argv[2])) { const g = JSON.parse(readFileSync(process.argv[2] + '/' + f)), T = E.makeTide([F.tideGrids([{ t: 0, g }, { t: 3600, g }])]), T0 = { raw: (la, lo) => T.raw(la, lo, 60) }, m = T0.raw(edge(-122.455) + 900 / 111320, -122.455); if (m && m.e > 0.3) tides.push({ r: f, t: 0, T: T0, e: m.e }); }
function sail({ T, t: t0 }, twd, tws, D) {
    const g = polar.target(tws), v = polar.speed(g.up, tws) * KN, cost = E.tackCost(tws); let p = { lat: edge(FROM) + 20 / 111320, lon: FROM }, t = t0, s = 1, n = 0;      // s 1: out (starboard tack)
    while (p.lon > W && t < t0 + 9000) {
        const h = (twd + s * g.up) * Math.PI / 180, c = T.raw(p.lat, p.lon, t); if (!c) return null;
        const x = E.offset(p, Math.atan2(v * Math.sin(h) + c.e * KN, v * Math.cos(h) + c.n * KN) * 180 / Math.PI, 5 * Math.hypot(v * Math.sin(h) + c.e * KN, v * Math.cos(h) + c.n * KN)); t += 5;
        const o = out(x); if (s > 0 && o >= D || s < 0 && o <= 15) { s = -s; n++; t += cost; }
        p = o > 5 || s > 0 ? x : p;
    }
    // further out at the end is further to leeward in a south-west wind: the ground to windward still to make to one place off the tower
    const left = (37.8165 - p.lat) * 111320 * Math.cos(twd * Math.PI / 180);
    return p.lon <= W ? { min: (t - t0 + left / (g.vmgUp * KN)) / 60, n } : null;
}
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN, DS = [100, 200, 300, 400, 500, 600, 800, 1000, 1300];
console.log('tide against us, kn, by distance outside the shore line (off Crissy Field), mean of each group');
const groups = [[0.3, 0.8, 'weak'], [0.8, 1.5, 'middling'], [1.5, 9, 'strong']].map(([a, z, name]) => ({ name, T: tides.filter(x => x.e >= a && x.e < z) }));
groups.forEach(g => console.log(g.name.padEnd(9), g.T.length + ' times', [0, 100, 200, 300, 400, 600, 800, 1000, 1300].map(d => d + 'm ' + avg(g.T.map(x => { const c = x.T.raw(edge(-122.455) + (d + 10) / 111320, -122.455, x.t); return c ? c.e : NaN; }).filter(isFinite)).toFixed(1)).join('  ')));
for (const tws of [10, 16]) for (const twd of [245, 255, 265]) for (const g of groups) {
    const rows = DS.map(D => { const a = g.T.map(x => sail(x, twd, tws, D)).filter(Boolean); return a.length > g.T.length * 0.7 ? { D, min: avg(a.map(x => x.min)), n: avg(a.map(x => x.n)) } : null; }).filter(Boolean), best = rows.length && rows.reduce((a, x) => x.min < a.min ? x : a);
    if (!best) continue;
    console.log(`\n${tws} kn from ${twd}, ${g.name} flood: best ${best.D} m, ${best.min.toFixed(1)} min`); console.log('   ' + rows.map(x => `${x.D}m +${Math.round((x.min - best.min) * 60)}s (${Math.round(x.n)})`).join('  '));
}
