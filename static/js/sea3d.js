/**
 * The sea around Typon and every boat's wake, for the 3D replay (static/replay3d.html).
 *
 * makeSea: a disc of water a few hundred metres across, centred on Typon and laid over the map's flat
 * water. Its surface moves: a handful of Gerstner wave trains running downwind (WAVES), longer and higher as
 * the true wind rises, sharp crests with white water where they fold from about 12 knots, white caps, the sky reflected more at grazing angles and
 * the sun's glint. The pattern is pinned to the world, so the boat sails through it, and the disc fades
 * into the map at its edge. Land higher than the water hides it, by the terrain's depth.
 * sea.userData.update(time, origin, twd, tws, view, amp): origin = Typon's position in metres east and
 * south of a fixed point, view = unit vector from the water toward the camera (x east, y up, z south), amp
 * 0..1 the waves' height (the page fades them out zoomed out). seaHeight gives the same sea's height at a
 * point, so the page lifts each boat (and its waterline cut) onto it.
 *
 * makeWake: one boat's foam trail, a ribbon along its own track behind it, widening and fading with age,
 * and a bow wave that grows with speed. wake.userData.update(pts, grow): pts = [x, z, speed kn] from the
 * stern aft, in metres relative to the boat (x east, z south).
 *
 * Units are metres, as in sailboat3d.js. Both are estimates for the picture: the waves come from Typon's
 * logged wind (the page averages it, replay3d.html seaWind), not from the logged pitch.
 */
import { SPRAY, sprayDrive, burstOf, puff, flyPuff, wetBurst, wetDry } from './spray.js';
// The wave trains, one table for the shader and for seaHeight (the boats ride the same sea): [heading off the
// wind (rad), length and height as fractions of the dominant wave's, phase]. Longer and higher as the wind rises.
export const WAVES = [[0, 1, 1, 0], [0.45, 0.73, 0.7, 1.7], [-0.5, 0.61, 0.6, 4.1], [0.2, 0.37, 0.35, 2.3],
    [-0.25, 0.29, 0.3, 5.2], [0.7, 0.21, 0.2, 0.9], [-0.8, 0.17, 0.18, 3.8]];
const G = 9.81;
// The short ripples over the waves (the sun's sparkle), in every direction: [x, z] whole waves across a 40 m tile
// (x east, z south), so the Vision app's normal map (RaceScene.waveNormals) tiles without a seam; 5 m down to 1.4 m,
// with lengths and directions that never line up, so no grid shows. Height a = RIPPLE_STEEP x length, by the wind.
export const RIPPLE_TILE = 40, RIPPLE_STEEP = 0.011;
export const RIPPLES = [[7, 3, 0.6], [-5, 8, 3.3], [11, -4, 1.9], [-9, -7, 4.6], [13, 6, 2.2], [4, -14, 5.7], [-16, 5, 0.4],
    [17, 11, 3.9], [-6, 19, 1.1], [22, -9, 2.8], [-25, -3, 5.1], [8, 27, 0.9]];
