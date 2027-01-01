/**
 * The sky you see in the 3D replay (static/replay3d.html), and what the sea mirrors of it: a deep blue paling to the
 * horizon, the sun with its glare, and the race's own cloud over them, none on a clear day (the owner: "in SF the sky
 * sometimes is just blue gradient"). Colours: sky3d.js SKY. The look of the cloud is from the owner's photos: flat grey
 * bases, bright ragged edges, thin streaks higher up.
 *
 * The cloud is worked out once into a texture (every direction over the horizon), a strip a frame so nothing stalls,
 * and again only when the sun or the cover has moved; a frame then costs one lookup a pixel. The field is the same for
 * a race every time and does not drift. sky3d.js cloudAt is a coarser one, for the light on the boats alone.
 *
 * Scene axes: x east, y up, z south.
 */
export const DOME = { BASE: 1.0, DEPTH: 0.5, CELL: 0.62,   // the low cloud's base and thickness, km, and how close its heaps stand (1/km)
    POW: 1.6,                                              // the texture's rows gather toward the horizon
    HIGH: 0.5,                                             // the most the high thin cloud hides
    SEAM: [0.012, 0.09] };                                 // the lowest sky stays the map's own haze, blending in over this height (sine)

/** The noise level over which there is cloud, for a cover 0..1: fitted so the low cloud hides about that much of the
 * sky (tests/test_sky.mjs). Over 1: no cloud at all. */
export function cloudLevel(cover) { const c = Math.min(1, cover); return c < 0.03 ? 2 : 0.635 - 0.17 * c - 0.09 * c ** 6 + 0.03 * Math.max(0, 1 - c / 0.15); }

/** Where direction d ([x, y up, z]) is in the texture, [u, v] 0..1; the same as SKY_UV in GLSL. */
export function skyUv(d) {
    const el = Math.asin(Math.max(0, Math.min(1, d[1]))) / (Math.PI / 2);
    return [((Math.atan2(d[0], -d[2]) / (2 * Math.PI)) % 1 + 1) % 1, el ** (1 / DOME.POW)];
}
export const SKY_UV = `
vec2 skyUv(vec3 d) { return vec2(atan(d.x, -d.z) / 6.283185, pow(asin(clamp(d.y, 0.0, 1.0)) / 1.570796, ${(1 / DOME.POW).toFixed(5)})); }
`;
const f = v => v.toFixed(4);

// the noise the cloud is made of: a tile of random numbers, g the same as r moved by (37, 17), so that one look-up
// gives two layers of a 3D noise
export function dice(n = 256) {
    let s = 7; const r = new Uint8Array(n * n), out = new Uint8Array(n * n * 4);
    for (let i = 0; i < r.length; i++) r[i] = (s = (s * 16807) % 2147483647) % 256;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out.set([r[y * n + x], r[((y - 17 + n) % n) * n + (x - 37 + n) % n], 0, 255], (y * n + x) * 4);
    return out;
}

