/**
 * Laylines to a mark, bent by the tide, and the countdown to the tack (or gybe) onto one. No DOM, no fetch: the
 * caller passes the wind, Typon's ORC targets and a current function. Shared by the Vision Pro app, whose copy in
 * visionos/ReplayCore/Sources/ReplayCore/Laylines.swift must agree with this file to the digit (P20; fixture from
 * visionos/ReplayCore/make_laylines_fixture.mjs), and later by the Map view and the Helm tab on the boat
 * (docs/superpowers/specs/2026-12-21-laylines-design.md). Written without syntax newer than helm-logic.js uses,
 * so the boat's old iPads can load it.
 *
 * Units: lat/lon degrees; TWD degrees true, where the wind comes FROM; speeds knots; current {e, n} knots
 * toward east and north; times seconds. side = the sign of the wind's angle off the bow, wrap180(hdg - twd), as
 * Sailing.swift has it: +1 is port tack (heading TWD + TWA, the wind over the port bow), -1 starboard.
 *
 * A layline is found backwards: from the mark, the boat's velocity at the target angle and speed plus the
 * current there, taken back in time step by step. The current at each point is taken at the time she would be
 * there (tAt = tMark - k * stepS, never before tNow), so a long leg uses the tide of the hour she sails it.
 */
const K = 0.514444, R = 111320, DEG = Math.PI / 180;

const wrap = a => ((a % 360) + 540) % 360 - 180;            // -180..180
const angDiff = (a, b) => Math.abs(wrap(a - b));

/** 'up' when the mark lies within the beat (plus margin) of the wind, 'down' within the run's, else 'reach'. */
export function legMode(brgToMark, twd, beatTwa, gybeTwa, margin = 10) {
    if (angDiff(brgToMark, twd) < beatTwa + margin) return 'up';
    if (angDiff(brgToMark, twd + 180) < 180 - gybeTwa + margin) return 'down';
    return 'reach';
}

/** One tack's layline: { pts: [[lat, lon, tAt]] from the mark outward, partial: true if any step had no tide,
 *  blocked: true if it stops where the tide carries her backwards against her heading (she cannot lay it there) }. */
export function layline(o) {
    const stepS = o.stepS || 10, maxS = o.maxS || 3600, h = (o.twd + o.side * o.twa) * DEG;
    const we = o.speed * K * Math.sin(h), wn = o.speed * K * Math.cos(h);
    let lat = o.mark.lat, lon = o.mark.lon, partial = false, blocked = false;
    const pts = [[lat, lon, o.tMark]], n = Math.floor(maxS / stepS);
    for (let k = 1; k <= n; k++) {
        const tAt = Math.max(o.tNow, o.tMark - k * stepS);
        const c = o.current(lat, lon, tAt);
        if (!c) partial = true;
        const ge = we + (c ? c.e * K : 0), gn = wn + (c ? c.n * K : 0);
        if (ge * we + gn * wn <= 0) { blocked = true; break; }       // going backwards: no line past here
        lat -= gn * stepS / R;
        lon -= ge * stepS / (R * Math.cos(lat * DEG));
        pts.push([lat, lon, tAt]);
    }
    return { pts: pts, partial: partial, blocked: blocked };
}

// metres east and north of `o` (flat, fine over a few miles)
function local(o, lat, lon) { return [(lon - o.lon) * R * Math.cos(o.lat * DEG), (lat - o.lat) * R]; }
function offset(o, brg, m) { return { lat: o.lat + m * Math.cos(brg * DEG) / R, lon: o.lon + m * Math.sin(brg * DEG) / (R * Math.cos(o.lat * DEG)) }; }

/** Both laylines to the mark from where the boat is: { mode, kind, port, stbd, inside, tMark, source }. */
export function laylines(o) {
    const maxS = o.maxS || 3600, b = local(o.mark, o.boat.lat, o.boat.lon);
    const brg = (Math.atan2(-b[0], -b[1]) / DEG + 360) % 360, dist = Math.hypot(b[0], b[1]);
    const mode = o.mode || legMode(brg, o.twd, o.targets.up.twa, o.targets.down.twa);   // o.mode: the leg is known to be a beat or run
    if (mode === 'reach') return { mode: mode, kind: null, port: null, stbd: null, inside: null, tMark: null, source: o.source };
    const tg = mode === 'up' ? o.targets.up : o.targets.down;
    const vmg = tg.speed * Math.abs(Math.cos(tg.twa * DEG)) * K;
    const tMark = o.t + Math.min(maxS, vmg > 0 ? dist / vmg : maxS);
    // each line reaches back to about the boat (1.5 times her distance from the mark, plus a minute), not an hour
    // out: a tide missing miles beyond her is not missing where she sails
    const lineS = Math.min(maxS, 1.5 * dist / (tg.speed * K) + 60);
    const one = side => layline({ mark: o.mark, twd: o.twd, side: side, twa: tg.twa, speed: tg.speed, current: o.current, tMark: tMark, tNow: o.t, maxS: lineS, stepS: o.stepS });
    return { mode: mode, kind: mode === 'up' ? 'TACK' : 'GYBE', port: one(1), stbd: one(-1),
        inside: offset(o.mark, mode === 'up' ? o.twd + 180 : o.twd, 100), tMark: tMark, source: o.source };
}

