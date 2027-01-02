/**
 * How fast are the navigator's routes? Every leg of the races that have a tide file, sailed by one model of Typon
 * (ORC polar as the router uses it, the wind logged minute by minute, NOAA's tide) four ways:
 *   says   does what the Race tab says, each minute, from only what was known then (tacks on TACK NOW or at 0:00)
 *   lay    tacks only on the laylines and at the shore
 *   ours   Typon's own track, at the model's speed: her route, not her boat handling
 *   best   the route with the whole wind and tide known in advance: a bound no boat can count on
 * SAYS=1 only the first and third (for tuning); LATER=900 starts each leg that many s later in its wind
 * and tide (the last leg earlier: the wind log ends at the finish), to check settings on starts they were not tuned on.
 * node tools/nav_bench.mjs [settings, e.g. GAIN_S=30 HALF_S=600] ; TIDE_EARLY=1200 runs the real tide that many s
 * ahead of the forecast, untold. RACE=R3 for one race. Uses every core. docs/navigator.md
 */
import { createRequire } from 'module'; import { readFileSync } from 'fs'; import { Worker, isMainThread, workerData, parentPort } from 'worker_threads'; import { cpus } from 'os';
const q = createRequire(import.meta.url), J = f => JSON.parse(readFileSync(new URL('../static/' + f, import.meta.url)));
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), F = q('../static/js/nav-feed.js');
const src = f => readFileSync(new URL('../static/js/' + f, import.meta.url), 'utf8'), box = {}; new Function('module', src('helm-targets.js') + src('helm-logic.js') + ';module.L=HelmLogic')(box);
const med = a => { a = [...a].sort((x, y) => x - y); return a[a.length >> 1]; }, KN = E.KN, EARLY = +(process.env.TIDE_EARLY || 0);
const courses = J('races/courses-bbs2026.json');
const FIELD_K = +(process.env.FIELD || 0);
let L0; const setup = () => L0 ||= { polar: E.makePolar(box.L), water: E.makeWater(J('races/bay_shore.json'), courses.zones), bbs: J('races/bbs2026.json') };

