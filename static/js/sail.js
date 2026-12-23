/**
 * Sail Typon yourself in the 3D replay: the sailing model, the helmsman, the course and the rules. No DOM.
 * replay3d.html draws it; docs/logging-and-playback.md "Sail it yourself".
 *
 * The model is the Vision Pro app's Take Helm (visionos/ReplayCore Sailing.swift): speed = her ORC polar at your
 * wind angle x how well the sails are trimmed, eased over seconds; heel from her own log. Two copies (P20), held
 * together by make_sailing_fixture.mjs and SailingTests. The polar is real; LOSS is estimates (no sheet positions
 * are logged).
 *
 * twa here is signed, wrap(hdg - twd): + is port tack (the wind over the port side). Positions are lat/lon.
 */
import { trimFor, awaOf, wrap, SPIN_TWA } from './sailboat3d.js';
import { courseLegs, brgTo } from './course.js';
import { laylines, countdown, fmtDist, fmt } from './laylines.js';

const DEG = Math.PI / 180, KN = 0.514444, M = 111320;
const clip = (v, a, b) => Math.min(Math.max(v, a), b);
const interp = (x, pts) => {
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts.at(-1)[0]) return pts.at(-1)[1];
    let i = 1; while (pts[i][0] < x) i++;
    const [a, u] = pts[i - 1], [b, v] = pts[i];
    return u + (v - u) * (x - a) / (b - a);
};

/** Sailing.swift TrimLoss.estimates: speed left by degrees eased past the right trim, and sheeted in past it. */
export const LOSS = { luff: [[0, 1], [5, 0.85], [12, 0.5], [20, 0.2], [40, 0]], stall: [[0, 1], [5, 0.95], [12, 0.8], [30, 0.6]],
    jibUp: 0.6, jibReach: 0.3, heelPerOverSheet: 0.6,
    buildS: 45, loseS: 20 };       // from her 74 logged tacks at BBS 2026: 12 s round, 37 m lost (medians); these give 12 s and 39 m
const factor = e => interp(Math.abs(e), e >= 0 ? LOSS.luff : LOSS.stall);
const jibWeight = twa => LOSS.jibUp + (LOSS.jibReach - LOSS.jibUp) * clip((twa - 45) / 45, 0, 1);
const TURN = 0.07, MAX_RUDDER = 30;            // degrees a second per degree of rudder per knot (from 1.5 kn)

/** Her logged heel by wind angle and speed: rows [|twa|, tws, |heel|] -> degrees. */
export function loggedHeel(rows, twa, tws) {
    let sum = 0, n = 0, near = null, nd = Infinity;
    for (const [a, w, h] of rows) {
        const d = Math.abs(a - twa);
        if (d <= 10 && Math.abs(w - tws) <= 3) { sum += h; n++; }
        if (d < nd) { nd = d; near = h; }
    }
    return n ? sum / n : near ?? 0;
}

/** polar(twa, tws) -> knots (helm-logic.js polarSpeed). at: { lat, lon, hdg, stw, heel, wind: { twd, tws }, kite }. */
export class Boat {
    constructor({ polar, heels, at }) {
        const twa = wrap(at.hdg - at.wind.twd), trim = trimFor(Math.abs(twa), awaOf(Math.abs(twa), at.wind.tws, at.stw));
        Object.assign(this, { polar, heels, lat: at.lat, lon: at.lon, hdg: at.hdg, stw: at.stw, heel: at.heel || 0, twa, wind: at.wind,
            boom: trim.boom, jib: trim.jib, spin: at.kite ? trimFor(Math.max(Math.abs(twa), SPIN_TWA)).spin : null, side: twa >= 0 ? 1 : -1,
            kiteTimer: 0, tackedAt: null, luff: { jib: 0, main: 0 }, pct: 100, rudder: 0, vel: [0, 0] });
    }
    get awa() { return awaOf(Math.abs(this.twa), this.wind.tws, this.stw); }
    /** the right trim here: { boom, jib } */
    get right() { return trimFor(Math.abs(this.twa), this.awa); }
    trim(jib, main) { this.jib = clip(this.jib + jib, 8, 50); this.boom = clip(this.boom + main, 2, 85); }
    /** The trimmers at work: both sails toward the right trim, at most `rate` degrees a second. */
    autoTrim(dt, rate = 8) { const r = this.right, k = rate * dt; this.trim(clip(r.jib - this.jib, -k, k), clip(r.boom - this.boom, -k, k)); }