/** A distance for the panel: metres to the nearest 10 under 1000 m, else nautical miles to a tenth. */
export function fmtDist(m) { return m < 995 ? Math.round(m / 10) * 10 + ' m' : (m / 1852).toFixed(1) + ' nm'; }

/** m:ss */
export function fmt(s) { const r = Math.round(s), m = Math.floor(r / 60), x = r - 60 * m; return m + ':' + (x < 10 ? '0' : '') + x; }

/** The countdown to the other tack's layline: { state: 'tack' | 'now' | 'over' | 'lay' | 'none', s, m, text }:
 *  s seconds at her speed over the ground, m metres (to the line, or past it when over). */
export function countdown(o) {
    const kind = o.kind || 'TACK', v = o.sogKn * K, B = o.boat;
    const P = o.line.map(p => local(B, p[0], p[1])), I = local(B, o.inside.lat, o.inside.lon);
    const cross = (a, c, p) => (c[0] - a[0]) * (p[1] - a[1]) - (c[1] - a[1]) * (p[0] - a[0]);
    // the signed distance from the boat (the origin here) to the polyline, positive on the inside point's side
    let best = Infinity, sgn = 1, ref = 1;
    for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], c = P[i + 1], dx = c[0] - a[0], dy = c[1] - a[1], L2 = dx * dx + dy * dy;
        if (!(L2 > 0)) continue;
        if (ref === 1 && i === 0) ref = cross(a, c, I) >= 0 ? 1 : -1;
        const t = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / L2)), ex = a[0] + t * dx, ey = a[1] + t * dy, d = Math.hypot(ex, ey);
        if (d < best) { best = d; sgn = cross(a, c, [0, 0]) >= 0 ? 1 : -1; }
    }
    if (!isFinite(best)) return { state: 'none', s: null, m: null, text: '' };
    const d = best * sgn * ref;
    if (Math.abs(d) <= 15 || (v > 0 && Math.abs(d) / v <= 3)) return { state: 'now', s: 0, m: Math.abs(d), text: kind + ' NOW' };
    if (d < -15) return v > 0.05 ? { state: 'over', s: -d / v, m: -d, text: 'OVERSTOOD +' + fmt(-d / v) + ' · ' + fmtDist(-d) } : { state: 'over', s: null, m: -d, text: 'OVERSTOOD · ' + fmtDist(-d) };
    // ahead along the course over the ground: the nearest crossing of the line
    const ux = Math.sin(o.cogDeg * DEG), uy = Math.cos(o.cogDeg * DEG);
    let hit = Infinity;
    for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], c = P[i + 1], ex = c[0] - a[0], ey = c[1] - a[1], den = ux * ey - uy * ex;
        if (Math.abs(den) < 1e-9) continue;                       // parallel to this piece
        const t = (a[0] * ey - a[1] * ex) / den, u = (a[0] * uy - a[1] * ux) / den;
        if (t > 0 && u >= 0 && u <= 1 && t < hit) hit = t;
    }
    if (!(v > 0.05)) return { state: 'none', s: null, m: null, text: '' };
    // her course passes within 50 m of the mark before any other crossing: she is on her own layline, fetching
    // it, not due to tack (the ray through the mark itself can slip between two pieces of the line)
    const tm = ux * P[0][0] + uy * P[0][1], off = Math.abs(ux * P[0][1] - uy * P[0][0]);
    if (tm > 0 && off < 50 && !(hit < tm - 50)) return { state: 'lay', s: tm / v, m: tm, text: 'ON THE LAYLINE' };
    if (!isFinite(hit)) return { state: 'none', s: null, m: null, text: '' };
    return { state: 'tack', s: hit / v, m: hit, text: kind + ' in ' + fmt(hit / v) + ' · ' + fmtDist(hit) };
}
