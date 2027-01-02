/**
 * Is what the plan says true? Real courses on the wind and tide of real race days, and every claim in the words worked out again here from the
 * route and the tide, not with brief()'s own code. 2 Jan 2027: the first one the owner read said "the hard part: 1.7 kn of tide behind us".
 * node tests/test_brief.mjs: a sample that takes in every kind of course. ALL=1/4 ... ALL=4/4: all of them, in four parts. SAY=1 prints them, to be read.
 */
import { createRequire } from 'module'; import { readFileSync, existsSync } from 'fs';
const q = createRequire(import.meta.url), R = new URL('../static/', import.meta.url), J = f => JSON.parse(readFileSync(new URL(f, R))), box = {};
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), F = q('../static/js/nav-feed.js');
new Function('module', ['helm-targets', 'helm-logic'].map(f => readFileSync(new URL('js/' + f + '.js', R), 'utf8')).join('') + ';module.L=HelmLogic')(box);
const C = J('races/courses-bbs2026.json'), water = E.makeWater(J('races/bay_shore.json'), C.zones), polar = E.makePolar(box.L), rad = Math.PI / 180, doc = J('races/bbs2026.json');
const hind = new URL('../tools/wind_hindcast.json', import.meta.url), H = existsSync(hind) ? JSON.parse(readFileSync(hind)) : null;
const list = C.courses.filter(c => !c.race), SAMPLE = ['Lightship', 'Duxship', '34', '19', '5', '39', '74', '30', '12', '67'], day = ['R1', 'R3', 'R5', 'R6', 'R2', 'R4'];
const [part, parts] = (process.env.ALL || '').split('/').map(Number), todo = [];
list.forEach((c, i) => { if (!part) { if (SAMPLE.includes(c.number)) todo.push([c, day[i % 6], 0]); } else if (i % parts === part - 1) { todo.push([c, day[i % 6], 0], [c, day[(i + 2) % 6], 1]); } });
let bad = 0, claims = 0, hoists = 0; const says = {};
for (const [c0, d, late] of todo) {
    const id = 'BBS2026-' + d, race = doc.races.find(r => r.id === id), file = J(`races/tide/${id}.json`), t = race.start / 1000 + late * 1800, fc = H && F.windGrid(H[id]);
    const w = fc ? fc(c0.start.lat, c0.start.lon, t) : { twd: 245, tws: 11 }, c = A.place(c0, w.twd), layers = [F.tideFile(file)], tide = E.makeTide(layers).raw;
    const x = A.prestart({ st: { t, lat: c.start.lat, lon: c.start.lon, twd: w.twd, tws: w.tws, forecast: true }, marks: c.marks }, { water, polar, layers, fc });
    if (!x.legs) { console.log(c.number, d, 'no route:', x.why); continue; }
    const clock = u => Math.round((u - t) / 60) + 'm', B = A.brief({ title: 'Course ' + c.number, start: 'X', from: 'f', wind: w, eta: x.eta, late: x.why, legs: x.legs, marks: c.marks, why: x.say.why, clock, tideAt: tide, windAt: fc });
    const where = `${c.number} ${d}+${late}`, ok = (v, what) => { claims++; if (!v) { bad++; console.log('  FAIL', where, what); } };
    if (process.env.SAY) { console.log('\n==== ' + where + ' ' + Math.round(w.twd) + '/' + Math.round(w.tws)); B.forEach(s => console.log('# ' + s[0] + '\n  ' + s[1].join(' '))); }
    // the leg walked in steps of 20 s: where, and the tide toward the mark there
    const walk = (P, k) => { const o = []; for (let i = 1, u = P[0].t + 10; u < P.at(-1).t; u += 20) { while (P[i].t < u) i++; const a = P[i - 1], b = P[i], f = (u - a.t) / (b.t - a.t), p = { t: u, lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon), twa: Math.abs(b.twa) }, z = tide(p.lat, p.lon, u), h = E.bearing(p, k) * rad; p.v = z ? z.e * Math.sin(h) + z.n * Math.cos(h) : null; o.push(p); } return o; };
    const avg = o => { const g = o.filter(p => p.v != null); return g.length >= 0.9 * o.length && g.length ? g.reduce((s, p) => s + p.v, 0) / g.length : null; }, near = (a, b, e) => Math.abs(a - b) <= e, all = JSON.stringify(B);
    ok(!/undefined|NaN|null|Infinity|1DR|\d+m\d/.test(all), 'broken words: ' + all.match(/.{30}(undefined|NaN|null|Infinity|1DR).{10}/));
    const S = B.slice(B.findIndex(s => s[0] === 'The hard part') + 1), W = x.legs.map((l, i) => walk(l.path, c.marks[i])), M = W.map(avg);
    let up = false, wasUp = false;
    x.legs.forEach((l, i) => {
        const k = c.marks[i], T = S[i][1].join(' '), at = where + ' to ' + k.name + ': ', o = W[i], turns = l.path.filter((p, j) => j && l.path[j - 1].side && p.side !== l.path[j - 1].side).length, tw = o.reduce((s, p) => s + p.twa, 0) / (o.length || 1), cl = S[i][0].split(', ').pop();
        ok(cl === clock(l.t), at + 'time ' + cl);
        if (/^Just round it/.test(T)) { ok(E.dist(l.path[0], k) < 560, at + 'not a short hop'); return; }
        // tide: the number and the way
        const half = o.length >> 1, a = avg(o.slice(0, half)), b = avg(o.slice(half)), first = T.match(/^.*? (?:with|for) .*?(?<!St)\.(?= |$)/)[0], num = [...first.matchAll(/([\d.]+) kn(?: of tide)?( behind us| against us)?/g)].map(z => [+z[1], z[2]]);
        if (M[i] == null) ok(/no tide forecast for part/.test(first) && !num.length, at + 'a tide where the forecast does not reach: ' + first);
        else if (/at first/.test(first)) { const v = [a, b], z = /^.*almost no tide at first/.test(first) ? [null, num[0]] : [num[0], num[1] || null]; z.forEach((n, j) => ok(n ? near(n[0], Math.abs(v[j]), 0.2) && (!n[1] || (n[1] === ' behind us') === v[j] > 0) : Math.abs(v[j]) < 0.35, at + `halves ${a} ${b}: ` + first)); }
        else if (/almost no tide/.test(first)) ok(Math.abs(M[i]) < 0.35, at + M[i] + ' ' + first);
        else ok(num.length === 1 && near(num[0][0], Math.abs(M[i]), 0.15) && (num[0][1] === ' behind us') === M[i] > 0, at + M[i] + ' ' + first);
        ok(near(+first.match(/for (\d+) min/)[1], (l.t - l.path[0].t) / 60, 0.6), at + 'minutes');
        // the point of sail
        const run = /spinnaker up|hoist/i.test(first), beat = /beat/.test(first);
        ok(!run || tw > 115, at + 'spinnaker at ' + tw); ok(!beat || tw < 85, at + 'a beat at ' + tw); ok(run || beat || tw > 45 && tw < 150, at + 'a reach at ' + tw);
        if (/^Spinnaker down/.test(first)) ok(up, at + 'down, but it was not up'); if (/keep the spinnaker/.test(first)) ok(up, at + 'kept, but it was not up'); wasUp = up; up = run;
        const turnT = l.path.filter((p, j) => j && j < l.path.length - 1 && p.side && l.path[j + 1].side !== p.side).map(p => p.t);
        // the hoist: wind over the port side puts the spinnaker to starboard. From the way she moves through the water and the wind there
        const hs = T.match(/(port|starboard) hoist/i); ok(!!hs === (run && !wasUp), at + 'a hoist said, or left out');
        if (hs) { const from = l.path.find(p => E.dist(p, l.path[0]) >= 150) || l.path.at(-1), early = l.path.findIndex((p, j) => j && l.path[j - 1].side && p.side !== l.path[j - 1].side && E.dist(l.path[j - 1], l.path[0]) < 150), t1 = l.path[Math.max(0, early - 1)].t, pts = o.filter(p => p.t > t1 && p.t < t1 + 240 && !turnT.some(u => u > t1 && p.t > u)), a = pts[0], b = pts.at(-1);
            if (pts.length > 2 && a !== b) { const z = tide(a.lat, a.lon, a.t) || { e: 0, n: 0 }, h = E.bearing(a, b) * rad, v = E.dist(a, b) / (b.t - a.t) / E.KN, course = Math.atan2(v * Math.sin(h) - z.e, v * Math.cos(h) - z.n) / rad, wd = fc ? fc(a.lat, a.lon, a.t).twd : w.twd, off = E.wrap(wd - course); if (Math.abs(off) < 168) { hoists++; ok((off < 0) === /starboard/i.test(hs[1]), at + hs[0] + ', wind ' + Math.round(off) + ' off the bow'); } } }
        // turns
        if (/, no (tacks|gybes)/.test(first)) ok(!turns, at + turns + ' turns, says none'); else { const m = T.match(/Then (\d+) more/), says2 = /(Tack|Gybe) back/.test(T) ? 2 : m ? 1 + +m[1] : 1; ok(says2 === turns, at + turns + ' turns, says ' + says2); }
        // the Gate
        const g = l.path.findIndex((p, j) => j && (l.path[j - 1].lon + 122.4783) * (p.lon + 122.4783) < 0), G = T.match(/Through the Gate (on the city side|in the middle|on the north side)/);
        if (G) { ok(E.dist(k, l.path[0]) > 0 && (g > 0 || l.path.some(p => p.lon === -122.4783)), at + 'says Gate'); const p = o.reduce((z, y) => Math.abs(y.lon + 122.4783) < Math.abs(z.lon + 122.4783) ? y : z); ok(p.lat < 37.8185 ? G[1] !== 'on the north side' : p.lat > 37.8215 ? G[1] !== 'on the city side' : true, at + p.lat + G[1]); } else ok(g < 0, at + 'goes through the Gate and does not say so');
        // the straight line: over water, and worse by that much
        const L = (T + (B[1][1][0].includes('to ' + A.plainName(k) + ': ' + Math.round((l.t - l.path[0].t) / 60) + ' min') ? ' ' + B[1][1].join(' ') : '')).match(/(?:straight line has|tide there is|looks shorter: it has) ([\d.]+) kn/);
        if (L) { const n = 60, st = Array.from({ length: n + 1 }, (_, j) => ({ t: l.path[0].t + (l.t - l.path[0].t) * j / n, lat: l.path[0].lat + (k.lat - l.path[0].lat) * j / n, lon: l.path[0].lon + (k.lon - l.path[0].lon) * j / n, twa: 0 })), v = avg(walk(st, k)); ok(!st.some(p => water.land(p.lat, p.lon)), at + 'the straight line is over land'); ok(v != null && near(M[i] - v, +L[1], 0.15), at + `line ${v}, ours ${M[i]}, says ${L[1]}`); ok(!/helps most/.test(T) || M[i] > 0.2, at + 'helps, at ' + M[i]); }
        const N = T.match(/next best way costs about (\d+) (min|seconds)/); if (N) ok(l.other && near(l.other.path.at(-1).t - l.t, +N[1] * (N[2] === 'min' ? 60 : 1), 31), at + 'the other way: ' + N[0]); if (N && l.other) ok(E.dist(l.other.path.at(-1), k) < 250, at + 'the other way does not get to the mark');
        const m = T.match(/tide sets (\S+) at ([\d.]+) kn/); if (m) { const z = tide(k.lat, k.lon, l.t); ok(near(Math.hypot(z.e, z.n), +m[2], 0.06), at + m[0]); }
        if (/shadow of/.test(T)) { const I = T.match(/shadow of ([A-Z]\w+(?: Island)?)/)[1], Q = { Alcatraz: [37.8267, -122.423], 'Angel Island': [37.853, -122.419], 'Treasure Island': [37.827, -122.372] }[I]; ok(o.filter(p => E.dist(p, { lat: Q[0], lon: Q[1] }) < 1750).length >= 11, at + 'shadow of ' + I + ' but not near it'); }
    });
    // the hard part has a reason, and nothing that helps is called hard
    const P = B[1][1].join(' '), name = P.match(/^The (?:beat|run|reach) to (.+?): (\d+) min/), foul = M.map((v, i) => E.dist(x.legs[i].path[0], c.marks[i]) < 560 ? 0 : Math.max(0, -(v || 0)));
    if (c.marks.length > 1) {
        if (/^(No leg stands out|We cannot say)/.test(P)) { ok(/^We cannot/.test(P) === M.some((v, i) => v == null && E.dist(x.legs[i].path[0], c.marks[i]) >= 560), 'blind: ' + P); ok(foul.every((v, i) => v < 0.35 || x.legs[i].t - x.legs[i].path[0].t < 0.13 * (x.legs.at(-1).t - t)), 'says no leg stands out, but tide against: ' + foul.map(v => v.toFixed(1))); }
        else { const i = x.legs.findIndex((l, j) => A.plainName(c.marks[j]) === name[1] && Math.abs((l.t - l.path[0].t) / 60 - name[2]) < 0.6); ok(i >= 0, 'which leg? ' + P);
            if (i >= 0) { ok(foul[i] >= 0.25 || /only \d+ kn|shadow|one to get right|hardly move|side matters/.test(P), 'hard for no reason: ' + P); ok(M[i] == null || M[i] < 0.25 || !/keeps out of the strongest|much the same/.test(P), 'hard while the tide helps: ' + P);
                if (/much the same/.test(P)) { let w = 0; for (const p of W[i]) { const u = W[i].filter(z => z.t >= p.t && z.t < p.t + 600); if (u.length >= 28) w = Math.max(w, -(avg(u) ?? 0)); } ok(w < foul[i] + 0.45, 'not the same all the way, ' + w + ': ' + P); }
                const z = P.match(/(?:worst of it|strongest) .* about (\d+)m, ([\d.]+) kn against/); if (z) { const u = W[i].filter(p => Math.abs(p.t - t - z[1] * 60) < 300), v = avg(u); ok(v != null && near(-v, +z[2], 0.3), `worst: ${v} ${z[0]}`); } } }
    }
    // the one line for the top bar: a leg by its numbers on the map, and the same tide as worked out here
    { const z = B.short.match(/^Hard leg: (\w+) to (\w+), ()([\d.]+) kn foul tide$/); ok(B.short && B.short.length < 46, 'short: ' + B.short); if (/^Hard/.test(B.short)) ok(!/^(No leg|We cannot)/.test(P), 'short says hard, the long one does not: ' + B.short);
        if (z) { const i = z[2] === 'finish' ? c.marks.length - 1 : z[2] - 1; ok(z[1] === (i ? String(i) : 'start') && (near(+z[4], foul[i], 0.15) || [0, 1].some(h => { const q = W[i], m = q.length >> 1; return near(+z[4], -avg(h ? q.slice(m) : q.slice(0, m)), 0.2) && +z[4] >= foul[i]; })), B.short + ', here ' + foul[i]); } }
    // half the tide hours missing: no number from the part that came (what the owner saw while the page was loading)
    const half = (la, lo, u) => u < t + (x.legs.at(-1).t - t) * 0.5 ? tide(la, lo, u) : null, B2 = A.brief({ title: 'x', start: 'X', wind: w, eta: x.eta, late: '', legs: x.legs, marks: c.marks, why: [], clock, tideAt: half });
    x.legs.forEach((l, i) => { const n = W[i].filter(p => p.v != null && p.t < t + (x.legs.at(-1).t - t) * 0.5).length / (W[i].length || 1), T = B2[B2.findIndex(s => s[0] === 'The hard part') + 1 + i][1][0]; if (n < 0.85 && !/^Just/.test(T)) ok(/no tide forecast for part/.test(T), 'a tide from ' + Math.round(n * 100) + ' % of the leg: ' + T); });
    B.forEach(s => s[1].forEach(z => { const k = z.replace(/[\d.]+/g, '#'); says[k] = (says[k] || 0) + 1; }));
}
console.log(bad ? bad + ' of ' + claims + ' claims failed' : `brief: ${claims} claims in ${todo.length} plans hold, ${hoists} hoists`);
process.exitCode = bad ? 1 : 0;
