/**
 * The Golden Gate Bridge for the 3D replay and the AR dioramas, from the published figures: main span
 * 1280 m, side spans 343 m, towers 227 m above the water, deck about 67 m up, International Orange.
 * Simplified (no truss detail); suspenders are lines, which the AR export leaves out.
 *
 * Placement: the tower positions (Structurae) checked against the AWS terrain tiles: each tower stands at
 * the water's edge, 95-100 m deep channel between, land rising behind each anchorage.
 * Units are metres; origin mid-span at the waterline, x across, y up, -z toward the north tower.
 */
export const GOLDEN_GATE = {
    south: [37.81389, -122.47778], north: [37.82556, -122.47917],
    get mid() { return [(this.south[0] + this.north[0]) / 2, (this.south[1] + this.north[1]) / 2]; },
    bearing: 354.6,          // south tower -> north tower, degrees true
    halfLength: 983,         // tower 640 m from mid-span, anchorage 343 m beyond
};

export function makeGoldenGate(THREE) {
    const g = new THREE.Group();
    // International Orange, from the bridge district's paint spec (CMYK 0/69/100/6 = #F04A00). The often
    // quoted web value #C0362C renders brick red.
    const ORANGE = 0xf04a00;
    // PBR, lit by the sun and the sky (the page sets the scene's environment); finish is for the AR export
    const orange = new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.55, metalness: 0.1 }), concrete = new THREE.MeshStandardMaterial({ color: 0x9a9a92, roughness: 0.92 });
    orange.userData.finish = 'satin'; concrete.userData.finish = 'matte';
    const box = (w, h, d, [x, y, z], m = orange) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); return o; };
    const TOWER = 640, ANCHOR = 983, TOP = 227, DECK = 67, LEG = 16, CABLE = 14;
    for (const s of [-1, 1]) {
        const z = s * TOWER;
        box(56, 12, 40, [0, 6, z], concrete);                                   // pier
        for (const x of [-LEG, LEG]) box(9, TOP - 12, 14, [x, 12 + (TOP - 12) / 2, z]);   // legs
        for (const y of [50, 120, 160, 196, 222]) box(2 * LEG + 9, y === 222 ? 10 : 7, 10, [0, y, z]);   // portal struts
        box(30, DECK, 40, [0, DECK / 2, s * ANCHOR], concrete);                 // anchorage
    }
    box(27, 7.6, 2 * ANCHOR, [0, DECK, 0]);                                      // deck and stiffening truss
    // main cables: a parabola over the main span, a shallow sag down each side span to the anchorage
    const cableY = z => {
        const a = Math.abs(z);
        if (a <= TOWER) return DECK + 5 + (TOP - 7 - DECK - 5) * (a / TOWER) ** 2;
        const f = (a - TOWER) / (ANCHOR - TOWER);
        return (TOP - 7) + (DECK - (TOP - 7)) * f - 18 * Math.sin(Math.PI * f);
    };
    const hangers = [];
    for (const x of [-CABLE, CABLE]) {
        const pts = [];
        for (let z = -ANCHOR; z <= ANCHOR; z += 20) pts.push(new THREE.Vector3(x, cableY(z), z));
        g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 1.4, 6), orange));
        for (let z = -ANCHOR + 15; z < ANCHOR; z += 15) {
            if (Math.abs(Math.abs(z) - TOWER) < 8) continue;
            const y = cableY(z); if (y > DECK + 5) hangers.push(x, DECK + 3.8, z, x, y, z);
        }
    }
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hangers, 3));
    g.add(new THREE.LineSegments(hg, new THREE.LineBasicMaterial({ color: ORANGE })));
    return g;
}
