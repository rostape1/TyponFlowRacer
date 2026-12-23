/**
 * A simple Swan 47-ish sailboat for the 3D replay (static/replay3d.html), built from basic shapes.
 * Shared on purpose: an AR export can build the same model from this file, as the flight
 * tracker's export_plane.mjs does with its 777.
 *
 * Units are metres. x = starboard, y = up from the waterline, bow toward -z.
 * The returned group has rotation order 'YXZ', so rotation.y is the heading (use -hdg) and
 * rotation.z is the heel (use -heel: + heel is to starboard, as logged).
 * userData.setSails(boomDeg, jibDeg, spinLead): + swings the sail out to starboard, - to port;
 * spinLead null takes the spinnaker down (and puts the jib back).
 * Typon is a Sparkman & Stephens Swan 47, hull 47/014, built February 1976: 14.58 m (47'10") long, beam 4.19 m,
 * draft 2.33 m; masthead 19.0 m and boom 1.55 m above the sheer (Typon's ORC certificate: BAS, P). The hull outline,
 * the keel, the rudder and the mast's place are measured off the published sail plan, inboard profile and deck plan,
 * the sections and the canoe body off the S&S construction plan (all reference only, not in the repo): TYPON_LINES.
 * On the 3D page Typon's body comes from Blender (static/models/typon.glb, built from the same tables). The rig (masthead, two
 * spreaders, an overlapping genoa), stripes and sail marks follow photos of Typon. The trim is
 * illustrative, not measured.
 */
export const LOA = 14.58;

// Colours, one place for the 3D page and the AR export. Typon keeps her red and white kite; each rival
// gets a solid kite that stands out from its hull. Rivals take these in race-file order.
// Typon (from a photo): white hull, navy boot, cove and sheer stripes; navy draft stripes, TYPON and her sail
// number on the sails (marks). Rivals get no marks.
export const OWN_STYLE = { hull: 0xf4f6f9, stripe: 0x1b2a4a, kite: [0xe3121b, 0xf4f2ee], marks: 0x1b2a4a, name: 'white hull, navy stripes, red and white kite' };
// Hulls are real boat colours; the kites are what tell the boats apart (the white rival from Typon too).
export const RIVAL_STYLES = [
    { hull: 0x1b2a4a, stripe: 0xffffff, kite: [0xf1c40f, 0xf1c40f], name: 'dark blue hull, yellow kite' },
    { hull: 0xf4f6f9, stripe: 0xb22222, kite: [0x27ae60, 0x27ae60], name: 'white hull, green kite' },
    { hull: 0x1c1c1e, stripe: 0xffffff, kite: [0xe67e22, 0xe67e22], name: 'black hull, orange kite' },
    { hull: 0xa82424, stripe: 0xffffff, kite: [0x5dade2, 0x5dade2], name: 'red hull, light blue kite' },
    // a bigger fleet (a race tracker's): mostly white, with a few more dark blue, black and red
    { hull: 0xf4f6f9, stripe: 0x1b2a4a, kite: [0x8e44ad, 0x8e44ad], name: 'white hull, purple kite' },
    { hull: 0xf4f6f9, stripe: 0x1c1c1e, kite: [0xe74c3c, 0xe74c3c], name: 'white hull, red kite' },
    { hull: 0x1b2a4a, stripe: 0xffffff, kite: [0xecf0f1, 0xecf0f1], name: 'dark blue hull, white kite' },
    { hull: 0xf4f6f9, stripe: 0x2471a3, kite: [0xf1c40f, 0xf1c40f], name: 'white hull, yellow kite' },
    { hull: 0xf4f6f9, stripe: 0xb22222, kite: [0x1abc9c, 0x1abc9c], name: 'white hull, teal kite' },
    { hull: 0xa82424, stripe: 0xffffff, kite: [0xecf0f1, 0xecf0f1], name: 'red hull, white kite' },
    { hull: 0xf4f6f9, stripe: 0x1b2a4a, kite: [0xe67e22, 0xe67e22], name: 'white hull, orange kite' },
    { hull: 0x1c1c1e, stripe: 0xffffff, kite: [0xf1c40f, 0xf1c40f], name: 'black hull, yellow kite' },
    { hull: 0xf4f6f9, stripe: 0x1c1c1e, kite: [0x5dade2, 0x5dade2], name: 'white hull, light blue kite' },
    { hull: 0xf4f6f9, stripe: 0xb22222, kite: [0x27ae60, 0x27ae60], name: 'white hull, green kite' },
];
// Typon's spinnaker panels (from a race photo of her, reference only): u across 0..1, v foot to head;
// true = red. A red panel down from the head, a white band (sail number and eagle, clear of the red), then red below with
// white edges and a white chevron pointing up.
// the eagle on it, wings raised, head turned to its right (to the left seen from ahead): an outline, x across
// (- = the eagle's right), y up, about 1 wide
const EAGLE = [[-0.02, 0.7], [0.04, 0.62], [0.06, 0.52], [0.1, 0.5], [0.48, 0.82], [0.42, 0.7], [0.46, 0.66], [0.36, 0.56],
    [0.4, 0.52], [0.28, 0.42], [0.3, 0.38], [0.14, 0.32], [0.12, 0.22], [0.26, 0.2], [0.28, 0.16], [0.1, 0.15], [0.12, 0.04],
    [0, 0.08], [-0.12, 0.04], [-0.1, 0.15], [-0.28, 0.16], [-0.26, 0.2], [-0.12, 0.22], [-0.14, 0.32], [-0.3, 0.38],
    [-0.28, 0.42], [-0.4, 0.52], [-0.36, 0.56], [-0.46, 0.66], [-0.42, 0.7], [-0.48, 0.82], [-0.1, 0.5], [-0.08, 0.58],
    [-0.16, 0.6], [-0.1, 0.66]];
const typonKite = (u, v) => {
    const c = Math.abs(u - 0.5);
    if (v > 0.78) return c < 0.17;
    if (v > 0.44 || c > 0.42) return false;
    return Math.abs(v - (0.3 - 0.5 * c)) > 0.055;
};
export const styleFor = (own, rivalIndex) => own ? OWN_STYLE : RIVAL_STYLES[rivalIndex % RIVAL_STYLES.length];

// The laid teak deck: planks fore and aft with black caulking between them and a little grain, drawn once
// on a canvas as 1 m of deck (u = metres across, v = metres along). Far out, mipmapping blends it back into
// the plain weathered-teak colour. Browser only: the AR export runs in Node, has no canvas, and keeps the
// flat colour (on a diorama's boats the seams would be far too small to see).
let teakTex;
// Typon's sails as worn Dacron (from race photos of her): off-white cloth, faintly mottled; crosscut panels,
// each seam a darker double stitch; tapes along the luff, leech and foot; layered patches at the head, tack and
// clew; on the main four batten pockets in from the leech, and faint creases fanning from the clew; the foot
// greyed by the deck. A canvas, u luff (0) to leech, v foot (0) to head (1); leechU(v) is where the leech is.
// Browser only, like teakTexture (the AR export keeps plain cloth)
// The spars (the owner: more matte, some wear): dull anodised aluminium, faint scratches along them, dull
// blotches of oxidation, and rubbed bands where gear sits (bands: [v, half-width], v along the spar 0..1). A
// canvas, u round the tube, v along it, multiplied over the spar's own colour; browser only (the AR export
// keeps the plain colour, with the matte finish). The boom's here; the mast's in typon3d.js (on the .glb's UVs)
export function wornSparTexture(THREE, bands, H = 1024, seed = 7) {
    if (typeof document === 'undefined') return null;
    const W = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'), rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, n = H / 1024;
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 90 * n; i++) {                                    // oxidation: soft dull blotches
        const px = W * rnd(), py = H * rnd(), r = 8 + 40 * rnd(), g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, `rgba(95,92,85,${0.05 + 0.08 * rnd()})`); g.addColorStop(1, 'rgba(95,92,85,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 160 * n; i++) {                                   // scratches, mostly along the spar
        const px = W * rnd(), py = H * rnd(), l = 10 + 70 * rnd(), a = (rnd() - 0.5) * 0.25;
        x.strokeStyle = rnd() < 0.6 ? `rgba(255,255,255,${0.25 + 0.3 * rnd()})` : `rgba(70,70,70,${0.08 + 0.1 * rnd()})`;
        x.lineWidth = 0.6 + rnd(); x.beginPath(); x.moveTo(px, py); x.lineTo(px + l * Math.sin(a), py + l * Math.cos(a)); x.stroke();
    }
    for (const [v, w] of bands) {                                         // rubbed bands
        const g = x.createLinearGradient(0, (1 - v - w) * H, 0, (1 - v + w) * H);
        g.addColorStop(0, 'rgba(80,80,78,0)'); g.addColorStop(0.5, 'rgba(80,80,78,0.18)'); g.addColorStop(1, 'rgba(80,80,78,0)');
        x.fillStyle = g; x.fillRect(0, (1 - v - w) * H, W, 2 * w * H);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
}
export const SPAR_WORN = 0xc4c9ce;   // the worn spars' colour (boom and mast)
let boomM;
function boomMaterial(THREE) {        // the boom: rubbed by the vang, the mainsheet bail and the outhaul
    return (boomM ??= surface(THREE, SPAR_WORN, 'spar_worn', { map: wornSparTexture(THREE, [[0.12, 0.03], [0.6, 0.05], [0.97, 0.03]]) }));
}

