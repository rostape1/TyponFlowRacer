"""Typon's body, built in Blender from the tables in static/js/sailboat3d.js, written as static/models/typon.glb.

    blender -b --python-exit-code 1 -P tools/build_boat.py -- [--stage hull|body] [--renders DIR] [--no-glb]

(--python-exit-code 1: without it Blender exits 0 even when this script fails, and a broken build looks fine.)

Blender 5.3.x, run headless. The hull tables have one copy, TYPON_LINES in sailboat3d.js: this script runs
`node tools/boat_lines.mjs` and reads them from its JSON, and holds no copy of any table value. It ports only the
formulas makeSailboat uses (the sections, the transom), so the two hulls agree by construction.

Frame: Blender is Z-up; the hull is built bow toward +Y, x to starboard, so that the glTF exporter's Y-up
conversion (export_yup) gives the model frame of sailboat3d.js: metres, x starboard, y up from the waterline,
bow toward -z. A model point (x, y, z) is the Blender point (x, -z, y).

Stages:
  hull  the hull, keel, rudder, propeller, and the paint on them: nodes hull, keel, rudder, propeller, stripes.
        The page puts today's code-built deck, fittings and rig on top (makeSailboat's `hull` option).
  body  the whole body with deck, fittings, rig and attachment points (milestone 2; not built yet).

Renders go to ~/Documents/typon-photos/renders/ (or --renders DIR), never inside the repo: they are compared
with private photos (see that folder's README). The script exits with an error if DIR is inside the repo.
"""
import argparse
import hashlib
import json
import math
import os
import subprocess
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

REPO = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
GLB = os.path.join(REPO, 'static', 'models', 'typon.glb')
DEFAULT_RENDERS = os.path.expanduser('~/Documents/typon-photos/renders')
HULL_NODES = ('hull', 'keel', 'rudder', 'propeller', 'stripes')


def fail(msg):
    print('build_boat.py: ' + msg, file=sys.stderr)
    sys.exit(1)


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser(prog='blender -b -P tools/build_boat.py --')
    ap.add_argument('--stage', choices=('hull', 'body'), default='body')
    ap.add_argument('--renders', default=DEFAULT_RENDERS, help='where the review renders go (outside the repo)')
    ap.add_argument('--no-glb', action='store_true', help='render only; do not write static/models/typon.glb')
    a = ap.parse_args(argv)
    a.renders = os.path.realpath(os.path.expanduser(a.renders))
    if a.renders == REPO or a.renders.startswith(REPO + os.sep):
        fail(f'renders must not go inside the repo ({a.renders}): they are compared with private photos')
    return a


# ---- the lines: the formulas of makeSailboat, the numbers from TYPON_LINES ----
def table(t):
    def f(zb):
        if zb <= t[0][0]:
            return t[0][1]
        for i in range(1, len(t)):
            if zb <= t[i][0]:
                return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (zb - t[i - 1][0]) / (t[i][0] - t[i - 1][0])
        return t[-1][1]
    return f


class Lines:
    def __init__(self, j):
        self.j = j
        L = self.L = j['LOA']
        self.ZC = j['ZC']
        for k in ('HB', 'S', 'KB', 'MID', 'NX', 'FWD', 'TW'):
            setattr(self, k, table(j[k]))
        self.TIP, self.TOPC, self.TRN = j['TIP'], j['TOPC'], j['TRN']
        self.sT, self.hT = self.S(self.ZC), self.HB(self.ZC)
        self.Z = lambda zb: zb - L / 2
        self.paint = j['paint']

    def shape(self, zb, t):
        n, f = self.NX(zb), self.FWD(zb)
        v = (1 - t ** n) ** (1 / n)
        return (1 - f) * v + f * self.MID(t)

    def width(self, zb, y):                       # half-width at height y
        s, kb = self.S(zb), self.KB(zb)
        if y <= kb or s - kb < 1e-3:
            return 0.0
        return self.HB(zb) * self.shape(zb, max(0.0, min(1.0, (s - y) / (s - kb))))

    # the transom: from the deck corners (ZC, height sT) to the tip
    def tr(self, y):
        return max(0.0, min(1.0, (self.sT - y) / (self.sT - self.TIP[1])))

    def trW(self, y):
        return self.hT * (1 - self.tr(y) ** self.TRN) ** (1 / self.TRN)

    def trEdge(self, y):
        return self.ZC + self.tr(y) * (self.TIP[0] - self.ZC)

    def trZ(self, x, y):
        e, c, w = self.trEdge(y), self.TOPC + self.tr(y) * (self.TIP[0] - self.TOPC), self.trW(y)
        return c - (c - e) * (min(1.0, (x / w) ** 2) if w > 0 else 0)


def B(x, y, z):
    """A model point (x starboard, y up, z toward the stern) as a Blender point."""
    return (x, -z, y)


# ---- materials ----
def srgb(hexv):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(hexv >> 16 & 255), lin(hexv >> 8 & 255), lin(hexv & 255), 1.0)


# name: (colour, roughness, metalness). The page maps each name to its own finish (sailboat3d.js surface()).
MATERIALS = {
    'gelcoat_white': (0xf4f6f9, 0.25, 0.0), 'navy': (0x1b2a4a, 0.35, 0.0), 'antifouling': (0x161c2a, 0.85, 0.0),
    'teak': (0x8f8371, 0.8, 0.0), 'stainless': (0xb8c0c8, 0.25, 1.0), 'aluminium': (0xc9ced3, 0.35, 1.0),
    'dark': (0x26303d, 0.5, 0.0), 'glass': (0x1b2430, 0.05, 0.0),
    'teak_sole': (0x8f8371, 0.85, 0.0), 'perspex': (0x24357a, 0.1, 0.0), 'red_lens': (0xd0141e, 0.2, 0.0), 'green_lens': (0x1aa53a, 0.2, 0.0),
    'cowl_red': (0x6e1018, 0.5, 0.0),
    'mast': (0xc4c9ce, 0.65, 0.55),                               # matte, worn anodising (the owner), as the boom
}


# Teak decking as planks: one image, PLANKS planks across (each PLANK wide, black caulking between them) and TILE_L
# along, each plank its own shade with grain along it and butt joints staggered. teak_uvs() lays it fore and aft on
# every teak face; it goes into typon.glb as the teak materials' base colour texture (the page reads it there).
PLANK, PLANKS, TILE_L = 0.06, 16, 3.84
TEAK_LIGHT, TEAK_SEAM = (0.66, 0.60, 0.50), (0.07, 0.065, 0.06)          # sRGB, a weathered teak and its caulking


