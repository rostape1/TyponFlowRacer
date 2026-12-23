/**
 * Sail it yourself (static/js/sail.js). Run: node tests/test_sail.mjs. No dependencies, no network.
 * The model against the polar; tacks, the helmsman, the start, marks and finish; and every race in static/races can
 * be sailed: a robot that does only what the guide says rounds every mark and finishes, in its tide. The Swift copy: SailingTests (testLikeThePage).
 */
import { readFileSync, readdirSync } from 'fs';
import assert from 'assert/strict';
import { Boat, Helmsman, Course, windOf, courseOf, heelsOf, results, Guide } from '../static/js/sail.js';
import { prepareRace, wrap } from '../static/js/sailboat3d.js';
import { tideAt } from '../static/js/tide.js';
import { courseMarks, finishOf, brgTo } from '../static/js/course.js';
const read = p => readFileSync(new URL('../static/' + p, import.meta.url), 'utf8'), box = {};
new Function('module', read('js/helm-targets.js') + read('js/helm-logic.js') + ';module.L=HelmLogic')(box);
const DEG = Math.PI / 180, L = box.L, polar = L.polarSpeed, W = { twd: 0, tws: 12 }, beat = { up: L.targets(12, true).twa, down: L.targets(12, false).twa };
const boat = (hdg, stw = 6, wind = W) => new Boat({ polar, heels: [[45, 12, 20], [90, 12, 15]], at: { lat: 37.8, lon: -122.4, hdg, stw, wind } });
const run = (b, s, wheel = 0, t0 = 0) => { for (let t = 0; t < s; t += 0.05) b.step(0.05, t0 + t, wheel, W); };

{   // trimmed she reaches the polar; an eased jib costs speed; head to wind she stops
    const b = boat(90); run(b, 60); assert.ok(Math.abs(b.stw - polar(90, 12)) < 0.05); assert.ok(b.vel[0] > 0 && Math.abs(b.vel[1]) < 1e-9);
    const c = boat(90); c.trim(12, 0); run(c, 60); assert.ok(c.stw < b.stw * 0.85); c.autoTrim(5); run(c, 60); assert.ok(Math.abs(c.stw - b.stw) < 0.05);
    const d = boat(0); run(d, 60); assert.ok(d.stw < 0.1 && d.luff.jib === 1);
    const e = boat(130); run(e, 20); assert.ok(e.spin != null); e.hdg = 90; run(e, 15); assert.equal(e.spin, null);
}
for (const [hdg, kind] of [[45, 'Tacking'], [315, 'Tacking'], [150, 'Gybing'], [210, 'Gybing']]) {   // the turn comes out on the other side and holds there
    const b = boat(hdg), h = new Helmsman(), s = b.side; run(b, 20); h.turn(b, beat); assert.equal(h.turning.kind, kind);
    let t = 0, most = 0, least = 180; for (; t < 60 && h.turning; t += 0.05) { b.autoTrim(0.05); b.step(0.05, t, h.step(0.05, b, 0), W); most = Math.max(most, Math.abs(b.twa)); least = Math.min(least, Math.abs(b.twa)); }
    assert.ok(t < 25, kind + ' took ' + t); assert.equal(b.side, -s);
    assert.ok(kind === 'Tacking' ? least < 5 && most < 70 : most > 175 && least > 100, 'went the wrong way round');
    const held = h.hold; for (let k = 0; k < 400; k++) b.step(0.05, t, h.step(0.05, b, 0), { twd: 10, tws: 12 });
    assert.ok(Math.abs(b.twa - held) < 1, 'holds the wind angle through a shift');
}
{   // told to gybe while reaching upwind of the beam, she gybes
    const b = boat(70), h = new Helmsman(); h.turn(b, beat, 'gybe'); let most = 0; for (let t = 0; t < 60 && h.turning; t += 0.05) { b.step(0.05, t, h.step(0.05, b, 0), W); most = Math.max(most, Math.abs(b.twa)); }
    assert.ok(!h.turning && most > 175 && b.side === -1);
}
{   // steering: to starboard raises the heading; let go, she holds where she is
    const b = boat(90), h = new Helmsman(); for (let k = 0; k < 20; k++) b.step(0.05, 0, h.step(0.05, b, 1), W); assert.ok(wrap(b.hdg - 90) > 2);
    for (let k = 0; k < 100; k++) b.step(0.05, 0, h.step(0.05, b, 0), W); const was = b.hdg; run(b, 5, h.step(0.05, b, 0)); assert.ok(Math.abs(wrap(b.hdg - was)) < 1);
}
{   // over early: nothing counts till she is back behind the line; then the mark, then the finish, from the right side
    const c = new Course({ legs: [{ at: [-122.4, 37.82], label: 'A', t: 500 }], from: [-122.4, 37.8], after: 0, finish: { at: [-122.4, 37.81], crs: 180 }, gun: { t: 100, line: [[-122.41, 37.8], [-122.39, 37.8]], twd: 0 } });
    assert.equal(c.update(99, -122.4, 37.801), null); assert.equal(c.update(100, -122.4, 37.801), 'early'); assert.equal(c.update(110, -122.4, 37.82), null);
    assert.equal(c.update(120, -122.4, 37.799), 'cleared'); assert.equal(c.update(130, -122.4, 37.8101), null);
    assert.equal(c.update(200, -122.402, 37.8201), 'rounded'); assert.equal(c.update(210, -122.4, 37.815), null); assert.equal(c.update(220, -122.41, 37.809), null);
    assert.equal(c.update(230, -122.4, 37.815), null); assert.equal(c.update(240, -122.4, 37.809), 'finished'); assert.equal(c.done, 240);
}
assert.deepEqual(results(300, 200, [{ name: 'X', tf: 250 }]).map(r => r.name), ['The real Typon', 'X', 'You']);

