// The race navigator over the six September races. docs/navigator.md
//   node tools/nav_backtest.mjs          what it would have said, minute by minute, from only what was known then
//   node tools/nav_backtest.mjs sim      the same boat sailed two ways round each course: by the navigator, and by laylines only
import { createRequire } from 'module'; import { readFileSync } from 'fs';
const q = createRequire(import.meta.url), J = f => JSON.parse(readFileSync(new URL('../static/' + f, import.meta.url)));
const E = q('../static/js/nav-engine.js'), A = q('../static/js/nav-advice.js'), F = q('../static/js/nav-feed.js');
const box = {}; new Function('module', readFileSync(new URL('../static/js/helm-targets.js', import.meta.url), 'utf8') + readFileSync(new URL('../static/js/helm-logic.js', import.meta.url), 'utf8') + ';module.L=HelmLogic')(box);
const polar = E.makePolar(box.L), doc = J('races/bbs2026.json'), courses = J('races/courses-bbs2026.json');
const water = E.makeWater(J('races/bay_shore.json'), courses.zones);
const sim = process.argv[2] === 'sim', only = process.argv[3] || (!sim && process.argv[2]);
const pad = (s, n) => String(s).padEnd(n);
const GAIN = +(process.env.GAIN || 15);
let totA = 0, totB = 0;

