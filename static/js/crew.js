/**
 * How Typon's crew move in the 3D replay: the helm at the wheel, two trimmers, and two more for the kite (its trimmer
 * and the guy's; on the rail when it is down). Plain numbers, no three.js, so the
 * Vision app has the same rules (ReplayCore CrewWork.swift, held to this file by CrewWorkTests). Timed from the owner's own clips (not in the repo): a whole tack from the
 * helm, a winch tailed and wound from the side, hands on the wheel, a kite trimmer with eyes on the luff.
 *
 * Frame: the boat's, metres, x starboard, y up, z aft. A pose is written for the port side and mirrored:
 * side +1 = to port (to windward with the boom to starboard), -1 = to starboard.
 */
const BRIDGE = a => a.traveller_port[1] - 0.14;   // the bridge deck's teak, under the traveller (typonAnchors)
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, u) => Array.isArray(a) ? a.map((v, i) => mix(v, b[i], u)) : a + (b - a) * u;

// Seconds from the boom crossing. The one going to the old winch casts the sheet off and is then on the new
// windward side already; the tailer stays, pulls the new sheet in hand over hand, winds the last of it, then climbs up.
export const TACK = { caster: { go: [-7, -5], cast: [-1.5, 1], up: [1.5, 4] },
    tailer: { ready: [-3, -1], tail: [0, 8], grind: 14, up: [14, 17] }, helm: [-0.8, 1.6], from: -8, to: 18 };
export const PULLS = 1.0;                      // pulls a second, each hand every other one (from the clip)
export const GRIND = 7;                        // the winch handle, radians a second

export const HANDLE = { arm: 0.21, up: 0.17, park: 0.6 };   // the winch handle: its length, its grip's middle over the anchor, how it lies when nobody winds
/** The handle in a primary winch: { side (the winch's: +1 port), angle (its arm's, from starboard toward aft, radians) },
 * or null out of it. The tailer puts it in the new working winch when the sheet is in, and there it stays till the next tack. */
export function handleAt(x, side, kite, clock) {
    const at = (s, a) => ({ side: s, angle: s > 0 ? a : Math.PI - a }), lies = Math.PI - HANDLE.park;
    if (x == null || kite) return at(x == null || x >= 0 ? -side : side, lies);
    if (x < TACK.caster.cast[0]) return at(side, lies);              // still in the old one, till the sheet is cast off
    return x < TACK.tailer.tail[1] ? null : at(-side, x < TACK.tailer.grind ? clock * GRIND : lies);
}

/** The boom's crossings, [{ t, side, kite }]: when, the new side (sign of the boom), and whether the kite is up. */
export function crossings(pts) {
    const out = [];
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (a.boom == null || b.boom == null || (a.boom < 0) === (b.boom < 0) || b.t - a.t > 10) continue;
        out.push({ t: a.t + (b.t - a.t) * Math.abs(a.boom) / (Math.abs(a.boom) + Math.abs(b.boom) || 1), side: b.boom < 0 ? -1 : 1, kite: b.spin != null });
    }
    return out;
}

/** What each does x seconds after the boom crosses: { from, to, u } (the job left, the job taken up, how far
 * between, 0..1), each job [name, side]. side is the new windward side. x null: sailing along. */
export function jobs(x, side, kite) {
    const old = -side, w = kite ? 'kite' : 'seat';
    if (x == null || x > TACK.to || x < TACK.from) { const s = x != null && x < TACK.from ? old : side;
        return { helm: { from: ['helm', s], to: ['helm', s], u: 1 }, fwd: { from: ['seat', s], to: ['seat', s], u: 1 }, aft: { from: [w, s], to: [w, s], u: 1 } }; }
    const helm = { from: ['helm', old], to: ['helm', side], u: smooth(...TACK.helm, x) };
    if (kite) return { helm, fwd: { from: ['seat', old], to: ['seat', side], u: smooth(-1.5, 1.5, x) }, aft: { from: ['kite', old], to: ['kite', side], u: smooth(-0.5, 2.5, x) } };
    const C = TACK.caster, T = TACK.tailer;
    const fwd = x < C.cast[0] ? { from: ['seat', old], to: ['stand', side], u: smooth(...C.go, x) }
        : x < C.up[0] ? { from: ['stand', side], to: ['cast', side], u: smooth(C.cast[0], C.cast[0] + 0.4, x) } : { from: ['cast', side], to: ['seat', side], u: smooth(...C.up, x) };
    const aft = x < T.tail[0] ? { from: ['seat', old], to: ['stand', old], u: smooth(...T.ready, x) }
        : x < T.tail[1] ? { from: ['stand', old], to: ['tail', old], u: smooth(T.tail[0], T.tail[0] + 0.5, x) }
        : x < T.grind ? { from: ['tail', old], to: ['grind', old], u: smooth(T.tail[1], T.tail[1] + 0.7, x) } : { from: ['grind', old], to: ['seat', side], u: smooth(...T.up, x) };
    return { helm, fwd, aft };
}

