// The course as the 3D replay draws it: the marks Typon rounded, the estimated start and finish lines, and
// the finish card's gaps. One copy for the page (replay3d.html) and the Vision Pro export
// (tools/export_ar.mjs), so the two cannot disagree (P20). Positions are [lon, lat].
import { roundings, stateAt } from './sailboat3d.js';
import { metres } from './ahead.js';

const DEG = Math.PI / 180;
export const brgTo = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * DEG), b[1] - a[1]) / DEG + 360) % 360;
export function offset(ll, brg, dist) {
    const R = 6371008.8, d = dist / R, b = brg * DEG, la = ll[1] * DEG, lo = ll[0] * DEG;
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    return [(lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2))) / DEG, la2 / DEG];
}

// The regatta's course marks (races/marks-<regatta>.json) that Typon rounded: she came within 200 m and her
// course turned at least 45° there (over 90 s either side of her closest point), or she switched between
// upwind and downwind within 400 m of it (roundings()). A switch with no known mark near it (the
// windward-leeward courses' temporary marks) gets a yellow buoy where she switched, labelled as an estimate.
// -> [{ at, color, label }]
export function courseMarks(pts, start, finish, known) {
    const dist = (a, b) => Math.hypot((a.lon - b.lon) * Math.cos(a.lat * DEG), a.lat - b.lat) * 111320;
    const brg = (a, b) => Math.atan2((b.lon - a.lon) * Math.cos(a.lat * DEG), b.lat - a.lat) / DEG;
    const turns = roundings(pts, start, finish), sailed = pts.filter(p => p.t >= start && p.t <= finish);
    const turnedAt = k => {
        let c = null, cd = Infinity;
        for (const p of sailed) { const x = dist(p, k); if (x < cd) { cd = x; c = p; } }
        if (!c || cd > 200) return false;
        const a = sailed.find(p => p.t >= c.t - 90), b = sailed.findLast(p => p.t <= c.t + 90);
        return Math.abs(((brg(c, b) - brg(a, c)) + 540) % 360 - 180) >= 45;
    };
    return [...known.filter(k => turnedAt(k) || turns.some(({ p }) => dist(p, k) < 400)).map(k => ({ at: [k.lon, k.lat], color: k.color, label: k.code + ' ' + k.name })),
        ...turns.filter(({ p }) => !known.some(k => dist(p, k) < 400)).map(({ p }) => ({ at: [p.lon, p.lat], color: 'Y', label: 'mark (est.)' }))];
}

// The marks in the order Typon rounded them, for the laylines (Vision Pro's Take Helm): one per rounding
// (roundings(): each switch between upwind and downwind), in time order, so a mark rounded twice is here twice.
// Each at the nearest known mark within 400 m of where she switched, else at that point as 'mark (est.)'; t is
// when she switched. A mark she only reached past (no switch) is not here: the game's legs are beats and runs.
export function courseLegs(pts, start, finish, known) {
    const dist = (a, b) => Math.hypot((a.lon - b.lon) * Math.cos(a.lat * DEG), a.lat - b.lat) * 111320;
    return roundings(pts, start, finish).map(({ p }) => {
        let k = null, kd = 400;
        for (const m of known) { const d = dist(p, m); if (d < kd) { kd = d; k = m; } }
        return k ? { at: [k.lon, k.lat], label: k.code + ' ' + k.name, t: p.t } : { at: [p.lon, p.lat], label: 'mark (est.)', t: p.t };
    });
}

// The start line, estimated: nobody records it, and it moves from race to race. Square to the wind at the gun
// (me: Typon's state then), through Typon, spanning the boats there (pos: [{lat, lon}], our rivals and the AIS
// fleet) within 500 m of her and 80 m of it, plus 40 m each end; at least 100 m each side of her. The
// committee boat at the starboard end (right, looking upwind), the pin to port. -> [pin, committee boat]
export function startLineAt(me, pos) {
    if (!me || me.twd == null) return null;
    const w = me.twd * DEG, c = Math.cos(me.lat * DEG), ux = Math.sin(w), uy = Math.cos(w);
    const local = pos.filter(Boolean).map(p => { const e = (p.lon - me.lon) * c * 111320, n = (p.lat - me.lat) * 111320;
        return { u: e * ux + n * uy, x: e * uy - n * ux, d: Math.hypot(e, n) }; }).filter(p => p.d < 500);
    const on = local.filter(p => Math.abs(p.u) < 80);      // through Typon at the gun, so she starts on time
    const x0 = Math.min(-60, ...on.map(p => p.x)) - 40, x1 = Math.max(60, ...on.map(p => p.x)) + 40;
    const end = x => { const e = x * uy, n = -x * ux; return [me.lon + e / (c * 111320), me.lat + n / 111320]; };
    return [end(x0), end(x1)];
}

// The finish, also estimated: square to Typon's course over her last 30 s, through where she was at her finish
// time (her track can end a few seconds, or a minute, before it: carried on at her last speed), 250 m long.
export function finishOf(pts, finishT) {
    const last = pts.at(-1), prev = pts.findLast(p => p.t <= last.t - 30) || pts[0];
    const crs = brgTo([prev.lon, prev.lat], [last.lon, last.lat]);
    const at = offset([last.lon, last.lat], crs, Math.max(0, finishT - last.t) * (last.spd || 6) * 0.5144);
    return { at, crs, line: [offset(at, crs - 90, 125), offset(at, crs + 90, 125)] };
}

// The finish card's gaps: each rival's time from its finish time (regattas.json, as race.finishes; for a rival
// with AIS and none given, the end of its track if that is at our finish), and for rivals with AIS, metres: how
// far from our finish point we were when they finished, or they were when we did. Earliest first.
export function finishRows(race, boats, at, gapS) {
    const finT = race.finish / 1000, own = boats.find(b => b.own);
    const here = (b, tt) => { const q = stateAt(b.pts, tt, b.own ? 10 : 60, gapS); return q && [q.lon, q.lat]; };
    const rows = [];
    for (const name of new Set([...Object.keys(race.finishes || {}), ...boats.filter(b => !b.own).map(b => b.name)])) {
        const b = boats.find(x => !x.own && x.name === name);
        let tf = race.finishes?.[name] != null ? race.finishes[name] / 1000 : null;
        if (tf == null && b) { const l = b.pts.at(-1); if (metres([l.lon, l.lat], at) < 400) tf = l.t; }
        if (tf == null) continue;
        const p = b && (tf < finT ? here(own, tf) : here(b, finT));
        rows.push({ name, tf, dt: tf - finT, m: p && metres(p, at) });
    }
    return rows.sort((a, b) => a.tf - b.tf);
}

// The review's headline: its bold opening (static/reviews/<race>.md).
export function headlineOf(md) {
    const m = md.match(/^## Headline\s*\n+\*\*([\s\S]+?)\*\*/m);
    return m ? m[1].replace(/\s+/g, ' ').replace(/\*/g, '') : null;
}