const BAKE = steps => `
varying vec2 vQ; uniform sampler2D uDice; uniform vec3 uSun; uniform float uLevel, uHigh, uCover; uniform vec2 uSeed;
float n3(vec3 x) {
    vec3 p = floor(x), q = fract(x); q = q * q * (3.0 - 2.0 * q);
    vec2 rg = textureLod(uDice, (p.xy + vec2(37.0, 17.0) * p.z + q.xy + 0.5) / 256.0, 0.0).yx;
    return mix(rg.x, rg.y, q.z);
}
float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n3(p); p = p.zxy * 2.03 + 11.7; a *= 0.5; } return s / 0.96875; }
// how thick the low cloud is at p (km; y over the sea): heaps with flat bases and ragged tops
float dens(vec3 p) {
    float h = (p.y - ${f(DOME.BASE)}) / ${f(DOME.DEPTH)}; if (h < 0.0 || h > 1.0) return 0.0;
    vec3 q = vec3(p.x + uSeed.x, p.y * 1.6, p.z + uSeed.y);
    float big = n3(vec3(q.xz * ${f(DOME.CELL)}, 3.7)) * 0.6 + n3(vec3(q.xz * ${f(DOME.CELL * 2.3)}, 9.1)) * 0.4;
    float n = 0.5 * big + 0.5 * fbm(q * 2.6);
    float shape = mix(1.0, 1.0 - 0.32 * h * h, 1.0 - 0.7 * uCover);                 // heaps narrow upward; a full cover is a lid
    return smoothstep(0.0, 0.16, n * shape - uLevel) * smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.75, h);
}
void main() {
    float el = pow(vQ.y, ${f(DOME.POW)}) * 1.570796, az = vQ.x * 6.283185;
    vec3 d = vec3(cos(el) * sin(az), sin(el), -cos(el) * cos(az));
    vec3 col = vec3(0.0); float through = 1.0;
    float day = smoothstep(-0.02, 0.35, uSun.y), cs = dot(d, uSun);
    vec3 sunC = mix(vec3(1.0, 0.72, 0.48), vec3(1.0, 0.97, 0.92), day), shade = mix(vec3(0.42, 0.45, 0.52), vec3(0.50, 0.55, 0.62), day);
    if (uLevel < 1.0 && d.y > 0.02) {
        // under a full cover the light comes through it: a pale grey, darker where it is thick
        float thick = fbm(vec3(d.xz / d.y * 0.9 + uSeed, 1.3)), under = mix(1.0, 1.72 - 0.75 * thick, uCover * uCover);
        float a = ${f(DOME.BASE)} / d.y, b = ${f(DOME.BASE + DOME.DEPTH)} / d.y, dt = (b - a) / ${steps}.0;
        float t = a + dt * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))));       // no layers show
        for (int i = 0; i < ${steps}; i++) {
            vec3 p = d * t; float r = dens(p);
            if (r > 0.01) {
                float o = 0.0; for (int j = 1; j <= 4; j++) o += dens(p + uSun * 0.07 * float(j));   // what stands between it and the sun
                float h = (p.y - ${f(DOME.BASE)}) / ${f(DOME.DEPTH)};
                float lit = exp(-o * 0.75) * (1.0 + 1.1 * pow(max(cs, 0.0), 12.0) * (1.0 - r));      // bright ragged edges round the sun
                vec3 c = shade * (0.80 + 0.45 * h) * under + sunC * 0.62 * lit * (1.0 - 0.45 * uCover);
                float k = 1.0 - exp(-r * min(dt, 0.09) * 26.0);
                col += through * k * c; through *= 1.0 - k;
                if (through < 0.02) break;
            }
            t += dt;
        }
    }
    // the high cloud: thin white streaks
    if (uHigh > 0.03 && d.y > 0.02) {
        vec2 p = d.xz / d.y * 0.55 + uSeed.yx; p = vec2(p.x * 0.8 + p.y * 0.6, -p.x * 0.6 + p.y * 0.8);
        float w = fbm(vec3(p * 0.7, 2.0)), n = fbm(vec3(p.x * 0.8 + w * 1.4, p.y * 3.4 + w * 2.0, 5.0));
        float k = smoothstep(0.66 - 0.34 * uHigh, 0.98 - 0.3 * uHigh, n + 0.25 * (w - 0.5)) * ${f(DOME.HIGH)};
        col += through * k * mix(vec3(0.93, 0.95, 0.98), sunC, 0.4); through *= 1.0 - k;
    }
    float far = smoothstep(0.02, 0.16, d.y);                      // far cloud melts into the haze
    gl_FragColor = vec4(min(col, 1.0), 1.0 - through) * far;      // sRGB, times how much it hides
}`;

// what lies in direction d, sRGB: used by the sky itself and by the sea's mirror (sea3d.js)
export const SKY_LIGHT = SKY_UV + `
uniform sampler2D uClouds; uniform vec3 uZenith, uHorizon;
vec4 cloudsAt(vec3 d, float lod) { return textureLod(uClouds, skyUv(d), lod); }
vec3 skyAt(vec3 d, float lod) {
    vec4 c = cloudsAt(d, lod);
    return mix(uHorizon, uZenith, pow(clamp(d.y, 0.0, 1.0), 0.6)) * (1.0 - c.a) + c.rgb;
}
`;

// the sky as you see it, the sun in it: the page's, and the Vision Pro app's (tools/bake_sky.mjs)
export const SKY_SEEN = SKY_LIGHT + `
uniform vec3 uSun; uniform float uSunK;
vec3 skySeen(vec3 d) {
    vec4 c = cloudsAt(d, 0.0); vec3 col = skyAt(d, 0.0);
    float cs = max(dot(d, uSun), 0.0), clear = (1.0 - c.a) * uSunK;
    col += vec3(1.0, 0.95, 0.86) * (0.20 * pow(cs, 14.0) * (1.0 - 0.8 * c.a) + 0.42 * pow(cs, 500.0) * (0.25 + 0.75 * clear)) * uSunK;   // the glare, wide and near
    return mix(col, vec3(1.0, 0.99, 0.95), smoothstep(0.99992, 0.99997, cs) * smoothstep(0.35, 0.85, clear));                          // the disc, half a degree wide and a bit
}
`;