// Typon's sails as worn Dacron: crosscut seams with their stitching, luff, leech and foot tapes, corner patches,
// batten pockets and clew creases on the main, a greyed foot, soft mottling. Plain pixels (RGBA, top row the
// head), so the page and the Vision export (export_ar.mjs SAIL_PIXELS) draw the very same cloth.
export const SAIL_PIXELS = {};                       // kind -> { W, H, px }, once each
export function sailPixels(kind, leechU = () => 1, W = 512, H = 1024) {
    if (SAIL_PIXELS[kind]) return SAIL_PIXELS[kind];
    const px = new Float32Array(W * H * 3).fill(0);
    for (let i = 0; i < W * H; i++) { px[i * 3] = 251; px[i * 3 + 1] = 250; px[i * 3 + 2] = 246; }
    const X = u => u * W, Y = v => (1 - v) * H;
    let seed = kind === 'main' ? 11 : 23; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const blend = (i, r, g, b, a) => { if (a <= 0) return; const k = i * 3; px[k] += (r - px[k]) * a; px[k + 1] += (g - px[k + 1]) * a; px[k + 2] += (b - px[k + 2]) * a; };
    for (let n = 0; n < 260; n++) {                                     // mottling: big soft blotches, a few % either way
        const cx = W * rnd(), cy = H * rnd(), r = 30 + 90 * rnd(), [cr, cg, cb] = rnd() < 0.5 ? [120, 112, 95] : [255, 255, 255], a0 = 0.025 + 0.03 * rnd();
        for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(H, Math.ceil(cy + r)); y++)
            for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(W, Math.ceil(cx + r)); x++) {
                const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d2 = dx * dx + dy * dy; if (d2 < r * r) blend(y * W + x, cr, cg, cb, a0 * (1 - Math.sqrt(d2) / r));
            }
    }
    const mask = new Float32Array(W * H);
    const stroke = (pts, w, [r, g, b, a]) => {                         // a polyline w px wide, each pixel once
        const P = pts.map(([u, v]) => [X(u), Y(v)]), h = w / 2 + 0.5;
        const bx0 = Math.max(0, Math.floor(Math.min(...P.map(p => p[0])) - h)), bx1 = Math.min(W, Math.ceil(Math.max(...P.map(p => p[0])) + h));
        const by0 = Math.max(0, Math.floor(Math.min(...P.map(p => p[1])) - h)), by1 = Math.min(H, Math.ceil(Math.max(...P.map(p => p[1])) + h));
        for (let s = 1; s < P.length; s++) {
            const [x0, y0] = P[s - 1], [x1, y1] = P[s], dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
            for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - h)); y < Math.min(H, Math.ceil(Math.max(y0, y1) + h)); y++)
                for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - h)); x < Math.min(W, Math.ceil(Math.max(x0, x1) + h)); x++) {
                    const t = Math.max(0, Math.min(1, ((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / L2));
                    const ex = x + 0.5 - x0 - t * dx, ey = y + 0.5 - y0 - t * dy, c = Math.max(0, Math.min(1, h - Math.sqrt(ex * ex + ey * ey)));
                    if (c > mask[y * W + x]) mask[y * W + x] = c;
                }
        }
        for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) { const i = y * W + x; if (mask[i]) { blend(i, r, g, b, a * mask[i]); mask[i] = 0; } }
    };
    const seamLine = pts => {                                           // a seam: a little overlap and two stitch rows
        stroke(pts, 7, [110, 100, 80, 0.08]);
        for (const s of [-1, 1]) {
            const Q = pts.map(([u, v], i) => {                          // offset across the seam's own direction
                const [u0, v0] = pts[Math.max(0, i - 1)], [u1, v1] = pts[Math.min(pts.length - 1, i + 1)];
                const dx = (u1 - u0) * W, dy = (v1 - v0) * H, L = Math.hypot(dx, dy) || 1;
                return [u - s * 2.2 * dy / L / W, v + s * 2.2 * dx / L / H];
            });
            stroke(Q, 1, [90, 85, 70, 0.24]);
        }
    };
    // tri-radial, as Typon's sails are cut: panels fan out from the head, the clew and the tack, with a band
    // of crosscut panels across the middle where the three fans meet
    const LOW = 0.36, HIGH = 0.7, lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const head = [leechU(1) * 0.5, 1], clew = [leechU(0), 0], tack = [0, 0];
    for (const v of [LOW, HIGH]) seamLine([[0, v], [leechU(v), v]]);
    for (let k = 1; k < 4; k++) { const v = LOW + (HIGH - LOW) * k / 4; seamLine([[0, v], [leechU(v), v]]); }
    for (let k = 1; k < 7; k++) seamLine([head, [leechU(HIGH) * k / 7, HIGH]]);          // the head's fan
    const split = [leechU(0) * 0.42, 0];                                                 // where the clew's and tack's fans meet on the foot
    seamLine([[leechU(LOW) * 0.42, LOW], split]);
    for (let k = 1; k < 6; k++) seamLine([clew, lerp([leechU(LOW) * 0.42, LOW], [leechU(LOW), LOW], k / 6)]);   // the clew's fan
    for (let k = 1; k < 3; k++) seamLine([clew, lerp(split, [leechU(LOW) * 0.42, LOW], k / 3)]);
    for (let k = 1; k < 3; k++) seamLine([tack, lerp([0, LOW], [leechU(LOW) * 0.42, LOW], k / 3)]);          // the tack's fan
    const edge = [];                                                      // luff, leech, foot tapes
    for (let i = 0; i <= 40; i++) edge.push([leechU(i / 40) - 5 / W, i / 40]);
    stroke(edge, 9, [120, 110, 90, 0.12]);
    stroke([[4 / W, 0], [4 / W, 1]], 8, [110, 100, 85, 0.16]);
    stroke([[0, 5 / H], [leechU(0), 5 / H]], 10, [110, 100, 85, 0.16]);
    const patch = (u, v, du, dv, layers) => {                           // corner reinforcement: layers of triangles
        for (let l = 1; l <= layers; l++) {
            const f = l / layers, T = [[X(u), Y(v)], [X(u + du * f), Y(v)], [X(u), Y(v + dv * f)]];
            const xs = T.map(t => t[0]), ys = T.map(t => t[1]);
            const side = (p, q, x, y) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
            for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(H, Math.ceil(Math.max(...ys))); y++)
                for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(W, Math.ceil(Math.max(...xs))); x++) {
                    const a = side(T[0], T[1], x + 0.5, y + 0.5), b = side(T[1], T[2], x + 0.5, y + 0.5), c = side(T[2], T[0], x + 0.5, y + 0.5);
                    if ((a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0)) blend(y * W + x, 140, 130, 105, 0.06);
                }
            stroke([[u, v], [u + du * f, v], [u, v + dv * f], [u, v]], 1, [100, 92, 75, 0.18]);
        }
    };
    patch(0, 0, 0.12, 0.05, 3); patch(0, 1, 0.12, -0.04, 3);              // tack, head
    patch(leechU(0), 0, -0.14, 0.06, 3);                                   // clew
    if (kind === 'main') {
        for (const [v, len] of [[0.2, 0.16], [0.4, 0.2], [0.6, 0.18], [0.8, 0.14]]) {   // batten pockets, in from the leech
            const u1 = leechU(v) - 0.01, u0 = u1 - len, y0 = Math.round(Y(v) - 5);
            for (let y = y0; y < y0 + 10; y++) for (let x = Math.round(X(u0)); x < Math.round(X(u1)); x++) blend(y * W + x, 255, 255, 255, 0.5);
            stroke([[u0, v + 5 / H], [u1, v + 5 / H], [u1, v - 5 / H], [u0, v - 5 / H], [u0, v + 5 / H]], 1.2, [95, 88, 72, 0.3]);
        }
        for (let i = 0; i < 7; i++) {                                     // faint creases fanning up and forward from the clew
            const a = 0.35 + 0.9 * i / 6 + 0.08 * (rnd() - 0.5), r = 0.25 + 0.3 * rnd();
            stroke([[leechU(0) - 0.05, 0.03], [leechU(0) - 0.05 - r * Math.cos(a), 0.03 + r * Math.sin(a) * 0.5]], 2, [100, 95, 80, 0.05]);
        }
    }
    for (let y = Math.floor(H * 0.9); y < H; y++) {                       // the foot greyed by the deck and the crew's hands
        const a = 0.16 * (y + 0.5 - H * 0.9) / (H * 0.1);
        for (let x = 0; x < W; x++) blend(y * W + x, 90, 85, 75, a);
    }
    const out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { out[i * 4] = px[i * 3]; out[i * 4 + 1] = px[i * 3 + 1]; out[i * 4 + 2] = px[i * 3 + 2]; out[i * 4 + 3] = 255; }
    return (SAIL_PIXELS[kind] = { W, H, px: out });
}
let ropeTex;
function ropeTexture(THREE) {                            // ropePixels on a canvas, repeating; null under Node
    if (ropeTex !== undefined) return ropeTex;
    if (typeof document === 'undefined') return (ropeTex = null);
    const { W, H, px } = ropePixels(), c = document.createElement('canvas'); c.width = W; c.height = H;
    c.getContext('2d').putImageData(new ImageData(px, W, H), 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return (ropeTex = t);
}
const sailTex = {};
function sailTexture(THREE, kind, leechU) {
    if (kind in sailTex) return sailTex[kind];
    const { W, H, px } = sailPixels(kind, leechU);
    if (typeof document === 'undefined') return (sailTex[kind] = null);    // under Node (export_ar.mjs): the pixels alone
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.putImageData(new ImageData(px, W, H), 0, 0);
    if (kind === 'jib') {                                                  // the sailmaker's mark, small, up from the tack (the owner)
        const cx = 0.17 * W, cy = (1 - 0.07) * H, r = 7, blue = '#1f5fae';  // about 0.25 m across on the genoa (the owner); page only
        x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 2 * Math.PI); x.fillStyle = blue; x.fill();
        x.beginPath(); x.arc(cx, cy, r * 0.84, 0, 2 * Math.PI); x.fillStyle = '#ffffff'; x.fill(); x.clip();
        x.fillStyle = blue; x.fillRect(cx - r, cy - r * 0.2, 2 * r, r * 0.4);  // the band across, with the name
        x.textAlign = 'center'; x.textBaseline = 'middle';
        x.font = `bold ${Math.round(r * 0.62)}px Helvetica, Arial, sans-serif`; x.fillText('N', cx, cy - r * 0.5); x.fillText('S', cx, cy + r * 0.52);
        x.fillStyle = '#ffffff'; x.font = `bold ${Math.max(2, r * 0.19)}px Helvetica, Arial, sans-serif`; x.fillText('NORTH SAILS', cx, cy + 0.5);
        x.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
    return (sailTex[kind] = t);
}

function teakTexture(THREE) {
    if (teakTex !== undefined) return teakTex;
    if (typeof document === 'undefined') return (teakTex = null);
    const N = 512, PLANK = 0.055, SEAM = 0.006, c = document.createElement('canvas'); c.width = c.height = N;
    const x = c.getContext('2d');
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = Math.round(1 / PLANK), w = N / n;                          // a whole number of planks, so it tiles
    for (let i = 0; i < n; i++) {
        const k = 0.9 + 0.16 * rnd();                                    // each plank weathered a little differently
        x.fillStyle = `rgb(${Math.round(170 * k)},${Math.round(160 * k)},${Math.round(142 * k)})`;
        x.fillRect(i * w, 0, w, N);
        for (let j = 0; j < 9; j++) {                                    // grain: faint streaks along the plank
            const gx = i * w + w * rnd(), a = 0.05 + 0.08 * rnd();
            x.fillStyle = rnd() < 0.5 ? `rgba(90,78,62,${a})` : `rgba(235,228,214,${a})`;
            x.fillRect(gx, 0, 1 + rnd() * 1.5, N);
        }
        if (rnd() < 0.5) {                                               // a butt joint here and there
            const y = N * rnd(); x.fillStyle = '#2a251f'; x.fillRect(i * w, y, w, SEAM * N * 0.8);
        }
    }
    x.fillStyle = '#2a251f';                                             // the caulking
    for (let i = 0; i < n; i++) x.fillRect(i * w - SEAM * N / 2, 0, SEAM * N, N);
    x.fillRect(N - SEAM * N / 2, 0, SEAM * N, N);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
    return (teakTex = t);
}

// smooth lettering for the hull and the flag: each letter strokes in a box 0.7 wide and 1 high (x right,
// y up), drawn as quads of width wd, letters h high; [y, z] quads; dir -1 reads toward the bow. Shared with
// rival3d.js for the rivals' names
const ARC_DEG = Math.PI / 180;
const arc = (cx, cy, rx, ry, a0, a1, n = 10) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * ARC_DEG; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
const bowl = [[0, 1], [0.38, 1], ...arc(0.38, 0.75, 0.25, 0.25, 90, -90, 8), [0, 0.5]];
const STROKES = {
    T: [[[0, 1], [0.7, 1]], [[0.35, 1], [0.35, 0]]],
    Y: [[[0, 1], [0.35, 0.5], [0.7, 1]], [[0.35, 0.5], [0.35, 0]]],
    P: [[[0, 0], ...bowl]],
    R: [[[0, 0], ...bowl], [[0.3, 0.5], [0.68, 0]]],
    O: [arc(0.35, 0.5, 0.33, 0.48, 0, 360, 24)],
    N: [[[0, 0], [0, 1], [0.7, 0], [0.7, 1]]],
    L: [[[0, 1], [0, 0], [0.62, 0]]],
    E: [[[0.62, 1], [0, 1], [0, 0], [0.62, 0]], [[0, 0.5], [0.5, 0.5]]],
    X: [[[0, 1], [0.7, 0]], [[0, 0], [0.7, 1]]],
    // the rest of the alphabet, for the rivals' names
    A: [[[0, 0], [0.35, 1], [0.7, 0]], [[0.15, 0.43], [0.55, 0.43]]],
    B: [[[0, 0], [0, 1], [0.36, 1], ...arc(0.36, 0.77, 0.23, 0.23, 90, -90, 8), [0, 0.54]], [[0.36, 0.54], ...arc(0.4, 0.27, 0.27, 0.27, 90, -90, 8), [0, 0]]],
    C: [arc(0.38, 0.5, 0.34, 0.48, 45, 315, 16)],
    D: [[[0, 0], [0, 1], [0.3, 1], ...arc(0.3, 0.5, 0.38, 0.5, 90, -90, 12), [0, 0]]],
    F: [[[0.62, 1], [0, 1], [0, 0]], [[0, 0.52], [0.5, 0.52]]],
    G: [arc(0.37, 0.5, 0.34, 0.48, 50, 360, 16), [[0.71, 0.5], [0.42, 0.5]]],
    H: [[[0, 0], [0, 1]], [[0.7, 0], [0.7, 1]], [[0, 0.5], [0.7, 0.5]]],
    I: [[[0.35, 0], [0.35, 1]], [[0.15, 1], [0.55, 1]], [[0.15, 0], [0.55, 0]]],
    J: [[[0.6, 1], [0.6, 0.3], ...arc(0.33, 0.3, 0.27, 0.3, 0, -180, 8)]],
    K: [[[0, 0], [0, 1]], [[0.68, 1], [0, 0.4]], [[0.22, 0.6], [0.7, 0]]],
    M: [[[0, 0], [0, 1], [0.35, 0.4], [0.7, 1], [0.7, 0]]],
    Q: [arc(0.35, 0.5, 0.33, 0.48, 0, 360, 24), [[0.42, 0.25], [0.72, -0.05]]],
    S: [[...arc(0.35, 0.75, 0.3, 0.24, 20, 270, 10), ...arc(0.35, 0.26, 0.32, 0.25, 90, -160, 10)]],
    U: [[[0, 1], [0, 0.3], ...arc(0.35, 0.3, 0.35, 0.3, 180, 360, 10), [0.7, 1]]],
    V: [[[0, 1], [0.35, 0], [0.7, 1]]],
    W: [[[0, 1], [0.17, 0], [0.35, 0.6], [0.53, 0], [0.7, 1]]],
    Z: [[[0, 1], [0.7, 1], [0, 0], [0.7, 0]]],
    '-': [[[0.15, 0.5], [0.55, 0.5]]],
    4: [[[0.5, 0], [0.5, 1], [0, 0.32], [0.7, 0.32]]],
    7: [[[0, 1], [0.7, 1], [0.25, 0]]],
    // digits for Typon's spinnaker number
    0: [arc(0.35, 0.5, 0.3, 0.48, 0, 360, 24)],
    5: [[[0.62, 1], [0.08, 1], [0.04, 0.56], ...arc(0.33, 0.31, 0.32, 0.31, 130, -140, 12)]],
    9: [arc(0.35, 0.7, 0.3, 0.29, 0, 360, 20), [[0.65, 0.7], [0.58, 0.2], [0.4, 0]]],
    8: [arc(0.35, 0.76, 0.26, 0.24, 0, 360, 18), arc(0.35, 0.27, 0.32, 0.27, 0, 360, 20)],
};
const strokeQuads = (lines, wd) => {                         // polylines of [y, z] points -> quads of width wd
    const out = [], e = wd / 2;
    for (const line of lines) for (let i = 1; i < line.length; i++) {
        let [y0, z0] = line[i - 1], [y1, z1] = line[i];
        const len = Math.hypot(y1 - y0, z1 - z0) || 1, uy = (y1 - y0) / len, uz = (z1 - z0) / len;
        y0 -= uy * e; z0 -= uz * e; y1 += uy * e; z1 += uz * e;       // square ends, so the joints close
        const ny = -uz * e, nz = uy * e;
        out.push([[y0 + ny, z0 + nz], [y1 + ny, z1 + nz], [y0 - ny, z0 - nz], [y1 - ny, z1 - nz]]);
    }
    return out;
};
export const lettering = (str, h, wd, zc, yBase, dir) => {   // a space, or a character we have no strokes for, is a gap
    const n = str.length, w = (n * 0.7 + (n - 1) * 0.3) * h;  // letter k starts at k x h
    return strokeQuads([...str].flatMap((ch, k) => (STROKES[ch] || []).map(line =>
        line.map(([x, y]) => [yBase + y * h, zc + dir * (-w / 2 + (k + x) * h)]))), wd);
};

// Typon's logo (her own; the owner allows its use), traced from a photo of it: an origami swan in outline,
// part hatched, over TYPON in outlined letters and SWAN 47 between double rules. As [y, x] quads in the
// photo's pixels, y up, the box 1370 wide and 1105 high; the swan turned to face +x (the bow, on the main)
export const LOGO_W = 1370, LOGO_H = 1105;
// the logo's swan alone, as polylines of [y, x] in the logo's pixels: swan (drawn 9 px wide) and its hatching (5 px).
// Shared with the Blender body, which puts the bird on the transom under her name (tools/build_boat.py)
export function typonSwan() {
    const sw = ([x, y]) => [1130 - y, 1015 - x];               // the swan, traced at 1:1, mirrored
    const swan = [[[38, 165], [80, 25], [185, 28], [275, 105], [182, 345]], [[38, 165], [145, 75], [185, 28]],
        [[145, 75], [160, 128]], [[20, 335], [215, 72]], [[20, 335], [105, 525], [525, 598], [322, 292], [182, 345], [105, 525]],
        [[360, 345], [590, 345], [470, 490], [575, 478], [520, 440]]].map(l => l.map(sw));
    const hatch = [], Q = [[182, 345], [300, 300], [272, 535], [105, 525]];   // horizontal hatching across its breast
    for (let y = 315; y < 530; y += 17) {
        const xs = Q.flatMap((a, i) => { const b = Q[(i + 1) % 4]; return (a[1] - y) * (b[1] - y) < 0 ? [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])] : []; });
        if (xs.length === 2) hatch.push([[Math.min(...xs) + 6, y], [Math.max(...xs) - 6, y]].map(sw));
    }
    return { swan, hatch };
}
let logoQuads;
export function typonLogo() {
    if (logoQuads) return logoQuads;
    const { swan, hatch } = typonSwan();
    // TYPON: the edge of strokes 45 px wide, found as the zero line of their distance (flat tops and feet)
    const R = 22, HX = 282, HY = 221;
    // each letter's strokes as boxes: square ends R past a polyline's ends and sharp corners, a disc at each
    // smooth joint (the bowls); clipped to the letter's own box, so a diagonal does not poke past its stem
    const letters = [...'TYPON'].map((ch, k) => {
        const boxes = [], discs = [], P = ([x, y]) => [R + (k + x) * HX, 182 + y * HY];
        for (const l of STROKES[ch]) {
            const pts = l.map(P).filter((q, i, a) => !i || q[0] !== a[i - 1][0] || q[1] !== a[i - 1][1]);
            const turn = i => { const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
                return Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))); };
            const sharp = i => i === 0 || i === pts.length - 1 || turn(i) > 0.6;
            for (let i = 1; i < pts.length; i++) boxes.push([pts[i - 1], pts[i], sharp(i - 1) ? R : 0, sharp(i) ? R : 0]);
            for (let i = 1; i < pts.length - 1; i++) if (!sharp(i)) discs.push(pts[i]);
        }
        return { boxes, discs, cx: R + (k + 0.35) * HX, hw: 0.35 * HX + R };
    });
    const dist = (x, y) => {
        let u = Infinity;
        for (const { boxes, discs, cx, hw } of letters) {
            let v = Infinity;
            for (const [[ax, ay], [bx, by], ea, eb] of boxes) {
                const L = Math.hypot(bx - ax, by - ay), tx = (bx - ax) / L, ty = (by - ay) / L;
                const t = (x - ax) * tx + (y - ay) * ty, mid = (eb - ea) / 2 + L / 2;   // along, from a
                const qa = Math.abs(t - mid) - (L + ea + eb) / 2, qb = Math.abs((x - ax) * ty - (y - ay) * tx) - R;
                v = Math.min(v, Math.hypot(Math.max(qa, 0), Math.max(qb, 0)) + Math.min(Math.max(qa, qb), 0));
            }
            for (const [px, py] of discs) v = Math.min(v, Math.hypot(x - px, y - py) - R);
            u = Math.min(u, Math.max(v, Math.abs(x - cx) - hw));
        }
        return Math.max(u, Math.abs(y - 292.5) - 132.5);       // flat tops and feet
    };
    const edge = [], G = 4, NX = 345, NY = 73, f = [];
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) f.push(dist(-5 + i * G, 150 + j * G));
    const at = (i, j) => f[j * (NX + 1) + i];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {  // marching squares, crossings interpolated
        const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], v = c.map(([a, b]) => at(a, b)), p = [];
        for (let k = 0; k < 4; k++) {
            const a = v[k], b = v[(k + 1) % 4];
            if ((a < 0) !== (b < 0)) { const t = a / (a - b), [x0, y0] = c[k], [x1, y1] = c[(k + 1) % 4];
                p.push([150 + (y0 + t * (y1 - y0)) * G, -5 + (x0 + t * (x1 - x0)) * G]); }
        }
        for (let k = 0; k + 1 < p.length; k += 2) edge.push([p[k], p[k + 1]]);
    }
    const h = 61.6, sx = 516;                                  // SWAN 47, 48 px high, strokes 12 px
    const small = [...'SWAN 47'].flatMap((ch, k) => (STROKES[ch] || []).map(l => l.map(([x, y]) => [6 + y * 48, sx + (k + x) * h])));
    const rule = (x0, x1, y0, y1) => [[y0, x0], [y0, x1], [y1, x0], [y1, x1]];
    logoQuads = [...strokeQuads(swan, 9), ...strokeQuads(hatch, 5), ...strokeQuads(edge, 8), ...strokeQuads(small, 12),
        ...[[65, 405], [1030, 1370]].flatMap(([a, b]) => [rule(a, b, 40, 58), rule(a, b, 12, 22)])];
    return logoQuads;
}

// A sail's panels drawn on a canvas, anti-aliased (4x4 samples a pixel), so their edges are smooth however
// coarse the mesh: fn(u, v) -> true for the first colour; u across 0..1, v foot (0) to head (1). The canvas is
// browser only, like teakTexture: the AR export keeps the mesh's per-triangle colours, and the Vision app gets
// panelPixels as an image (tools/export_ar.mjs).
const panelTex = {};
export function panelPixels(fn, c1, c2, W = 256, H = 512) {     // RGBA, top row the head
    const N = 4, data = new Uint8ClampedArray(W * H * 4), rgb = h => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
    const A = rgb(c1), B = rgb(c2);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        let k = 0;
        for (let sj = 0; sj < N; sj++) for (let si = 0; si < N; si++) k += fn((i + (si + 0.5) / N) / W, 1 - (j + (sj + 0.5) / N) / H) ? 1 : 0;
        const f = k / (N * N), o = (j * W + i) * 4;
        for (let ch = 0; ch < 3; ch++) data[o + ch] = Math.round(A[ch] * f + B[ch] * (1 - f));
        data[o + 3] = 255;
    }
    return data;
}
function panelTexture(THREE, key, fn, c1, c2) {
    if (key in panelTex) return panelTex[key];
    if (typeof document === 'undefined') return (panelTex[key] = null);
    const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'), img = x.createImageData(W, H);
    img.data.set(panelPixels(fn, c1, c2, W, H));
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return (panelTex[key] = t);
}
const blooperBands = (u, v) => !(v > 0.3 ? Math.floor((1 - v) * 10) % 2 : Math.floor(u * 6) % 2);   // red bands, red and white stripes low down

// Physically based surfaces, by finish (the same names as material.userData.finish, which the AR export
// reads: tools/make_ar.py FINISH is its own table, tuned for AR Quick Look). Lit by the sun and by the sky
// reflected in them (the page sets each scene's environment). opts: opacity, map, vertexColors.
const FINISH = {
    gloss: { roughness: 0.35, clearcoat: 0.3, clearcoatRoughness: 0.1, envMapIntensity: 0.45 },   // topside paint: a sheen, still white
    metal: { roughness: 0.42, metalness: 0.8 },   // spars, rails, winches: dull chrome. Rougher and not quite all metal, so the
                                                   // sea in the sky map can't turn a winch's drum navy-black (the owner: never black)
    spar_worn: { roughness: 0.65, metalness: 0.55 },   // the boom and mast: matte, worn anodising (the owner)
    cloth: { roughness: 0.82 }, wood: { roughness: 0.8 }, matte: { roughness: 0.92 },
    satin: { roughness: 0.5 }, glass: { roughness: 0.06 },
    // the navy stripes and lettering: paint as well, but with little of the sky in them. With the topside's
    // sheen a pale sky washed them out to grey on a phone (the owner's note): they must read navy
    stripe: { roughness: 0.7, specularIntensity: 0.15, envMapIntensity: 0.25 },
};
// the spars: anodised aluminium, a soft silver, far more matte than the stainless (the owner: aluminium, not black).
// The AR export reads only the finish name, so AR keeps 'metal' there
export const ALUMINIUM = { roughness: 0.55, metalness: 0.5 };
export function surface(THREE, color, finish = 'satin', { opacity = 1, map = null, vertexColors = false } = {}) {
    const f = FINISH[finish] || FINISH.satin, P = f.clearcoat || f.specularIntensity != null ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const m = new P({ color, side: THREE.DoubleSide, transparent: opacity < 1, opacity, map, vertexColors, metalness: 0, ...f });
    m.userData.finish = finish;
    return m;
}

