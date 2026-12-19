// Who's ahead of Typon, and by how much: one copy for the 3D replay (replay3d.html draws it) and the
// Vision Pro export (tools/export_ar.mjs writes it per frame), so the two cannot disagree (P20).
import { idxAt } from './sailboat3d.js';

const DEG = Math.PI / 180;
// metres east and south of (lat0, lon0)
export const eastSouth = (lat0, lon0, lat, lon) => [(lon - lon0) * DEG * 6371000 * Math.cos(lat0 * DEG), -(lat - lat0) * DEG * 6371000];
export const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * DEG), b[1] - a[1]) * 111320;
export const cumulative = pts => pts.reduce((a, p, i) => (a.push(i ? a[i - 1] + metres([pts[i - 1].lon, pts[i - 1].lat], [p.lon, p.lat]) : 0), a), []);

export const AHEAD = { WIND_R: 2000, TRACK_R: 3000, TRACK_OFF: 1500, TRACK_WIN: 3600 };

// Logged races: metres up the wind (down it on a run) from Typon to each rival within 2 km, + = ahead, and
// the time that is at her VMG (null when she is barely moving). me: stateAt's state; rivals: [{i, lat, lon}].
export function aheadWind(me, rivals) {
    const mode = me?.p?.mode;
    if (!(mode === 'u' || mode === 'd') || me.twd == null) return [];
    const vmg = me.p.spd && me.p.twa != null ? Math.abs(me.p.spd * 0.5144 * Math.cos(me.p.twa * DEG)) : 0;
    const w = me.twd * DEG, out = [];
    for (const b of rivals) {
        const [e, so] = eastSouth(me.lat, me.lon, b.lat, b.lon);
        const r = Math.hypot(e, so);
        if (!(r < AHEAD.WIND_R)) continue;
        const up = e * Math.sin(w) - so * Math.cos(w), du = mode === 'u' ? up : -up;
        out.push({ i: b.i, r, du, dt: vmg > 0.3 ? du / vmg : null });
    }
    return out;
}

// Where on Typon's own track, within an hour of t, a point is closest (within 1.5 km): the time she was
// (or will be) there and her distance sailed to it. Her own pace, so it allows for the tide and wind she had.
export function alongTrack(pts, cum, t, ll, gapS) {
    const i0 = idxAt(pts, t - AHEAD.TRACK_WIN), i1 = idxAt(pts, t + AHEAD.TRACK_WIN), c = Math.cos(ll[1] * DEG);
    let best = null;
    for (let i = i0; i < i1; i++) {
        const a = pts[i], b = pts[i + 1];
        if (b.t - a.t > gapS) continue;
        const ax = (a.lon - ll[0]) * c * 111320, ay = (a.lat - ll[1]) * 111320, bx = (b.lon - ll[0]) * c * 111320, by = (b.lat - ll[1]) * 111320;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, f = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        const d = Math.hypot(ax + f * dx, ay + f * dy);
        if (!best || d < best.d) best = { d, t: a.t + f * (b.t - a.t), m: cum[i] + f * (cum[i + 1] - cum[i]) };
    }
    return best && best.d < AHEAD.TRACK_OFF ? best : null;
}

// Tracker races (no wind of our own): each rival within 3 km against where Typon sailed. dt: + = ahead by
// that many seconds of her sailing; du: metres of her track between them.
export function aheadTracked(pts, cum, t, me, rivals, gapS) {
    const j = idxAt(pts, t), b1 = pts[j + 1];
    const mNow = cum[j] + (b1 ? Math.max(0, Math.min(1, (t - pts[j].t) / (b1.t - pts[j].t))) * (cum[j + 1] - cum[j]) : 0);
    const out = [];
    for (const b of rivals) {
        const r = Math.hypot(...eastSouth(me.lat, me.lon, b.lat, b.lon));
        if (!(r < AHEAD.TRACK_R)) continue;
        const k = alongTrack(pts, cum, t, [b.lon, b.lat], gapS);
        if (k) out.push({ i: b.i, r, du: k.m - mNow, dt: k.t - t });
    }
    return out;
}
