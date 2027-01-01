// Everything an AR race diorama needs, worked out with the same code as the 3D replay, so the diorama
// cannot disagree with it: the boat model's meshes (static/js/sailboat3d.js), and per race a sampled
// timeline of every boat (position, heading, heel, boom, jib, spinnaker) plus the % of ORC coloured
// tracks (static/js/race-tracks.js). tools/make_ar.py turns this into one .usdz per race.
//
//   node tools/export_ar.mjs > ar.json            (needs three: npm i --no-save three@0.187.0)
import * as THREE from 'three';
import fs from 'fs';
import vm from 'vm';

const root = new URL('..', import.meta.url);
const read = p => fs.readFileSync(new URL(p, root), 'utf8');
// static/ has no package.json, so import the browser module from its source rather than its path
const sbUrl = 'data:text/javascript;base64,' + Buffer.from(read('static/js/sailboat3d.js')).toString('base64');
const SB = await import(sbUrl);
// the rivals' models (static/js/rival3d.js, static/models/*.glb), as on the page; its import of sailboat3d.js
// pointed at the same module
// who's ahead (static/js/ahead.js), its import of sailboat3d.js pointed at the same module
const AHURL = 'data:text/javascript;base64,' + Buffer.from(read('static/js/ahead.js').replace("from './sailboat3d.js'", "from '" + sbUrl + "'")).toString('base64');
const AH = await import(AHURL);
// the course (static/js/course.js): marks, the estimated start and finish lines, the finish card's gaps
const CO = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/course.js').replace("from './sailboat3d.js'", "from '" + sbUrl + "'").replace("from './ahead.js'", "from '" + AHURL + "'")).toString('base64'));
// the page's "Sail it yourself" (static/js/sail.js): the marks in order, the finish and her smoothed wind, for Take Helm
const moduleUrl = (file, urls) => 'data:text/javascript;base64,' + Buffer.from(Object.entries(urls).reduce((s, [f, u]) => s.replaceAll("from './" + f + "'", "from '" + u + "'"), read('static/js/' + file))).toString('base64');
const SAIL = await import(moduleUrl('sail.js', { 'sailboat3d.js': sbUrl, 'laylines.js': moduleUrl('laylines.js', {}), 'course.js': moduleUrl('course.js', { 'sailboat3d.js': sbUrl, 'ahead.js': AHURL }) }));
const RV = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/rival3d.js').replace("from './sailboat3d.js'", "from '" + sbUrl + "'")).toString('base64'));
const glb = f => { const b = fs.readFileSync(new URL('static/models/' + f, root)); return RV.parseGlb(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const RIVAL_PARTS = { generic: glb('sailboat.glb'), j105: glb('j105.glb') };
// Typon's body from Blender (static/models/typon.glb), built as the page builds it (static/js/typon3d.js)
// the spray's numbers (static/js/spray.js): where the spray wets her, for the Vision app's wet shell
const SPRAY_URL = 'data:text/javascript;base64,' + Buffer.from(read('static/js/spray.js')).toString('base64');
const SP = await import(SPRAY_URL);
const CREW = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/crew.js')).toString('base64'));   // the crew's poses
const TY = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/typon3d.js').replace("from './spray.js'", "from '" + SPRAY_URL + "'").replace("from './rival3d.js'", "from 'data:text/javascript;base64," + Buffer.from(read('static/js/rival3d.js').replace("from './sailboat3d.js'", "from '" + sbUrl + "'")).toString('base64') + "'").replace("from './sailboat3d.js'", "from '" + sbUrl + "'")).toString('base64'));
const typonScene = (b => RV.parseGlbScene(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)))(fs.readFileSync(new URL('static/models/typon.glb', root)));
const RaceTracks = vm.runInNewContext(read('static/js/race-tracks.js') + ';RaceTracks');
const SKY = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/sky3d.js')).toString('base64'));
const WIND = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/wind3d.js')).toString('base64'));
const LM = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/landmarks3d.js')).toString('base64'));

export const SECONDS = 120, FPS = 30, STEP = 2;     // animation length, and a keyframe every STEP frames
const TZ = 'America/Los_Angeles';
const HULL = 0x010203, STRIPE = 0x040506, KITE = [0x070809, 0x0a0b0c], MARKS = 0x0d0e0f;   // placeholders: make_ar.py paints each boat's own colours
const hex = c => '#' + c.toString(16).padStart(6, '0');
const clock = s => new Date(s * 1000).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });

