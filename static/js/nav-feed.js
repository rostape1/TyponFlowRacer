/**
 * Race navigator, its inputs: the same set of numbers from the boat's instruments or from a past race, so the
 * rest cannot tell them apart. docs/navigator.md. No DOM, no fetch. Uses NavEngine and HelmLogic.
 *
 * at(t) -> {st: {t, lat, lon, side, bad}, tide: [{t, lat, lon, e, n, side}], wind: [{t, twd, tws}], own, boats}
 * bad: why the numbers can't be trusted now (shown, and no advice is given). Nothing from after t is ever used.
 */
var NavFeed = (function () {
    var E = typeof NavEngine !== 'undefined' ? NavEngine : require('./nav-engine.js');
    var KEEP_S = 7200;
    var VAR_E = 15.1;                                    // magnetic variation on the Bay (tools/build_polar.py VAR_E)
    /** Compass error, degrees to add. Only the two beat headings are published from the September fit (docs/polar.md:
     *  -4.3 at 198, +0.9 at 273): between them a line, fading to none 45 degrees outside. */
    function deviation(h) {
        h = E.norm(h);
        if (h >= 198 && h <= 273) return -4.3 + 5.2 * (h - 198) / 75;
        if (h > 153 && h < 198) return -4.3 * (h - 153) / 45;
        if (h > 273 && h < 318) return 0.9 * (318 - h) / 45;
        return 0;
    }
    function from(list, t) { var i = list.length; while (i && list[i - 1].t > t) i--; return i; }
    function cut(list, t, keep) { var b = from(list, t), a = from(list, t - keep); return list.slice(a, b); }

    /** A past race (static/races/<regatta>.json's race, its field names, the race's -fleet.json or null). */
    function replay(race, fields, fleet) {
        var me = race.boats[0], f = {}, side = 0, own = [], wind = [], tide = [];
        fields.forEach(function (n, i) { f[n] = i; });
        me.pts.forEach(function (r, i) {
            var q = me.inst && me.inst[i] || [], heel = q[0], hdg = q[1], t = r[f.t], twa = r[f.twa];
            if (heel != null && Math.abs(heel) >= 5) side = heel > 0 ? 1 : -1;      // heeled to starboard: wind from port
            own.push({ t: t, lat: r[f.lat], lon: r[f.lon], side: side, spd: r[f.spd] });
            if (hdg != null && twa != null && side) wind.push({ t: t, twd: E.norm(hdg - side * twa), tws: r[f.tws] });
            // the file's current is a 5 min mean centred on its time: known only 150 s later
            if (q[2] != null && side) tide.push({ t: t + 150, lat: r[f.lat], lon: r[f.lon], e: q[2], n: q[3], side: side });
        });
        var boats = race.boats.slice(1).map(function (b) { return { name: b.name, type: 36, pts: b.pts.map(function (r) { return { t: r[f.t], lat: r[f.lat], lon: r[f.lon] }; }) }; });
        if (fleet) fleet.vessels.forEach(function (v) { boats.push({ name: v.name, type: null, pts: v.pts.map(function (r) { return { t: r[0], lat: r[1], lon: r[2] }; }) }); });
        return {
            replay: true, start: race.start / 1000, finish: race.finish / 1000, track: own,
            at: function (t) {
                var i = from(own, t) - 1, p = own[Math.max(0, i)];
                return { st: { t: t, lat: p.lat, lon: p.lon, side: p.side, spd: p.spd, bad: i < 0 || t - p.t > 15 ? 'No position at this moment in the log' : null },
                    tide: cut(tide, t, KEEP_S), wind: cut(wind, t, 1500), own: cut(own, t, 600),
                    boats: boats.map(function (b) { return { name: b.name, type: b.type, pts: cut(b.pts, t, 600) }; }).filter(function (b) { return b.pts.length; }) };
            }
        };
    }

    /** The boat itself. feed(state, now ms) once a second with nmea-store's state; ais(vessel, now ms) per report. logic: HelmLogic. */
    function live(logic) {
        var own = [], wind = [], tide = [], boats = {}, buf = [], side = 0, sideT = null, lastPos = null, lastAny = 0, noTide = 'No measured tide yet';
        function trim(list, t, keep) { while (list.length && list[0].t < t - keep) list.shift(); }
        return {
            replay: false,
            feed: function (s, nowMs) {
                var t = nowMs / 1000;
                if (own.length && t < own[own.length - 1].t - 5) { own.length = wind.length = tide.length = buf.length = 0; side = 0; boats = {}; }   // a log replay sought back
                if (s.lat != null && s.lastUpdate != null && nowMs - s.lastUpdate < 5000 && (!lastPos || lastPos.lat !== s.lat || lastPos.lon !== s.lon)) {
                    lastPos = { t: t, lat: s.lat, lon: s.lon };
                    if (!own.length || t - own[own.length - 1].t >= 5) own.push({ t: t, lat: s.lat, lon: s.lon, side: side });
                }
                var fresh = s.awa != null && s.aws != null && s.bsp != null && s.awaAt && nowMs - s.awaAt < 12000 && s.bspAt && nowMs - s.bspAt < 8000 && s.heading != null && s.headingAt && nowMs - s.headingAt < 3000;
                if (fresh) {
                    var c = logic.chain(s.awa, s.aws, s.bsp, s.rollAt && nowMs - s.rollAt < 5000 ? s.roll : 0);
                    var hdg = E.norm(s.heading + VAR_E + deviation(s.heading + VAR_E)), sd = c.twa > 0 ? -1 : 1;    // wind from starboard (+): starboard tack
                    // the side counts once it has lasted 10 s: a tack, not a luff
                    if (sd !== side) { if (sideT == null) sideT = t; if (!side || t - sideT > 10) { side = sd; sideT = null; buf.length = 0; } } else sideT = null;
                    lastAny = t;
                    if (!wind.length || t - wind[wind.length - 1].t >= 5) wind.push({ t: t, twd: E.norm(hdg + c.twa), tws: c.tws10 });
                    if (s.sog != null && s.cog != null && s.sog > 1 && sideT == null) {
                        // tide = over the ground less through the water (heading, plus leeway away from the wind)
                        var w = (hdg + side * c.lee) * Math.PI / 180, g = s.cog * Math.PI / 180;
                        buf.push({ t: t, e: s.sog * Math.sin(g) - c.stw * Math.sin(w), n: s.sog * Math.cos(g) - c.stw * Math.cos(w) });
                    }
                }
                trim(buf, t, 120); trim(own, t, 7200); trim(wind, t, 1500); trim(tide, t, KEEP_S);
                if (buf.length >= 40 && lastPos && (!tide.length || t - tide[tide.length - 1].t >= 10)) {
                    var e = 0, n = 0;
                    buf.forEach(function (b) { e += b.e; n += b.n; });
                    tide.push({ t: t, lat: lastPos.lat, lon: lastPos.lon, e: e / buf.length, n: n / buf.length, side: side });
                }
            },
            ais: function (v, nowMs) {
                if (!v || !v.mmsi || v.is_own_vessel || v.lat == null || v.lon == null) return;
                var t = (v._reportedAt || nowMs) / 1000, b = boats[v.mmsi] || (boats[v.mmsi] = { name: '', type: null, pts: [] }), z = b.pts[b.pts.length - 1];
                b.name = v.name || b.name || String(v.mmsi);
                if (v.ship_type != null) b.type = v.ship_type;
                if (z && (t - z.t < 5 || z.lat === v.lat && z.lon === v.lon)) return;
                b.pts.push({ t: t, lat: v.lat, lon: v.lon });
                trim(b.pts, t, 900);
            },
            track: own,
            // backup without the boat's instruments: this device's own GPS, only while the boat's position is missing
            gps: function (p, nowMs) {
                var t = nowMs / 1000;
                if (lastPos && !lastPos.device && t - lastPos.t < 15) return;
                lastPos = { t: t, lat: p.lat, lon: p.lon, device: true, sog: p.sog, cog: p.cog };
                if (!own.length || t - own[own.length - 1].t >= 5) own.push({ t: t, lat: p.lat, lon: p.lon, side: 0 });
                trim(own, t, 14400);
            },
            /** Are the boat's instruments talking? */
            instruments: function (t) { return !!lastAny && t - lastAny <= 15; },
            // hand: {twd, tws} typed in or forecast, used only while the instruments are silent
            at: function (t, hand) {
                if (hand && lastPos && t - lastPos.t <= 15 && !(lastAny && t - lastAny <= 15)) {
                    var a = E.wrap(hand.twd - lastPos.cog), sd = lastPos.sog > 1 && lastPos.cog != null && Math.abs(a) < 175 ? a < 0 ? 1 : -1 : 0;
                    return { st: { t: t, lat: lastPos.lat, lon: lastPos.lon, side: sd, bad: null, backup: true }, tide: [], wind: [{ t: t, twd: hand.twd, tws: hand.tws }], own: cut(own, t, 600),
                        boats: Object.keys(boats).map(function (k) { return { name: boats[k].name, type: boats[k].type, pts: cut(boats[k].pts, t, 600) }; }).filter(function (b) { return b.pts.length; }) };
                }
                var bad = !lastPos ? 'No GPS position' : t - lastPos.t > 15 ? 'GPS position is ' + Math.round(t - lastPos.t) + ' s old'
                    : !lastAny ? 'No wind, speed or heading' : t - lastAny > 15 ? 'Wind, speed or heading stopped ' + Math.round(t - lastAny) + ' s ago' : null;
                return { st: { t: t, lat: lastPos && lastPos.lat, lon: lastPos && lastPos.lon, side: side, bad: bad },
                    tide: tide.slice(), wind: wind.slice(), own: cut(own, t, 600),
                    boats: Object.keys(boats).map(function (k) { return { name: boats[k].name, type: boats[k].type, pts: cut(boats[k].pts, t, 600) }; }).filter(function (b) { return b.pts.length; }) };
            }
        };
    }

    /** A past race's tide file, as a layer for NavEngine.makeTide: the plain model, not the fit to what we measured that day. */
    function tideFile(f) {
        var k = function (a) { return Float32Array.from(a, function (x) { return x / 100; }); };
        return { t: f.hours, south: f.bounds.south, west: f.bounds.west, dlat: f.step, dlon: f.step, nx: f.nx, ny: f.ny, u: f.u.map(k), v: f.v.map(k) };
    }
    /** The current down the coast (data/coast/currents.json) as a layer, the last one: 4 km cells, for where the Bay's model ends. */
    function coastLayer(f) {
        var k = function (a) { return Float32Array.from(a, function (x) { return x / 100; }); };
        return { coast: true, gap: 7500, t: f.t, south: f.south, west: f.west, dlat: f.step, dlon: f.step, nx: f.nx, ny: f.ny, u: f.u.map(k), v: f.v.map(k) };
    }
    /** The wind down the coast in HRRR's own detail (data/coast/wind.json): windGrid's g.fine. */
    function coastWind(f) {
        var k = function (a) { return Float32Array.from(a, function (x) { return x / 10; }); };
        return { t: f.t, south: f.south, west: f.west, dlat: f.step, dlon: f.step, nx: f.nx, ny: f.ny, e: f.e.map(k), n: f.n.map(k) };
    }
    /** The live forecast's hourly grids [{t, g: {bounds, nx, ny, u: rows, v: rows}}] of one kind, as a layer. */
    function tideGrids(list) {
        if (!list.length) return null;
        // one grid size only: the one most hours have (two can meet in a cache when the forecast's area changes)
        var size = {}, key = function (x) { return x.g.nx + 'x' + x.g.ny; }; list.forEach(function (x) { size[key(x)] = (size[key(x)] || 0) + 1; });
        list = list.filter(function (x) { return !list.some(function (y) { return size[key(y)] > size[key(x)]; }); });
        var g0 = list[list.length - 1].g, b = g0.bounds;
        function flat(rows) { var o = new Float32Array(g0.nx * g0.ny), i = 0; rows.forEach(function (r) { r.forEach(function (x) { o[i++] = x || 0; }); }); return o; }
        list = list.filter(function (x) { return x.g.nx === g0.nx && x.g.ny === g0.ny; });
        return { gap: 7500, t: list.map(function (x) { return x.t; }), south: b.south, west: b.west, dlat: (b.north - b.south) / (g0.ny - 1), dlon: (b.east - b.west) / (g0.nx - 1), nx: g0.nx, ny: g0.ny,
            u: list.map(function (x) { return flat(x.g.u); }), v: list.map(function (x) { return flat(x.g.v); }) };
    }

    // the wind forecast, sampled by the page: {t: [unix s], south, west, dlat, dlon, nx, ny, e: [per hour], n} in knots, blowing toward
    function windGrid(g) {
        if (!g || g.t.length < 2) return null;
        function blow(g, lat, lon, t) {
            var h = 0, T = g.t;
            while (h < T.length - 2 && T[h + 1] <= t) h++;
            var f = E.clip((t - T[h]) / (T[h + 1] - T[h]), 0, 1);
            var y = E.clip((lat - g.south) / g.dlat, 0, g.ny - 1.001), x = E.clip((lon - g.west) / g.dlon, 0, g.nx - 1.001), j = Math.floor(y), i = Math.floor(x), e = 0, n = 0;
            for (var q = 0; q < 4; q++) {
                var k = (j + (q >> 1)) * g.nx + i + (q & 1), w = (q >> 1 ? y - j : 1 - y + j) * (q & 1 ? x - i : 1 - x + i);
                e += w * (g.e[h][k] * (1 - f) + g.e[h + 1][k] * f); n += w * (g.n[h][k] * (1 - f) + g.n[h + 1][k] * f);
            }
            return [e, n];
        }
        // down the coast the finer grid, in its own hours: eased in over 0.06 degrees from its edges at sea
        var K = g.fine && g.fine.t.length > 1 ? g.fine : null;
        var at = function (lat, lon, t) {
            var w = blow(g, lat, lon, t), k = K && t >= K.t[0] && t <= K.t[K.t.length - 1] ? E.clip(Math.min(K.south + (K.ny - 1) * K.dlat - lat, lat - K.south, lon - K.west) / 0.06, 0, 1) : 0;
            if (k && lon < K.west + (K.nx - 1) * K.dlon) { var f = blow(K, lat, lon, t); w = [w[0] + k * (f[0] - w[0]), w[1] + k * (f[1] - w[1])]; }
            return { twd: E.norm(Math.atan2(-w[0], -w[1]) * 180 / Math.PI), tws: Math.hypot(w[0], w[1]) };
        };
        // outside its hours it repeats the nearest one: whoever plans with it asks this first
        at.covers = function (t) { return t >= g.t[0] - 60 && t <= g.t[g.t.length - 1] + 60; };
        return at;
    }

    /** Is each forecast in hand, how old is it, and does it cover the race? For the page's Forecasts card.
     *  i: {now, from, to: the hours needed; tide: {run, t: [hours held], fine: [same, the 100 m grid], refused: age in h of a run too old to use, or ends: where a run stops short of the start} or null,
     *  wind: {got: when fetched, t} or null, tideBusy, windBusy}; when(t) -> text. -> [{name, state: ok | bad | wait, text}] */
    function forecasts(i, when) {
        function gaps(T, to) { var have = {}, out = []; (T || []).forEach(function (t) { have[Math.round(t / 3600)] = 1; }); for (var h = Math.floor(i.from / 3600); h <= Math.ceil((to || i.to) / 3600); h++) if (!have[h]) out.push(h * 3600); return out; }
        function age(t) { var m = Math.max(0, Math.round((i.now - t) / 60)); return m < 90 ? m + ' min old' : Math.round(m / 60) + ' h old'; }
        function span(T) { return 'covers ' + when(T[0]) + ' to ' + when(T[T.length - 1]); }
        function one(name, x, busy, T, made, oldH, label, fine, to) {
            var g = x ? gaps(T, to) : [];
            if (busy && (!x || g.length)) return { name: name, state: 'wait', text: 'loading' };
            if (x && x.refused) return { name: name, state: 'bad', text: 'NOT USED: the newest run is ' + x.refused + ' h old' };
            if (x && x.ends) return { name: name, state: 'bad', text: 'TOO EARLY: the forecast ends ' + when(x.ends) + ', look again nearer the start' };
            if (!x || !T.length) return { name: name, state: 'bad', text: 'NOT LOADED' };
            var about = label + ' ' + when(made) + ', ' + age(made) + ', ' + span(T);
            if (i.now - made > oldH * 3600) return { name: name, state: 'bad', text: 'TOO OLD: ' + about };
            if (g.length) return { name: name, state: 'bad', text: (g[0] > T[T.length - 1] || g[g.length - 1] < T[0] ? 'DOES NOT COVER THE RACE: ' : g.length + (g.length > 1 ? ' HOURS' : ' HOUR') + ' MISSING, from ' + when(g[0]) + ': ') + about };
            var f = fine ? gaps(fine, to) : [];
            if (f.length) return busy ? { name: name, state: 'wait', text: 'loading the fine grid near the Gate' } : { name: name, state: 'bad', text: 'FINE GRID NEAR THE GATE MISSING ' + f.length + (f.length > 1 ? ' HOURS' : ' HOUR') + ', from ' + when(f[0]) + ': ' + about };
            return { name: name, state: 'ok', text: 'ready: ' + about };
        }
        // down the coast the Bay's tide is needed only until we are out of it (tideTo), then the coast's current
        var T = i.tide, W = i.wind, K = i.coast;
        return [i.outside ? { name: 'Tide', state: 'ok', text: 'not needed out here' } : one('Tide', T, i.tideBusy, T && T.t, T && T.run, 12, 'NOAA run', T && (T.fine || []), i.tideTo), one('Wind', W, i.windBusy, W && W.t, W && (W.made || W.got), 6, 'forecast of')].concat(i.coasting ? [one('Coast current', K, i.tideBusy, K && K.t, K && K.run, 36, 'NOAA run'), one('Coast wind', i.shoreWind, i.windBusy, i.shoreWind && i.shoreWind.t, i.shoreWind && i.shoreWind.run, 6, 'forecast of')] : []);
    }

    return { VAR_E: VAR_E, forecasts: forecasts, windGrid: windGrid, replay: replay, live: live, tideFile: tideFile, tideGrids: tideGrids, coastLayer: coastLayer, coastWind: coastWind, deviation: deviation };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = NavFeed;
