/**
 * Bow spray, the rules alone (no graphics): when the bow slams, how much spray she throws and which way, how
 * each puff flies, and how wet it leaves her. The 3D page draws it (sea3d.js makeWake, replay3d.html) and the
 * Vision app runs the same rules in Swift (visionos/ReplayCore Spray.swift), held to these by a test
 * (visionos/ReplayCore/make_spray_fixture.mjs). Change a number here, regenerate that fixture.
 *
 * Frames: the boat's, metres, x starboard, y up, z aft (the stem at z -7). twa in degrees, + wind from starboard.
 */
export const SPRAY = { DRAG: 1.4, GRAVITY: 7.5, COOLDOWN: 0.35, DRY: 25, STEADY: 50, RMS_S: 8, AHEAD: 6.5 };
// Where the spray wets her (Typon's frame, metres: x starboard, y up, z aft, the bow at z -7): forward more than
// aft (Z0 dry, Z1 all wet), the side it came over, less low on the topsides (Y0 dry, Y1 all wet), and nothing over
// her deck fittings (TOP0..TOP1 fading out: the spray does not reach up the rig). Wet: DARK darker, roughness down
// to GLOSS. The page's shader (typon3d.js) and the Vision app's wet shell (make_vision.py) both read these.
export const WET_ZONE = { Z0: 3.0, Z1: -5.5, Y0: -0.2, Y1: 0.9, TOP0: 1.5, TOP1: 2.5, DARK: 0.22, GLOSS: 0.06 };

// The water at the bow against the hull: st = { hb, rms } carried frame to frame (start {}); hb = the sea's height
// AHEAD m before the stem less her heave. Returns slam: how fast it rises, over her own recent rises (an rms over
// RMS_S s), so the biggest few slam at any replay speed or frame rate.
export function slamStep(st, hb, dt) {
    const rise = st.hb == null || dt <= 0 ? 0 : (hb - st.hb) / dt;
    st.hb = hb;
    st.rms = st.rms == null ? Math.max(0.1, Math.abs(rise)) : Math.sqrt(st.rms ** 2 + (rise * rise - st.rms ** 2) * (1 - Math.exp(-dt / SPRAY.RMS_S)));
    return rise / Math.max(0.05, st.rms);
}

// What the sea and wind make of her this moment: lee (+1 starboard, 0 head to wind), to (the side the spray goes:
// upwind the windward bow takes the seas and the wind carries it back over her; reaching, off to leeward), the
// air past her (ax, az m/s, her frame), blow and go (0..1: breeze, and speed into the seas), the steady spray
// (puffs a second) and hit (> 0: a slam strong enough to throw a burst; none under ~9 kn of wind).
export function sprayDrive(kn, wind, twa, slam) {
    const a = twa * Math.PI / 180, ms = 0.5144, lee = Math.sin(a) > 0.1 ? -1 : Math.sin(a) < -0.1 ? 1 : 0;
    const to = Math.abs(twa) < 75 ? -lee : lee;
    const ax = -Math.sin(a) * wind * ms, az = Math.cos(a) * wind * ms + kn * ms;
    const blow = Math.min(1, Math.max(0, (wind - 6) / 14)), go = Math.min(1, Math.max(0, (kn - 3) / 5)) * (0.35 + 0.65 * Math.max(0, Math.cos(a)));
    const hit = Math.max(0, slam - 1.5) * go * Math.min(1, Math.max(0, (wind - 9) / 8));
    return { lee, to, ax, az, blow, go, steady: SPRAY.STEADY * go * blow, hit };
}

// A burst's strength (0..1) and size in puffs, from hit
export const burstOf = hit => { const k = Math.min(1, hit / 1.5); return { k, n: Math.round(60 + 160 * k) }; };

// One puff, thrown from the stem: k how hard (0..1), to the side it favours (0: either), kn her speed, rnd a
// source of 0..1. Out and up, and aft at about her speed: the water leaves the stem as she drives through it.
export function puff(k, to, kn, rnd) {
    const side = rnd() < (to ? 0.75 : 0.5) ? (to || 1) : -(to || 1), u = rnd();
    const p = [side * (0.15 + 0.35 * u), 0.15 + 0.3 * rnd(), -7.0 + 1.6 * u];
    const up = (1.5 + 4.5 * k) * (0.6 + 0.6 * rnd());
    const v = [side * (1.2 + 3.5 * k) * (0.5 + rnd()), up, kn * 0.5144 * (0.4 + 0.5 * rnd()) + 0.5 * rnd()];
    const life = 0.7 + 1.0 * k * rnd() + 0.4 * rnd(), size = 0.15 + 0.2 * rnd() + 0.25 * k;
    return { p, v, life, size };
}

// One step of a puff's flight (p, v changed in place): dragged toward the air past her, falling. false once it
// is back in the sea.
export function flyPuff(p, v, dt, ax, az) {
    const drag = 1 - Math.exp(-dt * SPRAY.DRAG);
    v[0] += (ax - v[0]) * drag; v[2] += (az - v[2]) * drag; v[1] -= SPRAY.GRAVITY * dt;
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
    return p[1] >= -0.1;
}

// Wet [port, stbd] 0..1: a burst of strength k soaks the side it went (to; 0 counts as starboard) and splashes
// the other; drying over SPRAY.DRY s
export function wetBurst(wet, to, k) {
    const s = (to || 1) > 0 ? 1 : 0;
    wet[s] = Math.min(1, wet[s] + 0.35 * k); wet[1 - s] = Math.min(1, wet[1 - s] + 0.08 * k);
}
export function wetDry(wet, dt) { for (let s = 0; s < 2; s++) wet[s] *= Math.exp(-dt / SPRAY.DRY); }
