/**
 * A simple Swan 47-ish sailboat for the 3D replay (static/replay3d.html), built from basic shapes.
 * Shared on purpose: an AR export can build the same model from this file, as the flight
 * tracker's export_plane.mjs does with its 777.
 *
 * Units are metres. x = starboard, y = up from the waterline, bow toward -z.
 * The returned group has rotation order 'YXZ', so rotation.y is the heading (use -hdg) and
 * rotation.z is the heel (use -heel: + heel is to starboard, as logged).
 * userData.setSails(boomDeg, jibDeg, spinLead): + swings the sail out to starboard, - to port;
 * spinLead null takes the spinnaker down (and puts the jib back).
 * Typon: 47 ft (14.3 m) long, mast 65 ft (19.8 m, taken as above the deck); beam 4.3 m. Other
 * proportions are approximate; the trim is
 * illustrative, not measured.
 */
export const LOA = 14.3;

// Colours, one place for the 3D page and the AR export. Typon keeps her red and white kite; each rival
// gets a solid kite that stands out from its hull. Rivals take these in race-file order.
export const OWN_STYLE = { hull: 0xf4f6f9, stripe: 0xf39c12, kite: [0xd62828, 0xf7f4ea], name: 'white hull, orange stripe, red and white kite' };
// Hulls are real boat colours; the kites are what tell the boats apart (the white rival from Typon too).
export const RIVAL_STYLES = [
    { hull: 0x1b2a4a, stripe: 0xffffff, kite: [0xf1c40f, 0xf1c40f], name: 'dark blue hull, yellow kite' },
    { hull: 0xf4f6f9, stripe: 0xb22222, kite: [0x27ae60, 0x27ae60], name: 'white hull, green kite' },
    { hull: 0x1c1c1e, stripe: 0xffffff, kite: [0xe67e22, 0xe67e22], name: 'black hull, orange kite' },
    { hull: 0xa82424, stripe: 0xffffff, kite: [0x5dade2, 0x5dade2], name: 'red hull, light blue kite' },
];
export const styleFor = (own, rivalIndex) => own ? OWN_STYLE : RIVAL_STYLES[rivalIndex % RIVAL_STYLES.length];