// ---- Typon's lines: the one copy of every number the body is built from, and of every point a moving
// part hangs on. makeSailboat builds from them, and so does the Blender body (tools/build_boat.py reads
// them as JSON through tools/boat_lines.mjs). Edit a value here, then rebuild static/models/typon.glb (P48).
//
// The hull, measured off the Swan 47 drawings. zb = metres aft of the stem head; the model's z is zb - L/2.
// A long raked stem, a canoe body about 0.9 m deep, and the IOR-era reverse transom: its top edge curves
// aft from the deck's corners to the centre line, and the face slopes aft and down to a point just
// above the water. The sections are superellipses (exponent NX: V forward, round bilge amidships),
// between the deck edge (HB wide, S high) and the centre line bottom (KB).
//   MID: section shape, half-width as a fraction of HB, by t = 0 at the deck edge to 1 at the centre line
// bottom. Amidships and aft it is measured off the body plan of the S&S lines plan (design 2201; its largest
// section, scaled to its own beam and depth): firm topsides, then a V into the keel. Forward it blends
// (FWD) into a plain V (NX, a superellipse exponent), as the bow sections there are.
//   TIP, TOPC: the transom, from the deck corners (ZC) to its tip [zb, height], its top centre at TOPC.
//   TW, TH, TF, T0, T1, DH, BD: the trunk's half-width by zb, its height, its forward tip (forward of the doghouse
// its top slopes down to the deck there: teak, the mast and two hatches on it), the doghouse's front (where the
// trunk reaches TH) and the trunk's aft end, the doghouse's aft end, the bridge deck's height. FW0, FW1: the cockpit footwell's stations (of NS = 40 along ZC).
//   MAST_ZB, BAS, MASTHEAD: the mast's station, and the gooseneck and masthead above the deck (ORC cert:
// BAS 1.55 + P 16.97 + ~0.5). TRZ: the mainsheet traveller's station. TRN: the transom's superellipse exponent.
// MID amidships and aft is measured off the S&S construction plan (design 2201), its section at station 6
// (the largest, about 8.4 m aft of the stem), scaled to its own half-beam and depth. Its depth there agrees with
// KB (0.93 m against 0.92). KB forward of the keel (2.2 to 5 m) is traced off the same plan's profile.
// TRN 3: the transom's lower edges run nearly straight from its tip to the corners (travel-lift photo). Draft 2.33 m and beam 4.19 m are the ORC certificate's (S&S: 2.27 m, 4.27 m).
// the cove stripe's forward end, metres aft of the stem: arrowhead, dash, and where the line starts
export const COVE_ARROW = [2.0, 2.9, 3.02, 3.25, 3.37];
export const TYPON_LINES = {
    LOA, ZC: 13.56,
    // HB: the deck's half-breadth, faired (owner, 2026-12-14: "one long smooth curve", the quarter waved in): the
    // convex curve nearest the measured points [0, 0] [1.65, .66] [2.78, 1.05] [3.92, 1.39] [5.05, 1.65] [6.19, 1.88]
    // [7.32, 2.09] [7.89, 2.095] [9.02, 2.08] [10.16, 1.94] [11.29, 1.64] [12.43, 1.41] [13.56, 1.05], every 0.25 m;
    // max 2.095 (the certificate's beam), the stem and the aft corners kept
    HB: [[0, 0], [0.25, 0.1], [0.5, 0.201], [0.75, 0.301], [1, 0.402], [1.25, 0.502], [1.5, 0.602], 
        [1.75, 0.698], [2, 0.784], [2.25, 0.87], [2.5, 0.955], [2.75, 1.041], [3, 1.116], [3.25, 1.191], 
        [3.5, 1.267], [3.75, 1.342], [4, 1.413], [4.25, 1.47], [4.5, 1.526], [4.75, 1.583], [5, 1.64], 
        [5.25, 1.691], [5.5, 1.741], [5.75, 1.792], [6, 1.842], [6.25, 1.892], [6.5, 1.941], [6.75, 1.99], 
        [7, 2.039], [7.25, 2.088], [7.5, 2.095], [7.75, 2.095], [8, 2.095], [8.25, 2.092], [8.5, 2.089], 
        [8.75, 2.086], [9, 2.082], [9.25, 2.053], [9.5, 2.024], [9.75, 1.995], [10, 1.965], [10.25, 1.907], 
        [10.5, 1.849], [10.75, 1.79], [11, 1.732], [11.25, 1.673], [11.5, 1.615], [11.75, 1.557], 
        [12, 1.498], [12.25, 1.44], [12.5, 1.382], [12.75, 1.307], [13, 1.229], [13.25, 1.15], [13.5, 1.071], 
        [13.56, 1.05]],
    S: [[0, 1.74], [0.44, 1.7], [2.33, 1.55], [5.98, 1.38], [9.77, 1.28], [13.56, 1.2]],
    KB: [[0, 1.74], [2.02, 0], [2.2, -0.18], [2.6, -0.34], [3.0, -0.45], [3.5, -0.56], [4.0, -0.65], [4.5, -0.73], [5.05, -0.78], [6.2, -0.88], [7.3, -0.92], [8.5, -0.92],
        [9.6, -0.85], [10.7, -0.72], [11.3, -0.55], [12.4, -0.3], [13.0, -0.1], [13.56, 0.08]],
    MID: [[0, 1], [0.2, 1], [0.3, 0.986], [0.4, 0.945], [0.5, 0.897], [0.6, 0.803], [0.7, 0.664], [0.79, 0.493], [0.85, 0.375], [0.9, 0.26], [0.95, 0.146], [1, 0]],
    NX: [[0, 1.3], [3, 1.5]], FWD: [[2.5, 0], [5.5, 1]],
    // TW: the trunk's edge (its navy bands), traced off the Swan 47/043 deck plan (the owner: "exactly how the white
    // parts go"), calibrated on the mast at 6.45 m (the pedestal then lands at 12.6 m)
    TW: [[3.3, 0.08], [3.6, 0.22], [4.2, 0.36], [5.0, 0.55], [5.7, 0.7], [6.3, 0.8], [6.9, 0.9], [7.6, 1.0], [8.0, 1.02], [8.5, 1.07], [8.9, 1.14],
        [9.3, 1.17], [9.8, 1.2], [10.2, 1.19], [10.7, 1.16], [11.1, 1.15], [11.5, 1.11], [12.0, 1.05], [12.4, 0.98], [12.85, 0.9], [13.2, 0.8], [13.45, 0.55], [13.6, 0.3], [13.7, 0.05]],
    TIP: [LOA, 0.39], TOPC: 14.02, TRN: 3,
    TH: 0.36, TF: 3.3, T0: 7.3, T1: 13.7, DH: 8.5, BD: 0.2,
    // the cockpit: the footwell's half-width and depth (photo from the backstay, 2021), and CI, the white top's inner
    // edge aft of the doghouse (the cockpit's outline on the 47/043 deck plan): the white top runs from CI out to TW
    // roof: the white doghouse roof's curved front (the owner's line on the 47/043 plan): on the centre line at
    // `front`, sweeping aft to meet the trunk's edge at `full`; forward of it the trunk's top is teak.
    // pushpit: where the stern pulpit starts, running aft along the deck edge and round the stern, outside the cockpit
    roof: { front: 7.36, full: 8.95 }, pushpit: 11.4,
    // the spinnaker's sheet (the owner): from the kite's clew to a turning block on the leeward quarter ([zb, inset
    // from the deck edge]), then forward to the coaming-top winch at `winch` (a station of winches.top)
    spinSheet: { block: [13.2, 0.14], winch: 11.7 },
    cockpit: { FWH: 0.27, FWD: 0.45, CI: [[8.5, 0.66], [9.3, 0.77], [12.4, 0.77], [12.85, 0.72], [13.2, 0.6], [13.45, 0.3], [13.55, 0]] },
    FW0: 32, FW1: 38,
    MAST_ZB: 6.45, BAS: 1.55, MASTHEAD: 19.0, TRZ: 10.06,
    // the spreaders: [height up the mast 0..1, half-length m]; a few inches in from the first guess (the owner), the genoa touching them from outside close-hauled
    spreaders: [[0.36, 1.17], [0.68, 0.73]],
    // keel and rudder: NACA foils, root chord [lead, trail] at height y0 (inside the hull), tip chord at y1, thickness th0 -> th1
    keel: { root: [5.0, 8.72], tip: [7.89, 9.57], y0: -0.72, y1: -2.33, th0: 0.44, th1: 0.22 },
    // the skeg ahead of the rudder (S&S construction plan; Typon has it, hard-stand photo): its bottom [zb, y], from
    // the canoe body into the rudder's leading edge; th: its thickness where it meets the rudder
    skeg: { bottom: [[10.3, -0.77], [10.5, -0.8], [11.0, -0.76], [11.5, -0.68], [12.0, -0.61], [12.5, -0.62]], th: 0.15 },
    rudder: { root: [12.3, 13.54], tip: [12.8, 13.54], y0: 0.1, y1: -1.64, th0: 0.16, th1: 0.09 },
    // the genoa sheet's lead: the car on its track (LEAD), the turning block (TBZ, TBX out from the trunk),
    // and the primary winch it ends on ([x, zb], lift above the trunk top)
    // tracks: the genoa tracks, two a side on the side deck ([zb, x] at each end, the 47/043 deck plan; the owner
    // marked them): the outer one, which the genoa's car runs on, and an inner one closer to the trunk
    sheet: { LEAD: 9.5, TBZ: 11.5, TBX: 0.16, winch: [0.98, 10.1], lift: 0.15, tracks: [[[7.3, 1.64], [11.2, 1.55]], [[8.1, 1.22], [11.6, 1.43]]] },
    // the winches, 8 a side, from the photo from the backstay (2021; the owner circled them) and the 47/043 deck
    // plan, each [zb, x out from the centre line, drum radius]: six on the white top (the first on the doghouse roof's
    // aft corner, the third the primary, sheet.winch), two on the side deck by the doghouse; and one on the mast,
    // starboard only ([side, height above the trunk top there])
    winches: { top: [[8.3, 0.85, 0.08], [8.9, 0.94, 0.1], [10.1, 0.98, 0.13], [10.8, 0.96, 0.11], [11.7, 0.93, 0.11], [12.4, 0.875, 0.09]],
        deck: [[7.2, 0.75, 0.08], [7.6, 0.8, 0.08]], mast: [1, 0.9] },
    // the paint: the antifouling up to af (she floats a few inches below its top), the double navy boot stripe
    // [from, to] above the waterline, the cove stripe [top, bottom] below the sheer, ending forward in the Swan's
    // arrow (COVE_ARROW); her small name on each side, above the cove stripe: centred at zb, its top `top` below the sheer, h tall
    paint: { af: 0.08, boot: [[0.08, 0.13], [0.155, 0.2]], cove: [0.22, 0.25], arrow: COVE_ARROW, name: { zb: 7.9, top: 0.08, h: 0.09 } },
    // the wheel's hub: [zb, height above the deck] (the Blender body's wheel turns about it, Take Helm)
    wheel: [12.85, 0.42],
    // the crew, port side (to windward with the sails to starboard): [x, zb]
    crew: { helm: [-0.55, 13.15], trimFwd: [-0.97, 10.45], trimAft: [-0.95, 11.25] },     // the trimmers between winches
};
const table = t => zb => {
    if (zb <= t[0][0]) return t[0][1];
    for (let i = 1; i < t.length; i++) if (zb <= t[i][0]) return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (zb - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
    return t.at(-1)[1];
};
// the tables as functions of zb, as makeSailboat uses them; sheer, half and zAt by fraction u of the deck's length
export function linesFns(lines) {
    const L = lines.LOA, ZC = lines.ZC, Z = zb => zb - L / 2;
    const HB = table(lines.HB), S = table(lines.S), KB = table(lines.KB), MID = table(lines.MID), NX = table(lines.NX), FWD = table(lines.FWD), TW = table(lines.TW);
    const sheer = u => S(u * ZC), half = u => HB(u * ZC), zAt = u => Z(u * ZC);
    // the trunk's height above the deck: 0 at its forward tip TF, sloping up to TH at the doghouse's front T0
    const H = zb => lines.TH * Math.max(0, Math.min(1, (zb - lines.TF) / (lines.T0 - lines.TF)));
    const CI = table(lines.cockpit.CI);
    return { HB, S, KB, MID, NX, FWD, TW, Z, sheer, half, zAt, H, CI };
}
// where the code hangs the moving parts on the body; the Blender body carries an empty node at each
export const ANCHOR_NAMES = ['mast_foot', 'gooseneck', 'masthead', 'forestay_tack', 'forestay_head', 'traveller_port', 'traveller_stbd',
    'sheet_block_port', 'sheet_block_stbd', 'primary_winch_port', 'primary_winch_stbd', 'crew_helm', 'crew_trim_fwd', 'crew_trim_aft', 'backstay_flag',
    'wheel_hub'];
// the points, [x, y, z] in the model's frame: metres, x to starboard, y up from the waterline, the bow toward -z
export function typonAnchors(lines = TYPON_LINES) {
    const { S, CI, Z, sheer } = linesFns(lines), { TW } = linesFns(lines), L = lines.LOA;
    const MAST_Z = Z(lines.MAST_ZB), DECK = sheer(0.4), TOP = DECK + lines.MASTHEAD, GOOSE = DECK + lines.BAS;
    const TRY = S(lines.TRZ) + lines.BD + 0.14, TRX = CI(lines.TRZ) - 0.05;          // across the bridge deck, between the white tops
    const { TBZ } = lines.sheet, TBX = TW(TBZ) + lines.sheet.TBX, [WX, WZ] = lines.sheet.winch;
    const sT = S(lines.ZC), stay0 = [0, TOP, MAST_Z], stay1 = [0, sT + 0.1, Z(lines.TOPC) - 0.15], f = 2.4 / (TOP - stay1[1]);
    const seat = ([x, zb], lift) => [x, S(zb) + lift, Z(zb)];
    return {
        mast_foot: [0, DECK, MAST_Z], gooseneck: [0, GOOSE, MAST_Z], masthead: [0, TOP, MAST_Z],
        forestay_tack: [0, sheer(0.02) + 0.2, -L / 2 + 0.3], forestay_head: [0, TOP - 0.15, MAST_Z],
        traveller_port: [-TRX, TRY, Z(lines.TRZ)], traveller_stbd: [TRX, TRY, Z(lines.TRZ)],
        sheet_block_port: [-TBX, S(TBZ) + 0.05, Z(TBZ)], sheet_block_stbd: [TBX, S(TBZ) + 0.05, Z(TBZ)],
        primary_winch_port: [-WX, S(WZ) + lines.TH + lines.sheet.lift, Z(WZ)], primary_winch_stbd: [WX, S(WZ) + lines.TH + lines.sheet.lift, Z(WZ)],
        crew_helm: seat(lines.crew.helm, 0.03), crew_trim_fwd: seat(lines.crew.trimFwd, lines.TH), crew_trim_aft: seat(lines.crew.trimAft, lines.TH),
        backstay_flag: stay1.map((v, i) => v + (stay0[i] - v) * f),    // 2.4 m up the backstay from the transom
        wheel_hub: [0, S(lines.wheel[0]) + lines.wheel[1], Z(lines.wheel[0])],   // the wheel turns about the boat's fore-and-aft axis here
    };
}
// The genoa sheet's lead to starboard after the clew: the car on the outer track (or the inner one, inner =
// true: the owner, under JIB_INSIDE_AWA), the turning block, the primary winch. Mirrored to port by the caller.
export function sheetLeadFor(inner, lines = TYPON_LINES) {
    const { S, Z } = linesFns(lines), AN = typonAnchors(lines), { LEAD, TBZ } = lines.sheet;
    const x = table(lines.sheet.tracks[inner ? 1 : 0])(LEAD);
    return [[x, S(LEAD) + 0.09, Z(LEAD)], [AN.sheet_block_stbd[0], AN.sheet_block_stbd[1], Z(TBZ)], winchWrap(lines).entry];   // onto the drum
}

// Ropes (the owner): one colour, white-grey, braided like a 16-plait cover. The sheets and the mainsheet are
// tubes (ropeTube) with ropePixels' braid on them, u round the rope, v along it (one tile a circumference);
// the wires a crew member on the rail must keep clear of, to starboard, each a line of points: the cap shroud by the
// spreaders' tips, the fore and aft lowers, the stanchions, the two lifelines between them
export const STANCHIONS = [2.6, 4.6, 6.6, 8.6, 10.6];
export function sideWires(lines = TYPON_LINES, H = 0.65) {
    const { HB, S, Z } = linesFns(lines), A = typonAnchors(lines), [, DECK, MZ] = A.mast_foot, TOP = A.masthead[1], spr = lines.spreaders.map(([f, w]) => [w, DECK + f * (TOP - DECK), MZ]);
    const top = (zb, h) => [HB(zb) - 0.08, S(zb) + h, Z(zb)];
    return { cap: [[1.85, DECK, MZ + 0.2], ...spr, [0, TOP - 0.3, MZ]], lowers: [-0.75, 0.8].map(dz => [[1.55, DECK, MZ + dz], [0.1, spr[0][1] - 0.05, MZ]]),
        stanchions: STANCHIONS.map(zb => [top(zb, 0), top(zb, H)]), lifelines: [1, 0.5].map(f => STANCHIONS.map(zb => top(zb, H * f))) };
}
// where the kite's two work (crew.js kitePose), apart from typonAnchors, which the Blender body carries: the aft winch the
// sheet and the guy end on, the cockpit's floor there, the trimmer's place on the side deck, their seats on the rail
// side by side midships (the owner), between the aft lower shroud (7.25) and the stanchion at 8.6; the guy's way aft
export function kiteAnchors(lines = TYPON_LINES) {
    const { HB, S, Z } = linesFns(lines), W = lines.winches.top.find(([zb]) => zb === lines.spinSheet.winch), deck = (zb, inn) => [-(HB(zb) - inn), S(zb) + 0.03, Z(zb)];
    return { kite_winch_port: [-W[1], S(W[0]) + lines.TH + 0.15, Z(W[0])], kite_floor: [0, S(W[0]) + 0.03, Z(W[0])], kite_deck_trim: deck(8.5, 0.5), kite_rail_trim: deck(7.65, 0.5), kite_rail_guy: deck(8.27, 0.5), kite_way_guy: deck(12, 0.16) };
}
// the genoa sheets go TURNS times round the primary winches' drums, up into the self-tailer and down to a coil
// on the cockpit bench (winchWrap). The page, the AR export and the Vision app all draw these.
export const ROPE = { R: 0.008, COLOR: 0xe4e2dc, N: 8, PX: 128, TURNS: 3, COIL: [0.5, 11.15, 0.1] };   // COIL: [x, zb, radius]
let ROPE_PX = null;
// the braid, RGB pixels PX square: N strands each way round the rope, over two under two, grooves between
export function ropePixels() {
    if (ROPE_PX) return ROPE_PX;
    const W = ROPE.PX, N = ROPE.N, px = new Uint8ClampedArray(W * W * 4);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W, v = (y + 0.5) / W, a = (u + v) * N, b = (u - v) * N + 64;
        const top = (Math.floor(a) + Math.floor(b)) % 4 < 2;                              // over two, under two
        const f = top ? a % 1 : b % 1, ridge = Math.sin(Math.PI * f);                    // across the strand on top
        const k = 0.8 + 0.2 * Math.pow(ridge, 0.5) - (top ? 0 : 0.03);
        const i = (y * W + x) * 4; px[i] = px[i + 1] = px[i + 2] = Math.round(255 * k); px[i + 3] = 255;
    }
    return (ROPE_PX = { W, H: W, px });
}
// a tube along the points: positions, normals, uv (u round, v along in circumferences), triangle indices
export function ropeTube(pts, r = ROPE.R, sides = 6) {
    const pos = [], nrm = [], uv = [], idx = [], n = pts.length, C = 2 * Math.PI * r;
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = a => Math.hypot(...a) || 1;
    const unit = a => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let s = 0, side = null;
    for (let i = 0; i < n; i++) {
        const t = unit(sub(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)]));
        if (i) s += len(sub(pts[i], pts[i - 1]));
        if (!side) side = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const e1 = unit(cross(t, side)), e2 = cross(t, e1); side = e2;                  // carried along (no twist)
        for (let k = 0; k <= sides; k++) {
            const q = 2 * Math.PI * k / sides, d = [0, 1, 2].map(j => Math.cos(q) * e1[j] + Math.sin(q) * e2[j]);
            pos.push(...pts[i].map((c, j) => c + r * d[j])); nrm.push(...d); uv.push(k / sides, s / C);
        }
    }
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) {
        const a = i * (sides + 1) + k, b = a + sides + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { pos, nrm, uv, idx };
}
// The genoa sheet on the starboard primary, from the turning block: where it meets the drum (entry, the lead's
// last point), then TURNS turns clockwise seen from above, a half turn up into the self-tailer (the winch's
// stack as tools/build_boat.py draws it: base 3 cm, drum to 15 cm, tailer to 19 cm), over the white top's
// inner edge and down to a coil on the bench. Mirrored to port by the caller (there the turns run the other way).
export function winchWrap(lines = TYPON_LINES) {
    const { S, Z, CI } = linesFns(lines), AN = typonAnchors(lines), R = ROPE.R, [WX, WZ] = lines.sheet.winch;
    const r = lines.winches.top.find(([zb]) => zb === WZ)[2], base = S(WZ) + lines.TH + 0.03, cx = WX, cz = Z(WZ);
    const drum = h => r * (0.82 - 0.1 * (h - 0.03) / 0.12) + R;                        // the drum tapers up
    const P = AN.sheet_block_stbd, dx = P[0] - cx, dz = P[2] - cz, d = Math.hypot(dx, dz), h0 = 0.05, h1 = h0 + (ROPE.TURNS - 1) * 2.4 * R;
    // the tangent point whose way round (angle increasing: clockwise from above, x to starboard and the bow -z)
    // the rope arrives along
    const q0 = Math.atan2(dz, dx) + Math.acos(drum(h0) / d), at = (q, h, rr = drum(h)) => [cx + rr * Math.cos(q), base + h, cz + rr * Math.sin(q)];
    const path = [], M = 16 * ROPE.TURNS;
    for (let k = 0; k <= M; k++) { const f = k / M; path.push(at(q0 + 2 * Math.PI * ROPE.TURNS * f, h0 + (h1 - h0) * f)); }
    const q1 = q0 + 2 * Math.PI * ROPE.TURNS;
    for (let k = 1; k <= 8; k++) { const f = k / 8; path.push(at(q1 + Math.PI * f, h1 + (0.17 - h1) * f, drum(h1) + (r * 0.95 - drum(h1)) * f)); }
    const out = q1 + Math.PI, last = path.at(-1), [CX, CZB, CR] = ROPE.COIL, zEdge = WZ + 0.55, bench = zb => S(zb) + 0.03 + R;
    path.push([last[0] - 0.05 * Math.sin(out), last[1] + 0.01, last[2] + 0.05 * Math.cos(out)]);   // off the tailer
    path.push([CI(zEdge) - 0.01, S(zEdge) + lines.TH + R, Z(zEdge)]);               // over the white top's inner edge
    path.push([CI(zEdge) - 0.06, S(zEdge) + lines.TH - 0.1, Z(zEdge + 0.15)]);      // down the coaming
    const coil = [];
    for (let k = 0; k <= 40; k++) { const f = k / 40, q = Math.PI * 0.5 + 2 * Math.PI * 2.5 * f, rr = CR * (1 - 0.5 * f);
        coil.push([CX + rr * Math.cos(q), bench(CZB), Z(CZB) + rr * Math.sin(q)]); }
    path.push(...coil);
    return { entry: path[0], path };
}