// ---- the models, split into the parts that move ----
// Each part's meshes are written in the boat's own frame, moved so the part's pivot is the origin; make_ar.py
// puts them back at the pivot and turns them there. All in the rest pose: sails amidships, kite set.
function exportParts(g, nodes, skip = []) {
    g.rotation.set(0, 0, 0); g.updateMatrixWorld(true);
    const parts = {};
    for (const [k, node] of Object.entries(nodes)) parts[k] = { node, pivot: k === 'hull' ? [0, 0, 0] : node.getWorldPosition(new THREE.Vector3()).toArray(), meshes: {} };
    const partOf = m => { for (let o = m.parent; o; o = o.parent) for (const [k, p] of Object.entries(parts)) if (p.node === o) return k; return 'hull'; };
    g.traverse(m => {
        if (!m.isMesh || !m.geometry.attributes.position?.count) return;
        for (let o = m.parent; o; o = o.parent) if (skip.includes(o)) return;
        const part = parts[partOf(m)];
        addMesh(part.meshes, m, part.pivot);
    });
    for (const p of Object.values(parts)) delete p.node;
    return parts;
}
// one mesh into a part's meshes (by colour), in the boat's frame less the pivot
const SHARED = new WeakMap();                                 // each output mesh's corners written so far
function addMesh(meshes, m, pivot) {
    {
        const local = new THREE.Matrix4().makeTranslation(...pivot.map(v => -v)).multiply(m.matrixWorld);
        let geo = m.geometry.clone().applyMatrix4(local);
        if (geo.index) geo = geo.toNonIndexed();
        if (local.determinant() < 0) {                            // a mirrored part: put the faces' winding back
            const p = geo.attributes.position.array;
            for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) [p[i + 3 + k], p[i + 6 + k]] = [p[i + 6 + k], p[i + 3 + k]];
        }
        if (!geo.attributes.normal) geo.computeVertexNormals();   // a model's own normals keep its smooth shading
        const pos = geo.attributes.position.array, nrm = geo.attributes.normal.array, col = geo.attributes.color?.array;
        // Typon's teak: the .glb's plank image (TEXTURES) on its UVs, tinted by the vertex colour alone
        const tex = m.material.userData.texture, uvs = tex && geo.attributes.uv?.array, tint = uvs && m.material.userData.untinted ? new THREE.Color(1, 1, 1) : m.material.color;
        for (let v = 0; v < pos.length / 3; v += 3) {             // one triangle at a time, grouped by colour
            const c = col ? new THREE.Color(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]).multiply(tint) : tint;   // as three.js draws vertex colours
            const key = '#' + c.getHexString() + (uvs ? '~' + tex : ''), o = meshes[key] || (meshes[key] = { pos: [], nrm: [], idx: [], opacity: m.material.opacity, finish: m.material.userData.finish || 'satin', ...(uvs && { tex, uv: [] }) });
            const seen = SHARED.get(o) || SHARED.set(o, new Map()).get(o);    // a corner shared by triangles is written once
            for (let k = 0; k < 3; k++) {
                const p = pos.slice((v + k) * 3, (v + k) * 3 + 3), n = nrm.slice((v + k) * 3, (v + k) * 3 + 3), t = uvs ? uvs.slice((v + k) * 2, (v + k) * 2 + 2) : [];
                const id = [...p, ...n, ...t].map(x => x.toFixed(5)).join();
                let i = seen.get(id);
                if (i === undefined) { i = o.pos.length / 3; seen.set(id, i); o.pos.push(...p); o.nrm.push(...n); if (uvs) o.uv.push(...t); }
                o.idx.push(i);
            }
        }
    }
}
const keys = () => ({ loa: SB.LOA, hullKey: hex(HULL), stripeKey: hex(STRIPE), kiteKeys: KITE.map(hex), markKey: hex(MARKS) });
// Typon's crew in pieces for the Vision app, which bends them as setCrew does (crew.js figure; ReplayCore CrewWork.swift):
// each piece about its own joint, a limb's half 1 m long about its middle. The AR dioramas keep them at rest.
function crewRigOf() {
    const g = SB.makeSailboat(THREE, { hull: HULL, stripe: STRIPE, kite: KITE, marks: MARKS }), a = SB.typonAnchors(), { people } = g.userData.parts;
    g.userData.setSails(5, 5); g.userData.setCrew(CREW.crewAt({ anchors: a }), 0, CREW.figure);
    const round = (v, k) => v.map(x => Math.round(x * k) / k);
    const piece = (o, without) => {
        const c = o.clone(true); if (without) c.remove(c.children[o.children.indexOf(without)]);
        c.position.set(0, 0, 0); c.quaternion.identity(); c.scale.set(1, o.geometry?.parameters.height && o.userData.joint !== undefined ? 1 / o.geometry.parameters.height : 1, 1); c.updateMatrixWorld(true);
        const meshes = {}; c.traverse(m => m.isMesh && addMesh(meshes, m, [0, 0, 0]));
        return Object.entries(meshes).map(([color, m]) => ({ color, finish: m.finish, pos: round(m.pos, 1e4), nrm: round(m.nrm, 1e3), idx: m.idx }));
    };
    const rigs = people.map(p => p.userData.rig), { limbs } = rigs[1];
    for (const l of [limbs.arms[0], limbs.legs[0]]) l[1].userData.joint = null;    // the lower halves are limbs too
    const [arm, forearm] = limbs.arms[0], [thigh, shin] = limbs.legs[0];
    return { anchors: { wheel_hub: a.wheel_hub, crew_helm: a.crew_helm, crew_trim_fwd: a.crew_trim_fwd, crew_trim_aft: a.crew_trim_aft, primary_winch_port: a.primary_winch_port, traveller_port: a.traveller_port, ...SB.kiteAnchors() },   // the kite's two wear torsos[1]: an app from before them needs just three torsos
        headY: rigs[0].head.position.y, torsos: rigs.map(r => piece(r.upper, r.head)), head: piece(rigs[0].head),
        arm: piece(arm), forearm: piece(forearm), thigh: piece(thigh), shin: piece(shin), elbow: piece(arm.userData.joint), knee: piece(thigh.userData.joint),
        shoulder: piece(limbs.tops[0]), glove: piece(limbs.gloves[0]), boot: piece(limbs.boots[0]) };
}
function exportModel() {                                     // Typon: the Swan, her body from Blender as on the page
    const g = SB.makeSailboat(THREE, { hull: HULL, stripe: STRIPE, kite: KITE, marks: MARKS, body: TY.makeTyponBody(THREE, typonScene) });
    g.userData.setSails(0, 0, 0);
    const crewRig = crewRigOf();
    const { boom, jib, jibAxis, clew, sheetLead, sheetLeadInner, wheel, people, spin, kitePanel, spinLead, mainsheetBlocks, crew, blooper, cheer, mainsheet, sheets, display } = g.userData.parts;
    // the blooper is not animated in AR, the cheering crew is the 3D page's finish, and the mainsheet's car
    // and tackle follow the boom: left out. The helm and trimmers are parts of their own (the Vision app
    // moves them across in a tack), the flag stays in crew.
    const [helm, trimFwd, trimAft] = people;
    const trimFwdArms = trimFwd.userData.arms, trimAftArms = trimAft.userData.arms;   // the trimmers' arms swing in the app
    const parts = exportParts(g, { hull: g, boom, jib, spin, crew, helm, trimFwd, trimAft, trimFwdArms, trimAftArms, ...(wheel ? { wheel } : {}), ...(display ? { display } : {}) }, [blooper, cheer, mainsheet, sheets]);
    if (parts.wheel) parts.wheel.axis = [0, 0, 1];                // the wheel turns about the boat's fore-and-aft axis (Take Helm)
    parts.jib.axis = jibAxis.toArray();
    for (const [k, a] of [['trimFwdArms', trimFwdArms], ['trimAftArms', trimAftArms]])
        parts[k].axis = new THREE.Vector3(1, 0, 0).transformDirection(a.matrixWorld).toArray();   // across the shoulders
    // the mainsheet (setSails(0): the boom fore and aft): the block under the boom in the boom's frame, the
    // block on the traveller car ([y, z]; the car under the boom, within the track's half-width)
    const [hi, lo, trx] = mainsheetBlocks;
    const main = { high: hi.position.toArray().map((v, i) => v - parts.boom.pivot[i]), low: [lo.position.y, lo.position.z], trx };
    if (kitePanel) parts.spin.panel = panelOf(kitePanel, parts.spin.pivot);
    // the genoa sheet, drawn by the app: the clew in the jib's frame, then its lead to starboard
    // the kite's sheet: its clew in the kite's frame, then the turning block and winch to starboard (mirrored to the clew's side)
    const spinSheet = { clew: g.userData.spinClew.toArray(), lead: spinLead, tack: g.userData.spinPole.tack.toArray() };   // tack: the pole's end, where the guy leaves it
    // the images Typon's meshes name (tex), base64, as typon.glb holds them (the teak's planks, a JPEG)
    const textures = Object.fromEntries(Object.values(typonScene.materials).filter(m => m.image).map(m => [m.image.name, { mime: m.image.mime, data: Buffer.from(m.image.bytes).toString('base64'), vDown: true }]));   // glTF: v runs down the image
    for (const [kind, { W, H, px }] of Object.entries(SB.SAIL_PIXELS)) {       // her worn sails, as the page draws them (sailPixels)
        const rgb = Buffer.alloc(W * H * 3);
        for (let i = 0; i < W * H; i++) { rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
        textures['sail_' + kind] = { size: [W, H], rgb: rgb.toString('base64') };
    }
    {                                                         // the ropes' braid (ropePixels), on her winch wraps
        const { W, H, px } = SB.ropePixels(), rgb = Buffer.alloc(W * H * 3);
        for (let i = 0; i < W * H; i++) { rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
        textures.rope = { size: [W, H], rgb: rgb.toString('base64') };
    }
    return { ...keys(), ownKeys: Object.values(SB.KITE_MARKS).map(hex), parts, textures, wet: SP.WET_ZONE, crewRig, sheet: { clew: clew.toArray(), lead: sheetLead, leadInner: sheetLeadInner, innerMax: SB.JIB_INNER_MAX }, mainsheet: main, spinSheet, rope: { r: SB.ROPE.R, color: hex(SB.ROPE.COLOR) },
        // her B&G display (SB.DISPLAY): the app draws its rows on a screen in front of the part's face
        ...(display ? { display: { rows: SB.DISPLAY.rows, lcd: SB.DISPLAY.lcd, ink: SB.DISPLAY.ink, band: SB.DISPLAY.band, label: SB.DISPLAY.label, num: SB.DISPLAY.num, stroke: SB.DISPLAY.stroke, sw: SB.DISPLAY.sw, sh: SB.DISPLAY.sh, d: SB.DISPLAY.d } } : {}) };
}
// Typon's kite for the Vision app: the sail with its texture coordinates (in the kite's frame) and its panels
// as an RGB image, base64 (SB.panelPixels, as the page draws them, in her kite's own colours), so the edges are smooth, not the AR
// export's steps of one colour a triangle. The AR dioramas keep the per-triangle colours.
function panelOf({ mesh, fn }, pivot, colours = SB.OWN_STYLE.kite) {   // her own red and white, not the placeholders
    const geo = mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().makeTranslation(...pivot.map(v => -v)).multiply(mesh.matrixWorld));
    const W = 256, H = 512, rgba = SB.panelPixels(fn, colours[0], colours[1], W, H), rgb = Buffer.alloc(W * H * 3);
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgba[i * 4 + c];
    const r = a => Array.from(a.array, v => +v.toFixed(5));
    return { pos: r(geo.attributes.position), nrm: r(geo.attributes.normal), uv: r(geo.attributes.uv), size: [W, H], rgb: rgb.toString('base64') };
}
function exportRivalModel(key) {                             // the rivals' J/105 and generic boat, nameless
    const g = RV.makeRival(THREE, RIVAL_PARTS[key], key, { name: '', hull: HULL, stripe: STRIPE, kite: KITE });
    const P = g.userData.parts;
    g.userData.setSails(0, 0, P.asymKite ? 20 : 0);           // the J/105's kite at rest at a lead of 20
    g.updateMatrixWorld(true);
    const parts = exportParts(g, { hull: g, boom: P.boom, jib: P.jib, spin: P.spin }, [P.crew, P.sheets]);   // each boat's crew: crewOf
    parts.jib.axis = P.jibAxis.clone().transformDirection(P.jibFrame.matrixWorld).toArray();
    return { ...keys(), boomMirror: P.boomMirror, asymKite: P.asymKite, parts };
}
// a rival's name on its main, in white, as on the page: [reads right with the boom to starboard, to port],
// each in the boom's frame (its pivot the origin), as the model's main is
function mainName(key, name) {
    const g = RV.makeRival(THREE, RIVAL_PARTS[key], key, { name, hull: HULL, stripe: STRIPE, kite: KITE });
    const P = g.userData.parts;
    g.userData.setSails(0, 0, P.asymKite ? 20 : 0); g.updateMatrixWorld(true);
    const pivot = P.boom.getWorldPosition(new THREE.Vector3()).toArray();
    return [P.mainText[1], P.mainText[0]].map(grp => { const meshes = {}; grp.traverse(m => m.isMesh && m.geometry.attributes.position?.count && addMesh(meshes, m, pivot)); return meshes; });
}

// a rival's crew (a helm and two or three sitting, their jackets and caps by the boat's name), built to port,
// in the crew group's frame (the boat's origin), mirrored to windward in AR as on the page
function crewOf(key, name) {
    const g = RV.makeRival(THREE, RIVAL_PARTS[key], key, { name, hull: HULL, stripe: STRIPE, kite: KITE });
    const P = g.userData.parts;
    g.userData.setSails(1, 1, null); g.updateMatrixWorld(true);   // to starboard: the crew as built
    const meshes = {}, pivot = P.crew.getWorldPosition(new THREE.Vector3()).toArray();
    P.crew.traverse(m => m.isMesh && m.geometry.attributes.position?.count && addMesh(meshes, m, pivot));
    return meshes;
}
// the same crew one person at a time, for the Vision app to move each across in a tack: [{ at, meshes }], at
// the person's place in the crew's frame, the meshes in the person's own
function peopleOf(key, name) {
    const g = RV.makeRival(THREE, RIVAL_PARTS[key], key, { name, hull: HULL, stripe: STRIPE, kite: KITE });
    const P = g.userData.parts;
    g.userData.setSails(1, 1, null); g.updateMatrixWorld(true);
    const c0 = P.crew.getWorldPosition(new THREE.Vector3());
    return P.crew.children.map(person => {
        const meshes = {}, pv = person.getWorldPosition(new THREE.Vector3());
        person.traverse(m => m.isMesh && m.geometry.attributes.position?.count && addMesh(meshes, m, pv.toArray()));
        return { at: pv.clone().sub(c0).toArray().map(v => Math.round(v * 1e4) / 1e4), meshes };
    });
}

// ---- the clock: slow motion through the start, each bear-away and round-up (upwind becoming
// downwind and back, from the race file's scoring mode) and the finish ----
function highlightClock(own, start, end) {
    const wins = SB.raceMoments(own.pts, start, end);
    const t0 = start - 60, t1 = end + 30, merged = [];
    for (const [a, b, k] of wins.map(([a, b, k]) => [Math.max(t0, a), Math.min(t1, b), k]).sort((x, y) => x[0] - y[0]))
        if (merged.length && a <= merged.at(-1)[1]) { const m = merged.at(-1); m[1] = Math.max(m[1], b); m[2] += ' and ' + k.toLowerCase(); } else merged.push([a, b, k]);
    const inside = merged.reduce((s, [a, b]) => s + b - a, 0), outside = t1 - t0 - inside;
    const slow = inside / (SECONDS * 0.6), fast = outside / (SECONDS * 0.4) || 1;   // 60% of the animation in the highlights
    const knots = [[0, t0]]; let at = 0, ft = t0;
    for (const [a, b] of [...merged, [t1, t1]]) {
        if (a > ft) { at += (a - ft) / fast; knots.push([at, a]); }
        if (b > a) { at += (b - a) / slow; knots.push([at, b]); }
        ft = Math.max(ft, b);
    }
    const fn = sec => {
        sec = sec * at / SECONDS;
        for (let i = 1; i < knots.length; i++) if (sec <= knots[i][0]) {
            const [a0, f0] = knots[i - 1], [a1, f1] = knots[i];
            return f0 + (f1 - f0) * (a1 > a0 ? (sec - a0) / (a1 - a0) : 0);
        }
        return knots.at(-1)[1];
    };
    fn.highlights = merged.map(([a, b, k]) => ({ label: k, at: clock((a + b) / 2), mid: (a + b) / 2 }));
    return fn;
}

function exportRace(reg, race, key) {
    const boats = SB.prepareRace(race, reg.fields).filter(b => b.pts.length);
    const own = boats.find(b => b.own);
    if (!own) return null;
    const start = race.start / 1000, end = race.finish / 1000, time = highlightClock(own, start, end);
    let r = 0;
    const out = boats.map(b => ({ name: b.name, own: b.own, model: b.own ? 'swan' : RV.rivalModelFor(b.name),
        ...(b.own ? {} : { mainName: mainName(RV.rivalModelFor(b.name), b.name), crew: crewOf(RV.rivalModelFor(b.name), b.name), people: peopleOf(RV.rivalModelFor(b.name), b.name) }),
        ...(st => ({ colour: st.name, hull: hex(st.hull), stripe: hex(st.stripe), kite: st.kite.map(hex), marks: st.marks == null ? null : hex(st.marks) }))(SB.styleFor(b.own, b.own ? 0 : r++)),
        frames: [] }));
    const wind = [];                                 // the true wind at Typon, [twd, tws], for the wind arrows
    for (let k = 0; k <= SECONDS * FPS; k += STEP) {
        const tt = time(k / FPS);
        boats.forEach((b, i) => {
            const s = SB.stateAt(b.pts, tt, b.own ? 10 : 45, RaceTracks.GAP_BREAK_S);
            out[i].frames.push(s && [s.lat, s.lon, s.hdg || 0, s.heel || 0, s.boom, s.jib, s.spin]);
            if (b.own) wind.push(s && s.twd != null && s.tws != null ? [Math.round(s.twd), Math.round(s.tws * 10) / 10] : null);
        });
    }
    const pos = time.highlights.map(h => { const s = SB.stateAt(own.pts, h.mid, 600, 1e9); return s && [s.lat, s.lon]; });
    // the CSS colour as 8-bit sRGB (three.js works in linear space, which would darken it)
    const rgb = css => { const o = new THREE.Color(css).getRGB({}, THREE.SRGBColorSpace); return [o.r, o.g, o.b].map(v => Math.round(v * 255)); };
    const segments = boats.flatMap(b => RaceTracks.segments(b.raw).map(s => ({ rgb: rgb(s.color), own: b.own, pts: s.latlngs })));
    return { id: race.id, label: race.label, day: new Date(start * 1000).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }),
        span: clock(start) + ' to ' + clock(end), highlights: time.highlights.map((h, i) => ({ ...h, pos: pos[i] })),
        pitch: race.pitch || null,                    // Typon's logged pitching, [t, spread °, period s] every 30 s
        boats: out, wind, segments, scale: { red: RaceTracks.RED_PCT, green: RaceTracks.GREEN_PCT },
        replay: replayOf(boats, start, end, race.source === 'tracker'), course: courseOf(race, boats, key) };
}