// one hand's place in the pull, 0 out at the winch .. 1 in at the hip: a slow strong pull, a quick reach back
const pull = ph => { const q = ((ph % 1) + 1) % 1; return q < 0.62 ? smooth(0, 0.62, q) : 1 - smooth(0.62, 1, q); };

/**
 * A pose for the port side: { hip, yaw, lean, twist, look, nod, hands: [L, R], feet: [L, R] }. yaw 0 faces the bow,
 * + turns to port; lean forward, radians. who 'helm' | 'fwd' | 'aft'; a = typonAnchors(); clock real seconds;
 * wheel radians, + counter-clockwise seen from the helm (mirrored by the caller for the other side).
 */
export function pose(job, who, a, clock, wheel) {
    const ph = { helm: 0, fwd: 1.7, aft: 4.1 }[who], sway = Math.sin(clock * 0.9 + ph), glance = Math.sin(clock * 0.31 + ph) * Math.sin(clock * 0.17 + 2 * ph);
    if (job === 'helm') {
        const [hx, hy, hz] = a.wheel_hub, [x, y, z] = a.crew_helm, G = 0.38;
        // the hands go with the rim, and take a new hold when it has turned past G
        const g = ((wheel / G + 1) % 2 + 2) % 2 - 1, held = Math.abs(wheel) < G ? wheel : G * (g < 0.7 ? g * 1.21 - 0.15 : 0.7 - (g - 0.7) * 5.7);
        const rim = th => [hx - 0.6 * Math.sin(th), hy + 0.6 * Math.cos(th), hz + 0.02];
        return { hip: [x + 0.12 + 0.015 * sway, y + 0.83, z + 0.06], yaw: -0.12, lean: 0.22, twist: -0.12 * wheel, look: 0.1 + 0.55 * glance, nod: 0.08 * sway - 0.05,
            hands: [rim(0.86 + held), rim(0.05 + held)], feet: [[x - 0.12, y, z + 0.1], [x + 0.24, y, z + 0.02]] };
    }
    const seat = a['crew_trim_' + who];
    if (job === 'seat' || job === 'kite') {
        const kite = job === 'kite', yaw = kite ? -0.75 : -Math.PI / 2 + 0.3, f = [-Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), -Math.sin(yaw)];
        const at = (side, y, ahead) => [seat[0] + r[0] * side + f[0] * ahead, seat[1] + y, seat[2] + r[1] * side + f[1] * ahead];
        const ease = 0.5 + 0.5 * Math.sin(clock * 0.8), tug = smooth(0.6, 1, Math.sin(clock * 0.53)) * pull(clock * 0.9);
        return { hip: at(0, 0.09, 0), yaw, lean: (kite ? -0.08 : 0.12) + 0.03 * sway, twist: 0.05 * sway, look: kite ? 0.15 * glance : 0.45 + 0.6 * glance, nod: kite ? -0.42 : 0.05 * sway,
            // the kite trimmer holds the sheet at the waist, easing and tugging; the others rest their hands on their knees
            hands: kite ? [at(-0.16, 0.3 + 0.03 * ease, 0.3 - 0.1 * tug), at(0.2, 0.26, 0.42 - 0.22 * tug)] : [at(-0.13, 0.2, 0.38), at(0.13, 0.2, 0.38)],
            feet: [at(-0.13, who === 'fwd' ? BRIDGE(a) - seat[1] : -0.36, 0.46), at(0.13, who === 'fwd' ? BRIDGE(a) - seat[1] : -0.36, 0.5)] };   // the forward one's on the bridge deck, knees up
    }
    // at the primary winch: crouched inboard and aft of it on the bridge deck, facing it
    const [wx, wy, wz] = a.primary_winch_port, floor = BRIDGE(a), hip = [wx + 0.43, floor + 0.55, wz + 0.4], top = wy + 0.1;
    const base = { hip, yaw: 0.83, lean: 0.55, twist: 0, look: 0, nod: 0.15, hands: [[wx + 0.02, top, wz + 0.2], [wx + 0.2, top, wz + 0.06]],
        feet: [[wx + 0.3, floor, wz + 0.58], [wx + 0.44, floor, wz + 0.1]] };
    if (job === 'stand') return { ...base, nod: 0, lean: 0.4 };
    if (job === 'cast') { const q = -clock * 9; return { ...base, hands: [base.hands[0], [wx + 0.16 * Math.cos(q), top + 0.08, wz + 0.16 * Math.sin(q)]] }; }
    if (job === 'grind') {
        const q = clock * GRIND, h = [wx + HANDLE.arm * Math.cos(q), wy + HANDLE.up, wz + HANDLE.arm * Math.sin(q)];
        return { ...base, hip: [hip[0] + 0.05 * Math.cos(q), hip[1], hip[2] + 0.05 * Math.sin(q)], lean: 0.6 - 0.12 * Math.sin(q + 0.75), twist: 0.2 * Math.cos(q), hands: [[h[0] - 0.05, h[1], h[2] + 0.04], [h[0] + 0.05, h[1], h[2] - 0.04]] };
    }
    // tailing: the sheet comes off the winch to the belly, a hand each side, one reaching as the other pulls. The pull
    // ends in front of the body, never through it (tests/test_crew.mjs)
    const out = [wx + 0.16, top + 0.04, wz + 0.14], f = [-Math.sin(base.yaw), -Math.cos(base.yaw)], inn = [hip[0] + 0.4 * f[0], hip[1] + 0.2, hip[2] + 0.4 * f[1]];
    const hand = (k, s) => { const u = pull(clock * PULLS / 2 + k), p = mix(out, inn, u), w = s * (0.04 + 0.08 * u); return [p[0] - w * f[1], p[1] + 0.12 * Math.sin(Math.PI * u), p[2] + w * f[0]]; };
    const l = pull(clock * PULLS / 2), rr = pull(clock * PULLS / 2 + 0.5);
    return { ...base, lean: 0.34 + 0.2 * (1 - Math.max(l, rr)), twist: 0.4 * (rr - l), hands: [hand(0, -1), hand(0.5, 1)] };
}

