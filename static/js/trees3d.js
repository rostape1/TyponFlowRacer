/**
 * The trees along the shore and the measured roof heights, for the 3D replay (static/replay3d.html). Where each tree
 * stands, how tall and how wide it is, and how high each roof is come from the public laser surveys of the USGS: San
 * Francisco 2023; Marin, Angel Island and the coast 2010 (tools/make_trees.py, static/land/<x>_<y>.bin, one a zoom 14
 * tile). Made up: the kind of tree (a guess from the crown's shape), its outline's lumps and its shade of green.
 *
 * Smooth playback comes before trees: they are solid outlines facing the camera (no see-through pixels, which are what
 * a phone's GPU pays for), fewer the farther off, and `pacer` lets them in by steps only while the frames stay quick.
 * Pure but for treeMesh and treeMaterial (THREE passed in): it runs in the worker and in node (tests/test_trees.mjs).
 */
const HEAD = 8, ROOF = 6, TREE = 6;

/** One tile's file: { roofs: [[u, v, metres]...], trees: n, at(i): [u, v, height, crown radius, conifer] }, u and v 0..1 across. */
export function readShore(buf) {
    const d = new DataView(buf), nr = d.getUint32(0, true), nt = d.getUint32(4, true), t0 = HEAD + nr * ROOF;
    if (buf.byteLength !== t0 + nt * TREE) throw new Error('shore file: ' + buf.byteLength + ' bytes for ' + nr + ' roofs and ' + nt + ' trees');
    const roofs = []; for (let i = 0; i < nr; i++) { const o = HEAD + i * ROOF; roofs.push([d.getUint16(o, true) / 65536, d.getUint16(o + 2, true) / 65536, d.getUint16(o + 4, true) / 10]); }
    return { roofs, trees: nt, at(i) { const o = t0 + i * TREE, r = d.getUint8(o + 5); return [d.getUint16(o, true) / 65536, d.getUint16(o + 2, true) / 65536, d.getUint8(o + 4) / 3, (r & 127) / 8, r > 127]; } };
}

/** The buildings with their measured heights, found by their middle (within `near` of a tile, about 2 m: the map is
 *  redrawn every week, so a building may move a little or be new, and then keeps the map's own height). */
export function measured(buildings, roofs, near = 0.001) {
    const cells = new Map(), key = (i, j) => i * 100003 + j;
    for (const r of roofs) { const k = key(Math.floor(r[0] / near), Math.floor(r[1] / near)); cells.get(k)?.push(r) ?? cells.set(k, [r]); }
    let n = 0;
    const out = buildings.map(b => {
        const u = b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length, v = b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length;
        let best = null, bd = near; const i = Math.floor(u / near), j = Math.floor(v / near);
        for (let a = i - 1; a <= i + 1; a++) for (let c = j - 1; c <= j + 1; c++) for (const r of cells.get(key(a, c)) ?? []) { const d = Math.hypot(r[0] - u, r[1] - v); if (d < bd) { bd = d; best = r; } }
        if (!best || b.base > 0) return b;
        n++; return { ...b, h: best[2] };
    });
    return { buildings: out, n };
}

/** One tile's trees for the GPU: { at: xyz of each foot (metres from the tile's corner), size: height, crown radius (minus = conifer) }. */
export function treeArrays(shore, metres, groundAt) {
    const at = new Float32Array(shore.trees * 3), size = new Float32Array(shore.trees * 2);
    for (let i = 0; i < shore.trees; i++) { const [u, v, h, r, fir] = shore.at(i); at.set([u * metres, groundAt(u, v), v * metres], i * 3); size.set([h, fir ? -r : r], i * 2); }
    return { at, size };
}

export const TREES_FAR = 7000, TREES_MOST = 30000;
/** How many of each tile's trees to draw: tiles = [{ n, d }] (d metres from the camera to the tile's nearest point),
 *  q 0..1 from the pacer. The files hold the trees that show most first. Never more than TREES_MOST * q in all. */
