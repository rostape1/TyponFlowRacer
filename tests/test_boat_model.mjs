#!/usr/bin/env node
/**
 * Typon's 3D model: one source for the hull, and the parts that hang on it.
 *
 * The hull tables live once, in static/js/sailboat3d.js (TYPON_LINES). The code-built boat and
 * the Blender body (tools/build_boat.py, which reads them through tools/boat_lines.mjs) both
 * follow them. The attachment points (typonAnchors) are where the code hangs the moving parts:
 * the boom, the sheets, the crew. If the body and the points disagree, the crew float.
 *
 * Run: node tests/test_boat_model.mjs      (no network, no deps)
 */

import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const load = (p) => import('data:text/javascript;base64,' + Buffer.from(read(p)).toString('base64'));

let failed = 0;
const ok = (label, cond, detail = '') => {
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); failed++; }
};
const eq = (label, a, b) => ok(label, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const near = (label, got, want, tol) => ok(label,
  Array.isArray(got) && got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= tol),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)} ± ${tol}`);
const section = (t) => console.log(`${t}:`);

const SB = await load('static/js/sailboat3d.js');
// rival3d.js imports ./sailboat3d.js: point that import at the same data: URL
const sbUrl = 'data:text/javascript;base64,' + Buffer.from(read('static/js/sailboat3d.js')).toString('base64');
const RV = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/rival3d.js').replace("from './sailboat3d.js'", `from '${sbUrl}'`)).toString('base64'));
const glbFile = (p) => { const b = readFileSync(join(ROOT, p)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

// a glTF binary from plain arrays: makeGlb({ nodes, meshes: [{ pos, idx, col?, colType? }], materials: [name] })
// nodes are glTF nodes as written (name, mesh, children, translation, rotation, scale)
function makeGlb({ nodes, meshes, materials = ['m'] }) {
  const chunks = [], views = [], accessors = [];
  const put = (typed, target) => { const off = chunks.reduce((n, c) => n + c.byteLength, 0); const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    const pad = Buffer.alloc((4 - b.length % 4) % 4); chunks.push(Buffer.concat([b, pad])); views.push({ buffer: 0, byteOffset: off, byteLength: b.length, target }); return views.length - 1; };
  const acc = (typed, type, componentType, extra = {}) => { accessors.push({ bufferView: put(typed), componentType, count: typed.length / { SCALAR: 1, VEC3: 3, VEC4: 4 }[type], type, ...extra }); return accessors.length - 1; };
  const gm = meshes.map((m) => {
    const attributes = { POSITION: acc(Float32Array.from(m.pos), 'VEC3', 5126) };
    if (m.nrm) attributes.NORMAL = acc(Float32Array.from(m.nrm), 'VEC3', 5126);
    if (m.col) attributes.COLOR_0 = m.colType === 'u8' ? acc(Uint8Array.from(m.col), 'VEC3', 5121, { normalized: true }) : acc(Float32Array.from(m.col), 'VEC3', 5126);
    return { primitives: [{ attributes, indices: acc(Uint16Array.from(m.idx), 'SCALAR', 5123), material: 0 }] };
  });
  const bin = Buffer.concat(chunks);
  const json = { asset: { version: '2.0' }, scenes: [{ nodes: nodes.map((_, i) => i).filter((i) => !nodes.some((n) => (n.children || []).includes(i))) }],
    nodes, meshes: gm, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }],
    materials: materials.map((name) => ({ name, pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 1, 1], roughness: 0.4, metallicFactor: 0.1, roughnessFactor: 0.4 } })) };
  let jb = Buffer.from(JSON.stringify(json)); jb = Buffer.concat([jb, Buffer.alloc((4 - jb.length % 4) % 4, 0x20)]);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jb.length + 8 + bin.length, 8);
  jh.writeUInt32LE(jb.length, 0); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  const all = Buffer.concat([head, jh, jb, bh, bin]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

// ─────────────────────────────────────────────────────────────────────────────
section('TYPON_LINES and typonAnchors');
{
  const { TYPON_LINES, linesFns, typonAnchors, ANCHOR_NAMES } = SB;
  ok('sailboat3d.js exports TYPON_LINES, linesFns, typonAnchors, ANCHOR_NAMES',
    !!TYPON_LINES && typeof linesFns === 'function' && typeof typonAnchors === 'function' && Array.isArray(ANCHOR_NAMES));
  if (TYPON_LINES && typonAnchors && linesFns && ANCHOR_NAMES) {
    eq('anchor names', Object.keys(typonAnchors()).join(), ANCHOR_NAMES.join());
    const a = typonAnchors(), F = linesFns(TYPON_LINES);
    near('gooseneck', a.gooseneck, [0, F.sheer(0.4) + 1.55, F.Z(6.45)], 0.001);
    near('masthead', a.masthead, [0, F.sheer(0.4) + 19.0, F.Z(6.45)], 0.001);          // TOP = DECK + 19.0
    ok('crew on the port side', a.crew_trim_fwd[0] < 0 && a.crew_helm[0] < 0);
    ok('typonAnchors needs no THREE', !/THREE/.test(typonAnchors.toString()));
    // P49: the deck edge is one smooth curve: HB's slope never increases from stem to stern (a wave in at the quarter).
    // 0.01: above the noise of HB's mm rounding over 0.25 m steps, well below the old wave (+0.06)
    const hb = TYPON_LINES.HB, sl = hb.slice(1).map(([z, m], i) => (m - hb[i][1]) / (z - hb[i][0]));
    const bad = sl.slice(1).map((v, i) => [hb[i + 1][0], v - sl[i]]).filter(([, d]) => d > 0.01);
    ok('HB is one convex curve: its slope never increases (P49)', bad.length === 0, `slope rises at ${bad.map(([z, d]) => `${z} m (+${d.toFixed(3)})`).join(', ')}`);
    ok('traveller ends mirror each other', a.traveller_port[0] === -a.traveller_stbd[0] && a.traveller_port[0] < 0);
    eq('LOA in the tables', TYPON_LINES.LOA, SB.LOA);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
section('tools/boat_lines.mjs: the tables as JSON for Blender');
{
  let j = null;
  try { j = JSON.parse(execFileSync('node', ['tools/boat_lines.mjs'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); }
  catch (e) { ok('boat_lines.mjs runs and prints JSON', false, String(e.message).split('\n')[0]); }
  if (j) {
    eq('lines LOA', j.lines.LOA, 14.58);
    eq('anchor count', Object.keys(j.anchors).length, 16);   // 15 + wheel_hub (Take Helm)
    eq('gooseneck as typonAnchors gives it', JSON.stringify(j.anchors.gooseneck), JSON.stringify(SB.typonAnchors().gooseneck));
    eq('anchorNames', j.anchorNames.join(), SB.ANCHOR_NAMES.join());
    eq('source', j.source, 'static/js/sailboat3d.js');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
section('parseGlb: the rival models parse as before (golden, recorded before parseGlbScene)');
{
  // per part: node, material, vertex count, sum of positions (3 dp), index count
  const GOLDEN = {
    'static/models/j105.glb': [["Hull","hull_white",2238,6621.218,13104],["BootStripe","boot_navy",480,706.419,2124],["Deck","deck_grey",680,2511.79,3552],["Cabin","cabin_white",91,387.061,456],["CabinWindows","window_dark",72,268.2,192],["Cockpit","deck_grey",618,-398.328,618],["Companionway","window_dark",72,124.74,72],["Keel","keel_grey",113,107.432,567],["Bulb","lead_grey",291,49.988,1632],["Rudder","keel_grey",85,-258.521,405],["Mast","aluminium",28,295.327,144],["Boom","aluminium",42,145.907,168],["Spreaders","aluminium",80,898.463,384],["Bowsprit","aluminium",24,208.896,120],["Mainsail","sail_cloth",195,2018.457,1008],["Jib","sail_cloth",195,2208.415,1008],["Spinnaker","spinnaker",357,4001.183,1920],["StandingRigging","rigging_dark",238,1898.807,612],["Wheel","hardware_dark",748,-479.205,2004],["Winches","hardware_dark",368,418.005,1344],["StanchionsLifelines","aluminium",512,1641.789,1728],["Pulpits","aluminium",198,919.832,528],["Hatches","window_dark",72,508.998,72],["GrabRails","aluminium",120,449.858,312]],
    'static/models/sailboat.glb': [["Sailboat","Gelcoat_White",2824,6094.97,12696],["Sailboat","Gelcoat_Navy",521,1071.203,1560],["Sailboat","Antifouling",743,981.415,4104],["Sailboat","Antifouling_Black",408,52.167,1920],["Sailboat","Deck",1701,4436.035,8772],["Sailboat","Teak",340,159.679,1032],["Sailboat","Stainless",6328,18350.781,21228],["Sailboat","Aluminium",268,3005.85,804],["Sailboat","Windscreen",96,277.92,324],["Sailboat","Glass_Dark",72,172.158,180],["Sailboat","Lamp_Red",96,697.96,324],["Sailboat","Lamp_Green",96,719.08,324],["Sailboat","Lamp_White",102,1473.9,420],["Sailboat","Sailcloth",221,2007.672,1170],["Boom","Aluminium",96,255.84,324],["Boom","Dark_Metal",96,444.48,324],["Boom","Black_Plastic",288,2118.361,972],["Boom","Sailcloth",287,2288.156,1548],["Rudder","Antifouling_Black",70,-165.543,192],["Rudder","Teak",96,-52.855,324],["Rudder","Stainless",42,-62.58,120]],
  };
  for (const [file, want] of Object.entries(GOLDEN)) {
    const got = RV.parseGlb(glbFile(file)).map((p) => [p.node, p.material, p.pos.length / 3, +p.pos.reduce((a, v) => a + v, 0).toFixed(3), p.idx.length]);
    eq(`${file}: ${want.length} parts, unchanged`, JSON.stringify(got), JSON.stringify(want));
    ok(`${file}: parts keep today's shape { node, material, pos, idx }`, RV.parseGlb(glbFile(file)).every((p) => Object.keys(p).join() === 'node,material,pos,idx'));
  }
}