def teak_image():
    img = bpy.data.images.get('teak')
    if img:
        return img
    import numpy as np
    W, H = PLANKS * 24, 1536
    rng = np.random.default_rng(47)
    x = (np.arange(W) + 0.5) / 24                                     # in planks
    y = (np.arange(H) + 0.5) / H * TILE_L                             # in metres
    X, Y = np.meshgrid(x, y)
    pk = np.floor(X).astype(int)
    shade = rng.uniform(0.84, 1.1, (PLANKS, 4))                       # each plank, up to 4 boards in a tile
    off = rng.uniform(0, TILE_L, PLANKS)
    board_len = TILE_L / 2
    bpos = (Y + off[pk]) % TILE_L
    board = np.floor(bpos / board_len).astype(int) % 4
    tone = shade[pk, board]
    ph = rng.uniform(0, 6.28, (PLANKS, 3))
    g = np.sin(X * 2 * np.pi * 9 + 2.2 * np.sin(Y * 1.3 + ph[pk, 0]) + 0.9 * np.sin(Y * 5.1 + ph[pk, 1]))
    fine = np.sin(X * 2 * np.pi * 31 + 1.5 * np.sin(Y * 3.7 + ph[pk, 2]))
    tone = tone * (1 - 0.07 * np.clip(g, 0, 1) ** 3 - 0.03 * fine) * (1 + 0.03 * rng.standard_normal((H, W)))
    rgb = np.array(TEAK_LIGHT)[None, None, :] * tone[..., None]
    fu = X - pk
    seam = np.minimum(fu, 1 - fu) < 0.06                              # 7 mm of caulking between 6 cm planks
    bd = np.minimum(bpos % board_len, board_len - bpos % board_len) < 0.004
    rgb[seam | bd] = TEAK_SEAM
    rgb = np.clip(rgb, 0, 1)
    img = bpy.data.images.new('teak', W, H, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'sRGB'
    px = np.concatenate([rgb, np.ones((H, W, 1))], -1)                # Blender stores rows from the bottom, in sRGB bytes
    img.pixels.foreach_set(px.astype(np.float32).ravel())
    img.file_format = 'JPEG'
    img.pack()
    return img


def material(name):
    m = bpy.data.materials.get(name)
    if m:
        return m
    col, rough, metal = MATERIALS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = srgb(col)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    m.diffuse_color = srgb(col)
    if name.startswith('teak'):                                       # the planks: an image, on the faces' UVs
        tx = m.node_tree.nodes.new('ShaderNodeTexImage')
        tx.image = teak_image()
        m.node_tree.links.new(tx.outputs['Color'], bsdf.inputs['Base Color'])
    return m


MAST_UV = None                                                    # set where the mast is built


def teak_uvs(objs):
    """UVs for every teak face: the planks run fore and aft (Blender y), across in x; a side face takes them
    along its own length, by the axis it faces most."""
    for o in objs:
        me = o.data
        for u in list(me.uv_layers):                                  # only the teak's own: no stray maps in the .glb
            me.uv_layers.remove(u)
        idx = [i for i, ms in enumerate(me.materials) if ms and ms.name.startswith('teak')]
        mast = [i for i, ms in enumerate(me.materials) if ms and ms.name == 'mast']
        if not idx and not mast:
            continue
        uv = me.uv_layers.new(name='UVMap')
        uv.active = uv.active_render = True
        M = o.matrix_world
        for poly in me.polygons:
            n = abs(poly.normal.x), abs(poly.normal.y), abs(poly.normal.z)
            for li in poly.loop_indices:
                c = M @ me.vertices[me.loops[li].vertex_index].co
                if poly.material_index in mast:                       # round the mast (u) and up it (v), for its wear
                    y0, z0, z1 = MAST_UV
                    uv.data[li].uv = (math.atan2(c.y - y0, c.x) / (2 * math.pi) + 0.5, (c.z - z0) / (z1 - z0))
                    continue
                if poly.material_index not in idx:
                    uv.data[li].uv = (0.0, 0.0)
                    continue
                a, b = (c.x, c.y) if n[2] >= max(n[0], n[1]) else (c.z, c.y) if n[0] >= n[1] else (c.x, c.z)
                # a cleat (in fittings) is one piece of wood: along the middle of a plank, never across a seam
                uv.data[li].uv = (0.5 / PLANKS if o.name == 'fittings' else a / (PLANK * PLANKS), b / TILE_L)


def orient(bm, out):
    """Make every face point outward: closed parts by their own winding, each open surface (one with a border) by a
    vote of its faces against out(centre), the direction that is outside there. The occlusion bake needs this: a
    face that points into the boat bakes dark."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    seen = set()
    for f0 in bm.faces:
        if f0 in seen:
            continue
        comp, stack = [], [f0]
        seen.add(f0)
        while stack:
            f = stack.pop()
            comp.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g not in seen:
                        seen.add(g)
                        stack.append(g)
        if out is None or not any(e.is_boundary for f in comp for e in f.edges):
            continue
        vote = sum(f.normal.dot(Vector(out(f.calc_center_median()))) * f.calc_area() for f in comp)
        if vote < 0:
            bmesh.ops.reverse_faces(bm, faces=comp)


def away_from_axis(c):
    """Outside, for the hull and the paint on it: away from a line along the boat 0.6 m above the water."""
    return (c.x, 0.0, c.z - 0.6)


def make_object(name, verts, faces, mats, face_mat=None, smooth=True, merge=1e-5, collection=None, out=None):
    out = away_from_axis if out is None else out
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    for m in mats:
        me.materials.append(material(m))
    if face_mat:
        for p, k in zip(me.polygons, face_mat):
            p.material_index = k
    bm = bmesh.new()
    bm.from_mesh(me)
    if merge:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    orient(bm, out)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def paint_by_height(ob, bands):
    """Cut the mesh at each band edge (planes of constant height), then give each face the material of the band
    its centre falls in. bands: [(y0, y1, material name)], the rest keeps material 0."""
    me = ob.data
    names = [m.name for m in me.materials]
    for _, _, n in bands:
        if n not in names:
            me.materials.append(material(n))
            names.append(n)
    bm = bmesh.new()
    bm.from_mesh(me)
    for h in sorted({y for y0, y1, _ in bands for y in (y0, y1)}):
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, h), plane_no=(0, 0, 1), dist=1e-6)
    for f in bm.faces:
        zc = f.calc_center_median().z
        for y0, y1, n in bands:
            if y0 <= zc < y1:
                f.material_index = names.index(n)
        f.smooth = True
    bm.to_mesh(me)
    bm.free()


# ---- the hull ----
def build_hull(Ln, col):
    """Both sides and the transom, one mesh: the sections of makeSailboat, sampled finely. Each ring runs from
    the sheer down the topsides to the antifouling line, then round the bilge to the centre line bottom."""
    af = Ln.paint['af']
    NT, NB = 18, 18                                 # points down the topsides, and round the bilge
    P = NT + 1 + NB
    knots = sorted({k for name in ('S', 'KB') for k, _ in Ln.j[name] if 0 < k < Ln.ZC})
    zbs = sorted(set([Ln.ZC * i / 180 for i in range(181)] + knots))

    def ring(zb):
        s, kb = Ln.S(zb), Ln.KB(zb)
        ya, out = max(kb, af), []
        if s - kb < 1e-3:
            return [(0.0, s, zb)] * P
        for k in range(NT + 1):
            y = s - (s - ya) * k / NT
            out.append((Ln.width(zb, y), y, zb))
        for k in range(1, NB + 1):
            y = ya - (ya - kb) * k / NB
            out.append((Ln.width(zb, y), y, zb))
        return out

    def transom_ring():
        out = []
        for k in range(P):
            y = Ln.sT - (Ln.sT - Ln.TIP[1]) * min(k, NT) / NT
            out.append((Ln.trW(y), y, Ln.trEdge(y)))
        return out

    rings = [ring(zb) for zb in zbs]
    r0, r1 = rings[-1], transom_ring()                # aft of the deck corners, the counter out to the transom
    NC = 12
    for j in range(1, NC + 1):
        u = j / NC
        rings.append([tuple(a + (b - a) * u for a, b in zip(p, q)) for p, q in zip(r0, r1)])

    verts, faces = [], []
    for sx in (1, -1):
        base = len(verts)
        for r in rings:
            for (x, y, zb) in r:
                verts.append(B(sx * x, y, Ln.Z(zb)))
        for i in range(len(rings) - 1):
            for k in range(P - 1):
                a, b = base + i * P + k, base + (i + 1) * P + k
                faces.append((a, b, b + 1, a + 1) if sx > 0 else (a, a + 1, b + 1, b))
    # the transom face, curved across: rows at the transom ring's heights, so its edges meet the sides
    I = 32
    base = len(verts)
    for k in range(NT + 1):
        y = Ln.sT - (Ln.sT - Ln.TIP[1]) * k / NT
        w = Ln.trW(y)
        for i in range(I + 1):
            x = -w + 2 * w * i / I
            verts.append(B(x, y, Ln.Z(Ln.trZ(x, y))))
    for k in range(NT):
        for i in range(I):
            a, b = base + k * (I + 1) + i, base + (k + 1) * (I + 1) + i
            faces.append((a, a + 1, b + 1, b))
    ob = make_object('hull', verts, faces, ['gelcoat_white'], merge=2e-4, collection=col)
    bands = [(-9, af, 'antifouling')] + [(b0, b1, 'navy') for b0, b1 in Ln.paint['boot']]
    paint_by_height(ob, bands)
    return ob


def build_foil(name, Ln, f, col, mat='antifouling'):
    """A NACA 00xx foil, root chord [lead, trail] at height y0 (inside the hull), tip chord at y1, closed at the tip."""
    C = [0.5 * (1 - math.cos(math.pi * i / 24)) for i in range(25)]      # chord stations, dense at both edges
    th = lambda c: (0.2969 * math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.1036 * c ** 4) / 0.1001
    M = 12                                                              # rows down the span

    def sec(a, b, y, t):
        top = [(t / 2 * th(c), y, a + (b - a) * c) for c in reversed(C)]          # trailing edge to leading edge
        bot = [(-t / 2 * th(c), y, a + (b - a) * c) for c in C[1:-1]]             # and back, the other side
        return top + bot

    verts, faces = [], []
    rows = []
    for m in range(M + 1):
        u = m / M
        a = f['root'][0] + (f['tip'][0] - f['root'][0]) * u
        b = f['root'][1] + (f['tip'][1] - f['root'][1]) * u
        rows.append(sec(a, b, f['y0'] + (f['y1'] - f['y0']) * u, f['th0'] + (f['th1'] - f['th0']) * u))
    n = len(rows[0])
    for r in rows:
        verts += [B(x, y, Ln.Z(zb)) for (x, y, zb) in r]
    for m in range(M):
        for k in range(n):
            a, b = m * n + k, m * n + (k + 1) % n
            faces.append((a, b, b + n, a + n))
    tip = len(verts) - n
    faces.append(tuple(tip + k for k in range(n)))                       # the tip, one face (the exporter triangulates)
    return make_object(name, verts, faces, [mat], merge=1e-6, collection=col)


def build_skeg(Ln, col):
    """The skeg ahead of the rudder: a fin on the centre line from inside the canoe body down to its bottom line,
    thin at its forward end and as thick as the rudder where it meets it. Part of the `hull` node."""
    sk = Ln.j['skeg']
    bot = table(sk['bottom'])
    z0, z1 = sk['bottom'][0][0], sk['bottom'][-1][0]
    N, M = 40, 8                                     # stations along it, rows down it
    verts, faces = [], []
    for i in range(N + 1):
        u = i / N
        zb = z0 + (z1 - z0) * u
        h = sk['th'] / 2 * math.sin(math.pi / 2 * u) ** 0.6       # half-thickness: 0 forward, th/2 at the rudder
        top, b = Ln.KB(zb) + 0.06, bot(zb)
        for m in range(M + 1):
            v = m / M
            y = top + (b - top) * v
            k = math.sqrt(max(0.0, 1 - v ** 6))                    # rounded along its bottom
            verts += [B(h * k, y, Ln.Z(zb)), B(-h * k, y, Ln.Z(zb))]
    R = 2 * (M + 1)
    for i in range(N):
        for m in range(M):
            a, c = i * R + 2 * m, (i + 1) * R + 2 * m
            faces.append((a, c, c + 2, a + 2))                     # starboard face
            faces.append((a + 1, a + 3, c + 3, c + 1))             # port face
    last = N * R
    faces.append(tuple([last + 2 * m for m in range(M + 1)] + [last + 2 * m + 1 for m in reversed(range(M + 1))]))   # the aft end, in the rudder
    return make_object('skeg', verts, faces, ['antifouling'], merge=1e-6, collection=col)


def build_propeller(Ln, col):
    """A two-blade propeller on its shaft aft of the keel, with a strut (from the travel-lift photos: forward of
    the rudder, just below the canoe body; the hard-stand photo puts the hub about 1.4 m ahead of the rudder's
    leading edge). Builder's dimensions: a 0.44 m prop on a 30 mm shaft."""
    hub_zb, out_zb = 10.9, 9.85
    hub_y = Ln.KB(hub_zb) - 0.27
    out_y = Ln.KB(out_zb) + 0.05
    objs = []
    # the shaft, from where it leaves the hull to the hub
    a, b = Vector(B(0, out_y, Ln.Z(out_zb))), Vector(B(0, hub_y, Ln.Z(hub_zb)))
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.016, depth=(b - a).length, location=(a + b) / 2)
    sh = bpy.context.object
    sh.rotation_mode = 'QUATERNION'
    sh.rotation_quaternion = Vector((0, 0, 1)).rotation_difference((b - a).normalized())
    objs.append(sh)
    # the strut: a flat foil from the hull down to the shaft just forward of the hub
    s_zb = hub_zb - 0.3
    s_y = hub_y + (out_y - hub_y) * 0.3 / (hub_zb - out_zb)
    top = Ln.KB(s_zb) + 0.05
    bpy.ops.mesh.primitive_cube_add(size=1, location=B(0, (top + s_y) / 2, Ln.Z(s_zb)))
    st = bpy.context.object
    st.scale = (0.025, 0.12, top - s_y)
    objs.append(st)
    # the hub and its cone
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.055, location=b)
    hub = bpy.context.object
    hub.scale = (1, 1.6, 1)
    objs.append(hub)
    # two blades, flattened and pitched
    for k in (0, 1):
        ang = math.pi * k
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=1, location=b)
        bl = bpy.context.object
        bl.scale = (0.012, 0.065, 0.11)
        bl.rotation_euler = (0, ang + math.pi / 2, 0)
        bl.rotation_mode = 'XYZ'
        bpy.context.view_layer.update()
        # push it out along its own long axis to sit on the hub
        bl.location = b + Vector((math.cos(ang) * 0.12, 0, math.sin(ang) * 0.12))
        bl.rotation_euler = (0.45, 0, ang + math.pi / 2)
        objs.append(bl)
    for o in objs:
        o.data.materials.clear()
        o.data.materials.append(material('stainless'))
        for p in o.data.polygons:
            p.use_smooth = True
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    ob.name = ob.data.name = 'propeller'
    for c in ob.users_collection:
        c.objects.unlink(ob)
    col.objects.link(ob)
    return ob


