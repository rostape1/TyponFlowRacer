"""A crew figure's skeleton, measured from its own body, for RealityKit and the browser.

    blender -b --python-exit-code 1 -P tools/asset-gen/crew_rig.py -- figure.usdz out/crew_helm \\
        [--texture clean.png] [--no-move]

Writes out/crew_helm.usdz (Quick Look, the Vision Pro) and out/crew_helm.glb (a browser). Input: a figure standing
straight with its arms out (a T pose), y or z up, 1 unit = 1 m, at its real height: a .usdz/.usd or .glb, rigged or
not. Only its mesh, UVs, material and colours are used; any skeleton in it is thrown away. Muse's skeleton, for one,
had the leg bones on the outer edge of the legs and the shoulders inside the chest, so every limb bent in the
wrong place.

How the joints are found (distances scale with the figure's height):
- arms: slices across each arm give its centre line. The shoulder sits where the arm first comes clear of the
  body, midway between the arm's top and bottom there; elbow and wrist at 0.186 : 0.146 : 0.108 of the length.
- legs: Hunyuan joins the thighs above the knees, so the hips come from proportion (0.53 of the height) over each
  leg's centre measured below the join; knees at 0.285, ankles at 0.06 of the height; toes at the shoe's front.
- spine: the middle of the body's slices (of their extent, not their mean, which a life jacket pulls forward);
  the neck at the first slice narrower than a head above the shoulders.

Then Blender's automatic weights, at most 4 joints per point (RealityKit), and unless --no-move, a 3 s test move
that bends every joint (arms down, elbows bent as at a winch, a knee bend, back up). The USDZ is y up.

The 24 joint names: Hips Spine Chest Neck Head HeadTop, Shoulder/UpperArm/ForeArm/Hand/HandTip L and R,
UpperLeg/LowerLeg/Foot/Toe L and R; the five ends (HeadTop, HandTips, Toes) don't deform, so the USDZ holds 19.
The licence keeps these figures outside the repo and off the website: see README.md.
"""
import argparse
import math
import os
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

REPO = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))


def fail(msg):
    print('crew_rig.py: ' + msg, file=sys.stderr)
    sys.exit(1)


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser(prog='blender -b --python-exit-code 1 -P crew_rig.py --')
    ap.add_argument('figure', help='.usdz, .usd or .glb, standing in a T pose at real height')
    ap.add_argument('out', help='output path without extension: writes <out>.usdz and <out>.glb')
    ap.add_argument('--texture', help='use this picture instead of the one in the figure (crew_texture.py output)')
    ap.add_argument('--no-move', action='store_true', help='leave out the test move')
    a = ap.parse_args(argv)
    a.figure = os.path.realpath(os.path.expanduser(a.figure))
    a.out = os.path.realpath(os.path.expanduser(a.out))
    if a.texture:
        a.texture = os.path.realpath(os.path.expanduser(a.texture))
        if not os.path.isfile(a.texture):
            fail(f'no such picture: {a.texture}')
    if not os.path.isfile(a.figure):
        fail(f'no such file: {a.figure}')
    if os.path.commonpath([a.out, REPO]) == REPO:
        fail(f'the output must not go inside the repo ({a.out})')
    return a


