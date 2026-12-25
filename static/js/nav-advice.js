/**
 * Race navigator, the judgement: is the tide on the forecast's clock, what do the other boats show, and is
 * there anything worth telling the helm. docs/navigator.md. No DOM, no fetch, no AI. Uses NavEngine.
 *
 * It errs to silence. A tack is called early only for a clear gain (the owner's choice, 2026-12-25): 20 s or
 * more and over twice the cost of the tack, in most of the what-if runs, and still so at the next look.
 */
var NavAdvice = (function () {
    var E = typeof NavEngine !== 'undefined' ? NavEngine : require('./nav-engine.js');
    var C = {
        GAIN_S: 20,            // least gain worth a tack on side alone
        AGREE: 0.8,            // share of the what-if runs that must agree
        HOLD_LOOKS: 2,         // replans in a row it must last
        QUIET_TACK_S: 60,      // say nothing this long after a tack: speed first
        QUIET_FLIP_S: 180,     // no change of mind on the side within this
        NEAR_MARK_M: 250,
        COUNTDOWN_S: 900,      // a planned tack further off than this is not worth a countdown
        STALE_S: 15,           // no position, wind or heading for this long: no advice
        FLEET_STALE_S: 150,
        SHIFTS_MIN: [-60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60]
    };
    function median(a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
    function meanDir(list) { var e = 0, n = 0; list.forEach(function (d) { e += Math.sin(d * Math.PI / 180); n += Math.cos(d * Math.PI / 180); }); return list.length ? { dir: E.norm(Math.atan2(e, n) * 180 / Math.PI), r: Math.hypot(e, n) / list.length } : null; }

    /** The tide against its forecast. samples: [{t, lat, lon, e, n (knots, measured), side}], oldest first; tide:
     *  makeTide with no adjustment. The model gets the strength about right and the clock wrong, by a similar amount all
     *  day (docs/navigator.md), so look for the shift that fits the last 2 h best, and trust it only when it clearly does.
     *  A sensor error turns with the boat, so what is left over is trusted only once seen on both tacks. */
    function tideTiming(samples, tide, now) {
        var S = samples.filter(function (s) { return s.t > now - 7200 && s.t <= now; }), out = { shiftS: 0, n: S.length, known: false, both: false, local: null };
        if (S.length > 160) { var step = S.length / 160; S = S.filter(function (_, i) { return Math.floor(i / step) !== Math.floor((i - 1) / step); }); }
        function rms(sh) {
            var q = 0, n = 0;
            S.forEach(function (s) { var c = tide.raw(s.lat, s.lon, s.t + sh); if (c) { q += (s.e - c.e) * (s.e - c.e) + (s.n - c.n) * (s.n - c.n); n++; } });
            return n >= S.length * 0.7 && n ? Math.sqrt(q / n) : null;
        }
        if (!S.length) return out;
        var r0 = rms(0);
        if (r0 == null) return out;
        out.rms = r0; out.rmsBest = r0;
        out.span = S[S.length - 1].t - S[0].t;
        if (S.length >= 30 && out.span >= 1500) {
            var best = 0, rb = r0;
            C.SHIFTS_MIN.forEach(function (m) { var r = rms(m * 60); if (r != null && r + Math.abs(m) * 0.0005 < rb) { rb = r; best = m; } });
            out.known = true;
            if (rb < 0.92 * r0) { out.shiftS = Math.round(best * 0.7) * 60; out.rmsBest = rb; }      // 0.7: short of the best fit, as fits overshoot
        }
        var last = S.filter(function (s) { return s.t > now - 240; }), de = 0, dn = 0, k = 0;
        last.forEach(function (s) { var c = tide.raw(s.lat, s.lon, s.t + out.shiftS); if (c) { de += s.e - c.e; dn += s.n - c.n; k++; } });
        var recent = S.filter(function (s) { return s.t > now - 1800; });
        out.both = recent.filter(function (s) { return s.side > 0; }).length > 5 && recent.filter(function (s) { return s.side < 0; }).length > 5;
        if (k >= 3) {
            var p = last[last.length - 1], c0 = tide.raw(p.lat, p.lon, p.t);
            out.measured = { e: median(last.map(function (s) { return s.e; })), n: median(last.map(function (s) { return s.n; })) };
            out.forecast = c0;
            var trust = out.both ? 0.7 : 0.35;
            out.local = { e: E.clip(de / k * trust, -1, 1), n: E.clip(dn / k * trust, -1, 1), lat: p.lat, lon: p.lon, t: p.t };
        }
        return out;
    }

    /** Our own wind: samples [{t, twd, tws}]. now: 3 min; before: the 20 min before that. shift + = veered (clockwise). */
    function windTrend(samples, now) {
        var a = samples.filter(function (s) { return s.t > now - 180 && s.t <= now; }), b = samples.filter(function (s) { return s.t > now - 1380 && s.t <= now - 180; });
        var m = meanDir(a.map(function (s) { return s.twd; })), o = meanDir(b.map(function (s) { return s.twd; }));
        if (!m) return null;
        return { twd: m.dir, tws: median(a.map(function (s) { return s.tws; })), shift: o && b.length >= 20 ? E.wrap(m.dir - o.dir) : null, was: o ? o.dir : null };
    }

    /** What the other boats show. boats: [{name, type (AIS ship type or null), pts: [{t, lat, lon}]}]; own: our pts; ctx: {now, twd, tws, up, mark,
     *  boat, tide, polar}. Counts only boats that move like sailing boats on our leg: 3 to 14 kn through the water, not closer to the wind than
     *  a sail can go, and gaining on the mark. -> {n, left, right, gain (kn toward the mark, right less left), lift: {left, right} | null, boats} */
    function fleetSides(boats, own, ctx) {
        var W = 360, brg = E.bearing(ctx.boat, ctx.mark), out = { n: 0, left: 0, right: 0, gain: null, lift: null, boats: [], brg: brg };
        function run(pts) {
            var P = pts.filter(function (p) { return p.t > ctx.now - W && p.t <= ctx.now; });
            if (P.length < 3) return null;
            var a = P[0], z = P[P.length - 1];
            if (ctx.now - z.t > C.FLEET_STALE_S || z.t - a.t < 150) return null;
            return { a: a, z: z, made: (E.dist(a, ctx.mark) - E.dist(z, ctx.mark)) / (z.t - a.t) / E.KN, P: P };
        }
        // the longest straight piece at the end of its track: its course through the water
        function water(P) {
            var z = P[P.length - 1], a = null, i;
            for (i = P.length - 2; i >= 0; i--) {
                if (z.t - P[i].t > 200) break;
                var full = E.bearing(P[i], z), half = E.bearing(P[Math.floor((i + P.length - 1) / 2)], z);
                if (z.t - P[i].t > 60 && Math.abs(E.wrap(full - half)) > 12) break;
                a = P[i];
            }
            if (!a || z.t - a.t < 50) return null;
            var d = E.dist(a, z) / (z.t - a.t) / E.KN, b = E.bearing(a, z) * Math.PI / 180, c = ctx.tide.at((a.lat + z.lat) / 2, (a.lon + z.lon) / 2, (a.t + z.t) / 2) || { e: 0, n: 0 };
            var e = d * Math.sin(b) - c.e, n = d * Math.cos(b) - c.n;
            return { spd: Math.hypot(e, n), dir: E.norm(Math.atan2(e, n) * 180 / Math.PI) };
        }
        var tg = ctx.polar.target(ctx.tws), L = [], R = [], wl = [], wr = [];
        boats.forEach(function (b) {
            if (b.type != null && b.type !== 0 && b.type !== 36 && b.type !== 37) return;
            var r = run(b.pts);
            if (!r || E.dist(r.z, ctx.boat) > 2800 || E.dist(r.z, ctx.boat) < 30) return;
            var w = water(r.P);
            if (!w || w.spd < 3 || w.spd > 14) return;
            var twa = E.wrap(w.dir - ctx.twd), a = Math.abs(twa);
            if (a < tg.up - 12 || r.made < 1) return;
            if (ctx.up ? a > 75 : a < 100) return;                          // on another leg, or not racing
            var g = (E.wrap(E.bearing(ctx.boat, r.z) - brg)) * Math.PI / 180, across = E.dist(ctx.boat, r.z) * Math.sin(g);
            var side = across > 150 ? 'right' : across < -150 ? 'left' : 'near';
            // an upwind boat's water track is the wind less her tacking angle: about ours, give or take a class or two
            var lift = ctx.up ? E.wrap(twa - (twa > 0 ? 1 : -1) * (tg.up + 4)) : null;
            out.boats.push({ name: b.name, side: side, made: r.made, lift: lift, tack: twa > 0 ? 1 : -1, lat: r.z.lat, lon: r.z.lon });
            if (side === 'near') return;
            (side === 'right' ? R : L).push(r.made);
            if (lift != null && Math.abs(lift) < 25) (side === 'right' ? wr : wl).push({ v: lift, s: twa > 0 ? 1 : -1 });
        });
        out.n = out.boats.length; out.left = L.length; out.right = R.length;
        if (L.length >= 3 && R.length >= 3) out.gain = median(R) - median(L);
        // both tacks on a side average out the boats' own pointing; one tack alone does not
        function side(list) {
            var p = list.filter(function (x) { return x.s > 0; }).map(function (x) { return x.v; }), s = list.filter(function (x) { return x.s < 0; }).map(function (x) { return x.v; });
            return p.length && s.length && p.length + s.length >= 3 ? (median(p) + median(s)) / 2 : null;
        }
        var l = side(wl), r = side(wr);
        if (l != null && r != null && Math.abs(r - l) >= 6) { var h = E.clip((r - l) / 4, -5, 5); out.lift = { brg: brg, left: -h, right: h, seen: r - l }; }
        return out;
    }

    // The what-ifs: tide and wind a little off from what we think, singly
    var CASES = [{}, { twd: 6 }, { twd: -6 }, { tide: 0.35 }, { tide: -0.35 }];

    /** One look ahead. st: {t, lat, lon, side, twd, tws}; marks still to come; data: {water, polar, layers, timing, fc, lift}.
     *  -> {ok, course, turns, tack: {gain, agree, cost, gains}, env} */
    function plan(st, marks, data) {
        var adj = { shiftS: data.timing ? data.timing.shiftS : 0, local: data.timing ? data.timing.local : null };
        var tide = E.makeTide(data.layers, adj);
        function env(c) {
            var w = E.makeWind({ twd: E.norm(st.twd + (c.twd || 0)), tws: st.tws, mean: st.mean == null ? null : E.norm(st.mean + (c.twd || 0)), lat: st.lat, lon: st.lon, t: st.t, fc: data.fc, lift: data.lift });
            var T = !c.tide ? tide : { at: function (lat, lon, t) { var q = tide.at(lat, lon, t); if (!q) return q; var k = 1 + c.tide / Math.max(0.35, Math.hypot(q.e, q.n)); return { e: q.e * k, n: q.n * k }; } };
            return { water: data.water, tide: T, wind: w, polar: data.polar };
        }
        var course = E.solveCourse(st, marks, env({}));
        if (!course.legs.length) return { ok: false, why: course.why };
        var leg = course.legs[0], out = { ok: true, course: course, turns: E.turnsOf(leg.path), tack: null, noTide: leg.noTide, tideNow: tide };
        if (st.side && E.dist(st, marks[0]) > 600) {
            var gains = [], two = null;
            CASES.forEach(function (c) {
                var e = env(c), a = E.solveLeg(st, marks[0], e, { hold: 150, coarse: 1.4 }), b = E.solveLeg(st, marks[0], e, { hold: 150, turn: true, coarse: 1.4 });
                if (!two) two = { keep: a.ok ? a.path : null, turn: b.ok ? b.path : null };
                gains.push(a.ok && b.ok ? a.t - b.t : b.ok ? 999 : a.ok ? -999 : 0);
            });
            var g = median(gains);
            out.tack = { gain: g, gains: gains, paths: two, cost: E.tackCost(st.tws), agree: gains.filter(function (x) { return x > C.GAIN_S; }).length / gains.length,
                hold: gains.filter(function (x) { return x < -C.GAIN_S; }).length / gains.length };
        }
        explain(out, st, marks[0], data.water, tide);
        return out;
    }

    /** Why each planned turn is where it is: 'shore', 'zone', 'layline', 'tide' (more tide with us, or less against, on
     *  the new tack than by carrying on) or 'plan'. Checked on the water ahead, not guessed. */
    function explain(p, st, mark, water, tide) {
        var path = p.course.legs[0].path;
        p.turns.forEach(function (u, i) {
            var k = 1;
            while (k < path.length - 1 && path[k].t < u.t) k++;
            var old = E.bearing(path[k - 1], path[k]), now = E.bearing(path[k], path[k + 1] || mark), brg = E.bearing(u, mark), shut = 0;
            for (var m = 60; m <= 300 && !shut; m += 60) { var q = E.offset(u, old, m); shut = water.at(q.lat, q.lon); }
            function mean(dir) { var pts = [250, 500, 750].map(function (m) { var q = E.offset(u, dir, m); return { lat: q.lat, lon: q.lon, t: u.t + m / 3.2 }; }); return along(tide, pts, brg); }
            var a = mean(old), b = mean(now);
            u.why = shut === 1 ? 'shore' : shut === 2 ? 'zone' : a != null && b != null && b - a >= 0.25 ? 'tide' : i === p.turns.length - 1 ? 'layline' : 'plan';
            if (u.why === 'tide') u.tide = b - a;
        });
    }
    var WHY = { shore: 'shore ahead', zone: 'closed area ahead', tide: 'better tide on the other tack', layline: 'on the layline', plan: 'planned' };

    function mmss(s) { s = Math.max(0, Math.round(s / 5) * 5); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
    function along(tide, path, brg) {                 // mean tide toward the mark on a path, knots
        var q = 0, n = 0;
        path.forEach(function (p) { var c = tide.at(p.lat, p.lon, p.t); if (c) { q += c.e * Math.sin(brg * Math.PI / 180) + c.n * Math.cos(brg * Math.PI / 180); n++; } });
        return n ? q / n : null;
    }

    /** The voice: keeps what it said, so it does not chatter or change its mind. */
    function create() {
        var streak = 0, last = null, lastFlip = -1e9, lastSide = 0, sideSince = -1e9;
        return {
            /** st: as plan(), plus bad: a reason the inputs can't be trusted; p: plan(); fleet: fleetSides(); timing.
             *  -> {kind: 'none'|'hold'|'count'|'tack', main, sub, why: [..], conf} */
            say: function (st, mark, p, fleet, timing) {
                var up = Math.abs(E.wrap(E.bearing(st, mark) - st.twd)) < 90, word = up ? 'TACK' : 'GYBE', d = E.dist(st, mark), none = function (sub) { streak = 0; return { kind: 'none', main: '', sub: sub || '', why: [] }; };
                if (st.bad) return none(st.bad);
                if (st.side !== lastSide) { lastSide = st.side; sideSince = st.t; streak = 0; last = null; }
                if (!p || !p.ok) return none(p && p.why ? 'No route: ' + p.why : 'Working out the route');
                var why = reasons(st, mark, p, fleet, timing, up);
                if (d < C.NEAR_MARK_M) return none('Close to ' + mark.name);
                if (st.t - sideSince < C.QUIET_TACK_S) return none('Settling after the ' + word.toLowerCase());
                var tk = p.tack, first = p.turns[0], shut = tk && tk.gains.filter(function (x) { return x === 999; }).length > tk.gains.length / 2;
                var good = tk && tk.gain >= Math.max(C.GAIN_S, 2 * tk.cost) && tk.agree >= C.AGREE;
                streak = good ? streak + 1 : 0;
                if (good && streak >= C.HOLD_LOOKS && (shut || st.t - lastFlip > C.QUIET_FLIP_S || last === 'tack')) {
                    if (last !== 'tack') lastFlip = st.t;
                    last = 'tack';
                    return { kind: 'tack', main: word + ' NOW', sub: shut ? 'no room ahead' : secs(tk.gain) + ' better', why: why, conf: tk.agree === 1 ? 'high' : 'fair' };
                }
                if (first && first.t - st.t < C.COUNTDOWN_S && tk && tk.gain > -999) {
                                        last = 'count';
                    return { kind: 'count', main: word + ' in ' + mmss(first.t - st.t), at: first.t, sub: WHY[first.why], why: why, conf: 'fair' };
                }
                last = 'hold';
                var sure = tk && tk.hold >= C.AGREE;
                return { kind: 'hold', main: 'HOLD', sub: first ? 'next ' + word.toLowerCase() + ' in ' + Math.round((first.t - st.t) / 60) + ' min, ' + WHY[first.why] : 'laying ' + mark.name, why: why, conf: sure ? 'high' : 'fair' };
            }
        };
    }

    /** Why, in plain words, each with a number behind it. Never a cause we can't see. */
    function reasons(st, mark, p, fleet, timing, up) {
        var out = [], path = p.course.legs[0].path, brg = E.bearing(st, mark), h = null;
        var here = p.tideNow.at(st.lat, st.lon, st.t), a = along(p.tideNow, path, brg);
        if (here && a != null) {
            h = here.e * Math.sin(brg * Math.PI / 180) + here.n * Math.cos(brg * Math.PI / 180);
            out.push('Tide toward the mark: ' + kn(h) + ' here, ' + kn(a) + ' on average along the route');
        }
        if (p.tack && p.tack.paths && p.tack.paths.keep && p.tack.paths.turn) {
            var k1 = along(p.tideNow, early(p.tack.paths.keep), brg), k2 = along(p.tideNow, early(p.tack.paths.turn), brg);
            if (k1 != null && k2 != null && Math.abs(k2 - k1) >= 0.2) out.push('Next 10 min: ' + Math.abs(k2 - k1).toFixed(1) + ' kn better tide by ' + (k2 > k1 ? (up ? 'tacking' : 'gybing') : 'holding on'));
        }
        if (p.tack && p.tack.gain > 0 && p.tack.gain < 900) out.push((up ? 'A tack' : 'A gybe') + ' costs us about ' + Math.round(p.tack.cost) + ' s of slowing down; the gain shown is what is left after it');
        var inshore = p.turns.filter(function (u) { return u.why === 'shore'; }).length;
        if (inshore >= 2 && here && a != null && a > h + 0.1) out.push('Short ' + (up ? 'tacks' : 'gybes') + ' along the shore for the weaker tide: ' + inshore + ' turns at the 100 m margin');
        if (timing && timing.known && timing.shiftS) out.push('The tide is running about ' + Math.abs(Math.round(timing.shiftS / 60)) + ' min ' + (timing.shiftS > 0 ? 'ahead of' : 'behind') + ' its forecast; the route allows for it');
        if (fleet && fleet.gain != null && Math.abs(fleet.gain) >= 0.4) out.push((fleet.gain > 0 ? 'Right' : 'Left') + ' side gaining ' + Math.abs(fleet.gain).toFixed(1) + ' kn toward the mark (' + fleet.left + ' boats left, ' + fleet.right + ' right)');
        if (fleet && fleet.lift) out.push('Wind differs across the course: ' + Math.abs(Math.round(fleet.lift.seen)) + '° ' + (fleet.lift.seen > 0 ? 'further right' : 'further left') + ' on the right-hand side, from the other boats');
        if (st.shift != null && Math.abs(st.shift) >= 5 && up && st.side) {
            // port tack (+1) sails to the right of the wind: a veer (+) takes the bow further from upwind, a header
            var lifted = st.side * st.shift < 0;
            out.push('Wind ' + Math.abs(Math.round(st.shift)) + '° ' + (st.shift > 0 ? 'right' : 'left') + ' of its 20 min average: we are ' + (lifted ? 'lifted' : 'headed') +
                (p.tack && Math.abs(p.tack.gain) < 900 ? '. Tacking on it now: ' + (p.tack.gain >= C.GAIN_S ? 'gains ' + secs(p.tack.gain) : p.tack.gain > 0 ? 'only ' + Math.round(p.tack.gain) + ' s, not worth it' : 'loses ' + secs(-p.tack.gain)) : ''));
        }
        return out;
    }
    function secs(x) { return x > 120 ? 'over 2 min' : 'about ' + Math.round(x / 5) * 5 + ' s'; }      // past 2 min it is a wall ahead, not a measurement
    function early(path) { return path.filter(function (q) { return q.t <= path[0].t + 600; }); }
    function kn(x) { return Math.abs(x).toFixed(1) + ' kn ' + (x >= 0 ? 'with us' : 'against'); }

    /** Which mark is next: rounded once we came within 150 m and have since opened 60 m. track: [{t, lat, lon}] from `from`.
     *  -> {idx, at: [t rounded…]} (idx === marks.length: finished) */
    function progress(track, marks, idx, from) {
        var at = [], near = Infinity, nearT = 0;
        for (var i = 0; i < track.length && idx < marks.length; i++) {
            var p = track[i];
            if (p.t < from) continue;
            var d = E.dist(p, marks[idx]);
            if (d < near) { near = d; nearT = p.t; }
            if (near < 150 && d > near + 60 || idx === marks.length - 1 && d < 60) { at.push(nearT); idx++; near = Infinity; }
        }
        return { idx: idx, at: at };
    }

    /** Everything, from one set of inputs: what the worker, the tests and tools/nav_backtest.mjs all run.
     *  inp: {st: {t, lat, lon, side, bad}, marks, tide: samples, wind: samples, own: pts, boats}; data: {water, polar, layers, fc}; voice: create(). */
    function look(inp, data, voice) {
        var st = inp.st, w = windTrend(inp.wind, st.t), raw = E.makeTide(data.layers), out = { t: st.t };
        if (!w && !st.bad) st.bad = 'No wind yet';
        if (!st.bad && !raw.at(st.lat, st.lon, st.t)) st.bad = 'No tide forecast for this place and time';
        out.timing = tideTiming(inp.tide, raw, st.t);
        if (!w || !inp.marks.length || st.lat == null) { out.say = { kind: 'none', main: '', sub: !inp.marks.length ? 'Course finished' : st.bad || 'No position yet', why: [] }; return out; }
        st.twd = w.twd; st.tws = w.tws; st.shift = w.shift; st.mean = w.was;
        var mark = inp.marks[0], up = Math.abs(E.wrap(E.bearing(st, mark) - st.twd)) < 90;
        out.wind = w;
        out.fleet = fleetSides(inp.boats, inp.own, { now: st.t, twd: w.twd, tws: w.tws, up: up, mark: mark, boat: st, tide: E.makeTide(data.layers, { shiftS: out.timing.shiftS }), polar: data.polar });
        var p = plan(st, inp.marks, { water: data.water, polar: data.polar, layers: data.layers, fc: data.fc, timing: out.timing, lift: out.fleet.lift });
        out.say = voice.say(st, mark, p, out.fleet, out.timing);
        if (p.ok) {
            out.legs = p.course.legs.map(function (l) { return { t: l.t, noTide: l.noTide, path: l.path }; });
            out.eta = p.course.ok ? p.course.eta : null; out.why = p.course.ok ? null : p.course.why;
            out.turns = p.turns; out.tack = p.tack;
        } else out.why = p.why;
        out.up = up;
        return out;
    }

    return { C: C, look: look, progress: progress, WHY: WHY, tideTiming: tideTiming, windTrend: windTrend, fleetSides: fleetSides, plan: plan, create: create, mmss: mmss, median: median, meanDir: meanDir };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = NavAdvice;