// the dominant wave from the true wind: ~7 m long and 0.13 m high (crest to mean) in 10 kn, 12 m and 0.18 m in 20
export const seaState = tws => { const f = Math.min(1.2, Math.max(0.15, (tws ?? 8) / 20)); return { L: 3 + 9 * f, A: 0.05 + 0.13 * f }; };
// How far the sea is raised over the map's flat water, so its deepest trough stays above it (the map's depth
// would cut holes in it there); the boats are raised as much, by seaHeight
export const seaLift = (tws, amp = 1) => seaState(tws).A * WAVES.reduce((s, w) => s + w[2], 0) * amp;
// The sea's height, metres, at x east and z south (the sea's own metres, as uOrigin), time t (s), the waves
// running downwind (twd, degrees from); amp scales it as the page fades the waves out zoomed out.
export function seaHeight(x, z, t, twd, tws, amp = 1) {
    const { L, A } = seaState(tws), dir = ((twd ?? 240) + 180) * Math.PI / 180;
    let h = 0;
    for (const [off, lk, ak, ph] of WAVES) {
        const k = 2 * Math.PI / (L * lk), a = dir + off;
        h += A * ak * Math.sin(k * (Math.sin(a) * x - Math.cos(a) * z) - Math.sqrt(G * k) * t + ph);
    }
    return h * amp + seaLift(tws, amp);
}
// White water: where the surface bunches at a crest (the Gerstner fold, jac < J0, all foam by J1) from TWS
// knots (full over SPAN more, at most MAX), broken into streaks; and white caps on the highest crests (h over
// CAP0..CAP1 of CAP_H times the wave height) from CAP_TWS. One table for the page's shader and the Vision app.
export const FOAM = { J0: 0.82, J1: 0.55, TWS: 12, SPAN: 10, MAX: 0.85, STREAK: 0.45, CAP0: 0.75, CAP1: 1.0, CAP_H: 2.2, CAP_TWS: 13, CAP_SPAN: 9, CAP_MAX: 0.8, WHITE: 0.95 };
const sstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// how much foam (0...1, before the page's uAmp) at x east, z south: jac the surface's fold there (seaFold), h the
// height of the waves at full size over the mean (seaHeight less seaLift)
export function seaFoam(jac, h, x, z, tws) {
    const F = FOAM, A = seaState(tws).A, w = tws ?? 8;
    const streak = 0.5 + (Math.sin((x * 1.7 + z * 2.3) * 1.3 + h * 9) + Math.sin((-x * 2.1 + z * 1.1) * 0.9) + Math.sin((x * 0.6 - z * 2.4) * 1.1)) / 6;   // summed, not multiplied: no boxes
    const foam = sstep(F.J0, F.J1, jac) * clamp((w - F.TWS) / F.SPAN, 0, F.MAX) * (1 - F.STREAK + F.STREAK * streak);
    return Math.max(foam, sstep(F.CAP0, F.CAP1, h / (A * F.CAP_H)) * clamp((w - F.CAP_TWS) / F.CAP_SPAN, 0, F.CAP_MAX));
}
// Drifting foam: the streaks and patches old white water leaves on the sea, lying along the wind. Unlike the waves
// they stay with the water (drifting downwind at DRIFT of the wind's speed, the wind drift), so the boat sails past
// them at her own speed: the cue that she is moving at 1x, when every wave runs at about her speed (the owner,
// 2026-12-21: "at 1x the boat looks like it's standing still"). From TWS knots, more over SPAN, at most MAX white.
// Sums of sines only (as seaFoam's streaks), so the Vision app's copy can agree to the digit. One table for both.
export const DRIFT_FOAM = { TWS: 6, SPAN: 14, MAX: 0.75, DRIFT: 0.03, S0: 0.55, S1: 0.75, P0: 0.3, P1: 0.6, L0: 0.35, L1: 0.6, EVOLVE: 0.01 };
export function seaDrift(x, z, t, twd, tws) {
    const F = DRIFT_FOAM, w = tws ?? 8, dir = ((twd ?? 240) + 180) * Math.PI / 180, dx = Math.sin(dir), dz = -Math.cos(dir);
    const amt = clamp((w - F.TWS) / F.SPAN, 0, 1) * F.MAX;
    if (!(amt > 0)) return 0;
    const v = F.DRIFT * w * 0.5144 * t, al = (x * dx + z * dz) - v, ac = -x * dz + z * dx;   // along and across the wind, in the water's frame
    const st = 0.5 + (Math.sin(ac * 0.93 + al * 0.11) + Math.sin(ac * 1.71 - al * 0.07 + 2.1) + Math.sin(ac * 0.47 + al * 0.05 + 4.3)) / 6;   // long thin streaks
    const ev = F.EVOLVE * t, pa = 0.5 + (Math.sin(al * 0.061 + ac * 0.037 + ev) + Math.sin(-al * 0.043 + ac * 0.071 + 1.3 - ev) + Math.sin(al * 0.029 - ac * 0.053 + 3.7 + 0.7 * ev)) / 6;   // in patches that form and fade
    const la = 0.5 + (Math.sin(al * 0.83 + ac * 2.9) + Math.sin(-al * 1.37 + ac * 1.9 + 1.1) + Math.sin(al * 0.51 - ac * 3.7 + 2.3)) / 6;   // broken into lace, a metre or two
    return amt * sstep(F.S0, F.S1, st) * sstep(F.P0, F.P1, pa) * sstep(F.L0, F.L1, la);
}
// the surface's fold (the vertex shader's jac): 1 flat, under 1 where the Gerstner waves bunch it at a crest
export function seaFold(x, z, t, twd, tws, amp = 1) {
    const { L, A } = seaState(tws), dir = ((twd ?? 240) + 180) * Math.PI / 180;
    let jac = 1;
    for (const [off, lk, ak, ph] of WAVES) {
        const k = 2 * Math.PI / (L * lk), a = dir + off;
        const q = Math.min(0.6 / (k * A * ak * WAVES.length), 1.5) * A * ak * amp;
        jac -= q * k * Math.sin(k * (Math.sin(a) * x - Math.cos(a) * z) - Math.sqrt(G * k) * t + ph);
    }
    return jac;
}
const g3 = v => v.toFixed(3);
const WAVE_GLSL = `
uniform vec4 uWaves[${WAVES.length}];
uniform float uTime, uWind, uDir, uL, uA, uAmp;
const float G = 9.81;
`;
// The surface moves: Gerstner waves, sharp crests and broad troughs (each point also runs a little toward the
// crests), fading out toward the disc's edge and when the map is zoomed out (uAmp)
const VERT = WAVE_GLSL + `
varying vec2 vW; varying float vR, vJ;
uniform vec2 uOrigin; uniform float uRadius;
void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xz + uOrigin; vR = length(position.xz) / uRadius;
    float fade = uAmp * (1.0 - smoothstep(0.35, 0.8, vR));
    vec3 d3 = vec3(0.0); float jac = 1.0;
    for (int i = 0; i < ${WAVES.length}; i++) {
        vec4 wv = uWaves[i];
        vec2 d = vec2(sin(uDir + wv.x), -cos(uDir + wv.x));
        float k = 6.2832 / (uL * wv.y), amp = uA * wv.z * fade, a = k * dot(d, vW) - sqrt(G * k) * uTime + wv.w;
        float q = min(0.6 / (k * uA * wv.z * ${WAVES.length}.0), 1.5) * amp;   // how far it runs toward the crest
        d3 += vec3(q * d.x * cos(a), amp * sin(a), q * d.y * cos(a));
        jac -= q * k * sin(a);                                  // < 1 where the surface bunches: the crests
    }
    vJ = jac;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + d3, 1.0);
}`;
const FRAG = WAVE_GLSL + `
varying vec2 vW; varying float vR, vJ;
uniform vec3 uView, uSun;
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
    float tws = uWind, f = clamp(tws / 20.0, 0.15, 1.2);
    vec2 s = vec2(0.0); float h = 0.0;
    for (int i = 0; i < ${WAVES.length}; i++) wave(vW, uDir + uWaves[i].x, uL * uWaves[i].y, uA * uWaves[i].z, uWaves[i].w, s, h);
    vec2 s2 = vec2(0.0); float h2 = 0.0;                          // short ripples, for sparkle (RIPPLES)
${RIPPLES.map(([x, z, ph]) => { const len = RIPPLE_TILE / Math.hypot(x, z);
    return `    wave(vW, ${g3(Math.atan2(x, -z))}, ${g3(len)}, ${g3(RIPPLE_STEEP * len)} * f, ${g3(ph)}, s2, h2);`; }).join('\n')}
    vec3 n = normalize(vec3(-(s.x + s2.x), 1.0, -(s.y + s2.y)));
    vec3 v = normalize(uView);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 deep = vec3(0.08, 0.22, 0.30), shallow = vec3(0.12, 0.35, 0.39), sky = vec3(0.70, 0.80, 0.90);
    // light through the thin crests (a greener blue), the troughs darker
    vec3 body = mix(deep, shallow, clamp(h / (uA * 2.0) * 0.5 + 0.35, 0.0, 1.0));
    vec3 col = mix(body, sky, clamp(fres * 0.9, 0.0, 0.75));
    float spec = pow(max(dot(reflect(-v, n), normalize(uSun)), 0.0), 180.0);
    col += vec3(1.0, 0.97, 0.9) * spec * 1.4;
    // white water where the surface bunches at a crest (the Gerstner fold), from about 12 knots, broken up
    float streak = 0.5 + (sin(dot(vW, vec2(1.7, 2.3)) * 1.3 + h * 9.0) + sin(dot(vW, vec2(-2.1, 1.1)) * 0.9) + sin(dot(vW, vec2(0.6, -2.4)) * 1.1)) / 6.0;
    float foam = smoothstep(${g3(FOAM.J0)}, ${g3(FOAM.J1)}, vJ) * clamp((tws - ${g3(FOAM.TWS)}) / ${g3(FOAM.SPAN)}, 0.0, ${g3(FOAM.MAX)}) * (${g3(1 - FOAM.STREAK)} + ${g3(FOAM.STREAK)} * streak);
    foam = max(foam, smoothstep(${g3(FOAM.CAP0)}, ${g3(FOAM.CAP1)}, h / (uA * ${g3(FOAM.CAP_H)})) * clamp((tws - ${g3(FOAM.CAP_TWS)}) / ${g3(FOAM.CAP_SPAN)}, 0.0, ${g3(FOAM.CAP_MAX)}));   // white caps (FOAM, seaFoam)
    {   // drifting foam with the water, along the wind (DRIFT_FOAM, seaDrift): fine, so it fades out zoomed out
        vec2 dw = vec2(sin(uDir), -cos(uDir));
        float al = dot(vW, dw) - ${g3(DRIFT_FOAM.DRIFT)} * tws * 0.5144 * uTime, ac = -vW.x * dw.y + vW.y * dw.x;
        float st = 0.5 + (sin(ac * 0.93 + al * 0.11) + sin(ac * 1.71 - al * 0.07 + 2.1) + sin(ac * 0.47 + al * 0.05 + 4.3)) / 6.0;
        float ev = ${g3(DRIFT_FOAM.EVOLVE)} * uTime;
        float pa = 0.5 + (sin(al * 0.061 + ac * 0.037 + ev) + sin(-al * 0.043 + ac * 0.071 + 1.3 - ev) + sin(al * 0.029 - ac * 0.053 + 3.7 + 0.7 * ev)) / 6.0;
        float drift = clamp((tws - ${g3(DRIFT_FOAM.TWS)}) / ${g3(DRIFT_FOAM.SPAN)}, 0.0, 1.0) * ${g3(DRIFT_FOAM.MAX)}
            * smoothstep(${g3(DRIFT_FOAM.S0)}, ${g3(DRIFT_FOAM.S1)}, st) * smoothstep(${g3(DRIFT_FOAM.P0)}, ${g3(DRIFT_FOAM.P1)}, pa);
        float la = 0.5 + (sin(al * 0.83 + ac * 2.9) + sin(-al * 1.37 + ac * 1.9 + 1.1) + sin(al * 0.51 - ac * 3.7 + 2.3)) / 6.0;
        drift *= mix(1.0, smoothstep(${g3(DRIFT_FOAM.L0)}, ${g3(DRIFT_FOAM.L1)}, la), 1.0 - smoothstep(0.15, 0.5, px));   // the lace, where it can be seen
        foam = max(foam, drift * (1.0 - smoothstep(0.4, 1.5, px)));
    }
    col = mix(col, vec3(${g3(FOAM.WHITE)}), foam * uAmp);
    gl_FragColor = vec4(col, 0.92 * (1.0 - smoothstep(0.55, 1.0, vR)) * (1.0 - smoothstep(0.3, 1.2, px)));   // gone when zoomed out
}`;