// label: a rival's name, drawn on both sides of the hull and in white on a black main (the page passes it;
// the AR export does not, so its boats are unchanged).
// body: Typon's body from Blender (makeTyponBody in typon3d.js, from static/models/typon.glb): hull, deck, fittings,
// fixed rig and the two stowed poles. With it, the boat adds that group and builds only the moving parts (boom and
// main, genoa and its sheet and cars, spinnaker and its pole, blooper, mainsheet car and tackle, crew, flag,
// telltales), hung on the attachment points (typonAnchors), which the body carries at the same places
// (tests/test_boat_model.mjs). Its own fixed parts go on `fixed`, a group that is never added (they are cheap to
// build, and the code stays one path). Without it (rivals, the page's fallback, the AR export), nothing changes.
export function makeSailboat(THREE, { hull = OWN_STYLE.hull, stripe = OWN_STYLE.stripe, kite = OWN_STYLE.kite, marks = null, label = null, body = null } = {}) {
    const DEG = Math.PI / 180, own = !label;               // Typon (no name on her main): her worn sails
    const g = new THREE.Group();
    // telltales: strips of yarn on a sail, streaming aft from `at` along `dir` (unit, aft along the sail),
    // lying on the sail (normal `n`), on both faces; they flutter in real time (flap)
    const tells = [];
    const telltale = (parent, at, dir, n, color, len = 0.4) => {
        const m = surface(THREE, color, 'cloth');
        for (const side of [1, -1]) {
            const piv = new THREE.Group(), y = n.clone().cross(dir).normalize();
            piv.matrix.makeBasis(dir, y, n.clone().multiplyScalar(side)).setPosition(at.clone().addScaledVector(n, side * 0.025));
            piv.matrix.decompose(piv.position, piv.quaternion, piv.scale);
            piv.add(new THREE.Mesh(new THREE.PlaneGeometry(len, 0.03).translate(len / 2, 0, 0), m));
            piv.userData.ph = tells.length * 1.7; parent.add(piv); tells.push(piv);
        }
    };
    // finish: what the surface is: its PBR look here (surface()), and the AR export's materials
    const M = (c, finish, o = 1) => surface(THREE, c, finish, { opacity: o });
    const hullM = M(hull, 'gloss'), stripeM = M(stripe, 'stripe'), deckM = M(0xa39a8a, 'wood'), teakM = M(0x8f8371, 'wood'), dark = M(0x26303d, 'satin'),
        bottomM = M(0x161c2a, 'matte'), steel = M(0xb8c0c8, 'metal'), spar = Object.assign(M(0xc9ced3, 'metal'), ALUMINIUM), sailM = M(0xf7f4ea, 'cloth', 0.93);
    const markM = marks == null ? null : M(marks, 'cloth');
    const teak = teakTexture(THREE);
    if (teak) for (const [m, k] of [[deckM, 0xf2eee8], [teakM, 0xd8d0c4]]) { m.map = teak; m.color.setHex(k); }   // k: the cockpit sole a shade darker

    // the hull, from TYPON_LINES (its comment says what each table is)
    const LN = TYPON_LINES, AN = typonAnchors(LN), L = LN.LOA, ZC = LN.ZC;    // ZC: the deck's aft corners
    const { HB, S, KB, MID, NX, FWD, TW, Z, sheer, half, zAt, H: TRH, CI } = linesFns(LN);
    const shape = (zb, t) => { const n = NX(zb), v = Math.pow(1 - Math.pow(t, n), 1 / n), f = FWD(zb); return (1 - f) * v + f * MID(t); };
    const width = (zb, y) => {                                   // half-width at height y
        const s = S(zb), kb = KB(zb);
        if (y <= kb || s - kb < 1e-3) return 0;
        return HB(zb) * shape(zb, Math.max(0, Math.min(1, (s - y) / (s - kb))));
    };
    // the transom: from the deck corners (ZC, height sT) to the tip (TIP), its top centre at TOPC
    const TIP = LN.TIP, TOPC = LN.TOPC, sT = S(ZC), hT = HB(ZC);
    const tr = y => Math.max(0, Math.min(1, (sT - y) / (sT - TIP[1])));    // 0 at the deck, 1 at the tip
    const trW = y => hT * Math.pow(1 - Math.pow(tr(y), LN.TRN), 1 / LN.TRN);
    const trEdge = y => ZC + tr(y) * (TIP[0] - ZC);                          // where the side meets the transom
    const trZ = (x, y) => { const e = trEdge(y), c = TOPC + tr(y) * (TIP[0] - TOPC), w = trW(y); return c - (c - e) * (w > 0 ? Math.min(1, (x / w) ** 2) : 0); };
    // the rings: per side, KT + 1 points down the topsides to the antifouling line, then KBN round the bilge
    const KT = 5, KBN = 5, P = KT + 1 + KBN, NS = 40, AF = LN.paint.af;
    // the cockpit's footwell (from photos of Typon, looking aft from the companionway and forward from the
    // stern and from the wheel, and the owner's reading of them): forward of it a raised teak bridge deck between
    // the coamings, below their tops, one level from the doghouse (the companionway on its roof, the front entrance)
    // aft past the mainsheet traveller to the back entrance, where it steps down to the benches and the footwell. The footwell runs between the teak benches to the wheel pedestal, which stands in its after end;
    // aft of it the helmsman's platform at deck level. Stations FW0..FW1 of the deck (10.85 to 12.9 m from the
    // stem), 0.9 m wide and 0.45 m deep, a teak grating on its sole
    const { FW0, FW1 } = LN, { FWH, FWD: FWD_ } = LN.cockpit;
    const ring = zb => {
        const s = S(zb), kb = KB(zb), ya = Math.max(kb, AF), out = [];
        if (s - kb < 1e-3) return Array.from({ length: P }, () => [0, s, Z(zb)]);
        for (let k = 0; k <= KT; k++) { const y = s - (s - ya) * k / KT; out.push([width(zb, y), y, Z(zb)]); }
        for (let k = 1; k <= KBN; k++) { const y = ya - (ya - kb) * k / KBN; out.push([width(zb, y), y, Z(zb)]); }
        return out;
    };
    const transomRing = Array.from({ length: P }, (_, k) => { const y = sT - (sT - TIP[1]) * Math.min(k, KT) / KT; return [trW(y), y, Z(trEdge(y))]; });
    const rings = [...Array.from({ length: NS + 1 }, (_, i) => ring(ZC * i / NS)), transomRing];
    const fixed = body ? new THREE.Group() : g;                  // where the fixed parts go: g, or nowhere (body)
    let host = fixed;                                            // the default parent: fixed, then g for the moving parts
    const mesh = (p, ix, m, parent = host) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.setIndex(ix); geo.computeVertexNormals();
        if (m.map) geo.setAttribute('uv', new THREE.Float32BufferAttribute(p.flatMap((_, i) => i % 3 === 1 ? [] : [p[i]]), 2));   // the teak: (x, z) in metres, seen from above
        const o = new THREE.Mesh(geo, m); parent.add(o); return o;
    };
    if (!body) for (const sx of [1, -1]) {                             // each side: topsides white, below AF antifouling
        const pos = [], top = [], bot = [];
        rings.forEach(r => r.forEach(([x, y, z]) => pos.push(sx * x, y, z)));
        for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < P - 1; k++) {
            const a = i * P + k, b = a + P;
            (k < KT ? top : bot).push(...(sx > 0 ? [a, b, a + 1, a + 1, b, b + 1] : [a, a + 1, b, a + 1, b + 1, b]));
        }
        mesh(pos, top, hullM); mesh(pos, bot, bottomM);
    }
    {   // the transom face, curved across, and the deck, closed aft by the transom's top edge
        const J = 6, I = 10, p = [], ix = [];
        for (let j = 0; j <= J; j++) { const y = sT - (sT - TIP[1]) * j / J, w = trW(y); for (let i = 0; i <= I; i++) { const x = -w + 2 * w * i / I; p.push(x, y, Z(trZ(x, y))); } }
        for (let j = 0; j < J; j++) for (let i = 0; i < I; i++) { const a = j * (I + 1) + i, b = a + I + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); }
        if (!body) mesh(p, ix, hullM);
        // the deck, open over the cockpit's footwell (FW: stations FW0..FW1, FWH either side of the centre line):
        // four points a station, the edge, the footwell's side (on the centre line elsewhere), and the other two
        const d = [], di = [], hw = i => (i >= FW0 && i <= FW1 ? FWH : 0);
        rings.slice(0, NS + 1).forEach((r, i) => d.push(-r[0][0], r[0][1], r[0][2], -hw(i), r[0][1], r[0][2], hw(i), r[0][1], r[0][2], r[0][0], r[0][1], r[0][2]));
        for (let i = 0; i < NS; i++) for (let k = 0; k < 3; k++) {
            if (k === 1 && i >= FW0 && i + 1 <= FW1) continue;   // the footwell
            const a = 4 * i + k, b = a + 4;
            di.push(a, b, a + 1, a + 1, b, b + 1);
        }
        const base = d.length / 3;
        for (let i = 0; i <= I; i++) { const x = -hT + 2 * hT * i / I; d.push(x, sT, Z(ZC), x, sT, Z(trZ(x, sT))); }
        for (let i = 0; i < I; i++) { const a = base + 2 * i; di.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
        mesh(d, di, deckM);
    }
    // bands along the topsides, both sides, between heights y0(s) and y1(s) (s = sheer height there): the
    // antifouling's top, the boot stripe, the cove stripe and the aluminium toerail. They end at the stem
    // and run out to the transom's edge (below its tip, to the tip).
    const band = (y0, y1, m, out = 1.012, from = 0) => {      // from: metres aft of the stem where it starts
        const p = [], ix = [], first = Math.ceil(from / ZC * NS), n = rings.length - first;
        const at = (i, y) => {
            if (i > NS) return y < TIP[1] ? [0, TIP[1], Z(TIP[0])] : [trW(y) * out, y, Z(trEdge(y))];
            const zb = ZC * i / NS, kb = KB(zb);
            return y <= kb ? [0, kb, Z(zb)] : [width(zb, y) * out, y, Z(zb)];
        };
        for (let k = 0; k < n; k++) {
            const i = k + first, s = i > NS ? sT : S(ZC * i / NS);
            for (const sx of [1, -1]) for (const y of [y0(s), y1(s)]) { const [x, yy, z] = at(i, y); p.push(sx * x, yy, z); }
        }
        for (let i = 0; i < n - 1; i++) { const a = 4 * i, b = a + 4; ix.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); }
        mesh(p, ix, m);
    };
    const paint = !body;                                     // the Blender body carries its own paint
    if (paint) band(() => -0.02, () => AF, bottomM);         // antifouling up to just above the waterline
    if (paint) for (const [b0, b1] of LN.paint.boot) band(() => b0, () => b1, stripeM);   // the double navy boot stripe
    // cove stripe: one thin line, ending forward in the Swan's mark (from a photo of Typon's bow): a gap, a
    // short dash, a gap, and a long arrowhead pointing forward, twice the line's depth at its aft end
    const COVE_MID = (LN.paint.cove[0] + LN.paint.cove[1]) / 2;
    if (paint) band(s => s - LN.paint.cove[1], s => s - LN.paint.cove[0], stripeM, 1.012, LN.paint.arrow[4]);
    const strip = (zb0, zb1, halfAt, n = 16) => {             // on the topsides, centred on the cove line, both sides
        const p = [], ix = [];
        for (let i = 0; i <= n; i++) {
            const t = i / n, zb = zb0 + (zb1 - zb0) * t, s = S(zb), h = halfAt(t);
            for (const sx of [1, -1]) for (const y of [s - COVE_MID - h, s - COVE_MID + h]) p.push(sx * width(zb, y) * 1.014, y, Z(zb));
            if (i) { const a = 4 * (i - 1), b = a + 4; ix.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); }
        }
        mesh(p, ix, stripeM);
    };
    const [A0, A1, D0, D1] = LN.paint.arrow;
    if (paint) strip(A0, A1, t => 0.05 * (t < 0.75 ? t / 0.75 : (1 - t) / 0.25));   // the arrowhead: a point forward, a short one aft
    if (paint) strip(D0, D1, () => 0.015, 2);                                     // the dash
    band(s => s - 0.04, s => s + 0.06, steel, 1.0);         // aluminium toerail

    const add = (geo, m, [x, y, z], parent = host) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o; };
    const rod = (a, b, r, m, parent = host, sides = 6) => {     // a cylinder from point a to point b
        const d = new THREE.Vector3().subVectors(b, a), o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), sides), m);
        o.position.copy(a).addScaledVector(d, 0.5);
        o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
        parent.add(o); return o;
    };
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const rail = (pts, r = 0.025) => { for (let i = 1; i < pts.length; i++) rod(pts[i - 1], pts[i], r, steel); };

    // the deck, from the Nautor general arrangement (drawing Swan 47/013): a flush foredeck with hatches, and
    // aft one long low trunk (TH high, outline TW): a doghouse, its front blunt with angled corners, the open
    // companionway in its roof between two cowl vents (no sprayhood when racing),
    // then the cockpit, the winches on its coamings, the wheel and binnacle aft. The trunk's sides are white with
    // two navy bands, the ports in the upper one, and two cowl vents stand on the doghouse (from a photo of Typon)
    const { TH, TF, T0, T1, DH, BD } = LN;       // DH: the doghouse's aft end (short: the bridge deck is long enough to lie on); BD: the bridge deck's height above the deck
    {
        const n = 48, w = [], wi = [], zAlong = i => TF + (T1 - TF) * i / n;
        for (let i = 0; i <= n; i++) { const zb = zAlong(i), x = TW(zb), y = S(zb), h = TRH(zb); w.push(-x, y, Z(zb), -x, y + h, Z(zb), x, y, Z(zb), x, y + h, Z(zb)); }
        for (let i = 0; i < n; i++) { const a = 4 * i, b = a + 4; wi.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); }
        mesh(w, wi, hullM);                                        // the trunk's sides, sloping down forward of the doghouse
        for (const [b0, b1] of [[0.05, 0.11], [0.17, 0.28]]) {     // their navy bands, a little proud, running out with the slope
            const p = [];
            for (let i = 0; i <= n; i++) { const zb = zAlong(i), x = TW(zb) + 0.006, y = S(zb), h = TRH(zb); p.push(-x, y + Math.min(b0, h), Z(zb), -x, y + Math.min(b1, h), Z(zb), x, y + Math.min(b0, h), Z(zb), x, y + Math.min(b1, h), Z(zb)); }
            mesh(p, wi, stripeM);
        }
        {   // the trunk's sloping top forward of the doghouse: teak
            const p = [], ix = [], k = 16;
            for (let i = 0; i <= k; i++) { const zb = TF + (T0 - TF) * i / k, x = TW(zb), y = S(zb) + TRH(zb); p.push(-x, y, Z(zb), x, y, Z(zb)); }
            for (let i = 0; i < k; i++) { const a = 2 * i; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
            mesh(p, ix, deckM);
        }
        const strip = (z0, z1, inset, lift, m, k = 8) => {          // a flat strip inside the outline, lift above the deck
            const p = [], ix = [];
            for (let i = 0; i <= k; i++) { const zb = z0 + (z1 - z0) * i / k, x = Math.max(0, inset == null ? CI(zb) : TW(zb) - inset), y = S(zb) + lift; p.push(-x, y, Z(zb), x, y, Z(zb)); }
            for (let i = 0; i < k; i++) { const a = 2 * i; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
            mesh(p, ix, m);
        };
        strip(T0, DH, 0, TH, hullM);                                // the doghouse roof
        // teak inside the coamings: the raised bridge deck, the benches either side of the footwell, the helm platform
        const zf0 = ZC * FW0 / NS, zf1 = ZC * FW1 / NS;
        strip(DH, zf0, null, BD, teakM, 6); strip(zf1, T1 - 0.1, null, 0.03, teakM, 6);   // null: inside the white tops (CI)
        for (const sx of [1, -1]) {                                 // the coamings' white top, CI out to TW, with its inner face
            const p = [], ix = [], k = 24;
            for (let i = 0; i <= k; i++) { const zb = DH + (T1 - DH) * i / k, x = TW(zb), y = S(zb) + TH; p.push(sx * x, y, Z(zb), sx * CI(zb), y, Z(zb), sx * CI(zb), S(zb) + 0.02, Z(zb)); }
            for (let i = 0; i < k; i++) { const a = 3 * i; ix.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5); }
            mesh(p, ix, hullM);
        }
        {   // the step down from the bridge deck, white, across the cockpit
            const x = CI(zf0), y = S(zf0), z = Z(zf0);
            mesh([-x, y + 0.03, z, x, y + 0.03, z, -x, y + BD, z, x, y + BD, z], [0, 1, 2, 2, 1, 3], hullM);
        }
        for (const sx of [1, -1]) {
            const p = [], ix = [], k = 12;
            for (let i = 0; i <= k; i++) { const zb = zf0 + (zf1 - zf0) * i / k, y = S(zb) + 0.03; p.push(sx * FWH, y, Z(zb), sx * CI(zb), y, Z(zb)); }
            for (let i = 0; i < k; i++) { const a = 2 * i; ix.push(...(sx > 0 ? [a, a + 2, a + 1, a + 1, a + 2, a + 3] : [a, a + 1, a + 2, a + 1, a + 3, a + 2])); }
            mesh(p, ix, teakM);
        }
        {   // the footwell: white sides and ends, the teak sole, following the sheer
            const k = 12, walls = [], wi = [], sole = [], si = [];
            for (let i = 0; i <= k; i++) {
                const zb = zf0 + (zf1 - zf0) * i / k, y = S(zb), z = Z(zb);
                walls.push(-FWH, y + 0.03, z, -FWH, y - FWD_, z, FWH, y + 0.03, z, FWH, y - FWD_, z);
                sole.push(-FWH, y - FWD_, z, FWH, y - FWD_, z);
            }
            for (let i = 0; i < k; i++) { const a = 4 * i, b = a + 4, c = 2 * i;
                wi.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
                si.push(c, c + 1, c + 2, c + 1, c + 3, c + 2); }
            for (const [zb, j] of [[zf0, 0], [zf1, k]]) {          // the two ends
                const y = S(zb), z = Z(zb), o = walls.length / 3;
                walls.push(-FWH, y + 0.03, z, FWH, y + 0.03, z, -FWH, y - FWD_, z, FWH, y - FWD_, z);
                wi.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
            }
            mesh(walls, wi, hullM); mesh(sole, si, teakM);
        }
        const xd = TW(DH), yd = S(DH);                              // the doghouse's after end
        mesh([-xd, yd, Z(DH), xd, yd, Z(DH), -xd, yd + TH, Z(DH), xd, yd + TH, Z(DH)], [0, 1, 2, 2, 1, 3], hullM);
        add(new THREE.BoxGeometry(0.6, 0.01, 0.7), dark, [0, S(8.0) + TH + 0.006, Z(8.0)]);   // the companionway (the front entrance), open and flush in the roof between the cowl vents
        const quad = (a, b, y0, y1, off, m, sx) => {             // a flat panel on the trunk's side, zb a..b
            const pa = [sx * (TW(a) + off), S(a) + y0, Z(a)], pb = [sx * (TW(b) + off), S(b) + y0, Z(b)];
            mesh([...pa, ...pb, pa[0], S(a) + y1, pa[2], pb[0], S(b) + y1, pb[2]], [0, 1, 2, 2, 1, 3], m);
        };
        for (const [a, b] of [[8.55, 9.05], [9.45, 9.85], [10.15, 10.6]]) for (const sx of [1, -1]) {   // ports: frame, glass
            quad(a, b, 0.16, 0.29, 0.01, steel, sx);
            quad(a + 0.04, b - 0.04, 0.18, 0.27, 0.014, dark, sx);
        }
        for (const sx of [1, -1]) {                                 // cowl vents on the doghouse
            const y = S(8.0) + TH;
            add(new THREE.CylinderGeometry(0.08, 0.1, 0.3, 10), hullM, [sx * 0.6, y + 0.15, Z(8.0)]);
            const cowl = add(new THREE.SphereGeometry(0.13, 10, 8), hullM, [sx * 0.6, y + 0.33, Z(8.0)]);
            cowl.scale.set(1, 0.9, 1.15);
        }
        const hatch = (zb, len, wid, y = S(zb)) => add(new THREE.BoxGeometry(wid, 0.05, len), dark, [0, y + 0.03, Z(zb)]);
        // the bridge deck's back entrance, just aft of the traveller: a hatch in a raised white surround over the
        // step (the front entrance is the companionway on the doghouse roof; the deck aft of it is plain teak)
        add(new THREE.BoxGeometry(0.78, 0.1, 0.62), hullM, [0, S(10.5) + BD + 0.05, Z(10.5)]);
        add(new THREE.BoxGeometry(0.58, 0.02, 0.44), M(0x24357a, 'gloss'), [0, S(10.5) + BD + 0.101, Z(10.5)]);   // blue perspex
        hatch(6.95, 0.55, 0.55, S(6.95) + TRH(6.95));               // between the mast and the doghouse, on the trunk's slope
        hatch(5.8, 0.45, 0.45, S(5.8) + TRH(5.8)); hatch(4.15, 0.85, 0.85);   // the foredeck (the anchor locker's lid is teak now, flush)
        // the winches (TYPON_LINES.winches): 8 a side, six on the white top and two on the side deck, and one on the mast
        const W = LN.winches;
        for (const sx of [1, -1]) {
            for (const [zb, x, r] of W.top) add(new THREE.CylinderGeometry(r * 0.75, r, 0.2, 10), steel, [sx * x, S(zb) + TH + 0.1, Z(zb)]);
            for (const [zb, x, r] of W.deck) add(new THREE.CylinderGeometry(r * 0.8, r, 0.16, 10), steel, [sx * x, S(zb) + (x <= TW(zb) ? TRH(zb) : 0) + 0.08, Z(zb)]);
        }
        add(new THREE.CylinderGeometry(0.06, 0.07, 0.14, 10), steel, [W.mast[0] * 0.17, S(LN.MAST_ZB) + TRH(LN.MAST_ZB) + W.mast[1], Z(LN.MAST_ZB)]).rotation.z = W.mast[0] * Math.PI / 2;
        // the wheel pedestal, white, standing on the footwell's sole at its after end, the compass on top
        add(new THREE.CylinderGeometry(0.1, 0.14, 1.1, 10), hullM, [0, S(12.7) - FWD_ + 0.55, Z(12.7)]);
        // the compass, from a photo of Typon's helm: a stainless can on the pedestal, its black dome on top
        add(new THREE.CylinderGeometry(0.11, 0.11, 0.11, 16), steel, [0, S(12.7) + 0.705, Z(12.7)]);
        add(new THREE.SphereGeometry(0.1, 16, 6, 0, 2 * Math.PI, 0, Math.PI / 2), dark, [0, S(12.7) + 0.76, Z(12.7)]);
        // a stainless grab rail looping aft round the pedestal, at the wheel's hub
        add(new THREE.TorusGeometry(0.22, 0.014, 4, 14, Math.PI), steel, [0, S(12.7) + 0.4, Z(12.7)]).rotation.x = Math.PI / 2;
        // the wheel, its rim dipping into the footwell: a grey rim, four stainless spokes in an X, the hub on an axle from the pedestal
        const WY = S(12.85) + 0.42, WZ = Z(12.85), rimM = M(0xb4b5b0, 'satin');
        add(new THREE.TorusGeometry(0.6, 0.025, 6, 32), rimM, [0, WY, WZ]);
        for (const a of [1, 3, 5, 7].map(k => k * Math.PI / 4))
            add(new THREE.CylinderGeometry(0.012, 0.012, 0.58, 5), steel, [-0.3 * Math.sin(a), WY + 0.3 * Math.cos(a), WZ]).rotation.z = a;
        add(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 10), steel, [0, WY, WZ]).rotation.x = Math.PI / 2;               // the hub
        add(new THREE.CylinderGeometry(0.025, 0.025, Z(12.85) - Z(12.7), 6), steel, [0, WY, (WZ + Z(12.7)) / 2]).rotation.x = Math.PI / 2;   // the axle
    }
    // keel and rudder, as measured: the S&S fin, its leading edge raked well aft and running on from the
    // forefoot, tip aft of the root (draft 2.32 m); a spade rudder under the counter. Foils with a NACA
    // 00xx thickness form, root chord [lead, trail] at height y0 (inside the hull), tip chord at y1.
    const foil = ([r0, r1], [t0, t1], y0, y1, th0, th1) => {
        const C = [1, 0.8, 0.6, 0.45, 0.3, 0.2, 0.1, 0.03, 0], f = c => (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.1036 * c ** 4) / 0.1001;
        const sec = (a, b, y, th) => [...C.map(c => [th / 2 * f(c), y, Z(a + (b - a) * c)]), ...C.slice(1).reverse().map(c => [-th / 2 * f(c), y, Z(a + (b - a) * c)])];
        const A = sec(r0, r1, y0, th0), B = sec(t0, t1, y1, th1), n = A.length, p = [...A, ...B].flat(), ix = [];
        for (let k = 0; k < n - 1; k++) ix.push(k, k + 1, n + k, n + k, k + 1, n + k + 1);
        for (let k = 1; k < n - 2; k++) ix.push(n, n + k + 1, n + k);   // the tip, closed
        mesh(p, ix, bottomM);
    };
    if (!body) for (const f of [LN.keel, LN.rudder]) foil(f.root, f.tip, f.y0, f.y1, f.th0, f.th1);

    // pulpits, bow and stern
    // the pushpit: along each deck edge from LN.pushpit aft, and round the stern over the transom, outside the cockpit
    const H = 0.65, PP = [LN.pushpit, 12.2, 13.0, ZC], edge = zb => HB(zb) - 0.08;
    const across = [0.8, 0.4, 0, -0.4, -0.8].map(u => { const x = u * (hT - 0.08); return V(x, sT + H, Z(trZ(x, sT)) - 0.12); });
    const pp = f => [...PP.map(zb => V(-edge(zb), S(zb) + H * f, Z(zb))), ...(f === 1 ? across.slice().reverse() : []), ...PP.slice().reverse().map(zb => V(edge(zb), S(zb) + H * f, Z(zb)))];
    rail(pp(1)); rail([pp(0.5)[0], pp(0.5)[3]]); rail([pp(0.5).at(-4), pp(0.5).at(-1)]);
    for (const sx of [1, -1]) for (const zb of PP) rail([V(sx * edge(zb), S(zb), Z(zb)), V(sx * edge(zb), S(zb) + H, Z(zb))]);
    const bT = edge(LN.pushpit), zT = Z(LN.pushpit) + 1.3;         // where the lifelines end (as before: zT - 1.3)
    const sB = sheer(0.1), bB = half(0.1) * 0.85, zB = zAt(0.1);
    rail([V(-bB, sB, zB), V(-bB, sB + H, zB), V(0, sheer(0.02) + H, zAt(0.02)), V(bB, sB + H, zB), V(bB, sB, zB)]);
    // the bow (from a photo of Typon's): navigation lights in hooded covers on the pulpit, red to port and
    // green to starboard, and the stowed spinnaker poles, aluminium with black ends, on chocks along each
    // side deck (the windward one leaves the deck when the kite is up: setSails)
    for (const sx of [1, -1]) {
        const at = V(0, sheer(0.02) + H, zAt(0.02)).lerp(V(sx * bB, sB + H, zB), 0.45);
        add(new THREE.BoxGeometry(0.16, 0.12, 0.14), steel, [at.x, at.y + 0.02, at.z]);                          // the hood
        add(new THREE.BoxGeometry(0.1, 0.06, 0.02), M(sx > 0 ? 0x1aa53a : 0xd0141e, 'gloss'), [at.x + sx * 0.03, at.y, at.z - 0.075]);   // the lens
    }
    const poles = [1, -1].map(sx => {
        const p = new THREE.Group(); fixed.add(p);
        const P0 = 1.6, P1 = 7.3, x = zb => sx * (HB(zb) - 0.32);
        rod(V(x(P0), S(P0) + 0.1, Z(P0)), V(x(P1), S(P1) + 0.1, Z(P1)), 0.045, spar, p);
        for (const zb of [P0, P1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.25, 10), dark);
            e.position.set(x(zb), S(zb) + 0.1, Z(zb)); e.rotation.x = Math.PI / 2; p.add(e); }
        return p;
    });
    // stanchions and the two lifelines between the pulpits
    const ST = STANCHIONS, wires = sideWires(LN, H), out = (sx, p) => V(sx * p[0], p[1], p[2]);
    for (const sx of [1, -1]) {
        for (const [a, b] of wires.stanchions) rod(out(sx, a), out(sx, b), 0.015, steel);
        for (const f of [1, 0.5]) rail([V(sx * bB, sB + H * f, zB), ...ST.map(zb => V(sx * (HB(zb) - 0.08), S(zb) + H * f, Z(zb))), V(sx * bT, S(LN.pushpit) + H * f, zT - 1.3)], 0.008);
    }

    // rig: a masthead sloop with two spreader sets, cap shrouds, fore and aft lowers, forestay and backstay
    const MAST_Z = AN.mast_foot[2], DECK = AN.mast_foot[1], TOP = AN.masthead[1], GOOSE = AN.gooseneck[1];
    add(new THREE.CylinderGeometry(0.09, 0.13, TOP - DECK, 8), spar, [0, (TOP + DECK) / 2, MAST_Z]);
    const spr = LN.spreaders.map(([f, w]) => [DECK + f * (TOP - DECK), w]);
    for (const [y, w] of spr) add(new THREE.BoxGeometry(2 * w, 0.06, 0.14), spar, [0, y, MAST_Z]);
    const wire = pts => fixed.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x26303d })));
    for (const x of [1, -1]) wire(wires.cap.map(p => out(x, p)));
    for (const x of [1, -1]) for (const l of wires.lowers) wire(l.map(p => out(x, p)));   // the lowers: from under the lower spreaders to inboard plates fore and aft of the mast
    const tack = V(...AN.forestay_tack), head = V(...AN.forestay_head);
    wire([tack, head]);
    {   // the headsail furler: a drum at the stem, a foil up the forestay
        const drum = add(new THREE.CylinderGeometry(0.11, 0.13, 0.2, 16), dark, [0, 0, 0]);
        drum.position.copy(tack).add(V(0, 0.02, 0));
        const dir = head.clone().sub(tack).normalize();
        drum.quaternion.setFromUnitVectors(V(0, 1, 0), dir);
        rod(tack.clone().addScaledVector(dir, 0.12), head.clone().addScaledVector(dir, -0.4), 0.028, spar);
    }
    wire([V(0, TOP, MAST_Z), V(0, sT + 0.1, Z(TOPC) - 0.15)]);                 // backstay, to the transom

    const poly = (pts, m, parent) => {                        // a flat fan of triangles
        const p = [];
        for (let i = 1; i < pts.length - 1; i++) p.push(...pts[0], ...pts[i], ...pts[i + 1]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        const o = new THREE.Mesh(geo, m); parent.add(o); return o;
    };
    // sail marks (Typon only): quads, each four [y, z] corners in the plane x = 0 of a sail, laid a little
    // off it on both sides; text reads bow-ward from either side, as sail numbers do
    const quadsOn = (parent, o, right, up, qs, m = markM) => {   // [y, z] -> o + z * right + y * up
        const p = [];
        for (const [a, b, c, d] of qs) for (const [y, z] of [a, b, c, c, b, d]) p.push(...o.clone().addScaledVector(right, z).addScaledVector(up, y).toArray());
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        parent.add(new THREE.Mesh(geo, m));
    };
    const quads = (x, qs, parent, m) => quadsOn(parent, V(x, 0, 0), V(0, 0, 1), V(0, 1, 0), qs, m);
    const stripes = (pairs, w) => pairs.map(([a, b]) =>      // chordwise draft stripes, luff point a to leech point b
        [[a[1] - w / 2, a[2]], [b[1] - w / 2, b[2]], [a[1] + w / 2, a[2]], [b[1] + w / 2, b[2]]]);


    // ---- the moving parts, on the boat itself from here on (fixed parts below pass `fixed`) ----
    host = g;
    if (body) { g.add(body); poles[0] = body.userData.poles[1]; poles[1] = body.userData.poles[0]; }   // [stbd, port], as built above
    // Typon's B&G display on the aft face of the starboard vent box (the owner's photo), over the glb's plain glass:
    // a black bezel, a grey-green screen; the page draws the race's numbers on it (setDisplay), the Vision app its own
    let display = null;
    if (body && own) {
        const zf = Z(DISPLAY.face), out = Math.sign(Z(DISPLAY.face + 1) - zf);
        display = new THREE.Group(); display.name = 'display';
        display.position.set(DISPLAY.x, S(8.0) + LN.TH + DISPLAY.y, zf + out * DISPLAY.d / 2); display.rotation.y = out > 0 ? 0 : Math.PI;
        g.add(display);
        display.add(new THREE.Mesh(new THREE.BoxGeometry(DISPLAY.w, DISPLAY.h, DISPLAY.d), surface(THREE, 0x1a1c1e, 'satin')));
        const side = (DISPLAY.glass[0] - DISPLAY.w) / 2 + 0.004;       // the glb's wider glass, covered white either side
        for (const sx of [1, -1]) {
            const p = new THREE.Mesh(new THREE.BoxGeometry(side, DISPLAY.glass[1] + 0.006, DISPLAY.d), hullM);
            p.position.x = sx * (DISPLAY.w + side) / 2; display.add(p);
        }
        const screen = new THREE.Mesh(new THREE.PlaneGeometry(DISPLAY.sw, DISPLAY.sh), new THREE.MeshBasicMaterial({ color: 0x8e9a90, toneMapped: false }));
        screen.position.z = DISPLAY.d / 2 + 0.001; display.add(screen);
        if (typeof document !== 'undefined') {                    // the page: the numbers drawn on a canvas
            const cv = document.createElement('canvas'); cv.width = 128; cv.height = 184;
            const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
            screen.material.map = tex; screen.material.color.set(0xffffff);
            let was = '';
            g.userData.setDisplay = vals => {
                const key = DISPLAY.rows.map(({ k, dp }) => vals[k] == null ? '-' : vals[k].toFixed(dp)).join();
                if (key === was) return; was = key;
                drawDisplay(cv.getContext('2d'), cv.width, cv.height, vals); tex.needsUpdate = true;
            };
        }
    }
    // the body's wheel on a pivot at its hub, so it can turn (Take Helm) and the export makes it a part
    let wheel = null;
    if (body?.userData.nodes?.wheel) {
        const hub = typonAnchors().wheel_hub, w = body.userData.nodes.wheel;
        wheel = new THREE.Group(); wheel.name = 'wheel'; wheel.position.set(...hub); body.add(wheel);
        w.position.set(-hub[0], -hub[1], -hub[2]); wheel.add(w);
    }
    g.userData.setWheel = rad => { if (wheel) wheel.rotation.z = rad; };   // about +z (toward the stern): + counter-clockwise from the helm
    // boom + main as one group pivoting on the mast; the main has a little roach
    const boom = new THREE.Group(); boom.position.set(0, GOOSE, MAST_Z); g.add(boom);
    const BOOM = 5.4, MH = TOP - GOOSE - 0.4;
    // a rounded section, deeper than wide (the owner: not a square box)
    const bm = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, BOOM, 16).rotateX(Math.PI / 2).scale(0.07, 0.095, 1), boomMaterial(THREE)); bm.position.z = BOOM / 2; boom.add(bm);
    const leech = f => (BOOM - 0.1) * (1 - f) + 0.6 * Math.sin(Math.PI * f) + 0.05;   // leech z at height fraction f
    // the mainsheet traveller (from photos of Typon): a track across the bridge deck, just forward of the
    // back entrance, its car under the boom; the mainsheet a three-part tackle from
    // a block on the car up to a block under the boom, 3.6 m aft of the mast. The car and tackle follow the
    // boom (setSails); left out of the AR export, where the boom swings but they could not follow
    const TRZ = LN.TRZ, TRY = AN.traveller_stbd[1], TRX = AN.traveller_stbd[0], SHEET_AT = TRZ - LN.MAST_ZB;
    add(new THREE.BoxGeometry(2 * TRX, 0.1, 0.12), hullM, [0, TRY - 0.087, Z(TRZ)], fixed);        // the white riser it sits on
    add(new THREE.BoxGeometry(2 * TRX, 0.035, 0.07), steel, [0, TRY - 0.02, Z(TRZ)], fixed);       // the track
    for (const sx of [1, -1]) add(new THREE.BoxGeometry(0.06, 0.06, 0.09), dark, [sx * TRX, TRY - 0.01, Z(TRZ)], fixed);   // its end stops
    const rope = surface(THREE, ROPE.COLOR, 'cloth', { map: ropeTexture(THREE) }), mainsheet = new THREE.Group(); g.add(mainsheet);
    rope.userData.texture = 'rope';                     // export_ar.mjs: ropePixels in the AR and Vision models
    // a rope through n points, its tube rebuilt in place (setRope) as the sails move
    const sheets = new THREE.Group(); g.add(sheets);   // the sheets that follow the sails (the apps draw their own)
    const ropeLine = (n, parent = sheets) => {
        const t = ropeTube(Array.from({ length: n }, (_, i) => [0, 0, i])), geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(t.pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(t.nrm, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(t.uv, 2)); geo.setIndex(t.idx);
        const o = new THREE.Mesh(geo, rope); o.frustumCulled = false; parent.add(o); return o;
    };
    const setRope = (o, pts) => {
        const t = ropeTube(pts), a = o.geometry.attributes;
        a.position.array.set(t.pos); a.normal.array.set(t.nrm); a.uv.array.set(t.uv);
        a.position.needsUpdate = a.normal.needsUpdate = a.uv.needsUpdate = true;
    };
    const car = add(new THREE.BoxGeometry(0.16, 0.05, 0.1), dark, [0, TRY + 0.01, Z(TRZ)], mainsheet);
    // two round black blocks side by side on the car (the owner), the tackle's outer parts to them
    const lowBlocks = [-1, 1].map(sx => add(new THREE.SphereGeometry(0.055, 12, 8), dark, [sx * 0.05, TRY + 0.09, Z(TRZ)], mainsheet)), lowBlock = lowBlocks[0];
    const highBlock = add(new THREE.SphereGeometry(0.075, 8, 6), dark, [0, 0, 0], mainsheet);
    const parts3 = [0, 1, 2].map(() => ropeLine(2, mainsheet));
    const setMainsheet = boomRad => {
        const bx = SHEET_AT * Math.sin(boomRad), bz = MAST_Z + SHEET_AT * Math.cos(boomRad), by = GOOSE - 0.15;
        const cx = Math.max(-TRX + 0.1, Math.min(TRX - 0.1, bx));
        car.position.x = cx; lowBlocks.forEach((b, i) => { b.position.x = cx + (i ? 0.05 : -0.05); });
        highBlock.position.set(bx, by, bz);
        const a = lowBlock.position;
        parts3.forEach((r, i) => { const o = [-0.05, 0, 0.05][i]; setRope(r, [[cx + o, a.y, a.z], [bx + o, by, bz]]); });
    };
    {
        const mainMap = !label && sailTexture(THREE, 'main', v => leech(v) / BOOM), worn = !label && own;
        const m = label ? M(0x17181c, 'cloth', 0.96) : worn ? surface(THREE, 0xf7f4ea, 'cloth', { opacity: 0.93, map: mainMap }) : sailM;
        if (worn) m.userData.texture = 'sail_main';          // export_ar.mjs: the same cloth in the Vision model
        const main = poly([[0, 0.1, 0.05], ...[0, 0.25, 0.5, 0.75].map(f => [0, 0.1 + f * (MH - 0.1), leech(f)]), [0, MH, 0.05]], m, boom);
        if (worn) {                                         // u along the boom (the leech at leech(v) / BOOM), v up the luff
            const q = main.geometry.attributes.position, uv = [];
            for (let i = 0; i < q.count; i++) uv.push(q.getZ(i) / BOOM, (q.getY(i) - 0.1) / (MH - 0.1));
            main.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        }
    }
    for (const f of [0.3, 0.55, 0.8])                          // telltales streaming off the main's leech
        telltale(boom, V(0, 0.1 + f * (MH - 0.1), leech(f) - 0.12), V(0, 0, 1), V(1, 0, 0), 0x2e8b57, 0.35);
    if (label) {                                                // a rival: its name in white on the black main, a word a line
        const words = label.toUpperCase().split(/\s+/).filter(Boolean), white = M(0xffffff, 'cloth');
        const yf = f => 0.1 + f * (MH - 0.1), fOf = y => (y - 0.1) / (MH - 0.1), widthH = w => w.length * 0.7 + (w.length - 1) * 0.3;
        const chordAt = y => leech(fOf(y)) - 0.05, n = words.length;
        let h = 0.6;                                           // the block centred at 45% height; shrink until every
        for (let i = 0; i < 6; i++) {                          // line fits in 75% of the chord at its own top
            const topY = yf(0.45) + ((n - 1) * 1.5 * h + h) / 2;
            h = Math.min(0.6, ...words.map((w, k) => 0.75 * chordAt(topY - k * 1.5 * h) / widthH(w)));
        }
        const top = yf(0.45) + ((n - 1) * 1.5 * h + h) / 2 - h;   // the top line's baseline
        for (const s of [1, -1]) quads(s * 0.03, words.flatMap((w, k) => {
            const y = top - k * 1.5 * h, zc = (0.05 + leech(fOf(y + h / 2))) / 2;
            return lettering(w, h, 0.13 * h, zc, y, -s);
        }), boom, white);
    }
    if (markM) {
        const at = f => [[0, 0.1 + f * (MH - 0.1), 0.05], [0, 0.1 + f * (MH - 0.1), leech(f) - 0.05]];
        const mid = f => (0.05 + leech(f)) / 2, yf = f => 0.1 + f * (MH - 0.1);
        for (const s of [1, -1]) quads(s * 0.03, [
            ...stripes([at(0.3), at(0.5)], 0.12),
            ...lettering('59855', 0.56, 0.075, mid(0.6), yf(0.6), -s),   // smooth strokes, as high as the 5x7 pixel letters were (the owner)
        ], boom);
        // her logo, in the space her name and a pixel swan had: as high, and at most 80% of the chord at its foot
        const y0 = yf(0.73), k = Math.min((yf(0.79) + 0.8 - y0) / LOGO_H, 0.8 * (leech(0.73) - 0.05) / LOGO_W), zc = mid(0.76);
        for (const s of [1, -1]) quads(s * 0.03, typonLogo().map(q => q.map(([y, x]) => [y0 + y * k, zc - s * (x - LOGO_W / 2) * k])), boom);
    }

    if (markM && !body) {                                     // her name on the transom, read from astern
        const p = [];                                         // laid on the curved face, a little proud of it
        for (const q of lettering('TYPON', 0.2, 0.032, 0, 0, 1))
            for (const [y, x] of [q[0], q[1], q[2], q[2], q[1], q[3]]) { const yy = 0.8 + y; p.push(x, yy, Z(trZ(x, yy)) + 0.015); }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        g.add(new THREE.Mesh(geo, markM));
    }

    // on both sides, small: a rival's amidships between the cove stripe and the toerail; Typon's where
    // TYPON_LINES.paint.name puts it, under the cove stripe
    const sideName = (str, m, zb = 6.8, h = 0.13, base = 0.19) => {
        const p = [];
        for (const sx of [1, -1]) for (const q of lettering(str, h, 0.022 * h / 0.13, Z(zb), 0.005, sx < 0 ? 1 : -1))
            for (const [y, z] of sx > 0 ? [q[0], q[1], q[2], q[2], q[1], q[3]] : [q[0], q[2], q[1], q[1], q[2], q[3]]) {
                const yy = S(z + L / 2) - base + y;
                p.push(sx * (width(z + L / 2, yy) + 0.012), yy, z);
            }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.computeVertexNormals();
        g.add(new THREE.Mesh(geo, m));
    };
    if (markM && !body) sideName('TYPON', markM, LN.paint.name.zb, LN.paint.name.h, LN.paint.name.top + LN.paint.name.h);
    if (label) sideName(label.toUpperCase(), M(stripe, 'stripe'));   // in the stripe's colour: white on a dark hull

    // genoa: overlapping, its clew well aft of the mast and low by the rail; pivots about the forestay itself,
    // so its luff stays on the stay as it swings. Cambered (deepest a third back, deeper low down), so its foot
    // bellies out past the shrouds as a real genoa does. Built bellying to starboard; setSails mirrors it.
    const jib = new THREE.Group(); jib.position.copy(tack); g.add(jib);
    const axis = head.clone().sub(tack).normalize();
    const h = head.clone().sub(tack), clew = V(0, S(8.8) + 0.45 - tack.y, MAST_Z + 2.4 - tack.z);
    const JH = V(h.x, h.y - 0.3, h.z);                       // the genoa's head, a little below the stay's top
    // the foot along the deck (the owner): sheeted close-hauled (JIB_UPWIND), the foot runs just inside the
    // lifelines from the tack to the clew, outside the shrouds, instead of the straight line between them, so the
    // shrouds and spreaders pass inside the sail. Where it lies, as a shift in the sail's own frame, blended out
    // up the luff (JIB_FOOT_BLEND)
    const toBoat = new THREE.Quaternion().setFromAxisAngle(axis, JIB_UPWIND * Math.PI / 180), toSail = toBoat.clone().invert();
    const footShift = u => {
        const c = clew.clone().multiplyScalar(u), b = c.clone().applyQuaternion(toBoat).add(tack);
        const zb = b.z + LN.LOA / 2, inside = zb > 0.3 ? HB(Math.min(LN.LOA, zb)) - 0.08 - 0.08 : 0;   // 8 cm in from the lifelines
        if (!(inside > b.x)) return V(0, 0, 0);
        b.x = inside; return b.sub(tack).applyQuaternion(toSail).sub(c);
    };
    const sailAt = (v, u, off = 0) => {                       // v up the luff 0..1, u luff to leech 0..1
        const lu = JH.clone().multiplyScalar(v), le = clew.clone().lerp(JH, v);
        const p = lu.clone().lerp(le, u);
        const b = Math.min(1, v / JIB_FOOT_BLEND); p.addScaledVector(footShift(u), 1 - b * b * (3 - 2 * b));
        const t = Math.min(1, v / JIB_FLAT_FOOT), foot = t * t * (3 - 2 * t);   // the foot flat (the owner): upwind it runs inside the lifelines
        p.x += (0.2 - 0.1 * v) * foot * le.distanceTo(lu) * 6.75 * u * (1 - u) * (1 - u) + off;
        // twist: none at the foot, opening up the luff, so close-hauled her leech lies on the spreader tips from
        // outside (the owner); about the stay, the way the sail swings
        return p.applyAxisAngle(axis, (JIB_TWIST[0] * v + JIB_TWIST[1] * v * v) * Math.PI / 180);
    };
    const grid = (v0, v1, nv, nu, m, off = 0) => {            // a patch of the sail as a mesh
        const p = [], ix = [];
        for (let i = 0; i <= nv; i++) for (let j = 0; j <= nu; j++) p.push(...sailAt(v0 + (v1 - v0) * i / nv, j / nu, off).toArray());
        for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) { const a = i * (nu + 1) + j, b = a + nu + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); }
        return mesh(p, ix, m, jib);
    };
    const jibMap = own && sailTexture(THREE, 'jib'), jibM = own ? surface(THREE, 0xf7f4ea, 'cloth', { opacity: 0.93, map: jibMap }) : sailM;
    if (own) jibM.userData.texture = 'sail_jib';
    const jibMesh = grid(0, 1, 12, 10, jibM);
    if (own) {                                              // u luff to leech, v foot to head, as the grid is laid
        const uv = []; for (let i = 0; i <= 12; i++) for (let j = 0; j <= 10; j++) uv.push(j / 10, i / 12);
        jibMesh.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    }
    for (const v of [0.25, 0.5, 0.75]) {                     // telltales on the luff, a metre back, at three heights
        const a = sailAt(v, 0.1), b = sailAt(v, 0.14), c = sailAt(v + 0.02, 0.1);
        const dir = b.clone().sub(a).normalize(), n = dir.clone().cross(c.clone().sub(a)).normalize();
        telltale(jib, a, dir, n, 0xd62828);
    }
    if (markM) for (const v of [0.55, 0.8]) for (const off of [0.03, -0.03]) grid(v - 0.003, v + 0.003, 1, 10, markM, off);   // draft stripes
    // the genoa tracks: aluminium T-track along each side deck, just inboard of the toerail, from abreast the
    // mast's aft shrouds to the cockpit, a car on each; the leeward sheet runs clew -> car -> aft to a black turning block on the side deck by the
    // coaming, a little aft of the primary winch -> forward and up to that winch (from a race photo of Typon)
    const GX = table(LN.sheet.tracks[0]), { LEAD, TBZ } = LN.sheet, TBX = AN.sheet_block_stbd[0];   // the car runs on the outer track
    for (const sx of [1, -1]) {
        for (const tr of LN.sheet.tracks) {
            const [[z0], [z1]] = tr, x = table(tr), pts = [];
            for (let i = 0; i <= 8; i++) { const zb = z0 + (z1 - z0) * i / 8; pts.push(V(sx * x(zb), S(zb) + 0.02, Z(zb))); }
            for (let i = 1; i < pts.length; i++) rod(pts[i - 1], pts[i], 0.018, steel, fixed);
        }
        add(new THREE.BoxGeometry(0.07, 0.06, 0.16), dark, [sx * GX(LEAD), S(LEAD) + 0.05, Z(LEAD)]);   // the car and its block
        add(new THREE.BoxGeometry(0.07, 0.06, 0.16), dark, [sx * table(LN.sheet.tracks[1])(LEAD), S(LEAD) + 0.05, Z(LEAD)]);   // and one on the inner track
        add(new THREE.BoxGeometry(0.11, 0.07, 0.2), dark, [sx * TBX, S(TBZ) + 0.035, Z(TBZ)], fixed);   // the turning block
    }
    const sheet = ropeLine(4);
    // Typon: the sheets round her primaries, tailed and coiled on the bench (winchWrap), in the hull (and her models)
    if (body) { const w = winchWrap(LN).path; for (const sx of [1, -1]) setRope(ropeLine(w.length, g), w.map(([x, y, z]) => [sx * x, y, z])); }
    // the sheet's lead to starboard after the clew: the car, the turning block, the primary winch (mirrored to port)
    // (the inner track's car under JIB_INNER_MAX, sheetLeadFor)
    const sheetLead = sheetLeadFor(false), sheetLeadInner = sheetLeadFor(true);
    const setSheet = (side, jibDeg) => {                    // after the genoa has swung: its clew, in the hull's frame
        jib.updateMatrix();
        const c = clew.clone().applyMatrix4(jib.matrix), lead = Math.abs(jibDeg) <= JIB_INNER_MAX ? sheetLeadInner : sheetLead;
        setRope(sheet, [c.toArray(), ...lead.map(([x, y, z]) => [side * x, y, z])]);
    };

    // symmetrical spinnaker, banded or solid (kite), on a pole to windward. Built for wind from port (pole to
    // port, sail flying to starboard) and mirrored for the other gybe; the whole group pivots on the
    // mast so the sail turns to leeward as the wind comes forward.
    const spin = new THREE.Group(); spin.position.set(0, 0, MAST_Z); spin.visible = false; g.add(spin);
    const kiteMarks = new THREE.Group(); spin.add(kiteMarks);
    let kitePanel = null;
    {
        const W = 9.5, FOOT_Y = DECK + 2.0, FOOT_Z = -5.6, HEAD_Y = TOP - 0.5, HEAD_Z = -0.6, BELLY = 3.2, NU = markM ? 32 : 12, NV = markM ? 40 : 16;
        const at = (u, v) => {
            const w = W * (0.8 + 0.5 * Math.sin(Math.PI * v * 0.9)) * Math.sqrt(1 - v);
            const belly = BELLY * Math.sin(Math.PI * u) * Math.pow(Math.sin(Math.PI * Math.min(v, 0.999)), 0.7) + 1.2 * Math.sin(Math.PI * v);
            return [(u - 0.5) * w, FOOT_Y + v * (HEAD_Y - FOOT_Y), FOOT_Z + v * (HEAD_Z - FOOT_Z) - belly];
        };
        const ka = new THREE.Color(kite[0]), kb = new THREE.Color(kite[1]), sp = [], sc = [], uv = [];
        for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
            const a = at(i / NU, j / NV), b = at((i + 1) / NU, j / NV), c = at(i / NU, (j + 1) / NV), d = at((i + 1) / NU, (j + 1) / NV);
            sp.push(...a, ...b, ...c, ...c, ...b, ...d);
            uv.push(i / NU, j / NV, (i + 1) / NU, j / NV, i / NU, (j + 1) / NV, i / NU, (j + 1) / NV, (i + 1) / NU, j / NV, (i + 1) / NU, (j + 1) / NV);
            for (const [du, dv] of [[1 / 3, 1 / 3], [2 / 3, 2 / 3]]) {   // each triangle its own colour, from its centre
                const col = markM ? (typonKite((i + du) / NU, (j + dv) / NV) ? ka : kb)   // Typon: her kite's panels
                    : Math.floor(j / 2) % 2 ? kb : ka;                   // horizontal bands, two cells tall (one colour twice = solid)
                for (let k = 0; k < 3; k++) sc.push(col.r, col.g, col.b);
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.computeVertexNormals();
        const tex = markM && panelTexture(THREE, 'kite', typonKite, kite[0], kite[1]);   // Typon's panels, smooth in the browser
        const sail = new THREE.Mesh(geo, tex ? surface(THREE, 0xffffff, 'cloth', { map: tex }) : surface(THREE, 0xffffff, 'cloth', { vertexColors: true }));
        spin.add(sail);
        if (markM) kitePanel = { mesh: sail, fn: typonKite, colours: kite };   // for the Vision export: her panels as an image
        const from = new THREE.Vector3(0, DECK + 1.5, 0), to = new THREE.Vector3(...at(0, 0)), dir = to.clone().sub(from), len = dir.length();
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 6), dark);
        pole.position.copy(from).addScaledVector(dir, 0.5);
        pole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        spin.add(pole);
        g.userData.spinClew = V(...at(1, 0));                     // the clew, in the kite's frame (its sheet: setSpinSheet)
        // the pole's ends: on the mast (in the boat's frame) and at the tack (in the kite's); setSails re-aims it each
        // time, so it stays on the mast when the kite is shifted to windward for the blooper (the owner)
        // len: the pole's length, taken before dir.normalize() above (after it, dir.length() is 1: setSails then drew the pole 46 m long)
        g.userData.spinPole = { pole, len, mast: V(0, DECK + 1.5, MAST_Z), tack: to.clone() };
        if (markM) {                                           // her sail number and the eagle on the white band
            // quads in metres ([y up from the foot, z across]) laid on the kite: the number front and back (the
            // back one a little lower, as on the sail), read from ahead and from astern; the eagle on the front.
            // In their own group, mirrored back with the kite on the other gybe so they never read backwards
            // (they sit on the centre line, where the kite is symmetrical).
            const K = HEAD_Y - FOOT_Y, wAt = v => W * (0.8 + 0.5 * Math.sin(Math.PI * v * 0.9)) * Math.sqrt(1 - v);
            const onKite = (qs, m, off, tris = qs.flatMap(([a, b, c, d]) => [a, b, c, c, b, d])) => {   // off: metres off the sail, + = in front (the convex side)
                const p = [], e = 1e-3;
                for (const [y, z] of tris) {
                    const v = y / K, u = 0.5 + z / wAt(v), q = V(...at(u, v));
                    const n = V(...at(u + e, v)).sub(q).cross(V(...at(u, v + e)).sub(q)).normalize();
                    if (n.z > 0) n.negate();                       // the front faces forward (-z)
                    p.push(...q.addScaledVector(n, off).toArray());
                }
                const geo = new THREE.BufferGeometry();
                geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
                geo.computeVertexNormals();
                kiteMarks.add(new THREE.Mesh(geo, m));
            };
            const numM = M(KITE_MARKS.number, 'cloth'), eagleM = M(KITE_MARKS.eagle, 'cloth');
            onKite(lettering('59855', 0.85, 0.14, 0, 0.67 * K, -1), numM, 0.12);    // front: read from ahead (-x is right)
            onKite(lettering('59855', 0.85, 0.14, 0, 0.61 * K, 1), numM, -0.12);    // back: read from astern
            const ES = 3.2, eagle = EAGLE.map(([x, y]) => new THREE.Vector2(x, y));   // 3.4 m across, under the number
            onKite([], eagleM, 0.12, THREE.ShapeUtils.triangulateShape(eagle, []).flat().map(k => [0.455 * K + EAGLE[k][1] * ES, -EAGLE[k][0] * ES]));
        }
    }
    // the spinnaker's sheet: clew -> the turning block on the leeward quarter -> forward to the winch (TYPON_LINES.spinSheet)
    const SS = LN.spinSheet, ssBlock = sx => V(sx * (HB(SS.block[0]) - SS.block[1]), S(SS.block[0]) + 0.06, Z(SS.block[0]));
    const ssWinch = LN.winches.top.find(([zb]) => zb === SS.winch);
    const spinLead = [ssBlock(1).toArray(), [ssWinch[1], S(SS.winch) + TH + 0.15, Z(SS.winch)]];   // to starboard: the block, the winch
    const spinSheet = ropeLine(3); spinSheet.visible = false;
    for (const sx of [1, -1]) add(new THREE.BoxGeometry(0.1, 0.07, 0.16), dark, ssBlock(sx).toArray(), fixed);   // the turning blocks
    const setSpinSheet = side => {
        spin.updateMatrix();
        const c = g.userData.spinClew.clone().applyMatrix4(spin.matrix), sx = Math.sign(c.x) || side, b = ssBlock(sx);   // the block on the clew's side
        setRope(spinSheet, [c.toArray(), b.toArray(), [sx * spinLead[1][0], spinLead[1][1], spinLead[1][2]]]);
    };
    // with the kite's two aboard: the sheet from its winch to the trimmer's hands, and the guy from the pole's end by the
    // windward quarter to the winch there and the hands on it. Made at the first setCrew that has them, so not in AR
    let guy, tails;
    const kiteLines = ({ trim, guy: g2 }) => {
        guy ??= ropeLine(3); tails ??= [ropeLine(3), ropeLine(3)];
        guy.visible = spin.visible; if (!spin.visible) { for (const o of tails) o.visible = false; return; }
        spin.updateMatrix();
        const sp = g.userData.spinPole, end = sp.pole.position.clone().addScaledVector(V(0, 1, 0).applyQuaternion(sp.pole.quaternion), sp.len / 2).applyMatrix4(spin.matrix);
        const lee = Math.sign(g.userData.spinClew.clone().applyMatrix4(spin.matrix).x) || 1, winch = sx => [sx * spinLead[1][0], spinLead[1][1], spinLead[1][2]];
        setRope(guy, [end.toArray(), ssBlock(-lee).toArray(), winch(-lee)]);
        [[trim, lee, 2.2], [g2, -lee, 0.8]].forEach(([p, sx, reach], k) => {      // only once they have it in hand
            const a = winch(sx), h = p.hands, near = h.map(q => Math.hypot(q[0] - a[0], q[2] - a[2])), [p1, p2] = near[0] < near[1] ? h : [h[1], h[0]];
            const on = tails[k].visible = k ? near.some(d => d < reach) && Math.abs(p.hip[0]) < 1 : p.nod < -0.35;
            if (on) setRope(tails[k], [a, p1, p2]);
        });
    };

    // the blooper (Typon only, dead downwind): a light sail tacked at the stem and flown to leeward outside
    // the main, its head eased off the masthead, red and white bands (from a race photo of her). Built to
    // starboard; setSails mirrors it with the boom.
    const bloop = new THREE.Group(); bloop.visible = false; g.add(bloop);
    if (markM) {
        // head close by the masthead; luff and leech both curve out to leeward, the foot sags in a curve
        const T = V(0.5, DECK + 0.7, Z(0.6)), C = V(11, DECK + 1.5, MAST_Z - 2), H = V(1.2, TOP - 0.8, MAST_Z - 1.2);
        const out = V(0.5, 0, -0.85).normalize(), NU = 20, NV = 32, sp = [], sc = [], uv = [];
        const red = new THREE.Color(kite[0]), wht = new THREE.Color(kite[1]);
        const at = (u, v) => {
            const p = T.clone().lerp(C, u).lerp(H, v), arc = Math.sin(Math.PI * Math.min(v, 1));
            p.x += arc * (4.5 + 3.5 * u);                                   // the luff (u 0) and leech (u 1) bow outward
            p.y -= 1.2 * Math.sin(Math.PI * u) * (1 - v) ** 3;              // the foot sags
            return p.addScaledVector(out, 2.0 * Math.sin(Math.PI * u) * Math.pow(Math.sin(Math.PI * Math.min(v, 0.999)), 0.6)).toArray();
        };
        for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
            const a = at(i / NU, j / NV), b = at((i + 1) / NU, j / NV), c = at(i / NU, (j + 1) / NV), d = at((i + 1) / NU, (j + 1) / NV);
            sp.push(...a, ...b, ...c, ...c, ...b, ...d);
            uv.push(i / NU, j / NV, (i + 1) / NU, j / NV, i / NU, (j + 1) / NV, i / NU, (j + 1) / NV, (i + 1) / NU, j / NV, (i + 1) / NU, (j + 1) / NV);
            const col = blooperBands((i + 0.5) / NU, (j + 0.5) / NV) ? red : wht;
            for (let k = 0; k < 6; k++) sc.push(col.r, col.g, col.b);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.computeVertexNormals();
        const tex = panelTexture(THREE, 'blooper', blooperBands, kite[0], kite[1]);
        const m = bloop.add(new THREE.Mesh(geo, tex ? surface(THREE, 0xffffff, 'cloth', { map: tex }) : surface(THREE, 0xffffff, 'cloth', { vertexColors: true })));
        // a size smaller than the spinnaker (the owner's note): shrunk about the tack, which stays at the stem
        const k = 0.85, mesh = m.children[m.children.length - 1];
        mesh.scale.setScalar(k); mesh.position.copy(T).multiplyScalar(1 - k);
    }

    // crew (from a race photo of Typon): grey jackets, dark trousers, caps. The helmsman stands aft of the
    // wheel to windward, two trimmers sitting on the windward coaming by the genoa winch;
    // the regatta's green Rolex flag on the backstay, flying to leeward. Built for the sails to starboard; setSails mirrors the group on the other tack.
    const crew = new THREE.Group(); g.add(crew);
    let people;                                               // the helm and two trimmers, for the AR export
    {
        const jacket = M(0x8a929c, 'cloth'), legs = M(0x1d2230, 'cloth'), skin = M(0xc99a78, 'matte'), cap = M(0x2b3340, 'cloth');
        // what they wear over it, from the owner's clips, on a torso with its hips at the origin: shoulders, collar,
        // an inflatable lifejacket (two red lobes, a black belt), wraparound sunglasses. The faces stay plain
        const black = M(0x1b1e24, 'cloth'), red = M(0xa82a2c, 'cloth'), hiVis = M(0xc9d82a, 'cloth'), white = M(0xe4e5e2, 'matte'), lens = M(0x15181d, 'gloss');
        const dress = (torso, head, hood) => {
            add(new THREE.CapsuleGeometry(0.075, 0.27, 6, 16), jacket, [0, 0.49, 0.01], torso).rotation.z = Math.PI / 2;
            add(new THREE.CylinderGeometry(0.07, 0.095, 0.1, 18), hood ? hiVis : jacket, [0, 0.59, 0.01], torso);
            for (const sx of [-1, 1]) {
                const lobe = add(new THREE.CapsuleGeometry(0.04, 0.2, 4, 12), red, [sx * 0.075, 0.39, -0.125], torso); lobe.scale.z = 0.6; lobe.rotation.z = sx * 0.12;
            }
            const collar = add(new THREE.TorusGeometry(0.1, 0.032, 8, 18, Math.PI), red, [0, 0.55, 0.0], torso); collar.rotation.x = Math.PI / 2;   // round the back of the neck
            add(new THREE.CylinderGeometry(0.163, 0.163, 0.045, 22), black, [0, 0.23, 0], torso).scale.set(1.16, 1, 0.83);
            add(new THREE.BoxGeometry(0.05, 0.05, 0.02), white, [0, 0.23, -0.137], torso);   // the buckle
            add(new THREE.SphereGeometry(0.109, 18, 3, 1.5 * Math.PI - 0.85, 1.7, 1.42, 0.32), lens, [0, 0.13, 0], head);
        };
        // one person, facing local -z, feet (standing) or seat (sitting) at the origin
        const person = (sit, [x, y, z], yaw, hood = false) => {
            const p = new THREE.Group(); p.position.set(x, y, z); p.rotation.y = yaw; crew.add(p);
            const hip = sit ? 0.06 : 0.86, top = hip + 0.62;
            const upper = new THREE.Group(); upper.position.y = hip; p.add(upper);           // from the hips up
            const arms = new THREE.Group(); arms.position.set(0, top - 0.1 - hip, 0); upper.add(arms); p.userData.arms = arms;   // from the shoulders (the Vision app swings them)
            const limbs = { legs: [], arms: [], boots: [], gloves: [], tops: [] };                                            // [upper half, lower half], left (-x) first: setCrew bends them
            for (const sx of [-1, 1]) {
                const [a, b, c] = sit ? [V(sx * 0.1, 0.07, 0), V(sx * 0.11, 0.12, -0.42), V(sx * 0.12, -0.3, -0.55)] : [V(sx * 0.1, hip, 0), V(sx * 0.1, hip / 2, 0), V(sx * 0.1, 0, 0)];
                limbs.legs.push([rod(a, b, 0.075, legs, p, 14), rod(b, c, sit ? 0.065 : 0.075, legs, p, 14)]);
                const boot = new THREE.Group(); boot.position.copy(c); p.add(boot); limbs.boots.push(boot);
                add(new THREE.BoxGeometry(0.1, 0.075, 0.25), black, [0, 0.05, -0.05], boot); add(new THREE.BoxGeometry(0.105, 0.022, 0.26), white, [0, 0.008, -0.05], boot);   // deck boots, white soles
                const e = V(sx * 0.19, -0.15, -0.15);                                         // arms, forward
                limbs.arms.push([rod(V(sx * 0.21, 0, 0), e, 0.055, jacket, arms, 14), rod(e, V(sx * 0.17, -0.3, -0.3), 0.055, jacket, arms, 14)]);
                limbs.tops.push(add(new THREE.SphereGeometry(0.062, 16, 12), jacket, [sx * 0.21, 0, 0], arms));
                limbs.gloves.push(add(new THREE.SphereGeometry(0.058, 16, 12), black, [sx * 0.17, -0.3, -0.3], arms));
            }
            add(new THREE.CapsuleGeometry(0.16, 0.34, 7, 20), jacket, [0, 0.3, 0], upper).scale.set(1.15, 1, 0.8);
            const head = new THREE.Group(); head.position.y = 0.62; upper.add(head);
            add(new THREE.SphereGeometry(0.105, 20, 14), skin, [0, 0.13, 0], head);
            add(new THREE.SphereGeometry(0.11, 20, 9, 0, Math.PI * 2, 0, Math.PI / 2), cap, [0, 0.165, 0], head);
            add(new THREE.BoxGeometry(0.16, 0.015, 0.1), cap, [0, 0.178, -0.13], head);         // the cap's brim
            dress(upper, head, hood);
            p.userData.rig = { upper, head, limbs };
            return p;
        };
        const sailing = [person(false, AN.crew_helm, 0),                       // helmsman, aft of the wheel's windward rim
            person(true, AN.crew_trim_fwd, -Math.PI / 2 + 0.3),               // trimmers on the windward coaming by the winch,
            person(true, AN.crew_trim_aft, -Math.PI / 2 + 0.3, true)];              // legs into the cockpit
        people = sailing;
        // the handle in the primary winch the crew are winding (crew.js HANDLE, handleAt): a flat arm out from the drum
        // and an upright grip. setHandle(where, HANDLE); hidden until then, so the AR export leaves it out
        const handle = new THREE.Group(); handle.visible = false; g.add(handle);
        g.userData.setHandle = (at, H) => {
            handle.visible = !!at; if (!at) return;
            if (!handle.children.length) {
                add(new THREE.BoxGeometry(H.arm + 0.05, 0.022, 0.034), steel, [H.arm / 2, H.up - 0.075, 0], handle);
                rod(V(0, H.up - 0.13, 0), V(0, H.up - 0.06, 0), 0.02, steel, handle); rod(V(H.arm, H.up - 0.07, 0), V(H.arm, H.up + 0.075, 0), 0.019, legs, handle);
                handle.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
            }
            handle.position.set(...(at.side > 0 ? AN.primary_winch_port : AN.primary_winch_stbd)); handle.rotation.y = -at.angle;
        };
        // setCrew({ helm, fwd, aft, trim, guy }, heel°, figure): the crew (the kite's two only if given, made then) posed in the boat's frame (crew.js crewAt and figure, passed in: this file imports nothing), elbows and knees bent
        // to reach. The first call takes the arms off their group; the AR export never calls it
        const UP = V(0, 1, 0);
        const aim = (o, a, b) => { const A = V(...a), d = V(...b).sub(A), l = d.length() || 1e-6; o.position.copy(A).addScaledVector(d, 0.5);
            o.quaternion.setFromUnitVectors(UP, d.divideScalar(l)); o.scale.y = l / o.geometry.parameters.height; };
        g.userData.setCrew = (poses, heel, figure) => {
            const s = crew.scale.x || 1;
            if (poses.trim && sailing.length < 5) for (const hood of [false, false]) { const p = person(false, [0, 0, 0], 0, hood); p.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); sailing.push(p); }
            sailing.forEach((p, i) => {
                const q = poses[['helm', 'fwd', 'aft', 'trim', 'guy'][i]], { upper, head, limbs } = p.userData.rig;
                if (!p.userData.posed) {
                    p.userData.posed = true; for (const m of [...limbs.arms.flat(), ...limbs.gloves, ...limbs.tops]) p.add(m);
                    for (const [m, r, mat] of [...limbs.arms.map(l => [l[0], 0.057, jacket]), ...limbs.legs.map(l => [l[0], 0.077, legs])]) m.userData.joint = add(new THREE.SphereGeometry(r, 16, 12), mat, [0, 0, 0], p);
                    upper.position.y = 0; p.rotation.y = 0;
                }
                p.position.set(s * q.hip[0], q.hip[1], q.hip[2]); p.scale.x = s;   // the crew group is mirrored: undone here, so p's axes are the boat's, from the hip
                const fig = figure(q, heel), set = ([one, two], [a, j, end], tip) => { aim(one, a, j); aim(two, j, end); one.userData.joint.position.set(...j); tip.position.set(...end); };
                upper.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(...fig.right), V(...fig.up), V(...fig.back)));
                head.rotation.set(fig.head[0], fig.head[1], 0, 'YXZ');
                for (const k of [0, 1]) {
                    set(limbs.arms[k], fig.arms[k], limbs.gloves[k]); limbs.tops[k].position.set(...fig.arms[k][0]);
                    set(limbs.legs[k], fig.legs[k], limbs.boots[k]); limbs.boots[k].rotation.y = q.yaw;
                }
            });
            if (poses.trim) kiteLines(poses);
        };
        // at the finish (celebrate, below): the same three on their feet on the windward side, facing the camera,
        // each waving one arm overhead. Hidden while racing, and left out of the AR export
        const cheer = new THREE.Group(); cheer.visible = false; crew.add(cheer);
        const arms = [];
        for (const [x, zb] of [[-0.55, 13.15], [-(HB(10.2) - 0.45), 10.2], [-(HB(11.0) - 0.45), 11.0], [-(HB(8.6) - 0.45), 8.6], [-(HB(11.8) - 0.4), 11.8]]) {
            const p = new THREE.Group(); p.position.set(x, S(zb) + 0.03, Z(zb)); cheer.add(p);
            const hip = 0.86, top = hip + 0.62;
            for (const sx of [1, -1]) rod(V(sx * 0.1, 0, 0), V(sx * 0.1, hip, 0), 0.075, legs, p);
            add(new THREE.CapsuleGeometry(0.16, 0.34, 3, 8), jacket, [0, hip + 0.3, 0], p).scale.set(1.15, 1, 0.8);
            add(new THREE.SphereGeometry(0.105, 10, 8), skin, [0, top + 0.13, 0], p);
            add(new THREE.SphereGeometry(0.11, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), cap, [0, top + 0.165, 0], p);
            add(new THREE.BoxGeometry(0.16, 0.015, 0.1), cap, [0, top + 0.178, -0.13], p);
            rod(V(-0.21, top - 0.1, 0), V(-0.26, top - 0.62, -0.05), 0.055, jacket, p);           // one arm down
            const torso = new THREE.Group(), head = new THREE.Group(); torso.position.y = hip; head.position.y = top; p.add(torso, head); dress(torso, head, arms.length === 2);
            const arm = new THREE.Group(); arm.position.set(0.21, top - 0.08, 0); p.add(arm);     // the other waving, from the shoulder
            rod(V(0, 0, 0), V(0.12, 0.56, 0), 0.055, jacket, arm);
            add(new THREE.SphereGeometry(0.06, 8, 6), skin, [0.13, 0.62, 0], arm);                // the hand
            arms.push(arm);
        }
        // celebrate(on, t s, camera bearing relative to the bow, °): the crew on their feet, waving at the camera
        g.userData.celebrate = (on, t = 0, rel = 180) => {
            cheer.visible = on; for (const p of sailing) p.visible = !on;
            if (!on) return;
            const yaw = -rel * Math.PI / 180 * (crew.scale.x || 1);       // the crew group is mirrored on the other tack
            cheer.children.forEach((p, i) => { p.rotation.y = yaw; arms[i].rotation.z = -0.25 + 0.4 * Math.sin(7 * t + i * 1.9); });
        };
        g.userData.cheer = cheer;
        // the flag: 0.6 x 0.4 m, hoisted on the backstay 2.4 m above the deck, flying aft and to leeward. Its hoist
        // (the local -y edge) lies along the stay, which slopes aft to the transom (upright, it stood off the
        // stay at an angle: the owner's note), and it swings 0.6 rad to leeward about the stay
        const b0 = V(0, TOP, MAST_Z), b1 = V(0, sT + 0.1, Z(TOPC) - 0.15), at = V(...AN.backstay_flag);
        const stay = b1.clone().sub(b0).normalize();
        const flag = new THREE.Group(); flag.position.copy(at); crew.add(flag);
        flag.quaternion.setFromAxisAngle(stay, -0.6).multiply(new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), stay));
        const fw = 0.6, fh = 0.4, green = M(0x00603b, 'cloth');
        const NX = 10, NY = 3, cloth = [], cix = [];             // a grid, so it can flap (flap below)
        for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) cloth.push(0, -fh * j / NY, fw * i / NX);
        for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; cix.push(a, a + 1, b, b, a + 1, b + 1); }
        mesh(cloth, cix, green, flag);
        const gold = M(0xd9b44a, 'cloth');
        for (const sx of [1, -1]) {                              // ROLEX on both faces, read from either side
            const p = [];
            for (const q of lettering('ROLEX', 0.1, 0.018, fw / 2, -fh / 2 - 0.05, -sx))
                for (const [y, z] of sx > 0 ? [q[0], q[1], q[2], q[2], q[1], q[3]] : [q[0], q[2], q[1], q[1], q[2], q[3]]) p.push(sx * 0.004, y, z);
            mesh(p, p.map((_, i) => i).slice(0, p.length / 3), gold, flag);
        }
        // flap(t s, tws kn): a wave runs aft along the flag, growing towards the fly, quicker in more wind.
        // The letters move with the cloth (same function of z), so they stay on it.
        const base = flag.children.map(m => Float32Array.from(m.geometry.attributes.position.array));
        g.userData.flap = (t, tws) => {
            const w = 5 + 0.35 * Math.min(tws || 8, 30), amp = 0.035 + 0.002 * Math.min(tws || 8, 30);
            flag.children.forEach((m, k) => {
                const b0 = base[k], pos = m.geometry.attributes.position, a = pos.array;
                for (let i = 0; i < a.length; i += 3) {
                    const u = b0[i + 2] / fw;
                    a[i] = b0[i] + amp * u * (Math.sin(9 * u - w * t) + 0.35 * Math.sin(17 * u - 1.7 * w * t - 3 * b0[i + 1]));
                }
                pos.needsUpdate = true; m.geometry.computeVertexNormals();
            });
        };
    }

    {   // the telltales flutter, quicker in more wind; chained after the flag's flap (if this boat has one)
        const flagFlap = g.userData.flap;
        g.userData.flap = (t, tws) => {
            flagFlap?.(t, tws);
            const w = 6 + 0.4 * Math.min(tws || 8, 30);
            for (const p of tells) { const ph = p.userData.ph, m = p.children[0];
                m.rotation.y = 0.2 * Math.sin(w * t + ph) + 0.08 * Math.sin(2.3 * w * t + ph); m.rotation.z = 0.12 * Math.sin(1.6 * w * t + 2 * ph); }
        };
    }
    // luff(real s, 0..1): the genoa flogging as she goes through the wind, about the trim setSails gave it
    let jibTrim = 0;
    g.userData.luff = (t, k) => jib.quaternion.setFromAxisAngle(axis, (jibTrim + k * (7 * Math.sin(17 * t) + 4 * Math.sin(27.3 * t + 1))) * DEG);
    g.userData.setSails = (boomDeg, jibDeg, spinLead = null, blooper = false) => {
        jibTrim = jibDeg;
        boom.rotation.y = boomDeg * DEG; setMainsheet(boomDeg * DEG);
        jib.quaternion.setFromAxisAngle(axis, jibDeg * DEG);
        jib.scale.x = Math.sign(jibDeg) || 1;                       // the belly to leeward
        setSheet(Math.sign(jibDeg) || 1, jibDeg);
        // spinLead: null = no spinnaker; otherwise signed like the boom (+ = flying to starboard)
        crew.scale.x = Math.sign(boomDeg) || 1;                     // the crew to windward, the flag to leeward
        spin.visible = spinLead != null;
        jib.visible = !spin.visible;                                  // the jib is down under the kite
        sheet.visible = jib.visible;
        spinSheet.visible = spin.visible;
        if (spin.visible) {
            const side = Math.sign(spinLead) || Math.sign(boomDeg) || 1;
            spin.scale.x = side; kiteMarks.scale.x = side;
            spin.rotation.y = (spinLead - (blooper ? side * 12 : 0)) * DEG;   // with the blooper up, pulled to windward on its pole
            spin.position.x = blooper ? -side * 2.5 : 0;
            setSpinSheet(side);
            {   // the pole, from the mast toward the tack, in the kite's frame. Aimed, never stretched: it keeps its
                // own length (with the blooper up the tack is ~1.9 m beyond its end; stretched, it was 8.7 m)
                const sp = g.userData.spinPole; spin.updateMatrix();
                const a = sp.mast.clone().applyMatrix4(spin.matrix.clone().invert()), d = sp.tack.clone().sub(a).normalize();
                sp.pole.position.copy(a).addScaledVector(d, sp.len / 2);
                sp.pole.quaternion.setFromUnitVectors(V(0, 1, 0), d);
            }
        }
        const up = spin.visible ? -(Math.sign(spinLead) || Math.sign(boomDeg) || 1) : 0;   // the windward pole is in use
        poles[0].visible = up !== 1; poles[1].visible = up !== -1;
        bloop.visible = spin.visible && blooper; bloop.scale.x = Math.sign(boomDeg) || 1;   // not in AR
    };
    g.userData.parts = { boom, jib, jibAxis: axis, clew, sheetLead, sheetLeadInner, wheel, people, spin, kitePanel, spinLead, mainsheetBlocks: [highBlock, lowBlock, TRX - 0.1], crew, blooper: bloop, cheer: g.userData.cheer, mainsheet, sheets, display };   // for the AR export (tools/export_ar.mjs)
    if (body) fixed.traverse(o => o.geometry?.dispose());     // the code's own fixed parts, not drawn
    g.rotation.order = 'YXZ';
    return g;
}