// the two for the kite, each { rail, work } for the port side: the trimmer stands on the windward side deck, eyes on the
// luff, sheet in hand; the other is in the cockpit at the windward aft winch, on the guy that holds the pole
function kitePose(who, a, clock) {
    const at0 = (o, yaw) => (side, y, ahead) => [o[0] + Math.cos(yaw) * side - Math.sin(yaw) * ahead, o[1] + y, o[2] - Math.sin(yaw) * side - Math.cos(yaw) * ahead];
    const trim = who === 'trim', ph = trim ? 2.6 : 5.2, sway = Math.sin(clock * 0.9 + ph), glance = Math.sin(clock * 0.31 + ph) * Math.sin(clock * 0.17 + 2 * ph);
    const r = at0(a['kite_rail_' + who], Math.PI / 2);
    const rail = { elbows: 0, hip: r(0, 0.09, 0), yaw: Math.PI / 2, lean: 0.03 * sway, twist: 0.05 * sway, look: 0.7 * glance - 0.3, nod: 0.05 * sway,
        hands: [r(-0.1, 0.22, 0.27), r(0.1, 0.22, 0.27)], feet: [r(-0.1, -0.25, 0.74), r(0.1, -0.25, 0.76)] };   // legs out between the lifelines, the body inside them
    const ease = 0.5 + 0.5 * Math.sin(clock * 0.8), tug = smooth(0.6, 1, Math.sin(clock * 0.53)) * pull(clock * 0.9);   // the sheet is played: eased, then a tug
    if (trim) {
        const w = at0(a.kite_deck_trim, -0.3);
        return { rail, work: { elbows: 0.7, hip: w(0, 0.82, 0), yaw: -0.3, lean: -0.05 + 0.03 * sway, twist: -0.12 - 0.1 * tug, look: 0.35 + 0.1 * glance, nod: -0.5,
            hands: [w(0.16, 1.14 + 0.04 * ease, 0.36 - 0.08 * tug), w(0.32, 1.02, 0.34 - 0.22 * tug)], feet: [w(-0.15, 0, 0.1), w(0.15, 0, -0.08)] } };
    }
    const [wx, wy, wz] = a.kite_winch_port, w = at0([wx + 0.5, a.kite_floor, wz + 0.34], 0.83), take = 1 - ease;   // the guy comes in as the sheet goes out
    const d = at0(a.kite_way_guy, Math.PI * 0.9), way = { elbows: 0.7, hip: d(0, 0.76, 0), yaw: Math.PI * 0.9, lean: 0.4, twist: 0, look: 0, nod: 0, hands: [d(-0.2, 0.9, 0.36), d(0.2, 0.9, 0.36)], feet: [d(-0.12, 0, 0.05), d(0.12, 0, -0.05)] };
    return { rail, way, work: { elbows: 0.7, hip: w(0, 0.76, 0), yaw: 0.83, lean: 0.42 + 0.03 * sway, twist: 0.12 * (take - 0.5), look: -0.35 + 0.3 * glance, nod: -0.05,
        hands: [[wx + 0.04, wy + 0.1, wz + 0.17], w(0.14, 0.98 + 0.06 * take, 0.44 - 0.12 * take)], feet: [w(-0.16, 0, 0.14), w(0.16, 0, -0.04)] } };
}
/** How far the kite's two are to their places at time t, 0 on the rail .. 1 at work: k * 6 s after it goes up, and back. */
export function kiteStation(pts, t, k = 1) {
    let lo = 0, hi = pts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].t <= t) lo = m + 1; else hi = m; }
    const T = 6 * k; let up = 0;                                   // the part of the last T with it flying: never a jump
    for (let i = lo - 1, end = t; i >= 0 && end > t - T; end = pts[i--].t) if (pts[i].spin != null) up += end - Math.max(pts[i].t, t - T);
    return smooth(0, 1, up / T);
}