// ---- the Vision Pro app's replay (tools/make_vision.py writes it out): every boat on an even clock in real
// time, from a minute before the gun to half a minute after the finish, so the app only interpolates and the
// race logic stays here. A frame: [lat, lon, hdg, heel, boom, jib, spin] (spin null with no kite), or null
// when the boat is not on the water. Typon every 2 s with the true wind at her, [twd, tws], rivals every 5 s.
const R1 = v => v == null ? null : Math.round(v * 10) / 10, R6 = v => Math.round(v * 1e6) / 1e6;
function replayOf(boats, start, end, tracked) {
    const t0 = start - 60, t1 = end + 30, own = boats.find(b => b.own), cum = AH.cumulative(own.pts);
    return { t0, t1, boats: boats.map(b => {
        const dt = b.own ? 2 : 5, frames = [], wind = [], ahead = [];
        for (let tt = t0; tt <= t1; tt += dt) {
            const s = SB.stateAt(b.pts, tt, b.own ? 10 : 45, RaceTracks.GAP_BREAK_S);
            frames.push(s && [R6(s.lat), R6(s.lon), R1(s.hdg || 0), R1(s.heel || 0), R1(s.boom), R1(s.jib), R1(s.spin)]);
            if (!b.own) continue;
            // [twd, tws] and, where scored, % of ORC (her display's POLAR row)
            wind.push(s && s.twd != null && s.tws != null ? [Math.round(s.twd), R1(s.tws), ...(s.p?.pct != null ? [Math.round(s.p.pct)] : [])] : null);
            ahead.push(aheadAt(boats, own, cum, tt, s, tracked));
        }
        return { dt, frames, ...(b.own ? { wind, ahead } : {}) };
    }) };
}
// who's ahead of Typon at tt, as on the page: [boat index, metres (+ ahead), seconds (to 0.1 s) or null], or null when
// the page shows nothing (reaching, no wind, no rival near)
function aheadAt(boats, own, cum, tt, me, tracked) {
    if (!me || tt > own.pts.at(-1).t) return null;
    const rivals = boats.map((b, i) => { if (b.own) return null; const s = SB.stateAt(b.pts, tt, 45, RaceTracks.GAP_BREAK_S); return s && { i, lat: s.lat, lon: s.lon }; }).filter(Boolean);
    const found = tracked ? AH.aheadTracked(own.pts, cum, tt, me, rivals, RaceTracks.GAP_BREAK_S) : AH.aheadWind(me, rivals);
    return found.length ? found.map(f => [f.i, Math.round(f.du), f.dt == null ? null : R1(f.dt)]) : null;
}