{   // the guide, case by case: wind from the north at 12 kn, the mark at `at`; which way it says to go
    const say = (hdg, at, o = {}) => { const b = boat(hdg, o.stw ?? 7); run(b, o.settle ?? 40); b.lat = 37.8; b.lon = -122.4; if (o.fast) b.stw = o.fast; return new Guide(L).update({ b, t: 100, now: 0, at, ...o }); };
    const N = [-122.4, 37.85], S = [-122.4, 37.75], E = [-122.36, 37.8], a = beat.up, d = beat.down;
    let g = say(a, N); assert.equal(g.key, 'groove'); assert.match(g.line, /^TACK in \d+:\d\d · /);
    assert.equal(say(a + 12, N, { fast: 8 }).dir, -1); assert.equal(say(360 - a - 12, N, { fast: 8 }).dir, 1);      // too wide: toward the wind, on each tack
    assert.equal(say(a - 8, N).dir, 1); assert.match(say(a - 8, N).text, /BEAR OFF ▶/); assert.equal(say(360 - a + 8, N).dir, -1);   // pinching
    assert.equal(say(120, N).key, 'head-up'); assert.equal(say(120, N).dir, -1); assert.equal(say(60, S).key, 'bear-away'); assert.equal(say(60, S).dir, 1);
    g = say(d, S); assert.match(g.line, /^GYBE in /); assert.equal(g.act, null);
    g = say(90, E); assert.equal(g.key, 'fetch'); assert.equal(say(110, E).dir, -1); assert.equal(say(70, E).dir, 1); assert.equal(say(300, E).act, 'tack'); assert.equal(say(200, E).act, 'gybe');
    const lay = [-122.4 - 0.05 * Math.sin((a - 0.05) * DEG) / Math.cos(37.8 * DEG), 37.8 + 0.05 * Math.cos((a - 0.05) * DEG)];   // on starboard's layline, sailing port
    g = say(a, lay); assert.equal(g.act, 'tack'); assert.match(g.text, /^TACK NOW/);
    assert.equal(say(a, N, { shore: true }).act, 'tack'); assert.equal(say(5, N, { stw: 0, settle: 1 }).key, 'irons');
    // before the gun: 100 m under the line, sailing at it
    const gun = { t: 0, twd: 0, line: [[-122.41, 37.8 + 100 / 111320], [-122.39, 37.8 + 100 / 111320]] };
    assert.match(say(a, N, { gun: { ...gun, t: 200 } }).text, /100 m to the line: \d+ s TOO SOON/); assert.match(say(a, N, { gun: { ...gun, t: 105 } }).text, /LATE/); assert.match(say(180, N, { gun: { ...gun, t: 200 } }).text, /away/);
    const b = boat(a); run(b, 20); b.trim(12, 12); assert.equal(new Guide(L).update({ b, t: 1, now: 0, at: N, auto: false }).text, 'SHEET IN'); b.trim(-30, -30); assert.match(new Guide(L).update({ b, t: 1, now: 0, at: N, auto: false }).text, /EASE/);
    // the countdown is true: sailed on until it says NOW, it takes as long as it said
    const s = boat(a); run(s, 40); s.lat = 37.8; s.lon = -122.4; const u = new Guide(L), first = u.update({ b: s, t: 0, now: 0, at: [-122.4, 37.815] }), [, mm, ss] = first.line.match(/(\d+):(\d+)/);
    let t = 0; while (!u.update({ b: s, t, now: t * 1000, at: [-122.4, 37.815] }).act && t < 2000) { s.step(0.5, t, 0, W); t += 0.5; }
    assert.ok(Math.abs(t - (mm * 60 + +ss)) < 8, 'said ' + mm + ':' + ss + ', took ' + t);
}