/** The same pose on side s. The hands and feet swap, so left stays left. */
export function mirrored(p, s) {
    if (s > 0) return p;
    const m = q => [-q[0], q[1], q[2]];
    return { ...p, hip: m(p.hip), yaw: -p.yaw, twist: -p.twist, look: -p.look, hands: [m(p.hands[1]), m(p.hands[0])], feet: [m(p.feet[1]), m(p.feet[0])] };
}

// from pose A to B, u of the way: up off the seat, crouched under the boom, stepping
function move(A, B, u, rise, crouch, hold = false) {
    if (u >= 1) return B;
    if (u <= 0) return A;
    const p = {}; for (const k in A) p[k] = mix(A[k], B[k], u);
    const far = Math.hypot(A.hip[0] - B.hip[0], A.hip[2] - B.hip[2]), go = Math.sin(Math.PI * u) * Math.min(1, far);
    if (far > 0.25) {
        p.hip[1] += rise * go; p.lean += crouch * go;
        if (!hold) p.hands = p.hands.map(q => [q[0] - 0.16 * go * Math.sin(p.yaw), q[1] + (rise - 0.18) * go, q[2] - 0.16 * go * Math.cos(p.yaw)]);   // the arms out ahead, clear of the body
        p.feet = p.feet.map((q, k) => [q[0], q[1] + (rise - 0.18) * go + 0.14 * go * Math.max(0, Math.sin(u * 6 * Math.PI + k * Math.PI)), q[2]]);
    }
    return p;
}

/**
 * All at a moment: { helm, fwd, aft } poses in the boat's frame, and luff 0..1, how hard the genoa flogs. With
 * kiteAnchors() in `anchors` also { trim, guy }, `up` of the way (kiteStation) from the rail to their work, and aft is
 * then free of the kite's sheet. The Vision app has the first three (CrewWork.swift); these two follow when the owner
 * has settled their places.
 * x: seconds from the boom's crossing (null: none near), side: the windward side then, wheel: radians.
 */