// the course as the 3D page draws it (replay3d.html, from static/js/course.js): the marks Typon rounded, the
// estimated start line (pin, committee boat) and finish line, and the finish card: the review's headline and
// each rival's gap at the finish, [name, seconds (+ behind us), metres or null]
const marksOf = key => { try { return JSON.parse(read('static/races/marks-' + key + '.json')).marks || []; } catch { return []; } };
function courseOf(race, boats, key) {
    const own = boats.find(b => b.own), gun = race.start / 1000, R5 = ll => ll.map(v => Math.round(v * 1e6) / 1e6);
    const pos = boats.map(b => { const q = SB.stateAt(b.pts, gun, b.own ? 10 : 45, RaceTracks.GAP_BREAK_S); return q && { lat: q.lat, lon: q.lon }; });
    if (race.fleet) try {                                // the rest of the fleet, as the page fetches it
        const f = JSON.parse(read('static/races/' + race.fleet)), [ti, la, lo] = ['t', 'lat', 'lon'].map(k => f.fields.indexOf(k));
        for (const v of f.vessels) { const q = v.pts.find(p => p[ti] >= gun && p[ti] <= gun + 45); if (q) pos.push({ lat: q[la], lon: q[lo] }); }
    } catch { /* the line from our boats alone */ }
    const start = CO.startLineAt(SB.stateAt(own.pts, gun, 30, RaceTracks.GAP_BREAK_S), pos), fin = CO.finishOf(own.pts, race.finish / 1000);
    let headline = null;
    try { if (race.review) headline = CO.headlineOf(read('static/' + race.review)); } catch { /* no review */ }
    const marks = CO.courseMarks(own.pts, gun, race.finish / 1000, marksOf(key));
    return { sail: sailOf(own.pts, gun, race.finish / 1000, marksOf(key), marks, fin, R5), marks: marks.map(m => ({ ...m, at: R5(m.at) })),
        legs: CO.courseLegs(own.pts, gun, race.finish / 1000, marksOf(key)).map(l => ({ ...l, at: R5(l.at) })),   // in the order rounded, for the laylines
        start: start && start.map(R5), finish: fin.line.map(R5),
        card: { t: race.finish / 1000, headline, rows: CO.finishRows(race, boats, fin.at, RaceTracks.GAP_BREAK_S).map(r => [r.name, Math.round(r.dt), r.m == null ? null : Math.round(r.m / 10) * 10]) } };
}