for (const c of courses.courses.filter(c => c.race)) {
    if (only && only !== c.race) continue;
    const race = doc.races.find(r => r.id === c.race), feed = F.replay(race, doc.fields, J(`races/${c.race}-fleet.json`)), layers = [F.tideFile(J(`races/tide/${c.race}.json`))];
    const data = { water, polar, layers };
    if (sim) {
        // the real water: the forecast 30 min early (what Saturday measured), which neither boat is told; the wind Typon measured then
        const truth = E.makeTide(layers, { shiftS: 1800 }), tideKnown = E.makeTide(layers);
        const windAt = t => { const w = feed.at(t).wind; return A.windTrend(w, t); };
        const sail = nav => {
            let b = { ...c.start, t: feed.start, side: -1 }, n = 0, tacks = 0, w = windAt(b.t + 120), seen = [], legT = b.t;
            const legs = [];
            for (const mark of c.marks) {
                let plan = null, planT = -1e9, lastTurn = -1e9;
                while (E.dist(b, mark) > 40) {
                    if (++n > 3000) { if (process.env.DEBUG) console.log('stuck', nav, mark.name, b, E.dist(b, mark), plan?.ok, plan?.why); return null; }
                    if (n % 4 === 0) w = windAt(b.t) || w;
                    const cur = truth.at(b.lat, b.lon, b.t) || { e: 0, n: 0 }, tg = polar.target(w.tws), brg = E.bearing(b, mark), fetch = E.fetchTo(brg, w, cur, polar);
                    seen.push({ t: b.t, lat: b.lat, lon: b.lon, ...cur, side: b.side });
                    let side = b.side, twa, up = Math.abs(E.wrap(brg - w.twd)) < 90;
                    const straight = fetch && fetch.twa <= tg.down;
                    if (nav) {
                        if (b.t - planT >= 60) {
                            planT = b.t;
                            const timing = A.tideTiming(seen, tideKnown, b.t);
                            const e = { water, polar, tide: E.makeTide(layers, timing), wind: E.makeWind({ ...w, mean: process.env.HALF === '0' ? null : w.was, half: +process.env.HALF || undefined, lat: b.lat, lon: b.lon, t: b.t }) };
                            plan = E.solveLeg(b, mark, e);
                            // turn only for a clear gain over carrying on, as the advice does
                            const first = plan.ok && plan.path[1];
                            if (first && first.side !== b.side) { const keep = E.solveLeg(b, mark, e, { hold: 120 }); if (keep.ok && keep.t - plan.t < GAIN) plan = keep; }
                        }
                        const seg = plan?.ok && (plan.path.find(p => p.t > b.t) || plan.path.at(-1));
                        if (seg) { if (seg.side !== side && b.t - lastTurn > 90) side = seg.side; twa = seg.side === side ? seg.twa : up ? tg.up : tg.down; }
                        if (fetch && fetch.side === side && E.dist(b, mark) < 500) twa = fetch.twa;
                    } else {
                        // stay on this tack until the mark can be laid on the other, or the shore stops us
                        if (straight) { side = fetch.side; twa = fetch.twa; }
                    }
                    twa = twa || (up ? tg.up : tg.down);
                    const go = s => { const h = (w.twd + s * twa) * Math.PI / 180, v = polar.speed(twa, w.tws), o = (v * Math.sin(h) + cur.e) * E.KN, m = (v * Math.cos(h) + cur.n) * E.KN; return { lat: b.lat + m * 15 / 111320, lon: b.lon + o * 15 / (111320 * Math.cos(b.lat * Math.PI / 180)) }; };
                    let nx = go(side);
                    // the shore: turn rather than sail into the margin, or deeper into it
                    if (water.at(nx.lat, nx.lon)) { const other = go(-side); if (!water.at(other.lat, other.lon) || water.land(nx.lat, nx.lon) && !water.land(other.lat, other.lon)) { side = -side; nx = other; } }
                    if (side !== b.side) { tacks++; lastTurn = b.t; b = { ...b, t: b.t + E.tackCost(w.tws, !up) }; }
                    b = { ...nx, t: b.t + 15, side };
                    if (E.dist(b, mark) < 60) break;
                }
                legs.push(((b.t - legT) / 60).toFixed(1)); legT = b.t;
            }
            return { min: (b.t - feed.start) / 60, tacks, legs: legs.join(' ') };
        };
        const a = sail(true), b = sail(false);
        if (a && b) { totA += a.min; totB += b.min; }
        console.log(c.race, 'navigator', a ? `${a.min.toFixed(1)} min, ${a.tacks} tacks (${a.legs})` : 'did not finish', '| laylines only', b ? `${b.min.toFixed(1)} min, ${b.tacks} tacks (${b.legs})` : 'did not finish', '| Typon sailed', ((race.finish - race.start) / 60000).toFixed(0), 'min');
        continue;
    }
    let i = 0, voice = A.create(), counts = {}, ms = 0, said = null, n = 0;
    console.log(`\n${c.race}  ${c.name}`);
    for (let t = feed.start + 60; t < feed.finish; t += 60) {
        const inp = feed.at(t);
        const g = A.progress(feed.track.filter(p => p.t <= t), c.marks, 0, feed.start);
        for (; i < g.idx; i++) console.log(`  +${pad(((g.at[i] - feed.start) / 60).toFixed(0), 4)} rounded ${c.marks[i].name}`);
        if (i >= c.marks.length) break;
        inp.marks = c.marks.slice(i);
        const t0 = performance.now(), r = A.look(inp, data, voice); ms += performance.now() - t0; n++;
        const k = r.say.kind + (r.say.kind === 'none' ? ' ' + r.say.sub : ''); counts[k] = (counts[k] || 0) + 1;
        if (r.say.kind === 'tack' && said !== 'tack') console.log(`  +${pad(((t - feed.start) / 60).toFixed(0), 4)} ${r.say.main} (${r.say.sub}, ${r.say.conf}) to ${inp.marks[0].name}; ${r.say.why.join('; ')}`);
        if (process.env.ALL) console.log(`  +${pad(((t - feed.start) / 60).toFixed(0), 4)} ${r.say.main} | ${r.say.sub} | ${r.say.why.join('; ')}`);
        said = r.say.kind;
        if ((t - feed.start) % 1800 < 60) console.log(`  +${pad(((t - feed.start) / 60).toFixed(0), 4)} tide shift ${r.timing.shiftS / 60} min (misfit ${r.timing.rms?.toFixed(2)} -> ${r.timing.rmsBest?.toFixed(2)} kn), other boats ${r.fleet?.left}/${r.fleet?.right} gain ${r.fleet?.gain?.toFixed(1)} lift ${r.fleet?.lift?.seen.toFixed(0)}, finish in ${r.eta ? ((r.eta - t) / 60).toFixed(0) : r.why} min (sailed ${((feed.finish - t) / 60).toFixed(0)})`);
    }
    console.log('  ', JSON.stringify(counts), (ms / n).toFixed(0), 'ms a look');
}
if (sim && totB) console.log('total', totA.toFixed(1), 'against', totB.toFixed(1), 'min');
