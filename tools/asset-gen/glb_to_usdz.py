"""One generated GLB (a buoy, a mark, a dock item) made ready for RealityKit: fewer triangles, its real size in
metres, plain paint, written as a USDZ.

    blender -b --python-exit-code 1 -P tools/asset-gen/glb_to_usdz.py -- in.glb out.usdz --height 1.8 \\
        [--triangles 5000] [--color '#e8641b'] [--band 0.45-0.6=#ffffff ...] [--finish plastic] \\
        [--waterline 0.4] [--turn 90] [--drop-loose 3]

(--python-exit-code 1: without it Blender exits 0 even when this script fails.)

Blender 5.3.x, run headless, as tools/build_boat.py. The USDZ is in the app's frame: metres, y up, the side seen in
the picture facing +z, standing on y = 0 at its middle. With --waterline W, y = 0 is W metres above the bottom, so
a buoy put at the sea's surface floats at its waterline. After writing, the file is opened again and its size,
triangle count and place are checked; one that fails is not kept.

It will not write inside this repo: generated files are not committed (see README.md, also for the licence).
"""
import argparse
import math
import os
import re
import shutil
import sys
import tempfile

import bpy    # before bmesh: the pip version of Blender needs that order
import bmesh
from mathutils import Matrix

REPO = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
# finish: metallic, roughness
FINISHES = {'paint': (0.0, 0.45), 'plastic': (0.0, 0.35), 'rubber': (0.0, 0.9), 'wood': (0.0, 0.8),
            'metal': (1.0, 0.35)}


def fail(msg):
    print('glb_to_usdz.py: ' + msg, file=sys.stderr)
    sys.exit(1)


def positive(s):
    v = float(s)
    if not (math.isfinite(v) and v > 0):
        raise argparse.ArgumentTypeError(f'{s} is not a number above zero')
    return v