// a disc of rings, close together near Typon and spreading out to the edge, so the waves are smooth where you look
function discGeometry(THREE, radius, rings = 140, segs = 160) {
    const pos = [0, 0, 0], idx = [];
    for (let i = 1; i <= rings; i++) {
        const r = radius * (i / rings) ** 1.8;
        for (let j = 0; j < segs; j++) { const a = 2 * Math.PI * j / segs; pos.push(r * Math.cos(a), 0, r * Math.sin(a)); }
    }
    for (let j = 0; j < segs; j++) idx.push(0, 1 + (j + 1) % segs, 1 + j);
    for (let i = 1; i < rings; i++) for (let j = 0; j < segs; j++) {
        const a = 1 + (i - 1) * segs + j, b = 1 + (i - 1) * segs + (j + 1) % segs, c = a + segs, d = b + segs;
        idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return g;
}

export function makeSea(THREE, { radius = 350 } = {}) {
    const geo = discGeometry(THREE, radius);
    const mat = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        uniforms: { uOrigin: { value: new THREE.Vector2() }, uRadius: { value: radius }, uTime: { value: 0 }, uWind: { value: 10 },
            uDir: { value: 0 }, uView: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Vector3(-0.4, 0.8, -0.3) },
            uWaves: { value: WAVES.map(w => new THREE.Vector4(...w)) }, uL: { value: 7 }, uA: { value: 0.1 }, uAmp: { value: 1 } },
    });
    const sea = new THREE.Mesh(geo, mat);
    sea.frustumCulled = false;
    sea.position.y = 0.02;
    sea.userData.update = (time, [ox, oz], twd, tws, view, amp = 1) => {
        const u = mat.uniforms, { L, A } = seaState(tws);
        u.uTime.value = time; u.uOrigin.value.set(ox, oz);
        u.uWind.value = tws ?? 8; u.uL.value = L; u.uA.value = A; u.uAmp.value = amp;
        u.uDir.value = ((twd ?? 240) + 180) * Math.PI / 180;    // waves run downwind
        sea.position.y = 0.02 + seaLift(tws, amp);
        u.uView.value.copy(view);
    };
    sea.userData.setSun = dir => mat.uniforms.uSun.value.copy(dir);   // the glint follows the sun (replay3d.html sunAt)
    return sea;
}