/** lite: a phone's (half the size, fewer steps). */
export function makeSkyDome(THREE, { lite = false } = {}) {
    const W = lite ? 1536 : 3072, H = W / 4, STRIPS = lite ? 12 : 24;
    const target = () => { const t = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
        t.texture.wrapS = THREE.RepeatWrapping; t.scissorTest = true; return t; };
    const none = new THREE.DataTexture(new Uint8Array(4), 1, 1); none.needsUpdate = true;
    const uClouds = { value: none }, uZenith = { value: new THREE.Vector3() }, uHorizon = { value: new THREE.Vector3() };
    const noise = new THREE.DataTexture(dice(), 256, 256); noise.wrapS = noise.wrapT = THREE.RepeatWrapping; noise.magFilter = noise.minFilter = THREE.LinearFilter; noise.needsUpdate = true;
    const flat = { depthWrite: false, toneMapped: false }, cam = new THREE.Camera(), quad = new THREE.PlaneGeometry(2, 2);
    const bakeMat = new THREE.ShaderMaterial({ ...flat, depthTest: false, blending: THREE.NoBlending, fragmentShader: BAKE(lite ? 18 : 30),
        vertexShader: 'varying vec2 vQ; void main() { vQ = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        uniforms: { uDice: { value: noise }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uLevel: { value: 2 }, uHigh: { value: 0 }, uCover: { value: 0 }, uSeed: { value: new THREE.Vector2() } } });
    // the sky: at the far end of the depth, so land, sea and boats stay in front. aDir: the four corners' directions
    const geo = new THREE.PlaneGeometry(2, 2), dirs = new THREE.BufferAttribute(new Float32Array(12), 3); geo.setAttribute('aDir', dirs);
    const mat = new THREE.ShaderMaterial({ ...flat, transparent: true, depthFunc: THREE.LessEqualDepth,
        vertexShader: 'attribute vec3 aDir; varying vec3 vD; void main() { vD = aDir; gl_Position = vec4(position.xy, 1.0, 1.0); }',
        fragmentShader: `varying vec3 vD; ${SKY_SEEN}
            void main() {
                vec3 d = normalize(vD), col = skySeen(d);
                col += (fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) - 0.5) / 255.0;                                                    // no bands
                gl_FragColor = vec4(min(col, 1.0), smoothstep(${f(DOME.SEAM[0])}, ${f(DOME.SEAM[1])}, d.y));
            }`,
        uniforms: { uClouds, uZenith, uHorizon, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunK: { value: 1 } } });
    const mesh = (g, m) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; const s = new THREE.Scene(); s.add(o); return s; };
    const bakeScene = mesh(quad, bakeMat), scene = mesh(geo, mat);
    let shown = null, spare = null, strip = -1, want = null, made = null;
    const differs = (a, b) => !b || a.seed !== b.seed || Math.abs(a.low - b.low) > 0.04 || Math.abs(a.high - b.high) > 0.06 || a.sun.angleTo(b.sun) > 0.03;
    return {
        uClouds, uZenith, uHorizon, perRadian: W / (2 * Math.PI), get busy() { return strip >= 0; },
        /** sun: unit vector; low, high: cover 0..1 of the low cloud and of the thin cloud over it; seed: any number, the race's */
        set({ sun, low, high, seed, zenith, horizon, sunK }) {
            uZenith.value.set(...zenith); uHorizon.value.set(...horizon); mat.uniforms.uSun.value.copy(sun); mat.uniforms.uSunK.value = sunK;
            want = { sun: sun.clone(), low, high, seed };
        },
        /** one strip of a new cloud texture, if one is due. True while there is more to do. Changes the render target. */
        bake(renderer) {
            if (strip < 0) {
                if (!want || !differs(want, made)) return false;
                made = want; const u = bakeMat.uniforms, h = made.seed;
                u.uSun.value.copy(made.sun); u.uLevel.value = cloudLevel(made.low); u.uHigh.value = made.high; u.uCover.value = made.low; u.uSeed.value.set((h * 13.7) % 97, (h * 7.3) % 89);
                spare ??= target(); spare.texture.generateMipmaps = true; renderer.initRenderTarget(spare); strip = 0;
            }
            const h = H / STRIPS; spare.scissor.set(0, strip * h, W, h); spare.texture.generateMipmaps = strip === STRIPS - 1;
            renderer.setRenderTarget(spare); renderer.render(bakeScene, cam); renderer.setRenderTarget(null);
            if (++strip === STRIPS) { [shown, spare] = [spare, shown]; uClouds.value = shown.texture; strip = -1; }
            return strip >= 0 || differs(want, made);                 // the weather may have come in meanwhile
        },
        /** corners: the directions seen at the screen's corners, [top left, top right, bottom left, bottom right], each [x, y, z] */
        draw(renderer, corners) { dirs.array.set(corners.flat()); dirs.needsUpdate = true; renderer.render(scene, cam); },
    };
}

/** The directions seen at the screen's corners (see draw): inv, the inverse of the matrix from metres to clip space. */
export function screenCorners(THREE, inv) {
    const at = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(inv);
    return [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, y]) => at(x, y, 0.9).sub(at(x, y, -0.9)).normalize().toArray());
}
