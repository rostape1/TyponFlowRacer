/**
 * The sea around Typon and every boat's wake, for the 3D replay (static/replay3d.html).
 *
 * makeSea: a disc of water a few hundred metres across, centred on Typon and laid over the map's flat
 * water. Its waves are drawn in the fragment shader (the surface itself stays flat, so the map's depth
 * still hides the boats' underbodies): a handful of wave trains running downwind, longer and steeper as
 * the true wind rises, white crests from about 14 knots, the sky reflected more at grazing angles and
 * the sun's glint. The pattern is pinned to the world, so the boat sails through it, and the disc fades
 * into the map at its edge. Land higher than the water hides it, by the terrain's depth.
 * sea.userData.update(time, origin, twd, tws, view): origin = Typon's position in metres east and
 * south of a fixed point, view = unit vector from the water toward the camera (x east, y up, z south).
 *
 * makeWake: one boat's foam trail, a ribbon along its own track behind it, widening and fading with age,
 * and a bow wave that grows with speed. wake.userData.update(pts, grow): pts = [x, z, speed kn] from the
 * stern aft, in metres relative to the boat (x east, z south).
 *
 * Units are metres, as in sailboat3d.js. Both are estimates for the picture: no wave data is logged.
 */
const VERT = `
varying vec2 vW; varying float vR;
uniform vec2 uOrigin; uniform float uRadius;
void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xz + uOrigin; vR = length(position.xz) / uRadius;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAG = `
varying vec2 vW; varying float vR;
uniform float uTime, uWind, uDir; uniform vec3 uView, uSun;
const float G = 9.81;
float px;   // metres per pixel here: a wave shorter than a few pixels would alias into moire, so it fades
// one wave train: adds its slope to s and its height to h
void wave(vec2 p, float ang, float len, float amp, float ph, inout vec2 s, inout float h) {
    amp *= 1.0 - smoothstep(len * 0.08, len * 0.3, px);
    vec2 d = vec2(sin(ang), -cos(ang));                 // heading ang (radians, from north), x east, z south
    float k = 6.2832 / len, w = sqrt(G * k), a = k * dot(d, p) - w * uTime + ph;
    h += amp * sin(a); s += amp * k * cos(a) * d;
}
void main() {
    px = length(fwidth(vW));
    float tws = uWind, f = clamp(tws / 20.0, 0.15, 1.2);          // sea state from the wind, roughly
    vec2 s = vec2(0.0); float h = 0.0;
    float L = 3.0 + 9.0 * f, A = 0.04 + 0.11 * f;                // dominant wave: ~6 m long in 10 kn
    wave(vW, uDir,         L,        A,        0.0, s, h);
    wave(vW, uDir + 0.45,  L * 0.73, A * 0.7,  1.7, s, h);
    wave(vW, uDir - 0.5,   L * 0.61, A * 0.6,  4.1, s, h);
    wave(vW, uDir + 0.2,   L * 0.37, A * 0.35, 2.3, s, h);
    wave(vW, uDir - 0.25,  L * 0.29, A * 0.3,  5.2, s, h);
    wave(vW, uDir + 0.7,   L * 0.21, A * 0.2,  0.9, s, h);
    wave(vW, uDir - 0.8,   L * 0.17, A * 0.18, 3.8, s, h);
    vec2 s2 = vec2(0.0); float h2 = 0.0;                          // short ripples, for sparkle
    wave(vW, uDir + 0.9,   1.1, 0.012 * f, 0.6, s2, h2);
    wave(vW, uDir - 1.1,   0.8, 0.010 * f, 3.3, s2, h2);
    vec3 n = normalize(vec3(-(s.x + s2.x), 1.0, -(s.y + s2.y)));
    vec3 v = normalize(uView);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 deep = vec3(0.17, 0.34, 0.42), sky = vec3(0.70, 0.80, 0.90);
    vec3 col = mix(deep, sky, clamp(fres * 0.9, 0.0, 0.75));
    float spec = pow(max(dot(reflect(-v, n), normalize(uSun)), 0.0), 180.0);
    col += vec3(1.0, 0.97, 0.9) * spec * 1.4;
    float foam = smoothstep(0.75, 1.0, h / (A * 2.2)) * clamp((tws - 13.0) / 9.0, 0.0, 0.8);   // white caps
    col = mix(col, vec3(0.95), foam);
    gl_FragColor = vec4(col, 0.92 * (1.0 - smoothstep(0.55, 1.0, vR)) * (1.0 - smoothstep(0.3, 1.2, px)));   // gone when zoomed out
}`;

export function makeSea(THREE, { radius = 350 } = {}) {
    const geo = new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        uniforms: { uOrigin: { value: new THREE.Vector2() }, uRadius: { value: radius }, uTime: { value: 0 }, uWind: { value: 10 },
            uDir: { value: 0 }, uView: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Vector3(-0.4, 0.8, -0.3) } },
    });
    const sea = new THREE.Mesh(geo, mat);
    sea.position.y = 0.02;
    sea.userData.update = (time, [ox, oz], twd, tws, view) => {
        const u = mat.uniforms;
        u.uTime.value = time; u.uOrigin.value.set(ox, oz);
        u.uWind.value = tws ?? 8;
        u.uDir.value = ((twd ?? 240) + 180) * Math.PI / 180;    // waves run downwind
        u.uView.value.copy(view);
    };
    sea.userData.setSun = dir => mat.uniforms.uSun.value.copy(dir);   // the glint follows the sun (replay3d.html sunAt)
    return sea;
}

// one boat's wake: a foam ribbon behind the stern along its track, and a bow wave on each side
export function makeWake(THREE, { n = 40 } = {}) {
    const g = new THREE.Group();
    const pos = new Float32Array((n + 1) * 2 * 3), alpha = new Float32Array((n + 1) * 2), ix = [];
    for (let i = 0; i < n; i++) { const a = 2 * i; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('a', new THREE.BufferAttribute(alpha, 1));
    geo.setAttribute('u', new THREE.BufferAttribute(new Float32Array((n + 1) * 2).map((_, i) => i % 2 ? 1 : -1), 1));   // across the wake
    geo.setIndex(ix);
    const foam = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
        vertexShader: 'attribute float a, u; varying float vA, vU; void main() { vA = a; vU = u; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying float vA, vU; void main() { gl_FragColor = vec4(0.97, 0.98, 1.0, vA * (1.0 - vU * vU)); }'   // soft edges,
    });
    const ribbon = new THREE.Mesh(geo, foam);
    ribbon.frustumCulled = false;
    g.add(ribbon);
    // the bow wave: a thin white wedge either side of the stem, in the boat's frame (set by the page)
    const bow = new THREE.Group(); g.add(bow);
    const bowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    for (const sx of [1, -1]) {
        const w = new THREE.BufferGeometry();
        w.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.04, -7.0, sx * 0.9, 0.04, -5.2, sx * 0.25, 0.04, -5.0, sx * 2.6, 0.04, -1.5], 3));
        w.setIndex([0, 1, 2, 2, 1, 3]);
        bow.add(new THREE.Mesh(w, bowMat));
    }
    g.userData.bow = bow;
    g.userData.update = (pts, grow = 1, hdg = 0) => {
        bow.rotation.y = -hdg * Math.PI / 180; bow.scale.set(grow, 1, grow);
        const v = pts.length ? pts[0][2] : 0;
        bowMat.opacity = Math.min(0.75, Math.max(0, (v - 2) / 7));
        bow.visible = bowMat.opacity > 0.01;
        ribbon.visible = pts.length > 1;
        if (!ribbon.visible) return;
        let age = 0;
        for (let i = 0; i <= n; i++) {
            const k = Math.min(i, pts.length - 1), [x, z, spd] = pts[k];
            const [x2, z2] = pts[Math.min(k + 1, pts.length - 1)], [x0, z0] = pts[Math.max(k - 1, 0)];
            let dx = x2 - x0, dz = z2 - z0; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
            if (i > 0 && k === i) age += Math.hypot(x - pts[k - 1][0], z - pts[k - 1][1]);
            const half = (1.1 + 0.025 * age) * Math.sqrt(grow), strength = Math.min(1, Math.max(0, (spd - 1.5) / 6));
            const a = i > k ? 0 : 0.4 * strength * Math.exp(-age / 70) * Math.min(1, i / 2 + 0.3);
            pos.set([x - dz * half, 0.05, z + dx * half, x + dz * half, 0.05, z - dx * half], i * 6);
            alpha[2 * i] = alpha[2 * i + 1] = a;
        }
        geo.attributes.position.needsUpdate = true; geo.attributes.a.needsUpdate = true;
    };
    return g;
}

// the race tracks again, on top of the sea (the map draws its own under it): ribbons along [x, z] points in
// metres (x east, z south), one colour per run, half a pixel-width wide (setHalf, in metres per that width),
// fading out at the sea's edge so the map's lines take over there
export function makeTrackRibbons(THREE, runs, { radius = 350 } = {}) {
    const g = new THREE.Group(), mats = [];
    for (const { pts, color, px } of runs) {
        if (pts.length < 2) continue;
        const pos = [], nrm = [], side = [], ix = [];
        pts.forEach(([x, z], i) => {
            const [xa, za] = pts[Math.max(0, i - 1)], [xb, zb] = pts[Math.min(pts.length - 1, i + 1)];
            const d = Math.hypot(xb - xa, zb - za) || 1, nx = -(zb - za) / d, nz = (xb - xa) / d;
            for (const s of [-1, 1]) { pos.push(x, 0.06, z); nrm.push(nx, nz); side.push(s); }
            if (i) { const a = 2 * (i - 1); ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('nrm', new THREE.Float32BufferAttribute(nrm, 2));
        geo.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
        geo.setIndex(ix);
        const mat = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, side: THREE.DoubleSide,
            polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
            uniforms: { uHalf: { value: 1 }, uColor: { value: new THREE.Color(color) }, uRadius: { value: radius } },
            vertexShader: `attribute vec2 nrm; attribute float side; uniform float uHalf; varying float vD;
                void main() { vec3 p = position + vec3(nrm.x, 0.0, nrm.y) * side * uHalf;
                    vec4 w = modelMatrix * vec4(p, 1.0); vD = length(w.xz);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
            fragmentShader: `uniform vec3 uColor; uniform float uRadius; varying float vD;
                void main() { gl_FragColor = vec4(uColor, 0.85 * (1.0 - smoothstep(uRadius * 0.6, uRadius * 0.95, vD))); }`,
        });
        mat.userData.px = px; mats.push(mat);
        const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; g.add(m);
    }
    g.userData.setHalf = mpp => { for (const m of mats) m.uniforms.uHalf.value = m.userData.px / 2 * mpp; };
    return g;
}