/**
 * Sail angles off the centre line for a true wind angle (unsigned, degrees): close-hauled the main
 * is nearly central, by a run it is out against the shrouds. A rough trim curve, for the picture only.
 */
// the colours of the number and the eagle on Typon's kite (the AR export leaves them off the rivals)
export const KITE_MARKS = { number: 0x9b1b30, eagle: 0xe8e01a };
export const SPIN_TWA = 110;
export const BLOOPER_TWA = 170;   // Typon's blooper up at this TWA and above (the owner's choice: 180 +- 10)   // spinnaker up at this TWA and above (the logs don't record sail changes)
// The genoa close-hauled (the owner, 2026-12-18): under this apparent wind angle it is sheeted at JIB_UPWIND, its
// clew at the rail just inside the lifelines and its foot along the deck outside the shrouds; from it out, the old angles
export const JIB_INSIDE_AWA = 50;
// Typon's B&G display (makeSailboat): three small displays stacked in one black frame on the starboard vent box's
// aft face (zb, over the glb's glass), metres; as on the boat but polar performance (% of the ORC target speed)
// where she shows depth (the race files have no depth). The Vision app takes the rows and colours from here
// through the export (export_ar.mjs model.display).
export const DISPLAY = { x: 0.55, y: 0.11, face: 8.191, w: 0.13, h: 0.18, d: 0.014, sw: 0.115, sh: 0.165, glass: [0.18, 0.12],
    rows: [{ k: 'AWS', unit: 'kt', dp: 1 }, { k: 'POLAR', unit: '%', dp: 0 }, { k: 'BSP', unit: 'kt', dp: 1 }], lcd: '#8e9a90', ink: '#14181a', band: 0.07,
    label: 0.18, num: 0.86, stroke: 0.04 };   // text heights and the numbers' outline (thickens them where no bold font exists), fractions of a window's height
