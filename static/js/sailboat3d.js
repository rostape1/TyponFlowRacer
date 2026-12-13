/**
 * A simple Swan 47-ish sailboat for the 3D replay (static/replay3d.html), built from basic shapes.
 * Shared on purpose: an AR export can build the same model from this file, as the flight
 * tracker's export_plane.mjs does with its 777.
 *
 * Units are metres. x = starboard, y = up from the waterline, bow toward -z.
 * The returned group has rotation order 'YXZ', so rotation.y is the heading (use -hdg) and
 * rotation.z is the heel (use -heel: + heel is to starboard, as logged).
 * userData.setSails(boomDeg, jibDeg): + swings the sail out to starboard, - to port.
 * Proportions are approximate (LOA 14.3 m, beam 4.3 m, mast about 19 m above deck); the trim is
 * illustrative, not measured.
 */
export const LOA = 14.3;

export function makeSailboat(THREE, { hull = 0xf4f6f9, stripe = 0xf39c12 } = {}) {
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
    const MAST_Z = -1.45, DECK = sheer(0.4), TOP = DECK + 19, GOOSE = DECK + 1.0;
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

    g.userData.setSails = (boomDeg, jibDeg) => {
        boom.rotation.y = boomDeg * DEG;
        jib.quaternion.setFromAxisAngle(axis, jibDeg * DEG);
    };
    g.rotation.order = 'YXZ';
    return g;
}

/**
 * Sail angles off the centre line for a true wind angle (unsigned, degrees): close-hauled the main
 * is nearly central, by a run it is out against the shrouds. A rough trim curve, for the picture only.
 */
export function trimFor(twa) {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    return { boom: clamp(4 + (twa - 35) * 0.6, 3, 80), jib: clamp(7 + (twa - 35) * 0.35, 6, 40) };
}
