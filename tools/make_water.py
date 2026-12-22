#!/usr/bin/env python3
"""The Vision Pro app's water (docs/visionos.md): the 3D page's close water (static/js/sea3d.js) as a RealityKit
shader graph, written as a Swift string, and the same maths as GLSL to look at in a browser.

    python3 tools/make_water.py > visionos/TyponReplay/WaterGraph.swift
    python3 tools/make_water.py --glsl > water.glsl

RealityKit takes no hand-written fragment shader on visionOS, only a graph of MaterialX nodes; it lights the result
itself (mirror, sun). So this gives colour, normal and roughness. Every node name is a standard MaterialX one but
the surface. tests: with the MaterialX package installed, --check looks each up in the official library.
"""
import sys

USD = {"float": "float", "vector2": "float2", "vector3": "float3", "vector4": "float4", "color3": "color3f"}
GL = {"float": "float", "vector2": "vec2", "vector3": "vec3", "vector4": "vec4", "color3": "vec3"}
nodes, glsl = [], []
SOFT = set()            # the picture nodes that read the soft patches


class V:
    def __init__(self, t, path, gl):
        self.t, self.path, self.gl = t, path, gl


def lit(t, v):
    v = v if isinstance(v, tuple) else (v,)
    s = ", ".join("%g" % x for x in v)
    return s if len(v) == 1 else "(%s)" % s


def gl_of(t, v):
    if isinstance(v, V):
        return v.gl
    v = v if isinstance(v, tuple) else (v,)
    return ("%s(%s)" % (GL[t], ", ".join(repr(float(x)) for x in v))) if len(v) > 1 else repr(float(v[0]))


def node(nd, t, gl, out="out", **ins):
    """ins: name=(type, value or V); gl: its GLSL with {name}s"""
    n = "n%d" % len(nodes)
    nodes.append((n, nd, t, out, ins))
    glsl.append("%s %s = %s;" % (GL[t], n, gl.format(**{k: gl_of(a, b) for k, (a, b) in ins.items()})))
    return V(t, "%s.outputs:%s" % (n, out), n)


PARAMS = [("offset", "vector2", (0, 0)), ("wind", "vector2", (0, -1)), ("gustShift", "vector2", (0, 0)), ("shiftA", "vector2", (0, 0)),
          ("shiftB", "vector2", (0, 0)), ("shiftC", "vector2", (0, 0)), ("shiftFoam", "vector2", (0, 0)),
          ("uvScale", "vector2", (1, 1)), ("ripple", "float", 0.05), ("chop", "float", 0.08), ("foam", "float", 0.2), ("far", "float", 0)]
P = {n: V(t, "inputs:" + n, "u_" + n) for n, t, _ in PARAMS}
f = lambda op, a, b: node("ND_%s_float" % op, "float", "({in1} %s {in2})" % {"add": "+", "subtract": "-", "multiply": "*"}[op], in1=("float", a), in2=("float", b))
add, sub, mul = (lambda a, b: f("add", a, b)), (lambda a, b: f("subtract", a, b)), (lambda a, b: f("multiply", a, b))
mx = lambda a, b: node("ND_max_float", "float", "max({in1}, {in2})", in1=("float", a), in2=("float", b))
v2 = lambda op, a, b: node("ND_%s_vector2" % op, "vector2", "({in1} %s {in2})" % {"add": "+", "subtract": "-", "multiply": "*"}[op], in1=("vector2", a), in2=("vector2", b))
dot = lambda a, b: node("ND_dotproduct_vector2", "float", "dot({in1}, {in2})", in1=("vector2", a), in2=("vector2", b))
xy = lambda a, b: node("ND_combine2_vector2", "vector2", "vec2({in1}, {in2})", in1=("float", a), in2=("float", b))
step = lambda lo, hi, x: node("ND_smoothstep_float", "float", "smoothstep({low}, {high}, {in})", **{"in": ("float", x), "low": ("float", lo), "high": ("float", hi)})
mix = lambda t, bg, fg, k: node("ND_mix_" + t, t, "mix({bg}, {fg}, {mix})", fg=(t, fg), bg=(t, bg), mix=("float", k))