def color(s):
    """'#rrggbb' -> linear RGBA (Blender and USD both want linear)."""
    if not re.fullmatch(r'#?[0-9a-fA-F]{6}', s):
        raise argparse.ArgumentTypeError(f'{s} is not a colour like #e8641b')
    c = [int(s.lstrip('#')[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


def band(s):
    m = re.fullmatch(r'([0-9.]+)-([0-9.]+)=(.+)', s)
    if not m:
        raise argparse.ArgumentTypeError(f'{s} is not a band like 0.4-0.6=#ffffff')
    try:
        lo, hi = float(m[1]), float(m[2])
    except ValueError:
        raise argparse.ArgumentTypeError(f'{s}: not numbers')
    if not 0 <= lo < hi <= 1:
        raise argparse.ArgumentTypeError(f'{s}: a band runs from a lower to a higher part of the height, 0 to 1')
    return lo, hi, color(m[3])


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser(prog='blender -b --python-exit-code 1 -P glb_to_usdz.py --')
    ap.add_argument('glb')
    ap.add_argument('usdz')
    size = ap.add_mutually_exclusive_group(required=True)
    size.add_argument('--height', type=positive, help='real height, metres')
    size.add_argument('--width', type=positive, help='real width, left to right in the picture, metres')
    size.add_argument('--longest', type=positive, help='real length of the longest side, metres')
    ap.add_argument('--triangles', type=int, default=5000, help='at most this many (default 5000)')
    ap.add_argument('--color', type=color, default='#e8641b', help="'#rrggbb' (default orange)")
    ap.add_argument('--band', type=band, action='append', default=[], metavar='LOW-HIGH=#rrggbb',
                    help='paint this part of the height (0 bottom, 1 top) another colour; may be repeated')
    ap.add_argument('--finish', choices=FINISHES, default='plastic')
    ap.add_argument('--waterline', type=float, default=0.0, help='put y = 0 this many metres above the bottom')
    ap.add_argument('--turn', type=float, default=0.0, help='degrees about the vertical, counterclockwise from above')
    ap.add_argument('--drop-loose', type=float, default=3.0, metavar='PERCENT',
                    help='remove loose specks smaller than this share of the longest side (default 3; 0 keeps all)')
    a = ap.parse_args(argv)
    a.glb, a.usdz = (os.path.realpath(os.path.expanduser(p)) for p in (a.glb, a.usdz))
    if not os.path.isfile(a.glb):
        fail(f'no such file: {a.glb}')
    if not a.usdz.lower().endswith('.usdz'):
        fail(f'the output must end in .usdz: {a.usdz}')
    if os.path.commonpath([a.usdz, REPO]) == REPO:
        fail(f'the output must not go inside the repo ({a.usdz})')
    if a.triangles < 50:
        fail('--triangles must be at least 50')
    if not 0 <= a.drop_loose < 50:
        fail('--drop-loose must be from 0 to below 50')
    if not math.isfinite(a.waterline) or not math.isfinite(a.turn):
        fail('--waterline and --turn must be plain numbers')
    return a


def triangles(me):
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def bounds(me):
    if not me.vertices:
        fail('no geometry is left')
    cs = [[v.co[i] for v in me.vertices] for i in range(3)]
    return [min(c) for c in cs], [max(c) for c in cs]


def load(path):
    """Every mesh of the GLB as one object with its transforms applied, the only thing in the scene."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    dg = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    for ob in [o for o in bpy.context.scene.objects if o.type == 'MESH']:
        me = ob.data.copy()
        me.transform(ob.evaluated_get(dg).matrix_world)
        bm.from_mesh(me)
    if not bm.faces:
        fail(f'{path} has no triangles')
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    me = bpy.data.meshes.new('prop')
    bm.to_mesh(me)
    bm.free()
    me.materials.clear()
    for layer in list(me.uv_layers):
        me.uv_layers.remove(layer)
    for c in list(me.color_attributes):
        me.color_attributes.remove(c)
    ob = bpy.data.objects.new('prop', me)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    return ob


def clean(me, drop_percent):
    """Weld split points (glTF splits them at hard edges, and a split mesh tears when reduced), drop loose specks."""
    lo, hi = bounds(me)
    longest = max(h - l for l, h in zip(lo, hi))
    if longest <= 0:
        fail('the model has no size')
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=longest * 1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=longest * 1e-6)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.faces.ensure_lookup_table()
    seen, parts = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        seen.add(f.index)
        part, todo = [], [f]
        while todo:
            g = todo.pop()
            part.append(g)
            for e in g.edges:
                for n in e.link_faces:
                    if n.index not in seen:
                        seen.add(n.index)
                        todo.append(n)
        parts.append(part)

    def across(part):
        """The part's longest side. Not its triangle count: a plain pole has few triangles and is no speck."""
        vs = {v for f in part for v in f.verts}
        return max(max(v.co[i] for v in vs) - min(v.co[i] for v in vs) for i in range(3))

    small = [p for p in parts if across(p) < longest * drop_percent / 100]
    if small:
        print(f'  dropped {len(small)} loose specks ({sum(map(len, small))} triangles); --drop-loose 0 keeps them')
        bmesh.ops.delete(bm, geom=[f for p in small for f in p], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    folded = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    bm.to_mesh(me)
    bm.free()
    return folded


def rebuild(ob, folded):
    """A new skin over the same shape, for a mesh with edges shared by more than two triangles (P54).

    ComfyUI's "surface net" (0.37) makes a square for every four neighbouring cells near the surface, not only
    where the surface crosses, so its meshes are full of inner and folded triangles: a real buoy had 289,000
    such edges in 587,000. Blender's reducer will not collapse those edges and stops at once. A voxel remesh
    1/256 of the longest side (8 mm on a 2 m buoy) makes a clean surface of the same shape.
    """
    lo, hi = bounds(ob.data)
    m = ob.modifiers.new('rebuild', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = max(h - l for l, h in zip(lo, hi)) / 256
    m.adaptivity = 0
    bpy.ops.object.modifier_apply(modifier=m.name)
    print(f'  rebuilt the surface: {folded} edges had more than two triangles; now {triangles(ob.data)} triangles')


def reduce(ob, most):
    """Collapse edges until at most `most` triangles are left."""
    for _ in range(6):
        n = triangles(ob.data)
        if n <= most:
            return
        m = ob.modifiers.new('reduce', 'DECIMATE')
        m.ratio = most / n * 0.995
        m.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=m.name)
    if triangles(ob.data) > most:
        fail(f'could not get below {triangles(ob.data)} triangles (asked for {most})')


def place(me, a):
    """Scale to the real size, stand on the ground (or at the waterline). Blender is z up."""
    lo, hi = bounds(me)
    size = [h - l for l, h in zip(lo, hi)]
    have, want = ((size[2], a.height) if a.height else (size[0], a.width) if a.width else (max(size), a.longest))
    if have <= 1e-6 * max(size):
        fail('the model is flat in the direction you gave a size for')
    s = want / have
    height = size[2] * s
    if a.waterline and not 0 < a.waterline < height:
        fail(f'--waterline {a.waterline} is outside the prop, which is {height:.3f} m high')
    me.transform(Matrix.Translation((0, 0, -a.waterline)) @ Matrix.Scale(s, 4)
                 @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))


def paint(me, a):
    """One material per colour. Bands cut the mesh at their edges, so the line between two colours is straight."""
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    metallic, rough = FINISHES[a.finish]
    colors = [a.color] + [b[2] for b in a.band]
    for i, c in enumerate(colors):
        m = bpy.data.materials.new('paint' if i == 0 else f'band{i}')
        if m.node_tree is None:        # Blender before 5 starts a material without nodes
            m.use_nodes = True
        p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        p.inputs['Base Color'].default_value = c
        p.inputs['Metallic'].default_value = metallic
        p.inputs['Roughness'].default_value = rough
        me.materials.append(m)
    lo, hi = bounds(me)
    at = lambda f: lo[2] + (hi[2] - lo[2]) * f
    bm = bmesh.new()
    bm.from_mesh(me)
    for f in sorted({f for b in a.band for f in b[:2] if 0 < f < 1}):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, at(f)),
                               plane_no=(0, 0, 1), dist=(hi[2] - lo[2]) * 1e-6)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for f in bm.faces:
        z = f.calc_center_median().z
        f.material_index = 0
        for i, (b_lo, b_hi, _) in enumerate(a.band):      # a later band paints over an earlier one
            if at(b_lo) <= z <= at(b_hi):
                f.material_index = i + 1
        f.smooth = True
    for e in bm.edges:                                    # creases stay sharp, the rest is shaded round
        e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(math.pi) < math.radians(40)
    bm.to_mesh(me)
    bm.free()


def write(path):
    r = bpy.ops.wm.usd_export(
        filepath=path, selected_objects_only=True, export_animation=False, export_uvmaps=False,
        export_normals=True, export_materials=True, generate_preview_surface=True,
        generate_materialx_network=False, export_custom_properties=False, triangulate_meshes=True,
        convert_orientation=True, export_global_forward_selection='NEGATIVE_Z', export_global_up_selection='Y',
        convert_scene_units='METERS', root_prim_path='/prop')
    if r != {'FINISHED'} or not os.path.isfile(path):
        fail('Blender could not write the USDZ')


def check(path, a, lo, hi):
    """Read the file back (Blender turns its units and axes back again) and compare it with what was written.
    Returns its triangle count."""
    old = set(bpy.data.objects)
    if bpy.ops.wm.usd_import(filepath=path) != {'FINISHED'}:
        fail('the USDZ does not open again')
    bpy.context.view_layer.update()
    n, pts, painted = 0, [], set()
    for ob in set(bpy.data.objects) - old:
        if ob.type == 'MESH':
            n += triangles(ob.data)
            pts += [ob.matrix_world @ v.co for v in ob.data.vertices]
            painted |= {m.name for m in ob.data.materials if m}
    if not n or not painted:
        fail('the USDZ has no triangles or no material')
    if n > a.triangles:
        fail(f'the USDZ has {n} triangles, more than {a.triangles}')
    slack = max(h - l for l, h in zip(lo, hi)) * 1e-3
    for i in range(3):
        c = [p[i] for p in pts]
        if abs(min(c) - lo[i]) > slack or abs(max(c) - hi[i]) > slack:
            fail(f'the USDZ came back {min(c):.4f} to {max(c):.4f} m along {"xyz"[i]}, not {lo[i]:.4f} to {hi[i]:.4f}')
    return n


def main():
    a = parse_args()
    ob = load(a.glb)
    before = triangles(ob.data)
    print(f'{os.path.basename(a.glb)}: {before} triangles')
    folded = clean(ob.data, a.drop_loose)
    if folded:
        rebuild(ob, folded)
    ob.data.transform(Matrix.Rotation(math.radians(a.turn), 4, 'Z'))
    place(ob.data, a)
    bare = ob.data
    bare.name = 'before'
    most = a.triangles
    for _ in range(4):                # cutting the bands adds triangles, so reduce further until the total fits
        ob.data = bare.copy()
        ob.data.name = 'prop'
        reduce(ob, most)
        place(ob.data, a)             # reducing shaves the corners a little: back to the exact size
        paint(ob.data, a)
        n = triangles(ob.data)
        if n <= a.triangles:
            break
        most -= n - a.triangles + 10
        if most < 20:
            break
    if n > a.triangles:
        fail(f'the bands need more than {a.triangles} triangles')
    lo, hi = bounds(ob.data)
    size = [h - l for l, h in zip(lo, hi)]
    os.makedirs(os.path.dirname(a.usdz), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:      # an existing good file is replaced only by a checked one
        new = os.path.join(tmp, os.path.basename(a.usdz))
        write(new)
        n = check(new, a, lo, hi)
        shutil.move(new, a.usdz)
    print(f'{a.usdz}: {n} triangles, {size[0]:.3f} m wide, {size[2]:.3f} m high, {size[1]:.3f} m deep, '
          f'{os.path.getsize(a.usdz) / 1024:.0f} KB')


main()