    /** dt seconds at race time t, the wheel -1 (full to port) ... +1. current: { e, n } knots or null. */
    step(dt, t, wheel, wind, current = null) {
        if (!(dt > 0)) return;
        this.wind = wind;
        const a = wrap(this.hdg - wind.twd), at = Math.abs(a), side = a >= 0 ? 1 : -1;
        if (side !== this.side) { this.side = side; this.tackedAt = t; }
        this.twa = a;
        // the crew hoist the kite after 15 s past SPIN_TWA, and drop it 10 s after coming back under
        this.kiteTimer = (this.spin == null) === (at >= SPIN_TWA) ? this.kiteTimer + dt : 0;
        if (this.spin == null && this.kiteTimer >= 15) { this.spin = 0; this.kiteTimer = 0; }
        else if (this.spin != null && this.kiteTimer >= 10) { this.spin = null; this.kiteTimer = 0; }
        if (this.spin != null) this.spin = trimFor(Math.max(at, SPIN_TWA)).spin;
        // the polar, taken down to 0 head to wind under the table's 30 degrees, and in under 4 kn of wind
        const full = this.polar(at, Math.max(wind.tws, 4)) * Math.min(1, wind.tws / 4), awa = awaOf(at, wind.tws, this.stw);
        const right = trimFor(at, awa), eJib = this.jib - right.jib, eMain = this.boom - right.boom, wj = this.spin != null ? 0 : jibWeight(at);
        const target = full * (at < 30 ? at / 30 : 1) * factor(eJib) ** wj * factor(eMain) ** (1 - wj);
        const high = awa < 25 ? 1 - awa / 25 : 0;                        // pointing too high the sails luff
        this.luff = { jib: Math.max(clip(eJib / 12, 0, 1), high), main: Math.max(clip(eMain / 12, 0, 1), high) };
        const over = (this.spin != null ? 0 : Math.max(-eJib, 0)) + Math.max(-eMain, 0);
        const heelTo = (loggedHeel(this.heels, at, wind.tws) * (target > 0 ? Math.min(1, this.stw / target) : 0) + LOSS.heelPerOverSheet * over) * side;
        this.pct = full > 0.05 ? 100 * this.stw / full : 0;
        this.stw += (target - this.stw) * (1 - Math.exp(-dt / ((target > this.stw ? LOSS.buildS : LOSS.loseS) / 3)));   // 95% of the way in buildS, loseS
        this.heel += (heelTo - this.heel) * (1 - Math.exp(-dt / 1.5));
        this.rudder = MAX_RUDDER * clip(wheel, -1, 1);
        this.hdg = (this.hdg + this.rudder * Math.max(this.stw, 1.5) * TURN * dt + 360) % 360;
        const h = this.hdg * DEG, e = (this.stw * Math.sin(h) + (current?.e ?? 0)) * KN, n = (this.stw * Math.cos(h) + (current?.n ?? 0)) * KN;
        this.vel = [e, -n];                                             // over the ground, m/s east and south
        this.lon += e * dt / (M * Math.cos(this.lat * DEG)); this.lat += n * dt / M;
    }
}

/**
 * The helmsman, for a keyboard or a thumb: hold a key and the wheel goes over, let go and it comes back, and he holds
 * the wind angle you left her at, so a shift does not need you. turn() tacks or gybes her to the same angle on
 * the other side.
 */