export function makeSailboat(THREE, { hull = OWN_STYLE.hull, stripe = OWN_STYLE.stripe, kite = OWN_STYLE.kite } = {}) {
    const DEG = Math.PI / 180;
    const g = new THREE.Group();
    const M = (c, o = 1) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide, transparent: o < 1, opacity: o });
    const hullM = M(hull), stripeM = M(stripe), deckM = M(0xd9c7a3), dark = M(0x26303d), sailM = M(0xf7f4ea, 0.93);

    // hull: stations from bow (u = 0) to transom (u = 1), each a 7-point half-round section
    const L = LOA, B = 4.3, N = 24;
    const half = u => B / 2 * (u < 0.6 ? Math.pow(Math.sin(u / 0.6 * Math.PI / 2), 0.7) : 1 - 0.22 * ((u - 0.6) / 0.4) ** 2);
    const sheer = u => 1.05 + 0.45 * (1 - u) ** 2;
    const depth = u => 0.65 * Math.pow(Math.sin(Math.PI * Math.min(u, 0.97)), 0.6);
    const sec = u => {
        const b = half(u), s = sheer(u), d = depth(u), z = -L / 2 + u * L;
        return [[-b, s], [-0.95 * b, 0], [-0.6 * b, -0.7 * d], [0, -d], [0.6 * b, -0.7 * d], [0.95 * b, 0], [b, s]]
            .map(([x, y]) => [x, y, z]);
    };
    const rings = Array.from({ length: N + 1 }, (_, i) => sec(i / N));
    const pos = [], idx = [], deck = [], didx = [];
    rings.forEach(r => r.forEach(p => pos.push(...p)));
    for (let i = 0; i < N; i++) for (let j = 0; j < 6; j++) {
        const a = i * 7 + j, b = a + 7;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const transom = N * 7;                                   // close the stern
    for (let j = 1; j < 6; j++) idx.push(transom, transom + j, transom + j + 1);
    rings.forEach(r => deck.push(...r[0], ...r[6]));         // deck: port and starboard sheer points
    for (let i = 0; i < N; i++) { const a = 2 * i; didx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const mesh = (p, ix, m) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.setIndex(ix); geo.computeVertexNormals();
        const o = new THREE.Mesh(geo, m); g.add(o); return o;
    };
    mesh(pos, idx, hullM);
    mesh(deck, didx, deckM);
    // a boot stripe just above the waterline, in the boat's colour
    const sp = [], si = [];
    rings.forEach(r => { const [x0] = r[1]; sp.push(x0 * 1.02, 0.12, r[1][2], x0 * 1.02, 0.32, r[1][2], -x0 * 1.02, 0.12, r[1][2], -x0 * 1.02, 0.32, r[1][2]); });
    for (let i = 0; i < N; i++) { const a = 4 * i, b = a + 4; si.push(a, b, a + 1, a + 1, b, b + 1, a + 2, b + 2, a + 3, a + 3, b + 2, b + 3); }
    mesh(sp, si, stripeM);

    const add = (geo, m, [x, y, z]) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o; };
    add(new THREE.BoxGeometry(2.4, 0.5, 4.2), hullM, [0, sheer(0.42) + 0.15, -0.6]);    // coachroof
    add(new THREE.BoxGeometry(2.2, 0.08, 3.2), dark, [0, sheer(0.42) + 0.42, -0.6]);    // its windows/top
    add(new THREE.BoxGeometry(0.35, 2.0, 1.6), dark, [0, -1.6, 0.4]);                   // keel fin
    add(new THREE.BoxGeometry(0.6, 0.45, 2.2), dark, [0, -2.45, 0.6]);                  // keel bulb
    add(new THREE.BoxGeometry(0.12, 1.6, 0.8), dark, [0, -0.9, 5.4]);                   // rudder

    // rig: mast, forestay, and the boom + main as one group pivoting on the mast
    const MAST_Z = -1.45, DECK = sheer(0.4), TOP = DECK + 19.8, GOOSE = DECK + 1.0;   // mast 65 ft
    add(new THREE.CylinderGeometry(0.09, 0.13, TOP - DECK, 8), dark, [0, (TOP + DECK) / 2, MAST_Z]);
    const tack = new THREE.Vector3(0, sheer(0.02) + 0.2, -L / 2 + 0.3), head = new THREE.Vector3(0, TOP - 0.4, MAST_Z);
    const stay = new THREE.BufferGeometry().setFromPoints([tack, head]);
    g.add(new THREE.Line(stay, new THREE.LineBasicMaterial({ color: 0x26303d })));

    const tri = (a, b, c, m, parent) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
        geo.computeVertexNormals();
        const o = new THREE.Mesh(geo, m); parent.add(o); return o;
    };
    const boom = new THREE.Group(); boom.position.set(0, GOOSE, MAST_Z); g.add(boom);
    const BOOM = 5.6;
    const bm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, BOOM), dark); bm.position.z = BOOM / 2; boom.add(bm);
    tri([0, 0.1, 0.05], [0, TOP - GOOSE - 0.6, 0.05], [0, 0.1, BOOM - 0.1], sailM, boom);

    // jib: pivots about the forestay itself, so its luff stays on the stay as it swings
    const jib = new THREE.Group(); jib.position.copy(tack); g.add(jib);
    const axis = head.clone().sub(tack).normalize();
    const h = head.clone().sub(tack), clew = new THREE.Vector3(0, 0.35, MAST_Z + 1.2 - tack.z);   // just abaft the mast
    tri([0, 0, 0], [h.x, h.y - 0.3, h.z], [clew.x, clew.y, clew.z], sailM, jib);

    // symmetrical spinnaker, banded or solid (kite), on a pole to windward. Built for wind from port (pole to
    // port, sail flying to starboard) and mirrored for the other gybe; the whole group pivots on the
    // mast so the sail turns to leeward as the wind comes forward.
    const spin = new THREE.Group(); spin.position.set(0, 0, MAST_Z); spin.visible = false; g.add(spin);
    {
        const W = 9.5, FOOT_Y = DECK + 2.0, FOOT_Z = -5.6, HEAD_Y = TOP - 0.5, HEAD_Z = -0.6, BELLY = 3.2, NU = 12, NV = 16;
        const at = (u, v) => {
            const w = W * (0.8 + 0.5 * Math.sin(Math.PI * v * 0.9)) * Math.sqrt(1 - v);
            const belly = BELLY * Math.sin(Math.PI * u) * Math.pow(Math.sin(Math.PI * Math.min(v, 0.999)), 0.7) + 1.2 * Math.sin(Math.PI * v);
            return [(u - 0.5) * w, FOOT_Y + v * (HEAD_Y - FOOT_Y), FOOT_Z + v * (HEAD_Z - FOOT_Z) - belly];
        };
        const ka = new THREE.Color(kite[0]), kb = new THREE.Color(kite[1]), sp = [], sc = [];
        for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
            const a = at(i / NU, j / NV), b = at((i + 1) / NU, j / NV), c = at(i / NU, (j + 1) / NV), d = at((i + 1) / NU, (j + 1) / NV);
            sp.push(...a, ...b, ...c, ...c, ...b, ...d);
            const col = Math.floor(j / 2) % 2 ? kb : ka;               // horizontal bands, two cells tall (one colour twice = solid)
            for (let k = 0; k < 6; k++) sc.push(col.r, col.g, col.b);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
        geo.computeVertexNormals();
        spin.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
        const from = new THREE.Vector3(0, DECK + 1.5, 0), to = new THREE.Vector3(...at(0, 0)), dir = to.clone().sub(from);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, dir.length(), 6), dark);
        pole.position.copy(from).addScaledVector(dir, 0.5);
        pole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        spin.add(pole);
    }

    g.userData.setSails = (boomDeg, jibDeg, spinLead = null) => {
        boom.rotation.y = boomDeg * DEG;
        jib.quaternion.setFromAxisAngle(axis, jibDeg * DEG);
        // spinLead: null = no spinnaker; otherwise signed like the boom (+ = flying to starboard)
        spin.visible = spinLead != null;
        jib.visible = !spin.visible;                                  // the jib is down under the kite
        if (spin.visible) {
            const side = Math.sign(spinLead) || Math.sign(boomDeg) || 1;
            spin.scale.x = side;
            spin.rotation.y = spinLead * DEG;
        }
    };
    g.userData.parts = { boom, jib, jibAxis: axis, spin };   // for the AR export (tools/export_ar.mjs)
    g.rotation.order = 'YXZ';
    return g;
}