// Take Helm's race (ReplayCore SailPlan): as the page's startHelm makes its game. No wind logged: none, it cannot be sailed
function sailOf(pts, gun, end, known, marks, fin, R5) {
    const wind = SAIL.windOf(pts), dt = 10, t0 = gun - 60;
    return wind && { gun, legs: SAIL.courseOf(pts, gun, end, known, marks).map(({ at, label, t }) => ({ at: R5(at), label, t })), at: R5(fin.at), crs: R1(fin.crs), t0, dt,
        wind: Array.from({ length: Math.ceil((end - t0) / dt) + 1 }, (_, i) => { const w = wind(t0 + i * dt); return [R1(w.twd), R1(w.tws)]; }) };
}

const index = JSON.parse(read('static/races/index.json'));
// the Golden Gate Bridge: its meshes, by colour, and where it stands (make_ar.py fits every board to it)
function exportBridge() {
    const g = LM.makeGoldenGate(THREE, { reach: 1110 });       // to the pylons: the road beyond could overhang the board
    g.updateMatrixWorld(true);
    const meshes = {};
    g.traverse(m => {
        if (!m.isMesh) return;                                   // the suspender lines stay out
        let geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
        if (geo.index) geo = geo.toNonIndexed();
        geo.computeVertexNormals();
        const key = '#' + m.material.color.getHexString(), o = meshes[key] || (meshes[key] = { pos: [], nrm: [], idx: [], finish: m.material.userData.finish || 'satin' });
        const base = o.pos.length / 3;
        o.pos.push(...geo.attributes.position.array); o.nrm.push(...geo.attributes.normal.array);
        for (let i = 0; i < geo.attributes.position.count; i++) o.idx.push(base + i);
    });
    const GG = LM.GOLDEN_GATE, [lat, lon] = GG.mid, b = GG.bearing * Math.PI / 180, m = GG.halfLength;
    const end = k => [lat + k * m * Math.cos(b) / 111320, lon + k * m * Math.sin(b) / (111320 * Math.cos(lat * Math.PI / 180))];
    return { meshes, mid: GG.mid, bearing: GG.bearing, ends: [end(-1), end(1)] };
}

