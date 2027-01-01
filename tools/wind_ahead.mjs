/** Which guess of the wind ahead is best? At every 5 min of the eight races, from what was known then, guess the wind Typon met 15 to
 *  120 min later where she then was, and compare with her log (over the ground). The forecast is NOAA's HRRR as it stood 2 h before the
 *  start (tools/wind_hindcast.json, written by tools/wind_hindcast.py). node tools/wind_ahead.mjs   docs/navigator.md */
import { createRequire } from 'module'; import { readFileSync } from 'fs';
const q = createRequire(import.meta.url), J = f => JSON.parse(readFileSync(new URL('../' + f, import.meta.url)));
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), F = q('../static/js/nav-feed.js'), H = process.env.HIND ? JSON.parse(readFileSync(process.env.HIND)) : J('tools/wind_hindcast.json');
const bbs = J('static/races/bbs2026.json'), ids = Object.keys(H), GUESS = { 'as now': {}, 'swings back': { mean: 1 }, 'app: swings back + forecast': { mean: 1, fc: 1 }, 'forecast alone': { raw: 1 }, 'gap to the forecast halves in 40 min': { fade: 40 } };
const rows = [], M = [15, 30, 60, 90, 120];
for (const id of ids) {
    const B = bbs.races.find(r => r.id === id), d = B ? { races: [B], fields: bbs.fields } : J('static/races/' + id + '.json');
    const feed = F.replay(d.races[0], d.fields, null), tide = E.makeTide([F.tideFile(J('static/races/tide/' + id + '.json'))]), fc = F.windGrid(H[id]), T = feed.track;
    const near = t => T.reduce((m, p) => Math.abs(p.t - t) < Math.abs(m.t - t) ? p : m, T[0]), all = [];
    for (let t = feed.start; t < feed.finish; t += 600) all.push(...feed.at(Math.min(t + 600, feed.finish)).wind.filter(w => w.t > t && w.t <= t + 600));
    const at = (t, a, b) => { const W = all.filter(w => w.t > t + a && w.t <= t + b); if (W.length < 3) return null; const p = near(t), m = { twd: A.meanDir(W.map(w => w.twd)).dir, tws: A.median(W.map(w => w.tws)) }; return { ...E.overWater(m, tide.at(p.lat, p.lon, t), -1), lat: p.lat, lon: p.lon }; };
    for (let t = feed.start + 1400; t < feed.finish - 900; t += 300) {
        const now = at(t, -180, 0), was = at(t, -1380, -180); if (!now || !was) continue;
        for (const m of M) {
            const x = at(t + m * 60, -90, 90); if (!x || x.tws < 5) continue;
            const r = { id, m, real: E.wrap(x.twd - now.twd), said: E.wrap(fc(x.lat, x.lon, t + m * 60).twd - fc(now.lat, now.lon, t).twd) };
            for (const [k, g] of Object.entries(GUESS)) {
                const here = fc(now.lat, now.lon, t), there = fc(x.lat, x.lon, t + m * 60), left = 0.5 ** (m / g.fade);
                const w = g.raw ? there : g.fade ? { twd: there.twd + E.wrap(now.twd - here.twd) * left, tws: there.tws * (1 + (E.clip(now.tws / Math.max(here.tws, 2), 0.5, 2) - 1) * left) }
                    : E.makeWind({ ...now, t, mean: g.mean ? was.twd : null, fc: g.fc ? fc : null })(x.lat, x.lon, t + m * 60);
                r[k] = [Math.abs(E.wrap(w.twd - x.twd)), Math.abs(w.tws - x.tws)];
            }
            rows.push(r);
        }
    }
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
console.log('mean miss, degrees / knots; minutes ahead: ' + M.join(', '));
for (const k of Object.keys(GUESS)) console.log(k.padEnd(36), M.map(m => { const R = rows.filter(r => r.m === m); return mean(R.map(r => r[k][0])).toFixed(1).padStart(5) + '/' + mean(R.map(r => r[k][1])).toFixed(1); }).join('  '));
console.log('median miss'); for (const k of Object.keys(GUESS)) console.log(k.padEnd(36), M.map(m => A.median(rows.filter(r => r.m === m).map(r => r[k][0])).toFixed(1).padStart(5)).join('  '));