export class Helmsman {
    constructor() { this.wheel = 0; this.hold = null; this.turning = null; }
    /** beat: { up, down } the target angles, so she comes out of it on a good one. act: 'tack' or 'gybe' as the guide
     *  says; left out, a tack upwind and a gybe downwind. */
    turn(boat, beat, act = null) {
        const up = act ? act === 'tack' : Math.abs(boat.twa) < 90, s = boat.twa >= 0 ? 1 : -1, a = up ? Math.max(beat.up, Math.min(Math.abs(boat.twa), 60)) : Math.min(Math.max(Math.abs(boat.twa), 110), beat.down);
        this.turning = { dir: up ? -s : s, to: -s * a, kind: up ? 'Tacking' : 'Gybing' };
    }
    get busy() { return this.turning != null || Math.abs(this.wheel) > 0.25; }
    /** keys: -1, 0 or +1 (port, starboard) -> the wheel now */
    step(dt, boat, keys) {
        let want;
        if (keys) { this.turning = null; this.hold = null; want = keys; }
        else if (this.turning) {
            const { dir, to } = this.turning, off = wrap(to - boat.twa), through = Math.sign(boat.twa) === Math.sign(to);
            want = through ? clip(off * 0.08, -0.7, 0.7) : dir * 0.7;
            if (through && Math.abs(off) < 4) { this.hold = to; this.turning = null; }
        } else {
            if (this.hold == null && Math.abs(this.wheel) < 0.05) this.hold = boat.twa;
            want = this.hold == null ? 0 : clip(wrap(this.hold - boat.twa) * 0.05, -0.4, 0.4);
        }
        const k = (keys ? 1.6 : 4) * dt;
        return (this.wheel += clip(want - this.wheel, -k, k));
    }
}

/** Typon's wind through the race, smoothed: the wind in the file is worked out from her heading and heel, so it
 *  swings wildly in her tacks. A circular mean over 40 s each side, on her steadily heeled readings if there are any.
 *  -> t => { twd, tws }, held past the ends and over gaps; null if she never had wind. */
export function windOf(pts, half = 40) {
    const w = pts.filter(p => p.twd != null && p.tws != null);
    if (!w.length) return null;
    const out = []; let a = 0, b = 0;
    for (const p of w) {
        while (w[a].t < p.t - half) a++;
        while (b < w.length && w[b].t <= p.t + half) b++;
        const near = w.slice(a, b), heeled = near.filter(q => Math.abs(q.heel || 0) >= 5), use = heeled.length ? heeled : near;
        const x = use.map(q => Math.sin(q.twd * DEG)), y = use.map(q => Math.cos(q.twd * DEG)), mid = v => v.sort((i, j) => i - j)[v.length >> 1];   // medians: a tack's stray readings do not pull it
        out.push({ t: p.t, twd: (Math.atan2(mid(x), mid(y)) / DEG + 360) % 360, tws: near.reduce((s, q) => s + q.tws, 0) / near.length });
    }
    return t => {
        let lo = 0, hi = out.length - 1;
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (out[m].t <= t) lo = m; else hi = m - 1; }
        const p = out[lo], q = out[lo + 1], f = q ? clip((t - p.t) / (q.t - p.t), 0, 1) : 0;
        return q ? { twd: (p.twd + wrap(q.twd - p.twd) * f + 360) % 360, tws: p.tws + (q.tws - p.tws) * f } : { twd: p.twd, tws: p.tws };
    };
}

/** The marks to round, in Typon's order: her turns between upwind and downwind (course.js courseLegs), and the marks
 *  she only reached past (rounded: courseMarks' list), at her closest point. [{ at: [lon, lat], label, t, reach }] */
export function courseOf(pts, start, finish, known, rounded) {
    const legs = courseLegs(pts, start, finish, known).map(l => ({ ...l, reach: false }));
    const far = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos(a[1] * DEG), a[1] - b[1]) * M;
    for (const m of rounded) {
        if (legs.some(l => far(l.at, m.at) < 50)) continue;
        let c = null, cd = Infinity;
        for (const p of pts) if (p.t >= start && p.t <= finish) { const d = far([p.lon, p.lat], m.at); if (d < cd) { cd = d; c = p; } }
        if (c) legs.push({ at: m.at, label: m.label, t: c.t, reach: true });
    }
    return legs.sort((a, b) => a.t - b.t);
}

