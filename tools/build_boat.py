"""Typon's body, built in Blender from the tables in static/js/sailboat3d.js, written as static/models/typon.glb.

    blender -b -P tools/build_boat.py -- [--stage hull|body] [--renders DIR] [--no-glb]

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
import json
import math
import os
import subprocess
import sys

import bmesh
import bpy
from mathutils import Vector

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
}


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
    return m


def make_object(name, verts, faces, mats, face_mat=None, smooth=True, merge=1e-5, collection=None):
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
    knots = sorted({k for name in ('HB', 'S', 'KB') for k, _ in Ln.j[name] if 0 < k < Ln.ZC})
    zbs = sorted(set([Ln.ZC * i / 240 for i in range(241)] + knots))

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
    # the logo under it: an outlined mark, a parallelogram and a wing (from the travel-lift photo)
    lg = [(-0.09, 0.0), (0.05, 0.0), (0.1, 0.07), (-0.04, 0.07), (-0.09, 0.0), (0.0, 0.035), (0.1, 0.07)]
    yl = 0.62
    for (u0, v0), (u1, v1) in zip(lg, lg[1:]):
        n = 4
        base = len(verts)
        for (u, v) in ((u0, v0), (u1, v1)):
            for k in range(n):
                a = 2 * math.pi * k / n
                du, dv = -(v1 - v0), (u1 - u0)
                l = math.hypot(du, dv)
                ox, oy, oz = 0.005 * math.cos(a) * du / l, 0.005 * math.cos(a) * dv / l, 0.005 * math.sin(a)
                x, y = u + ox, yl + v + oy
                verts.append(B(x, y, Ln.Z(Ln.trZ(x, y)) + 0.012 + oz))
        for k in range(n):
            faces.append((base + k, base + (k + 1) % n, base + n + (k + 1) % n, base + n + k))
    # her small name, on each side under the cove stripe: reads aft to forward on starboard, forward to aft on port
    nm = pt['name']
    me = text_mesh('TYPON', nm['h'] * 1.35, font)          # the font's caps are ~0.74 of its size
    for sx in (1, -1):
        y0 = Ln.S(nm['zb']) - nm['top'] - nm['h']
        add(*map_mesh(me, lambda u, v, w, sx=sx: (lambda zb, y: side_point(sx, zb, y, OFF + 0.002 + w))(nm['zb'] - sx * u, y0 + v)))
    return make_object('stripes', verts, faces, ['navy'], merge=0, collection=col)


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


def camera(name, loc, target, ortho=None, lens=50):
    cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    bpy.context.scene.collection.objects.link(cam)
    cam.location = loc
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
def export_glb(objs, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
              export_normals=True, export_texcoords=False, export_materials='EXPORT', export_cameras=False,
              export_lights=False, export_extras=False, export_animations=False, export_vertex_color='NONE')
    try:
        bpy.ops.export_scene.gltf(**kw)
    except TypeError:
        kw.pop('export_vertex_color')
        bpy.ops.export_scene.gltf(**kw)


def main():
    if tuple(bpy.app.version[:2]) != (5, 3):
        fail(f'needs Blender 5.3.x, this is {bpy.app.version_string}')
    a = parse_args()
    if a.stage == 'body':
        fail('the body stage (deck, fittings, rig, attachment points) is milestone 2 and not built yet; use --stage hull')
    r = subprocess.run(['node', 'tools/boat_lines.mjs'], cwd=REPO, capture_output=True, text=True)
    if r.returncode:
        fail('node tools/boat_lines.mjs failed:\n' + r.stderr)
    Ln = Lines(json.loads(r.stdout)['lines'])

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

    if not a.no_glb:
        export_glb(objs, GLB)
        tris = sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)
        print(f'build_boat.py: wrote {os.path.relpath(GLB, REPO)}, {os.path.getsize(GLB)} bytes, ~{tris} triangles')
    render_deck(Ln)
    setup_render()
    for p in render_views(Ln, a.renders, a.stage):
        print('build_boat.py: render', p)


main()
