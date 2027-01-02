/**
 * Race navigator, the routing: the fastest way round the marks still to come, from the wind and boat speed
 * we have and the tide as it will be when we get there. docs/navigator.md. No DOM and no fetch: it runs in
 * nav-worker.js on the boat's iPad and under node for tests/test_nav.mjs. No AI in here.
 *
 * Why not route-worker.js: that one is for passages. Its 60 s steps and 1 nm arrival radius are longer than
 * a tack or a mark rounding. Here each leg is a best-first search over ~40-120 m cells, one per cell and
 * tack, with the real cost of a tack in seconds.
 *
 * Units: positions in degrees outside, metres east/north of the leg's start inside; speeds in knots outside,
 * m/s inside; times in unix seconds; angles in degrees true. side: +1 port tack, -1 starboard (as laylines.js).
 */
var NavEngine = (function () {
    var KN = 0.514444, D2R = Math.PI / 180, M_LAT = 111320;
    // Our share of the ORC certificate's speed, from the September logs (docs/polar.md)
    // What Typon makes of its ORC speeds, by true wind angle and wind, from the six September 2026 races (docs/polar.md; docs/
    // navigator.md, "Boat speed"). 40: her share of the rated VMG, for she cannot hold her speed that high; 48: her speed at
    // the angle she sails. Down: her log against the rating, 4 deg shallower than the vane says (headings across nine gybes).
    // All less 2 %: GPS less the forecast tide says the log reads that much high. Straight lines between; beyond, the nearest.
    var SPEED_TWA = [40, 48, 120, 142, 156, 170], SPEED_TWS = [7, 11.5, 16],
        SPEED = [[0.95, 0.90, 0.85], [0.99, 0.94, 0.89], [0.90, 0.89, 0.93], [0.95, 0.94, 0.95], [1.03, 1.01, 0.99], [1.12, 1.10, 1.02]];
    function share(twa, tws) {
        function on(X, x) { var i = 0; while (i < X.length - 2 && x > X[i + 1]) i++; return [i, clip((x - X[i]) / (X[i + 1] - X[i]), 0, 1)]; }
        var a = on(SPEED_TWA, twa), w = on(SPEED_TWS, tws);
        function row(i) { return SPEED[i][w[0]] * (1 - w[1]) + SPEED[i][w[0] + 1] * w[1]; }
        return row(a[0]) * (1 - a[1]) + row(a[0] + 1) * a[1];
    }
    var HALF_S = 300;               // s for half a wind shift to swing back (tools/nav_backtest.mjs sim)
    // of a change of wind the forecast has coming, the share to count on while we measure the wind ourselves: at five NOAA stations,
    // 106 afternoons, all of it missed by more than none of it 1 to 3 h ahead (docs/navigator.md, "The forecast's shifts")
    var SHIFT_SHARE = 0.5;
    /** How much of the forecast to believe, by how far it is off the wind we have (deg). Its shifts: all of that half up to 15 off, none from
     *  30. How it differs by place: all up to 45, none from 60. Same stations; it fades, so that the advice does not jump to and fro. */
    function trust(off) { off = Math.abs(wrap(off)); return { shift: SHIFT_SHARE * clip((30 - off) / 15, 0, 1), place: clip((60 - off) / 15, 0, 1) }; }
    var SEA_LAT = 37.765, COAST_M = 50000, COAST_STEP = 10;      // down the coast: open sea south of Lands End too; 7 min steps there came within 1 min in 10 h of 4 min ones
    var SEA_LON = -122.57, SEA_STEP = 4, FAR_DT = 45;      // west of Point Bonita, legs over 12 km only
    // going home, not racing (course.coast.motor {below, kn}, the owner 2 Jan 2027): the engine where sailing makes less than `below` through the water
    var MOTOR_FAN = [0, -12, 12, -25, 25, -45, 45, -70, 70, -100, 100], SWITCH_S = 600;      // each change between sail and engine has to win 10 min, or light air is one change after another
    var SHORE_M = 100;              // the owner's margin off the land (2026-12-25)
    var TURN_WORTH_S = 5;           // a planned tack or gybe must win its own cost back, and this much more
    var REACH_STEPS = [62, 78, 95, 115];

    function wrap(a) { return ((a + 180) % 360 + 360) % 360 - 180; }
    function norm(a) { return (a % 360 + 360) % 360; }
    function clip(x, a, b) { return Math.min(Math.max(x, a), b); }
    function mPerLon(lat) { return M_LAT * Math.cos(lat * D2R); }
    function dist(a, b) { return Math.hypot((b.lon - a.lon) * mPerLon(a.lat), (b.lat - a.lat) * M_LAT); }
    function bearing(a, b) { return norm(Math.atan2((b.lon - a.lon) * mPerLon(a.lat), (b.lat - a.lat) * M_LAT) / D2R); }
    function offset(p, brg, m) { return { lat: p.lat + m * Math.cos(brg * D2R) / M_LAT, lon: p.lon + m * Math.sin(brg * D2R) / mPerLon(p.lat) }; }

    // Seconds a turn costs: ground lost, not the time to be back at speed. Tacks: 48 of our own. Gybes: 5 clean ones, 1 to 9 s.
    // Under 6 kn we have none of either: 20 s is a guess, for a heavy boat that is slow to get going again (docs/navigator.md)
    function tackCost(tws, down) { return tws < 6 ? 20 : down ? 5 : tws < 13 ? 10 : tws < 16 ? 14 : 16; }

    function inPoly(lat, lon, ring) {
        var inside = false;
        for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            var a = ring[i], b = ring[j];
            if ((a[0] > lat) !== (b[0] > lat) && lon < (b[1] - a[1]) * (lat - a[0]) / (b[0] - a[0]) + a[1]) inside = !inside;
        }
        return inside;
    }
    function decode(b64) {
        var s = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary'), out = new Uint8Array(s.length);
        for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
        return out;
    }

    /** Where we may not sail: land and `margin` metres off it, and the course's exclusion zones
     *  ({name, ring: [[lat, lon]…]} or {name, lat, lon, r}). Outside the map counts as closed, not as open water. */
    function makeWater(shore, zones, margin) {
        var g = shore.grid, land = decode(g.data), R = g.resolution, nx = g.cols, ny = g.rows;
        var raw = new Uint8Array(nx * ny), shut = new Uint8Array(nx * ny), i, j, k;
        for (k = 0; k < nx * ny; k++) raw[k] = land[k >> 3] >> (k & 7) & 1;
        var dy = R * M_LAT, dx = R * mPerLon((g.south + g.north) / 2), m = margin == null ? SHORE_M : margin;
        var disc = [], ry = Math.ceil(m / dy), rx = Math.ceil(m / dx);
        for (j = -ry; j <= ry; j++) for (i = -rx; i <= rx; i++) if (Math.hypot(i * dx, j * dy) <= m) disc.push([i, j]);
        for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
            k = j * nx + i;
            if (!raw[k]) continue;
            // only the shoreline's own cells need spreading
            if (i && j && i < nx - 1 && j < ny - 1 && raw[k - 1] && raw[k + 1] && raw[k - nx] && raw[k + nx]) { shut[k] = 1; continue; }
            for (var d = 0; d < disc.length; d++) {
                var x = i + disc[d][0], y = j + disc[d][1];
                if (x >= 0 && y >= 0 && x < nx && y < ny) shut[y * nx + x] = 1;
            }
        }
        (zones || []).forEach(function (z) {
            for (var j = 0; j < ny; j++) for (var i = 0; i < nx; i++) {
                var lat = g.south + (j + 0.5) * R, lon = g.west + (i + 0.5) * R;
                // a cell is shut if the area has its middle or a corner: with the middle alone a route cut a corner by 22 m
                if (z.ring ? inPoly(lat, lon, z.ring) || inPoly(lat - R / 2, lon - R / 2, z.ring) || inPoly(lat - R / 2, lon + R / 2, z.ring) || inPoly(lat + R / 2, lon - R / 2, z.ring) || inPoly(lat + R / 2, lon + R / 2, z.ring)
                    : dist(z, { lat: lat, lon: lon }) < z.r) shut[j * nx + i] = z.soft && shut[j * nx + i] !== 2 ? 1 : 2;      // soft: room we keep, not a closed area
            }
        });
        function cell(lat, lon) {
            var i = Math.floor((lon - g.west) / R), j = Math.floor((lat - g.south) / R);
            return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
        }
        return {
            /** 0 open, 1 land or within the margin, 2 exclusion zone, 3 off the map */
            at: function (lat, lon) { var k = cell(lat, lon); return k < 0 ? 3 : shut[k]; },
            land: function (lat, lon) { var k = cell(lat, lon); return k < 0 || raw[k] === 1; }
        };
    }

    /** The Bay's water, and down the coast another one: the land of data/land_mask.json (200 m cells, NOAA's shoreline), `offing` metres kept
     *  from it, and the course's own areas. Near the finish ({lat, lon, r}) the margin is 300 m. South of `from`, and off the Bay's map. */
    function makeCoast(bay, land, c) {
        var wide = makeWater(land, c.zones, c.offing), near = makeWater(land, c.zones, 300);
        function pick(lat, lon) { return lat >= c.from && bay.at(lat, lon) !== 3 ? bay : c.near && dist(c.near, { lat: lat, lon: lon }) < c.near.r ? near : wide; }
        return { motor: c.motor || null, at: function (lat, lon) { return pick(lat, lon).at(lat, lon); }, land: function (lat, lon) { return pick(lat, lon).land(lat, lon); } };
    }

    /** The forecast tide. layers: finest first, each {t: [unix s], south, west, dlat, dlon, nx, ny, u: [Float array per
     *  hour, knots east], v}; 0/0 is land. adj: {shiftS, local: {e, n, lat, lon, t}}: the model's clock error (+: the
     *  water runs ahead of the forecast) and what is left of our own measurement, which fades (docs/navigator.md). */
    var TIDE_SOUTH = 37.62;     // the Bay's tide model ends off Pacifica; further south no current is in the plan, and that is no gap in the forecast (docs/navigator.md)
    var PLAIN = 0.1;
    var LOCAL_S = 420, LOCAL_M = 926;
    function makeTide(layers, adj) {
        adj = adj || {};
        var shift = adj.shiftS || 0, loc = adj.local || null;
        function cellAt(L, h, lat, lon) {
            var fy = (lat - L.south) / L.dlat, fx = (lon - L.west) / L.dlon;
            if (!(fy >= 0 && fx >= 0 && fy < L.ny - 1 && fx < L.nx - 1)) return null;
            var y = Math.floor(fy), x = Math.floor(fx), a = fy - y, b = fx - x, U = L.u[h], V = L.v[h], w = 0, e = 0, n = 0;
            for (var q = 0; q < 4; q++) {
                var i = (y + (q >> 1)) * L.nx + x + (q & 1), wq = (q >> 1 ? a : 1 - a) * (q & 1 ? b : 1 - b);
                if (!U[i] && !V[i]) continue;                    // a corner on land: the water's own corners count
                w += wq; e += wq * U[i]; n += wq * V[i];
            }
            if (w > 0.2) return { e: e / w, n: n / w };
            // close inshore the model's grid stops short: its nearest water within two cells
            var best = 9, out = null;
            for (var j = Math.max(0, y - 1); j < Math.min(L.ny, y + 3); j++) for (var k = Math.max(0, x - 1); k < Math.min(L.nx, x + 3); k++) {
                var c = j * L.nx + k, d = Math.hypot(j - fy, k - fx);
                if ((U[c] || V[c]) && d < best) { best = d; out = { e: U[c], n: V[c] }; }
            }
            return out;
        }
        /** the forecast itself, no adjustment; null where it has none */
        function raw(lat, lon, t) {
            for (var i = 0; i < layers.length; i++) {
                var L = layers[i], T = L.t, n = T.length;
                if (t < T[0] - 60 || t > T[n - 1] + 60) continue;
                var h = 0;
                while (h < n - 2 && T[h + 1] <= t) h++;
                if (L.gap && n > 1 && T[h + 1] - T[h] > L.gap) continue;    // live hours missing: the tide can turn in them, so none rather than a guess
                var a = cellAt(L, h, lat, lon), b = n > 1 ? cellAt(L, h + 1, lat, lon) : a;
                if (!a || !b) continue;
                var f = n > 1 ? clip((t - T[h]) / (T[h + 1] - T[h]), 0, 1) : 0;
                return { e: a.e + f * (b.e - a.e), n: a.n + f * (b.n - a.n) };
            }
            return null;
        }
        function at(lat, lon, t) {
            var c = raw(lat, lon, t + shift) || (shift ? raw(lat, lon, t) : null);
            if (!loc || !c) return c;
            var w = Math.exp(-Math.max(0, t - loc.t) / LOCAL_S - Math.hypot((lon - loc.lon) * mPerLon(lat), (lat - loc.lat) * M_LAT) / LOCAL_M);
            return { e: c.e + w * loc.e, n: c.n + w * loc.n };
        }
        var end = layers.length ? Math.max.apply(null, layers.map(function (L) { return L.t[L.t.length - 1]; })) : 0;
        return { raw: raw, at: at, end: end };
    }

    /** Wind ahead: what we measure now, turned and scaled by how the forecast says it changes from here and now.
     *  A shift is taken to swing back: from now's direction toward the last 20 min's average (w.mean), by half every
     *  w.half seconds. That is what makes it worth sailing the lifted tack first (docs/navigator.md, the backtest).
     *  plain: twd and tws are the forecast's own, so it is followed as it is, without limits on its change.
     *  A forecast or typed wind is over the ground: put waterWind round it.
     *  w: {twd, tws, lat, lon, t, plain?, mean?, half?, fc?(lat, lon, t) -> {twd, tws}, off? (deg the forecast is off our wind, else worked out here), lift?: {brg, left, right}}. lift: the wind the
     *  fleet sees to the left and right of the line to the mark, degrees from ours, felt fully 0.5 nm out. */
    function makeWind(w) {
        var base = w.fc ? w.fc(w.lat, w.lon, w.t) : null, back = w.mean == null ? 0 : clip(wrap(w.mean - w.twd), -20, 20), half = w.half || HALF_S,
            own = base && trust(w.off == null ? base.twd - (w.mean == null ? w.twd : w.mean) : w.off);
        return function (lat, lon, t) {
            var twd = w.twd + (back ? back * (1 - Math.pow(0.5, Math.max(0, t - w.t) / half)) : 0), tws = w.tws, f = base && w.fc(lat, lon, t);
            // a plan made from the forecast itself follows it: a calm morning is no reason to doubt the afternoon's breeze
            if (f && w.plain) { twd += wrap(f.twd - base.twd); tws = f.tws; }
            else if (f) {
                // how it differs there now, and how it is to change until then, each as far as the forecast fits our wind (trust)
                var h = w.fc(lat, lon, w.t), turn = own.place * wrap(h.twd - base.twd) + own.shift * wrap(f.twd - h.twd), s = base.tws + own.place * (h.tws - base.tws) + own.shift * (f.tws - h.tws);
                twd += clip(turn, -40, 40); tws *= clip(s / Math.max(base.tws, 2), 0.6, 1.6);
            }
            if (w.lift) {
                var across = (lon - w.lon) * mPerLon(lat) * Math.cos(w.lift.brg * D2R) - (lat - w.lat) * M_LAT * Math.sin(w.lift.brg * D2R);
                twd += (across > 0 ? w.lift.right : w.lift.left) * Math.min(1, Math.abs(across) / 926);
            }
            return { twd: twd, tws: tws };
        };
    }

    /** The sails feel the wind over the water, and her speeds are for that one; a forecast or a shore station gives it over the ground.
     *  In 3 kn of wind on 2 kn of tide the one is 1 to 5 kn, the other 3. w: {twd, tws}, c: the tide {e, n} there or null;
     *  sign 1: ground to water, -1: back. */
    function overWater(w, c, sign) {
        if (!c) return w;
        var e = w.tws * Math.sin(w.twd * D2R) + sign * c.e, n = w.tws * Math.cos(w.twd * D2R) + sign * c.n;
        return { twd: norm(Math.atan2(e, n) / D2R), tws: Math.hypot(e, n) };
    }
    /** env.wind from a wind over the ground, with that tide */
    function waterWind(ground, tide) { return function (lat, lon, t) { return overWater(ground(lat, lon, t), tide.at(lat, lon, t), 1); }; }

    /** Boat speed through the water, knots: the certificate's, times what we really get. logic: HelmLogic. */
    function makePolar(logic) {
        var tab = [], tg = [], i, a;
        for (i = 0; i <= 60; i++) {                              // every half knot to 30, so the search only looks up
            var tws = i / 2, row = new Float32Array(181), fade = tws < 4 ? tws / 4 : 1, up = logic.targets(tws, true), dn = logic.targets(tws, false);
            for (a = 0; a <= 180; a++) {
                row[a] = a < up.twa - 8 ? 0 : logic.polarSpeed(a, tws) * share(a, tws) * fade;
            }
            // the best angle down moves with the shares; the best one up is left as rated
            var down = 120, best = 0, vmg = function (x) { var i = Math.min(179, Math.floor(x)); return -(row[i] + (x - i) * (row[i + 1] - row[i])) * Math.cos(x * D2R); };
            for (a = 120; a <= 178; a += 0.5) if (vmg(a) > best) { best = vmg(a); down = a; }
            if (!best) { down = dn.twa; }
            tab.push(row);
            tg.push({ up: up.twa, down: down, vmgUp: up.vmg * share(up.twa, tws) * fade, vmgDown: best });
        }
        function k(tws) { return clip(Math.round(tws * 2), 0, 60); }
        return {
            speed: function (twa, tws) { twa = Math.abs(twa); var r = tab[k(tws)], i = Math.min(179, Math.floor(twa)); return r[i] + (twa - i) * (r[i + 1] - r[i]); },
            target: function (tws) { return tg[k(tws)]; }
        };
    }

    // a binary heap on .f
    function push(h, n) { var i = h.length; h.push(n); while (i) { var p = i - 1 >> 1; if (h[p].f <= n.f) break; h[i] = h[p]; i = p; } h[i] = n; }
    function pop(h) {
        var top = h[0], n = h.pop(), i = 0, len = h.length;
        if (len) {
            for (;;) { var c = 2 * i + 1; if (c >= len) break; if (c + 1 < len && h[c + 1].f < h[c].f) c++; if (h[c].f >= n.f) break; h[i] = h[c]; i = c; }
            h[i] = n;
        }
        return top;
    }

    /** The heading that makes good `brg` over the ground: {side, twa, sog (kn)}, or null when it is too close to the wind. */
    function fetchTo(brg, w, c, polar) {
        var h = brg, v = 0, twa = 0, e = 0, n = 0, tg = polar.target(w.tws);
        for (var i = 0; i < 8; i++) {
            twa = wrap(h - w.twd);
            v = polar.speed(Math.max(Math.abs(twa), tg.up), w.tws);
            e = v * Math.sin(h * D2R) + c.e; n = v * Math.cos(h * D2R) + c.n;
            var err = wrap(brg - Math.atan2(e, n) / D2R);
            if (Math.abs(err) < 0.3) break;
            h += clip(err, -40, 40);
        }
        var sog = e * Math.sin(brg * D2R) + n * Math.cos(brg * D2R);
        if (Math.abs(twa) < tg.up - 0.5 || sog < 0.3 || Math.abs(wrap(brg - Math.atan2(e, n) / D2R)) > 2) return null;
        return { side: twa < 0 ? -1 : 1, twa: Math.abs(twa), sog: sog, hdg: norm(h) };
    }

    // Least time to go in still water and steady wind: straight there, or the two tacks' share of it
    function stillTime(dx, dy, w, tg, polar) {
        var d = Math.hypot(dx, dy);
        if (d < 1) return 0;
        var twa = Math.abs(wrap(Math.atan2(dx, dy) / D2R - w.twd));
        var v = twa < tg.up ? tg.vmgUp / Math.cos(twa * D2R) : twa > tg.down ? -tg.vmgDown / Math.cos(twa * D2R) : polar.speed(twa, w.tws);
        return d / (Math.max(v, 0.2) * KN);
    }

    /** One leg. from: {lat, lon, t, side (0: free)}; to: {lat, lon}. env: {water, tide, wind, polar}.
     *  opts.hold: seconds the first tack must be kept; opts.turn: start by tacking (its cost is counted).
     *  opts.fine: smaller cells, for light wind; opts.worth: seconds a turn must win beyond its cost;
     *  opts.slow: long steps where the boat barely moves over the ground: plans, and any leg not found without (in the race it did a leg of R1 worse); opts.reach: go no further round than this many times the straight line.
     *  -> {ok, t (arrival), path: [{lat, lon, t, side, twa}], noTide: share of its time without a forecast} or {ok: false, why}. */
    function solveLeg(from, to, env, opts) {
        opts = opts || {};
        var kx = mPerLon((from.lat + to.lat) / 2), X = (to.lon - from.lon) * kx, Y = (to.lat - from.lat) * M_LAT, D = Math.hypot(X, Y);
        var dt = (D > 12000 ? FAR_DT : clip(D / 180, 20, 60)) * (opts.coarse || 1), cell = dt * (opts.fine && D <= 12000 ? 1.4 : 2.1), far = D > 12000, limit = opts.reach ? opts.reach * D : (far ? 1.5 : 1.8) * D + 1200, outX = far ? (SEA_LON - from.lon) * kx : -Infinity,
            home = far && from.lat < 37.4 && to.lat > 37.4, coast = far && to.lat < 37.4 || home, motor = env.water.motor || null, outY = coast ? (SEA_LAT - from.lat) * M_LAT : -Infinity, most = coast ? 150000 : 60000, seaStep = coast ? clip(D / 14000, 2, COAST_STEP) : SEA_STEP;
        var worth = opts.worth || TURN_WORTH_S, slow = opts.slow || coast;      // in a lee down the coast short steps never leave their cell: 68 min too long from off Santa Cruz
        // opts.gate {lat, west, east}: where a step crosses that latitude it has to be between those longitudes (in or out at a headland)
        var gt = opts.gate, gY = gt && (gt.lat - from.lat) * M_LAT, gW = gt && (gt.west - from.lon) * kx, gE = gt && (gt.east - from.lon) * kx;
        function barred(x0, y0, x1, y1) { if (!gt || y0 > gY === y1 > gY) return false; var at = x0 + (x1 - x0) * (y0 - gY) / (y0 - y1); return at < gW || at > gE; }
        // out to the Lightship: the Gate in fine steps, the open sea beyond it in long ones, or the search runs out before the mark
        function keyOf(x, y, sd) { var sea = x < outX || y < outY, c = sea ? cell * seaStep : cell; return ((Math.round(x / c) + 4096) * 16384 + (Math.round(y / c) + 4096) * 2 + (sd > 0 ? 1 : 0)) * 4 + (sd ? 0 : 2) + (sea ? 1 : 0); }
        var shutAtMark = env.water.land(to.lat, to.lon), leave = 250;
        // down the coast the margin is a mile: a boat that went in closer gets the way out of it, by the nearest open water
        if (coast && env.water.at(from.lat, from.lon) === 1) for (var ring = 200; ring <= 4000 && leave === 250; ring += 200) for (var dir = 0; dir < 360; dir += 15) {
            var spot = offset(from, dir, ring);
            if (env.water.at(spot.lat, spot.lon) === 0) leave = ring + 300;
        }
        // already inside a closed area (2023, 11:01 at the south tower): the shortest way out of it is allowed, into one never
        var shut = env.water.at(from.lat, from.lon) === 2 && !env.water.land(from.lat, from.lon);
        if (shut) for (ring = 50, leave = 0; ring <= 1500 && !leave; ring += 50) for (dir = 0; dir < 360; dir += 15) { spot = offset(from, dir, ring); if (env.water.at(spot.lat, spot.lon) < 2) leave = ring + 200; }
        function open(x, y) {
            var lat = from.lat + y / M_LAT, lon = from.lon + x / kx, k = env.water.at(lat, lon);
            if (!k) return true;
            // we may be, and the mark may be, inside the margin: leave or reach it, but never over land or a zone
            if (k === 2) return shut && !env.water.land(lat, lon) && Math.hypot(x, y) < leave;
            return k === 1 && !env.water.land(lat, lon) && (Math.hypot(x, y) < leave || Math.hypot(X - x, Y - y) < 250);
        }
        if (shutAtMark || env.water.at(to.lat, to.lon) === 3) return { ok: false, why: 'the mark is on land or off the map' };
        if (env.water.at(from.lat, from.lon) === 3) return { ok: false, why: 'we are off the map' };

        var side0 = opts.turn ? -from.side : from.side, w0 = env.wind(from.lat, from.lon, from.t);
        var t0 = from.t + (opts.turn ? tackCost(w0.tws, Math.abs(wrap(bearing(from, to) - w0.twd)) > 90) : 0), lockT = opts.hold ? from.t + opts.hold : 0;
        // the best tide anywhere could be this strong: keeps the estimate from hiding a good detour
        var maxC = 0, i;
        for (i = 0; i <= 8; i++) { var q = env.tide.at(from.lat + (to.lat - from.lat) * i / 8, from.lon + (to.lon - from.lon) * i / 8, from.t + i * 300); if (q) maxC = Math.max(maxC, Math.hypot(q.e, q.n)); }
        // (and 0.7: the wind may freshen on the way. Without it a leg in strong tide came out up to 6 min slower: tools/nav_bench.mjs)
        var ease = (opts.coarse > 1 ? 0.85 : 0.7) * 5.5 / (5.5 + Math.min(maxC, 3) + 0.4);
        // down the coast the wind here says little about the wind in five hours: with the estimate above, a detour to a better wind was given up
        // (2 Jan 2027: 20 min slower than the best way). There the rest is taken at the best speed the forecast holds anywhere: nothing is given up unseen.
        var fastest = 0, eastX = Infinity, northY = Infinity;
        if (coast) {
            for (i = 0; i <= 10; i++) for (var far1 = 0; far1 <= 2; far1++) for (var hr = 0; hr <= 12; hr += 2) {
                var fwd = env.wind(from.lat + (to.lat - from.lat) * i / 10, from.lon + (to.lon - from.lon) * i / 10 - far1 * 0.15, from.t + hr * 3600);
                if (!home) { fastest = Math.max(fastest, fwd.tws); continue; }
                // home is mostly upwind, and what can be made good toward the Gate is far less than her best speed: with that the search ran out of steps
                for (var off = -25; off <= 25; off += 25) { var bo = (bearing(from, to) + off) * D2R; fastest = Math.max(fastest, 1000 / KN / stillTime(1000 * Math.sin(bo), 1000 * Math.cos(bo), fwd, env.polar.target(fwd.tws), env.polar)); }
            }
            if (home) hr = Math.max(fastest, motor ? motor.kn : 0);
            else for (i = 60, hr = 0; i <= 170; i += 10) hr = Math.max(hr, env.polar.speed(i, fastest));
            fastest = (hr + 0.7) * KN;
            if (from.lat > SEA_LAT && from.lon > SEA_LON) { eastX = 2500; northY = 6000; }      // out through the Gate, not round the Bay first
            if (home) { eastX = X + 2500; northY = Y + 6000; }
        }
        function rest(gx, gy, w, tg) { return coast ? Math.hypot(gx, gy) / fastest : Math.min(stillTime(gx, gy, w, tg, env.polar), motor ? Math.hypot(gx, gy) / (motor.kn * KN) : Infinity) * ease; }
        var heap = [], seen = {}, steps = 0, best = null;
        push(heap, { x: 0, y: 0, t: t0, side: side0, twa: null, prev: null, pen: 0, f: 0 });
        while (heap.length && steps < most) {
            var n = pop(heap);
            if (n.done) { best = n; break; }
            var key = keyOf(n.x, n.y, n.side), big = n.x < outX || n.y < outY ? seaStep : 1, dtn = dt * big, celln = cell * big;
            if (seen[key]) continue;
            seen[key] = 1; steps++;
            var lat = from.lat + n.y / M_LAT, lon = from.lon + n.x / kx, w = env.wind(lat, lon, n.t), c = env.tide.at(lat, lon, n.t);
            if (!c) c = { e: 0, n: 0 };
            var tg = env.polar.target(w.tws), dx = X - n.x, dy = Y - n.y, dGo = Math.hypot(dx, dy), brg = Math.atan2(dx, dy) / D2R;
            var aim = fetchTo(brg, w, c, env.polar), locked = n.t < lockT && n.side;
            // straight to the mark from close by: exact, so a layline is a layline and not the nearest cell
            if (aim && !(motor && env.polar.speed(aim.twa, w.tws) < motor.below) && dGo < Math.max(700, 3 * celln) && !(locked && aim.side !== n.side)) {
                var clear = !barred(n.x, n.y, X, Y);
                for (var s = 1; s * 60 < dGo && clear; s++) clear = open(n.x + dx * s * 60 / dGo, n.y + dy * s * 60 / dGo);
                if (clear) {
                    var tn = n.side && aim.side !== n.side ? 1 : 0, ta = n.t + dGo / (aim.sog * KN) + tn * tackCost(w.tws, aim.twa > 90);
                    push(heap, { x: X, y: Y, t: ta, side: aim.side, twa: aim.twa, prev: n, f: ta + n.pen + tn * worth, done: true });
                }
            }
            var engine = motor && env.polar.speed(clip(Math.abs(wrap(brg - w.twd)), tg.up, tg.down), w.tws) < motor.below;
            for (i = 0; engine && i < MOTOR_FAN.length; i++) {
                var mh = (brg + MOTOR_FAN[i]) * D2R, mx = motor.kn * KN * Math.sin(mh) + c.e * KN, my = motor.kn * KN * Math.cos(mh) + c.n * KN, x1 = n.x + mx * dtn, y1 = n.y + my * dtn, end = !i && dGo < 1.2 * Math.hypot(mx, my) * dtn;
                if (end) { x1 = X; y1 = Y; }
                if (Math.hypot(x1, y1) + Math.hypot(X - x1, Y - y1) > limit || y1 > northY || y1 > outY && x1 > eastX || barred(n.x, n.y, x1, y1) || !end && seen[keyOf(x1, y1, 0)]) continue;
                var mk = Math.ceil(Math.hypot(x1 - n.x, y1 - n.y) / 60), clearWay = true;
                for (var mp = 1; mp <= mk && clearWay; mp++) clearWay = open(n.x + (x1 - n.x) * mp / mk, n.y + (y1 - n.y) * mp / mk);
                if (!clearWay) continue;
                var mt = n.t + (end ? dGo / Math.hypot(mx, my) : dtn), mpen = n.pen + (n.prev && !n.motor ? SWITCH_S : 0);
                push(heap, { x: x1, y: y1, t: mt, side: 0, motor: true, twa: Math.abs(wrap(brg + MOTOR_FAN[i] - w.twd)), prev: n, pen: mpen, done: end, f: mt + mpen + (end ? 0 : rest(X - x1, Y - y1, w, tg)) });
            }
            for (var sd = -1; sd <= 1; sd += 2) {
                if (locked && sd !== n.side) continue;
                var turns = n.side && sd !== n.side;
                var list = [tg.up, tg.up + 7, tg.down - 12, tg.down].concat(REACH_STEPS);
                if (aim && aim.side === sd) list.push(aim.twa);
                for (i = 0; i < list.length; i++) {
                    var twa = list[i], v = env.polar.speed(twa, w.tws) * KN, h = (w.twd + sd * twa) * D2R;
                    if (v < 0.2 || motor && v < motor.below * KN) continue;
                    var turn = turns ? tackCost(w.tws, twa > 90) : 0;
                    // slow over the ground (light wind, foul tide): sail on until out of this cell, or every step ends where it began
                    // and the search gives up with "no way through"
                    var vx = v * Math.sin(h) + c.e * KN, vy = v * Math.cos(h) + c.n * KN, go = slow ? clip(1.1 * celln / Math.max(Math.hypot(vx, vy), 0.01), dtn, 8 * dtn) : dtn;
                    if (go > dtn) {                               // a long step: the tide half way along it
                        var cm = env.tide.at(from.lat + (n.y + vy * go / 2) / M_LAT, from.lon + (n.x + vx * go / 2) / kx, n.t + go / 2);
                        if (cm) { vx += (cm.e - c.e) * KN; vy += (cm.n - c.n) * KN; }
                    }
                    var x = n.x + vx * go, y = n.y + vy * go;
                    var gx = X - x, gy = Y - y;
                    if (Math.hypot(x, y) + Math.hypot(gx, gy) > limit || y > northY || y > outY && x > eastX || barred(n.x, n.y, x, y)) continue;
                    var k2 = keyOf(x, y, sd);
                    if (seen[k2]) continue;
                    var ok = true, m = Math.ceil(Math.hypot(x - n.x, y - n.y) / 60);
                    for (var p = 1; p <= m && ok; p++) ok = open(n.x + (x - n.x) * p / m, n.y + (y - n.y) * p / m);
                    if (!ok) continue;
                    var t = n.t + go + turn, pen = n.pen + (turn ? worth : 0) + (n.motor ? SWITCH_S : 0);
                    push(heap, { x: x, y: y, t: t, side: sd, twa: twa, prev: n, pen: pen, f: t + pen + rest(gx, gy, w, tg) });
                }
            }
        }
        if (!best && !slow) { var again = { slow: true }; for (i in opts) if (i !== 'slow') again[i] = opts[i]; return solveLeg(from, to, env, again); }
        // too long for these steps (Richmond to Vallejo, Berkeley to the Lightship): longer ones, twice
        if (!best && steps >= most && D > 12000 && (opts.coarse || 1) < 2.2) { var wide = {}; for (i in opts) wide[i] = opts[i]; wide.coarse = (opts.coarse || 1) * 1.5; return solveLeg(from, to, env, wide); }
        if (!best && steps >= 60000) return { ok: false, why: 'this leg is too long to work out' };      // ours to fix, not the tide's fault
        if (!best) {
            // light wind in a foul tide: say so, it is a fact about the race and not a fault in the route
            var slow = 0;
            for (i = 0; i <= 8; i++) {
                var fa = from.lat + (to.lat - from.lat) * i / 8, fo = from.lon + (to.lon - from.lon) * i / 8, fq = env.tide.at(fa, fo, from.t), fw = env.wind(fa, fo, from.t);
                if (fq && !fetchTo(Math.atan2(X, Y) / D2R, fw, fq, env.polar)) slow = Math.max(slow, Math.hypot(fq.e, fq.n));
            }
            return { ok: false, foul: slow, why: slow ? 'the tide (' + slow.toFixed(1) + ' kn) is too strong for this wind' : 'no way through to the mark' };
        }
        var path = [];
        for (n = best; n; n = n.prev) path.push({ lat: from.lat + n.y / M_LAT, lon: from.lon + n.x / kx, t: n.t, side: n.side, twa: n.twa, motor: !!n.motor });
        path.reverse();
        // of the route alone: where the search only looked, a tide that is missing misleads nobody
        var none = 0;
        for (i = 1; i < path.length; i++) if (path[i].lat > TIDE_SOUTH && !env.tide.at(path[i].lat, path[i].lon, path[i].t)) none += path[i].t - path[i - 1].t;
        return { ok: true, t: best.t, path: path, noTide: none / Math.max(1, best.t - t0), steps: steps };
    }

    /** The turns on a leg's path: [{t, lat, lon, from, to, up}], the first being the next tack or gybe, which may be now. */
    function turnsOf(path) {
        var out = [];
        for (var i = 1; i < path.length; i++) if (path[i - 1].side && path[i].side && path[i].side !== path[i - 1].side)
            out.push({ t: path[i - 1].t, lat: path[i - 1].lat, lon: path[i - 1].lon, from: path[i - 1].side, to: path[i].side, up: path[i].twa < 90 });
        return out;
    }

    // how far round a path goes: the widest detour point, as a share of the straight line
    function round(path, to) { return Math.max.apply(null, path.map(function (p) { return dist(path[0], p) + dist(p, to); })) / dist(path[0], to); }
    /** In light air one knot decides the way to go, and no forecast is that good. So a long way round (r, the fastest in the
     *  forecast wind) is held against the best near the straight line, each sailed in the forecast wind and with 1 and 2 kn more
     *  (light air is seldom lighter than forecast, and the masthead has more than 10 m up). The long way is taken only when it
     *  is 5 % faster on average: a bet that pays 20 min and can cost 48 is not made.
     *  env.more(kn) -> env with that much more wind. -> r or the straighter one, with other: the way not taken:
     *  {path, t, by: [min it is faster (+) or slower (-) in each of the three], long: it is the long one}. */
    var MORE = [0, 1, 2], LOST_S = 6 * 3600;
    function steady(at, to, env, o, r) {
        if (round(r.path, to) <= 1.25) return r;
        var envs = MORE.map(function (k) { return k ? env.more(k) : env; }), pt = null, top = 0, near = null, reach = 0;
        function go(from, mark, e, max) { return solveLeg(from, mark, e, { coarse: 1.4, fine: true, slow: true, worth: o.worth, reach: max }); }
        [1.25, 1.5].forEach(function (x) { if (!near) { var s = go(at, to, env, x); if (s.ok) { near = s; reach = x; } } });
        if (!near) { r.other = null; return r; }
        // the long way in other winds: by the point where it is furthest round
        r.path.forEach(function (p) { var d = dist(at, p) + dist(p, to); if (d > top) { top = d; pt = p; } });
        function mins(t) { return Math.min(LOST_S, t - at.t) / 60; }
        var a = envs.map(function (e, k) {
            if (!k) return mins(r.t);
            var x = go(at, pt, e), y = x.ok && go({ lat: pt.lat, lon: pt.lon, t: x.t, side: x.path[x.path.length - 1].side }, to, e);
            return y && y.ok ? mins(y.t) : LOST_S / 60;
        }), b = envs.map(function (e, k) { var x = k ? go(at, to, e, reach) : near; return x.ok ? mins(x.t) : LOST_S / 60; });
        function sum(x) { return x[0] + x[1] + x[2]; }
        var far = sum(a) < (1 - PLAIN / 2) * sum(b), best = far ? r : near, not = far ? near : r, m = far ? a : b, n = far ? b : a;
        best.other = { path: not.path, t: not.t, by: m.map(function (x, k) { return Math.round(x - n[k]); }), long: !far };
        return best;
    }

    // under way from t: far round, or nearer the mark by less than 1 kn
    function drifts(r, at, to, t) { return round(r.path, to) > 1.5 || dist(at, to) / (r.t - t) < KN; }

    /** In light air a way far round (over 1.5 times the straight line), or one hardly getting nearer, is mostly drifting about till the wind comes back, on paper a little
     *  sooner there. A crew anchors and then goes nearly straight, so the plan does too, unless that costs over a quarter more time.
     *  The leg taken carries drift: {path, t}, the way not taken. */
    function patient(at, to, env, o, r) {
        if (!drifts(r, at, to, at.t + (r.wait || 0))) return r;
        for (var z = Math.round((r.wait || 0) / 1800) + 1, end = at.t + 1.25 * (r.t - at.t); z <= 10; z++) {
            var t = at.t + z * 1800;
            if (t >= end || (env.tide.end && t > env.tide.end)) return r;
            var g = solveLeg({ lat: at.lat, lon: at.lon, t: t, side: 0 }, to, env, { coarse: 1.4, fine: o.fine, worth: o.worth, slow: o.slow, reach: 1.25 });
            if (g.ok && g.t <= end && !drifts(g, at, to, t)) { anchored(g, at, z * 1800); g.drift = { path: r.path, t: r.t }; return g; }
        }
        return r;
    }
    function anchored(g, at, s) { g.wait = s; g.path.unshift({ lat: at.lat, lon: at.lon, t: at.t, side: 0, twa: null }); }

    /** Round the marks still to come: boat {lat, lon, t, side}, marks [{lat, lon, …}]. -> {ok, eta, legs: [solveLeg's]}
     *  opts.plain (the plan before the start): a leg that is no beat and goes a long way round is held against the best route
     *  that does not. The long way must win by 20 s and by PLAIN of the leg, for it leans on the forecast all the way; else the
     *  plain route is taken and carries the other as long: {path, t}. A long one kept carries short: {path, t}, or false: none.
     *  A plan stops where the tide forecast does (env.tide.end): slack water made up is no plan. */
    var LIGHT = 5;                              // kn: under this the plan is checked for a little more wind
    function solveCourse(boat, marks, env, opts) {
        var at = boat, legs = [];
        for (var i = 0; i < marks.length; i++) {
            if (opts && opts.plain && env.tide.end && at.t > env.tide.end) return { ok: false, why: 'past the end of the tide forecast', ends: env.tide.end, leg: i, legs: legs };
            var o = i ? { coarse: 1.4, fine: opts && opts.fine, worth: opts && opts.worth, slow: opts && opts.slow } : opts, r = solveLeg(at, marks[i], env, o);
            // a plan: searched once more, shy of turns. The steps are coarse, and now and then that way comes out quicker: the quicker one counts
            if (r.ok && opts && opts.plain) {
                var calmer = {}; for (var key in o) calmer[key] = o[key]; calmer.worth = 45;
                var r2 = solveLeg(at, marks[i], env, calmer), price = function (x) { return x.t + (o.worth || TURN_WORTH_S) * turnsOf(x.path).length; };
                if (r2.ok && price(r2) < price(r)) r = r2;
            }
            // too little wind for the tide just now: a crew anchors till it eases, so a plan does too, and says so (wait, s)
            for (var z = 1; !r.ok && opts && opts.plain && z <= 10; z++) {
                var later = at.t + z * 1800;
                if (env.tide.end && later > env.tide.end) break;
                var g = solveLeg({ lat: at.lat, lon: at.lon, t: later, side: 0 }, marks[i], env, o);
                if (g.ok) { anchored(g, at, z * 1800); r = g; }
            }
            if (!r.ok) return { ok: false, why: r.why, foul: r.foul, leg: i, legs: legs };
            if (opts && opts.plain && env.more && !r.wait && env.wind(at.lat, at.lon, at.t).tws < LIGHT) r = steady(at, marks[i], env, o, r);
            else if (opts && opts.plain && Math.abs(wrap(bearing(at, marks[i]) - env.wind(at.lat, at.lon, at.t).twd)) >= 60 && !r.wait && round(r.path, marks[i]) > 1.25) {
                var s = solveLeg(at, marks[i], env, { coarse: o.coarse, fine: o.fine, worth: o.worth, slow: o.slow, hold: o.hold, reach: 1.25 });
                if (s.ok && s.t - r.t < Math.max(20, PLAIN * (r.t - at.t))) { s.long = { path: r.path, t: r.t }; r = s; }
                else r.short = s.ok ? { path: s.path, t: s.t } : false;
            }
            if (opts && opts.plain && env.more && env.wind(at.lat, at.lon, at.t).tws < LIGHT) r = patient(at, marks[i], env, o, r);
            legs.push(r);
            at = { lat: marks[i].lat, lon: marks[i].lon, t: r.t, side: 0 };
        }
        return { ok: true, eta: at.t, legs: legs };
    }

    return { TIDE_SOUTH: TIDE_SOUTH, makeCoast: makeCoast, COAST_M: COAST_M, KN: KN, SHORE_M: SHORE_M, wrap: wrap, norm: norm, clip: clip, dist: dist, bearing: bearing, offset: offset, tackCost: tackCost, trust: trust,
        makeWater: makeWater, makeTide: makeTide, makeWind: makeWind, overWater: overWater, waterWind: waterWind, makePolar: makePolar, fetchTo: fetchTo, solveLeg: solveLeg, solveCourse: solveCourse, turnsOf: turnsOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = NavEngine;
