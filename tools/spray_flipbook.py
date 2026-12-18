"""A puff of bow spray as a flipbook, for the 3D replay's spray (sea3d.js makeWake): 64 frames of one
burst, droplets flung up and out inside a lumpy mist that swells and thins, rendered in Blender with Cycles
and packed 8 x 8 into one RGBA image, frame 0 at the top left, read across.

    blender -b --python-exit-code 1 -P tools/spray_flipbook.py -- [--out DIR] [--size 128] [--samples 64] [--seed 1]

(or with the bpy module: python tools/spray_flipbook.py -- ...). Writes DIR/spray_atlas.png and
DIR/spray_preview.png (a few frames large, to judge it). DIR defaults to ~/Documents/typon-photos/renders/spray,
outside the repo: look at it first; the page uses static/textures/spray_atlas.png, so copy it there to use it.

The puff is drawn side on, centred, about 3 units across, white with straight alpha; the page tints and fades
it. Cycles uses the GPU when it finds one (Metal on a Mac), else the CPU (a few minutes at the defaults).
"""
import argparse
import math
import os
import sys

import bpy
import numpy as np

N, GRID = 64, 8                                   # frames, and frames a side in the atlas


def args():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument('--out', default=os.path.expanduser('~/Documents/typon-photos/renders/spray'))
    p.add_argument('--size', type=int, default=128, help='pixels a frame')
    p.add_argument('--samples', type=int, default=64)
    p.add_argument('--seed', type=int, default=1)
    return p.parse_args(a)


def gpu():
    """Cycles on the GPU if there is one: Metal on a Mac, else OptiX or CUDA; False for the CPU."""
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
    except KeyError:
        return False
    for kind in ('METAL', 'OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
        except (TypeError, ValueError):
            continue
        devs = [d for d in prefs.devices if d.type == kind]
        if devs:
            for d in devs:
                d.use = True
            return True
    return False


def material(name, build):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    build(nt, out)
    return m


def scene(o):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'GPU' if gpu() else 'CPU'
    sc.cycles.samples = o.samples
    sc.cycles.seed = o.seed
    sc.cycles.use_denoising = True
    sc.render.resolution_x = sc.render.resolution_y = o.size
    sc.render.film_transparent = True
    sc.render.use_motion_blur = True                 # droplets streak, as spray does in a photo
    sc.render.motion_blur_shutter = 0.6
    sc.view_settings.view_transform = 'Standard'     # white stays white
    sc.frame_start, sc.frame_end = 1, N
    sc.render.fps = 30
    sc.gravity = (0, 0, -6.0)                        # less than g: the frames span about 2 s, slowed for a 1 s life

    w = bpy.data.worlds.new('sky'); sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.75, 0.82, 0.9, 1)   # an overcast sky's light from all round
    bg.inputs['Strength'].default_value = 1.2
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(50), math.radians(-20), math.radians(30))
    sc.collection.objects.link(sun)

    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 3.0
    cam.location = (0, -10, 0)
    cam.rotation_euler = (math.radians(90), 0, 0)    # looking along +y, z up
    sc.collection.objects.link(cam)
    sc.camera = cam
    return sc


def droplets(sc, o):
    """A burst of drops from a small source below centre, up and out, slowed by the air, falling back."""
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.12, location=(0, 0, -0.9))
    src = bpy.context.object
    src.name = 'source'
    src.hide_render = True
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1, location=(0, 0, -50))
    drop = bpy.context.object
    drop.name = 'drop'
    drop.data.materials.append(material('water', lambda nt, out: nt.links.new(
        nt.nodes.new('ShaderNodeBsdfPrincipled').outputs[0], out.inputs[0])))
    p = drop.data.materials[0].node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (0.95, 0.97, 1.0, 1)
    p.inputs['Roughness'].default_value = 0.25
    p.inputs['Emission Color'].default_value = (1, 1, 1, 1)
    p.inputs['Emission Strength'].default_value = 0.6     # drops catch the light from everywhere, and must read in the mist

    ps = src.modifiers.new('spray', 'PARTICLE_SYSTEM').particle_system
    s = ps.settings
    s.count = 1400
    s.frame_start, s.frame_end = 1, 5
    s.lifetime = N
    s.emit_from = 'VERT'
    s.use_emit_random = True
    s.normal_factor = 0.0
    s.object_align_factor = (0.0, 0.0, 3.4)          # mostly up
    s.factor_random = 2.2                            # and out, every way
    s.drag_factor = 0.6
    s.render_type = 'OBJECT'
    s.instance_object = drop
    s.particle_size = 0.045                         # a few px in a 128 px frame: a drop smaller vanishes
    s.size_random = 0.8
    ps.seed = o.seed
    return src