# ---- the paint above the boot stripe, and the lettering: one node, `stripes` ----
def text_mesh(body, size, font, outline=0.0, thick=0.002):
    """A text as mesh, in its own plane: x along the line (centred), y up from the baseline, z out of the face.
    outline > 0: the letters drawn as outlines, tubes of that radius (as on the transom); else filled."""
    cu = bpy.data.curves.new('txt', 'FONT')
    cu.body = body
    cu.size = size
    cu.align_x = 'CENTER'
    if font:
        cu.font = font
    if outline:
        cu.fill_mode = 'NONE'
        cu.bevel_depth = outline
        cu.bevel_resolution = 1
    else:
        cu.extrude = thick
    ob = bpy.data.objects.new('txt', cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob)
    return me


def map_mesh(me, fn):
    """Each vertex (u, v, w) of a flat mesh to a Blender point fn(u, v, w); returns (verts, faces)."""
    return [fn(*v.co) for v in me.vertices], [tuple(p.vertices) for p in me.polygons]


def build_stripes(Ln, col, font):
    """The cove stripe and its Swan arrow, a little proud of the topsides, and the lettering: TYPON with a logo on
    the transom (outlined, as on the boat) and her small name on each side under the cove stripe."""
    pt = Ln.paint
    verts, faces = [], []
    OFF = 0.006                                     # proud of the hull, enough not to flicker at a distance

    def side_point(sx, zb, y, off=OFF):
        if zb > Ln.ZC:                              # on the counter, aft of the deck corners: the transom's edge line
            u = (zb - Ln.ZC) / (Ln.TIP[0] - Ln.ZC)
            return B(sx * (Ln.hT * (1 - u) + Ln.trW(y) * u + off), y, Ln.Z(zb))
        return B(sx * (Ln.width(zb, y) + off), y, Ln.Z(zb))

    def strip(zb0, zb1, lo, hi, n):
        """A strip along both sides between heights lo(zb) and hi(zb)."""
        for sx in (1, -1):
            base = len(verts)
            for i in range(n + 1):
                zb = zb0 + (zb1 - zb0) * i / n
                verts.append(side_point(sx, zb, lo(zb, i / n)))
                verts.append(side_point(sx, zb, hi(zb, i / n)))
            for i in range(n):
                a = base + 2 * i
                faces.append((a, a + 2, a + 3, a + 1) if sx > 0 else (a, a + 1, a + 3, a + 2))

    c0, c1 = pt['cove']
    mid = (c0 + c1) / 2
    strip(pt['arrow'][4], Ln.ZC, lambda zb, u: Ln.S(zb) - c1, lambda zb, u: Ln.S(zb) - c0, 160)
    A0, A1, D0, D1 = pt['arrow'][:4]
    half = lambda u: 0.05 * (u / 0.75 if u < 0.75 else (1 - u) / 0.25)
    strip(A0, A1, lambda zb, u: Ln.S(zb) - mid - half(u), lambda zb, u: Ln.S(zb) - mid + half(u), 24)
    strip(D0, D1, lambda zb, u: Ln.S(zb) - mid - 0.015, lambda zb, u: Ln.S(zb) - mid + 0.015, 2)

    def add(vs, fs):
        base = len(verts)
        verts.extend(vs)
        faces.extend(tuple(base + k for k in f) for f in fs)

    # TYPON on the transom, outlined, read from astern, laid on its curved face
    me = text_mesh('TYPON', 0.24, font, outline=0.006)
    yc = 0.86
    add(*map_mesh(me, lambda u, v, w: B(u, yc + v, Ln.Z(Ln.trZ(u, yc + v)) + 0.012 + w)))
    # her bird under it (the owner): the swan from her logo (sailboat3d.js typonSwan, the one on the main), its
    # lines as thin tubes laid on the transom's curved face, 0.25 m high, centred, so the ladder hides some of it
    k, top, xc = 0.25 / 573, 0.82, 710                       # the swan spans y 532..1105 and x 425..995 in the logo's pixels
    def tube_line(pts, r, n=4):
        for (u0, v0), (u1, v1) in zip(pts, pts[1:]):
            du, dv = -(v1 - v0), (u1 - u0)
            l = math.hypot(du, dv) or 1.0
            base = len(verts)
            for (u, v) in ((u0, v0), (u1, v1)):
                for q in range(n):
                    a = 2 * math.pi * q / n
                    x, y = u + r * math.cos(a) * du / l, v + r * math.cos(a) * dv / l
                    verts.append(B(x, y, Ln.Z(Ln.trZ(x, y)) + 0.012 + r * math.sin(a)))
            for q in range(n):
                faces.append((base + q, base + (q + 1) % n, base + n + (q + 1) % n, base + n + q))
    to_transom = lambda line: [((x - xc) * k, top - (1105 - y) * k) for y, x in line]
    for line in Ln.swan['swan']:
        tube_line(to_transom(line), 0.0045)
    for line in Ln.swan['hatch']:
        tube_line(to_transom(line), 0.0025)
    # her small name, on each side under the cove stripe: reads aft to forward on starboard, forward to aft on port
    nm = pt['name']
    me = text_mesh('TYPON', nm['h'] * 1.35, font)          # the font's caps are ~0.74 of its size
    for sx in (1, -1):
        y0 = Ln.S(nm['zb']) - nm['top'] - nm['h']
        add(*map_mesh(me, lambda u, v, w, sx=sx: (lambda zb, y: side_point(sx, zb, y, OFF + 0.002 + w))(nm['zb'] - sx * u, y0 + v)))
    return make_object('stripes', verts, faces, ['navy'], merge=0, collection=col)