let races = 0;
for (const f of readdirSync(new URL('../static/races/', import.meta.url)).filter(f => /^(bbs|trk-).*\.json$/.test(f))) {
    const reg = JSON.parse(read('races/' + f)), key = f.slice(0, -5);
    let known = []; try { known = JSON.parse(read('races/marks-' + key + '.json')).marks; } catch { /* none for this one */ }
    for (const race of reg.races) {
        const own = prepareRace(race, reg.fields).find(b => b.own).pts, start = race.start / 1000, end = race.finish / 1000, wind = windOf(own);
        for (let t = start; t < end; t += 5) assert.ok(Math.abs(wrap(wind(t + 5).twd - wind(t).twd)) < 60, race.id + ': the wind jumps at ' + (t - start));
        const legs = courseOf(own, start, end, known, courseMarks(own, start, end, known)), fin = finishOf(own, end);
        const b = new Boat({ polar, heels: heelsOf(own), at: { ...own[0], stw: own[0].spd || 0, wind: wind(start) } }), h = new Helmsman(), c = new Course({ legs, from: [b.lon, b.lat], after: start, finish: fin });
        let tide = null; try { tide = JSON.parse(read('races/tide/' + race.id + '.json')); } catch { /* none for this one */ }
        const current = (la, lo, s) => tide && tideAt(tide, s, la, lo), guide = new Guide(L), said = {}; let act = -99, acts = 0;
        let t = start; const dt = 1;
        for (; t < start + 3 * (end - start) && c.done == null; t += dt) {        // the robot does what the guide says and nothing else
            const g = guide.update({ b, t, now: t * 1000, at: c.next?.at ?? fin.at, current, turning: h.turning?.kind });
            said[g.key] = (said[g.key] || 0) + 1;
            if (g.act && !h.turning && t - act > 20) { h.turn(b, { up: L.targets(b.wind.tws, true).twa, down: L.targets(b.wind.tws, false).twa }, g.act); act = t; acts++; }
            b.autoTrim(dt); b.step(dt, t, h.step(dt, b, h.turning ? 0 : g.dir * 0.12), wind(t), current(b.lat, b.lon, t)); c.update(t, b.lon, b.lat);
        }
        assert.ok(c.done != null, race.id + ': the robot did not finish (mark ' + (c.index + 1) + ' of ' + legs.length + ')');
        if (process.argv[2]) console.log(race.id, legs.length + ' marks', 'robot', Math.round((c.done - start) / 60), 'min; Typon', Math.round((end - start) / 60), acts + ' tacks and gybes', JSON.stringify(said));
        races++;
    }
}
{   // the boxes over the 3D view are inside it: a stray </div> once put the course map over the page's header
    const html = read('replay3d.html'), from = html.indexOf('<div id="stage">'), panel = html.indexOf('<section class="panel">');
    let depth = 0, end = 0; for (const m of html.slice(from, panel).matchAll(/<div\b|<\/div>/g)) { depth += m[0] === '</div>' ? -1 : 1; if (!depth) { end = from + m.index; break; } }
    for (const id of ['map', 'helm', 'fsplay', 'fs', 'mini']) { const at = html.indexOf(`id="${id}"`); assert.ok(at > from && at < end, `#${id} is outside the 3D view`); }
}
console.log('sail: ok, ' + races + ' races sailed to the finish');
