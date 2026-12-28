/**
 * The Golden Gate Bridge for the 3D replay and the AR dioramas: main span 1280 m, side spans 343 m, towers 227 m
 * above the water, International Orange, and the road on to the toll plaza and to the Marin hillside.
 * Measured (USGS laser survey of 2023, the public one tools/make_trees.py reads; OpenStreetMap for the plan): where the
 * bridge stands, the road's height all along (66 m at the pylons, 75 at the towers, 81 mid-span), its curves on land,
 * the pylons and the anchorages. From published figures: the towers. Simplified: no truss detail, the Fort Point arch
 * is two ribs, the viaducts' legs are evenly spaced; suspenders are lines, which the AR export leaves out.
 *
 * Units are metres; origin mid-span at the waterline, x across, y up, -z toward the north tower.
 */
export const GOLDEN_GATE = {
    south: [37.81404, -122.47788], north: [37.8255, -122.47925],   // the towers
    get mid() { return [(this.south[0] + this.north[0]) / 2, (this.south[1] + this.north[1]) / 2]; },
    bearing: 354.6,          // south tower -> north tower, degrees true
    halfLength: 983,         // tower 640 m from mid-span, pylon 343 m beyond
};

/** Metres [x, z] in the bridge's own frame. */
export function bridgeXZ(lon, lat) {
    const [la, lo] = GOLDEN_GATE.mid, b = GOLDEN_GATE.bearing * Math.PI / 180, e = (lon - lo) * 111320 * Math.cos(la * Math.PI / 180), n = (lat - la) * 111195;
    return [e * Math.cos(b) - n * Math.sin(b), -(e * Math.sin(b) + n * Math.cos(b))];
}
/** Is this one of the map's own "buildings" that are really the bridge (its towers, pylons, anchorages)? They were drawn with windows. Not Fort Point, beside it. */
export function partOfBridge(lon, lat) {
    const [x, z] = bridgeXZ(lon, lat), a = Math.abs(z);
    return Math.abs(x) < 26 && ((a > 600 && a < 690) || (a > 960 && a < 1210));
}

// the road's middle: z, x, height above the water, half its width; north to south
const ROAD = [[-1412, -63, 73, 14], [-1380, -43, 72.4, 13.5], [-1350, -28, 71.8, 13.5], [-1320, -15.5, 71.3, 13.5], [-1290, -8, 70.3, 13.5], [-1260, -2.5, 69.4, 13.5], [-1230, 0, 68.8, 13.5], [-1170, 0, 67.8, 13.5],
    [-1100, 0, 66.2, 13.5], [-1040, 0, 65, 13.5], [-985, 0, 65.6, 13.5], [-900, 0, 68.2, 13.5], [-780, 0, 71.3, 13.5], [-640, 0, 74, 13.5], [-450, 0, 78, 13.5], [-300, 0, 79.6, 13.5], [-150, 0, 80.6, 13.5], [0, 0, 81, 13.5],
    [150, 0, 80.6, 13.5], [300, 0, 79.3, 13.5], [450, 0, 77.2, 13.5], [640, 0, 73.6, 13.5], [780, 0, 71, 13.5], [900, 0, 67.8, 13.5], [985, 0, 65.4, 13.5], [1060, 0, 63.2, 13.5], [1120, 0, 61.6, 13.5], [1170, 2, 60.4, 13.5],
    [1206, 8.5, 59.5, 14], [1236, 18.5, 58.3, 15], [1266, 32.5, 57.2, 16], [1296, 49.5, 56.2, 18], [1326, 71.5, 55.2, 20], [1350, 90, 54.6, 22]];
export const roadAt = z => { let i = 1; while (i < ROAD.length - 1 && ROAD[i][0] < z) i++; const a = ROAD[i - 1], b = ROAD[i], f = Math.max(0, Math.min(1, (z - a[0]) / (b[0] - a[0]))); return a.map((v, k) => v + (b[k] - v) * f); };

