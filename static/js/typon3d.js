/**
 * Typon's body from Blender (static/models/typon.glb, built by tools/build_boat.py from the tables in
 * sailboat3d.js): hull, deck, fittings, fixed rig and the two stowed poles, with an empty node at each attachment
 * point. makeSailboat({ body }) hangs the code-built moving parts on it (sails, boom, sheets, crew, flag).
 *
 * The model's frame is makeSailboat's: metres, x to starboard, y up from the waterline, the bow toward -z.
 * If the file fails to load, loadTyponBody rejects and the page draws the code-built boat (the boat's look
 * is not navigation data, so that fallback is fine; it logs one warning).
 */
import { parseGlbScene } from './rival3d.js';
import { surface, OWN_STYLE, ALUMINIUM } from './sailboat3d.js';
import { WET_ZONE as W } from './spray.js';

const URL_ = 'models/typon.glb';

// material name in the .glb -> [colour, finish] as makeSailboat draws the same surface (its PBR look: surface())
export const TYPON_MATERIALS = {
    gelcoat_white: [OWN_STYLE.hull, 'gloss'], navy: [OWN_STYLE.stripe, 'stripe'], antifouling: [0x161c2a, 'matte'],
    teak: [0x8f8371, 'wood'], stainless: [0xb8c0c8, 'metal'], aluminium: [0xc9ced3, 'metal'],
    dark: [0x26303d, 'satin'], glass: [0x1b2430, 'glass'], teak_sole: [0x8f8371, 'wood'], perspex: [0x24357a, 'gloss'],
    red_lens: [0xd0141e, 'gloss'], green_lens: [0x1aa53a, 'gloss'],
    cowl_red: [0x6e1018, 'satin'],                  // inside the dorade cowls
};

// fetch and parse the model; rejects with a message naming the file on an HTTP error, a network error or a bad file
export async function loadTyponBody() {
    let buf;
    try {
        const r = await fetch(URL_);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        buf = await r.arrayBuffer();
    } catch (e) { throw new Error(`${URL_}: ${e.message}`); }
    try {
        const sc = parseGlbScene(buf);
        if (!sc.parts.length) throw new Error('no meshes');
        sc.bitmaps = {};
        // the teak's planks: without them (no createImageBitmap, as under Node, or a bad image) the teak is its flat colour
        for (const [name, m] of Object.entries(sc.materials)) if (m.image && typeof createImageBitmap === 'function')
            sc.bitmaps[name] = await createImageBitmap(new Blob([m.image.bytes], { type: m.image.mime }), { imageOrientation: 'none' })
                .catch(e => console.warn(`typon model: ${name} image: ${e.message}`));
        return sc;
    } catch (e) { throw new Error(`${URL_}: cannot read it (${e.message})`); }
}

// the loaded scene as a THREE.Group: a child group per node (group.userData.nodes[name]), a mesh per part
// Wet from the spray: [port, stbd] 0..1, set each frame by the page (setTyponWet) from her bow spray. Where it
// lands (forward, on that side) her surfaces darken and gloss, then dry. One uniform for all her materials
const WET = { value: null };
export function setTyponWet(port, stbd) { WET.value?.set(port, stbd); }
const f = v => v.toFixed(3);                        // a GLSL float
function wettable(THREE, m) {
    WET.value ??= new THREE.Vector2();
    m.customProgramCacheKey = () => 'typon-wet';
    m.onBeforeCompile = sh => {
        sh.uniforms.uWet = WET;
        sh.vertexShader = 'uniform vec2 uWet; varying float vWet;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
            // forward more than aft (the bow at z -7), the side the spray came over; less low on the topsides
            vWet = (position.x > 0.0 ? uWet.y : uWet.x) * smoothstep(${f(W.Z0)}, ${f(W.Z1)}, position.z) * smoothstep(${f(W.Y0)}, ${f(W.Y1)}, position.y)
                * (1.0 - smoothstep(${f(W.TOP0)}, ${f(W.TOP1)}, position.y));`);
        sh.fragmentShader = 'varying float vWet;\n' + sh.fragmentShader
            .replace('#include <color_fragment>', `#include <color_fragment>\n    diffuseColor.rgb *= 1.0 - ${f(W.DARK)} * vWet;`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n    roughnessFactor = mix(roughnessFactor, ${f(W.GLOSS)}, 0.85 * vWet);`);
    };
    return m;
}
const TEX = new WeakMap();
function texture(THREE, bmp) {                       // as glTF lays images: no flip, repeating, sRGB
    if (!TEX.has(bmp)) { const t = new THREE.Texture(bmp); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true; TEX.set(bmp, t); }
    return TEX.get(bmp);
}
export function makeTyponBody(THREE, scene) {
    const g = new THREE.Group(), nodes = {}, mats = {};
    const material = (name, vertexColors) => mats[name + vertexColors] ??= (() => {
        const [c, finish] = TYPON_MATERIALS[name] || [0xff00ff, 'satin'];     // magenta: a material nobody mapped
        const img = scene.bitmaps?.[name] && texture(THREE, scene.bitmaps[name]);                                     // the teak's planks, from the .glb
        const m = wettable(THREE, surface(THREE, img ? 0xffffff : c, finish, { vertexColors, ...(img && { map: img }) }));
        const im = scene.materials?.[name]?.image;
        if (im) Object.assign(m.userData, { texture: im.name, untinted: true });   // export_ar.mjs: AR and Vision take the same image (its own colour)
        if (name === 'aluminium') Object.assign(m, ALUMINIUM);                  // the mast, boom and toerail: as makeSailboat's spars
        if (name === 'navy') { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; }   // the stripes lie just proud of the hull
        return m;
    })();
    for (const p of scene.parts) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
        geo.setIndex(new THREE.BufferAttribute(p.idx, 1));
        if (p.nrm) geo.setAttribute('normal', new THREE.BufferAttribute(p.nrm, 3)); else geo.computeVertexNormals();
        // metal takes no baked occlusion: it shows what it reflects, and the occlusion's grey multiplied into that
        // made the winches look black (the owner: dull chrome, never black). Left off the geometry, so the AR and
        // Vision export (export_ar.mjs, which reads the colour attribute) drops it too
        const col = TYPON_MATERIALS[p.material]?.[1] !== 'metal' && p.col;
        if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        if (p.uv) geo.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
        const node = nodes[p.node] ??= (() => { const n = new THREE.Group(); n.name = p.node; g.add(n); return n; })();
        node.add(new THREE.Mesh(geo, material(p.material, !!col)));
    }
    g.userData.nodes = nodes;
    g.userData.poles = [nodes.pole_stowed_port, nodes.pole_stowed_stbd];   // setSails hides the windward one under the kite
    g.userData.anchors = scene.anchors;
    return g;
}