section('parseGlbScene: nested transforms, empty nodes, vertex colours');
{
  ok('rival3d.js exports parseGlbScene', typeof RV.parseGlbScene === 'function');
  if (typeof RV.parseGlbScene === 'function') {
    const s = Math.SQRT1_2;
    const glb = makeGlb({
      nodes: [
        { name: 'parent', rotation: [0, s, 0, s], children: [1, 2] },              // 90° about y
        { name: 'child', mesh: 0, translation: [1, 0, 0] },
        { name: 'gooseneck', translation: [0, 2, 3] },                             // no mesh: an anchor
        { name: 'scaled', mesh: 1, translation: [0, 1, 0], scale: [2, 2, 2] },
      ],
      meshes: [
        { pos: [0, 0, 0, 0, 1, 0, 0, 0, 1], idx: [0, 1, 2], col: [255, 128, 0, 255, 128, 0, 255, 128, 0], colType: 'u8', nrm: [1, 0, 0, 1, 0, 0, 1, 0, 0] },
        { pos: [1, 0, 0, 0, 1, 0, 0, 0, 1], idx: [0, 1, 2], col: [0.1, 0.2, 0.3, 0.1, 0.2, 0.3, 0.1, 0.2, 0.3] },
      ],
      materials: ['navy'],
    });
    const sc = RV.parseGlbScene(glb), child = sc.parts.find((p) => p.node === 'child');
    near('a child of a node turned 90° about y, moved [1,0,0], lands at x 0, z -1', child && [...child.pos.slice(0, 3)], [0, 0, -1], 1e-6);
    near('the anchor of a node with no mesh, at its world position (the parent turns it)', sc.anchors.gooseneck, [3, 2, 0], 1e-6);
    ok('the parent, with no mesh but children with meshes, is an anchor too', !!sc.anchors.parent);
    near('COLOR_0 as normalised unsigned bytes', child && [...child.col.slice(0, 3)], [1, 128 / 255, 0], 1e-3);
    near('a normal turns with its node', child && child.nrm && [...child.nrm.slice(0, 3)], [0, 0, -1], 1e-6);
    const sp = sc.parts.find((p) => p.node === 'scaled');
    near('scale and translation', sp && [...sp.pos.slice(0, 3)], [2, 1, 0], 1e-6);
    near('COLOR_0 as floats', sp && [...sp.col.slice(0, 3)], [0.1, 0.2, 0.3], 1e-6);
    eq('the part has its world matrix (16 numbers)', child && child.matrix.length, 16);
    near('materials by name: colour, roughness, metalness', sc.materials.navy && [...sc.materials.navy.color, sc.materials.navy.roughness, sc.materials.navy.metalness], [0.5, 0.25, 1, 0.4, 0.1], 1e-6);
    ok('parseGlb of the same file keeps its shape', RV.parseGlb(glb).every((p) => Object.keys(p).join() === 'node,material,pos,idx'));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
section('static/models/typon.glb: the Blender hull (tools/build_boat.py)');
{
  const file = 'static/models/typon.glb';
  ok(`${file} exists`, existsSync(join(ROOT, file)));
  if (existsSync(join(ROOT, file)) && typeof RV.parseGlbScene === 'function') {
    const sc = RV.parseGlbScene(glbFile(file)), names = new Set(sc.parts.map((p) => p.node));
    for (const n of ['hull', 'keel', 'rudder', 'propeller']) ok(`node ${n}`, names.has(n));
    const box = (parts) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p.pos[i + k]); hi[k] = Math.max(hi[k], p.pos[i + k]); }
      return { lo, hi }; };
    const hull = box(sc.parts.filter((p) => p.node === 'hull')), keel = box(sc.parts.filter((p) => p.node === 'keel'));
    const maxHB = Math.max(...SB.TYPON_LINES.HB.map(([, m]) => m));
    const near1 = (label, got, want) => ok(label, Math.abs(got - want) <= 0.01, `got ${got.toFixed(4)}, want ${want} ± 0.01`);
    near1('hull length (stem to transom tip)', hull.hi[2] - hull.lo[2], 14.58);
    near1('hull beam = 2 · max(HB)', hull.hi[0] - hull.lo[0], 2 * maxHB);
    near1('draft (lowest point of the keel)', -keel.lo[1], 2.33);
    near1('the bow at -z, as in the model frame', hull.lo[2], -SB.LOA / 2);

    // the body: where the code hangs the moving parts. A table edit without a rebuild of typon.glb fails here,
    // before the crew float on the page (rebuild: blender -b --python-exit-code 1 -P tools/build_boat.py)
    const want = SB.typonAnchors();
    for (const n of SB.ANCHOR_NAMES) near(`anchor ${n} in typon.glb, within 1 cm of typonAnchors()`, sc.anchors[n] && sc.anchors[n].map((v) => +v.toFixed(4)), want[n], 0.01);
    for (const n of ['pole_stowed_port', 'pole_stowed_stbd']) ok(`node ${n}`, names.has(n));
    // any table edit, not only one that moves an anchor (P48): the file records the SHA-1 of the tables it was
    // built from (boat_lines.mjs's output, in the scene's extras)
    const glb = readFileSync(join(ROOT, file)), jl = glb.readUInt32LE(12), gj = JSON.parse(glb.subarray(20, 20 + jl).toString());
    const built = gj.scenes?.[gj.scene || 0]?.extras?.typon_lines_sha1;
    const now = createHash('sha1').update(execFileSync('node', ['tools/boat_lines.mjs'], { cwd: ROOT })).digest('hex');
    eq('typon.glb was built from the current TYPON_LINES (else: blender -b --python-exit-code 1 -P tools/build_boat.py)', built, now);
    const bytes = readFileSync(join(ROOT, file)).length, tris = sc.parts.reduce((t, p) => t + p.idx.length / 3, 0);
    ok(`typon.glb ≤ 3.5 MB (${(bytes / 1e6).toFixed(2)} MB)`, bytes <= 3.5e6);       // 3 MB until the teak planks (texture + UVs) and horn cleats
    ok(`≤ 150 000 triangles (${tris})`, tris <= 150000);
    const bare = sc.parts.filter((p) => !p.col).map((p) => p.node);
    ok('every mesh has its baked occlusion (COLOR_0)', bare.length === 0, `no COLOR_0: ${[...new Set(bare)].join(', ')}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
section('typon3d.js: loading the model fails loudly, so the page can fall back to the code-built boat');
{
  const src = read('static/js/typon3d.js');
  const rvUrl = 'data:text/javascript;base64,' + Buffer.from(read('static/js/rival3d.js').replace("from './sailboat3d.js'", `from '${sbUrl}'`)).toString('base64');
  const T3 = await import('data:text/javascript;base64,' + Buffer.from(src.replace("from './sailboat3d.js'", `from '${sbUrl}'`).replace("from './rival3d.js'", `from '${rvUrl}'`).replace("from './spray.js'", `from 'data:text/javascript;base64,${Buffer.from(read('static/js/spray.js')).toString('base64')}'`)).toString('base64'));
  const realFetch = globalThis.fetch;
  const rejects = async (label, fetchImpl, want) => {
    globalThis.fetch = fetchImpl;
    try { await T3.loadTyponBody(); ok(label, false, 'resolved'); }
    catch (e) { ok(label, want.test(e.message), `message: ${e.message}`); }
    finally { globalThis.fetch = realFetch; }
  };
  await rejects('HTTP 404 rejects, naming typon.glb', async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }), /typon\.glb.*404/);
  const good = glbFile('static/models/typon.glb');
  await rejects('a truncated file rejects, naming typon.glb', async () => ({ ok: true, status: 200, arrayBuffer: async () => good.slice(0, 1000) }), /typon\.glb/);
  await rejects('a network error rejects, naming typon.glb', async () => { throw new TypeError('Failed to fetch'); }, /typon\.glb/);
  globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => good });
  try {
    const sc = await T3.loadTyponBody();
    const nodes = new Set(sc.parts.map((p) => p.node));
    ok('the body holds the hull-stage nodes and the two stowed poles', ['hull', 'keel', 'rudder', 'propeller', 'stripes', 'pole_stowed_port', 'pole_stowed_stbd'].every((n) => nodes.has(n)), [...nodes].join());
    ok('every material in it is one the page maps', sc.parts.every((p) => p.material in T3.TYPON_MATERIALS), [...new Set(sc.parts.map((p) => p.material))].join());
  } catch (e) { ok('the real file loads', false, e.message); }
  finally { globalThis.fetch = realFetch; }
  ok('sailboat3d.js: makeSailboat takes body', /\bbody\s*=\s*null/.test(read('static/js/sailboat3d.js')));
  ok('the page passes body (not the old hullModel)', /body: typonBody \? makeTyponBody\(THREE, typonBody\)/.test(read('static/replay3d.html')) && !/hullModel/.test(read('static/replay3d.html') + read('static/js/sailboat3d.js')));
  ok('replay3d.html falls back with one "typon model:" warning', /loadTyponBody\(\)\.catch\(e => \(console\.warn\('typon model:'/.test(read('static/replay3d.html')));
}

// ─────────────────────────────────────────────────────────────────────────────
// The genoa inside the lifelines upwind (the owner): under JIB_INSIDE_AWA apparent its clew sits over the
// inner track, the sheet led through the inner car; from there out, the outer track and the old angles.
section('genoa lead by apparent wind');
{
  const { trimFor, awaOf, JIB_INSIDE_AWA, JIB_INNER_MAX, JIB_UPWIND, TYPON_LINES, sheetLeadFor } = SB;
  eq('the rule is 50° apparent', JIB_INSIDE_AWA, 50);
  ok('close-hauled (TWA 40, AWA 28): the clew at the rail, JIB_UPWIND to +0.3°', trimFor(40, 28).jib >= JIB_UPWIND && trimFor(40, 28).jib <= JIB_UPWIND + 0.3, JSON.stringify(trimFor(40, 28)));
  ok('just under 50° apparent: still close-hauled', trimFor(75, 49.9).jib <= JIB_UPWIND + 0.3);
  ok('50° apparent and over: outside, the old angle', trimFor(75, 50).jib === trimFor(75).jib && trimFor(75, 50).jib > JIB_INNER_MAX);
  ok('no apparent angle known: the old angle', trimFor(40).jib === 13 + 5 * 0.3);
  ok('awaOf: 12 kn at 40° true, 6.5 kn boat speed is about 27° apparent', Math.abs(awaOf(40, 12, 6.5) - 26.7) < 1, awaOf(40, 12, 6.5));
  const inner = TYPON_LINES.sheet.tracks[1], lead = sheetLeadFor(true)[0], outer = sheetLeadFor(false)[0];
  ok('the inner lead is on the inner track', Math.abs(lead[0] - (inner[0][1] + (inner[1][1] - inner[0][1]) * (TYPON_LINES.sheet.LEAD - inner[0][0]) / (inner[1][0] - inner[0][0]))) < 0.01, JSON.stringify(lead));
  ok('the inner lead is inboard of the outer', lead[0] < outer[0] - 0.2);
}

section('ropes: the sheet round the primary');
{
  const { winchWrap, sheetLeadFor, ropeTube, ROPE, TYPON_LINES: L, linesFns } = SB, { S, Z } = linesFns(L), w = winchWrap();
  const [WX, WZ] = L.sheet.winch, r = L.winches.top.find(([zb]) => zb === WZ)[2], base = S(WZ) + L.TH + 0.03;
  const turns = w.path.slice(0, 16 * ROPE.TURNS + 1), d = q => Math.hypot(q[0] - WX, q[2] - Z(WZ));
  ok('the lead ends where the wrap starts', sheetLeadFor(false).at(-1).every((v, i) => v === w.entry[i]));
  ok('the turns lie on the drum (its radius plus the rope\'s)', turns.every(q => d(q) > r * 0.72 && d(q) < r * 0.82 + 2 * ROPE.R), d(turns[0]));
  ok('between the base and the tailer', turns.every(q => q[1] > base + 0.03 && q[1] < base + 0.15));
  const P = SB.typonAnchors().sheet_block_stbd, t = [w.path[1][0] - w.path[0][0], w.path[1][2] - w.path[0][2]];
  ok('it meets the drum along the line from the turning block', (t[0] * (w.entry[0] - P[0]) + t[1] * (w.entry[2] - P[2])) / Math.hypot(...t) / Math.hypot(w.entry[0] - P[0], w.entry[2] - P[2]) > 0.95);
  const tube = ropeTube(w.path);
  ok('the tube: a ring of 7 a point, v along in circumferences', tube.pos.length === w.path.length * 7 * 3 && tube.uv.at(-1) > 100);
}

// ─────────────────────────────────────────────────────────────────────────────
// Take Helm phase 2: the wheel is a part of its own, hung at its hub, so the app can turn it
section('the wheel, a part of its own');
{
  const hub = SB.typonAnchors().wheel_hub;
  ok('typonAnchors has wheel_hub', Array.isArray(hub) && hub.length === 3, JSON.stringify(hub));
  ok('wheel_hub is one of ANCHOR_NAMES', SB.ANCHOR_NAMES.includes('wheel_hub'));
  if (Array.isArray(hub) && typeof RV.parseGlbScene === 'function') {
    const sc = RV.parseGlbScene(glbFile('static/models/typon.glb')), wheel = sc.parts.filter((p) => p.node === 'wheel');
    ok('typon.glb has a wheel node', wheel.length > 0);
    let far = 0;
    for (const p of wheel) for (let i = 0; i < p.pos.length; i += 3) far = Math.max(far, Math.hypot(p.pos[i] - hub[0], p.pos[i + 1] - hub[1], p.pos[i + 2] - hub[2]));
    ok('the wheel is round the hub (every point within 0.65 m)', wheel.length > 0 && far <= 0.65, `${far.toFixed(3)} m`);
    ok('the axle stays in the fittings, not the wheel', !wheel.some((p) => { for (let i = 2; i < p.pos.length; i += 3) if (p.pos[i] < hub[2] - 0.1) return true; return false; }));
  }
  ok('makeSailboat hangs the body\'s wheel on a pivot at the hub', /nodes\.wheel/.test(read('static/js/sailboat3d.js')) && /wheel_hub/.test(read('static/js/sailboat3d.js')));
  ok('export_ar exports the wheel as a part', /\bwheel\b[^\n]*exportParts|exportParts\([^)]*\bwheel\b/.test(read('tools/export_ar.mjs')));
}

// Typon's worn sails: one pixel source for the page and the Vision/AR export (no canvas, so Node draws them too)
{
  console.log('sailPixels: the sails\' cloth, shared by the page and export_ar.mjs:');
  const { W, H, px } = SB.sailPixels('jib'), at = (x, y) => px[(y * W + x) * 4];
  ok('the jib\'s cloth is 512 x 1024 RGBA', W === 512 && H === 1024 && px.length === W * H * 4);
  const row = y => { let t = 0; for (let x = 20; x < W - 40; x++) t += at(x, y); return t / (W - 60); };   // across the sail, so mottling averages out
  const seamRow = Math.round((1 - 0.36) * H), near = Math.min(...[-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map(d => row(seamRow + d)));
  const cloth = (row(seamRow - 25) + row(seamRow + 25)) / 2;
  ok('tri-radial: the band\'s crosscut seam is stitched darker than the cloth beside it', near < cloth - 8, `${near.toFixed(1)} vs ${cloth.toFixed(1)}`);
  const y = Math.round((1 - 0.85) * H), xs = [...Array(W - 60).keys()].map(x => at(x + 20, y)).sort((a, b) => a - b);
  let dips = 0; for (let x = 21; x < W - 40; x++) if (at(x, y) < xs[xs.length >> 1] - 25 && at(x - 1, y) >= xs[xs.length >> 1] - 25) dips++;
  ok('tri-radial: the head\'s fan crosses a row high up as 6 seams', dips >= 6 && dips <= 14, `${dips} stitch rows`);
  ok('the foot is greyed', at(256, H - 2) < at(256, H / 2) - 10);
  ok('export_ar.mjs sends the same pixels to the Vision and AR models', /SB\.SAIL_PIXELS/.test(read('tools/export_ar.mjs')));
}

// ─────────────────────────────────────────────────────────────────────────────
console.log();
console.log(failed ? `${failed} failed` : 'all passed');
if (failed) process.exit(1);