/** Which mark is next, and the finish. Rounded within 50 m, or past it square to the leg from the last one, within
 *  300 m (LegTracker.swift). gun: { t, line: [pin, boat], twd } or null: over the line at the gun, nothing counts until
 *  she has been back behind it. finish: { at, crs } (course.js finishOf): crossed within 200 m of its middle. */
export class Course {
    constructor({ legs, from, after, finish, gun = null }) {
        Object.assign(this, { legs, finish, gun, from, early: false, done: null, was: null });
        this.index = legs.findIndex(l => l.t > after); if (this.index < 0) this.index = legs.length;
    }
    get next() { return this.legs[this.index] ?? null; }
    /** where she is at t -> 'early' | 'cleared' | 'rounded' | 'finished' | null */
    update(t, lon, lat) {
        if (this.done != null) return null;
        const xy = o => [(lon - o[0]) * M * Math.cos(o[1] * DEG), (lat - o[1]) * M];
        if (this.gun && t < this.gun.t) return null;
        if (this.gun) {
            const [x, y] = xy(this.gun.line[0]), up = x * Math.sin(this.gun.twd * DEG) + y * Math.cos(this.gun.twd * DEG);
            if (!this.early && up > 0) { this.early = true; return 'early'; }
            if (this.early && up > 0) return null;
            const was = this.early; this.early = false; this.gun = null;
            if (was) return 'cleared';
        }
        const n = this.next;
        if (n) {
            const [x, y] = xy(n.at), p = this.index ? this.legs[this.index - 1].at : this.from;
            const px = (p[0] - n.at[0]) * M * Math.cos(n.at[1] * DEG), py = (p[1] - n.at[1]) * M, L = Math.hypot(px, py);
            if (Math.hypot(x, y) < 50 || (L > 1 && -(x * px + y * py) / L > 0 && Math.abs(x * py - y * px) / L < 300)) { this.index++; this.was = null; return 'rounded'; }
            return null;
        }
        const [x, y] = xy(this.finish.at), s = Math.sin(this.finish.crs * DEG), c = Math.cos(this.finish.crs * DEG), along = x * s + y * c, was = this.was;
        this.was = along;
        if (was != null && was < 0 && along >= 0 && Math.abs(x * c - y * s) < 200) { this.done = t; return 'finished'; }
        return null;
    }
}

/**
 * What to do now, on the panel: the helm guidance (the Helm tab's own rules, helm-logic.js decide) and the tack
 * guidance (laylines.js, bent by the tide), told by where the next mark is. One line at a time, the most urgent
 * first. A robot that does only what this says finishes every race (tests/test_sail.mjs).
 *
 * update() -> { key, text, dir, act, line, L, slow }: dir -1 or +1 to steer to port or starboard, act 'tack' or 'gybe'
 * when it is time for one, line the countdown for the mark's row, L the laylines to draw, slow true when something
 * is close and the clock should ease.
 */