export function share(tiles, q) {
    const want = tiles.map(({ n, d }) => d > TREES_FAR ? 0 : n * Math.min(1, 1400 / Math.max(d, 1)) ** 0.8), sum = want.reduce((a, b) => a + b, 0), k = Math.min(1, TREES_MOST * q / Math.max(sum, 1));
    return want.map(w => q > 0 ? Math.floor(w * k) : 0);
}

/**
 * Lets the trees in only while playback stays smooth. Fed each frame's length (ms) and whether the scene is settled
 * (nothing still loading); .q is the share of the trees to draw. First the frames without trees are timed; then the
 * trees come in by steps, each kept only if the usual frame is no longer than before by more than a tenth, or still
 * 60 a second. Later, slower frames take them out again by a step, for good: better no trees than a tree that stutters.
 */
export const STEPS = [0, 0.25, 0.5, 1];
export function pacer(size = 45) {
    let win = [], base = null, top = STEPS.length - 1, slow = 0;
    const p = { q: 0, step: 0, base: null, last: null, frame(ms, settled) {
        if (!settled || ms > 400) return p.q;                    // loading, or back from a hidden tab: says nothing about the trees
        win.push(ms); if (win.length < size) return p.q;
        const mid = win.sort((a, b) => a - b)[size >> 1], late = win[Math.floor(size * 0.9)]; win = []; p.last = mid;
        if (base == null) { base = { mid, late }; p.base = mid; if (mid > 45) top = 0; }        // too slow already: none at all
        const ok = mid <= Math.max(17.5, base.mid * 1.1) && late <= Math.max(21, base.late * 1.25);
        if (ok) { slow = 0; if (p.step < top) p.step++; }
        else if (p.step && ++slow > 1) { p.step--; top = p.step; slow = 0; }                    // twice running, so one hiccup does not count
        p.q = STEPS[p.step]; return p.q;
    } };
    return p;
}

/** The crown's outline as one fan of nine triangles, x -1..1 across and y 0..1 up: each point is x, y of a round crown and x, y of a conifer. */
export function outlines() {
    const round = [[0.1, -0.12], [0.62, 0.22], [1.02, 0.5], [0.84, 0.82], [0.3, 1], [-0.34, 0.97], [-0.88, 0.8], [-1, 0.46], [-0.6, 0.2], [-0.1, -0.12]];
    const fir = [[0.12, -0.12], [0.95, 0.12], [0.58, 0.42], [0.36, 0.72], [0.06, 1], [-0.06, 1], [-0.38, 0.7], [-0.6, 0.4], [-0.95, 0.14], [-0.12, -0.12]];
    const pos = [0, 0.55, 0, 0.4], idx = []; round.forEach((p, i) => { pos.push(...p, ...fir[i]); if (i) idx.push(0, i, i + 1); });
    return { pos: new Float32Array(pos), idx: new Uint16Array(idx) };
}

/** The map's fog for the shader: where it starts and ends (the map's own units along the view) and how much of it shows at this pitch. */
export const fogOf = ({ cameraToCenterDistance: near, farZ: far, pitch }) => near > 0 && far > near ? [near, far, Math.max(0, Math.min(1, (pitch - 60) / 10))] : [0, 1, 0];

export function treeMesh(THREE, mat, { at, size }, metres) {
    const o = outlines(), g = new THREE.InstancedBufferGeometry();
    g.setAttribute('aShape', new THREE.BufferAttribute(o.pos, 4)); g.setIndex(new THREE.BufferAttribute(o.idx, 1));
    g.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 3)); g.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 2));
    let hi = 0; for (let i = 1; i < at.length; i += 3) hi = Math.max(hi, at[i]);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(metres / 2, hi / 2, metres / 2), Math.hypot(metres * 0.72, hi / 2 + 60));   // so a tile out of view costs nothing
    g.instanceCount = 0; return new THREE.Mesh(g, mat);
}