# ---- the body: deck, trunk, cockpit, fittings, rig (stage body) ----
# Fitting sizes not given by the drawings or photos are typical 1970s Swan hardware (the spec leaves them to the
# builder). Positions a moving part hangs on come from TYPON_LINES and its anchors, never from here.
class Kit:
    """Small parts in Blender's frame, collected per glTF node; joined into one object per node at the end."""
    def __init__(self, Ln, col):
        self.Ln, self.col, self.nodes = Ln, col, {}

    def P(self, x, y, zb):
        return Vector(B(x, y, self.Ln.Z(zb)))

    def _put(self, node, ob, mat, smooth=True):
        ob.data.materials.clear()
        ob.data.materials.append(material(mat))
        for p in ob.data.polygons:
            p.use_smooth = smooth
        self.nodes.setdefault(node, []).append(ob)
        return ob

    def _from_bm(self, node, bm, mat, smooth=True):
        me = bpy.data.meshes.new(node)
        bm.normal_update()
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(node, me)
        self.col.objects.link(ob)
        return self._put(node, ob, mat, smooth)

    def box(self, node, c, size, mat, bevel=0.01, yaw=0.0, pitch=0.0, roll=0.0, seg=2):
        """A rounded box centred on c (Blender point), size (x across, y up, length along the boat) in metres."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        sx, sy, sl = size
        bmesh.ops.scale(bm, vec=(sx, sl, sy), verts=bm.verts)
        if bevel:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, 0.45 * min(size)), segments=seg, profile=0.5, affect='EDGES')
        M = Matrix.Translation(c) @ Euler((pitch, roll, yaw), 'XYZ').to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
        return self._from_bm(node, bm, mat, smooth=False)

    def cyl(self, node, a, b, r, mat, r2=None, seg=12, caps=True):
        """A cylinder (or cone, r2) from Blender point a to b."""
        a, b = Vector(a), Vector(b)
        d = b - a
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=d.length)
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4(), verts=bm.verts)
        return self._from_bm(node, bm, mat)

    def ball(self, node, c, r, mat, scale=(1, 1, 1), seg=12, half=False):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=max(4, seg // 2), radius=r)
        if half:
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-6], context='VERTS')
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        bmesh.ops.translate(bm, vec=c, verts=bm.verts)
        return self._from_bm(node, bm, mat)

    def tube(self, node, pts, r, mat, closed=False, res=1, seg=None):
        """A rail or wire through Blender points: a curve with a round bevel, as mesh."""
        cu = bpy.data.curves.new('tube', 'CURVE')
        cu.dimensions = '3D'
        sp = cu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for p, q in zip(sp.points, pts):
            p.co = (*q, 1)
        sp.use_cyclic_u = closed
        cu.bevel_depth = r
        cu.bevel_resolution = res if seg is None else seg
        cu.use_fill_caps = True
        tmp = bpy.data.objects.new('tube', cu)
        self.col.objects.link(tmp)
        me = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(tmp)
        ob = bpy.data.objects.new(node, me)
        self.col.objects.link(ob)
        return self._put(node, ob, mat)

    def ring(self, node, c, R, r, mat, axis=(0, 0, 1), arc=2 * math.pi, a0=0.0, n=32):
        """A torus (wheel rim, grab rail): centre c, radius R, tube r, about `axis`, an arc from a0."""
        ax = Vector(axis).normalized()
        u = ax.orthogonal().normalized()
        v = ax.cross(u)
        pts = [Vector(c) + R * (math.cos(a0 + arc * i / n) * u + math.sin(a0 + arc * i / n) * v) for i in range(n + (0 if arc >= 2 * math.pi - 1e-6 else 1))]
        return self.tube(node, pts, r, mat, closed=arc >= 2 * math.pi - 1e-6, res=2)

    def grid(self, node, rows, mat, smooth=True, mats=None, out=(0, 0, 1), closed=False):
        """A surface through a grid of Blender points rows[i][j] (quads between neighbours)."""
        verts, faces = [], []
        m = len(rows[0])
        for r in rows:
            verts += [tuple(p) for p in r]
        for i in range(len(rows) - 1):
            for j in range(m - 1 + closed):
                a, b = i * m + j, i * m + (j + 1) % m
                faces.append((a, a + m, b + m, b))
        if closed:                                       # a closed profile: cap both ends
            faces += [tuple(range(m)), tuple(range((len(rows) - 1) * m, len(rows) * m))]
        fn = out if callable(out) else (lambda c, o=Vector(out): o)
        ob = make_object(node, verts, faces, [mat] + (mats or []), merge=1e-6, collection=self.col, smooth=smooth, out=fn)
        self.nodes.setdefault(node, []).append(ob)
        return ob

    def join(self):
        out = []
        for name, obs in self.nodes.items():
            bpy.ops.object.select_all(action='DESELECT')
            for o in obs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = obs[0]
            if len(obs) > 1:
                bpy.ops.object.join()
            ob = bpy.context.view_layer.objects.active
            ob.name = ob.data.name = name
            out.append(ob)
        return out


def build_body(Ln, col):
    """Everything that never moves, on top of the hull: one Kit, joined into nodes deck, fittings, rig and the two
    stowed poles (each its own node: the page hides the windward one when the kite is up)."""
    j, K = Ln.j, Kit(Ln, col)
    P = K.P
    S, HB, TW, Z = Ln.S, Ln.HB, Ln.TW, Ln.Z
    TH, TF, T0, T1, DH, BD = j['TH'], j['TF'], j['T0'], j['T1'], j['DH'], j['BD']
    NS = 40
    zf0, zf1 = Ln.ZC * j['FW0'] / NS, Ln.ZC * j['FW1'] / NS        # the footwell, stations FW0..FW1
    FWH, FWD, CI = j['cockpit']['FWH'], j['cockpit']['FWD'], table(j['cockpit']['CI'])   # footwell half-width and depth, the white top's width
    H = lambda zb: TH * max(0.0, min(1.0, (zb - TF) / (T0 - TF)))  # the trunk's height: 0 at its forward tip, TH at the doghouse (as linesFns)
    top_at = lambda x, zb: S(zb) + (H(zb) if TF <= zb <= T0 and abs(x) <= TW(zb) else 0.0)   # what a fitting forward of the doghouse stands on
    A = Ln.anchors
    lin = lambda a, b, n: [a + (b - a) * i / n for i in range(n + 1)]

    def cowl(node, base, h=0.2, r=0.075):
        """A dorade cowl on `base` (Blender point): one smooth white shell, a pipe up, bending forward and flaring
        evenly into the mouth (no step between pipe and bend: the owner), dark red inside."""
        R = 0.13                                       # the bend's radius
        top = base + Vector((0, 0, h))
        c = top + Vector((0, R, 0))
        path = [base + Vector((0, 0, h * i / 6)) for i in range(6)]
        path += [c + Vector((0, -R * math.cos(a), R * math.sin(a))) for a in [math.pi / 2 * i / 12 for i in range(13)]]
        path += [path[-1] + Vector((0, 0.012 * k, 0)) for k in range(1, 5)]          # the flare, a short way on
        L = [0.0]
        for p0, p1 in zip(path, path[1:]):
            L.append(L[-1] + (p1 - p0).length)
        rad = []
        for l in L:                                    # the radius: even up the pipe, swelling round the bend, flaring at the lip
            t = max(0.0, (l - h * 0.6) / (L[-1] - h * 0.6))
            rad.append(r * (1 + 0.55 * t ** 2.2))
        n = 20
        rows = []
        for i, (p0, rr) in enumerate(zip(path, rad)):
            d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            u = d.orthogonal().normalized() if abs(d.x) > 0.9 else Vector((1, 0, 0)).cross(d).normalized()
            v = d.cross(u)
            ring = [p0 + rr * (math.cos(2 * math.pi * j / n) * u + math.sin(2 * math.pi * j / n) * v) for j in range(n)]
            rows.append(ring + [ring[0]])
        K.grid(node, rows, 'gelcoat_white', out=lambda q: q - min(path, key=lambda pp: (pp - q).length))
        mouth, rm = path[-1], rad[-1]
        K.cyl(node, mouth - Vector((0, 0.048, 0)), mouth - Vector((0, 0.002, 0)), rad[-5] * 0.94, 'cowl_red', r2=rm * 0.95, seg=n, caps=False)   # its lining
        K.cyl(node, mouth - Vector((0, 0.05, 0)), mouth - Vector((0, 0.046, 0)), rad[-5] * 0.94, 'cowl_red', seg=16)                     # dark red inside (the owner)

    def cleat(node, c, yaw, L=0.22):
        """A horn cleat on the deck at `c` (Blender point), its length at `yaw`: two legs, a bar on them with the
        horns tapering out fore and aft, and a gap under the horns for the line's turns (the owner)."""
        d, up = Vector((-math.sin(yaw), math.cos(yaw), 0)), Vector((0, 0, 1))
        for k in (-1, 1):
            K.box(node, c + up * 0.019 + d * (0.045 * k), (0.026, 0.038, 0.034), 'teak', bevel=0.006, yaw=yaw, seg=1)
        top = c + up * 0.046
        K.cyl(node, top - d * 0.055, top + d * 0.055, 0.015, 'teak', seg=14)
        for k in (-1, 1):
            tip = top + d * (L / 2 * k) + up * 0.006
            K.cyl(node, top + d * (0.055 * k), tip, 0.015, 'teak', r2=0.0065, seg=14, caps=False)
            K.ball(node, tip, 0.0065, 'teak', seg=10)

    # -- the deck: flat across at the sheer, teak, open over the footwell; the transom's top closes it aft --
    def deck_rows(z0, z1, x0f, x1f, n, m):
        return [[P(x0f(zb) + (x1f(zb) - x0f(zb)) * k / m, S(zb), zb) for k in range(m + 1)] for zb in lin(z0, z1, n)]
    K.grid('deck', deck_rows(0.0, zf0, lambda z: -HB(z), lambda z: HB(z), 110, 24), 'teak')
    K.grid('deck', deck_rows(zf1, Ln.ZC, lambda z: -HB(z), lambda z: HB(z), 8, 24), 'teak')
    for sx in (1, -1):
        K.grid('deck', deck_rows(zf0, zf1, (lambda z, sx=sx: sx * FWH), (lambda z, sx=sx: sx * HB(z)), 18, 10), 'teak')
    K.grid('deck', [[P(x, Ln.sT, zb) for x in lin(-Ln.hT, Ln.hT, 16)] for zb in [Ln.ZC]]
           + [[P(x, Ln.sT, Ln.trZ(x, Ln.sT)) for x in lin(-Ln.hT, Ln.hT, 16)]], 'teak')

    # -- the toerail: aluminium, along each deck edge from the stem to the transom's corners --
    for sx in (1, -1):
        zs = lin(0.25, Ln.ZC, 120)
        K.grid('fittings', [[P(sx * (HB(z) + 0.004), S(z) - 0.04, z), P(sx * (HB(z) + 0.004), S(z) + 0.06, z),
                             P(sx * (HB(z) - 0.022), S(z) + 0.06, z), P(sx * (HB(z) - 0.022), S(z), z)] for z in zs], 'aluminium', smooth=False, closed=True)

    # -- the trunk: a wall TW out from the centre line, its outer face white with two navy bands. Forward of the
    # doghouse it slopes down to the deck at TF, its top teak (the mast and two hatches stand on it); aft of the
    # doghouse its top is the coamings' white top, from CI out to TW, crowned, the winches on it (photos, 2019 and 2021) --
    zs = lin(TF, T1, 120)
    BANDS = [(0.0, 'gelcoat_white'), (0.05, 'navy'), (0.11, 'gelcoat_white'), (0.17, 'navy'), (0.28, 'gelcoat_white'), (TH, None)]
    for sx in (1, -1):
        for (h0, m), (h1, _) in zip(BANDS, BANDS[1:]):
            K.grid('deck', [[P(sx * (TW(z) + 0.003 * (m == 'navy')), S(z) + min(h0, H(z)), z), P(sx * (TW(z) + 0.003 * (m == 'navy')), S(z) + min(h1, H(z)), z)] for z in zs], m, out=(sx, 0, 0))
        inner = lambda z: max(0.0, CI(z))
        zc = lin(DH, T1, 64)
        crown = lambda u: 0.035 * math.sin(math.pi * u) ** 0.6            # u 0 at the outer edge, 1 at the inner
        K.grid('deck', [[P(sx * (TW(z) + (inner(z) - TW(z)) * u), S(z) + TH + crown(u), z) for u in lin(0, 1, 8)] for z in zc], 'gelcoat_white')   # the white top
        K.grid('deck', [[P(sx * inner(z), S(z) + TH, z), P(sx * inner(z), S(z) + 0.02, z)] for z in zc], 'gelcoat_white', out=(-sx, 0, 0))  # its inner face
        # the long ports, in the upper navy band, dark glass a little proud
        for a, b in [(8.55, 9.05), (9.45, 9.85), (10.15, 10.6)]:
            K.grid('deck', [[P(sx * (TW(z) + 0.008), S(z) + 0.185, z), P(sx * (TW(z) + 0.008), S(z) + 0.265, z)] for z in lin(a, b, 6)], 'glass', out=(sx, 0, 0))
    # the trunk's top, TF to the doghouse's aft end: teak on the slope and at the sides, the white doghouse roof inside
    # its curved front (TYPON_LINES.roof: on the centre line at `front`, meeting the trunk's edge at `full`)
    rf = j['roof']
    def roof_w(z):                                                  # the white roof's half-width at z
        if z <= rf['front']:
            return 0.0
        return min(TW(z), TW(rf['full']) * math.sqrt(max(0.0, 1 - ((rf['full'] - min(z, rf['full'])) / (rf['full'] - rf['front'])) ** 2)))
    def top_y(x, z):                                                # height of the trunk's top, a little camber on the roof
        return S(z) + H(z) + (0.03 * (1 - (x / TW(z)) ** 2) * min(1.0, max(0.0, (z - T0) / 0.3)) if z >= T0 else 0.0)
    zs_top = lin(TF, DH, 90)
    for sx in (1, -1):                                              # the teak at each side of the roof
        K.grid('deck', [[P(sx * (roof_w(z) + (TW(z) - roof_w(z)) * k / 5), top_y(roof_w(z) + (TW(z) - roof_w(z)) * k / 5, z), z) for k in range(6)][::sx] for z in zs_top], 'teak')
    K.grid('deck', [[P(x, top_y(x, z), z) for x in lin(-roof_w(z), roof_w(z), 14)] for z in zs_top if z >= rf['front']], 'gelcoat_white')
    # the doghouse's aft face, up to the roof's own camber (a straight top left a slit under it, open to the dark
    # inside, up to 3 cm at the centre line: the owner saw it from the cockpit)
    xs = lin(-TW(DH), TW(DH), 24)
    K.grid('deck', [[P(x, S(DH) + BD, DH) for x in xs], [P(x, max(S(DH) + TH, top_y(x, DH)) + 0.002, DH) for x in xs]], 'gelcoat_white', out=(0, -1, 0))
    # the companionway between the two cowl vents: open, dark, flush in the roof (the owner)
    K.box('deck', P(0, S(8.0) + TH + 0.031, 8.0), (0.6, 0.01, 0.7), 'dark', bevel=0.003)
    # the doghouse cowls: white vent boxes on the roof, a cowl on each; on the starboard box an instrument display
    for sx in (1, -1):
        y = S(8.0) + TH
        K.box('deck', P(sx * 0.55, y + 0.1, 8.0), (0.32, 0.2, 0.36), 'gelcoat_white', bevel=0.03)
        cowl('deck', P(sx * 0.55, y + 0.19, 8.06))
    K.box('fittings', P(0.55, S(8.0) + TH + 0.11, 8.0 + 0.185), (0.18, 0.12, 0.012), 'glass', bevel=0.004)

    # -- the cockpit: the raised teak bridge deck (the traveller on it), the benches, the footwell with its grating,
    # the helm platform and the curved coaming round it --
    def flat(z0, z1, lift, n=10):
        """A teak surface inside the white tops (out to CI), lift above the deck."""
        return [[P(sgn * CI(z), S(z) + lift, z) for sgn in (-1, 1)] for z in lin(z0, z1, n)]
    K.grid('deck', flat(DH, zf0, BD), 'teak')
    K.grid('deck', [[P(x, S(zf0) + 0.03, zf0) for x in (-CI(zf0), CI(zf0))], [P(x, S(zf0) + BD, zf0) for x in (-CI(zf0), CI(zf0))]], 'gelcoat_white', out=(0, -1, 0))   # the step down
    for sx in (1, -1):
        K.grid('deck', [[P(sx * FWH, S(z) + 0.03, z), P(sx * CI(z), S(z) + 0.03, z)] for z in lin(zf0, zf1, 12)], 'teak')    # a bench
        K.grid('deck', [[P(sx * FWH, S(z) + 0.03, z), P(sx * FWH, S(z) - FWD, z)] for z in lin(zf0, zf1, 12)], 'gelcoat_white', out=(-sx, 0, 0))   # footwell side
    for z, o in ((zf0, (0, -1, 0)), (zf1, (0, 1, 0))):
        K.grid('deck', [[P(x, S(z) + 0.03, z) for x in (-FWH, FWH)], [P(x, S(z) - FWD, z) for x in (-FWH, FWH)]], 'gelcoat_white', out=o)
    K.grid('deck', [[P(x, S(z) - FWD, z) for x in (-FWH, FWH)] for z in lin(zf0, zf1, 12)], 'teak_sole')
    for k in range(6):                                                 # the grating: teak slats over the sole
        x = -FWH + 0.05 + k * (2 * FWH - 0.1) / 5
        K.box('deck', P(x, S((zf0 + zf1) / 2) - FWD + 0.02, (zf0 + zf1) / 2), (0.05, 0.025, zf1 - zf0 - 0.06), 'teak', bevel=0.006, pitch=math.atan2(S(zf1) - S(zf0), zf1 - zf0))
    K.box('deck', P(-FWH + 0.005, S(11.6) - 0.2, 11.6), (0.02, 0.22, 0.14), 'dark', bevel=0.005)          # the winch-handle pocket
    K.box('fittings', P(FWH - 0.004, S(11.0) - 0.12, 11.0), (0.012, 0.14, 0.2), 'glass', bevel=0.004)    # a display, starboard
    K.box('fittings', P(CI(11.0) - 0.005, S(11.0) + 0.2, 11.0), (0.012, 0.11, 0.15), 'glass', bevel=0.004)  # one in the cockpit side
    K.grid('deck', flat(zf1, T1 - 0.1, 0.03, n=8), 'teak')                                 # the helm platform

    # the back entrance, just aft of the traveller: a hatch in a raised white surround
    K.box('deck', P(0, S(10.5) + BD + 0.05, 10.5), (0.78, 0.1, 0.62), 'gelcoat_white', bevel=0.025)
    K.box('fittings', P(0, S(10.5) + BD + 0.1, 10.5), (0.58, 0.012, 0.44), 'perspex', bevel=0.004)
    # the traveller: a white riser across the bridge deck, its stainless track and end stops (the car is the page's)
    TRX, TRY, TRZ = A['traveller_stbd'][0], A['traveller_stbd'][1], j['TRZ']
    K.box('deck', P(0, TRY - 0.087, TRZ), (2 * TRX + 0.1, 0.1, 0.14), 'gelcoat_white', bevel=0.02)
    K.box('fittings', P(0, TRY - 0.02, TRZ), (2 * TRX, 0.035, 0.07), 'stainless', bevel=0.006)
    for sx in (1, -1):
        K.box('fittings', P(sx * TRX, TRY - 0.01, TRZ), (0.06, 0.06, 0.09), 'dark', bevel=0.01)

    # -- winches (TYPON_LINES.winches): 8 a side, six on the white top and two on the side deck by the doghouse;
    # one on the mast, starboard --
    W = j['winches']

    def winch(c, up, r):
        """A self-tailing winch on c, its drum along `up` (a unit Blender vector): base, drum, tailer, top, all dull chrome."""
        up = Vector(up)
        K.cyl('fittings', c, c + up * 0.03, r * 1.18, 'stainless', seg=20)
        K.cyl('fittings', c + up * 0.03, c + up * 0.15, r * 0.82, 'stainless', r2=r * 0.72, seg=20)
        K.cyl('fittings', c + up * 0.15, c + up * 0.19, r, 'stainless', seg=20)          # all metal, no black tailer (the owner)
        K.cyl('fittings', c + up * 0.19, c + up * 0.22, r * 0.55, 'stainless', r2=r * 0.4, seg=16)
    for sx in (1, -1):
        for zb, x, r in W['top']:
            winch(P(sx * x, S(zb) + TH + (0.03 if zb > DH else 0.03), zb), (0, 0, 1), r)
        for zb, x, r in W['deck']:
            winch(P(sx * x, S(zb), zb), (0, 0, 1), r)
        # rope clutches on the white top between the forward winches and the primary, a turning block forward of them
        for k in range(3):
            zb = 9.05 + 0.1 * k
            K.box('fittings', P(sx * (TW(zb) + CI(zb)) / 2, S(zb) + TH + 0.06, zb), (0.06, 0.07, 0.1), 'dark', bevel=0.012)
        K.box('fittings', P(sx * (TW(8.7) + 0.12), S(8.7) + 0.035, 8.7), (0.08, 0.06, 0.12), 'dark', bevel=0.015)
        # teak cleats, 7 a side on the white tops and the trunk's teak top, set at a slant (the 47/043 plan, the owner)
        for zb, x in [(12.25, 0.87), (10.67, 0.93), (9.65, 1.04), (9.46, 0.89), (7.6, 0.9), (6.73, 0.8), (6.47, 0.72)]:
            y = S(zb) + (H(zb) if zb <= T0 else TH + 0.02)
            cleat('fittings', P(sx * x, y, zb), sx * 0.3)

    # -- the genoa tracks (the cars are the page's) and the sheet's turning blocks, at their anchors --
    sh = j['sheet']
    for sx in (1, -1):
        for tr in sh['tracks']:                                     # two a side, the outer one the genoa's
            tx = table(tr)
            K.tube('fittings', [P(sx * tx(z), S(z) + 0.015, z) for z in lin(tr[0][0], tr[-1][0], 12)], 0.014, 'aluminium')
        bx = A['sheet_block_stbd'][0] * sx
        c = P(bx, S(sh['TBZ']) + 0.035, sh['TBZ'])
        K.box('fittings', c, (0.1, 0.07, 0.18), 'dark', bevel=0.02)
        K.cyl('fittings', c + Vector((0.05 * -sx, 0, 0)), c + Vector((0.06 * sx, 0, 0)), 0.045, 'stainless', seg=16)

    # the spinnaker sheet's turning blocks on each quarter (TYPON_LINES.spinSheet; the sheet itself is the page's)
    ssz, ssi = j['spinSheet']['block']
    for sx in (1, -1):
        c = P(sx * (HB(ssz) - ssi), S(ssz) + 0.035, ssz)
        K.box('fittings', c, (0.1, 0.07, 0.16), 'dark', bevel=0.02)
        K.cyl('fittings', c + Vector((-0.06, 0, 0.0)), c + Vector((0.06, 0, 0.0)), 0.04, 'stainless', seg=14)

    # -- the foredeck, from the bow: windlass on a teak pad, the anchor locker, the big hatch, the dorade box with its
    # cowl and guard, the small hatch forward of the mast, the hatch aft of it; flush stainless deck plates --
    K.box('deck', P(0, S(0.6) + 0.015, 0.6), (0.36, 0.03, 0.5), 'teak', bevel=0.01)
    K.cyl('fittings', P(-0.12, S(0.6) + 0.11, 0.6), P(0.12, S(0.6) + 0.11, 0.6), 0.075, 'stainless', seg=16)     # gypsy and drum
    K.box('fittings', P(0, S(0.6) + 0.07, 0.62), (0.16, 0.1, 0.24), 'dark', bevel=0.03)

    def hatch(zb, length, width, dome=0.0):
        """A hatch: blue perspex in a white frame, on whatever it stands on; dome: its lid curved across, that high."""
        y = top_at(0, zb)
        K.box('deck', P(0, y + 0.03, zb), (width + 0.1, 0.06, length + 0.1), 'gelcoat_white', bevel=0.02)
        if not dome:
            K.box('fittings', P(0, y + 0.062, zb), (width - 0.02, 0.01, length - 0.02), 'perspex', bevel=0.004)
            return
        lid = [[P(-width / 2 + width * u, y + 0.062 + dome * math.sin(math.pi * u), zb + d) for u in lin(0, 1, 12)] for d in lin(-length / 2, length / 2, 4)]
        K.grid('fittings', lid, 'perspex')
    # (the anchor locker's lid, white on the drawings, is teak now and flush with the deck: the owner)       # the anchor locker lid
    hatch(4.15, 0.85, 0.85, dome=0.07)
    for sx in (1, -1):                                                  # two stainless cleats forward of it (the 47/043 plan)
        c = P(sx * 0.17, S(3.15), 3.15)
        K.box('fittings', c + Vector((0, 0, 0.012)), (0.05, 0.025, 0.1), 'stainless', bevel=0.008, yaw=sx * 0.45)
        K.box('fittings', c + Vector((0, 0, 0.045)), (0.035, 0.03, 0.27), 'stainless', bevel=0.014, yaw=sx * 0.45)                                  # the big forward hatch, its lid domed (photo, 2019)
    hatch(5.8, 0.45, 0.45)
    hatch(6.95, 0.55, 0.55)
    zd = 5.02                                                               # the dorade box on the centre line
    yd = top_at(0, zd)                                                      # on the trunk's slope
    K.box('deck', P(0, yd + 0.11, zd), (1.0, 0.22, 0.5), 'gelcoat_white', bevel=0.03)          # wider than the drawings (the owner)
    cowl('deck', P(0, yd + 0.22, zd + 0.12), h=0.15, r=0.065)
    for gx in (-0.56, 0.56):
        K.tube('fittings', [P(gx, yd, zd - 0.28), P(gx, yd + 0.3, zd - 0.28), P(gx, yd + 0.3, zd + 0.28), P(gx, yd, zd + 0.28)], 0.012, 'stainless', res=2)
    for x, zb in [(0.0, 2.6), (0.35, 3.3), (-0.35, 3.3), (0.0, 7.55), (0.4, 6.2), (-0.4, 6.2)]:
        y = top_at(x, zb) + (0.03 if zb > T0 else 0.0)
        K.cyl('fittings', P(x, y, zb), P(x, y + 0.008, zb), 0.06, 'stainless', seg=16)
    # turning blocks round the mast foot (the halyards lead aft to the clutches)
    for x, dz in [(0.16, 0.2), (-0.16, 0.2), (0.26, 0.05), (-0.26, 0.05)]:
        K.box('fittings', P(x, top_at(x, j['MAST_ZB'] + dz) + 0.04, j['MAST_ZB'] + dz), (0.07, 0.08, 0.07), 'dark', bevel=0.02)

    # -- pulpits, stanchions and lifelines, nav lights; the pushpit with the Lifesling and a white box --
    HP = 0.65
    zT = Ln.ZC
    bT = Ln.hT * 0.85
    sB, bB, zB = S(0.1 * Ln.ZC), HB(0.1 * Ln.ZC) * 0.85, 0.1 * Ln.ZC
    s02, z02 = S(0.02 * Ln.ZC), 0.02 * Ln.ZC
    K.tube('fittings', [P(-bB, sB, zB), P(-bB, sB + HP, zB), P(0, s02 + HP, z02), P(bB, sB + HP, zB), P(bB, sB, zB)], 0.016, 'stainless', res=2)
    for sx in (1, -1):
        at = P(0, s02 + HP, z02).lerp(P(sx * bB, sB + HP, zB), 0.45)
        K.box('fittings', at + Vector((0, 0, 0.02)), (0.16, 0.12, 0.14), 'stainless', bevel=0.03)
        K.box('fittings', at + Vector((sx * 0.03, 0.075, 0)), (0.1, 0.06, 0.02), 'green_lens' if sx > 0 else 'red_lens', bevel=0.005)
    # the pushpit: along each deck edge from TYPON_LINES.pushpit aft and round the stern over the transom, outside the
    # cockpit (the owner); a middle rail along each side; legs at each station and two on the transom
    PP = [j['pushpit'], 12.2, 13.0, Ln.ZC]
    edge = lambda zb: HB(zb) - 0.08
    across = [P(u * (Ln.hT - 0.08), Ln.sT + HP, Ln.trZ(u * (Ln.hT - 0.08), Ln.sT) - 0.12) for u in (-0.8, -0.4, 0, 0.4, 0.8)]
    K.tube('fittings', [P(-edge(z), S(z) + HP, z) for z in PP] + across + [P(edge(z), S(z) + HP, z) for z in reversed(PP)], 0.016, 'stainless', res=2)
    for sx in (1, -1):
        K.tube('fittings', [P(sx * edge(z), S(z) + HP / 2, z) for z in PP], 0.012, 'stainless')
        for z in PP:
            K.cyl('fittings', P(sx * edge(z), S(z), z), P(sx * edge(z), S(z) + HP, z), 0.016, 'stainless')
        x = sx * 0.8 * (Ln.hT - 0.08)
        K.cyl('fittings', P(x, Ln.sT, Ln.trZ(x, Ln.sT) - 0.12), P(x, Ln.sT + HP, Ln.trZ(x, Ln.sT) - 0.12), 0.016, 'stainless')
    K.box('fittings', P(-edge(12.6) - 0.02, S(12.6) + HP - 0.05, 12.6), (0.16, 0.5, 0.36), 'gelcoat_white', bevel=0.04)   # the Lifesling, port
    K.box('fittings', P(edge(12.6) - 0.06, S(12.6) + HP - 0.12, 12.6), (0.22, 0.24, 0.3), 'gelcoat_white', bevel=0.02)    # the white box, starboard
    ST = [2.6, 4.6, 6.6, 8.6, 10.6]
    for sx in (1, -1):
        for zb in ST:
            base = P(sx * (HB(zb) - 0.08), S(zb), zb)
            K.cyl('fittings', base, base + Vector((0, 0, HP)), 0.014, 'stainless', seg=10)
            K.cyl('fittings', base, base + Vector((0, 0, 0.04)), 0.035, 'stainless', seg=12)
        for f in (1, 0.5):
            K.tube('fittings', [P(sx * bB, sB + HP * f, zB)] + [P(sx * (HB(zb) - 0.08), S(zb) + HP * f, zb) for zb in ST] + [P(sx * edge(PP[0]), S(PP[0]) + HP * f, PP[0])], 0.005, 'stainless')

    # -- aft: the mushroom vent, the stainless chimney on the starboard quarter, the transom ladder --
    K.ball('fittings', P(-0.55, S(13.3) + 0.04, 13.3), 0.08, 'gelcoat_white', scale=(1, 1, 0.45), half=True, seg=16)
    K.cyl('fittings', P(0.85, S(13.25), 13.25), P(0.85, S(13.25) + 0.22, 13.25), 0.04, 'stainless', seg=14)
    K.cyl('fittings', P(0.85, S(13.25) + 0.22, 13.25), P(0.85, S(13.25) + 0.27, 13.25), 0.08, 'stainless', r2=0.03, seg=14)
    for x in (-0.17, 0.17):
        K.tube('fittings', [Vector(B(x, y, Z(Ln.trZ(x, y)) + 0.05)) for y in lin(Ln.sT + 0.08, 0.62, 8)], 0.012, 'stainless')
    for y in lin(Ln.sT - 0.1, 0.7, 3):
        K.cyl('fittings', Vector(B(-0.17, y, Z(Ln.trZ(0, y)) + 0.05)), Vector(B(0.17, y, Z(Ln.trZ(0, y)) + 0.05)), 0.018, 'stainless', seg=8)

    # -- the helm: the pedestal on the footwell sole, the compass, the grab rail and cup holder, the wheel --
    zp, zw = 12.7, j['wheel'][0]
    K.cyl('deck', P(0, S(zp) - FWD, zp), P(0, S(zp) + 0.65, zp), 0.14, 'gelcoat_white', r2=0.1, seg=20)
    K.cyl('fittings', P(0, S(zp) + 0.65, zp), P(0, S(zp) + 0.76, zp), 0.11, 'stainless', seg=24)
    K.ball('fittings', P(0, S(zp) + 0.76, zp), 0.1, 'dark', seg=20, half=True)
    K.ring('fittings', P(0, S(zp) + 0.4, zp), 0.22, 0.014, 'stainless', axis=(0, 0, 1), arc=math.pi, a0=math.pi)
    K.ring('fittings', P(0.0, S(zp) + 0.4, zp + 0.22), 0.05, 0.008, 'stainless', axis=(0, 0, 1))                   # the cup holder
    # the wheel (rim, spokes, hub) a node of its own, round the wheel_hub anchor, so the app can turn it (Take Helm)
    WY = A['wheel_hub'][1]
    K.ring('wheel', P(0, WY, zw), 0.6, 0.025, 'aluminium', axis=(0, 1, 0), n=48)
    for k in (1, 3, 5, 7):
        a = k * math.pi / 4
        K.cyl('wheel', P(0, WY, zw), P(0.58 * math.cos(a), WY + 0.58 * math.sin(a), zw), 0.012, 'stainless', seg=6)
    K.cyl('wheel', P(0, WY, zw - 0.04), P(0, WY, zw + 0.04), 0.04, 'stainless', seg=14)
    K.cyl('fittings', P(0, WY, zp), P(0, WY, zw), 0.025, 'stainless', seg=10)

    # -- the fixed rig: mast, two spreader sets, cap shrouds, lowers, forestay with its furler, backstay with its
    # black adjuster; chainplates --
    MZ = j['MAST_ZB']
    DECK, TOP = A['mast_foot'][1], A['masthead'][1]
    mz = A['mast_foot'][2]                                         # model z
    Pm = lambda x, y, dz=0.0: Vector(B(x, y, mz + dz))
    bm = bmesh.new()                                               # the mast: an oval section, tapering aloft
    MB = top_at(0, MZ)                                             # the mast's foot, on the trunk's slope
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=1.0, radius2=0.62, depth=TOP - MB + 0.1)
    for v in bm.verts:
        v.co.x *= 0.085
        v.co.y *= 0.13
    bmesh.ops.translate(bm, vec=Pm(0, (TOP + MB - 0.1) / 2), verts=bm.verts)
    global MAST_UV                                                 # its axis and ends in Blender's frame, for teak_uvs
    MAST_UV = (Pm(0, 0).y, Pm(0, MB - 0.1).z, Pm(0, TOP).z)
    K._from_bm('rig', bm, 'mast')
    # the winch on the mast, starboard: its base on the mast's side (the section's half-width there, 0.085 m at the
    # foot, tapering to 62% at the head), a centimetre into it so no light shows between (it stood 3.5 cm off)
    mside, mh = W['mast']
    wy = S(MZ) + H(MZ) + mh
    half = 0.085 * (1 - 0.38 * (wy - (MB - 0.1)) / (TOP - MB + 0.1))
    winch(Pm(mside * (half - 0.01), wy), (mside, 0, 0), 0.06)
    spr = [(DECK + f * (TOP - DECK), w) for f, w in j['spreaders']]   # TYPON_LINES.spreaders, one copy (P20)
    for y, w in spr:
        for sx in (1, -1):
            K.box('rig', Pm(sx * w / 2, y, 0.03), (w, 0.035, 0.1), 'aluminium', bevel=0.012)
    wire = lambda pts, r=0.006: K.tube('rig', pts, r, 'stainless')
    for sx in (1, -1):
        wire([Pm(sx * 1.85, S(MZ), 0.2)] + [Pm(sx * w, y) for y, w in spr] + [Pm(0, TOP - 0.3)])
        K.box('rig', Pm(sx * 1.85, S(MZ) + 0.04, 0.2), (0.03, 0.08, 0.05), 'stainless', bevel=0.008)
        for dz in (-0.75, 0.8):
            wire([Pm(sx * 1.55, S(MZ), dz), Pm(sx * 0.1, spr[0][0] - 0.05)], 0.005)
            K.box('rig', Pm(sx * 1.55, S(MZ) + 0.04, dz), (0.03, 0.08, 0.05), 'stainless', bevel=0.008)
    tack, head = Vector(B(*A['forestay_tack'])), Vector(B(*A['forestay_head']))
    d = (head - tack).normalized()
    K.cyl('rig', tack + d * 0.02, tack + d * 0.2, 0.12, 'dark', r2=0.1, seg=20)                  # the furler's drum
    K.cyl('rig', tack + d * 0.2, head - d * 0.4, 0.028, 'aluminium', seg=10)                     # its foil
    K.cyl('rig', tack - Vector((0, 0, 0.2)), tack, 0.02, 'stainless', seg=8)                     # the tack fitting
    b0, b1 = Pm(0, TOP), Vector(B(0, Ln.sT + 0.1, Z(j['TOPC']) - 0.15))
    wire([b0, b1], 0.006)
    K.cyl('rig', b1 + (b0 - b1).normalized() * 0.15, b1 + (b0 - b1).normalized() * 0.65, 0.03, 'dark', seg=12)   # the adjuster
    K.box('rig', Pm(0, TOP + 0.04, -0.05), (0.08, 0.06, 0.4), 'aluminium', bevel=0.015)        # the masthead crane

    # -- the two spinnaker poles, stowed on chocks along each side deck by the toerail --
    for sx, name in ((1, 'pole_stowed_stbd'), (-1, 'pole_stowed_port')):
        x = lambda zb: sx * (HB(zb) - 0.32)
        P0, P1 = 1.6, 7.3
        K.cyl(name, P(x(P0), S(P0) + 0.1, P0), P(x(P1), S(P1) + 0.1, P1), 0.045, 'aluminium', seg=14)
        for zb in (P0, P1):
            dz = 0.12 if zb == P0 else -0.12
            K.cyl(name, P(x(zb), S(zb) + 0.1, zb - dz), P(x(zb), S(zb) + 0.1, zb + dz), 0.055, 'dark', seg=14)
        for zb in (2.4, 6.5):
            K.box(name, P(x(zb), S(zb) + 0.03, zb), (0.12, 0.06, 0.06), 'dark', bevel=0.01)
    return K.join()