export const WET_DECK_HEEL = 22;   // heeled past this (degrees), water comes aboard and her teak gets wet (the owner)

// the spray flipbook (tools/spray_flipbook.py, rendered in Blender): loaded once, shared by every boat's spray;
// none outside a browser, and if it is missing the puffs stay soft discs
let atlasP;
function sprayAtlas(THREE) {
    if (atlasP !== undefined || typeof document === 'undefined') return atlasP;
    return (atlasP = new THREE.TextureLoader().loadAsync(new URL('../textures/spray_atlas.png', import.meta.url).href)
        .then(t => { t.colorSpace = THREE.SRGBColorSpace; return t; }));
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
    // the bow wave: a thin band of foam either side of the stem, in the boat's frame (set by the page), white
    // along the hull and fading out to the water outboard and aft (a solid sheet read as a white wedge from
    // above). The leeward one longer and whiter the more she heels, the windward one less: her lee rail is in it
    const bow = new THREE.Group(); g.add(bow);
    const bowMats = [1, -1].map(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { uOp: { value: 0 } },
        vertexShader: 'attribute float a; varying float vA; void main() { vA = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uOp; varying float vA; void main() { gl_FragColor = vec4(0.97, 0.98, 1.0, uOp * vA * vA); }' }));
    const bands = [1, -1].map((sx, i) => {
        const w = new THREE.BufferGeometry();       // stem, then pairs along the hull (inner) and outboard (outer)
        w.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.04, -7.1, sx * 0.55, 0.04, -5.3, sx * 0.35, 0.04, -5.6,
            sx * 1.5, 0.04, -3.0, sx * 1.0, 0.04, -3.6, sx * 2.0, 0.04, -1.0], 3));
        w.setAttribute('a', new THREE.Float32BufferAttribute([1, 0, 0.9, 0, 0.55, 0], 1));
        w.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]);
        const m = new THREE.Mesh(w, bowMats[i]); m.position.z = -7.1; w.translate(0, 0, 7.1);   // scales from the stem
        bow.add(m); return m;
    });
    g.userData.bow = bow;
    // spray: puffs of mist thrown up and out from the stem, torn aft and downwind by the wind she feels, falling
    // and spreading as they go (a pool of N, flown here on the CPU in real time). A steady few at speed in a
    // breeze; bursts when a wave rises fast against the bow (tick's impact), mostly to leeward
    const N = 600, P = new Float32Array(N * 3), V = new Float32Array(N * 3), age = new Float32Array(N).fill(1), life = new Float32Array(N).fill(1),
        size = new Float32Array(N), cen = new Float32Array(N * 4 * 3), alp = new Float32Array(N * 4), siz = new Float32Array(N * 4), fr = new Float32Array(N * 4),
        corner = new Float32Array(N * 4 * 2), seed = new Float32Array(N * 4), six = [];
    for (let i = 0; i < N; i++) {
        const r = Math.random();
        for (let k = 0; k < 4; k++) { corner.set([[-1, -1], [1, -1], [-1, 1], [1, 1]][k], (i * 4 + k) * 2); seed[i * 4 + k] = r; }
        six.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(cen, 3)); sg.setAttribute('a', new THREE.BufferAttribute(alp, 1));
    sg.setAttribute('s', new THREE.BufferAttribute(siz, 1)); sg.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
    sg.setAttribute('seed', new THREE.BufferAttribute(seed, 1)); sg.setAttribute('fr', new THREE.BufferAttribute(fr, 1)); sg.setIndex(six);
    const sprayMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
        uniforms: { uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uAtlas: { value: null }, uFlip: { value: 0 } },
        vertexShader: `attribute vec2 corner; attribute float a, s, seed, fr; uniform vec3 uRight, uUp; varying float vA; varying vec2 vC; varying float vS, vF;
            void main() {
                vA = a; vC = corner; vS = seed; vF = fr;
                vec3 p = position + (uRight * corner.x + uUp * corner.y) * s;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
            }`,
        // a soft, uneven puff: a few lumps of mist, not a disc
        // with the flipbook (tools/spray_flipbook.py), each puff plays its 64 frames over its life, mirrored for
        // half of them; without it, a soft lumpy disc
        fragmentShader: `varying float vA; varying vec2 vC; varying float vS, vF; uniform sampler2D uAtlas; uniform float uFlip;
            void main() {
                if (vA <= 0.0) discard;
                if (uFlip > 0.5) {
                    float i = min(floor(vF * 64.0), 63.0);
                    vec2 q = vC * 0.5 + 0.5; if (vS > 0.5) q.x = 1.0 - q.x;
                    vec4 c = texture2D(uAtlas, vec2((mod(i, 8.0) + q.x) / 8.0, 1.0 - (floor(i / 8.0) + 1.0 - q.y) / 8.0));
                    gl_FragColor = vec4(c.rgb * vec3(0.97, 0.98, 1.0), c.a * vA); return;
                }
                float r = dot(vC, vC); if (r > 1.0) discard;
                float n = 0.55 + 0.45 * sin(vC.x * 3.5 + vS * 40.0) * sin(vC.y * 3.0 - vS * 23.0);
                gl_FragColor = vec4(vec3(0.97, 0.98, 1.0) * (0.86 + 0.14 * n), vA * pow(1.0 - r, 1.3) * n);   // lumps a little shaded, so it reads on a white hull
            }`,
    });
    const spray = new THREE.Mesh(sg, sprayMat); spray.frustumCulled = false; bow.add(spray);
    sprayAtlas(THREE)?.then(t => { sprayMat.uniforms.uAtlas.value = t; sprayMat.uniforms.uFlip.value = 1; }, () => {});
    const Y = new THREE.Vector3(0, 1, 0);
    let kn = 0, wind = 10, twa = 0, heel = 0, zoomed = false, steady = 0, burst = 0, next = 0, bandsOn = false;
    // how wet she is, 0..1 (typon3d.js setTyponWet): [port, stbd] her bows from the spray (spray.js, shared with
    // the Vision app), then, on this page only, her teak, which takes water only heeled past WET_DECK_HEEL (the
    // owner): [port, stbd] forward where spray comes aboard, [port, stbd] along the lee rail where the sea washes
    // over it; then [port, stbd] the lower half of her topsides, wet and beaded while she sails (the owner)
    const wet = g.userData.wet = [0, 0, 0, 0, 0, 0, 0, 0];
    // n puffs, k = how hard (0..1), lee = the leeward side (+1 starboard). Upwind the windward bow takes the
    // seas and the wind carries it back over the deck; reaching, it is thrown off to leeward
    const emit = (n, k, to) => {                         // n puffs (spray.js puff), into the free slots of the pool
        for (let m = 0; m < n; m++) {
            let i = -1; for (let q = 0; q < N; q++) { const j = (next + q) % N; if (age[j] >= life[j]) { i = j; break; } }
            if (i < 0) return; next = (i + 1) % N;
            const f = puff(k, to, kn, Math.random);
            P.set(f.p, i * 3); V.set(f.v, i * 3); age[i] = 0; life[i] = f.life; size[i] = f.size;
        }
    };
    // tick(time s, view, dt s, slam): view = unit vector toward the camera, x east, y up, z south (the puffs
    // face it); slam = how fast the water rises at the bow against the hull, over its recent typical rise
    g.userData.tick = (time, view, dt = 0, slam = 0) => {
        const v = view.clone().applyAxisAngle(Y, -bow.rotation.y), r = Y.clone().cross(v).normalize();
        sprayMat.uniforms.uRight.value.copy(r); sprayMat.uniforms.uUp.value.copy(v.clone().cross(r).normalize());
        if (!(dt > 0)) return;
        const d = sprayDrive(kn, wind, twa, slam), { ax, az, go } = d;
        if (!zoomed) {
            steady += dt * d.steady;                          // a fine steady spray at speed in a breeze
            if (d.hit > 0 && burst <= 0) {
                const { k, n } = burstOf(d.hit);
                emit(n, k, d.to); burst = SPRAY.COOLDOWN; wetBurst(wet, d.to, k);
                if (Math.abs(heel) > WET_DECK_HEEL) { const s = (d.to || 1) > 0 ? 3 : 2; wet[s] = Math.min(1, wet[s] + 0.5 * k + 0.2); }   // over the bow onto the teak
            }
            burst -= dt;
            const n = Math.floor(steady); steady -= n; if (n) emit(n, 0.3 * d.blow, d.to);
        }
        wetDry(wet, dt);
        // heeled past it, her lee rail is in the water: the more, the faster the side deck wets
        if (Math.abs(heel) > WET_DECK_HEEL && kn > 2) { const s = heel > 0 ? 5 : 4; wet[s] = Math.min(1, wet[s] + dt * 0.4 * Math.min(1, (Math.abs(heel) - WET_DECK_HEEL) / 6)); }
        for (let s = 2; s < 6; s++) wet[s] *= Math.exp(-dt / 35);   // the teak dries slower than paint
        {   // her topsides: wet in seconds once she moves, drying over a minute or so once she stops
            const way = Math.min(1, Math.max(0, (kn - 1) / 4)), h = Math.min(1, Math.abs(heel) / 25), leeS = heel > 0 ? 7 : 6;
            for (const s of [6, 7]) {
                const want = way * (s === leeS ? 0.75 + 0.25 * h : 0.75 - 0.35 * h);
                wet[s] += (want - wet[s]) * (1 - Math.exp(-dt / (want > wet[s] ? 3 : 70)));
            }
        }
        let live = false;
        for (let i = 0; i < N; i++) {
            if (age[i] >= life[i]) { alp[i * 4] = alp[i * 4 + 1] = alp[i * 4 + 2] = alp[i * 4 + 3] = 0; continue; }
            live = true; age[i] += dt;
            const o = i * 3;
            if (!flyPuff(P.subarray(o, o + 3), V.subarray(o, o + 3), dt, ax, az)) age[i] = life[i];   // back in the sea
            // the flipbook swells and fades by itself: its quad a steady size; the disc grows and fades here
            const f = Math.min(1, age[i] / life[i]), flip = sprayMat.uniforms.uFlip.value > 0.5;
            const al = flip ? Math.min(1, age[i] * 12) : 0.8 * (1 - f) * Math.sqrt(1 - f) * Math.min(1, age[i] * 12), sz = size[i] * (flip ? 4 + 1.5 * f : 1 + 4.5 * f);
            for (let k = 0; k < 4; k++) { cen.set(P.subarray(o, o + 3), (i * 4 + k) * 3); alp[i * 4 + k] = al; siz[i * 4 + k] = sz; fr[i * 4 + k] = f; }
        }
        spray.visible = live; bow.visible = bandsOn || live;
        sg.attributes.position.needsUpdate = sg.attributes.a.needsUpdate = sg.attributes.s.needsUpdate = sg.attributes.fr.needsUpdate = true;
        for (const m of bowMats) m.uniforms.uOp.value = Math.max(m.userData.base || 0, m.uniforms.uOp.value - dt * 0.6);
        if (slam > 1.6 && !zoomed) for (const m of bowMats) m.uniforms.uOp.value = Math.min(0.9, m.uniforms.uOp.value + (slam - 1.6) * go * dt * 3);
    };
    g.userData.update = (pts, grow = 1, hdg = 0, tws = null, angle = 0, hl = 0) => {
        bow.rotation.y = -hdg * Math.PI / 180; bow.scale.set(grow, 1, grow);
        kn = pts.length ? pts[0][2] : 0; wind = tws ?? 10; twa = angle; heel = hl; zoomed = grow >= 1.5;
        const op = Math.min(0.7, Math.max(0, (kn - 2) / 7)), h = Math.min(1, Math.abs(heel) / 25);
        const leeSide = Math.sin(twa * Math.PI / 180) > 0 ? -1 : 1;   // wind from starboard: port is lee
        [1, -1].forEach((sx, i) => {
            const lee = sx === leeSide, m = bowMats[i];
            m.userData.base = op * (lee ? 1 + 0.4 * h : 1 - 0.5 * h);
            m.uniforms.uOp.value = Math.max(m.uniforms.uOp.value, m.userData.base);
            bands[i].scale.set(1, 1, lee ? 1 + 0.3 * h : 1 - 0.3 * h);
        });
        bandsOn = op > 0.01; bow.visible = bandsOn || spray.visible;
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