const races = [];
for (const g of index.regattas) {
    const reg = JSON.parse(read('static/races/' + g.file));
    for (const race of reg.races) { const r = exportRace(reg, race, g.id); if (r) races.push(r); }
}
// the Vision app's sky (sky3d.js, as the page's): at the sun's height and the cloud cover half way through each race,
// the cloud from Open-Meteo's history as the page fetches it; clear, and said so, if that fails
for (const r of races) {
    const own = r.replay.boats.find(b => b.frames.some(Boolean)), at = own?.frames.find(Boolean);
    if (!at) continue;
    const mid = (r.replay.t0 + r.replay.t1) / 2, day = new Date(mid * 1000).toISOString().slice(0, 10);
    let cover = 0;
    try {
        const u = 'https://archive-api.open-meteo.com/v1/archive?latitude=' + at[0].toFixed(3) + '&longitude=' + at[1].toFixed(3)
            + '&start_date=' + day + '&end_date=' + day + '&hourly=cloud_cover&timezone=GMT';
        const res = await fetch(u); if (!res.ok) throw new Error('HTTP ' + res.status);
        const h = (await res.json()).hourly, v = h.cloud_cover[new Date(mid * 1000).getUTCHours()];
        if (v == null) throw new Error('no hour'); cover = v / 100;
    } catch (e) { console.error(r.id + ': no cloud cover (' + e.message + '), a clear sky'); }
    r.sky = { cover, ...SKY.visionSky(SKY.sunAt(mid, at[0], at[1]).alt, cover) };
}
const swan = exportModel();
process.stdout.write(JSON.stringify({ seconds: SECONDS, fps: FPS, step: STEP, model: swan,
    models: { swan, generic: exportRivalModel('generic'), j105: exportRivalModel('j105') },
    windColours: WIND.WIND_COLOURS.map(([k, c]) => [k, hex(c)]), bridge: exportBridge(), races }));