/** The display's numbers from a moment of the race: knots and % of ORC; AWS from the true wind and the boat's speed. */
export function displayValues(spd, tws, twa, pct) {
    const aws = spd == null || tws == null || twa == null ? null
        : Math.sqrt(tws * tws + spd * spd + 2 * tws * spd * Math.cos(twa * DEG));
    return { AWS: aws, POLAR: pct ?? null, BSP: spd ?? null };
}
/** The screen on a 2D canvas context, w x h px: black, with a window per row (black bands between), in each a
 * small label and unit and a big number. */
export function drawDisplay(c, w, h, vals) {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    const n = DISPLAY.rows.length, band = h * DISPLAY.band, rh = (h - band * (n - 1)) / n;
    DISPLAY.rows.forEach(({ k, unit, dp }, i) => {
        const y = i * (rh + band);
        c.fillStyle = DISPLAY.lcd; c.fillRect(0, y, w, rh);
        c.fillStyle = DISPLAY.ink;
        c.font = `bold ${Math.round(rh * DISPLAY.label)}px sans-serif`; c.textBaseline = 'top';
        c.textAlign = 'left'; c.fillText(k, w * 0.06, y + rh * 0.05);
        c.textAlign = 'right'; c.fillText(unit, w * 0.94, y + rh * 0.05);
        c.font = `bold ${Math.round(rh * DISPLAY.num)}px monospace`; c.textBaseline = 'alphabetic';
        const t = vals[k] == null ? '--' : vals[k].toFixed(dp);
        c.lineWidth = rh * DISPLAY.stroke; c.strokeStyle = DISPLAY.ink; c.lineJoin = 'round';
        c.strokeText(t, w * 0.95, y + rh * 0.97); c.fillText(t, w * 0.95, y + rh * 0.97);
    });
}
export const JIB_UPWIND = 13.5;          // the genoa close-hauled: its clew at the rail, just inside the lifelines (the owner)
export const JIB_FOOT_BLEND = 0.2;       // the foot's run along the deck blends into the sail's own shape this far up the luff
export const JIB_TWIST = [3, 6];          // the genoa's twist in degrees at v up the luff: [0] * v + [1] * v * v
export const JIB_FLAT_FOOT = 0.17;       // the genoa's belly grows from nothing at the foot to full this far up the luff (0..1)
export const JIB_INNER_MAX = 11;         // a genoa angle at or under this is on the inner lead (setSheet, the app)
// the apparent wind angle by the bow from the true wind angle and speed and the boat's speed (no leeway)
export const awaOf = (twa, tws, spd) => Math.atan2(tws * Math.sin(twa * DEG), tws * Math.cos(twa * DEG) + spd) / DEG;
export function trimFor(twa, awa = null) {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const inside = awa != null && awa < JIB_INSIDE_AWA;
    return { boom: clamp(4 + (twa - 35) * 0.6, 3, 80), jib: inside ? clamp(JIB_UPWIND + (awa - 30) * 0.015, JIB_UPWIND, JIB_UPWIND + 0.3) : clamp(13 + (twa - 35) * 0.3, 13, 45),
        spin: twa >= SPIN_TWA ? clamp((180 - twa) * 0.6, 0, 45) : null,   // dead downwind: straight ahead
        blooper: twa >= BLOOPER_TWA };
}