/** Sun and sky on a round crown, darker below, lumps from its place, and the buildings' haze. */
export function treeMaterial(THREE) {
    return new THREE.ShaderMaterial({ side: THREE.DoubleSide,
        uniforms: { uSun: { value: new THREE.Vector3(-0.4, 0.8, -0.3) }, uSunK: { value: 1 }, uEye: { value: new THREE.Vector3() }, uHorizon: { value: new THREE.Color(0xa9c6e4) }, uWide: { value: 1 }, uFog: { value: new THREE.Vector3() }, uFogC: { value: new THREE.Color(0xe6eefa) } },
        vertexShader: `attribute vec4 aShape; attribute vec3 aAt; attribute vec2 aSize; uniform vec3 uEye, uSun, uHorizon, uFog, uFogC; uniform float uWide, uSunK; varying vec3 vC; varying vec2 vP; varying float vSeed;
void main() {
    float fir = step(aSize.y, 0.0), seed = fract(sin(dot(aAt.xz, vec2(12.9898, 78.233))) * 43758.5453);
    vec2 shape = mix(aShape.xy, aShape.zw, fir);
    vec3 to = uEye - aAt; float far = length(to), flat_ = max(length(to.xz), 0.01), down = clamp(to.y / far, 0.0, 1.0);
    vec3 right = vec3(-to.z, 0.0, to.x) / flat_, back = vec3(to.x, 0.0, to.z) / flat_, up = normalize(vec3(0.0, 1.0, 0.0) - back * down * 0.8);
    float r = min(abs(aSize.y) * uWide, aSize.x * 0.65), lean = seed * 2.0 - 1.0, x = shape.x * (seed > 0.5 ? 1.0 : -1.0) * (1.0 + 0.16 * sin(shape.y * 9.0 + seed * 40.0));
    vec3 p = aAt + right * x * r + up * shape.y * aSize.x + right * lean * 0.05 * aSize.x * shape.y;
    vec3 n = normalize(right * shape.x * 0.8 + up * (shape.y * 1.7 - 0.75) + back * 0.7);
    float sun = max(dot(n, normalize(uSun)), 0.0) * uSunK;
    vec3 leaf = mix(mix(vec3(0.048, 0.098, 0.018), vec3(0.108, 0.142, 0.030), seed), mix(vec3(0.026, 0.060, 0.020), vec3(0.046, 0.082, 0.028), seed), fir);
    vec3 c = leaf * mix(0.55, 1.15, smoothstep(0.0, 0.75, shape.y)) * (vec3(0.62, 0.70, 0.78) + vec3(1.5, 1.38, 1.12) * sun);
    c = mix(c, uHorizon, 0.38 * (1.0 - exp(-far / 9000.0))); vP = vec2(x * r, shape.y * aSize.x); vSeed = seed;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    // the map's own fog, as its terrain shader draws it (fog-ground-blend 0.99): else far trees stand sharp on a hill it has faded
    float z = gl_Position.w, deep = uFog.y * (z - uFog.x) / max((uFog.y - uFog.x) * z, 1.0), mist = clamp((deep - 0.99) / 0.01, 0.0, 1.0);
    vC = mix(c, uFogC, mist * mist * uFog.z);
}`,
        fragmentShader: `varying vec3 vC; varying vec2 vP; varying float vSeed;
void main() {
    vec2 q = vP * 1.3 + vSeed * 50.0; float w = max(fwidth(q.x), fwidth(q.y));
    float lump = (sin(q.x + 1.7 * sin(q.y * 0.9)) * sin(q.y * 1.2 + 1.3 * sin(q.x * 0.8))) * (1.0 - smoothstep(0.8, 2.4, w));   // leaves in clumps, gone before they could flicker
    gl_FragColor = vec4(pow(clamp(vC * (1.0 + 0.35 * lump), 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}` });
}
