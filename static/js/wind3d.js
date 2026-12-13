/**
 * The true wind around Typon in the 3D replay (static/replay3d.html): thin arrows drifting downwind
 * through the air around the boat. They are 1-pixel lines, so even one passing the camera never hides
 * anything, and they keep clear of the boat itself and fade in and out at the edges.
 *
 * Units are metres, as in sailboat3d.js. Put the group in the boat's scene (not in the boat model, which
 * heels): wind.update(dt, twd, tws, grow) each frame, with twd the direction the wind blows FROM.
 */
// Arrow colour by true wind speed (knots), blended between these stops: light air pale blue, through
// navy, to dark red in 20 knots and over. Dark enough to show against the pale sky and the water.
export const WIND_COLOURS = [[0, 0x6fa3d6], [8, 0x2f6db5], [13, 0x1b2f6b], [17, 0x6a2c8a], [21, 0xa31d1d]];
export function windColour(THREE, tws) {
    const s = WIND_COLOURS, i = s.findIndex(([k]) => k > tws);
    if (i === 0) return new THREE.Color(s[0][1]);
    if (i < 0) return new THREE.Color(s.at(-1)[1]);
    const [k0, c0] = s[i - 1], [k1, c1] = s[i];
    return new THREE.Color(c0).lerp(new THREE.Color(c1), (tws - k0) / (k1 - k0));
}

export function makeWind(THREE, { count = 44, radius = 90, low = 3, high = 30, clear = 20, speedUp = 2 } = {}) {
    const g = new THREE.Group();
    // one arrow, 1 m long, pointing along -z: a shaft whose tail fades out, and two short head strokes.
    // White here; the material colours it by wind strength (WIND_COLOURS).
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, -0.5, 0, 0, -0.5, 0, 0, -1,
        0, 0, -1, 0.12, 0, -0.82, 0, 0, -1, -0.12, 0, -0.82], 3));
    const C = [1, 1, 1];
    geo.setAttribute('color', new THREE.Float32BufferAttribute([0, 0.5, 0.75, 1, 0.75, 1, 1, 1].flatMap(a => [...C, a]), 4));
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;   // repeatable, so every visit looks the same
    const arrows = Array.from({ length: count }, () => {
        const m = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false });
        const o = new THREE.LineSegments(geo, m);
        g.add(o);
        return { o, u: (rnd() * 2 - 1) * radius, v: (rnd() * 2 - 1) * radius, y: low + rnd() * (high - low), k: 0.8 + rnd() * 0.4 };
    });
    const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    g.userData.update = (dt, twd, tws, grow = 1) => {
        g.visible = twd != null && tws != null && tws > 0.5;
        if (!g.visible) return;
        g.scale.setScalar(grow);
        g.rotation.y = -(twd + 180) * Math.PI / 180;            // local -z is downwind
        const col = windColour(THREE, tws);
        const speed = tws * 0.5144 * speedUp, len = 6 + tws * 0.8;   // 15 m at 11 kn
        for (const a of arrows) {
            a.u += speed * a.k * dt;
            if (a.u > radius) { a.u -= 2 * radius; a.v = (rnd() * 2 - 1) * radius; a.y = low + rnd() * (high - low); }
            a.o.position.set(a.v, a.y, -a.u);
            a.o.scale.setScalar(len * a.k);
            const r = Math.hypot(a.u, a.v);
            a.o.material.color.copy(col);
            a.o.material.opacity = 0.7 * Math.sin(Math.PI * (a.u + radius) / (2 * radius))   // fade in upwind, out downwind
                * smooth(clear, clear * 1.6, r) * (1 - smooth(radius * 0.8, radius, r));   // clear of the boat, soft edge
        }
    };
    return g;
}