def load(path):
    """The figure's mesh alone, transforms applied: Blender's frame, z up, metres, its old skeleton gone."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.lower().endswith(('.glb', '.gltf')):
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        bpy.ops.wm.usd_import(filepath=path, import_skeletons=True)
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    if len(meshes) != 1:
        fail(f'expected one mesh in {path}, found {len(meshes)}')
    body = meshes[0]
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    for m in list(body.modifiers):
        body.modifiers.remove(m)
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    body.vertex_groups.clear()
    for o in list(bpy.context.scene.objects):
        if o is not body:
            bpy.data.objects.remove(o)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)
    # Stand it on the floor at x = 0 (ComfyUI's GLBs are centred on their middle).
    lo = [min(v.co[i] for v in body.data.vertices) for i in range(3)]
    hi = [max(v.co[i] for v in body.data.vertices) for i in range(3)]
    shift = Vector((-(lo[0] + hi[0]) / 2, 0, -lo[2]))
    if shift.length > 0.005:
        body.data.transform(Matrix.Translation(shift))
        print(f'moved to stand on the floor at x = 0 (by {shift.x:+.3f}, {shift.z:+.3f} m)')
    return body


def measure(body):
    """Joint positions from the mesh. Returns {name: Vector}."""
    V = [v.co.copy() for v in body.data.vertices]
    zs = [v.z for v in V]
    H = max(zs) - min(zs)
    if not 1.2 < H < 2.3:
        fail(f'the figure is {H:.2f} m tall; scale it to its real height first (glb_to_usdz.py --height)')
    k = H / 1.8                                    # the measured figure was 1.8 m; distances scale with height

    def centre(pts):
        if not pts:
            fail('a slice through the figure came out empty: is it standing straight with its arms out?')
        n = len(pts)
        return Vector((sum(p.x for p in pts) / n, sum(p.y for p in pts) / n, sum(p.z for p in pts) / n))

    def slab(cond):
        return [v for v in V if cond(v)]

    def half_width(z0, dz=0.02 * k):
        s = slab(lambda v: abs(v.z - z0) < dz)
        return (max(v.x for v in s) - min(v.x for v in s)) / 2

    reach = max(abs(v.x) for v in V)
    if reach < 0.3 * H:
        fail('the arms are not out to the sides; the photo needs a T pose')
    arm_z = centre(slab(lambda v: abs(v.x) > 0.6 * reach)).z
    armpit = arm_z - 0.12 * k
    while half_width(armpit) > 0.35 * k and armpit > 0.6 * H:       # walk down until clear of the arms
        armpit -= 0.01 * k
    torso_w = half_width(armpit - 0.03 * k)
    print(f'height {H:.3f} m, arms at {arm_z:.3f}, armpit {armpit:.3f}, torso half-width {torso_w:.3f}')

    J = {}
    for side, sx in (('L', 1), ('R', -1)):
        tip = max(sx * v.x for v in V)
        sh_x = torso_w - 0.02 * k

        def arm_at(x):
            return centre(slab(lambda v: abs(sx * v.x - x) < 0.015 * k and v.z > armpit - 0.05 * k))

        # Shoulder: where the arm's slice first stops reaching down the chest.
        x = sh_x
        while x < 0.4 * k:
            s = slab(lambda v: abs(sx * v.x - x) < 0.012 * k and 0.61 * H < v.z < 0.95 * H)
            if not s:
                fail('no arm found at shoulder height: is the figure standing straight with its arms out?')
            lo_z, hi_z = min(v.z for v in s), max(v.z for v in s)
            if lo_z > armpit + 0.05 * k:
                break
            x += 0.01 * k
        y_sh = arm_at(sh_x).y
        J[f'UpperArm{side}'] = Vector((sx * (x - 0.02 * k), y_sh, (lo_z + hi_z) / 2))
        J[f'Shoulder{side}'] = Vector((sx * 0.04 * k, y_sh, J[f'UpperArm{side}'].z - 0.01 * k))
        L = tip - sh_x
        J[f'ForeArm{side}'] = arm_at(sh_x + 0.424 * L)
        J[f'Hand{side}'] = arm_at(sh_x + 0.757 * L)
        J[f'HandTip{side}'] = arm_at(tip - 0.01 * k)

        def leg_at(z):
            return centre(slab(lambda v: abs(v.z - z) < 0.015 * k and sx * v.x > 0.0))

        below = leg_at(0.24 * H)                   # under the join between the thighs
        J[f'UpperLeg{side}'] = Vector((below.x, below.y, 0.53 * H))
        J[f'LowerLeg{side}'] = leg_at(0.285 * H)
        ankle = leg_at(0.06 * H)
        J[f'Foot{side}'] = ankle
        toe = min(slab(lambda v: v.z < 0.05 * H and sx * v.x > 0), key=lambda v: v.y)   # -y is the front
        J[f'Toe{side}'] = Vector((ankle.x, toe.y + 0.03 * k, 0.03 * k))

    def spine_at(z):
        s = slab(lambda v: abs(v.z - z) < 0.015 * k and abs(v.x) < torso_w * 0.6)
        return Vector((0.0, (min(v.y for v in s) + max(v.y for v in s)) / 2, z))

    neck_z = arm_z + 0.05 * k
    while neck_z < 0.95 * H and half_width(neck_z) > 0.13 * k:
        neck_z += 0.005 * k
    hips_z = 0.53 * H
    J['Hips'] = spine_at(hips_z)
    J['Chest'] = spine_at(armpit - 0.02 * k)
    J['Spine'] = spine_at((hips_z + J['Chest'].z) / 2)
    J['Neck'] = spine_at(neck_z)
    J['Head'] = spine_at(neck_z + 0.07 * k)
    J['HeadTop'] = Vector((0.0, J['Head'].y, max(zs)))
    for n in ORDER:
        v = J[n]
        print(f'  {n:<10} {v.x:6.3f} {v.y:6.3f} {v.z:6.3f}')
    return J


PARENT = {'Spine': 'Hips', 'Chest': 'Spine', 'Neck': 'Chest', 'Head': 'Neck', 'HeadTop': 'Head'}
CHILD = {'Hips': 'Spine', 'Spine': 'Chest', 'Chest': 'Neck', 'Neck': 'Head', 'Head': 'HeadTop'}
for _s in 'LR':
    PARENT.update({f'Shoulder{_s}': 'Chest', f'UpperArm{_s}': f'Shoulder{_s}', f'ForeArm{_s}': f'UpperArm{_s}',
                   f'Hand{_s}': f'ForeArm{_s}', f'HandTip{_s}': f'Hand{_s}', f'UpperLeg{_s}': 'Hips',
                   f'LowerLeg{_s}': f'UpperLeg{_s}', f'Foot{_s}': f'LowerLeg{_s}', f'Toe{_s}': f'Foot{_s}'})
    CHILD.update({f'Shoulder{_s}': f'UpperArm{_s}', f'UpperArm{_s}': f'ForeArm{_s}', f'ForeArm{_s}': f'Hand{_s}',
                  f'Hand{_s}': f'HandTip{_s}', f'UpperLeg{_s}': f'LowerLeg{_s}', f'LowerLeg{_s}': f'Foot{_s}',
                  f'Foot{_s}': f'Toe{_s}'})
ORDER = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'HeadTop'] + [
    f'{b}{s}' for s in 'LR' for b in ('Shoulder', 'UpperArm', 'ForeArm', 'Hand', 'HandTip')] + [
    f'{b}{s}' for s in 'LR' for b in ('UpperLeg', 'LowerLeg', 'Foot', 'Toe')]
ENDS = ('HeadTop', 'HandTipL', 'HandTipR', 'ToeL', 'ToeR')


def build(body, J):
    """The skeleton, skinned with automatic weights, at most 4 joints a point."""
    rig = bpy.data.objects.new('Skeleton', bpy.data.armatures.new('Skeleton'))
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for n in ORDER:
        b = rig.data.edit_bones.new(n)
        b.head = J[n]
        b.tail = J[CHILD[n]] if n in CHILD else J[n] + (J[n] - J[PARENT[n]]).normalized() * 0.04
        if (b.tail - b.head).length < 1e-3:
            b.tail = b.head + Vector((0, 0, 0.03))
        eb[n] = b
    for n, p in PARENT.items():
        eb[n].parent = eb[p]
        eb[n].use_connect = False
    for n in ENDS:
        eb[n].use_deform = False
    bpy.ops.armature.select_all(action='SELECT')
    bpy.ops.armature.calculate_roll(type='GLOBAL_POS_Y')
    bpy.ops.object.mode_set(mode='OBJECT')

    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    bare = sum(1 for v in body.data.vertices if not v.groups)
    n = len(body.data.vertices)
    print(f'skinned: {n - bare} of {n} points, at most {max(len(v.groups) for v in body.data.vertices)} joints each')
    if bare > 0.01 * n:
        fail(f'{bare} points have no joint: the automatic weights failed (a mesh with holes or loose parts?)')
    return rig


def test_move(rig):
    """3 s at 24 fps: arms down, elbows bent as at a winch, a knee bend, back up. Bends given in body directions
    (Blender: x to the figure's left, -y forward, z up) and turned into each bone's own frame."""
    sc = bpy.context.scene
    sc.render.fps = 24
    sc.frame_start, sc.frame_end = 1, 72
    X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    work = {'Spine': (X, 10)}
    for s, sx in (('L', 1), ('R', -1)):
        work.update({f'UpperArm{s}': (Y, 70 * sx), f'ForeArm{s}': (Z, -90 * sx), f'Hand{s}': (Z, -15 * sx),
                     f'UpperLeg{s}': (X, -45), f'LowerLeg{s}': (X, 80), f'Foot{s}': (X, -35)})
    for b in rig.pose.bones:
        b.rotation_mode = 'QUATERNION'
    for frame, pose in ((1, {}), (30, work), (42, work), (72, {})):
        for b in rig.pose.bones:
            q = Quaternion()
            if b.name in pose:
                axis, deg = pose[b.name]
                r = b.bone.matrix_local.to_quaternion()
                q = r.inverted() @ Quaternion(axis, math.radians(deg)) @ r
            b.rotation_quaternion = q
            b.keyframe_insert('rotation_quaternion', frame=frame)


def paint(body, texture):
    """A new picture for the figure's texture, or its vertex colours made linear and wired in for the GLB."""
    if texture:
        img = bpy.data.images.load(texture)
        found = 0
        for slot in body.material_slots:
            for n in slot.material.node_tree.nodes:
                if n.type == 'TEX_IMAGE':
                    n.image = img
                    found += 1
        if not found:
            fail('--texture given, but the figure has no textured material to put it in')
        print(f'texture: {texture} ({img.size[0]} x {img.size[1]})')
        return
    if not body.data.color_attributes:
        return
    # Colours stored as screen (sRGB) values come out washed out in viewers, which read them as linear.
    col = body.data.color_attributes[0]
    vals = [0.0] * (len(col.data) * 4)
    col.data.foreach_get('color', vals)
    lin = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4  # noqa: E731
    col.data.foreach_set('color', [lin(v) if i % 4 != 3 else v for i, v in enumerate(vals)])
    for slot in body.material_slots:
        nt = slot.material.node_tree
        bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        vc = nt.nodes.new('ShaderNodeVertexColor')
        vc.layer_name = col.name
        nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
    print('vertex colours made linear (Apple viewers may not show them; a texture is safer)')


def main():
    a = parse_args()
    body = load(a.figure)
    rig = build(body, measure(body))
    if not a.no_move:
        test_move(rig)
    paint(body, a.texture)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=a.out + '.glb', export_format='GLB', export_animations=not a.no_move,
                              export_skins=True, export_vertex_color='ACTIVE', export_yup=True)
    bpy.ops.wm.usd_export(filepath=a.out + '.usdz', export_animation=not a.no_move, export_armatures=True,
                          only_deform_bones=True, convert_orientation=True,
                          export_global_forward_selection='NEGATIVE_Z', export_global_up_selection='Y')
    for ext in ('.usdz', '.glb'):
        print(f'{a.out}{ext}: {os.path.getsize(a.out + ext) / 1024:.0f} KB')


main()
