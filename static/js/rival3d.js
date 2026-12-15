/**
 * The rivals in the 3D replay, from ready-made models (static/models/*.glb) instead of the Swan: each rival
 * is drawn with the model closest to its class (RIVAL_MODEL), scaled to its own length (RIVAL_LOA), in its
 * colours, with the replay's trim, a kite and its name in white on a black main and on the hull.
 * Same interface as makeSailboat in sailboat3d.js: x = starboard, y = up from the waterline, bow toward -z,
 * rotation order 'YXZ', userData.setSails(boomDeg, jibDeg, spinLead), plus userData.loa.
 * The models' own frame: bow toward +z, port at +x, keel bottom at y = 0; sails built with their belly to
 * port (+x), except the J/105's asymmetric kite, built flying to starboard (-x).
 * The page only: the AR export (tools/export_ar.mjs) still builds the rivals from makeSailboat.
 */
import { makeSailboat, lettering, surface } from './sailboat3d.js';

// overall length (m) by rival name, upper case, from the boat's class (tools/race_review.py CERTS):
// Wowla J/100 10.0 m, Frequent Flyer Farr 30 9.43 m. A rival not listed is drawn 10 m long.
export const RIVAL_LOA = { 'WOWLA': 10.0, 'FREQUENT FLYER': 9.43 };
// the model per rival: the J/105 for the J/100 (the same builder, a little bigger), the generic one otherwise
export const RIVAL_MODEL = { 'WOWLA': 'j105' };

// role(node, material): what a part is. hull and stripe take the rival's colours; main and boom swing on
// the gooseneck; jib pivots on its luff; kite is the model's own spinnaker (else makeSailboat's is used).
// wl: the waterline (top of the antifouling / bottom of the boot stripe). name: where the hull name goes.
const MODELS = {
    // "Sailboat" by vinish.dev, https://vinish.dev/free-3d-models/, CC BY 4.0 (credited on the map)
    generic: {
        url: 'models/sailboat.glb', loa: 8.45, wl: 1.86, name: { y: 2.0, z: -0.4, h: 0.12 },
        role: (node, mat) => node === 'Boom' ? (mat === 'Sailcloth' ? 'main' : 'boom') : mat === 'Sailcloth' ? 'jib'
            : mat === 'Gelcoat_White' ? 'hull' : mat === 'Gelcoat_Navy' ? 'stripe' : mat === 'Aluminium' && node === 'Sailboat' ? 'mast' : 'fixed',
        roof: c => c[1] > 2.45 && Math.abs(c[0]) < 1.0 && c[2] < 1.5,   // the coachroof is in the hull's material: keep it white
        colours: { Antifouling: [0x161c2a, 'matte'], Antifouling_Black: [0x161c2a, 'matte'], Deck: [0xeeece6, 'satin'],
            Teak: [0x8f8371, 'wood'], Stainless: [0xb8c0c8, 'metal'], Aluminium: [0xc9ced3, 'metal'], Dark_Metal: [0x26303d, 'satin'],
            Black_Plastic: [0x26303d, 'satin'], Windscreen: [0x6a8aa0, 'glass', 0.5], Glass_Dark: [0x1b2430, 'glass'],
            Lamp_Red: [0xff2a1a, 'satin'], Lamp_Green: [0x1aff40, 'satin'], Lamp_White: [0xfff0c0, 'satin'] },
    },
    // a J/105 built from its published dimensions (supplied by the owner); 10.52 m, asymmetric kite on a sprit
    j105: {
        url: 'models/j105.glb', loa: 10.52, wl: 2.02, name: { y: 2.45, z: -0.6, h: 0.16 },
        role: node => ({ Mainsail: 'main', Boom: 'boom', Jib: 'jib', Spinnaker: 'kite', Hull: 'hull', BootStripe: 'stripe', Mast: 'mast' })[node] || 'fixed',
        colours: { deck_grey: [0xc9cbcc, 'satin'], cabin_white: [0xeeece6, 'gloss'], window_dark: [0x1b2430, 'glass'],
            keel_grey: [0x161c2a, 'matte'], lead_grey: [0x161c2a, 'matte'], aluminium: [0xc9ced3, 'metal'],
            rigging_dark: [0x3a4048, 'metal'], hardware_dark: [0x26303d, 'satin'] },
    },
};

