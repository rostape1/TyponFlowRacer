/**
 * The boats' reflection in the sea, for the 3D replay (static/replay3d.html): each frame Typon and the boats near the
 * camera are drawn once more, turned over in the waterline, into a small picture that sea3d.js's shader looks up along
 * each wavelet's own reflected ray, so the chop breaks it up.
 *
 * Turning a picture over turns its triangles inside out; this one is turned over left to right as well, which puts
 * them right again, and the sea reads it from the other side (u -> 1 - u).
 */
export const MIRROR = { MOST: 4, REACH: 220 };     // so many boats at most, this near the camera (m; more when they are drawn larger)

export function makeMirror(THREE, { lite = false } = {}) {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: false }), share = lite ? 0.33 : 0.5;
    const over = new THREE.Matrix4(), view = new THREE.Matrix4(), size = new THREE.Vector2(), cam = new THREE.Camera(), clear = new THREE.Color();
    const uniforms = { uMirror: { value: rt.texture }, uMirrorOn: { value: 0 }, uMirrorView: { value: new THREE.Matrix4() },
        uBoats: { value: Array.from({ length: MIRROR.MOST }, () => new THREE.Vector4()) }, uBoatN: { value: 0 } };
    return {
        uniforms,
        /**
         * list: the boats, Typon first, each { scene, model, sun, heave, view: the matrix from its metres to clip space,
         * at: [east, south] of Typon, m, hdg: degrees, size: how much larger than life it is drawn }.
         * seaView: the matrix the sea is drawn with. plane: the clipping plane that cuts at the waterline.
         */
        draw(renderer, list, seaView, plane) {
            uniforms.uMirrorOn.value = list.length ? 1 : 0; uniforms.uBoatN.value = list.length;
            if (!list.length) return;
            const gl = renderer.getContext(), w = Math.max(4, Math.round(gl.drawingBufferWidth * share)), h = Math.max(4, Math.round(gl.drawingBufferHeight * share));
            if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
            uniforms.uMirrorView.value.copy(seaView);
            const was = renderer.getClearColor(clear).clone(), alpha = renderer.getClearAlpha(), auto = renderer.shadowMap.autoUpdate;
            renderer.shadowMap.autoUpdate = false;                       // the last frame's shadows do
            renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
            renderer.clippingPlanes = [plane];
            try {
                list.forEach((b, i) => {
                    uniforms.uBoats.value[i].set(b.at[0], b.at[1], b.hdg * Math.PI / 180, b.size);
                    plane.constant = 0.02 - b.heave;
                    over.set(1, 0, 0, 0, 0, -1, 0, 2 * b.heave, 0, 0, 1, 0, 0, 0, 0, 1);
                    cam.projectionMatrix.copy(view.makeScale(-1, 1, 1)).multiply(b.view).multiply(over);
                    const off = b.scene.children.filter(c => c.visible && c !== b.model && !c.isLight);   // the hull, rig and crew only
                    for (const c of off) c.visible = false;
                    renderer.render(b.scene, cam);
                    for (const c of off) c.visible = true;
                });
            } finally {
                renderer.clippingPlanes = []; renderer.setRenderTarget(null); renderer.setClearColor(was, alpha); renderer.shadowMap.autoUpdate = auto;
            }
        },
    };
}

/** The sea shader's side: mirrored(p, r, sig, col) lays the boats over the sky col mirrored at point p (metres) along
 * ray r, blurred by sig, the slopes too small to see; hullShade(p), 0..1, the sky the nearest hull hides from the water. */
export const MIRROR_GLSL = `
uniform sampler2D uMirror; uniform float uMirrorOn; uniform mat4 uMirrorView; uniform vec4 uBoats[${MIRROR.MOST}]; uniform int uBoatN;
vec4 mirrorAlong(vec3 p, vec3 m) {
    vec4 q = uMirrorView * vec4(p + m, 1.0); if (q.w <= 0.0) return vec4(0.0);
    vec2 u = q.xy / q.w * 0.5 + 0.5; if (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) return vec4(0.0);
    return texture2D(uMirror, vec2(1.0 - u.x, u.y));
}
vec3 mirrored(vec3 p, vec3 r, float sig, vec3 col) {
    if (uMirrorOn < 0.5) return col;
    float d = 1e4; for (int i = 0; i < ${MIRROR.MOST}; i++) if (i < uBoatN) d = min(d, length(p.xz - uBoats[i].xy));
    if (d > 90.0 * uBoats[0].w) return col;
    // how far the ray runs to the boat: as far over the water as she is
    float run = clamp(d, 0.6, 45.0 * uBoats[0].w) / max(length(r.xz), 0.35); vec4 a = vec4(0.0);
    for (int i = -2; i <= 2; i++) {                       // the unseen wavelets tip the ray mostly up and down
        vec3 k = normalize(vec3(r.x, -max(r.y, 0.02) - float(i) * sig * 0.9, r.z)) * run;
        a += mirrorAlong(p, k) * (i == 0 ? 0.3 : (i == 1 || i == -1) ? 0.22 : 0.13);
    }
    return col * (1.0 - min(a.a, 1.0)) + min(a.rgb, 1.0);
}
float hullShade(vec3 p) {
    float s = 0.0;
    for (int i = 0; i < ${MIRROR.MOST}; i++) if (i < uBoatN) {
        vec2 q = (p.xz - uBoats[i].xy) / uBoats[i].w; float c = cos(uBoats[i].z), n = sin(uBoats[i].z);
        vec2 b = vec2(abs(q.x * c + q.y * n), q.x * n - q.y * c);        // to the side, ahead
        float out_ = length(max(b - vec2(1.5 * (1.0 - smoothstep(-2.0, 6.5, b.y) * 0.9), 0.0), 0.0) * vec2(1.0, 0.0) + vec2(0.0, max(abs(b.y) - 6.0, 0.0)));
        s = max(s, exp(-out_ / 0.9));
    }
    return s * uMirrorOn;
}
`;