// ---- race data: shared by replay3d.html and the AR export (tools/export_ar.mjs), so both show the
// same tack side, trim and spinnaker. Rows are race-file rows (tools/race_tracks.py). ----
const DEG = Math.PI / 180, OWN = 'Typon';

export const wrap = a => ((a % 360) + 540) % 360 - 180;
export function bearing(a, b) {
    const la1 = a.lat * DEG, la2 = b.lat * DEG, dl = (b.lon - a.lon) * DEG;
    return (Math.atan2(Math.sin(dl) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl)) / DEG + 360) % 360;
}
// The race's moments, as [from, to, label] in seconds: the start, each bear-away and round-up (upwind
// becoming downwind and back, from the race file's scoring mode) and the finish. The AR dioramas play
// them in slow motion (tools/export_ar.mjs); the 3D page's Director view cuts to them.
// The marks rounded, estimated from Typon's track: every switch between upwind and downwind sailing after the
// start, at least 5 min after the last one. Each is { p, label }, p the track point where she switched.
export function roundings(pts, start, end) {
    const out = [];
    let mode = null, last = -Infinity;
    for (const p of pts) {
        if (p.t < start || p.t > end || !['u', 'd'].includes(p.mode)) continue;
        if (mode && p.mode !== mode && p.t - last > 300) { out.push({ p, label: p.mode === 'd' ? 'Bear away' : 'Round up' }); last = p.t; }
        mode = p.mode;
    }
    return out;
}
// Typon's tacks and gybes, timed: [{ kind: 'Tack' | 'Gybe', t0, t1, v0, vmin, tback }], v0 her speed through
// the water as she starts to turn, vmin the lowest it gets up to 20 s after she is round (it bottoms out late),
// and tback when she is back to 95% of v0 after that low (null if not within 2 min of the start of the turn).
// lost: the distance she fell behind herself, in metres: her speed short of v0, added up from the start of
// the turn until she is back (or 2 min). Speed through the water, not VMG: it leaves out the angle she sails
// at, so it is a rough count, which the page gives in boat lengths. One is where the wind changes sides
// (her heel flips; TWD comes from it, prepareRace) and stays changed 30 s either way, with her heading 30 s
// after at least 50° (a tack) or 30° (a gybe) from 30 s before. It starts when her heading leaves the old
// course by 10° and ends when it is within 10° of the new one, interpolated between the 5 s points, so a
// time is good to a second or two, not better.
export function manoeuvres(pts, start, end) {
    const side = p => p.hdg == null || p.twd == null ? 0 : Math.sign(wrap(p.hdg - p.twd));
    const at = tt => { const i = idxAt(pts, tt), a = pts[i], b = pts[i + 1];
        if (!b || Math.abs(a.t - tt) > 10 && Math.abs(b.t - tt) > 10) return null;
        const f = Math.max(0, Math.min(1, (tt - a.t) / (b.t - a.t || 1)));
        return a.hdg == null || b.hdg == null ? null : { hdg: (a.hdg + wrap(b.hdg - a.hdg) * f + 360) % 360, twd: f < 0.5 ? a.twd : b.twd }; };
    const out = [];
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], tc = b.t;
        if (tc < start || tc > end || !side(a) || !side(b) || side(a) === side(b)) continue;
        if (out.length && tc - out.at(-1).t1 < 20) continue;
        const pre = at(tc - 30), post = at(tc + 30);
        if (!pre || !post || side(pre) === side(post) || side(pre) !== side(a)) continue;
        const turn = Math.abs(wrap(post.hdg - pre.hdg)), kind = Math.abs(wrap(b.hdg - b.twd)) < 90 ? 'Tack' : 'Gybe';
        if (turn < (kind === 'Tack' ? 50 : 30)) continue;
        let t0 = tc, t1 = tc;
        for (let tt = tc; tt >= tc - 30; tt -= 0.5) { const q = at(tt); if (q && Math.abs(wrap(q.hdg - pre.hdg)) <= 10) { t0 = tt; break; } }
        for (let tt = tc; tt <= tc + 30; tt += 0.5) { const q = at(tt); if (q && Math.abs(wrap(q.hdg - post.hdg)) <= 10) { t1 = tt; break; } }
        if (t1 <= t0) continue;
        const v0 = speedAt(pts, t0), after = pts.filter(p => p.t >= t0 && p.t <= t1 + 20 && p.spd != null);
        const low = after.reduce((m, p) => !m || p.spd < m.spd ? p : m, null);
        const back = v0 != null && low ? pts.find(p => p.t >= Math.max(low.t, t1) && p.t <= t0 + 120 && p.spd != null && p.spd >= 0.95 * v0) : null;
        let lost = null;
        if (v0 != null) { lost = 0; for (let tt = t0; tt < (back ? back.t : t0 + 120); tt += 1) { const v = speedAt(pts, tt + 0.5); if (v != null) lost += (v0 - v) * 0.5144; } }
        out.push({ kind, t0, t1, v0, vmin: low ? low.spd : null, tback: back ? back.t : null, lost });
    }
    return out;
}
// her speed through the water at a moment, between the points (knots), or null
export function speedAt(pts, tt) {
    const i = idxAt(pts, tt), a = pts[i], b = pts[i + 1] ?? a;
    if (a.spd == null || b.spd == null || Math.abs(a.t - tt) > 10 && Math.abs(b.t - tt) > 10) return null;
    return a.spd + (b.spd - a.spd) * Math.max(0, Math.min(1, (tt - a.t) / (b.t - a.t || 1)));
}
export function raceMoments(pts, start, end) {
    return [[start - 60, start + 240, 'Start'],
        ...roundings(pts, start, end).slice(0, 4).map(({ p, label }) => [p.t - 90, p.t + 120, label]),
        [end - 180, end + 30, 'Finish']];
}
export function prepareRace(race, fields) {
    const list = race.boats.map(b => {
        const pts = b.pts.map((r, i) => {
            const p = Object.fromEntries(fields.map((f, k) => [f, r[k]]));
            if (b.inst) [p.heel, p.hdg] = b.inst[i];
            return p;
        });
        // AIS rivals have no heading: use the track's bearing (between neighbours, so it is centred)
        pts.forEach((p, i) => { if (p.hdg == null && pts.length > 1) p.hdg = bearing(pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]); });
        return { name: b.name, own: b.name === OWN, raw: b.pts, pts };
    });
    // Which side the sails go. TWA in the race file is unsigned, so the tack is read from Typon's heel
    // (+ = heeled to starboard, wind from port). Where she heels clearly, that also gives the true wind
    // direction, TWD = HDG - side x TWA, which every boat (and Typon when flat, e.g. on a run) uses
    // as the nearest such reading. An estimate: the page says so in the note under the readout.
    const o = list.find(b => b.own), twd = [];
    if (o) for (const p of o.pts) if (p.heel != null && Math.abs(p.heel) >= 5 && p.twa != null && p.hdg != null)
        twd.push([p.t, (p.hdg - Math.sign(p.heel) * p.twa + 360) % 360]);
    const twdAt = tt => {
        if (!twd.length) return null;
        let lo = 0, hi = twd.length - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (twd[m][0] < tt) lo = m + 1; else hi = m; }
        const c = [twd[lo], twd[lo - 1]].filter(Boolean).sort((a, b) => Math.abs(a[0] - tt) - Math.abs(b[0] - tt))[0];
        return Math.abs(c[0] - tt) < 1800 ? c[1] : null;
    };
    for (const b of list) {
        let side = 1, last = { boom: 4, jib: 13 };
        for (const p of b.pts) {
            if (b.own && p.heel != null && Math.abs(p.heel) >= 5) side = Math.sign(p.heel);
            else { const w = twdAt(p.t); if (w != null && p.hdg != null && Math.abs(wrap(p.hdg - w)) > 3) side = Math.sign(wrap(p.hdg - w)); }
            if (p.twa != null) last = trimFor(p.twa, p.tws != null && p.spd != null ? awaOf(p.twa, p.tws, p.spd) : null);
            p.boom = side * last.boom; p.jib = side * last.jib; p.spin = last.spin == null ? null : side * Math.max(last.spin, 0.01);
            p.blooper = !!last.blooper;
            if (b.own) p.twd = p.twa != null && p.hdg != null ? (p.hdg - side * p.twa + 360) % 360 : null;   // for the wind arrows
        }
    }
    return list;
}