// a glTF binary, read just far enough for these models and Typon's body (static/models/typon.glb): triangle
// meshes; float positions and normals; COLOR_0 as floats or normalised unsigned bytes/shorts (RGB kept);
// 16- or 32-bit indices; nested nodes with full translation/rotation/scale, applied; materials by name with
// their base colour, roughness and metalness. No textures. anchors: every node with no mesh, at its world
// position (the Blender body's attachment points are empty nodes).
export function parseGlbScene(buf) {
    const dv = new DataView(buf), jl = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
    const READ = { 5126: [4, o => dv.getFloat32(o, true), 1], 5121: [1, o => dv.getUint8(o), 255], 5123: [2, o => dv.getUint16(o, true), 65535], 5125: [4, o => dv.getUint32(o, true), 4294967295] };
    const acc = (i, keep) => {
        const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], m = keep || n;
        const [size, get, max] = READ[a.componentType], norm = a.normalized ? max : 1;
        const C = a.componentType === 5126 || a.normalized ? Float32Array : a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : Uint8Array;
        const stride = v.byteStride || n * size, base = bin + (v.byteOffset || 0) + (a.byteOffset || 0), out = new C(a.count * m);
        for (let k = 0; k < a.count; k++) for (let c = 0; c < m; c++) out[k * m + c] = get(base + k * stride + c * size) / norm;
        return out;
    };
    // column-major 4x4, as glTF stores it
    const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
    const local = nd => {
        if (nd.matrix) return nd.matrix.slice();
        const [x, y, z, w] = nd.rotation || [0, 0, 0, 1], [sx, sy, sz] = nd.scale || [1, 1, 1], [tx, ty, tz] = nd.translation || [0, 0, 0];
        return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
            2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
            2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
    };
    const world = new Array(json.nodes.length);
    const isChild = new Set(json.nodes.flatMap(nd => nd.children || []));
    const walk = (i, parent) => { world[i] = mul(parent, local(json.nodes[i])); for (const c of json.nodes[i].children || []) walk(c, world[i]); };
    json.nodes.forEach((_, i) => { if (!isChild.has(i)) walk(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); });
    const point = (M, p) => { for (let i = 0; i < p.length; i += 3) { const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
        for (let r = 0; r < 3; r++) p[i + r] = M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r]; } };
    const normal = (M, p) => {                      // by the inverse transpose of the upper 3x3, then unit length
        const [a, b, c, d, e, f, g, h, k] = [M[0], M[4], M[8], M[1], M[5], M[9], M[2], M[6], M[10]];   // row-major a b c / d e f / g h k
        const N = [e * k - f * h, f * g - d * k, d * h - e * g, c * h - b * k, a * k - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d];   // cofactors, rows
        for (let i = 0; i < p.length; i += 3) { const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
            const nx = N[0] * x + N[1] * y + N[2] * z, ny = N[3] * x + N[4] * y + N[5] * z, nz = N[6] * x + N[7] * y + N[8] * z, l = Math.hypot(nx, ny, nz) || 1;
            p[i] = nx / l; p[i + 1] = ny / l; p[i + 2] = nz / l; }
    };
    const parts = [], anchors = {}, materials = {};
    json.nodes.forEach((nd, i) => {
        const M = world[i];
        if (nd.mesh == null) { anchors[nd.name] = [M[12], M[13], M[14]]; return; }
        for (const p of json.meshes[nd.mesh].primitives) {
            const pos = acc(p.attributes.POSITION); point(M, pos);
            const part = { node: nd.name, material: json.materials[p.material].name, pos, idx: acc(p.indices), matrix: M };
            if (p.attributes.NORMAL != null) { part.nrm = acc(p.attributes.NORMAL); normal(M, part.nrm); }
            if (p.attributes.COLOR_0 != null) part.col = acc(p.attributes.COLOR_0, 3);
            parts.push(part);
        }
    });
    for (const m of json.materials || []) {
        const pbr = m.pbrMetallicRoughness || {};
        materials[m.name] = { color: (pbr.baseColorFactor || [1, 1, 1, 1]).slice(0, 3), roughness: pbr.roughnessFactor ?? 1, metalness: pbr.metallicFactor ?? 1 };
    }
    return { parts, anchors, materials };
}
// the rivals' reader: the parts only, in the shape they have always had
export const parseGlb = buf => parseGlbScene(buf).parts.map(({ node, material, pos, idx }) => ({ node, material, pos, idx }));
const loaded = {};
export const rivalModelFor = name => RIVAL_MODEL[name.toUpperCase()] || 'generic';
export const loadRivalModel = key => loaded[key] ??= fetch(MODELS[key].url)
    .then(r => { if (!r.ok) throw new Error(MODELS[key].url + ': HTTP ' + r.status); return r.arrayBuffer(); }).then(parseGlb);

