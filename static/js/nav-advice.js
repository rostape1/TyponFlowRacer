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
        TURN_S: 5,             // the least time wins, each turn at what it costs. Differences under this much a turn are noise in the sum: then the way with fewer
        GAIN_S: 20,            // least gain worth a tack on side alone
        AGREE: 0.8,            // share of the what-if runs that must agree
        HOLD_LOOKS: 2,         // replans in a row it must last
        QUIET_TACK_S: 60,      // say nothing this long after a tack: speed first
        QUIET_FLIP_S: 180,     // no change of mind on the side within this
        NEAR_MARK_M: 80,       // the last few lengths are the crew's
        EARLY_LOSS_S: 15,      // no countdown to a turn that would lose more than this if made now, inside HOLD_S of it
        HOLD_S: 150,           // a what-if keeps its first tack this long
        COUNTDOWN_S: 900,      // a planned tack further off than this is not worth a countdown
        HALF_S: 300,           // a wind shift has swung half way back to its mean in this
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
        var tide = E.makeTide(data.layers, adj), off = forecastOff(st, data.fc, st.backup ? null : tide);
        function env(c) {
            var w = E.makeWind({ twd: E.norm(st.twd + (c.twd || 0)), tws: st.tws, mean: st.mean == null ? null : E.norm(st.mean + (c.twd || 0)), lat: st.lat, lon: st.lon, t: st.t, fc: data.fc, off: off, lift: data.lift, half: C.HALF_S });
            var T = !c.tide ? tide : { at: function (lat, lon, t) { var q = tide.at(lat, lon, t); if (!q) return q; var k = 1 + c.tide / Math.max(0.35, Math.hypot(q.e, q.n)); return { e: q.e * k, n: q.n * k }; } };
            return { water: data.water, tide: T, wind: st.backup ? E.waterWind(w, T) : w, polar: data.polar };   // instruments: over the water already (P58); typed or forecast: over the ground
        }
        var course = E.solveCourse(st, marks, env({}), { worth: C.TURN_S });
        if (!course.legs.length) return { ok: false, why: course.why };
        var leg = course.legs[0], out = { ok: true, course: course, turns: E.turnsOf(leg.path), tack: null, noTide: leg.noTide, tideNow: tide };
        var on = ahead(leg, marks[0], AHEAD_S);
        if (st.side && E.dist(st, marks[0]) > 600) {
            var gains = [], times = [], two = null;
            CASES.forEach(function (c) {
                var e = env(c), a = E.solveLeg(st, on.mark, e, { hold: C.HOLD_S, coarse: 1.4, worth: C.TURN_S }), b = E.solveLeg(st, on.mark, e, { hold: C.HOLD_S, turn: true, coarse: 1.4, worth: C.TURN_S });
                if (!two) two = { keep: a.ok ? a.path : null, turn: b.ok ? b.path : null };
                var time = a.ok && b.ok ? a.t - b.t : b.ok ? 999 : a.ok ? -999 : 0;
                times.push(time);
                // turning now is a turn too: each one more than holding on has to earn TURN_S, as in the route itself
                gains.push(a.ok && b.ok ? time + C.TURN_S * (E.turnsOf(a.path).length - 1 - E.turnsOf(b.path).length) : time);
            });
            var g = median(gains);
            out.tack = { gain: g, gains: gains, time: median(times), paths: two, cost: E.tackCost(st.tws, Math.abs(E.wrap(E.bearing(st, marks[0]) - st.twd)) > 90), agree: gains.filter(function (x) { return x > C.GAIN_S; }).length / gains.length,
                hold: gains.filter(function (x) { return x < -C.GAIN_S; }).length / gains.length };
        }
        out.doors = doors(st, on.mark, env({}), null, on.leg);
        if (!on.part && reroute(course, 0, out.doors)) out.turns = E.turnsOf(leg.path);
        var by = out.doors ? null : beside(st, on.mark, env({}), on.leg);
        if (on.part || marks[0].lat < 37.4) {
            // the whole leg is searched in long steps, its first hours in short ones: whichever is quicker is the route, never the "other way"
            var near = E.solveLeg(st, on.mark, env({}), { worth: C.TURN_S, slow: true }), quick = on.leg;
            if (near.ok && near.t < quick.t - C.TURN_S) quick = near;
            if (by && by[1].t < quick.t - C.TURN_S) { quick = by[1]; by = null; }
            if (quick !== on.leg) { begin(course, on, quick); on.leg = { ok: true, path: quick.path, t: quick.t }; if (by) by[0] = on.leg; out.turns = E.turnsOf(leg.path); }
        }
        explain(out, st, marks[0], data.water, tide);
        out.alt = second(on.leg, out.doors, by);
        return out;
    }

    /** The plan takes the quicker way doors() found on a long leg, and the legs after it start that much sooner. */
    function later(p, by) { var q = {}; for (var j in p) q[j] = p[j]; q.t += by; return q; }
    /** The first hours of the leg by a quicker way to the same point (ahead()'s), the rest that much sooner. */
    function begin(course, on, way) {
        var by = way.t - on.leg.t, l = course.legs[0];
        l.path = way.path.concat(l.path.slice(on.leg.path.length).map(function (p) { return later(p, by); })).filter(function (p, i, P) { return !i || p.t > P[i - 1].t; });
        course.legs.forEach(function (x, k) { x.t += by; if (k) x.path = x.path.map(function (p) { return later(p, by); }); });
        if (course.eta) course.eta += by;
    }
    function reroute(course, i, d) {
        if (!d || !d.route) return false;
        var l = course.legs[i], by = d.route.t - l.t;
        l.path = d.route.path;
        course.legs.forEach(function (x, k) { if (k >= i) x.t += by; if (k > i) x.path = x.path.map(function (p) { return later(p, by); }); });
        if (course.eta) course.eta += by;
        return true;
    }

    function hm(s) { var m = Math.round(s / 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + m % 60 + ' min'; }

    /** How it works, for the crew: [heading, [paragraph]]. Numbers come from the settings above, so the two cannot drift (P20). */
    var NOTES = [
        ['In short', ['It tries thousands of ways round the course and keeps the one that gets us to the finish soonest. Of two nearly equal ways it takes the one with fewer turns.',
            'It is a helper, not a skipper. It knows the shoreline, the closed areas, the tide, the wind and how fast Typon sails. It does not know depth, swell, ships, piers or other boats\' rights.']],
        ['The tide', ['It uses NOAA\'s tide forecast for San Francisco Bay, hour by hour. What counts is the tide at each place when we will be there, not the tide now.',
            'While we sail, it compares that with the tide we measure: our speed over the ground against our speed through the water. If the tide is running early or late, it moves the forecast\'s clock, by an hour at most.',
            'It covers the Bay from the South Bay to Vallejo, and the sea out past the Lightship and Duxbury buoys. Where there is no forecast it counts no tide, and says so.']],
        ['The wind', ['Before the start it uses, in this order: a wind you typed in, the wind measured on board if the start is within an hour and a half, or the forecast for the start. The forecast is NOAA\'s HRRR, made new every hour.',
            'In the race our own instruments come first. The forecast only adds how the wind differs from place to place, and half of any change it expects later. In our checks the forecast was good at the first and poor at the second.',
            'If the forecast direction does not fit the wind we measure, it is believed less. More than about 60° off, it is not used at all.',
            'If the wind is forecast to shift right, the right side becomes worth more, and the route goes that way by itself.']],
        ['Headers and lifts', ['A shift against the last 20 minutes is expected to swing back, half of it in ' + Math.round(C.HALF_S / 60) + ' minutes. So it does not tack on every header, only when the tack still pays.']],
        ['What a tack costs', ['A tack loses ' + E.tackCost(10) + ' to ' + E.tackCost(20) + ' seconds, more in more wind, measured on our own tacks. A gybe loses about ' + E.tackCost(10, true) + '. The route is the one with the least time in all, turns included.',
            'TACK NOW shows only for a gain of at least ' + C.GAIN_S + ' seconds after that cost. It must also hold when the wind or the tide is a little different from what we think.']],
        ['City side or north', ['For a leg through the Gate it sails each side: city, middle and north. It gives the time each would lose, for the way out and for the way home, with the tide of that hour.',
            'On an offshore course, less than about a minute between two sides is a tie. Then take the side with clear wind and fewer boats.']],
        ['What the map shows', ['The bright line is the plan for this leg, the pale lines are the legs after it. The dotted line is the next best way, with the time it would lose.',
            'Colours and moving streaks are the tide. White arrows are the forecast wind in knots. The small white labels are wind measured on shore: the route does not use them.']],
        ['How far to trust it', ['The start and the first leg are the surest. Times hours ahead depend on the forecast, and most in light wind, when the tide decides nearly everything.',
            'On our two Lightship races that we could check, it planned 3.9 and 4.2 hours. We sailed 4.2 and 5.2. Expect to be slower than the plan.',
            'If our position, wind or heading is missing or old, it says so and gives no advice, instead of guessing.']]
    ];

    /** A course whose windward mark is set on the day, with that mark and its gate upwind of the start for a wind from twd.
     *  Any other course comes back as it is. */
    function place(course, twd) {
        if (!course || !course.windward || twd == null) return course;
        var out = {}, k; for (k in course) out[k] = course[k];
        out.twd = E.norm(twd);
        out.marks = course.marks.map(function (m) {
            if (!m.up) return m;
            var p = E.offset(course.start, out.twd, m.up * 1852), c = {}, j; for (j in m) c[j] = m[j];
            c.lat = p.lat; c.lon = p.lon; return c;
        });
        return out;
    }
    /** Where the tide forecast ends (122.78 W) or has gaps: said, since the route takes it as none there. */
    function noTideWords(legs) { return legs.some(function (l) { return l.noTide > 0.03; }) ? 'Part of this course has no tide forecast: the route takes it as no tide there' : null; }

    /** How far the forecast is off our wind here and now, deg, or null. Ours is its 20 min mean; over the water with instruments: give the tide. */
    function forecastOff(st, fc, tide) {
        var f = fc && fc(st.lat, st.lon, st.t);
        return f ? E.wrap(E.overWater(f, tide && tide.at(st.lat, st.lon, st.t), 1).twd - (st.mean == null ? st.twd : st.mean)) : null;
    }

    /** What the forecast has the wind do on the way to the mark, in words, or null under 6 deg: now and at the biggest change, at the place
     *  we are (how it differs across the Bay is in the route, not here). up: a beat; plain: the plan is the forecast's own, all of it counts. */
    function coming(fc, at, t1, up, plain, clock, off) {
        var a = fc && fc(at.lat, at.lon, at.t), top = 0, when = 0;
        if (!a) return null;
        for (var t = at.t + 600; t <= t1 && t <= at.t + 10800; t += 600) { var d = E.wrap(fc(at.lat, at.lon, t).twd - a.twd); if (Math.abs(d) > Math.abs(top) + 1) { top = d; when = t; } }
        if (Math.abs(top) < 6) return null;
        var side = top > 0 ? 'right' : 'left', n = plain ? top : E.trust(off).shift * top;
        off = Math.round(Math.abs(off));
        if (Math.abs(n) < 3) return off > 15 ? 'The forecast is ' + off + '° off our wind, so the shift it has coming (' + Math.round(Math.abs(top)) + '° ' + side + ') is not counted on' : null;
        return 'Forecast: the wind goes ' + Math.round(Math.abs(top)) + '° ' + side + ' ' + clock(when) + (up ? ', which favours going ' + side + ' first' : '') + (plain ? '' : '. The route counts on ' + Math.round(Math.abs(n)) + '° of it: such shifts often come short');
    }
    function inMin(t0) { return function (t) { var m = Math.round((t - t0) / 60); return 'in ' + (m < 90 ? m + ' min' : (m / 60).toFixed(1) + ' h'); }; }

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
                    return { kind: 'tack', main: word + ' NOW', sub: shut ? 'no room ahead' : tk.time != null && tk.time < C.GAIN_S ? 'fewer turns from here' : 'saves ' + secs(tk.time == null ? tk.gain : tk.time), why: why, conf: tk.agree === 1 ? 'high' : 'fair' };
                }
                // a shore, a closed area or the layline makes its own case; a turn for tide or shift must also stand up by itself
                var forced = first && (first.why === 'shore' || first.why === 'zone' || first.why === 'layline');
                var now = first && first.t - st.t < 5;
                if (now && forced && (!tk || tk.gain > -C.EARLY_LOSS_S)) { last = 'tack'; return { kind: 'tack', main: word + ' NOW', sub: WHY[first.why], why: why, conf: 'fair' }; }
                if (now) first = p.turns[1];                                     // the route would turn now, but not for a clear gain: not said
                if (first && first.t - st.t < C.COUNTDOWN_S && (forced || !tk || first.t - st.t > C.HOLD_S || tk.gain > -C.EARLY_LOSS_S)) {
                                        last = 'count';
                    return { kind: 'count', main: word + ' in ' + mmss(first.t - st.t), at: first.t, sub: WHY[first.why], why: why, conf: 'fair' };
                }
                last = 'hold';
                var sure = tk && tk.hold >= C.AGREE;
                return { kind: 'hold', main: 'HOLD', sub: now ? 'no clear gain in turning yet' : first ? 'next ' + word.toLowerCase() + ' in ' + Math.round((first.t - st.t) / 60) + ' min, ' + WHY[first.why] : 'laying ' + mark.name, why: why, conf: sure ? 'high' : 'fair' };
            }
        };
    }

    /** Why, in plain words, each with a number behind it. Never a cause we can't see. */
    function reasons(st, mark, p, fleet, timing, up) {
        var out = [], saves = p.tack && (p.tack.time == null ? p.tack.gain : p.tack.time), path = p.course.legs[0].path, brg = E.bearing(st, mark), h = null;
        var here = p.tideNow.at(st.lat, st.lon, st.t), a = along(p.tideNow, path, brg);
        if (here && a != null) {
            h = here.e * Math.sin(brg * Math.PI / 180) + here.n * Math.cos(brg * Math.PI / 180);
            out.push('Tide toward the mark: ' + kn(h) + ' here, ' + kn(a) + ' on average along the route');
        }
        if (p.tack && p.tack.paths && p.tack.paths.keep && p.tack.paths.turn) {
            var k1 = along(p.tideNow, early(p.tack.paths.keep), brg), k2 = along(p.tideNow, early(p.tack.paths.turn), brg);
            if (k1 != null && k2 != null && Math.abs(k2 - k1) >= 0.2) out.push('Next 10 min: ' + Math.abs(k2 - k1).toFixed(1) + ' kn better tide by ' + (k2 > k1 ? (up ? 'tacking' : 'gybing') : 'holding on'));
        }
        if (p.tack && saves > 0 && saves < 900) out.push((up ? 'A tack' : 'A gybe') + ' costs us about ' + Math.round(p.tack.cost) + ' s of slowing down; the gain shown is what is left after it');
        var inshore = p.turns.filter(function (u) { return u.why === 'shore'; }).length;
        if (inshore >= 2 && here && a != null && a > h + 0.1) out.push('Short ' + (up ? 'tacks' : 'gybes') + ' along the shore for the weaker tide: ' + inshore + ' turns at the 100 m margin');
        if (timing && timing.known && timing.shiftS) out.push('The tide is running about ' + Math.abs(Math.round(timing.shiftS / 60)) + ' min ' + (timing.shiftS > 0 ? 'ahead of' : 'behind') + ' its forecast; the route allows for it');
        if (fleet && fleet.gain != null && Math.abs(fleet.gain) >= 0.4) out.push((fleet.gain > 0 ? 'Right' : 'Left') + ' side gaining ' + Math.abs(fleet.gain).toFixed(1) + ' kn toward the mark (' + fleet.left + ' boats left, ' + fleet.right + ' right)');
        if (fleet && fleet.lift) out.push('Wind differs across the course: ' + Math.abs(Math.round(fleet.lift.seen)) + '° ' + (fleet.lift.seen > 0 ? 'further right' : 'further left') + ' on the right-hand side, from the other boats');
        if (st.shift != null && Math.abs(st.shift) >= 5 && up && st.side) {
            // port tack (+1) sails to the right of the wind: a veer (+) takes the bow further from upwind, a header
            var lifted = st.side * st.shift < 0;
            out.push('Wind ' + Math.abs(Math.round(st.shift)) + '° ' + (st.shift > 0 ? 'right' : 'left') + ' of its 20 min average: we are ' + (lifted ? 'lifted' : 'headed') +
                (p.tack && Math.abs(saves) < 900 ? '. Tacking on it now: ' + (saves >= C.GAIN_S ? 'gains ' + secs(saves) : saves > 0 ? 'only ' + Math.round(saves) + ' s' : 'loses ' + secs(-saves)) : ''));
        }
        return out;
    }
    function secs(x) { return x > 120 ? 'over 2 min' : 'about ' + Math.round(x / 5) * 5 + ' s'; }      // past 2 min it is a wall ahead, not a measurement
    function early(path) { return path.filter(function (q) { return q.t <= path[0].t + 600; }); }
    function kn(x) { return Math.abs(x).toFixed(1) + ' kn ' + (x >= 0 ? 'with us' : 'against'); }

    // The big choice on this Bay, above all against the tide: city side, middle or north. Lines to cross, each with its three doors.
    var DOORS = [{ name: 'at the bridge', lon: -122.4783, at: [37.8158, 37.8197, 37.8238] },
                 { name: 'off the city front', lon: -122.4450, at: [37.8115, 37.8220, 37.8340] },
                 { name: 'off Fort Mason', lon: -122.4200, at: [37.8130, 37.8205, 37.8340] }], SIDES = ['city side', 'middle', 'north side'];
    /** Which side, and when to cross. The nearest of those lines between us and the mark, and the bridge too if that is
     *  also on the way, every pair of doors sailed: -> {lines: [name], lon (of the last), best: [door per line],
     *  options: [{seq, loss}], loss: [per door of the last line, s behind the best], tide: [there, kn toward the mark],
     *  cross: {t, to} | null (when the best one crosses mid-channel for good)} | null
     *  main: the leg's route as planned. Its side is then the best, and the others are held against it. */
    /** A leg of many hours (down the coast): what to do now is weighed to a point of its route `s` seconds on, not to the finish: every way
     *  there is the same from then, and the search is ten times shorter. -> {mark, leg} */
    function ahead(leg, mark, s) {
        if (!leg.ok || E.dist(leg.path[0], mark) < E.COAST_M) return { mark: mark, leg: leg };
        var i = 1; while (i < leg.path.length - 1 && leg.path[i].t < leg.path[0].t + s) i++;
        var p = leg.path[i], l = {}; for (var k in leg) l[k] = leg[k];
        l.path = leg.path.slice(0, i + 1); l.t = p.t;
        return { mark: { name: mark.name, lat: p.lat, lon: p.lon }, leg: l, part: true };
    }
    var AHEAD_S = 7200;
    function doors(st, mark, env, opt, main) {
        if (st.lat < 37.7) return null;                                      // down the coast she is west of the Gate too, and long past it
        var L = DOORS.filter(function (d) { return (st.lon - d.lon) * (mark.lon - d.lon) < 0 && Math.abs(st.lon - d.lon) > 0.007 && Math.abs(mark.lon - d.lon) > 0.02; })
            .sort(function (a, b) { return Math.abs(a.lon - st.lon) - Math.abs(b.lon - st.lon); });
        if (!L.length) return null;
        if (L.length === 3) L.splice(1, 1);                                  // the bridge is always at one end
        var all = [], best = null, tide = [null, null, null], w = mark.lon < st.lon ? -1 : 1, last = L[L.length - 1];
        // o: {seq, legs}: sail on to line k's doors, then the mark
        (function on(at, k, seq, path) {
            if (k === L.length) { var m = E.solveLeg(at, mark, env, { worth: C.TURN_S }); if (m.ok) all.push({ seq: seq, t: m.t, path: path.concat(m.path) }); return; }
            L[k].at.forEach(function (lat, i) {
                var d = { lat: lat, lon: L[k].lon }, r = E.solveLeg(at, d, env, k || !opt ? { worth: C.TURN_S } : opt);
                if (!r.ok) return;
                if (k === L.length - 1 && !tide[i]) { var q = env.tide.at(lat, d.lon, r.t); tide[i] = q ? q.e * w : null; }
                on({ lat: lat, lon: d.lon, t: r.t, side: r.path[r.path.length - 1].side }, k + 1, seq.concat(i), path.concat(r.path));
            });
        })(st, 0, [], []);
        all.forEach(function (o) { o.turns = E.turnsOf(o.path).length; });
        all.sort(function (a, b) { return a.t + C.TURN_S * a.turns - b.t - C.TURN_S * b.turns; });
        if (!(best = all[0])) return null;
        // the leg as a whole is searched in coarse steps, and sailed by way of the Gate's sides it can come out quicker: then that is the
        // plan (route), unless it starts on the other tack, which is for the tack advice to say
        var route = null, turns0 = main && E.turnsOf(main.path).length;
        if (main && best.t + C.TURN_S * best.turns < main.t + C.TURN_S * turns0 - (E.dist(st, mark) > 12000 ? 0 : 5) && best.path[1].side === main.path[1].side) { route = best; main = null; }
        if (main) {
            var by = L.map(function (d) {                                    // the door of each line the planned route goes by
                for (var i = 1; i < main.path.length; i++) if ((main.path[i - 1].lon - d.lon) * (main.path[i].lon - d.lon) <= 0) {
                    var x = d.at.map(function (lat) { return Math.abs(lat - main.path[i].lat); });
                    return x.indexOf(Math.min.apply(null, x));
                }
                return -1;
            }).join();
            var same = all.filter(function (o) { return o.seq.join() === by; })[0];
            if (same) { best = same; same.t = main.t; same.turns = E.turnsOf(main.path).length; }
        }
        var loss = [0, 1, 2].map(function (i) { var o = best.seq[L.length - 1] === i ? best : all.filter(function (x) { return x.seq[L.length - 1] === i; })[0]; return o ? o.t - best.t : Infinity; });
        // mid-channel runs level with the middle door of the bridge; the last time over it before the last line
        var cross = null, MID = DOORS[0].at[1], end = best.seq[L.length - 1];
        if (end !== 1) best.path.forEach(function (p, i) {
            var o = best.path[i - 1];
            if (o && (p.lon - last.lon) * (st.lon - last.lon) >= 0 && (o.lat - MID) * (p.lat - MID) < 0 && p.lat > MID === (end === 2)) cross = { t: p.t, to: end };
        });
        return { lines: L.map(function (d) { return d.name; }), lon: last.lon, best: best.seq, options: all.map(function (o) { return { seq: o.seq, loss: o.t - best.t, turns: o.turns - best.turns, path: o.path }; }), loss: loss, tide: tide, cross: cross, route: route };
    }
    /** The other route against ours: less time first, then fewer turns. Always which and by how much, never "either". */
    function against(loss, turns) {
        var m = Math.abs(loss) < 5 ? 'same time' : mmss(Math.abs(loss)) + (loss > 0 ? ' slower' : ' faster');
        return !turns ? m : m + (loss <= -5 && turns > 0 ? ' but ' : ', ') + Math.abs(turns) + (turns > 0 ? ' more' : ' fewer') + (Math.abs(turns) > 1 ? ' turns' : ' turn');
    }
    // how far the second path strays from the first, m, and where
    function apart(a, b) {
        var top = { d: 0, at: null };
        b.forEach(function (p) { var d = Math.min.apply(null, a.map(function (q) { return E.dist(p, q); })); if (d > top.d) top = { d: d, at: { lat: p.lat, lon: p.lon } }; });
        return top;
    }
    /** The second route for the map: the best by another side of the channel, else two: [ours, other, its name].
     *  -> {path, at (where it is furthest from ours), loss, turns, says} | null */
    function second(main, d, two) {
        var o = d && d.options.filter(function (x) { return x.seq.join() !== d.best.join() && apart(main.path, x.path).d > 400; })[0], name = '';
        if (o) { for (var k = 0; o.seq[k] === d.best[k]; k++); name = SIDES[o.seq[k]] + ' ' + d.lines[k]; }
        else if (two && two[0] && two[1] && apart(main.path, two[1].path).d > 400) {
            o = { path: two[1].path, loss: two[1].t - two[0].t, turns: E.turnsOf(two[1].path).length - E.turnsOf(two[0].path).length };
            name = two[2];
        }
        if (!o || o.loss > 600) return null;
        return { path: o.path, at: apart(main.path, o.path).at, loss: o.loss, turns: o.turns, says: name.charAt(0).toUpperCase() + name.slice(1) + ': ' + against(o.loss, o.turns) };
    }
    /** No such line on the way: past the leg's first quarter or its middle, to either side of our own route.
     *  -> [route, the best of them, its name] for second(), or null */
    function beside(st, mark, env, main) {
        var D = E.dist(st, mark), brg = E.bearing(st, mark), best = null;
        if (D < 2000) return null;
        [0.25, 0.5].forEach(function (f) {
            var near = Infinity, at = null;
            main.path.forEach(function (p) { var d = Math.abs(E.dist(st, p) * Math.cos((E.bearing(st, p) - brg) * Math.PI / 180) - f * D); if (d < near) { near = d; at = p; } });
            [-90, 90].forEach(function (side) {
                var d = [800, 550].map(function (m) { return E.offset(at, brg + side, m); }).filter(function (q) { return env.water.at(q.lat, q.lon) === 0; })[0];
                if (!d) return;
                var a = E.solveLeg(st, d, env, { worth: C.TURN_S, coarse: 1.4 });
                if (!a.ok) return;
                var b = E.solveLeg({ lat: d.lat, lon: d.lon, t: a.t, side: a.path[a.path.length - 1].side }, mark, env, { worth: C.TURN_S, coarse: 1.4 });
                if (!b.ok) return;
                var o = { path: a.path.concat(b.path), t: b.t }, way = E.norm(brg + side);
                o.cost = o.t + C.TURN_S * E.turnsOf(o.path).length;
                o.name = 'further ' + ['north', 'east', 'south', 'west'][Math.round(way / 90) % 4];
                if (!best || o.cost < best.cost) best = o;
            });
        });
        return best && [main, best, best.name];
    }
    // in words, a line for each
    function doorWords(d, now) {
        function cost(q) { var o = d.options.filter(function (x) { return x.seq.join() === q.join(); })[0]; return o ? against(o.loss, o.turns) : 'no way through'; }
        function seqWords(q) { return q.length === 1 || q[0] === q[1] ? (q.length > 1 ? 'stay ' : '') + SIDES[q[0]] : SIDES[q[0]] + ' ' + d.lines[0] + ', ' + SIDES[q[1]] + ' ' + d.lines[1]; }
        var out = [];
        if (d.lines.length === 1) {
            out.push(SIDES[d.best[0]] + ' ' + d.lines[0] + ' is best');
            SIDES.forEach(function (s, i) { out.push(s + ': ' + (i === d.best[0] ? 'best' : cost([i])) + (d.tide[i] == null ? '' : ', tide ' + kn(d.tide[i]))); });
        } else {
            out.push('Best: ' + seqWords(d.best));
            [[0, 0], [0, 2], [2, 2], [2, 0]].forEach(function (q) {
                if (q.join() === d.best.join()) return;
                out.push(seqWords(q) + ': ' + cost(q));
            });
            var T = SIDES.map(function (s, i) { return d.tide[i] == null ? null : s + ' ' + kn(d.tide[i]); }).filter(Boolean);
            if (T.length) out.push('Tide ' + d.lines[1] + ' when we get there: ' + T.join(', '));
        }
        if (d.cross) out.splice(1, 0, 'Cross to the ' + SIDES[d.cross.to] + ' in about ' + Math.max(1, Math.round((d.cross.t - now) / 60)) + ' min');
        return out;
    }

    /** Before the start: the course as forecast, and which side of the first leg to take. st: {t (the start), lat, lon, twd, tws}.
     *  -> as look(), with say.kind 'plan', and alt: the other side's path. Two starts, on starboard (left first) and on
     *  port (right first), each held 4 min, over the same what-ifs as in the race. */
    /** Too little wind to beat the tide, and the search gybes on the spot to stay where it is: the longest stretch of 25 min or
     *  more within 400 m, made one slow line without its gybes. -> {path, stall: {from, to} or null} */
    function calm(path) {
        var a = 0, b = 0;
        for (var i = 0; i < path.length; i++) {
            for (var j = i; j + 1 < path.length && E.dist(path[i], path[j + 1]) < 400; j++);
            if (path[j].t - path[i].t > path[b].t - path[a].t) { a = i; b = j; }
        }
        if (path[b].t - path[a].t < 1500) return { path: path, stall: null };
        return { path: path.slice(0, a + 1).concat(path.slice(b)), stall: { from: path[a].t, to: path[b].t } };
    }
    // the way not taken in light air, and what it would win or lose
    function otherWay(o) {
        function by(m) { return Math.abs(m) < 1 ? 'the same' : Math.abs(m) + ' min ' + (m > 0 ? 'faster' : 'slower'); }
        return (o.long ? 'the long way' : 'the straighter way') + ': ' + by(o.by[0]) + ' as forecast, ' + by(o.by[1]) + ' with 1 kn more wind';
    }
    function prestart(inp, data) {
        function after(t) { return inMin(inp.st.t)(t).replace('in ', '') + ' after the start'; }
        var st = inp.st, marks = inp.marks, mark = marks[0], out = { t: st.t, plan: true, say: { kind: 'plan', main: '', sub: '', why: [] } };
        var tide = E.makeTide(data.layers);
        if (st.lat > E.TIDE_SOUTH && !tide.at(st.lat, st.lon, st.t)) { out.say.sub = out.why = 'No tide forecast for the start'; return out; }
        function env(c) {
            var ground = E.makeWind({ twd: E.norm(st.twd + (c.twd || 0)), tws: st.tws, lat: st.lat, lon: st.lon, t: st.t, fc: c.still && data.fc ? function (lat, lon) { return data.fc(lat, lon, st.t); } : data.fc, plain: st.forecast }),
                T = !c.tide ? tide : { at: function (lat, lon, t) { var q = tide.at(lat, lon, t); if (!q) return q; var k = 1 + c.tide / Math.max(0.35, Math.hypot(q.e, q.n)); return { e: q.e * k, n: q.n * k }; } };
            function sea(kn) { return { water: data.water, polar: data.polar, tide: T, wind: E.waterWind(function (lat, lon, t) { var w = ground(lat, lon, t); return { twd: w.twd, tws: w.tws + kn }; }, T) }; }
            var e = sea(0);
            e.more = sea;
            return e;
        }
        function leg(side, c) { return E.solveLeg({ lat: st.lat, lon: st.lon, t: st.t, side: side }, mark, env(c), { hold: 240, coarse: 1.4 }); }
        var up = Math.abs(E.wrap(E.bearing(st, mark) - st.twd)) < 60, gains = [], two = {};
        // and one more: the forecast's shifts do not come
        if (up) CASES.concat(data.fc ? { still: true } : []).forEach(function (c, i) {
            var l = leg(-1, c), r = leg(1, c);
            if (!i) two = { left: l, right: r };
            if (l.ok && r.ok) gains.push(l.t - r.t);                        // + : right is quicker
        });
        var g = gains.length ? median(gains) : null, right = g > 0, agree = gains.filter(function (x) { return x > 0 === right; }).length;
        var course = E.solveCourse({ lat: st.lat, lon: st.lon, t: st.t, side: g == null ? 0 : right ? 1 : -1 }, marks, env({}), { hold: g == null ? 0 : 240, plain: true, slow: true, fine: st.tws < 8, worth: C.TURN_S });
        // the leg it could not plan, for the map: from is where that leg starts
        if (!course.ok) out.stuck = { leg: course.leg, why: course.why, ends: course.ends || null, foul: course.foul || 0, from: course.leg ? marks[course.leg - 1] : { lat: st.lat, lon: st.lon } };
        // a mark set upwind of the start, in a wind that puts it ashore
        if (!course.ok && /on land/.test(course.why) && marks[course.leg].up) course.why = 'in this wind the windward mark would be on the shore, so expect another course';
        if (!course.legs.length) { out.why = out.say.sub = 'No route: ' + course.why; return out; }
        course.legs.forEach(function (l) { var c = l.wait ? { path: l.path, stall: null } : calm(l.path); l.path = c.path; l.stall = c.stall; });
        var gate = course.legs.map(function (l, i) {
            if (l.other || l.wait || i && E.dist(l.path[0], marks[i]) < 12000) return null;
            var far = ahead(l, marks[i], AHEAD_S), d = doors(i ? l.path[0] : st, far.mark, env({}), null, far.leg);
            if (!far.part) reroute(course, i, d);
            return d;
        });
        out.legs = course.legs.map(function (l) { return { t: l.t, stall: l.stall, noTide: l.noTide, open: openLine(data.water, l.path), path: l.path, other: l.other && { path: l.other.path, says: otherWay(l.other) } }; });
        // the way home: the engine from harbor to harbor, straight into the wind as we did in 2024 and 2025, to compare
        if (data.water.motor && course.ok) {
            var en = env({}), W0 = data.water, all = E.solveLeg({ lat: st.lat, lon: st.lon, t: st.t, side: 0 }, mark, { water: { at: W0.at, land: W0.land, motor: { below: 99, kn: W0.motor.kn } }, polar: en.polar, tide: en.tide, wind: en.wind }, { slow: true, coarse: 1.4 });
            if (all.ok) out.legs[0].engine = all.t - st.t;
        }
        out.eta = course.ok ? course.eta : null; out.why = course.ok ? null : course.why;
        out.turns = E.turnsOf(course.legs[0].path);
        explain({ course: course, turns: out.turns }, st, mark, data.water, tide);
        out.wind = { twd: st.twd, tws: st.tws, shift: null }; out.up = up; out.gains = gains;
        if (g == null) out.say.sub = 'first leg is not a beat: no side to choose';
        else out.say.sub = 'go ' + (right ? 'right' : 'left') + ' first, ' + (Math.abs(g) < 10 ? 'by a few seconds' : secs(Math.abs(g)) + ' faster than ' + (right ? 'left' : 'right')) + (agree < 0.75 * gains.length && Math.abs(g) >= 10 ? ' (in ' + agree + ' of ' + gains.length + ' what-ifs)' : '');
        var W = out.say.why, brg = E.bearing(st, mark);
        if (out.stuck) W.push('No route from ' + out.stuck.from.name + ' to ' + marks[course.leg].name + ': ' + course.why + (out.stuck.foul ? '. More wind, or another start time, changes this' : ''));
        if (st.tws < 5) W.push('Only ' + Math.round(st.tws) + ' kn of wind: the tide decides nearly everything, and times can be far out');
        course.legs.forEach(function (l, i) { if (l.stall) W.push('To ' + marks[i].name + ', the boat hardly moves for ' + Math.round((l.stall.to - l.stall.from) / 60) + ' min: the tide is as strong as the wind can push it'); });
        course.legs.forEach(function (l, i) { if (l.other) W.push('To ' + marks[i].name + ', ' + otherWay(l.other)); });
        course.legs.forEach(function (l, i) { if (l.wait) W.unshift('Too little wind against the tide for the leg to ' + marks[i].name + ': the plan waits at anchor about ' + (l.wait < 5400 ? Math.round(l.wait / 60) + ' min' : Math.round(l.wait / 360) / 10 + ' h') + ' before it' + (l.drift ? '. Drifting round in the dying wind would be ' + Math.round(Math.abs(l.t - l.drift.t) / 60) + ' min ' + (l.drift.t <= l.t ? 'sooner' : 'later') + ' at best' : '')); });
        out.wait = course.legs.reduce(function (a, l) { return a + (l.wait || 0); }, 0);
        // a leg that goes a long way round has to say why, and so has one that could have
        course.legs.forEach(function (l, i) {
            var o = l.short || l.long, a = l.path[0], b = E.bearing(a, marks[i]);
            function told(x) { var k = along(tide, x.path, b); return Math.round((x.t - a.t) / 60) + ' min' + (k == null ? '' : ', tide ' + kn(k)); }
            if (l.long) W.push('To ' + marks[i].name + ' the short way: ' + told(l) + '. The long way round: ' + told(l.long) + ', too little gained to lean on the forecast for');
            else if (l.short) W.push('To ' + marks[i].name + ' the long way round is faster: ' + told(l) + '. The short way: ' + told(l.short));
            else if (l.short === false) W.push('To ' + marks[i].name + ' the long way round: ' + told(l) + '. The short way: the tide there is too strong for this wind');
        });
        if (g != null && Math.abs(g) >= 10) W.push('Starting on ' + (right ? 'port' : 'starboard') + ' and going ' + (right ? 'right' : 'left') + ' is quicker to ' + mark.name + ' in ' + agree + ' of ' + gains.length + ' what-ifs (tide and wind a little off' + (data.fc ? ', or the forecast shift not coming' : '') + ')');
        var fcast = coming(data.fc, st, course.legs[0].t, up, st.forecast, after, forecastOff(st, data.fc, null)); if (fcast) W.push(fcast);
        var gap = noTideWords(course.legs); if (gap) W.push(gap);
        if (two.left && two.left.ok && two.right.ok) {
            var a = along(tide, early(two.left.path), brg), b = along(tide, early(two.right.path), brg);
            W.push('Tide toward the mark, first 10 min: ' + kn(a) + ' going left, ' + kn(b) + ' going right');
        }
        var first = course.legs[0], o1 = first.long || first.short;
        out.doors = gate[0] || doors(st, mark, env({}), null, first);
        out.alt = first.other || first.wait ? null : second(first, out.doors, o1 ? [first, o1, first.long ? 'the long way' : 'the short way'] : two.left && two.left.ok && two.right.ok ? right ? [two.right, two.left, 'left first'] : [two.left, two.right, 'right first'] : null);
        // the Gate again on the way home: the same choice, at the tide there will be then
        course.legs.forEach(function (l, i) {
            var d = i && !out.home && gate[i], o = d && d.lines.indexOf('at the bridge') >= 0 && second(l, d, null);
            if (!d || d.lines.indexOf('at the bridge') < 0) return;
            d.cross = null;                                              // hours away: the map shows where, a countdown would not hold
            out.home = { i: i, doors: d };
            if (o) { out.legs[i].other = { path: o.path, at: o.at, says: o.says }; W.push('Through the Gate to ' + marks[i].name + ', the other way. ' + o.says); }
        });
        if (marks.some(function (k) { return k.lon < -122.57; })) W.unshift('Not in this plan: depth and swell. In a big swell keep the route off the Potato Patch (Four Fathom Bank)');
        // the tide each leg will meet: it turns while we race
        course.legs.forEach(function (l, i) {
            var x = along(tide, l.path, E.bearing(l.path[0], marks[i]));
            if (x != null && !marks[i].finish) W.push('To ' + marks[i].name + ': tide ' + kn(x) + ', ' + Math.round((l.t - l.path[0].t) / 60) + ' min');
        });
        return out;
    }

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

    /** A shore station's last three readings as one, or null when the newest is over 25 min old: an old wind is worse than none.
     *  s: {lat, lon, name, wind: [{t, twd, tws}]} over the ground -> {name, twd, tws, t: of the newest, gate: the wind to expect on the
     *  water near the Gate, Fort Point only: 1.6 times and 20 deg right of its own. Shown, never steered by: docs/navigator.md} */
    var SHORE_OLD_S = 1500;
    function shoreNow(s, t) {
        var W = s ? s.wind.filter(function (w) { return w.t <= t && w.t > t - SHORE_OLD_S; }).slice(-3) : [], e = 0, n = 0;
        if (!W.length) return null;
        W.forEach(function (w) { e += w.tws * Math.sin(w.twd * Math.PI / 180); n += w.tws * Math.cos(w.twd * Math.PI / 180); });
        var twd = E.norm(Math.atan2(e, n) * 180 / Math.PI), tws = Math.hypot(e, n) / W.length;
        return { name: s.name, twd: twd, tws: tws, t: W[W.length - 1].t, gate: s.name === 'Fort Point' ? { twd: E.norm(twd + 20), tws: tws * 1.6 } : null };
    }

    /** Everything, from one set of inputs: what the worker, the tests and tools/nav_backtest.mjs all run.
     *  inp: {st: {t, lat, lon, side, bad}, marks, tide: samples, wind: samples, own: pts, boats}; data: {water, polar, layers, fc}; voice: create(). */
    function look(inp, data, voice) {
        var st = inp.st, w = windTrend(inp.wind, st.t), raw = E.makeTide(data.layers), out = { t: st.t };
        if (!w && !st.bad) st.bad = 'No wind yet';
        if (!st.bad && st.lat > E.TIDE_SOUTH && !raw.at(st.lat, st.lon, st.t)) st.bad = 'No tide forecast for this place and time';
        out.timing = tideTiming(inp.tide, raw, st.t);
        if (!w || !inp.marks.length || st.lat == null) { out.say = { kind: 'none', main: '', sub: !inp.marks.length ? 'Course finished' : st.bad || 'No position yet', why: [] }; return out; }
        st.twd = w.twd; st.tws = w.tws; st.shift = w.shift; st.mean = w.was;
        var mark = inp.marks[0], up = Math.abs(E.wrap(E.bearing(st, mark) - st.twd)) < 90;
        out.wind = w;
        out.fleet = fleetSides(inp.boats, inp.own, { now: st.t, twd: w.twd, tws: w.tws, up: up, mark: mark, boat: st, tide: E.makeTide(data.layers, { shiftS: out.timing.shiftS }), polar: data.polar });
        var p = plan(st, inp.marks, { water: data.water, polar: data.polar, layers: data.layers, fc: data.fc, timing: out.timing, lift: out.fleet.lift });
        out.say = voice.say(st, mark, p, out.fleet, out.timing);
        var fcast = p.ok && coming(data.fc, st, p.course.legs[0].t, up, false, inMin(st.t), forecastOff(st, data.fc, st.backup ? null : p.tideNow)); if (fcast) out.say.why.push(fcast);
        var gap = p.ok && noTideWords(p.course.legs); if (gap) out.say.why.push(gap);
        if (p.ok) {
            out.legs = p.course.legs.map(function (l) { return { t: l.t, noTide: l.noTide, open: openLine(data.water, l.path), path: l.path }; });
            out.eta = p.course.ok ? p.course.eta : null; out.why = p.course.ok ? null : p.course.why;
            out.turns = p.turns; out.tack = p.tack; out.doors = p.doors; out.alt = p.alt;
        } else out.why = p.why;
        out.up = up;
        return out;
    }

    /** No land on the straight line of a leg: only then is it a way to compare with */
    function openLine(water, path) {
        var a = path[0], b = path[path.length - 1], n = Math.ceil(E.dist(a, b) / 40);
        for (var i = 0; i <= n; i++) if (water.land(a.lat + (b.lat - a.lat) * i / n, a.lon + (b.lon - a.lon) * i / n)) return false;
        return true;
    }
    // ---- the plan as a person would tell it, for the i button ----
    /** Places the crew knows: [name, lat, lon, how near counts, m] */
    var PLACES = [['Alcatraz', 37.8267, -122.423, 1100], ['the south end of Angel Island', 37.853, -122.419, 1500], ['the west side of Angel Island', 37.861, -122.445, 1000],
        ['Treasure Island', 37.827, -122.372, 1500], ['Pier 39', 37.811, -122.411, 900], ['Fort Mason', 37.807, -122.432, 900], ['Crissy Field', 37.8065, -122.46, 900],
        ['the south tower', 37.8145, -122.4775, 500], ['the north tower', 37.8255, -122.4795, 500], ['the middle of the bridge', 37.82, -122.4785, 400], ['Yellow Bluff', 37.8375, -122.47, 900],
        ['Sausalito', 37.856, -122.478, 1200], ['Point Diablo', 37.82, -122.4995, 900], ['Bonita Cove', 37.821, -122.515, 900], ['Point Bonita', 37.8156, -122.5296, 1200],
        ['Baker Beach', 37.795, -122.485, 1000], ['Mile Rocks', 37.7928, -122.5104, 1200]];
    var ISLANDS = [['Alcatraz', 37.8267, -122.423, 1100], ['Angel Island', 37.853, -122.419, 1300], ['Treasure Island', 37.827, -122.372, 1700]];
    var WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
    function compass(d) { return WAYS[Math.round(E.norm(d) / 45) % 8]; }
    /** A mark's name without its code on the course list: "PB Four Fathom Bank" -> "Four Fathom Bank" */
    function plainName(k) { return k.finish ? 'the finish' : k.name === 'Gate' ? 'the gate' : k.name.replace(/^([A-Z]|[A-Z]?\d+o?|PB|OB|TE) (?=\S)/, '').replace(/ (1DR|SF)$/, '').replace(/^Lightship buoy$/, 'the Lightship').replace(/^(Windward|Leeward) mark$/, function (x) { return 'the ' + x.toLowerCase(); }); }
    function toThe(x) { return Math.round(x / 0.1) / 10; }
    function spot(p, mark) {
        var best = null, near = 1;
        PLACES.forEach(function (q) { var d = E.dist(p, { lat: q[1], lon: q[2] }) / q[3]; if (d < near) { near = d; best = q[0]; } });
        if (best && mark.name && plainName(mark).indexOf(best) >= 0) best = null;      // not 'as far as Yellow Bluff' on the way to Yellow Bluff
        if (best) return (/^the middle/.test(best) ? 'at ' : 'off ') + best;
        var m = E.dist(p, mark) / 1852;
        return m < 0.2 ? 'close to the mark' : toThe(m).toFixed(1) + ' nm ' + compass(E.bearing(mark, p)) + ' of the mark';
    }
    /** In or out, at each headland still ahead on a leg down the coast: how far off our route passes, and what it costs to the finish to pass 2 nm or more
     *  closer in, or 3 nm or more further out: the best way that does, by the same search. Seconds.
     *  -> [{name, t, lat, lon, off: nm, near, far: {loss, nm: how much, tws: the wind there then} or null, tws: ours}]. near is null where the coast, or the room we keep from it, is in the way. */
    var CLOSER_NM = 2, FURTHER_NM = 3;
    function inOrOut(st, legs, marks, data) {
        var leg = legs[legs.length - 1], path = leg.path, first = path[0], mark = marks[marks.length - 1], out = [], o = { worth: C.TURN_S, slow: true }, home = mark.lat > 37.4;
        if (E.dist(first, mark) < 20000 || (home ? first.lat > 37.55 : first.lat < 36.66)) return out;
        var tide = E.makeTide(data.layers), ground = E.makeWind({ twd: st.twd, tws: st.tws, lat: st.lat, lon: st.lon, t: st.t, fc: data.fc, plain: st.forecast, half: C.HALF_S }), env = { water: data.water, polar: data.polar, tide: tide, wind: st.forecast || st.backup ? E.waterWind(ground, tide) : ground };
        function cross(p, lat) { for (var i = 1; i < p.length; i++) if (p[i - 1].lat > lat !== p[i].lat > lat) { var a = p[i - 1], b = p[i], f = (a.lat - lat) / (a.lat - b.lat); return { lat: lat, lon: a.lon + f * (b.lon - a.lon), t: a.t + f * (b.t - a.t) }; } return null; }
        function go(gate) { var k = { gate: gate }; for (var x in o) k[x] = o[x]; var l = E.solveLeg({ lat: first.lat, lon: first.lon, t: first.t, side: first.side || 0 }, mark, env, k); return l.ok ? l : null; }
        var free = go(null), base = Math.min(leg.t, free ? free.t : Infinity);
        function miles(p) { var m = 0; for (var i = 1; i < p.length; i++) m += E.dist(p[i - 1], p[i]); return m / 1852; }
        // the turn for Monterey: where the route is furthest to seaward of the straight line from Ano Nuevo (or from us, later) to the finish
        function turnIn() {
            var a = cross(path, 37.109) || { lat: 37.109, lon: -122.42 }, B = E.bearing(a, mark), best = null, d = 1852;
            path.forEach(function (q) { if (q.lat > a.lat || q.lat < 36.68) return; var x = E.dist(a, q) * Math.sin(E.wrap(E.bearing(a, q) - B) * Math.PI / 180); if (x > d) { d = x; best = q; } });
            return best === first ? null : best;                              // turned already
        }
        var turn = home ? null : turnIn(), ownNm = miles(path);
        (home ? COAST.slice(0, 4).reverse() : COAST).forEach(function (k) {
            var bend = k[0] === 'Santa Cruz' && turn; if (bend) k = [k[0], turn.lat, k[2], k[1]];
            if (k[0] === 'Point Pinos') return;                               // the finish is round the corner: no choice left
            var own = cross(path, k[1]); if (!own) return;
            var close = E.dist(first, own) < 5000; if (close && !bend) return;             // too close to change it now; the turn is called until we make it
            var dx = 1852 / (111195 * Math.cos(k[1] * Math.PI / 180)), here = env.wind(own.lat, own.lon, own.t).tws;
            function way(gate) { var l = go(gate), c = l && cross(l.path, k[1]); return c ? { loss: Math.max(0, l.t - base), longer: miles(l.path) - ownNm, nm: Math.abs(c.lon - own.lon) / dx, tws: env.wind(c.lat, c.lon, own.t).tws } : null; }
            var inside = own.lon + CLOSER_NM * dx;
            out.push({ name: k[0], t: own.t, lat: own.lat, lon: own.lon, off: E.dist(own, { lat: k[3] || k[1], lon: k[2] }) / 1852, turn: !!bend, straight: !home && k[0] === 'Ano Nuevo' && !turn, tws: here,
                near: !close && data.water.at(k[1], inside) === 0 ? way({ lat: k[1], west: inside, east: 0 }) : null, far: close ? null : way({ lat: k[1], west: -180, east: own.lon - FURTHER_NM * dx }) });
        });
        return out;
    }
    function offWords(nm) { return (nm < 10 ? Math.round(nm * 10) / 10 : Math.round(nm)) + ' nm off'; }
    /** One headland's call, as said on deck: how far off, then what the other ways cost, in miles and wind */
    function callWords(k, met) {
        function cost(w) {
            var m = Math.round(w.loss / 60), d = Math.round(w.longer * 10) / 10, W = [];
            if (Math.abs(d) >= 0.5) W.push(Math.abs(d) + ' nm ' + (d > 0 ? 'longer' : 'shorter'));
            if (Math.abs(w.tws - k.tws) >= 2) W.push(Math.round(w.tws) + ' kn of wind there, not ' + Math.round(k.tws));
            return 'costs ' + (m < 1 ? 'under 1 min' : m + ' min') + (W.length ? ' (' + W.join(', ') + ')' : '');
        }
        var A = [];
        if (k.near) A.push((k.turn ? 'Turning earlier ' : 'Closer in ') + cost(k.near));
        if (k.far) A.push((k.turn ? 'Holding out longer ' : 'Further out ') + cost(k.far));
        return (k.turn ? offWords(k.off) + ' ' + k.name : (k.near || !k.far ? '' : 'stay in, ') + offWords(k.off)) + (met || '') + (A.length ? '. ' + A.join('. ') : '') + (k.straight ? '. From there straight for Monterey' : '');
    }
    /** The whole way down the coast in two sentences: where to be, and the mistake that costs most. [] with no calls */
    function inShort(calls, clock) {
        var P = [], i, j, k, big = null;
        function near(x) { return x.near ? 0 : 1; }
        for (i = 0; i < calls.length; i = j) {
            k = calls[i]; for (j = i + 1; j < calls.length && !k.turn && !calls[j].turn && near(calls[j]) && near(k) && calls[j].name !== 'Santa Cruz'; j++);
            P.push(k.turn ? 'hold out and turn for Monterey at ' + clock(k.t) + ', ' + offWords(k.off) + ' ' + k.name : near(k) ? 'stay in close past ' + calls.slice(i, j).map(function (x) { return x.name; }).join(', ').replace(/, ([^,]*)$/, ' and $1') : 'pass ' + k.name + ' ' + offWords(k.off));
        }
        calls.forEach(function (x) { [[x.near, x.turn ? 'turning for Monterey too early' : 'too close in at ' + x.name], [x.far, x.turn ? 'turning for Monterey too late' : 'too far out at ' + x.name]].forEach(function (w) { if (w[0] && (!big || w[0].loss > big.loss)) big = { loss: w[0].loss, s: w[1] }; }); });
        if (!P.length) return [];
        var s = P.length > 1 ? P.slice(0, -1).join(', ') + ', then ' + P[P.length - 1] : P[0];
        return [s.charAt(0).toUpperCase() + s.slice(1) + '.'].concat(big && big.loss >= 120 ? ['The mistake that costs most: ' + big.s + ', ' + Math.round(big.loss / 60) + ' min.'] : []);
    }
    function callShort(k, clock) { return k.turn ? 'Turn for Monterey ' + clock(k.t) : k.name + ': ' + (k.near ? '' : 'stay in, ') + offWords(k.off); }
    function callName(k) { return k.turn ? 'Turn for Monterey' : k.name; }
    /** What a new forecast changed: null when nothing worth a word. was, now: {eta, calls} */
    function changed(was, now) {
        var W = [], d = was.eta && now.eta ? Math.round((now.eta - was.eta) / 60) : 0;
        now.calls.forEach(function (k) { var b = was.calls.filter(function (x) { return x.name === k.name; })[0]; if (b && Math.abs(b.off - k.off) >= 1.5) W.push(callName(k) + ' now ' + offWords(k.off) + ', was ' + offWords(b.off).replace(/ off$/, '')); });
        if (Math.abs(d) >= 5) W.push('finish ' + Math.abs(d) + ' min ' + (d < 0 ? 'earlier' : 'later'));
        return W.length ? 'New forecast: ' + W.slice(0, 1).concat(Math.abs(d) >= 5 && W.length > 1 ? W.slice(-1) : []).join('; ') : null;
    }
    /** o: {title, start (words) or null in the race, from (words: whose wind), eta, late (why no finish time), legs: the route's, marks: those legs', tideAt(lat, lon, t) -> {e, n} or null,
     *  windAt(lat, lon, t) -> {twd, tws} or null, wind: {twd, tws}, clock(t) -> words, why: the plan's reasons}
     *  -> [[heading, [sentence]]]: the whole race, the hard part, then each leg. Only what the plan holds: nothing is said that was not worked out. */
    // what we pass on the way to Monterey; each from the latitude where it is abeam
    var COAST = [['Point San Pedro', 37.595, -122.522], ['Pillar Point', 37.495, -122.502], ['Pigeon Point', 37.182, -122.394], ['Ano Nuevo', 37.109, -122.338], ['Santa Cruz', 36.951, -122.026], ['Point Pinos', 36.638, -121.934]];
    // the owner, 2 Jan 2027: the spinnaker stays up in 25 kn and a bit, comes down only when much more is forecast, is hard to get down, and has ripped there
    var KITE_TWA = 120, KITE_EYE = 23, KITE_DOWN = 28;
    var GATE_LON = -122.478;
    /** Where the engine runs: [{from, to, at: {lat, lon}}] */
    function stretches(path) {
        var out = [];
        for (var i = 1; i < path.length; i++) if (path[i].motor) { if (i > 1 && path[i - 1].motor) out[out.length - 1].to = path[i].t; else out.push({ from: path[i - 1].t, to: path[i].t, at: path[i - 1] }); }
        return out;
    }
    /** When to leave: the same way for each start. -> [{t, eta, motor: s, top: the most wind on the way, kn}], without those that outlast the wind forecast or meet no tide forecast */
    function leave(st, marks, starts, data) {
        var tide = E.makeTide(data.layers), out = [];
        starts.forEach(function (t) {
            if (!data.fc || !data.fc.covers(t)) return;
            var w = data.fc(st.lat, st.lon, t), g = E.makeWind({ twd: w.twd, tws: w.tws, lat: st.lat, lon: st.lon, t: t, fc: data.fc, plain: true });
            var c = E.solveCourse({ lat: st.lat, lon: st.lon, t: t, side: 0 }, marks, { water: data.water, polar: data.polar, tide: tide, wind: E.waterWind(g, tide) }, { plain: true, slow: true, worth: C.TURN_S, coarse: 1.4 });
            if (!c.ok || !data.fc.covers(c.eta - 1800) || c.legs.some(function (l) { return l.noTide > 0.03; })) return;
            var top = 0; c.legs.forEach(function (l) { l.path.forEach(function (p) { if (data.fc.covers(p.t)) top = Math.max(top, data.fc(p.lat, p.lon, p.t).tws); }); });
            out.push({ t: t, eta: c.eta, top: top, motor: c.legs.reduce(function (a, l) { return a + stretches(l.path).reduce(function (b, m) { return b + m.to - m.from; }, 0); }, 0) });
        });
        return out;
    }
    function hoursMin(s) { var m = Math.round(s / 600) * 10; return [m >= 60 ? Math.floor(m / 60) + ' h' : '', m % 60 ? m % 60 + ' min' : ''].filter(Boolean).join(' '); }
    function water37(l) { return l.path[l.path.length - 1].lat > 37.4; }
    /** In words, when there is a choice: the quickest start, then each. clock(t) -> day and time */
    function leaveWords(L, clock) {
        if (!L || L.length < 2) return [];
        var h = hoursMin;
        // the quickest start can be the one in the gale: then the quickest with less than the wind the spinnaker comes down in, if there is one, first
        function kn(x) { return Math.round(x.top) + ' kn'; }
        var S = L.slice().sort(function (a, b) { return a.eta - a.t - b.eta + b.t; }), a = S[0], z = S[S.length - 1], gain = z.eta - z.t - a.eta + a.t, mild = S.filter(function (x) { return x.top < KITE_DOWN; })[0];
        var lead = a.top < KITE_DOWN ? null : mild ? 'Leave ' + clock(mild.t) + ': ' + h(mild.eta - mild.t) + ', wind up to ' + kn(mild) + '. Leaving ' + clock(a.t) + ' is ' + h(mild.eta - mild.t - a.eta + a.t) + ' quicker, but in up to ' + kn(a) + '.' : 'Every start meets ' + Math.round(Math.min.apply(null, L.map(function (x) { return x.top; }))) + ' kn of wind or more. Better to wait for a newer forecast.';
        return [lead ? lead : gain < 1800 ? 'It makes little difference: all starts are within ' + Math.max(10, Math.round(gain / 600) * 10) + ' min of each other.' : 'Quickest: leave ' + clock(a.t) + '. The slowest start takes ' + h(gain) + ' longer.'].concat(L.map(function (x) { return clock(x.t) + ': ' + h(x.eta - x.t) + (x.motor >= 600 ? ', engine ' + h(x.motor) : '') + ', wind up to ' + kn(x) + ', there ' + clock(x.eta) + '.'; }));
    }
    /** A leg down the coast in words: [sentences], with .short for the top bar. path: the leg's; windAt(lat, lon, t) or null; clock(t) */
    function coastWords(path, windAt, tideAt, clock, calls) {
        var R = [], out = [], L = [], i, j;
        for (i = 1; i < path.length; i++) {
            var a = path[i - 1], b = path[i], n = Math.max(1, Math.round((b.t - a.t) / 300));
            for (j = 0; j < n; j++) { var f = j / n, c = { t: a.t + f * (b.t - a.t), lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon), side: b.side, twa: b.motor ? 0 : b.twa }; c.w = windAt && windAt(c.lat, c.lon, c.t); R.push(c); }
        }
        function kn(w) { return Math.round(w.tws) + ' kn'; }
        function where(c) { var m = null, d = Infinity; COAST.forEach(function (k) { var x = E.dist(c, { lat: k[1], lon: k[2] }); if (x < d) { d = x; m = k; } }); return c.lat > 37.70 ? 'outside the Gate' : d < 9000 || Math.abs(c.lat - m[1]) < 0.03 ? 'off ' + m[0] : c.lat < m[1] ? 'past ' + m[0] : 'before ' + m[0]; }
        function say(t, words) { L.push({ t: t, s: words, i: L.length }); }
        // the turns
        E.turnsOf(path).forEach(function (u, k, T) { if (k < 5) say(u.t, ((u.up ? 'Tack ' : 'Gybe ') + (u.lat > 37.70 ? spot(u, path[path.length - 1]) : where(u))).replace(/ [\d.]+ nm .* of the mark$/, '') + ', ' + clock(u.t) + '.'); else if (k === 5) say(u.t, 'Then ' + (T.length - 5) + ' more turns.'); });
        // the spinnaker: 20 min or more of sailing low enough for it, short breaks left out
        var up = [], run = null;
        R.forEach(function (c) { if (c.twa >= KITE_TWA) { if (run && c.t - run.to < 1500) run.to = c.t; else up.push(run = { a: c, to: c.t }); } });
        up = up.filter(function (k) { return k.to - k.a.t >= 1200; });
        up.forEach(function (k, q) {
            var side = k.a.side > 0 ? 'Starboard' : 'Port', W = R.filter(function (c) { return c.t >= k.a.t && c.t <= k.to && c.w; }), top = W.reduce(function (m, c) { return !m || c.w.tws > m.w.tws ? c : m; }, null), by = null;
            if (top && top.w.tws >= KITE_DOWN) {
                // down 20 min before it passes 25, while that is still possible; with less than 40 min of flying before then it is not worth the hoist
                var hard = W.filter(function (c) { return c.w.tws >= 25; })[0];
                by = W.filter(function (c) { return c.t <= hard.t - 1200; }).pop();
                if (!by || by.t - k.a.t < 2400) {
                    say(k.a.t, 'Too much wind for the spinnaker from ' + clock(k.a.t) + ': ' + kn(top.w) + ' is forecast ' + where(top) + ' about ' + clock(top.t) + '.');
                    if (!out.short) out.short = 'Too much wind for the spinnaker, ' + kn(top.w);
                    return;
                }
            }
            say(k.a.t, side + ' hoist ' + where(k.a) + ', ' + clock(k.a.t) + (q < up.length - 1 && !by ? ', and down again about ' + clock(k.to) : '') + '.');
            if (!out.short) out.short = side + ' hoist ' + where(k.a) + ', ' + clock(k.a.t);
            if (by) {
                say(by.t, 'Spinnaker down by ' + clock(by.t) + ', ' + where(by) + ', while it is still ' + kn(by.w) + ': ' + kn(top.w) + ' is forecast ' + where(top) + ' about ' + clock(top.t) + '.');
                out.short = 'Spinnaker down by ' + clock(by.t) + ', ' + kn(top.w) + ' coming';
            } else if (top && top.w.tws >= KITE_EYE) say(top.t, 'Up to ' + kn(top.w) + ' with the spinnaker up, ' + where(top) + ' about ' + clock(top.t) + '. It has ripped near 25, so have the takedown ready.');
        });
        // going home: where the engine runs, and the tide we meet in the Gate
        stretches(path).forEach(function (m, k, M) {
            if (k > 3) { if (k === 4) say(m.from, 'After that the engine ' + (M.length - 4) + ' more time' + (M.length > 5 ? 's' : '') + ', for ' + Math.round(M.slice(4).reduce(function (a, x) { return a + x.to - x.from; }, 0) / 60) + ' min.'); return; }
            say(m.from, 'Engine ' + where(m.at) + ', ' + clock(m.from) + ' to ' + clock(m.to) + ': too little wind to sail at 4 kn.');
        });
        for (i = 1; i < R.length; i++) if (path[0].lat < 37.4 && R[i - 1].lon < GATE_LON && R[i].lon >= GATE_LON && R[i].lat > 37.79) {
            var g = tideAt(37.818, GATE_LON, R[i].t);
            say(R[i].t, 'In through the Gate about ' + clock(R[i].t) + (!g ? ', no tide forecast for then' : Math.abs(g.e) < 0.3 ? ', near slack water' : ' with ' + Math.abs(g.e).toFixed(1) + ' kn of tide ' + (g.e > 0 ? 'behind us' : 'against us')) + '.');
            break;
        }
        // what we pass
        COAST.forEach(function (k) {
            for (var i = 1; i < R.length; i++) if (R[i - 1].lat > k[1] && R[i].lat <= k[1]) {
                var c = R[i], q = tideAt(c.lat, c.lon, c.t), v = q && Math.hypot(q.e, q.n), go = E.bearing(R[i - 1], c), al = q && q.e * Math.sin(go * Math.PI / 180) + q.n * Math.cos(go * Math.PI / 180);
                var call = calls.filter(function (x) { return x.name === k[0]; })[0];
                if (call && call.turn) { say(call.t, 'Turn for Monterey, ' + clock(call.t) + ', ' + callWords(call) + '.'); break; }
                var M = (c.w ? [kn(c.w) + ' from the ' + compass(c.w.twd)] : []).concat(v >= 0.3 && Math.abs(al) >= 0.3 ? [Math.abs(al).toFixed(1) + ' kn of current ' + (al > 0 ? 'behind us' : 'against us')] : []), met = M.length ? ': ' + M.join(', ') : '';
                say(c.t, k[0] + ', ' + clock(c.t) + ', ' + (call ? callWords(call, met) : offWords(E.dist(c, { lat: k[1], lon: k[2] }) / 1852) + met) + '.');
                break;
            }
        });
        var dry = windAt && R.filter(function (c) { return !c.w; })[0];
        if (dry) say(dry.t, 'The wind forecast ends here, ' + clock(dry.t) + '. From there on the plan keeps the last wind it has, so look again when a newer forecast is in.');
        L.sort(function (a, b) { return a.t - b.t || a.i - b.i; }).forEach(function (x) { out.push(x.s); });
        return out;
    }

    function brief(o) {
        var KN = 0.514444, out = [], clock = o.clock, tideAt = o.tideAt || function () { return null; }, t0 = o.legs[0].path[0].t, last = o.legs[o.legs.length - 1];
        function speed(q) { return q ? Math.hypot(q.e, q.n) : null; }
        function toward(q, b) { return q.e * Math.sin(b * Math.PI / 180) + q.n * Math.cos(b * Math.PI / 180); }
        // the tide toward the mark along a path, every minute or so: [{t, lat, lon, v: kn, + with us, or null}]. Toward the mark from there, not from the last one
        function met(path, k) {
            var R = [];
            for (var i = 1; i < path.length; i++) {
                var p = path[i - 1], r = path[i], n = Math.max(1, Math.round((r.t - p.t) / 60)), dt = (r.t - p.t) / n;
                for (var j = 0; j < n; j++) {
                    var f = (j + 0.5) / n, c = { t: p.t + f * (r.t - p.t), lat: p.lat + f * (r.lat - p.lat), lon: p.lon + f * (r.lon - p.lon), dt: dt }, q = tideAt(c.lat, c.lon, c.t);
                    c.v = q ? toward(q, E.bearing(c, k)) : null; R.push(c);
                }
            }
            return R;
        }
        // its mean, or null where the forecast covers less than `least` of the time: the mean of half a leg is not the leg's (2 Jan 2027: 1.7 kn said, 0.8 met)
        function mean(R, least) { var s = 0, g = 0, a = 0; R.forEach(function (c) { a += c.dt; if (c.v != null) { g += c.dt; s += c.v * c.dt; } }); return g && g >= (least || 0.9) * a ? s / g : null; }
        function share(path, from, to) { var a = 0, n = 0; for (var i = 1; i < path.length; i++) { var d = path[i].t - path[i - 1].t, w = Math.abs(path[i].twa); n += d; if (w >= from && w < to) a += d; } return n ? a / n : 0; }
        function knots(x) { return toThe(x).toFixed(1) + ' kn'; }
        function mins(s) { return Math.round(s / 60) + ' min'; }
        function side(v) { return v > 0 ? 'behind us' : 'against us'; }
        function tideWords(x) {
            if (x.k.lat < E.TIDE_SOUTH) return '';                // down the coast: said once, under Keep in mind
            if (x.push == null) return ', with no tide forecast for part of it';
            return ', with ' + tideHow(x);
        }
        function tideHow(x) {
            var a = x.a, b = x.b;
            if (a != null && b != null && Math.abs(a - b) >= 0.6) {
                if (Math.abs(b) < 0.25) return knots(Math.abs(a)) + ' of tide ' + side(a) + ' at first, then almost none';
                if (Math.abs(a) < 0.25) return 'almost no tide at first, then ' + knots(Math.abs(b)) + ' ' + side(b);
                return knots(Math.abs(a)) + ' of tide ' + side(a) + ' at first, ' + knots(Math.abs(b)) + (a * b < 0 ? ' ' + side(b) : '') + ' later';
            }
            return Math.abs(x.push) < 0.25 ? 'almost no tide' : knots(Math.abs(x.push)) + ' of tide ' + side(x.push);
        }
        // an island's shadow on the way: slack close to it, for 4 min or more, while the tide runs against us on one side further off
        function shadow(R, k) {
            var best = null;
            ISLANDS.forEach(function (I) {
                var n = 0, here = 0, open = 0;
                R.forEach(function (c) {
                    if (c.v == null || E.dist(c, { lat: I[1], lon: I[2] }) > I[3]) return;
                    var b = E.bearing(c, k), foul = 0;
                    [-90, 90].forEach(function (d) { var z = E.offset(c, b + d, 1400), q = tideAt(z.lat, z.lon, c.t); if (q) foul = Math.max(foul, -toward(q, b)); });
                    if (foul >= 0.8 && -c.v < 0.55 * foul) { n += c.dt; here += Math.max(0, -c.v) * c.dt; open += foul * c.dt; }
                });
                if (n >= 240 && (!best || n > best.n)) best = { n: n, name: I[0], here: here / n, open: open / n };
            });
            return best;
        }
        var X = o.legs.map(function (l, i) {
            var p = l.path, k = o.marks[i], b = E.bearing(p[0], k), w = o.windAt && o.windAt(k.lat, k.lon, l.t), x = { l: l, k: k, b: b, s: l.t - p[0].t, name: plainName(k), nm: E.dist(p[0], k) / 1852, turns: E.turnsOf(p), wind: w || null };
            var R = met(p, k), mid = p[0].t + x.s / 2;
            x.push = mean(R); x.a = mean(R.filter(function (c) { return c.t < mid; })); x.b = mean(R.filter(function (c) { return c.t >= mid; }));
            x.mode = share(p, 0, 62) >= 0.5 ? 'beat' : share(p, 125, 181) >= 0.6 ? 'run' : 'reach';
            x.coast = x.nm > 6 && (k.lat < 37.4 || p[0].lat < 37.4) ? coastWords(p, o.windAt, tideAt, clock, o.calls || []) : null;
            x.short = x.nm < 0.3 && i > 0 && !k.finish;
            // the turn that matters: on past it, does the tide get worse?
            var u = x.turns[0], n = u && p.filter(function (q) { return q.t <= u.t; }), e = n && n.length > 1 && E.offset(u, E.bearing(n[n.length - 2], u), 700), q0 = u && tideAt(u.lat, u.lon, u.t), q1 = e && tideAt(e.lat, e.lon, u.t), v0 = q0 && toward(q0, E.bearing(u, k)), v1 = q1 && toward(q1, E.bearing(e, k));
            if (q0 && q1 && v0 - v1 >= 0.5 && v1 <= -0.8) x.past = -v1;
            // the worst ten minutes of it
            for (var m = 0; m < R.length; m++) { var z = R.filter(function (c) { return c.t >= R[m].t && c.t < R[m].t + 600; }), v = mean(z, 0.99); if (v != null && R[m].t + 600 <= l.t && (!x.worst || -v > x.worst.kn)) x.worst = { kn: -v, at: z[z.length >> 1] }; }
            x.shadow = shadow(R, k);
            // the way not taken, or else the straight line: how much more tide it has against us
            var alt = l.other && l.other.path;
            if (alt && alt.length > 1) { x.altPush = mean(met(alt, k)); x.altLoss = alt[alt.length - 1].t - l.t; }
            var st = []; for (var j = 0; j <= 10; j++) st.push({ lat: p[0].lat + (k.lat - p[0].lat) * j / 10, lon: p[0].lon + (k.lon - p[0].lon) * j / 10, t: p[0].t + x.s * j / 10 });
            x.line = mean(met(st, k), 0.99);                       // over land there is no tide: then it is no way to compare with
            x.better = l.open && x.push != null && x.line != null && x.push - x.line >= 0.2 ? x.push - x.line : 0;
            var g = null; for (j = 1; j < p.length && g == null; j++) { var c = p[j - 1], d = p[j]; if (c.lon !== d.lon && (c.lon + 122.4783) * (d.lon + 122.4783) <= 0) g = c.lat + (d.lat - c.lat) * (-122.4783 - c.lon) / (d.lon - c.lon); }
            x.gate = g > 37.809 && g < 37.828 ? g < 37.8175 ? 'on the city side' : g > 37.8225 ? 'on the north side' : 'in the middle' : null;
            return x;
        });

        // ---- the whole race
        var W = o.wind, h = [];
        h.push(o.title + (o.start ? '. We start ' + o.start : ', from here on') + (W ? ' in ' + Math.round(W.tws) + ' kn of wind from the ' + compass(W.twd) + ' (' + Math.round(W.twd) + '°' + (o.from ? ', ' + o.from : '') + ')' : '') +
            (o.eta ? ', and should finish about ' + clock(o.eta) + ', after ' + hm(o.eta - t0) + '.' : '. No finish time: ' + o.late + '.'));
        // the Gate's tide through the race: which way, and when it turns
        var way = 0, first = 0, turned = null;
        for (var t = t0; t <= last.t; t += 600) { var g = tideAt(37.818, -122.478, t), v = g && Math.abs(g.e) >= 0.3 ? g.e > 0 ? 1 : -1 : 0; if (v && !first) first = way = v; else if (v && v !== way) { turned = turned || t; way = v; } }
        if (first && o.legs[0].path[0].lat > 37.4) h.push('The tide ' + (first > 0 ? 'floods in' : 'ebbs out') + ' through the Gate ' + (turned ? 'until about ' + clock(turned) + ', then it turns.' : 'the whole race.'));
        var eng = o.legs[0].engine, gainE = eng ? last.t - t0 - eng : 0;
        if (Math.abs(gainE) >= 900) h.push('Under engine all the way it would take about ' + hoursMin(eng) + ', ' + hoursMin(Math.abs(gainE)) + (gainE > 0 ? ' less.' : ' more.'));
        out.push([o.legs[0].path[0].lat > 37.4 || !water37(last) ? 'The race' : 'The way home', h]);

        // ---- the hard part: the leg with the most to lose, and only for a reason: tide against us, light wind, a shadow or a turn to hit, or a side that costs
        function foul(x) { return Math.max(0, -(x.push || 0)); }
        function light(x) { return x.wind && x.wind.tws < 6; }
        var kind = { beat: 'beat', run: 'run', reach: 'reach' }, hard = null, top = 0, long = X.reduce(function (a, x) { return x.s > a.s ? x : a; });
        X.forEach(function (x) {
            if (x.coast || x.short || x.s < 0.12 * (last.t - t0) || !(x.l.stall || foul(x) >= 0.3 || light(x) || x.shadow || x.past || x.altLoss >= 120)) return;
            var v = x.s * (foul(x) * (x.mode === 'beat' ? 1 : 0.7) + (light(x) ? 0.5 : 0) + (x.l.stall ? 1 : 0) + (x.shadow || x.past ? 0.3 : 0) + 0.1); if (v > top) { top = v; hard = x; }
        });
        // the same for the top bar, by the numbers on the map: 'Hard leg: 1 to 2, 1.9 kn foul tide'
        var n = X.indexOf(hard), two = hard && hard.a != null && hard.b != null && Math.abs(hard.a - hard.b) >= 0.6;      // then the worse half of it
        var sea = X.filter(function (x) { return x.coast; })[0];
        var bend = (o.calls || []).filter(function (k) { return k.turn; })[0], next = bend || (o.calls || [])[0];
        out.short = sea && /wind|down by/.test(sea.coast.short || '') ? sea.coast.short : sea && next ? callShort(next, clock) : sea && sea.coast.short ? sea.coast.short : !hard ? (W ? 'Wind ' + Math.round(W.tws) + ' kn from the ' + compass(W.twd) : '') : 'Hard leg: ' + (n ? n : 'start') + ' to ' + (hard.k.finish ? 'finish' : n + 1) + ', ' +
            (hard.l.stall ? 'hardly moving at ' + clock(hard.l.stall.from) : light(hard) ? 'only ' + Math.round(hard.wind.tws) + ' kn of wind' : foul(hard) >= 0.3 ? knots(two ? Math.max(-hard.a, -hard.b) : foul(hard)) + ' foul tide' :
                hard.shadow ? 'use ' + hard.shadow.name + '\'s shadow' : hard.past ? 'do not overstand' : 'the side matters');
        if (X.length > 1 && hard) {
            var F = [], bad = hard.worst, T1 = hard.turns[0];
            if (hard.l.stall) F.push('We hardly move from ' + clock(hard.l.stall.from) + ' to ' + clock(hard.l.stall.to) + ', because the tide is as strong as the wind can push us. Keep the boat rolling and wait for it');
            if (light(hard)) F.push('The wind is only ' + Math.round(hard.wind.tws) + ' kn by the end of it, so boat speed comes first, and no extra turns');
            if (hard.shadow) F.push('We want to get into the shadow of ' + hard.shadow.name + ' and stay there: ' + knots(hard.shadow.here) + ' of tide against us inside it, ' + knots(hard.shadow.open) + ' outside');
            if (hard.past && !hard.shadow) F.push('The ' + (T1.up ? 'tack ' : 'gybe ') + spot(T1, hard.k) + ' is the one to get right: any further and the tide against us builds to ' + knots(hard.past));
            if (hard.better >= 0.3 && foul(hard) >= 0.25) F.push('The plan keeps out of the strongest tide' + (hard.gate && hard.gate !== 'in the middle' ? ', ' + hard.gate : '') + '. Hold that even if the straight line looks shorter: it has ' + knots(hard.better) + ' more against us');
            if (bad && bad.kn >= 0.8 && bad.kn > foul(hard) + 0.4 && !hard.l.stall) F.push('The worst of it is ' + spot(bad.at, hard.k) + ' about ' + clock(bad.at.t) + ', ' + knots(bad.kn) + ' against us');
            if (hard.altLoss >= 120 && F.length < 2) F.push('The side matters here: the next best way is ' + mins(hard.altLoss) + ' slower');
            if (!F.length && bad && bad.kn > foul(hard) + 0.3) F.push('It is strongest ' + spot(bad.at, hard.k) + ' about ' + clock(bad.at.t) + ', ' + knots(bad.kn) + ' against us');
            if (!F.length) F.push('The tide is much the same all the way, so it is about boat speed' + (T1 ? ' and clean ' + (T1.up ? 'tacks: every extra one costs about ' + E.tackCost(W ? W.tws : 10) + ' seconds' : 'gybes') : ''));
            out.push(['The hard part', ['The ' + kind[hard.mode] + ' to ' + hard.name + ': ' + mins(hard.s) + tideWords(hard).replace('with ', '') + '.'].concat(F.slice(0, 2).map(function (x) { return x + '.'; }))]);
        } else if (sea) {
            var IN = inShort(o.calls || [], clock); if (IN.length) out.push(['In or out', IN]);
        } else if (X.length > 1) {
            var blind = X.filter(function (x) { return x.push == null && !x.short && x.k.lat >= E.TIDE_SOUTH; }).map(function (x) { return x.name; }).filter(function (n, i, a) { return a.indexOf(n) === i; });
            out.push(['The hard part', [(blind.length ? 'We cannot say: the tide forecast does not cover all of the way to ' + (blind.length > 2 ? blind.length + ' of the marks' : blind.join(' and ')) + '. Elsewhere no leg stands out.' : 'No leg stands out: neither the tide nor the wind really holds us back.') + ' The longest is the ' + kind[long.mode] + ' to ' + long.name + ', ' + mins(long.s) + '.']]);
        }

        // ---- leg by leg
        var flying = false;
        out.hoists = [];
        // the side the spinnaker goes up on: to leeward on the first board that lasts. Wind over the port side: a starboard hoist
        function hoist(x, i) { var p = x.l.path, j = 1; while (j < p.length - 1 && E.dist(p[0], p[j]) < 150) j++; return out.hoists[i] = p[j].side > 0 ? 'starboard' : 'port'; }
        X.forEach(function (x, i) {
            var l = x.l, S = [], T = x.turns, n = T.length, down = n ? !T[0].up : x.mode === 'run', word = down ? 'gybe' : 'tack', more = T.some(function (u) { return u.up !== T[0].up; }) ? 'turn' : word, nx = X[i + 1], tide = tideWords(x);
            if (x.short) S.push('Just round it.');
            else if (x.coast) S = x.coast;
            else {
                // what it is, how long, and the tide
                S.push((x.mode === 'beat' ? flying ? 'Spinnaker down, then we beat' : i ? 'We beat' : 'First a beat' : x.mode === 'run' ? flying ? 'We keep the spinnaker up' : i ? hoist(x, i).replace(/^./, function (c) { return c.toUpperCase(); }) + ' hoist at ' + X[i - 1].name + ', and we run' : 'First a run, ' + hoist(x, i) + ' hoist,' : flying ? 'Spinnaker down, and we reach' : i ? 'We reach' : 'First a reach') +
                    ' for ' + mins(x.s) + (n ? '' : ', no ' + word + 's') + tide + '.');
                if (l.stall && x !== hard) S.push('We hardly move from ' + clock(l.stall.from) + ' to ' + clock(l.stall.to) + ': the tide is as strong as the wind can push us.');
                var gate = x.gate, better = x.better;
                if (n) {
                    var a = l.path[0], off = E.dist(a, T[0]), lay = 'then ' + word + ' and lay ' + (x.k.finish ? 'the finish' : 'the mark');
                    S.push(off < 150 ? (down ? 'Gybe' : 'Tack') + ' right away.' : 'We go ' + compass(E.bearing(a, T[0])) + (off < 1300 ? ' for ' + toThe(off / 1852).toFixed(1) + ' nm' : ' as far as ' + spot(T[0], x.k).replace(/^(off|at) /, '').replace(/^close to/, 'just short of')) + ' (' + clock(T[0].t) + '), ' + (n === 1 ? lay : 'then ' + word) + '.');
                    if (n === 2) S.push((T[1].up ? 'Tack' : 'Gybe') + ' back ' + spot(T[1], x.k) + ' (' + clock(T[1].t) + ').');
                    else if (n > 2) S.push('Then ' + (n - 1) + ' more ' + more + 's, the last ' + spot(T[n - 1], x.k) + ' (' + clock(T[n - 1].t) + ').');
                }
                // why: the way not taken, else the tide the route keeps out of
                if (better && !(x === hard && better >= 0.3 && foul(x) >= 0.25)) S.push(x.push > 0.25 ? 'We go where the tide helps most: the straight line has ' + knots(better) + ' less.' : 'The straight line is shorter, but the tide there is ' + knots(better) + ' worse.');
                if (gate) S.push('Through the Gate ' + gate + (x.altLoss > 15 ? ': the next best way costs about ' + (x.altLoss < 90 ? Math.round(x.altLoss / 5) * 5 + ' seconds' : mins(x.altLoss)) + (x.altPush != null && x.push != null && x.push - x.altPush >= 0.25 ? ', with ' + knots(x.push - x.altPush) + ' worse tide' : '') : '') + '.');
                else if (x.altLoss > 15) S.push('The next best way costs about ' + (x.altLoss < 90 ? Math.round(x.altLoss / 5) * 5 + ' seconds' : mins(x.altLoss)) + '.');
                if (x !== hard && x.shadow) S.push('We use the shadow of ' + x.shadow.name + ' on the way: ' + knots(x.shadow.here) + ' of tide against us inside it, ' + knots(x.shadow.open) + ' outside.');
                else if (x !== hard && x.past) S.push('Do not overstand that ' + word + ': past it there is ' + knots(x.past) + ' of tide against us.');
                var m = tideAt(x.k.lat, x.k.lon, l.t);
                if (speed(m) >= 1.5) S.push('At the ' + (x.k.finish ? 'line' : 'mark') + ' the tide sets ' + compass(Math.atan2(m.e, m.n) * 180 / Math.PI) + ' at ' + knots(speed(m)) + ', so aim up-tide.');
                if (x.mode === 'run' && nx && nx.mode === 'beat' && !nx.short) S.push('Get the spinnaker down early: the next leg is a beat.');
            }
            if (!x.short) flying = x.mode === 'run';
            out.push([(x.k.finish ? 'Finish' : x.name.charAt(0).toUpperCase() + x.name.slice(1)) + ', ' + clock(l.t), S, !!x.coast]);
        });
        var R = (o.why || []).filter(function (x) { return /^(Too little wind|No route|Not in this plan|Part of this course|Only )/.test(x); });
        if (sea) R.unshift('The route keeps 1 nm off the coast, 1.5 nm off Pigeon Point and Ano Nuevo, and outside the reef at Pillar Point. Swell, kelp and fishing gear are not in it', 'South of Pacifica no current is in the plan: NOAA\'s forecast of it did no better than none against the buoy in Monterey Bay, which had mostly under half a knot. Your GPS speed against your boat speed shows what there is');
        if (R.length) out.push(['Keep in mind', R.map(function (x) { return x.replace(/\b(?:[A-Z]|[A-Z]?\d+o?|PB|OB|TE) (?=[A-Z][a-z])/g, '') + '.'; })]);
        return out;
    }

    return { C: C, stretches: stretches, leave: leave, leaveWords: leaveWords, inOrOut: inOrOut, callWords: callWords, callShort: callShort, offWords: offWords, coastWords: coastWords, changed: changed, brief: brief, plainName: plainName, place: place, look: look, shoreNow: shoreNow, prestart: prestart, DOORS: DOORS, doors: doors, doorWords: doorWords, progress: progress, WHY: WHY, tideTiming: tideTiming, windTrend: windTrend, fleetSides: fleetSides, plan: plan, create: create, mmss: mmss, hm: hm, NOTES: NOTES, median: median, meanDir: meanDir };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = NavAdvice;