/** reach: how far from mid-span the road goes (the AR boards end soon after the pylons). */
export function makeGoldenGate(THREE, { reach = 1412 } = {}) {
    const g = new THREE.Group();
    // International Orange, from the bridge district's paint spec (CMYK 0/69/100/6 = #F04A00). The often
    // quoted web value #C0362C renders brick red.
    const ORANGE = 0xf04a00;
    // PBR, lit by the sun and the sky (the page sets the scene's environment); finish is for the AR export
    const orange = new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.55, metalness: 0.1 }), concrete = new THREE.MeshStandardMaterial({ color: 0x9a9a92, roughness: 0.92 });
    const asphalt = new THREE.MeshStandardMaterial({ color: 0x55575a, roughness: 0.95 });
    orange.userData.finish = 'satin'; concrete.userData.finish = asphalt.userData.finish = 'matte';
    const box = (w, h, d, [x, y, z], m = orange) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); return o; };
    const post = (w, d, x, z, lo, hi, m) => box(w, hi - lo, d, [x, (lo + hi) / 2, z], m);
    const tube = (pts, n, r) => g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, r, 6), orange));
    const TOWER = 640, ANCHOR = 983, TOP = 227, LEG = 16, CABLE = 14, TRUSS = 7.6;
    const deck = z => roadAt(z)[2];
    for (const s of [-1, 1]) {
        const z = s * TOWER;
        box(56, 12, 40, [0, 6, z], concrete);                                   // pier
        for (const x of [-LEG, LEG]) box(9, TOP - 12, 14, [x, 12 + (TOP - 12) / 2, z]);   // legs
        for (const y of [50, 120, 160, 196, 222]) box(2 * LEG + 9, y === 222 ? 10 : 7, 10, [0, y, z]);   // portal struts
    }
    // the road: asphalt between orange kerbs, on the stiffening truss (closed below, solid sides)
    const strip = (m, quads) => { const pos = [], idx = []; for (const q of quads) { const i = pos.length / 3; for (const p of q) pos.push(...p); idx.push(i, i + 1, i + 2, i, i + 2, i + 3); }
        const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setIndex(idx); o.computeVertexNormals(); g.add(new THREE.Mesh(o, m)); };
    const cuts = []; for (let z = -reach; z < Math.min(reach, 1350); z += Math.abs(z) < 1150 ? 25 : 12) cuts.push(z); cuts.push(Math.min(reach, 1350));
    const lines = cuts.map((z, i) => { const [, x, y, w] = roadAt(z), a = roadAt(cuts[Math.max(0, i - 1)]), b = roadAt(cuts[Math.min(cuts.length - 1, i + 1)]), l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[0] - a[0]) / l, nz = -(b[1] - a[1]) / l;
        return (d, h) => [x + nx * d * w, y + h, z + nz * d * w]; });            // d -1..1 across (west to east), h over the road
    const top = [], side = [];
    for (let i = 1; i < lines.length; i++) { const p = lines[i - 1], q = lines[i], sheet = (d0, h0, d1, h1) => [p(d0, h0), q(d0, h0), q(d1, h1), p(d1, h1)];
        top.push(sheet(-0.8, 0, 0.8, 0));
        for (const e of [[-1, 0.9, -0.8, 0.9], [-0.8, 0.9, -0.8, 0], [0.8, 0, 0.8, 0.9], [0.8, 0.9, 1, 0.9], [1, 0.9, 1, -TRUSS], [1, -TRUSS, -1, -TRUSS], [-1, -TRUSS, -1, 0.9]]) side.push(sheet(...e)); }
    for (const [l, turn] of [[lines[0], false], [lines.at(-1), true]]) { const e = [l(-1, 0), l(1, 0), l(1, -TRUSS), l(-1, -TRUSS)]; side.push(turn ? e.reverse() : e); }
    strip(asphalt, top); strip(orange, side);
    // each end: two pairs of concrete pylons, the anchorage's block between or behind them
    for (const z of [-1085, -985, 985, 1098]) {
        for (const x of [-15.5, 15.5]) post(6, 11, x, z, -2, deck(z) + 3, concrete);
        box(31, 7, 8, [0, deck(z) - TRUSS - 3.5, z], concrete);
    }
    const BLOCK = z => deck(z) - TRUSS;
    box(30, BLOCK(-1050), 72, [2, BLOCK(-1050) / 2, -1046], concrete); if (reach > 1200) box(31, BLOCK(1180), 96, [-3, BLOCK(1180) / 2, 1155], concrete);
    // over Fort Point the road stands on a steel arch, between the south pylons
    for (const x of [-11, 11]) {
        const y = f => 21 + (deck(1041) - TRUSS - 2 - 21) * (1 - (2 * f - 1) ** 2), at = f => new THREE.Vector3(x, y(f), 990 + 103 * f);
        tube([0, 0.17, 0.33, 0.5, 0.67, 0.83, 1].map(at), 24, 1.3);
        for (const f of [0.1, 0.22, 0.34, 0.66, 0.78, 0.9]) post(1.4, 1.4, x, 990 + 103 * f, y(f), deck(990 + 103 * f) - TRUSS);
    }
    for (let z = -1370; z <= 1290; z += 40) {                                    // the viaducts' legs, down into the hillside
        if (Math.abs(z) > reach || (z > -1125 && z < 1225)) continue;
        const [, x, y] = roadAt(z); for (const d of [-10, 10]) post(2.4, 3.5, x + d, z, z < 0 ? 12 : 25, y - TRUSS);
    }
    // main cables: a parabola over the main span, a shallow sag down each side span to the pylons
    const cableY = z => {
        const a = Math.abs(z), low = deck(0) + 3;
        if (a <= TOWER) return low + (TOP - 5 - low) * (a / TOWER) ** 2;
        const f = (a - TOWER) / (ANCHOR - TOWER), end = deck(Math.sign(z) * ANCHOR) + 2;
        return (TOP - 5) + (end - (TOP - 5)) * f - 18 * Math.sin(Math.PI * f);
    };
    const hangers = [];
    for (const x of [-CABLE, CABLE]) {
        const pts = [];
        for (let z = -ANCHOR; z <= ANCHOR; z += 20) pts.push(new THREE.Vector3(x, cableY(z), z));
        tube(pts, 120, 1.4);
        for (let z = -ANCHOR + 15; z < ANCHOR; z += 15) {
            if (Math.abs(Math.abs(z) - TOWER) < 8) continue;
            const y = cableY(z), d = deck(z); if (y > d + 3) hangers.push(x, d, z, x, y, z);
        }
    }
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hangers, 3));
    g.add(new THREE.LineSegments(hg, new THREE.LineBasicMaterial({ color: ORANGE })));
    return g;
}