// x of a surface at (y, z): the 4 nearest of its vertices (on one side, x >= 0) in y-z, inverse-distance weighted
const surfaceX = (pos, y, z) => {
    const near = [];
    for (let i = 0; i < pos.length; i += 3) {
        if (pos[i] < -1e-4) continue;
        const d = Math.hypot(pos[i + 1] - y, pos[i + 2] - z);
        if (near.length < 4 || d < near[3][0]) { near.push([d, pos[i]]); near.sort((a, b) => a[0] - b[0]); near.length = Math.min(near.length, 4); }
    }
    let w = 0, x = 0;
    for (const [d, px] of near) { const k = 1 / (d + 1e-3); w += k; x += k * px; }
    return x / w;
};
const vertsOf = parts => { const all = []; for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) all.push([p.pos[i], p.pos[i + 1], p.pos[i + 2]]); return all; };

export function makeRival(THREE, parts, key, { name, hull, stripe, kite }) {
    const spec = MODELS[key], DEG = Math.PI / 180, label = name.toUpperCase(), s = (RIVAL_LOA[label] || 10) / spec.loa;
    const M = (c, finish, o = 1) => surface(THREE, c, finish, { opacity: o });
    const hullM = M(hull, 'gloss'), stripeM = M(stripe, 'gloss'), roofM = M(0xeeece6, 'satin'), black = M(0x17181c, 'cloth', 0.96),
        white = M(0xffffff, 'cloth'), cloth = M(0xf7f4ea, 'cloth', 0.93), kiteM = M(kite[0], 'cloth'), other = {};
    const matFor = mat => other[mat] ??= M(...(spec.colours[mat] || [0x808890, 'satin']));
    const geo = (pos, idx) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (idx) g.setIndex(new THREE.BufferAttribute(idx, 1));
        g.computeVertexNormals(); return g;
    };
    const quadMesh = (qs, xOf, m) => {                       // [y, z] quads laid on a surface: xOf(y, z) -> x
        const p = [];
        for (const [a, b, c, d] of qs) for (const [y, z] of [a, b, c, c, b, d]) p.push(xOf(y, z), y, z);
        return new THREE.Mesh(geo(new Float32Array(p)), m);
    };
    const by = {}; for (const p of parts) (by[spec.role(p.node, p.material)] ??= []).push(p);

    const g = new THREE.Group(), body = new THREE.Group();
    body.rotation.y = Math.PI; body.scale.setScalar(s); body.position.y = -spec.wl * s; g.add(body);
    // hull and stripes in the rival's colours (a coachroof in the hull's material split off, white)
    for (const p of by.hull) {
        if (!spec.roof) { body.add(new THREE.Mesh(geo(p.pos, p.idx), hullM)); continue; }
        const roof = [], sides = [];
        for (let i = 0; i < p.idx.length; i += 3) {
            const c = [0, 1, 2].map(k => [0, 1, 2].reduce((a, j) => a + p.pos[p.idx[i + j] * 3 + k], 0) / 3);
            (spec.roof(c) ? roof : sides).push(p.idx[i], p.idx[i + 1], p.idx[i + 2]);
        }
        const I = p.idx.constructor;
        body.add(new THREE.Mesh(geo(p.pos, new I(sides)), hullM), new THREE.Mesh(geo(p.pos, new I(roof)), roofM));
    }
    for (const p of by.stripe || []) body.add(new THREE.Mesh(geo(p.pos, p.idx), stripeM));
    for (const p of [...(by.fixed || []), ...(by.mast || [])]) body.add(new THREE.Mesh(geo(p.pos, p.idx), matFor(p.material)));

    // boom and main swing on the gooseneck (the boom's forward end); the main mirrors its belly to leeward
    const boomV = vertsOf(by.boom), zf = Math.max(...boomV.map(v => v[2])), front = boomV.filter(v => v[2] > zf - 0.1);
    const goose = new THREE.Vector3(0, front.reduce((a, v) => a + v[1], 0) / front.length, zf);
    const boomG = new THREE.Group(), mainMirror = new THREE.Group(), inBoom = new THREE.Group();
    boomG.position.copy(goose); inBoom.position.copy(goose).negate(); boomG.add(mainMirror); mainMirror.add(inBoom); body.add(boomG);
    for (const p of by.boom) inBoom.add(new THREE.Mesh(geo(p.pos, p.idx), matFor(p.material)));
    const main = by.main[0].pos;
    inBoom.add(new THREE.Mesh(geo(main, by.main[0].idx), black));
    // the name in white on the main, a word a line, centred at 45% height and sized to the chord there. Two
    // copies of each side: one reads right as built, the other once the main is mirrored to the other tack
    const mainText = [new THREE.Group(), new THREE.Group()];
    {
        let y0 = Infinity, y1 = -Infinity;
        for (let i = 1; i < main.length; i += 3) { y0 = Math.min(y0, main[i]); y1 = Math.max(y1, main[i]); }
        const band = 0.04 * (y1 - y0);
        const span = y => { let a = Infinity, b = -Infinity; for (let i = 0; i < main.length; i += 3) if (Math.abs(main[i + 1] - y) < band) { a = Math.min(a, main[i + 2]); b = Math.max(b, main[i + 2]); } return [a, b]; };
        const words = label.split(/\s+/).filter(Boolean), n = words.length, widthH = w => w.length * 0.7 + (w.length - 1) * 0.3;
        const mid = y0 + 0.45 * (y1 - y0), hMax = 0.06 * (y1 - y0); let h = hMax;
        for (let i = 0; i < 6; i++) {
            const top = mid + ((n - 1) * 1.5 * h + h) / 2;
            h = Math.min(hMax, ...words.map((w, k) => { const [a, b] = span(top - k * 1.5 * h); return 0.75 * (b - a) / widthH(w); }));
        }
        const top = mid + ((n - 1) * 1.5 * h + h) / 2 - h;
        for (const [k, grp] of mainText.entries()) for (const side of [1, -1]) {
            const dir = (k ? 1 : -1) * side;                 // reads left to right from that side
            const qs = words.flatMap((w, j) => { const y = top - j * 1.5 * h, [a, b] = span(y + h / 2); return lettering(w, h, 0.13 * h, (a + b) / 2, y, dir); });
            grp.add(quadMesh(qs, (y, z) => side > 0 ? surfaceX(main, y, z) + 0.02 : -0.02, white));
        }
        mainText.forEach(o => inBoom.add(o));
    }
    // the jib pivots about its luff (tack to head) and mirrors to leeward; built this far off the centre line
    const jibP = by.jib[0], jv = vertsOf([jibP]);
    const tack = jv.reduce((a, v) => v[2] > a[2] ? v : a), head = jv.reduce((a, v) => v[1] > a[1] ? v : a), clew = jv.reduce((a, v) => v[2] < a[2] ? v : a);
    const T = new THREE.Vector3(0, tack[1], tack[2]), jibAxis = new THREE.Vector3(0, head[1], head[2]).sub(T).normalize();
    const jibBuilt = Math.atan2(clew[0], tack[2] - clew[2]) / DEG;
    const jibMirror = new THREE.Group(), jibPivot = new THREE.Group(), jibMesh = new THREE.Mesh(geo(jibP.pos, jibP.idx), cloth);
    jibPivot.position.copy(T); jibMesh.position.copy(T).negate(); jibPivot.add(jibMesh); jibMirror.add(jibPivot); body.add(jibMirror);
    // the name on both sides of the hull, in the stripe's colour
    {
        const hullPos = by.hull[0].pos, { y, z, h } = spec.name;
        for (const side of [1, -1])
            body.add(quadMesh(lettering(label, h, h / 6, z, y, -side), (yy, zz) => side * (surfaceX(hullPos, yy, zz) + 0.02), stripeM));
    }
    // the kite: the model's own (asymmetric, on its sprit: mirrored, and eased as the wind goes aft), else
    // makeSailboat's symmetrical one scaled to this rig about the mast
    let spin, spinSet;
    if (by.kite) {
        const kv = vertsOf(by.kite), kt = kv.reduce((a, v) => v[2] > a[2] ? v : a);
        const kMirror = new THREE.Group(), kPivot = new THREE.Group(), kIn = new THREE.Group();
        kPivot.position.set(0, kt[1], kt[2]); kIn.position.set(0, -kt[1], -kt[2]);
        for (const p of by.kite) kIn.add(new THREE.Mesh(geo(p.pos, p.idx), kiteM));
        kPivot.add(kIn); kMirror.add(kPivot); body.add(kMirror); spin = kMirror;
        spinSet = lead => { kMirror.scale.x = lead >= 0 ? 1 : -1; kPivot.rotation.y = (Math.abs(lead) - 20) * 0.5 * DEG; };   // built to starboard (-x)
    } else {
        const swan = makeSailboat(THREE, { kite }).userData.parts.spin;
        let swanHead = 0; swan.traverse(o => { if (o.isMesh && o.geometry.attributes.color) { o.geometry.computeBoundingBox(); swanHead = o.geometry.boundingBox.max.y; } });
        const mv = vertsOf(by.mast), mastTop = Math.max(...mv.map(v => v[1])) - spec.wl, mastZ = mv.reduce((a, v) => a + v[2], 0) / mv.length;
        const kiteG = new THREE.Group(); kiteG.position.set(0, 0, -mastZ * s); kiteG.scale.setScalar((mastTop - 0.5) * s / swanHead);
        swan.position.set(0, 0, 0); kiteG.add(swan); g.add(kiteG); spin = swan;
        spinSet = (lead, bs) => { swan.scale.x = Math.sign(lead) || bs; swan.rotation.y = lead * DEG; };
    }
    spin.visible = false;

    g.userData.setSails = (boomDeg, jibDeg, spinLead = null) => {
        const bs = Math.sign(boomDeg) || 1, js = Math.sign(jibDeg) || 1;
        boomG.rotation.y = boomDeg * DEG;                    // model frame: + swings the boom to -x, our starboard
        mainMirror.scale.x = -bs;                            // the belly to leeward
        mainText[0].visible = bs < 0; mainText[1].visible = bs > 0;
        jibMirror.scale.x = -js;
        jibPivot.quaternion.setFromAxisAngle(jibAxis, -(Math.abs(jibDeg) - jibBuilt) * DEG);
        spin.visible = spinLead != null;
        jibMirror.visible = !spin.visible;                   // the jib is down under the kite
        if (spin.visible) spinSet(spinLead, bs);
    };
    g.userData.loa = s * spec.loa;                           // for the wake's start, at the stern
    g.rotation.order = 'YXZ';
    return g;
}
