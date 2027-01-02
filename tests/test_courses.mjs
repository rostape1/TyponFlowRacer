/**
 * The event's own course list (static/races/courses-bbs2026.json, tools/bbs_courses.py). Run: node tests/test_courses.mjs
 * No network. docs/navigator.md
 */
import { createRequire } from 'module'; import { readFileSync } from 'fs';
const q = createRequire(import.meta.url), J = f => JSON.parse(readFileSync(new URL('../static/' + f, import.meta.url)));
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), src = f => readFileSync(new URL('../static/js/' + f, import.meta.url), 'utf8');
const box = {}; new Function('module', src('helm-targets.js') + src('helm-logic.js') + ';module.L=HelmLogic')(box);
const courses = J('races/courses-bbs2026.json'), polar = E.makePolar(box.L), water = E.makeWater(J('races/bay_shore.json'), courses.zones), none = () => ({ e: 0, n: 0 }), still = { at: none, raw: none }, blow = (twd, tws) => () => ({ twd, tws });
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('  FAIL: ' + m); } }, near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m}: ${a} not within ${tol} of ${b}`);
// the event's own list: every mark and start in open water, every course can be sailed, the windward ones in any wind
{
    const list = courses.courses.filter(c => /^\d/.test(c.number)); ok(list.length === 58 && new Set(list.map(c => c.number)).size === 58, '58 numbered courses');
    const e = { water, tide: still, wind: blow(260, 14), polar }, legs = {};
    for (const c0 of list) {
        const c = A.place(c0, 260); let p = c.start;
        ok(c.nm > 3 && c.nm < 40 && c.marks[c.marks.length - 1].finish, 'course ' + c.number + ' has a length and a finish');
        c.marks.forEach(k => { ok(water.at(k.lat, k.lon) === 0, `course ${c.number}: ${k.name} is not in open water`); legs[[p.lat, p.lon, k.lat, k.lon].join()] = [c.number, p, k]; p = k; });
    }
    // each different leg once: the courses share them
    for (const [n, a, b] of Object.values(legs)) { const r = E.solveLeg({ lat: a.lat, lon: a.lon, t: 0, side: 0 }, b, e, { worth: 45, coarse: 1.4 }); ok(r.ok, `course ${n}, to ${b.name}: ${r.why}`); }
    const w = list.find(c => c.number === '30'), n = A.place(w, 0); near(n.marks[0].lat - w.start.lat, 1.25 / 60, 0.0005, 'a northerly puts the windward mark north'); near(E.dist(n.start, n.marks[1]), 0.3 * 1852, 5, 'and the gate below it');
    ok(A.place(list.find(c => c.number === '62'), 0).marks[0].lat === 37.8125, 'a fixed course does not move');
}
console.log(bad ? bad + ' failed' : 'courses: all passed');
process.exit(bad ? 1 : 0);