function race(id) {
    const { bbs } = setup(), B = bbs.races.find(r => r.id === id), d = B ? { races: [B], fields: bbs.fields } : J('races/' + id + '.json');
    return { feed: F.replay(d.races[0], d.fields, B ? J('races/' + id + '-fleet.json') : null), layers: [F.tideFile(J('races/tide/' + id + '.json'))] };
}
const HIND = J('../tools/wind_hindcast.json'), fcOf = id => F.windGrid(HIND[id]);
export function legsOf(id) { const out = legs(id); if (out.length) out.at(-1).last = true; return out; }
function legs(id) {
    const c = courses.courses.find(c => c.race === id), { feed } = race(id), T = feed.track, out = [];
    if (c) { const at = A.progress(T, c.marks, 0, feed.start).at; at.forEach((t, i) => { const a = i ? c.marks[i - 1] : c.start, t0 = i ? at[i - 1] : feed.start; if (E.dist(a, c.marks[i]) > 1200) out.push({ id, from: i ? a.name : 'Start', mark: c.marks[i], t0, t1: t }); }); return out; }
    // a tracker's ocean race: out from the start, and home, as far as the shoreline and the tide reach
    const W = -122.60, i = T.findIndex(p => p.lon < W), j = T.length - 1 - [...T].reverse().findIndex(p => p.lon < W);
    if (i > 0) out.push({ id, from: 'Start', mark: { ...T[i], name: 'sea' }, t0: feed.start, t1: T[i].t }, { id, from: 'sea', mark: { ...T.at(-1), name: 'Finish' }, t0: T[j].t, t1: T.at(-1).t });
    return out;
}
function run(leg) {
    const L = +(process.env.LATER || 0), later = leg.last ? -L : L, was = leg; leg = { ...leg, t0: leg.t0 + later, t1: leg.t1 + later };
    const { polar, water } = setup(), { feed, layers } = race(leg.id), truth = E.makeTide(layers, { shiftS: EARLY }), known = E.makeTide(layers), mark = leg.mark;
    // the wind as logged, a minute's mean, every 30 s, over the leg and the hour after it
    const all = feed.at(feed.finish + 1e6), logs = []; for (let t = feed.start; t < feed.finish; t += 600) logs.push(...feed.at(Math.min(t + 600, feed.finish)).wind.filter(w => w.t > t && w.t <= t + 600));
    const W = []; for (let t = leg.t0 - 60; t < Math.max(leg.t1 + 3600, leg.t0 + 7200); t += 30) { const n = logs.filter(w => Math.abs(w.t - t) <= 60); if (n.length) W.push({ t, twd: A.meanDir(n.map(w => w.twd)).dir, tws: med(n.map(w => w.tws)) }); }
    // the log is the wind over the water where Typon was; over the ground it is the same for the model boat, wherever that is
    const near = t => { let a = 0, b = feed.track.length - 1; while (a < b) { const m = a + b >> 1; feed.track[m].t < t ? a = m + 1 : b = m; } return feed.track[a]; };
    const there = (w, p, t) => { const q = near(w.t); return { t: w.t, ...E.overWater(E.overWater(w, truth.at(q.lat, q.lon, w.t), -1), truth.at(p.lat, p.lon, t), 1) }; };
    const logged = t => { let k = Math.max(0, Math.min(W.length - 1, Math.round((t - W[0].t) / 30))); while (k && W[k].t > t) k--; return W[k]; }, field = process.env.FIELD && fcOf(leg.id), wind = (p, t) => { const w = there(logged(t), p, t); if (field) { const q = near(t), a = field(q.lat, q.lon, t), b = field(p.lat, p.lon, t); w.twd = E.norm(w.twd + FIELD_K * E.wrap(b.twd - a.twd)); w.tws *= E.clip(1 + FIELD_K * (b.tws / Math.max(a.tws, 2) - 1), 0.6, 1.6); } return w; };
    const tide = (p, t) => truth.at(p.lat, p.lon, t) || { e: 0, n: 0 }, own = feed.track.filter(p => p.t >= was.t0 && p.t <= was.t1), p0 = own.find(p => p.side) || own[0], start = { lat: own[0].lat, lon: own[0].lon, t: leg.t0, side: p0.side };
    const world = { water, polar, tide: { at: (a, b, t) => truth.at(a, b, t) }, wind: (a, b, t) => wind({ lat: a, lon: b }, t) };
    const step = (b, side, twa, w, dt) => { const h = (w.twd + side * twa) * Math.PI / 180, v = polar.speed(twa, w.tws), c = tide(b, b.t); return { lat: b.lat + (v * Math.cos(h) + c.n) * KN * dt / 111320, lon: b.lon + (v * Math.sin(h) + c.e) * KN * dt / (111320 * Math.cos(b.lat * Math.PI / 180)), t: b.t + dt, side }; };
    const DT = 10, away = t => (t - leg.t0) / 60;
    function sail(mode) {
        const voice = A.create(), data = { water, polar, layers, fc: process.env.FC ? fcOf(leg.id, was.t0 - leg.t0) : null }, seen = [], path = []; let b = { ...start }, res = null, at = -1e9, stay = -1e9, inShut = 0, tacks = 0;
        for (let n = 0; E.dist(b, mark) > 50; n++) {
            if (b.t > leg.t0 + 2.5 * (leg.t1 - leg.t0)) return { min: NaN, tacks, path };
            const w = wind(b, b.t), c = tide(b, b.t), brg = E.bearing(b, mark), up = Math.abs(E.wrap(brg - w.twd)) < 90, tg = polar.target(w.tws), f = E.fetchTo(brg, w, c, polar);
            let side = b.side || 1, twa = null; if (n % 3 === 0) seen.push({ t: b.t, lat: b.lat, lon: b.lon, ...c, side }); path.push(b);
            if (mode === 'says' && E.dist(b, mark) > 300) {
                if (b.t - at >= 60) {
                    const i = feed.at(b.t); at = b.t; res = A.look({ st: { t: b.t, lat: b.lat, lon: b.lon, side, bad: null }, tide: seen.filter(s => s.t > b.t - 3600), wind: (i.wind.length > 12 ? i.wind : W.filter(x => x.t <= b.t).concat(b.t > W.at(-1).t + 30 ? [{ ...W.at(-1), t: b.t }] : [])).map(x => { const k = path.length - 1 - Math.round((b.t - x.t) / DT); return there(x, path[Math.max(0, k)], x.t); }), own: path.filter(p => p.t > b.t - 600), boats: i.boats, marks: [mark] }, data, voice);
                }
                const s = res.say; if (process.env.TRACE && at === b.t) console.log(((b.t - leg.t0) / 60).toFixed(1), 'side', side, Math.round(E.dist(b, mark)) + ' m', 'twd', Math.round(w.twd), 'mark', Math.round(E.wrap(brg - w.twd)), '|', s.kind, s.main, s.sub, '| gain', res.tack && res.tack.gains.map(Math.round).join(), '| turns', (res.turns || []).slice(0, 3).map(u => Math.round(u.t - b.t) + u.why).join(' '), res.why || '');
                if (s.kind === 'tack' || s.kind === 'count' && b.t >= s.at - DT / 2) { side = -side; at = -1e9; }
                const seg = res.legs && (res.legs[0].path.find(p => p.t > b.t) || res.legs[0].path.at(-1)); if (seg && seg.side === side) twa = seg.twa;
            } else if (f && f.side !== side && f.twa >= tg.up && f.twa <= tg.down) side = f.side;
            if (f && f.side === side && f.twa >= tg.up && f.twa <= tg.down && (mode !== 'says' || E.dist(b, mark) < 600)) twa = f.twa;
            twa = twa || (up ? tg.up : tg.down);
            let nx = step(b, side, twa, w, DT);
            // closed water (land, its margin, a zone) ahead: turn, and stay turned 2 min; the last 250 m and the first are free, as in the router
            const shut = p => water.land(p.lat, p.lon) || water.at(p.lat, p.lon) && (water.at(p.lat, p.lon) === 2 || E.dist(p, mark) > 250 && E.dist(p, start) > 250);
            if (b.t < stay && side !== b.side) { side = b.side; nx = step(b, side, up ? tg.up : tg.down, w, DT); }
            if (shut(nx) && !shut(b)) {
                // a crew bears away along it if that clears the next 2 min, and otherwise takes the way that stays clear longest
                const clear = ([d, a]) => { let p = b, n = 0; while (n < 12 && !shut(p = step(p, d, a, w, DT))) n++; return n; }, now = twa;
                const ways = [[side, now + 10], [side, now + 20], [side, now + 35], [-side, up ? tg.up : tg.down], [-side, 95], [side, 95], [side, tg.down], [-side, tg.down], [side, tg.up]].filter(x => x[1] <= tg.down + 0.1).map(x => [x, clear(x)]);
                const top = ways.reduce((m, x) => x[1] > m[1] ? x : m, [null, 0]);
                if (top[0]) { if (top[0][0] !== side) stay = b.t + 120; side = top[0][0]; nx = step(b, side, top[0][1], w, DT); }
            }
            if (water.at(b.lat, b.lon) && E.dist(b, mark) > 250 && E.dist(b, start) > 250) inShut += DT / 60;
            if (side !== b.side) { tacks++; nx.t += E.tackCost(w.tws, !up); at = -1e9; }
            b = nx;
        }
        return { min: away(b.t), tacks, path, inShut };
    }
    // our own track at the model's speed: each stretch at the best she could do that way, tacks charged
    function ours() {
        let t = leg.t0, p = own[0], tacks = 0;
        // off the wind the side comes from her heel and flickers as she rolls: a new side counts once she has kept it a minute
        const held = own.filter((x, i) => !i || x.side !== own[i - 1].side).filter((x, i, a) => x.side && (i + 1 < a.length ? a[i + 1].t : own.at(-1).t) - x.t >= 60), sideAt = at => { let q = 0; for (const x of held) if (x.t <= at) q = x.side; return q; };
        for (const x of own.filter((_, i) => i % 6 === 5).concat(mark)) {
            const d = E.dist(p, x); if (d < 5) continue; const w = wind(p, t), c = tide(p, t), brg = E.bearing(p, x), tg = polar.target(w.tws), f = E.fetchTo(brg, w, c, polar), al = c.e * Math.sin(brg * Math.PI / 180) + c.n * Math.cos(brg * Math.PI / 180);
            let v = f && f.twa >= tg.up && f.twa <= tg.down ? f.sog : 0;
            if (!v) { const a = Math.abs(E.wrap(brg - w.twd)) * Math.PI / 180; v = al + (a < Math.PI / 2 ? tg.vmgUp / Math.cos(Math.min(a, 1)) : tg.vmgDown / -Math.cos(Math.max(a, 2.1))); }
            t += d / (Math.max(v, 0.5) * KN); if (p.t && x.t && sideAt(x.t) && sideAt(p.t) && sideAt(x.t) !== sideAt(p.t)) { t += E.tackCost(w.tws, Math.abs(E.wrap(brg - w.twd)) > 90); tacks++; } p = x;
        }
        return { min: away(t), tacks, inShut: own.filter(p => water.at(p.lat, p.lon) && E.dist(p, mark) > 250 && E.dist(p, start) > 250).length / own.length * (leg.t1 - leg.t0) / 60 };
    }
    if (process.env.SAYS) { const s = sail('says'), o = ours(); return { leg: leg.id + ' ' + leg.from + ' > ' + mark.name, says: s, ours: o, lay: o, best: o.min, sailed: away(leg.t1) }; }
    const bests = [0.7, 1, 1.4].map(k => E.solveLeg(start, mark, world, { coarse: k })).filter(r => r.ok).map(r => away(r.t));
    return { leg: leg.id.replace('BBS2026-', '') + ' ' + leg.from + ' > ' + mark.name, says: sail('says'), lay: sail('lay'), ours: ours(), best: Math.min(...bests), sailed: away(leg.t1) };
}
if (process.env.TRACE) { for (const l of legsOf(process.env.RACE).filter(l => (l.from + l.mark.name).includes(process.env.TRACE))) { const r = run(l); console.log(r.leg, r.says.min, r.lay.min); } }
else if (!isMainThread) { Object.assign(A.C, workerData.set); parentPort.on('message', l => { let r; try { r = run(l); } catch (e) { r = { leg: l.id + ' ' + l.from, error: e.stack }; } for (const k of ['says', 'lay']) if (r[k]) delete r[k].path; parentPort.postMessage(r); }); }
else {
    const set = Object.fromEntries(process.argv.slice(2).filter(a => a.includes('=')).map(a => { const [k, v] = a.split('='); if (!(k in A.C)) throw new Error('no setting ' + k); return [k, +v]; }));
    const todo = ['BBS2026-R1', 'BBS2026-R2', 'BBS2026-R3', 'BBS2026-R4', 'BBS2026-R5', 'BBS2026-R6', 'trk-2025-04-19', 'trk-2026-04-25'].filter(r => !process.env.RACE || r.endsWith(process.env.RACE)).flatMap(legsOf).sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0)), out = [], n = todo.length;
    await new Promise(done => { for (let i = 0; i < Math.min(cpus().length, n); i++) { const w = new Worker(new URL(import.meta.url), { workerData: { set } }), next = () => todo.length ? w.postMessage(todo.shift()) : w.terminate(); w.on('message', r => { out.push(r); next(); if (out.length === n) done(); }); next(); } });
    out.sort((a, b) => a.leg < b.leg ? -1 : 1); const f = x => (Number.isFinite(x) ? x.toFixed(1) : '-').padStart(6), good = out.filter(r => !r.error && Number.isFinite(r.says.min) && Number.isFinite(r.lay.min));
    if (!process.env.QUIET) { console.log('minutes                                          says(tacks)    lay(tacks)   ours(tacks)   best  sailed   min in closed water: says lay ours'); for (const r of out) console.log(r.error ? r.leg + ' ' + r.error : r.leg.slice(0, 46).padEnd(47) + ['says', 'lay', 'ours'].map(k => f(r[k].min) + ` (${r[k].tacks})`.padEnd(7)).join(' ') + f(r.best) + ' ' + f(r.sailed) + '     ' + ['says', 'lay', 'ours'].map(k => f(r[k].inShut)).join('')); }
    const sum = k => good.reduce((s, r) => s + (k === 'best' ? r.best : r[k].min), 0), win = (k, m) => good.filter(r => r.says.min <= r[k].min + m).length;
    console.log(JSON.stringify(set), `${good.length}/${n} legs, min: says ${sum('says').toFixed(1)}, lay ${sum('lay').toFixed(1)}, ours ${sum('ours').toFixed(1)}, best ${sum('best').toFixed(1)} | says no slower (within 15 s) than ours ${win('ours', 0.25)}, than lay ${win('lay', 0.25)} | over best, median ${med(good.map(r => (r.says.min / r.best - 1) * 100)).toFixed(1)} %`);
}
