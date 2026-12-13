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
 * Typon: 47 ft (14.3 m) long, mast 65 ft (19.8 m, taken as above the deck). Beam 4.19 m and a
 * waterline near 11 m are the published Swan 47 figures; the rig (masthead, two spreaders, an
 * overlapping genoa), stripes and sail marks follow a photo of Typon. Other proportions are
 * approximate; the trim is illustrative, not measured.
 */
export const LOA = 14.3;

// Colours, one place for the 3D page and the AR export. Typon keeps her red and white kite; each rival
// gets a solid kite that stands out from its hull. Rivals take these in race-file order.
// Typon (from a photo): white hull, navy boot, cove and sheer stripes; navy draft stripes, TYPON and her sail
// number on the sails (marks). Rivals get no marks.
export const OWN_STYLE = { hull: 0xf4f6f9, stripe: 0x1b2a4a, kite: [0xd62828, 0xf7f4ea], marks: 0x1b2a4a, name: 'white hull, navy stripes, red and white kite' };
// Hulls are real boat colours; the kites are what tell the boats apart (the white rival from Typon too).
export const RIVAL_STYLES = [
    { hull: 0x1b2a4a, stripe: 0xffffff, kite: [0xf1c40f, 0xf1c40f], name: 'dark blue hull, yellow kite' },
    { hull: 0xf4f6f9, stripe: 0xb22222, kite: [0x27ae60, 0x27ae60], name: 'white hull, green kite' },
    { hull: 0x1c1c1e, stripe: 0xffffff, kite: [0xe67e22, 0xe67e22], name: 'black hull, orange kite' },
    { hull: 0xa82424, stripe: 0xffffff, kite: [0x5dade2, 0x5dade2], name: 'red hull, light blue kite' },
];
// 5x7 pixel letters for the sail marks: only the characters used
const FONT = {
    T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
    P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
    5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    // Typon's swan logo, simplified (her own logo; the owner allows its use). Drawn facing the bow.
    '@': ['........11.', '........111', '........1..', '.......11..', '.......1...', '1.....11...', '11...111...',
        '111111111..', '.11111111..', '..111111...'],
};
export const styleFor = (own, rivalIndex) => own ? OWN_STYLE : RIVAL_STYLES[rivalIndex % RIVAL_STYLES.length];