/**
 * Sail angles off the centre line for a true wind angle (unsigned, degrees): close-hauled the main
 * is nearly central, by a run it is out against the shrouds. A rough trim curve, for the picture only.
 */
export const SPIN_TWA = 110;   // spinnaker up at this TWA and above (the logs don't record sail changes)
export function trimFor(twa) {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    return { boom: clamp(4 + (twa - 35) * 0.6, 3, 80), jib: clamp(7 + (twa - 35) * 0.35, 6, 40),
        spin: twa >= SPIN_TWA ? clamp((180 - twa) * 0.6, 0, 45) : null };   // dead downwind: straight ahead
}

// ---- race data: shared by replay3d.html and the AR export (tools/export_ar.mjs), so both show the
// same tack side, trim and spinnaker. Rows are race-file rows (tools/race_tracks.py). ----
const DEG = Math.PI / 180, OWN = 'Typon';

export const wrap = a => ((a % 360) + 540) % 360 - 180;
export function bearing(a, b) {
    const la1 = a.lat * DEG, la2 = b.lat * DEG, dl = (b.lon - a.lon) * DEG;
    return (Math.atan2(Math.sin(dl) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl)) / DEG + 360) % 360;
}
export function prepareRace(race, fields) {
    const list = race.boats.map(b => {
        const pts = b.pts.map((r, i) => {
            const p = Object.fromEntries(fields.map((f, k) => [f, r[k]]));
            if (b.inst) [p.heel, p.hdg] = b.inst[i];
            return p;
        });
        // AIS rivals have no heading: use the track's bearing (between neighbours, so it is centred)
        pts.forEach((p, i) => { if (p.hdg == null && pts.length > 1) p.hdg = bearing(pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]); });
        return { name: b.name, own: b.name === OWN, raw: b.pts, pts };
    });
    // Which side the sails go. TWA in the race file is unsigned, so the tack is read from Typon's heel
    // (+ = heeled to starboard, wind from port). Where she heels clearly, that also gives the true wind
    // direction, TWD = HDG - side x TWA, which every boat (and Typon when flat, e.g. on a run) uses
    // as the nearest such reading. An estimate: the page says so in the note under the readout.
    const o = list.find(b => b.own), twd = [];
    if (o) for (const p of o.pts) if (p.heel != null && Math.abs(p.heel) >= 5 && p.twa != null && p.hdg != null)
        twd.push([p.t, (p.hdg - Math.sign(p.heel) * p.twa + 360) % 360]);
    const twdAt = tt => {
        if (!twd.length) return null;
        let lo = 0, hi = twd.length - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (twd[m][0] < tt) lo = m + 1; else hi = m; }
        const c = [twd[lo], twd[lo - 1]].filter(Boolean).sort((a, b) => Math.abs(a[0] - tt) - Math.abs(b[0] - tt))[0];
        return Math.abs(c[0] - tt) < 1800 ? c[1] : null;
    };
    for (const b of list) {
        let side = 1, last = { boom: 4, jib: 7 };
        for (const p of b.pts) {
            if (b.own && p.heel != null && Math.abs(p.heel) >= 5) side = Math.sign(p.heel);
            else { const w = twdAt(p.t); if (w != null && p.hdg != null && Math.abs(wrap(p.hdg - w)) > 3) side = Math.sign(wrap(p.hdg - w)); }
            if (p.twa != null) last = trimFor(p.twa);
            p.boom = side * last.boom; p.jib = side * last.jib; p.spin = last.spin == null ? null : side * Math.max(last.spin, 0.01);
        }
    }
    return list;
}