export function idxAt(pts, tt) { let lo = 0, hi = pts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pts[m].t <= tt) lo = m; else hi = m - 1; } return lo; }
export const lerp = (a, b, f) => a == null ? b : b == null ? a : a + (b - a) * f;
export const angLerp = (a, b, f) => a == null ? b : b == null ? a : (a + wrap(b - a) * f + 360) % 360;
// A boat's state at time tt, or null outside its track or across a hole in it (no made-up positions).
export function stateAt(pts, tt, tol, gapS = 120) {
    if (tt < pts[0].t - tol || tt > pts.at(-1).t + tol) return null;
    const i = idxAt(pts, tt), a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    const gap = b.t - a.t;
    if (gap > gapS && tt - a.t > tol && b.t - tt > tol) return null;
    const f = gap > 0 && gap <= gapS ? Math.min(1, Math.max(0, (tt - a.t) / gap)) : 0;
    const near = f < 0.5 ? a : b;
    return { i, lat: lerp(a.lat, b.lat, f), lon: lerp(a.lon, b.lon, f), hdg: angLerp(a.hdg, b.hdg, f), heel: lerp(a.heel, b.heel, f),
        boom: lerp(a.boom, b.boom, f), jib: lerp(a.jib, b.jib, f), twd: angLerp(a.twd, b.twd, f), tws: lerp(a.tws, b.tws, f),
        spin: a.spin != null && b.spin != null && Math.sign(a.spin) === Math.sign(b.spin) ? lerp(a.spin, b.spin, f) : near.spin,
        blooper: near.blooper, p: near };
}