def add_anchors(Ln, anchors, names, col):
    """An empty node at each attachment point (the code hangs the moving parts there)."""
    out = []
    for n in names:
        ob = bpy.data.objects.new(n, None)
        ob.location = B(*anchors[n])
        ob.empty_display_size = 0.1
        col.objects.link(ob)
        out.append(ob)
    return out


def bake_occlusion(objs, samples=48, distance=0.6, floor=0.45):
    """Ambient occlusion baked into a colour attribute on every mesh (glTF COLOR_0), remapped to floor..1 so the
    deepest corners keep some light: the page's live sun and shadows do the rest."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    if sc.world is None:
        sc.world = bpy.data.worlds.new('bake')
    sc.world.light_settings.distance = distance
    sc.render.bake.target = 'VERTEX_COLORS'
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        me = o.data
        for a in list(me.color_attributes):
            me.color_attributes.remove(a)
        attr = me.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT')
        me.color_attributes.active_color = attr
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type='AO', margin=0)
    for o in objs:
        for d in o.data.color_attributes['ao'].data:
            v = d.color[0]
            g = floor + (1 - floor) * v
            d.color = (g, g, g, 1.0)


def weather(objs, Ln, grime=(0.80, 0.76, 0.68)):
    """Typon as sailed, not new: tints laid over the baked occlusion in the same colour attribute (COLOR_0, so the
    page, AR and the Vision Pro app all get it, with no textures). Dirt where the occlusion is (corners, under
    fittings); a yellowish scum band on the topsides just above the waterline; faint rust-brown streaks down the
    topsides under the chainplates; the deck greyed round the primary winches, where the crew work. All gentle:
    a well kept boat, seen from a few metres. Run after bake_occlusion."""
    an = Ln.anchors
    mast_z, deck = an['mast_foot'][2], an['mast_foot'][1]
    plates = [B(0, 0, mast_z + dz)[1] for dz in (0.2, -0.75, 0.8)]          # the shrouds' chainplates, Blender y
    winches = [B(*an[k]) for k in ('primary_winch_port', 'primary_winch_stbd')]

    def tint(c, rgb, k):
        k = max(0.0, min(1.0, k))
        return tuple(ci * (1 - k * (1 - ri)) for ci, ri in zip(c, rgb))

    for o in objs:
        me = o.data
        attr = me.color_attributes.get('ao')
        if attr is None:
            continue
        names = [m.name if m else '' for m in me.materials]
        vmat = {}
        for p in me.polygons:
            for v in p.vertices:
                vmat[v] = names[p.material_index] if names else ''
        mw, nw = o.matrix_world, o.matrix_world.to_3x3()
        for i, d in enumerate(attr.data):
            g = d.color[0]
            c = tint((g, g, g), grime, (1 - g) * 1.1)                     # dirt in what the light hardly reaches
            co, n = mw @ me.vertices[i].co, (nw @ me.vertices[i].normal).normalized()
            mat = vmat.get(i, '')
            if o.name == 'hull' and mat == 'gelcoat_white' and abs(n.x) > 0.35:
                if co.z > -0.05:                                          # the scum line, fading up the topsides
                    c = tint(c, (0.84, 0.79, 0.6), 0.6 * math.exp(-max(0.0, co.z) / 0.16))
                for py in plates:                                         # streaks: narrow, strongest under the deck
                    across = math.exp(-((co.y - py) / 0.14) ** 2)
                    down = max(0.0, min(1.0, (deck + 0.1 - co.z) / 0.25)) * max(0.0, min(1.0, co.z / (deck * 0.8)))
                    c = tint(c, (0.7, 0.58, 0.46), 0.4 * across * down)
            if n.z > 0.6 and mat in ('teak', 'gelcoat_white'):            # deck: worn grey round the winches
                for w in winches:
                    r2 = (co.x - w[0]) ** 2 + (co.y - w[1]) ** 2
                    c = tint(c, (0.7, 0.68, 0.64), 0.5 * math.exp(-r2 / 0.5 ** 2))
            d.color = (*c, 1.0)


# ---- renders ----
def setup_render(long_side=800):
    sc = bpy.context.scene
    for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'Standard'
    w = bpy.data.worlds.new('sky')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.62, 0.72, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    sc.world = w
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(50), 0, math.radians(-30))
    sc.collection.objects.link(sun)


def render_deck(Ln):
    """A plain deck over the hull's open top, for the renders only (the page puts the code-built deck there)."""
    pts = [(Ln.HB(Ln.ZC * i / 120), Ln.S(Ln.ZC * i / 120), Ln.ZC * i / 120) for i in range(121)]
    verts, faces = [], []
    for (x, y, zb) in pts:
        verts += [B(-x, y, Ln.Z(zb)), B(x, y, Ln.Z(zb))]
    for i in range(len(pts) - 1):
        a = 2 * i
        faces.append((a, a + 2, a + 3, a + 1))
    I = 16
    base = len(verts)
    for i in range(I + 1):
        x = -Ln.hT + 2 * Ln.hT * i / I
        verts += [B(x, Ln.sT, Ln.Z(Ln.ZC)), B(x, Ln.sT, Ln.Z(Ln.trZ(x, Ln.sT)))]
    for i in range(I):
        a = base + 2 * i
        faces.append((a, a + 2, a + 3, a + 1))
    return make_object('render_deck', verts, faces, ['gelcoat_white'], merge=0)