export class Guide {
    constructor(H) { this.H = H; this.hold = H.bannerHold(); this.recent = []; this.next = null; }
    /** now: ms for the banner's 3 s hold (real time on the page). at: the mark or the finish [lon, lat].
     *  current(lat, lon, t) -> { e, n } or null. shore: land close ahead. line: { t, line, twd } before the gun, or null. early: over at the gun. */
    update({ b, t, now, at, current = () => null, shore = false, aground = false, turning = null, gun = null, early = false, auto = true }) {
        const { H } = this, w = b.wind, up = H.targets(w.tws, true), dn = H.targets(w.tws, false), twa = Math.abs(b.twa), sgn = b.twa >= 0 ? 1 : -1;
        const boat = { lat: b.lat, lon: b.lon }, brg = brgTo([b.lon, b.lat], at), c = current(b.lat, b.lon, t) || { e: 0, n: 0 };
        // the heading that takes her there: the bearing, crabbed for the tide across it
        const across = c.e * Math.cos(brg * DEG) - c.n * Math.sin(brg * DEG), steer = brg - Math.asin(clip(across / Math.max(b.stw, 3), -0.7, 0.7)) / DEG;
        const to = wrap(steer - w.twd), off = Math.abs(to), leg = off < up.twa ? 'up' : off > dn.twa ? 'down' : 'fetch', half = off < 90 ? 'up' : 'down';
        const L = laylines({ mark: { lat: at[1], lon: at[0] }, boat, twd: w.twd, t, mode: half, targets: { up, down: dn }, current: (la, lo, s) => current(la, lo, s) || { e: 0, n: 0 }, source: '' });
        const sog = Math.hypot(...b.vel) / KN, other = b.side === 1 ? L.stbd : L.port, sailing = twa < 90 ? 'up' : 'down';
        const cd = sailing === half && other.pts.length > 1 ? countdown({ boat, cogDeg: (Math.atan2(b.vel[0], -b.vel[1]) / DEG + 360) % 360, sogKn: sog, line: other.pts, inside: L.inside, kind: L.kind }) : { state: 'none', text: '' };
        // the countdown's seconds: the mean of the last 3 s, each brought to now, as the Vision Pro's
        let line = leg === 'fetch' ? '' : cd.text;
        if (at !== this.next || cd.state !== 'tack') this.recent = [];
        this.next = at;
        if (cd.state === 'tack') {
            this.recent = [...this.recent.filter(r => r.t >= t - 3 && r.t < t), { t, s: cd.s }];
            if (line) line = L.kind + ' in ' + fmt(Math.max(0, this.recent.reduce((a, r) => a + r.s + r.t - t, 0) / this.recent.length)) + ' · ' + fmtDist(cd.m);
        }
        const far = Math.hypot((b.lon - at[0]) * M * Math.cos(b.lat * DEG), (b.lat - at[1]) * M);
        const slow = shore || leg !== 'fetch' && (cd.state === 'now' || cd.state === 'tack' && cd.s < 20) || sog > 0 && far / (sog * KN) < 20;
        const out = (key, text, dir = 0, act = null) => ({ key, text: (dir < 0 ? '◀ ' : '') + text + (dir > 0 ? ' ▶' : ''), dir, act, line, L, slow });
        const urgent = (...a) => { this.hold.reset(); return out(...a); };
        const about = twa < 90 ? 'tack' : 'gybe', ABOUT = about.toUpperCase();
        if (aground) return urgent('aground', 'AGROUND: turn away from the shore', -sgn);
        if (turning) return urgent('turning', turning + '…');
        if (shore) return urgent('shore', 'SHORE AHEAD: ' + ABOUT + ' NOW', 0, about);
        const e = this.right(b, auto);
        if (gun && t < gun.t || early) {                               // before the start: where the line is, and when she gets there
            const [x, y] = [(b.lon - gun.line[0][0]) * M * Math.cos(b.lat * DEG), (b.lat - gun.line[0][1]) * M], s = Math.sin(gun.twd * DEG), k = Math.cos(gun.twd * DEG);
            const d = x * s + y * k, v = b.vel[0] * s - b.vel[1] * k, left = gun.t - t;
            if (early) return urgent('early', 'OVER EARLY: go back, ' + fmtDist(Math.max(10, d)) + ' to the line');
            if (d > 0) return urgent('over', 'OVER THE LINE by ' + fmtDist(Math.max(10, d)) + ': go back');
            const eta = v > 0.3 ? -d / v : null;
            return urgent('start', fmtDist(-d) + ' to the line' + (eta == null ? ': sailing away from it' : eta < left - 3 ? ': ' + Math.round(left - eta) + ' s TOO SOON' : eta > left + 3 ? ': ' + Math.round(eta - left) + ' s LATE' : ': ON TIME'));
        }
        if (b.awa < 18 && b.stw < up.speed * 0.8) return urgent('irons', 'HEAD TO WIND: bear away', sgn);
        if (e) return urgent('trim', e);
        // the mark lies where she can point straight at it
        if (leg === 'fetch') {
            const rel = wrap(steer - b.hdg);
            if (Math.sign(to) !== Math.sign(b.twa) && Math.min(off, twa) > 3) {        // the wind is between her and it
                const act = twa + off < 180 ? 'tack' : 'gybe';
                return urgent('fetch-' + act, act.toUpperCase() + ' for the mark', 0, act);
            }
            return this.show(now, out, Math.abs(rel) > 4 ? { key: 'steer' + Math.sign(rel), main: 'STEER FOR THE MARK ' + Math.round(Math.abs(rel) / 5) * 5 + '°', steer: Math.sign(rel), abs: true } : { key: 'fetch', main: 'ON COURSE FOR THE MARK', steer: 0 }, sgn);
        }
        if (cd.state === 'now' || cd.state === 'over') return urgent('layline', L.kind + ' NOW' + (cd.state === 'over' ? ': past the layline' : ''), 0, L.kind.toLowerCase());
        // a beat or a run: first onto it, then the Helm tab's rules
        const isUp = leg === 'up', tg = isUp ? up : dn;
        if (isUp && twa > up.twa + 25) return this.show(now, out, { key: 'head-up', main: 'HEAD UP: the mark is upwind', steer: -1 }, sgn);
        if (!isUp && twa < dn.twa - 25) return this.show(now, out, { key: 'bear-away', main: 'BEAR AWAY: the mark is downwind', steer: 1 }, sgn);
        const d = H.decide({ up: isUp, reach: false, dA: b.awa - awaOf(tg.twa, w.tws, b.stw), dS: b.stw - tg.speed, tws10: w.tws,
            vmgPct: 100 * b.stw * Math.cos(twa * DEG) * (isUp ? 1 : -1) / tg.vmg, sinceTack: b.tackedAt == null ? Infinity : t - b.tackedAt });
        // slow after a tack: a little wide of the angle is enough, not ever wider
        if (d.key === 'bearoff-accel' && b.awa - awaOf(tg.twa, w.tws, b.stw) > 4) return this.show(now, out, { key: 'build', main: 'BUILD SPEED', steer: 0 }, sgn);
        return this.show(now, out, d, sgn);
    }
    /** the banner held 3 s against flicker (helm-logic.js bannerHold), but an arrow goes as soon as it is obeyed, or she is steered past the angle. steer: -1 toward the wind, +1 away; abs: already a side */
    show(now, out, d, sgn) { const k = this.hold.next(d, now, !!this.was && this.was !== d.steer); this.was = k.steer; if (k.key === d.key) Object.assign(k, d); return out(k.key, k.main, k.abs ? k.steer : k.steer * sgn); }
    /** trimming by hand: which way the worse sail is out, or null */
    right(b, auto) {
        if (auto) return null;
        const r = b.right, j = b.spin != null ? 0 : b.jib - r.jib, m = b.boom - r.boom, e = Math.abs(m) > Math.abs(j) ? m : j;
        return Math.abs(e) <= 4 ? null : e > 0 ? 'SHEET IN' : 'EASE THE SHEETS';
    }
}

/** The row the page's track code reads (prepareRace's fields), for where she is now. boom, jib: as drawn, signed. */
export function pointOf(b, t, drawn, mode) {
    return { t, lat: b.lat, lon: b.lon, hdg: b.hdg, heel: b.heel, boom: drawn.boom, jib: drawn.jib, spin: b.spin == null ? null : b.side * Math.max(b.spin, 0.01),
        blooper: false, twd: b.wind.twd, tws: b.wind.tws, twa: Math.abs(b.twa), spd: b.stw, pct: b.pct, mode, tgt_twa: null, tgt_spd: null };
}

/** The finish table: you, the real Typon and every rival with a finish time, first home first. rivals: finishRows(). */
export const results = (mine, finish, rivals) => [{ name: 'You', tf: mine, you: true }, { name: 'The real Typon', tf: finish, ghost: true }, ...rivals.map(r => ({ name: r.name, tf: r.tf }))].sort((a, b) => a.tf - b.tf);

/** Her heel readings for loggedHeel, from her log. */
export const heelsOf = pts => pts.filter(p => p.heel != null && p.twa != null && p.tws != null).map(p => [p.twa, p.tws, Math.abs(p.heel)]);