export function crewAt({ x = null, side = 1, kite = false, clock = 0, wheel = 0, up = kite ? 1 : 0, anchors }) {
    const J = jobs(x, side, kite), five = !!anchors.kite_winch_port, out = {};
    for (const who of ['helm', 'fwd', 'aft']) {
        const { from, to, u } = J[who], one = ([job, s]) => mirrored(pose(five && job === 'kite' ? 'seat' : job, who, anchors, clock, s * wheel), s);
        out[who] = who === 'helm' ? move(one(from), one(to), u, 0, 0.05, true) : move(one(from), one(to), u, 0.18, 0.45);
    }
    if (five) for (const [who, a, b, rise] of [['trim', -1, 3, 0.6], ['guy', -0.4, 3.6, 0.6]]) {   // across as the boom goes, over the coach roof
        const p = kitePose(who, anchors, clock), u = x == null || x > TACK.to ? 1 : smooth(a, b, x), m = k => s => mirrored(p[k], s);
        // aft along the side deck first, behind the two who sit there, then into the cockpit
        const here = s => !p.way ? move(m('rail')(s), m('work')(s), up, 0.25, 0.2) : up < 0.65 ? move(m('rail')(s), m('way')(s), smooth(0, 0.65, up), 0.25, 0.2) : move(m('way')(s), m('work')(s), smooth(0.65, 1, up), 0.3, 0.2);
        out[who] = u >= 1 ? here(side) : move(here(-side), here(side), u, rise, 0.8);
    }
    out.luff = x == null || kite ? 0 : smooth(-3.5, -1, x) * (1 - smooth(3, 8, x));
    return out;
}

const DEG = Math.PI / 180, add3 = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
export const BONE = { arm: 0.31, leg: 0.45 };      // each half of a limb, metres
// two bones of length L from a toward b, the joint toward pole: [a, joint, end]
function bend(a, b, L, pole) {
    const d = add3(b, a, -1), l = Math.min(Math.hypot(...d), 1.98 * L), dir = unit(d), side = unit(add3(pole, dir, -dot(pole, dir)));
    return [a, add3(add3(a, dir, l / 2), side, Math.sqrt(L * L - l * l / 4)), add3(a, dir, l)];
}

/**
 * A pose as a figure, from its hip in the boat's frame: the torso's axes (right, up, back), the head's [pitch, yaw]
 * on it, each limb's [root, joint, end], left first. heel in degrees: they hold themselves part way back to upright.
 */
export function figure(q, heel = 0) {
    const h = heel * DEG * 0.6, f = [-Math.sin(q.yaw), 0, -Math.cos(q.yaw)], up = unit(add3([-Math.sin(h), Math.cos(h), 0], f, Math.tan(q.lean)));
    const back = unit(cross([Math.cos(q.yaw - q.twist), 0, -Math.sin(q.yaw - q.twist)], up)), right = cross(up, back), at = v => add3(v, q.hip, -1);
    return { right, up, back, head: [-q.nod - q.lean * 0.7, q.look],
        arms: [-1, 1].map((s, k) => bend(add3(right.map(v => v * s * 0.2), up, 0.5), at(q.hands[k]), BONE.arm, add3(add3([0, -1, 0], right, s * (q.elbows ?? 0.7)), back, 0.3))),
        legs: [-1, 1].map((s, k) => bend([Math.cos(q.yaw) * s * 0.1, 0, -Math.sin(q.yaw) * s * 0.1], at(q.feet[k]), BONE.leg, add3(f, [0, 0.4, 0]))) };
}

/** Played fast, a tack takes them up to 3x longer than life, or they would be a blur. */
export const stretch = rate => Math.max(1, Math.min(3, rate / 10));
/** Where race time t is in a tack of C (crossings): { x, side, kite }, or null. Two close together share the time between them. */
export function crewMoment(t, C, k = 1) {
    for (let i = C.length - 1; i >= 0; i--) {
        const c = C[i], whole = TACK.to - TACK.from, q = Math.min(k, i > 0 ? (c.t - C[i - 1].t) / whole : k, i + 1 < C.length ? (C[i + 1].t - c.t) / whole : k), x = (t - c.t) / q;
        if (x >= TACK.from) return x <= TACK.to ? { x, side: c.side, kite: c.kite } : null;
    }
    return null;
}
/** Sailed by hand, nobody knows of a tack before the boom crosses: the crew start then and hurry until they have caught up (s seconds after it). */
export const lateStart = s => Math.min(s, TACK.caster.go[0] + 2.5 * s);
/** The wheel in the replay, radians, + counter-clockwise from the helm: with her turn rate (degrees a second, + to starboard), and small corrections. */
export const wheelFor = (rate, clock) => -Math.max(-2.4, Math.min(2.4, rate * 0.16)) + 0.09 * Math.sin(clock * 0.7) + 0.05 * Math.sin(clock * 1.63 + 1);
