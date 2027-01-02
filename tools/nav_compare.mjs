/**
 * Does the navigator go where real boats went? For every leg of the past races: its route from our rounding of
 * the last mark, with only what was known then, beside our own track and those of the boats that rounded both
 * marks within 30 min of us. node tools/nav_compare.mjs, or ... gate [122.43] for
 * city, middle or north at the Golden Gate   (docs/navigator.md)
 *
 * Distance between two routes: how far apart they are across the leg, averaged along it. Yardsticks: how far
 * apart the real boats were, and the navigator's route mirrored to the other side of the leg (a route that is only
 * "somewhere about there" would score the same mirrored).
 */
import { createRequire } from 'module'; import { readFileSync } from 'fs';
const q = createRequire(import.meta.url), J = f => JSON.parse(readFileSync(new URL('../static/' + f, import.meta.url)));
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), F = q('../static/js/nav-feed.js');
const src = f => readFileSync(new URL('../static/js/' + f, import.meta.url), 'utf8'), box = {};
new Function('module', src('helm-targets.js') + src('helm-logic.js') + ';module.L=HelmLogic')(box);
const polar = E.makePolar(box.L), courses = J('races/courses-bbs2026.json'), water = E.makeWater(J('races/bay_shore.json'), courses.zones), doc = J('races/bbs2026.json');
const med = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; }, mean = a => a.reduce((s, x) => s + x, 0) / a.length;
// offset across the leg (m, + right) at each 5 % of the way
function shape(path, a, b) {
    const L = E.dist(a, b), brg = E.bearing(a, b), P = path.map(p => { const d = E.dist(a, p), r = E.wrap(E.bearing(a, p) - brg) * Math.PI / 180; return { x: d * Math.cos(r) / L, y: d * Math.sin(r) }; }), out = [];
    for (let k = 1; k < 20; k++) { const j = P.findIndex(p => p.x >= k / 20); if (j < 0) return null; const u = P[Math.max(0, j - 1)], v = P[j]; out.push(v.x > u.x ? u.y + (v.y - u.y) * (k / 20 - u.x) / (v.x - u.x) : v.y); }
    return out;
}
const gap = (x, y) => mean(x.map((v, i) => Math.abs(v - y[i])));
// Out through the Golden Gate and home again: city side, middle or north? Every boat's own passage in the races
// that have a tide file, and what the navigator makes of each choice from that boat's place and time.
if (process.argv[2] === 'gate') {
    const BR = -122.4783, W = { lat: 37.8165, lon: -122.505 }, IN = -(process.argv[3] || 122.45), gates = { city: 0, middle: 1, north: 2 }, name = l => l < 37.8178 ? 'city' : l < 37.8217 ? 'middle' : 'north';
    const races = ['trk-2025-04-19', 'trk-2026-04-25'].map(f => { const d = J(`races/${f}.json`); return [d.races[0], d.fields]; }).concat(doc.races.map(r => [r, doc.fields])), T = {};
    console.log('race        way   boats min    tide city/mid/north      boats went c/m/n   navigator c/m/n  seconds lost: c m n   boats at the best door');
    for (const [race, fields] of races) {
        const f = {}; fields.forEach((n, i) => { f[n] = i; });
        const feed = F.replay(race, fields, null), tide = E.makeTide([F.tideFile(J('races/tide/' + race.id + '.json'))]);
        for (const out of [true, false]) {
            const rows = [];
            const boats = race.boats.map(b => b.pts.map(r => ({ t: r[f.t], lat: r[f.lat], lon: r[f.lon] }))).concat(/^BBS/.test(race.id) ? J('races/' + race.id + '-fleet.json').vessels.map(v => v.pts.map(r => ({ t: r[0], lat: r[1], lon: r[2] }))) : []);
            for (const P of boats) for (let i = 1; i < P.length; i++) {
                const a = P[i - 1], b = P[i]; if (!(out ? a.lon > BR && b.lon <= BR : a.lon < BR && b.lon >= BR) || b.lat > 37.8256 || b.lat < 37.8135 || b.t - a.t > 240) continue;
                // where it came from, a mile back, and that it kept going a mile on
                let s = i; while (s > 0 && (out ? P[s].lon < IN : P[s].lon > W.lon) && b.t - P[s].t < 3600) s--; let e = i; while (e < P.length - 1 && (out ? P[e].lon > W.lon : P[e].lon < IN) && P[e].t - b.t < 3600) e++;
                if (Math.abs(P[s].lon - BR) < 0.02 || Math.abs(P[e].lon - BR) < 0.02 || (P[s].lon - BR) * (P[e].lon - BR) > 0) continue;
                const wt = Math.max(P[s].t, feed.start + 600), w = A.windTrend(feed.at(wt).wind, wt); if (!w || w.tws < 4 || !tide.raw(P[s].lat, P[s].lon, P[s].t)) continue;
                const env = { water, polar, tide, wind: E.makeWind({ twd: w.was || w.twd, mean: w.was || w.twd, tws: w.tws, lat: P[s].lat, lon: P[s].lon, t: P[s].t }) }, from = { ...P[s], side: 0 }, to = P[e];
                const d = A.doors(from, to, env); if (!d || d.lon !== BR) continue;
                const via = Object.fromEntries(Object.keys(gates).map(g => [g, d.loss[gates[g]]]));
                rows.push({ was: name((a.lat + b.lat) / 2), ok: via[name((a.lat + b.lat) / 2)] < 20, nav: Object.keys(gates).find(g => !via[g]), via, tide: d.tide, at: (b.t - feed.start) / 60 }); break;
            }
            if (!rows.length) continue;
            const cnt = key => Object.keys(gates).map(g => rows.filter(r => r[key] === g).length).join('/'), k = out ? 'out ' : 'home';
            console.log(race.id.replace('BBS2026-', '').padEnd(15), k, String(rows.length).padStart(3), rows.length ? med(rows.map(r => r.at)).toFixed(0).padStart(5) : '', ' ', [0, 1, 2].map(i => med(rows.map(r => r.tide[i] ?? NaN).filter(Number.isFinite)).toFixed(1).padStart(5)).join(' '), '  ', cnt('was').padStart(10), cnt('nav').padStart(16), '     ', Object.keys(gates).map(g => med(rows.map(r => r.via[g]).filter(Number.isFinite)).toFixed(0).padStart(6)).join(' '), ` ${rows.filter(r => r.ok).length} of ${rows.length}`);
        }
    }
    console.log('best or within 20 s of it: the door a boat used cost it nothing by our reckoning');
    console.log('tide at the bridge in knots, + with the boat'); process.exit(0);
}
const sum = { us: [], mir: [], any: [], anyMir: [], fleet: [], usFleet: [], side: 0, n: 0, sideF: 0, nF: 0 };
console.log('leg                                    nm   us   nearest boat   typical boat   us to boats   mirrored(us)  side: nav/us/boats');
for (const c of courses.courses.filter(c => c.race)) {
    const race = doc.races.find(r => r.id === c.race), fd = F.replay(race, doc.fields, J('races/' + c.race + '-fleet.json')), data = { water, polar, layers: [F.tideFile(J('races/tide/' + c.race + '.json'))] };
    const at = A.progress(fd.track, c.marks, 0, fd.start).at, fl = J('races/' + c.race + '-fleet.json').vessels.map(v => ({ name: v.name, pts: v.pts.map(r => ({ t: r[0], lat: r[1], lon: r[2] })) }));
    for (let i = 0; i < at.length; i++) {
        const a = i ? c.marks[i - 1] : c.start, b = c.marks[i], t0 = i ? at[i - 1] : fd.start; let L = E.dist(a, b);
        if (L < 1500) continue;                                     // too short to have a side
        // the look a little after the rounding, once settled; the first with a position
        let r = null, t = t0 + 90; for (; !r?.legs && t < t0 + 400; t += 30) { const inp = fd.at(t); inp.marks = c.marks.slice(i); if (!inp.st.bad) r = A.look(inp, data, A.create()); }
        if (!r?.legs) { console.log(c.race, b.name, 'no route'); continue; }
        const own = fd.track.filter(p => p.t >= t0 && p.t <= at[i]), nav = shape(own.filter(p => p.t < r.t).concat(r.legs[0].path), a, b), us = shape(own, a, b);
        if (!nav || !us) { console.log(c.race, b.name, 'no shape'); continue; }
        const boats = [];
        for (const v of fl) {
            const near = (m, from, to, d) => { let k = -1, best = d; v.pts.forEach((p, j) => { if (p.t >= from && p.t <= to && E.dist(p, m) < best) { best = E.dist(p, m); k = j; } }); return k; };
            const j = near(a, t0 - 1800, t0 + 1800, i ? 400 : 900); if (j < 0) continue;
            const k = near(b, v.pts[j].t + 300, at[i] + 2400, 400); if (k < 0 || k - j < 8) continue;
            const pts = v.pts.slice(j, k + 1); if (pts.some((p, m) => m && p.t - pts[m - 1].t > 400)) continue;      // a gap hides the shape
            const s = shape(pts, a, b); if (s) boats.push(s);
        }
        const mir = nav.map(x => -x), D = s => boats.map(x => gap(s, x)), pair = []; boats.forEach((x, m) => boats.slice(m + 1).forEach(y => pair.push(gap(x, y))));
        const sd = s => { const m = mean(s); return Math.abs(m) < L * 0.02 ? '-' : m > 0 ? 'R' : 'L'; }, n = sd(nav), u = sd(us), R = boats.filter(x => sd(x) === 'R').length, Lf = boats.filter(x => sd(x) === 'L').length;
        sum.us.push(gap(nav, us)); sum.mir.push(gap(mir, us)); if (n !== '-' && u !== '-') { sum.n++; sum.side += n === u; }
        if (boats.length > 2) { sum.any.push(Math.min(...D(nav))); sum.anyMir.push(Math.min(...D(mir))); sum.fleet.push(med(pair)); sum.usFleet.push(med(D(us))); (sum.nav ||= []).push(med(D(nav))); if (n !== '-' && R !== Lf) { sum.nF++; sum.sideF += n === (R > Lf ? 'R' : 'L'); } }
        const f = (x, w) => (Number.isFinite(x) ? x.toFixed(0) : '-').padStart(w);
        console.log((c.race.slice(-2) + ' ' + (i ? a.name : 'Start') + ' > ' + b.name).slice(0, 37).padEnd(38), (L / 1852).toFixed(1), f(gap(nav, us), 5), f(Math.min(...D(nav)), 9), f(med(D(nav)), 14), f(med(D(us)), 14), f(gap(mir, us), 13), `     ${n} / ${u} / ${Lf}L ${R}R of ${boats.length}`);
    }
}
const m = a => mean(a).toFixed(0);
console.log(`\nmean of ${sum.us.length} legs, metres: navigator to us ${m(sum.us)} (mirrored ${m(sum.mir)}); of ${sum.any.length} legs with 3+ other boats: navigator to nearest boat ${m(sum.any)} (mirrored ${m(sum.anyMir)}), to a typical boat ${m(sum.nav)}; us to a typical boat ${m(sum.usFleet)}; boat to boat ${m(sum.fleet)}`);
console.log(`same side as us on ${sum.side} of ${sum.n} legs; as most boats on ${sum.sideF} of ${sum.nF}`);