def parts(v, n):
    k = {2: "ND_separate2_vector2", 4: "ND_separate4_vector4"}[n]
    src = node(k, "float", "{in}.x", "outx", **{"in": (v.t, v)})
    base = nodes[-1][0]
    nodes[-1] = nodes[-1][:3] + (["outx", "outy", "outz", "outw"][:n],) + nodes[-1][4:]
    return [V("float", "%s.outputs:out%s" % (base, c), "%s.%s" % (v.gl, c)) for c in "xyzw"[:n]]


def noise(at, metres):
    """the page's noise tile (seaNoise), one every `metres`: slope x, slope z, lace"""
    uv = v2("multiply", at, (1 / metres, 1 / metres))
    return parts(node("ND_image_vector4", "vector4", "texture2D(u_noise, {texcoord})", texcoord=("vector2", uv)), 4)


def soft(at, metres):
    """the same tile's soft patches, in a picture of their own (an app's picture has no fourth channel to spare)"""
    SOFT.add("n%d" % (len(nodes) + 1))
    uv = v2("multiply", at, (1 / metres, 1 / metres))
    return parts(node("ND_image_vector4", "vector4", "texture2D(u_soft, {texcoord})", texcoord=("vector2", uv)), 4)[0]


def water():
    uv0 = node("ND_texcoord_vector2", "vector2", "v_uv0", index=("integer", 0))
    uv1 = node("ND_texcoord_vector2", "vector2", "v_uv1", index=("integer", 1))
    here = v2("multiply", uv0, P["uvScale"])                       # metres from Typon (the disc), or across the plane
    p = v2("add", here, P["offset"])                               # the sea's own metres
    r = node("ND_magnitude_vector2", "float", "length({in})", **{"in": ("vector2", here)})
    far = mx(P["far"], step(25, 220, r))
    crestfoam, crest = parts(uv1, 2)
    gust = step(0.35, 0.75, soft(v2("subtract", p, P["gustShift"]), 520))
    turn = lambda c, s: xy(dot(p, (c, s)), dot(p, (-s, c)))        # the same tile turned, so the sizes never line up
    a, b = noise(v2("subtract", p, P["shiftA"]), 11), noise(v2("subtract", turn(0.8, 0.6), P["shiftB"]), 4.3)
    c, d = noise(v2("add", turn(0.5, -0.866), P["shiftC"]), 1.3), noise(turn(0.94, 0.34), 41)
    k = mul(P["ripple"], add(0.65, mul(0.7, gust)))
    def slope(i):
        fine = add(add(sub(a[i], 0.5), sub(b[i], 0.5)), mul(sub(c[i], 0.5), 1.1))
        return add(mul(mul(fine, 3.464), k), mul(mul(sub(d[i], 0.5), 6), P["chop"]))
    n = node("ND_normalize_vector3", "vector3", "normalize({in})", **{"in": ("vector3", node(
        "ND_combine3_vector3", "vector3", "vec3({in1}, {in2}, {in3})", in1=("float", mul(slope(0), -1)), in2=("float", mul(slope(1), -1)), in3=("float", 1)))})
    # foam: on the crests (worked out per point by the app), and old streaks lying along the wind, both broken into lace
    q = v2("subtract", p, P["shiftFoam"])
    wx, wz = parts(P["wind"], 2)
    qx, qz = parts(q, 2)
    al, ac = dot(q, P["wind"]), sub(mul(qz, wx), mul(qx, wz))
    streak = step(0.52, 0.72, soft(xy(mul(al, 0.3), mul(ac, 2.3)), 37))
    patch = step(0.45, 0.7, soft(xy(ac, al), 67))
    foam = mx(crestfoam, mul(mul(streak, patch), P["foam"]))
    lace = add(mul(noise(q, 6)[2], 0.6), mul(noise(xy(qz, qx), 2.3)[2], 0.4))
    holes = step(sub(0.95, foam), sub(1.25, foam), add(lace, 0.25))
    foam = mul(foam, mix("float", holes, 0.55, step(30, 120, r)))
    lin = lambda *c: tuple(round(v ** 2.2, 4) for v in c)
    body = mix("color3", lin(0.115, 0.24, 0.235), lin(0.145, 0.295, 0.27), crest)   # the Bay's grey-green, greener through a crest
    colour = mix("color3", body, (0.75, 0.78, 0.8), foam)
    rough = mix("float", add(add(0.05, mul(k, 0.6)), mul(far, 0.2)), 0.75, foam)
    return colour, n, rough