def show_occlusion(objs):
    """For the review renders only (after the export): multiply each material's colour by the baked occlusion."""
    done = set()
    for o in objs:
        for m in o.data.materials:
            if m.name in done:
                continue
            done.add(m.name)
            nt = m.node_tree
            bsdf = nt.nodes['Principled BSDF']
            ca = nt.nodes.new('ShaderNodeVertexColor')
            ca.layer_name = 'ao'
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0
            mix.inputs['A'].default_value = bsdf.inputs['Base Color'].default_value
            nt.links.new(ca.outputs['Color'], mix.inputs['B'])
            nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])


def camera(name, loc, target, ortho=None, lens=50):
    cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    bpy.context.scene.collection.objects.link(cam)
    cam.location = loc
    if target is None:                              # straight down, bow (+Y) to the right of the image, port up
        cam.rotation_euler = (0.0, 0.0, math.pi / 2)
    else:
        d = Vector(target) - Vector(loc)
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    if ortho:
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = ortho
    else:
        cam.data.lens = lens
    cam.data.clip_end = 500
    return cam


def render_views(Ln, outdir, stage):
    os.makedirs(outdir, exist_ok=True)
    sc = bpy.context.scene
    keel_y = Ln.j['keel']['y1']
    # (file, camera location, target, ortho scale or None, lens, resolution)
    views = [
        # the hard-stand photo shows the starboard side (bow to the right), nearly side-on
        ('profile_stbd_ortho', B(30, -0.3, 0), B(0, -0.3, 0), 16.0, None, (800, 400)),
        ('stern_on_ortho', B(0, -0.5, 30), B(0, -0.5, 0), 6.0, None, (450, 800)),
        # the travel-lift photos: from the bed of a truck astern, and from ahead on the starboard bow, both low
        ('travel_lift_stern_persp', B(0, -1.6, 12.8), B(0, -0.3, 5.0), None, 22, (450, 800)),
        ('travel_lift_bow_quarter', B(5.0, -1.4, -24.0), B(0, -0.2, -1.0), None, 40, (600, 800)),
        # on deck (body stage): from the mast looking aft, and from the bow looking aft, standing
        ('deck_from_mast_aft', B(0.35, Ln.S(6.3) + 1.7, Ln.Z(6.3)), B(0, Ln.S(12.0) + 0.2, Ln.Z(12.0)), None, 22, (800, 600)),
        ('deck_plan_top', B(0, 30, 0), None, 15.2, None, (1000, 290)),     # straight down, bow to the right: the deck plan
        ('cockpit_from_backstay', B(0.15, Ln.sT + 2.0, Ln.Z(13.75)), B(0, Ln.S(9.0) + 0.1, Ln.Z(9.0)), None, 15, (600, 800)),
        ('deck_from_bow_aft', B(0.45, Ln.S(0.4) + 1.6, Ln.Z(0.4)), B(0, Ln.S(7.0) + 0.3, Ln.Z(7.0)), None, 24, (800, 600)),
        # close up: the doghouse's aft end from the bridge deck, and the mast winch from the starboard bow
        ('doghouse_aft_close', B(0.9, Ln.S(10.3) + 1.1, Ln.Z(10.3)), B(0, Ln.S(8.4) + 0.3, Ln.Z(8.4)), None, 28, (800, 600)),
        ('doghouse_corner', B(-0.2, Ln.S(9.4) + 0.75, Ln.Z(9.4)), B(-0.75, Ln.S(8.5) + 0.3, Ln.Z(8.5)), None, 30, (800, 600)),
        ('mast_winch_close', B(1.2, Ln.S(5.4) + 1.3, Ln.Z(5.4)), B(0.1, Ln.S(6.45) + 1.1, Ln.Z(6.45)), None, 35, (600, 600)),
    ]
    out = []
    for name, loc, tgt, ortho, lens, (w, h) in views:
        cam = camera(name, loc, tgt, ortho, lens or 50)
        sc.camera = cam
        sc.render.resolution_x, sc.render.resolution_y = w, h
        sc.render.filepath = os.path.join(outdir, f'{stage}_{name}.png')
        bpy.ops.render.render(write_still=True)
        out.append(sc.render.filepath)
    _ = keel_y
    return out