def mist(sc):
    """A lumpy cloud that swells and thins: a volume in a sphere, its density from noise, keyframed."""
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=1, location=(0, 0, -0.35))
    m = bpy.context.object
    m.name = 'mist'

    def build(nt, out):
        vol = nt.nodes.new('ShaderNodeVolumePrincipled')
        vol.inputs['Color'].default_value = (0.96, 0.97, 1.0, 1)
        vol.inputs['Anisotropy'].default_value = 0.3
        noise = nt.nodes.new('ShaderNodeTexNoise')
        noise.noise_dimensions = '4D'; noise.name = 'noise'   # its 4th dimension keyed below: the lumps billow
        noise.inputs['Scale'].default_value = 3.2
        noise.inputs['Detail'].default_value = 6
        tc = nt.nodes.new('ShaderNodeTexCoord')
        nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
        ramp = nt.nodes.new('ShaderNodeValToRGB')           # lumps, with gaps between them
        ramp.color_ramp.elements[0].position = 0.5
        ramp.color_ramp.elements[1].position = 0.72
        grad = nt.nodes.new('ShaderNodeTexGradient')          # thinning to the sphere's edge
        grad.gradient_type = 'SPHERICAL'
        nt.links.new(tc.outputs['Object'], grad.inputs['Vector'])
        mul = nt.nodes.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'
        nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
        nt.links.new(ramp.outputs['Color'], mul.inputs[0])
        nt.links.new(grad.outputs['Fac'], mul.inputs[1])
        dens = nt.nodes.new('ShaderNodeMath'); dens.operation = 'MULTIPLY'; dens.name = 'density'
        nt.links.new(mul.outputs[0], dens.inputs[0])
        dens.inputs[1].default_value = 8.0
        nt.links.new(dens.outputs[0], vol.inputs['Density'])
        nt.links.new(vol.outputs[0], out.inputs['Volume'])

    mat = material('mist', build)
    m.data.materials.append(mat)
    d = mat.node_tree.nodes['density'].inputs[1]
    w = mat.node_tree.nodes['noise'].inputs['W']
    w.default_value = 0.0; w.keyframe_insert('default_value', frame=1)
    w.default_value = 1.6; w.keyframe_insert('default_value', frame=N)
    # a ragged plume, wider than high, thrown up and out, not a ball
    # (inside the frame's 1.5 half-width to the last: a plume cut at the cell's edge shows as a hard line)
    for f, scale, z, dens in ((1, 0.25, -0.8, 7), (8, 0.65, -0.45, 6), (24, 1.0, -0.2, 3.5), (44, 1.15, -0.05, 1.5), (N, 1.2, 0.0, 0.0)):
        m.scale = (scale * 1.1, scale * 0.9, scale * 0.75)
        m.location.z = z
        m.keyframe_insert('scale', frame=f)
        m.keyframe_insert('location', frame=f)
        d.default_value = dens
        d.keyframe_insert('default_value', frame=f)
    return m


def render(sc, o):
    os.makedirs(o.out, exist_ok=True)
    tmp = os.path.join(o.out, '_frame.png')
    S = o.size
    atlas = np.zeros((GRID * S, GRID * S, 4), np.float32)
    for i in range(N):
        sc.frame_set(i + 1)
        sc.render.filepath = tmp
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(tmp, check_existing=False)
        px = np.array(img.pixels[:], np.float32).reshape(S, S, 4)[::-1]   # Blender's rows run bottom up
        bpy.data.images.remove(img)
        r, c = divmod(i, GRID)
        atlas[r * S:(r + 1) * S, c * S:(c + 1) * S] = px
        print(f'frame {i + 1}/{N}', flush=True)
    os.remove(tmp)
    save(atlas, os.path.join(o.out, 'spray_atlas.png'))
    pick = [2, 8, 16, 28, 44]                                           # a preview of a few frames, on sea blue
    prev = np.zeros((S, S * len(pick), 4), np.float32)
    for k, i in enumerate(pick):
        r, c = divmod(i, GRID)
        f = atlas[r * S:(r + 1) * S, c * S:(c + 1) * S]
        a = f[..., 3:4]
        prev[:, k * S:(k + 1) * S, :3] = f[..., :3] * a + np.array([0.2, 0.35, 0.42]) * (1 - a)
        prev[:, k * S:(k + 1) * S, 3] = 1
    save(prev, os.path.join(o.out, 'spray_preview.png'))
    print('wrote', os.path.join(o.out, 'spray_atlas.png'))


def save(arr, path):
    h, w = arr.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    img.pixels[:] = arr[::-1].ravel()
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


if __name__ == '__main__':
    o = args()
    repo = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    if os.path.realpath(o.out).startswith(repo + os.sep):
        sys.exit('--out is inside the repo: render outside it, look, then copy spray_atlas.png to static/textures/')
    sc = scene(o)
    droplets(sc, o)
    mist(sc)
    render(sc, o)