export function makeSailboat(THREE, { hull = OWN_STYLE.hull, stripe = OWN_STYLE.stripe, kite = OWN_STYLE.kite, marks = null } = {}) {
    const DEG = Math.PI / 180;
    const g = new THREE.Group();
    // finish: what the surface is, for the AR export's materials (tools/make_ar.py FINISH); the page uses
    // plain Lambert shading
    const M = (c, finish, o = 1) => Object.assign(new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide, transparent: o < 1, opacity: o }), { userData: { finish } });
    const hullM = M(hull, 'gloss'), stripeM = M(stripe, 'gloss'), deckM = M(0xa8977a, 'wood'), teakM = M(0x9c6b3c, 'wood'), dark = M(0x26303d, 'satin'),
        bottomM = M(0x161c2a, 'matte'), steel = M(0xb8c0c8, 'metal'), spar = M(0xc9ced3, 'metal'), sailM = M(0xf7f4ea, 'cloth', 0.93);
    const markM = marks == null ? null : M(marks, 'cloth');

    // hull: stations from bow (u = 0) to transom (u = 1), each a 7-point half-round section. The bow and
    // the counter overhang: below the sheer, points move aft at the bow and forward at the stern, so the
    // stem and the transom rake and the waterline (about 11.2 m) is shorter than the deck.
    const L = LOA, B = 4.19, N = 24;
    const half = u => B / 2 * (u < 0.6 ? Math.pow(Math.sin(u / 0.6 * Math.PI / 2), 0.7) : 1 - 0.22 * ((u - 0.6) / 0.4) ** 2);
    const sheer = u => 1.05 + 0.45 * (1 - u) ** 2;
    const depth = u => 0.65 * Math.pow(Math.sin(Math.PI * Math.min(u, 0.97)), 0.6);
    const rake = (u, y, s) => {
        const f = 1 - Math.max(0, Math.min(1, y / s));
        return (u < 0.14 ? 1.6 * ((0.14 - u) / 0.14) ** 2 * f : 0) - (u > 0.82 ? 1.5 * ((u - 0.82) / 0.18) ** 2 * f : 0);
    };
    const zAt = u => -L / 2 + u * L;
    const sec = u => {
        const b = half(u), s = sheer(u), d = depth(u), z = zAt(u);
        return [[-b, s], [-0.95 * b, 0], [-0.6 * b, -0.7 * d], [0, -d], [0.6 * b, -0.7 * d], [0.95 * b, 0], [b, s]]
            .map(([x, y]) => [x, y, z + rake(u, y, s)]);
    };
    const rings = Array.from({ length: N + 1 }, (_, i) => sec(i / N));
    const pos = [], idx = [], deck = [], didx = [];
    rings.forEach(r => r.forEach(p => pos.push(...p)));
    const bidx = [];                                         // below the waterline: antifouling
    for (let i = 0; i < N; i++) for (let j = 0; j < 6; j++) {
        const a = i * 7 + j, b = a + 7;
        (j === 0 || j === 5 ? idx : bidx).push(a, b, a + 1, a + 1, b, b + 1);
    }
    const transom = N * 7;                                   // close the stern
    idx.push(transom, transom + 1, transom + 6, transom + 6, transom + 1, transom + 5);   // the transom face (flat)
    for (let j = 2; j < 5; j++) bidx.push(transom + 1, transom + j, transom + j + 1);       // and under the water
    rings.forEach(r => deck.push(...r[0], ...r[6]));         // deck: port and starboard sheer points
    for (let i = 0; i < N; i++) { const a = 2 * i; didx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const mesh = (p, ix, m, parent = g) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.setIndex(ix); geo.computeVertexNormals();
        const o = new THREE.Mesh(geo, m); parent.add(o); return o;
    };
    mesh(pos, idx, hullM);
    mesh(pos, bidx, bottomM);
    mesh(deck, didx, deckM);
    // bands along the topsides, both sides, between heights y0(s) and y1(s) (s = sheer height there):
    // the boot stripe, the cove stripe and sheer band (in the stripe colour), and the teak toerail
    const band = (y0, y1, m, out = 1.012) => {
        const p = [], ix = [];
        for (let i = 0; i <= N; i++) {
            const u = i / N, b = half(u), s = sheer(u);
            for (const side of [1, -1]) for (const y of [y0(s), y1(s)]) p.push(side * (0.95 + 0.05 * y / s) * b * out, y, zAt(u) + rake(u, y, s));
        }
        for (let i = 0; i < N; i++) { const a = 4 * i, b = a + 4; ix.push(a, b, a + 1, a + 1, b, b + 1, a + 2, b + 2, a + 3, a + 3, b + 2, b + 3); }
        mesh(p, ix, m);
    };
    band(() => -0.02, () => 0.08, bottomM);                 // antifouling up to just above the waterline
    band(() => 0.13, () => 0.18, stripeM);                  // boot stripe: two thin lines
    band(() => 0.23, () => 0.28, stripeM);
    band(s => s - 0.27, s => s - 0.21, stripeM);            // cove stripe
    band(s => s - 0.04, s => s + 0.06, steel, 1.0);         // aluminium toerail

    const add = (geo, m, [x, y, z], parent = g) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o; };
    const rod = (a, b, r, m, parent = g) => {                // a cylinder from point a to point b
        const d = new THREE.Vector3().subVectors(b, a), o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), m);
        o.position.copy(a).addScaledVector(d, 0.5);
        o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
        parent.add(o); return o;
    };
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const rail = (pts, r = 0.025) => { for (let i = 1; i < pts.length; i++) rod(pts[i - 1], pts[i], r, steel); };

    // a low coachroof with a window band, the cockpit, keel and rudder
    const CR = sheer(0.42);
    add(new THREE.BoxGeometry(2.5, 0.32, 4.8), hullM, [0, CR + 0.1, -0.4]);
    add(new THREE.BoxGeometry(2.52, 0.1, 3.0), dark, [0, CR + 0.14, -0.4]);
    add(new THREE.BoxGeometry(2.2, 0.06, 2.8), dark, [0, CR + 0.27, -0.4]);              // hatches
    const CK = sheer(0.74);
    for (const x of [-1.15, 1.15]) add(new THREE.BoxGeometry(0.08, 0.3, 3.2), hullM, [x, CK + 0.15, 3.3]);   // coamings
    add(new THREE.BoxGeometry(2.2, 0.04, 3.2), teakM, [0, CK + 0.02, 3.3]);             // cockpit sole
    add(new THREE.TorusGeometry(0.6, 0.03, 4, 16), dark, [0, CK + 0.7, 4.7]);           // wheel
    // fin keel (swept, no bulb; draft about 2.35 m) and the rudder: tapered slabs, root chord at y0,
    // tip chord at y1, thickness t0 to t1
    const fin = ([r0, r1], [t0z, t1z], y0, y1, th0, th1) => {
        const p = [], c = [[-th0 / 2, y0, r0], [-th0 / 2, y0, r1], [th0 / 2, y0, r0], [th0 / 2, y0, r1],
            [-th1 / 2, y1, t0z], [-th1 / 2, y1, t1z], [th1 / 2, y1, t0z], [th1 / 2, y1, t1z]];
        for (const f of [[0, 1, 4, 5], [2, 3, 6, 7], [0, 2, 4, 6], [1, 3, 5, 7], [4, 5, 6, 7]])
            for (const k of [0, 1, 2, 2, 1, 3]) p.push(...c[f[k]]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        g.add(new THREE.Mesh(geo, bottomM));
    };
    fin([-1.1, 1.6], [0.0, 1.5], -0.5, -2.35, 0.36, 0.2);   // keel
    fin([4.7, 5.5], [5.0, 5.5], -0.3, -1.75, 0.14, 0.08);   // rudder

    // pulpits, bow and stern
    const sT = sheer(1), bT = half(1) * 0.85, zT = zAt(1), H = 0.65;
    rail([V(-bT, sT, zT - 1.3), V(-bT, sT + H, zT - 1.3), V(-bT, sT + H, zT - 0.15), V(bT, sT + H, zT - 0.15), V(bT, sT + H, zT - 1.3), V(bT, sT, zT - 1.3)]);
    rail([V(-bT, sT, zT - 0.15), V(-bT, sT + H, zT - 0.15)]); rail([V(bT, sT, zT - 0.15), V(bT, sT + H, zT - 0.15)]);
    const sB = sheer(0.1), bB = half(0.1) * 0.85, zB = zAt(0.1);
    rail([V(-bB, sB, zB), V(-bB, sB + H, zB), V(0, sheer(0.02) + H, zAt(0.02)), V(bB, sB + H, zB), V(bB, sB, zB)]);

    // rig: a masthead sloop with two spreader sets, shrouds, forestay and backstay
    const MAST_Z = -1.45, DECK = sheer(0.4), TOP = DECK + 19.8, GOOSE = DECK + 1.0;   // mast 65 ft
    add(new THREE.CylinderGeometry(0.09, 0.13, TOP - DECK, 8), spar, [0, (TOP + DECK) / 2, MAST_Z]);
    const spr = [[DECK + 0.36 * (TOP - DECK), 1.25], [DECK + 0.68 * (TOP - DECK), 0.8]];
    for (const [y, w] of spr) add(new THREE.BoxGeometry(2 * w, 0.06, 0.14), spar, [0, y, MAST_Z]);
    const wire = pts => g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x26303d })));
    for (const x of [1, -1]) wire([V(x * 1.85, DECK, MAST_Z + 0.2), ...spr.map(([y, w]) => V(x * w, y, MAST_Z)), V(0, TOP - 0.3, MAST_Z)]);
    const tack = V(0, sheer(0.02) + 0.2, -L / 2 + 0.3), head = V(0, TOP - 0.15, MAST_Z);
    wire([tack, head]);
    wire([V(0, TOP, MAST_Z), V(0, sT + 0.1, zT - 0.3)]);

    const poly = (pts, m, parent) => {                        // a flat fan of triangles
        const p = [];
        for (let i = 1; i < pts.length - 1; i++) p.push(...pts[0], ...pts[i], ...pts[i + 1]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        const o = new THREE.Mesh(geo, m); parent.add(o); return o;
    };
    // sail marks (Typon only): quads, each four [y, z] corners in the plane x = 0 of a sail, laid a little
    // off it on both sides; text reads bow-ward from either side, as sail numbers do
    const quadsOn = (parent, o, right, up, qs) => {         // [y, z] -> o + z * right + y * up
        const p = [];
        for (const [a, b, c, d] of qs) for (const [y, z] of [a, b, c, c, b, d]) p.push(...o.clone().addScaledVector(right, z).addScaledVector(up, y).toArray());
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        parent.add(new THREE.Mesh(geo, markM));
    };
    const quads = (x, qs, parent) => quadsOn(parent, V(x, 0, 0), V(0, 0, 1), V(0, 1, 0), qs);
    const stripes = (pairs, w) => pairs.map(([a, b]) =>      // chordwise draft stripes, luff point a to leech point b
        [[a[1] - w / 2, a[2]], [b[1] - w / 2, b[2]], [a[1] + w / 2, a[2]], [b[1] + w / 2, b[2]]]);
    const text = (str, px, zc, yBase, dir) => {              // FONT pixels, runs merged; dir -1 = reads toward the bow
        const out = [], gl = [...str].map(ch => FONT[ch]), w = (gl.reduce((n, f) => n + f[0].length + 1, 0) - 1) * px;
        let x0 = 0;
        for (const f of gl) {
            f.forEach((row, r) => {
                for (let c = 0; c < row.length; c++) {
                    if (row[c] !== '1' || row[c - 1] === '1') continue;
                    let e = c; while (row[e + 1] === '1') e++;
                    const za = zc + dir * (-w / 2 + (x0 + c) * px), zb = zc + dir * (-w / 2 + (x0 + e + 1) * px);
                    const y0 = yBase + (f.length - 1 - r) * px, y1 = y0 + px;
                    out.push([[y0, za], [y0, zb], [y1, za], [y1, zb]]);
                }
            });
            x0 += f[0].length + 1;
        }
        return out;
    };

    // boom + main as one group pivoting on the mast; the main has a little roach
    const boom = new THREE.Group(); boom.position.set(0, GOOSE, MAST_Z); g.add(boom);
    const BOOM = 5.6, MH = TOP - GOOSE - 0.4;
    const bm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, BOOM), spar); bm.position.z = BOOM / 2; boom.add(bm);
    const leech = f => (BOOM - 0.1) * (1 - f) + 0.6 * Math.sin(Math.PI * f) + 0.05;   // leech z at height fraction f
    poly([[0, 0.1, 0.05], ...[0, 0.25, 0.5, 0.75].map(f => [0, 0.1 + f * (MH - 0.1), leech(f)]), [0, MH, 0.05]], sailM, boom);
    if (markM) {
        const at = f => [[0, 0.1 + f * (MH - 0.1), 0.05], [0, 0.1 + f * (MH - 0.1), leech(f) - 0.05]];
        const mid = f => (0.05 + leech(f)) / 2, yf = f => 0.1 + f * (MH - 0.1);
        for (const s of [1, -1]) quads(s * 0.03, [
            ...stripes([at(0.3), at(0.5)], 0.12),
            ...text('59855', 0.08, mid(0.6), yf(0.6), -s),
            ...text('TYPON', 0.05, mid(0.73), yf(0.73), -s),
            ...text('@', 0.08, mid(0.79), yf(0.79), -s),              // the swan logo
        ], boom);
    }

    if (markM) {                                              // her name on the transom, read from astern
        const sT1 = sheer(1), top = V(0, sT1 - 0.25, zAt(1) + rake(1, sT1 - 0.25, sT1)), bot = V(0, 0.3, zAt(1) + rake(1, 0.3, sT1));
        const up = top.clone().sub(bot).normalize(), right = V(1, 0, 0), out = right.clone().cross(up);
        const o = bot.clone().lerp(top, 0.25).addScaledVector(out, 0.02);
        quadsOn(g, o, right, up, text('TYPON', 0.06, 0, 0, 1));
    }

    // genoa: overlapping, its clew well aft of the mast; pivots about the forestay itself, so its luff
    // stays on the stay as it swings
    const jib = new THREE.Group(); jib.position.copy(tack); g.add(jib);
    const axis = head.clone().sub(tack).normalize();
    const h = head.clone().sub(tack), clew = V(0, 0.5, MAST_Z + 2.4 - tack.z);
    poly([[0, 0, 0], [h.x, h.y - 0.3, h.z], [clew.x, clew.y, clew.z]], sailM, jib);
    if (markM) {
        const at = f => [[0, h.y * f, h.z * f + 0.05], [0, clew.y + (h.y - clew.y) * f, clew.z + (h.z - clew.z) * f - 0.1]];
        for (const s of [1, -1]) quads(s * 0.03, stripes([at(0.55), at(0.8)], 0.12), jib);
    }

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
        spin.add(new THREE.Mesh(geo, Object.assign(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { userData: { finish: 'cloth' } })));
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
// The race's moments, as [from, to, label] in seconds: the start, each bear-away and round-up (upwind
// becoming downwind and back, from the race file's scoring mode) and the finish. The AR dioramas play
// them in slow motion (tools/export_ar.mjs); the 3D page's Director view cuts to them.
export function raceMoments(pts, start, end) {
    const wins = [[start - 60, start + 240, 'Start']];
    let mode = null, last = -Infinity;
    for (const p of pts) {
        if (p.t < start || !['u', 'd'].includes(p.mode)) continue;
        if (mode && p.mode !== mode && p.t - last > 300 && wins.length < 6) { wins.push([p.t - 90, p.t + 120, p.mode === 'd' ? 'Bear away' : 'Round up']); last = p.t; }
        mode = p.mode;
    }
    wins.push([end - 180, end + 30, 'Finish']);
    return wins;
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
            if (b.own) p.twd = p.twa != null && p.hdg != null ? (p.hdg - side * p.twa + 360) % 360 : null;   // for the wind arrows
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
        boom: lerp(a.boom, b.boom, f), jib: lerp(a.jib, b.jib, f), twd: angLerp(a.twd, b.twd, f), tws: lerp(a.tws, b.tws, f),
        spin: a.spin != null && b.spin != null && Math.sign(a.spin) === Math.sign(b.spin) ? lerp(a.spin, b.spin, f) : near.spin, p: near };
}