# ---- export ----
def export_glb(objs, path, colours=False):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
              export_normals=True, export_texcoords=True, export_image_format='JPEG', export_jpeg_quality=80, export_materials='EXPORT', export_cameras=False,
              export_lights=False, export_extras=True, export_animations=False, export_vertex_color='ACTIVE' if colours else 'NONE')
    try:
        bpy.ops.export_scene.gltf(**kw)
    except TypeError:
        kw.pop('export_vertex_color')
        bpy.ops.export_scene.gltf(**kw)


def main():
    if tuple(bpy.app.version[:2]) != (5, 3):
        fail(f'needs Blender 5.3.x, this is {bpy.app.version_string}')
    a = parse_args()
    r = subprocess.run(['node', 'tools/boat_lines.mjs'], cwd=REPO, capture_output=True, text=True)
    if r.returncode:
        fail('node tools/boat_lines.mjs failed:\n' + r.stderr)
    J = json.loads(r.stdout)
    lines_sha1 = hashlib.sha1(r.stdout.encode()).hexdigest()   # what the file was built from (P48; the test checks it)
    Ln = Lines(J['lines'])
    Ln.anchors = J['anchors']
    Ln.swan = J['swan']                                       # the logo's bird, for the transom

    bpy.ops.wm.read_factory_settings(use_empty=True)          # no default cube, camera or light
    col = bpy.data.collections.new('typon')
    bpy.context.scene.collection.children.link(col)
    font = None
    for f in ('/System/Library/Fonts/Supplemental/Rockwell.ttc',):
        if os.path.exists(f):
            try:
                font = bpy.data.fonts.load(f)
            except RuntimeError:
                font = None
    hull = build_hull(Ln, col)
    skeg = build_skeg(Ln, col)                     # one node with the hull
    bpy.ops.object.select_all(action='DESELECT')
    hull.select_set(True); skeg.select_set(True)
    bpy.context.view_layer.objects.active = hull
    bpy.ops.object.join()
    keel = build_foil('keel', Ln, Ln.j['keel'], col)
    rudder = build_foil('rudder', Ln, Ln.j['rudder'], col)
    prop = build_propeller(Ln, col)
    stripes = build_stripes(Ln, col, font)
    objs = [hull, keel, rudder, prop, stripes]
    assert [o.name for o in objs] == list(HULL_NODES), [o.name for o in objs]
    empties = []
    if a.stage == 'body':
        objs += build_body(Ln, col)
        empties = add_anchors(Ln, J['anchors'], J['anchorNames'], col)
        bake_occlusion(objs)
        weather(objs, Ln)
        teak_uvs(objs)

    if not a.no_glb:
        bpy.context.scene['typon_lines_sha1'] = lines_sha1          # -> the glTF scene's extras
        export_glb(objs + empties, GLB, colours=a.stage == 'body')
        tris = sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)
        print(f'build_boat.py: wrote {os.path.relpath(GLB, REPO)}, {os.path.getsize(GLB)} bytes, ~{tris} triangles')
    if a.stage == 'hull':
        render_deck(Ln)
    else:
        show_occlusion(objs)
    setup_render()
    for p in render_views(Ln, a.renders, a.stage):
        print('build_boat.py: render', p)


main()