colour, normal, rough = water()


def usda():
    o = ['#usda 1.0', '(', '    defaultPrim = "Root"', '    metersPerUnit = 1', '    upAxis = "Y"', ')', 'def Xform "Root"', '{', '    def Material "Water"', '    {']
    for n, t, v in PARAMS:
        o.append("        %s inputs:%s = %s" % (USD[t], n, lit(t, v)))
    o += ["        asset inputs:noise", "        asset inputs:soft"]
    o.append("        token outputs:mtlx:surface.connect = </Root/Water/Surface.outputs:out>")
    def ref(t, name, v):
        ty = {"integer": "int"}.get(t) or USD[t]
        if isinstance(v, V):
            tgt = "/Root/Water." + v.path if v.path.startswith("inputs:") else "/Root/Water/" + v.path
            return "            %s inputs:%s.connect = <%s>" % (ty, name, tgt)
        return "            %s inputs:%s = %s" % (ty, name, lit(t, v))
    for n, nd, t, out, ins in nodes:
        o += ['        def Shader "%s"' % n, '        {', '            uniform token info:id = "%s"' % nd]
        o += [ref(a, k, b) for k, (a, b) in ins.items()]
        if nd == "ND_image_vector4":
            o += ['            asset inputs:file.connect = </Root/Water.inputs:%s>' % ("soft" if n in SOFT else "noise"), '            string inputs:uaddressmode = "periodic"', '            string inputs:vaddressmode = "periodic"']
        o += ["            %s outputs:%s" % (USD[t], x) for x in (out if isinstance(out, list) else [out])] + ['        }']
    o += ['        def Shader "Surface"', '        {', '            uniform token info:id = "ND_realitykit_pbr_surfaceshader"',
          ref("color3", "baseColor", colour), ref("vector3", "normal", normal), ref("float", "roughness", rough),
          ref("float", "metallic", 0), ref("float", "specular", 0.5), '            token outputs:out', '        }', '    }', '}']
    return "\n".join(o) + "\n"


def check():
    import MaterialX as X
    d = X.createDocument(); X.loadLibraries(X.getDefaultDataLibraryFolders(), X.getDefaultDataSearchPath(), d)
    for n, nd, t, out, ins in nodes:
        x = d.getNodeDef(nd); assert x is not None, nd
        have = {i.getName(): i.getType() for i in x.getActiveInputs()}
        for k, (a, b) in ins.items():
            assert have.get(k) == a, (nd, k, a, have)
            assert not isinstance(b, V) or b.t == a, (nd, k, b.t)
        outs = {i.getName() for i in x.getActiveOutputs()}
        assert set(out if isinstance(out, list) else [out]) <= outs, (nd, out, outs)
    print(len(nodes), "nodes, all in MaterialX", X.getVersionString())


if "--check" in sys.argv:
    check()
elif "--glsl" in sys.argv:
    print("\n".join(glsl) + "\nvec3 waterColour = %s, waterNormal = %s; float waterRough = %s;" % (colour.gl, normal.gl, rough.gl))
elif "--usda" in sys.argv:
    print(usda(), end="")
else:
    print('// Written by tools/make_water.py: change it there, not here.\n/// The water as a RealityKit shader graph (material /Root/Water), the 3D page\'s close water (static/js/sea3d.js).\nlet waterGraph = """\n%s"""' % usda())