export function idxAt(pts, tt) { let lo = 0, hi = pts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pts[m].t <= tt) lo = m; else hi = m - 1; } return lo; }
export const lerp = (a, b, f) => a == null ? b : b == null ? a : a + (b - a) * f;
export const angLerp = (a, b, f) => a == null ? b : b == null ? a : (a + wrap(b - a) * f + 360) % 360;
// A boat's state at time tt, or null outside its track or across a hole in it (no made-up positions).
export function stateAt(pts, tt, tol, gapS = 120) {
    if (tt < pts[0].t - tol || tt > pts.at(-1).t + tol) return null;
    const i = idxAt(pts, tt), a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    const gap = b.t - a.t;
    if (gap > gapS && tt - a.t > tol && b.t - tt > tol) return null;
    const f = gap > 0 && gap <= gapS ? Math.min(1, Math.max(0, (tt - a.t) / gap)) : 0;
    const near = f < 0.5 ? a : b;
    return { i, lat: lerp(a.lat, b.lat, f), lon: lerp(a.lon, b.lon, f), hdg: angLerp(a.hdg, b.hdg, f), heel: lerp(a.heel, b.heel, f),
        boom: lerp(a.boom, b.boom, f), jib: lerp(a.jib, b.jib, f),
        spin: a.spin != null && b.spin != null && Math.sign(a.spin) === Math.sign(b.spin) ? lerp(a.spin, b.spin, f) : near.spin, p: near };
}
