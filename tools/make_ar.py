#!/usr/bin/env python3
"""AR race dioramas: one static/races/ar/<race>.usdz per race, for AR Quick Look on iPhone, iPad and
Vision Pro. A chart base about 80 cm across with every boat's track coloured by % of ORC, and the boats
sailing the race in two minutes: slow motion through the start, the roundings and the finish.

Everything about the boats comes from tools/export_ar.mjs, which runs the 3D replay's own code
(static/js/sailboat3d.js, race-tracks.js). This file only draws the base and writes USD. Ported from
the BOE flight tracker's scripts/make_ar.py.

  node tools/export_ar.mjs > ar.json && python3 tools/make_ar.py ar.json static/races/ar
  --no-map: flat water instead of the OpenStreetMap chart; --no-relief: a flat board. For testing only.
Needs: pip install usd-core pillow. Built by .github/workflows/ar.yml.
"""
import base64, hashlib, io, json, math, os, random, shutil, struct, sys, tempfile, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFont
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdUtils, Vt

BASE_M = 0.8          # longer side of the chart base, metres
BOAT_M = 0.02         # length of a model boat (true scale would be ~1-2 mm); its mast is about 3 cm
TOWER_M = 0.055       # the Golden Gate Bridge's towers stand about this tall on every board, about twice the masts.
                      # Enlarging it as much as the boats (towers 11 masts tall) made a tall, narrow wall that
                      # hid the board in AR; a compromise reads better


def bridge_vex(real):
    """How much the bridge is enlarged on a board `real` metres across: (height, width). Never its length,
    which must span the Gate. True size its towers would be 1-4 cm."""
    h = min(6.0, max(1.0, TOWER_M / (227 * BASE_M / real)))
    return h, min(h, 2.0)
WIND_N = 16           # wind arrows drifting through the air around Typon
WIND_R = 0.045        # half the side of the square of air they drift through, board metres
WIND_Y = (0.004, 0.03)   # their heights: just above the water to above the masthead
WIND_CLEAR = 0.013    # they shrink away near the boat, so they never hide it
MAX_ZOOM = 15         # OpenStreetMap zoom cap: a race area is then ~7x7 tiles
RELIEF_N = 180        # terrain grid points along the board's longer side
RELIEF_PHOTO = 320    # and on the Vision app's board, which you stand on at true size
DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png"   # AWS Terrain Tiles, as the 3D page
WATER = (170, 211, 223)
PHOTO = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/%d/%d/%d"   # zoom, y, x: the 3D page's photos (public domain)
PHOTO_WATER = (0x5d, 0x7f, 0x95)   # the 3D page's, beside photos (replay3d.html)
SHORE_M = 0.6         # land higher than this is photo, the rest the chart
DEG = math.pi / 180
_tiles = {}


def merc(lat, lon):
    return (lon + 180) / 360, (1 - math.log(math.tan(lat * DEG) + 1 / math.cos(lat * DEG)) / math.pi) / 2


def chart(x0, y0, x1, y1, offline):
    """OpenStreetMap tiles covering the mercator box, stitched and cropped. Fails loudly: a diorama
    without its chart is not shipped."""
    z = max(1, min(MAX_ZOOM, int(math.log2(3072 / (max(x1 - x0, y1 - y0) * 256)))))
    n = 2 ** z
    tx0, ty0, tx1, ty1 = int(x0 * n), int(y0 * n), int(x1 * n), int(y1 * n)
    img = Image.new("RGB", ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256), WATER)
    if not offline:
        for tx in range(tx0, tx1 + 1):
            for ty in range(ty0, ty1 + 1):
                k = (z, tx, ty)
                if k not in _tiles:
                    req = urllib.request.Request("https://tile.openstreetmap.org/%d/%d/%d.png" % k,
                                                 headers={"User-Agent": "race-diorama-maker/1.0"})
                    with urllib.request.urlopen(req, timeout=30) as r:
                        _tiles[k] = Image.open(io.BytesIO(r.read())).convert("RGB")
                img.paste(_tiles[k], ((tx - tx0) * 256, (ty - ty0) * 256))
    a = ((x0 * n - tx0) * 256, (y0 * n - ty0) * 256)
    b = ((x1 * n - tx0) * 256, (y1 * n - ty0) * 256)
    img = img.crop((int(a[0]), int(a[1]), int(b[0]), int(b[1])))
    return Image.blend(img, Image.new("RGB", img.size, (238, 242, 247)), 0.2), z


def paper(colour):
    """The chart's colour as chart() pales it."""
    return tuple(round(0.8 * w + 0.2 * l) for w, l in zip(colour, (238, 242, 247)))


def aerial(img, x0, y0, x1, y1, z):
    """The chart with its land replaced by the USGS's aerial photos and its water darkened to go with them, as on
    the 3D page; the chart's names on the water stay. Fails loudly, as chart()."""
    n, (W, H) = 2 ** z, img.size
    tx0, ty0, tx1, ty1 = int(x0 * n), int(y0 * n), int(x1 * n), int(y1 * n)
    todo = [(z, ty, tx) for tx in range(tx0, tx1 + 1) for ty in range(ty0, ty1 + 1) if ("photo", z, ty, tx) not in _tiles]
    def get(k):
        with urllib.request.urlopen(urllib.request.Request(PHOTO % k, headers={"User-Agent": "race-diorama-maker/1.0"}), timeout=30) as r:
            return k, Image.open(io.BytesIO(r.read())).convert("RGB")
    with ThreadPoolExecutor(6) as ex:
        for k, t in ex.map(get, todo):
            _tiles[("photo",) + k] = t
    big = Image.new("RGB", ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            big.paste(_tiles[("photo", z, ty, tx)], ((tx - tx0) * 256, (ty - ty0) * 256))
    a = (int((x0 * n - tx0) * 256), int((y0 * n - ty0) * 256))
    photo = ImageEnhance.Color(big.crop((a[0], a[1], a[0] + W, a[1] + H))).enhance(1.12)
    # the shore from the land's heights, on a grid half as fine as the picture
    w, h = W // 2, H // 2
    hm = heights(x0, y0, x1, y1, [x0 + (x1 - x0) * (i + 0.5) / w for i in range(w)], [y0 + (y1 - y0) * (j + 0.5) / h for j in range(h)], False)
    land = Image.new("L", (w, h)); land.putdata([255 if v > SHORE_M else 0 for row in hm for v in row])
    dark = [Image.new("L", (W, H), min(255, round(255 * p / c))) for p, c in zip(PHOTO_WATER, paper(WATER))]
    return Image.composite(photo, ImageChops.multiply(img, Image.merge("RGB", dark)), land.resize((W, H), Image.BILINEAR))


def heights(x0, y0, x1, y1, xs, ys, offline):
    """Land height in metres at mercator points (xs across, ys down), from the AWS terrarium tiles.
    Below sea level is 0: the tiles carry bathymetry, and the water is drawn flat. Fails loudly."""
    if offline:
        return [[0.0] * len(xs) for _ in ys]
    z = max(1, min(13, int(math.log2(1024 / (max(x1 - x0, y1 - y0) * 256)))))
    n = 2 ** z
    tx0, ty0, tx1, ty1 = int(x0 * n), int(y0 * n), int(x1 * n), int(y1 * n)
    W, H = (tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256
    img = Image.new("RGB", (W, H))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            k = ("dem", z, tx, ty)
            if k not in _tiles:
                req = urllib.request.Request(DEM % k[1:], headers={"User-Agent": "race-diorama-maker/1.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    _tiles[k] = Image.open(io.BytesIO(r.read())).convert("RGB")
            img.paste(_tiles[k], ((tx - tx0) * 256, (ty - ty0) * 256))
    px = img.load()
    def h(u, v):                                       # bilinear, in tile pixels
        u, v = min(max(u, 0), W - 1.001), min(max(v, 0), H - 1.001)
        i, j, fu, fv = int(u), int(v), u - int(u), v - int(v)
        e = lambda a, b: (lambda r, g, bb: r * 256 + g + bb / 256 - 32768)(*px[a, b])
        return max(0.0, (e(i, j) * (1 - fu) + e(i + 1, j) * fu) * (1 - fv) + (e(i, j + 1) * (1 - fu) + e(i + 1, j + 1) * fu) * fv)
    return [[h((x * n - tx0) * 256 - 0.5, (y * n - ty0) * 256 - 0.5) for x in xs] for y in ys]


def mesh(stage, path, points, normals, indices, mat, uvs=None):
    m = UsdGeom.Mesh.Define(stage, path)
    m.CreatePointsAttr(Vt.Vec3fArray([Gf.Vec3f(*p) for p in points]))
    m.CreateFaceVertexCountsAttr(Vt.IntArray([3] * (len(indices) // 3)))
    m.CreateFaceVertexIndicesAttr(Vt.IntArray(indices))
    if normals:
        m.CreateNormalsAttr(Vt.Vec3fArray([Gf.Vec3f(*v) for v in normals]))
        m.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
    m.CreateDoubleSidedAttr(True)
    if uvs:
        pv = UsdGeom.PrimvarsAPI(m).CreatePrimvar("st", Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.vertex)
        pv.Set(Vt.Vec2fArray([Gf.Vec2f(*u) for u in uvs]))
    UsdShade.MaterialBindingAPI.Apply(m.GetPrim()).Bind(mat)


def two_sided(pts, nrm, idx):
    """Every triangle again, facing the other way. AR Quick Look ignores USD's doubleSided and draws a
    surface from its front only, so a sail (one sheet, nothing behind it) vanished whenever you looked
    at its back: on the iPhone the boats had masts and booms and no sails at all (P46)."""
    n = len(pts)
    back = [i + n for k in range(0, len(idx), 3) for i in (idx[k], idx[k + 2], idx[k + 1])]
    return pts + pts, nrm + [(-a, -b, -c) for a, b, c in nrm], list(idx) + back


# Surface finishes, named by the model (sailboat3d.js, landmarks3d.js: material.userData.finish):
# UsdPreviewSurface roughness, metallic and clearcoat, which AR Quick Look lights with the room around it.
FINISH = {
    "gloss": dict(roughness=0.25, clearcoat=1.0, clearcoatRoughness=0.08),   # topside paint
    "metal": dict(roughness=0.3, metallic=1.0),                               # aluminium spars, rails
    "spar_worn": dict(roughness=0.65, metallic=0.55),                         # the boom: matte, worn anodising
    "cloth": dict(roughness=0.9),                                              # sails, kites
    "wood": dict(roughness=0.85),                                              # teak
    "matte": dict(roughness=0.9),                                              # antifouling, concrete
    "satin": dict(roughness=0.5),
    "stripe": dict(roughness=0.6),                                            # navy stripes, lettering
    "glass": dict(roughness=0.06),                                            # the rivals' windows
}


def material(stage, cache, color=None, texture=None, finish="satin", rough_texture=None, tint=None):
    """A UsdPreviewSurface: a flat colour, or a texture, with a finish. rough_texture, a greyscale image,
    sets the roughness point by point (the chart: a sheen on the water, matte land). tint ("#rrggbb"):
    the texture times that colour, and repeating (Typon's teak planks under their baked occlusion)."""
    key = (texture or color, finish, rough_texture, tint)
    if key in cache:
        return cache[key]
    path = "/Root/Looks/M%d" % len(cache)
    mat = UsdShade.Material.Define(stage, path)
    sh = UsdShade.Shader.Define(stage, path + "/PBR")
    sh.CreateIdAttr("UsdPreviewSurface")
    for k, v in {"roughness": 0.6, "metallic": 0.0, **FINISH[finish]}.items():
        sh.CreateInput(k, Sdf.ValueTypeNames.Float).Set(v)
    def tex(name, file, out, kind, raw=False):
        st = UsdShade.Shader.Define(stage, path + "/st" + name)
        st.CreateIdAttr("UsdPrimvarReader_float2")
        st.CreateInput("varname", Sdf.ValueTypeNames.String).Set("st")
        st.CreateOutput("result", Sdf.ValueTypeNames.Float2)
        tx = UsdShade.Shader.Define(stage, path + "/" + name)
        tx.CreateIdAttr("UsdUVTexture")
        tx.CreateInput("file", Sdf.ValueTypeNames.Asset).Set(file)
        tx.CreateInput("st", Sdf.ValueTypeNames.Float2).ConnectToSource(st.ConnectableAPI(), "result")
        if raw:
            tx.CreateInput("sourceColorSpace", Sdf.ValueTypeNames.Token).Set("raw")
        tx.CreateOutput(out, kind)
        return tx
    if texture:
        tx = tex("tex", texture, "rgb", Sdf.ValueTypeNames.Float3)
        if tint:
            tx.CreateInput("scale", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(*[int(tint[j:j + 2], 16) / 255 for j in (1, 3, 5)], 1))
            for w in ("wrapS", "wrapT"):
                tx.CreateInput(w, Sdf.ValueTypeNames.Token).Set("repeat")
        sh.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(tx.ConnectableAPI(), "rgb")
    else:
        rgb = tuple(int(color[j:j + 2], 16) / 255 for j in (1, 3, 5))
        sh.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*rgb))
    if rough_texture:
        tr = tex("rough", rough_texture, "r", Sdf.ValueTypeNames.Float, raw=True)
        sh.GetInput("roughness").ConnectToSource(tr.ConnectableAPI(), "r")
    sh.CreateOutput("surface", Sdf.ValueTypeNames.Token)
    mat.CreateSurfaceOutput().ConnectToSource(sh.ConnectableAPI(), "surface")
    cache[key] = mat
    return mat


def draw_base(race, x0, y0, x1, y1, offline, photo=False):
    img, z = chart(x0, y0, x1, y1, offline)
    if photo:
        img = aerial(img, x0, y0, x1, y1, z)
    W, H = img.size
    sx, sy = W / (x1 - x0), H / (y1 - y0)
    px = lambda lat, lon: ((merc(lat, lon)[0] - x0) * sx, (merc(lat, lon)[1] - y0) * sy)
    # tracks, drawn at 2x and scaled down so they are smooth; Typon's on top and wider
    S, lw = 2, max(2, W // 500)
    big = img.resize((W * S, H * S))
    d = ImageDraw.Draw(big)
    for own in (False, True):
        for seg in race["segments"]:
            if seg["own"] == own:
                d.line([(u * S, v * S) for u, v in (px(*p) for p in seg["pts"])], fill=tuple(seg["rgb"]),
                       width=lw * S * (2 if own else 1), joint="curve")
    img = big.resize((W, H), Image.LANCZOS)
    # the title block: a white strip along the board's south edge, so it never covers the water
    ascii_ = lambda t: t.replace("\u2013", "-").replace("\u2014", "-").encode("latin-1", "replace").decode("latin-1")
    fs = max(12, W // 110)
    font, bold = ImageFont.load_default(size=fs), ImageFont.load_default(size=int(fs * 1.25))
    sc = race["scale"]
    left = [(race["label"], bold), ("%s, %s" % (race["day"], race["span"]), font)]
    left += [("%s: %s" % (b["name"], b["colour"]), font) for b in race["boats"]]
    left += [("Track colour: %% of own ORC certificate, red <=%d%%, green >=%d%%" % (sc["red"], sc["green"]), font)]
    right = [("%d  %s, %s (slow motion)" % (n, h["label"], h["at"]), font) for n, h in enumerate(race["highlights"], 1)]
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - (y0 + y1)))))          # mid-board latitude
    real = max(x1 - x0, y1 - y0) * 40075016.686 * math.cos(lat * DEG)             # metres across the board
    right += [("Boats %dx true size, Golden Gate Bridge and hills height x%.1f." % (round(BOAT_M / 14.3 * real / BASE_M, -1), bridge_vex(real)[0]), font),
              ("Arrows round Typon: the true wind, pale blue in light air to red at 21+ kn.", font),
              ("Sails estimated from TWA and heel. Map (c) OpenStreetMap contributors%s." % ("; photos: USGS" if photo else ""), font)]
    lh = int(fs * 1.4)
    band = lh * max(len(left), len(right)) + fs * 2
    out = Image.new("RGB", (W, H + band), (255, 255, 255))
    out.paste(img, (0, 0))
    d = ImageDraw.Draw(out)
    r = int(fs * 0.9)
    for n, h in enumerate(race["highlights"], 1):            # numbered highlights on the track
        if h["pos"]:
            u, v = px(*h["pos"])
            d.ellipse((u - r, v - r, u + r, v + r), fill=(196, 80, 27), outline=(255, 255, 255), width=2)
            d.text((u, v), str(n), fill=(255, 255, 255), font=font, anchor="mm")
    col2 = max(W // 2, int(max(d.textlength(ascii_(t), font=f) for t, f in left)) + fs * 3)
    for x, lines in ((fs, left), (col2, right)):
        for n, (t, f) in enumerate(lines):
            d.text((x, H + fs + lh * n), ascii_(t), fill=(14, 31, 61), font=f)
    return out, z, band


def add_wind(stage, looks, path, wind, own, keys, data, P):
    """The true wind at Typon: small arrows drifting downwind through the air around her, as on the 3D
    page (static/js/wind3d.js), coloured by strength (its WIND_COLOURS, in steps here: Quick Look can't
    animate a colour, so each arrow carries one mesh per colour and shows one). Each grows in upwind and
    shrinks away downwind and near the boat, which is also how it can jump back upwind unseen."""
    root = UsdGeom.Xform.Define(stage, path)
    op_t, op_yaw, op_s = root.AddTranslateOp(), root.AddRotateYOp(opSuffix="wind"), root.AddScaleOp()
    # one arrow, 1 unit long, pointing along -z: flat (seen from above) and as an upright fin (from the side)
    w, hw, hl = 0.06, 0.18, 0.32
    flat = [(-w, 0, 0), (w, 0, 0), (w, 0, hl - 1), (-w, 0, hl - 1), (-hw, 0, hl - 1), (hw, 0, hl - 1), (0, 0, -1)]
    fi = [0, 2, 1, 0, 3, 2, 4, 6, 5]
    pts, nrm, idx = two_sided(flat + [(0, x, z) for x, _, z in flat], [(0, 1, 0)] * 7 + [(1, 0, 0)] * 7, fi + [i + 7 for i in fi])
    stops = data["windColours"]
    band = lambda tws: max(i for i, (k, _) in enumerate(stops) if k <= tws or i == 0)
    rnd = random.Random(7)                            # the same arrows every build
    arrows = []
    for a in range(WIND_N):
        x = UsdGeom.Xform.Define(stage, "%s/A%d" % (path, a))
        ar = dict(t=x.AddTranslateOp(UsdGeom.XformOp.PrecisionFloat), s=x.AddScaleOp(), u=rnd.uniform(-WIND_R, WIND_R), v=rnd.uniform(-WIND_R, WIND_R),
                  y=rnd.uniform(*WIND_Y), k=rnd.uniform(0.8, 1.2), bands=[])
        for b, (_, col) in enumerate(stops):
            bx = UsdGeom.Xform.Define(stage, "%s/A%d/C%d" % (path, a, b))
            ar["bands"].append(bx.AddScaleOp())
            mesh(stage, "%s/A%d/C%d/m" % (path, a, b), pts, nrm, idx, material(stage, looks, color=col))
        arrows.append(ar)
    tiny = Gf.Vec3f(1e-4)
    dt = data["step"] / data["fps"]
    prev_yaw, shown = None, None
    for k, f, wv in zip(keys, own, wind):
        if f is None or wv is None:
            op_s.Set(Gf.Vec3f(1e-6), k)
            continue
        op_s.Set(Gf.Vec3f(1), k)
        twd, tws = wv
        x, z = P(f[0], f[1])
        op_t.Set(Gf.Vec3d(x, 0, z), k)
        yaw = -(twd + 180)                            # local -z is downwind
        if prev_yaw is not None:
            while yaw - prev_yaw > 180: yaw -= 360
            while yaw - prev_yaw < -180: yaw += 360
        prev_yaw = yaw
        op_yaw.Set(yaw, k)
        b = band(tws)
        if b != shown:                                # switch colour sharply: hold the old one until just before
            for ar in arrows:
                for j, op in enumerate(ar["bands"]):
                    if shown is not None:
                        op.Set(Gf.Vec3f(1) if j == shown else tiny, k - 1)
                    op.Set(Gf.Vec3f(1) if j == b else tiny, k)
            shown = b
        speed, length = tws * 0.0012, 0.008 + tws * 0.0004   # board metres per second of animation; arrow length
        for ar in arrows:
            ar["u"] += speed * ar["k"] * dt
            if ar["u"] > WIND_R:
                ar["u"] -= 2 * WIND_R; ar["v"] = rnd.uniform(-WIND_R, WIND_R); ar["y"] = rnd.uniform(*WIND_Y)
            r = math.hypot(ar["u"], ar["v"])
            env = math.sin(math.pi * (ar["u"] + WIND_R) / (2 * WIND_R)) * min(1.0, max(0.0, (r - WIND_CLEAR) / (0.6 * WIND_CLEAR)))
            ar["t"].Set(Gf.Vec3f(ar["v"], ar["y"], -ar["u"]), k)
            ar["s"].Set(Gf.Vec3f(max(1e-4, length * ar["k"] * env)), k)


# export_ar.mjs: parts of their own for the Vision app, nested back where they belong here (part -> its parent part)
PEOPLE = {"helm": "crew", "trimFwd": "crew", "trimAft": "crew", "trimFwdArms": "trimFwd", "trimAftArms": "trimAft"}


def uvs_of(g, model):
    """A textured mesh's UVs for USD, whose st runs up the image: a .glb's image (vDown) has v running down it,
    the page's own (the sails, three.js flipY) up it already."""
    down = model["textures"][g["tex"]].get("vDown")
    return [(g["uv"][q], 1 - g["uv"][q + 1] if down else g["uv"][q + 1]) for q in range(0, len(g["uv"]), 2)]


def textured(stage, looks, model, g, key):
    """The material for a mesh that names one of the model's images (export_ar.mjs: model.textures), the image
    written beside the stage once, tinted by the mesh's colour (its key before the ~)."""
    t = model["textures"][g["tex"]]
    name = g["tex"] + (".png" if t.get("mime") == "image/png" else ".jpg")
    f = os.path.join(os.path.dirname(stage.GetRootLayer().realPath), name)
    if not os.path.exists(f):
        if "rgb" in t:                                # raw pixels (her sails, sailPixels in sailboat3d.js)
            Image.frombytes("RGB", tuple(t["size"]), base64.b64decode(t["rgb"])).save(f, quality=85)
        else:
            with open(f, "wb") as fh:
                fh.write(base64.b64decode(t["data"]))
    return material(stage, looks, texture=name, finish=g.get("finish", "wood"), tint=key.split("~")[0])


def add_boat(stage, looks, path, boat, model, frames, P, scale):
    """One boat: an Xform keyframed for position, heading, heel and visibility, holding the model's
    parts, of which the boom, jib, spinnaker and crew are keyframed too."""
    root = UsdGeom.Xform.Define(stage, path)
    op_t, op_yaw, op_roll, op_s = root.AddTranslateOp(), root.AddRotateYOp(opSuffix="yaw"), root.AddRotateZOp(opSuffix="heel"), root.AddScaleOp()
    color = {model["hullKey"]: boat["hull"], model["stripeKey"]: boat["stripe"], **dict(zip(model["kiteKeys"], boat["kite"])), model["markKey"]: boat["marks"]}
    ops = {}
    for name, part in model["parts"].items():
        if name in PEOPLE:                            # Typon's helm and trimmers ride in her crew group, mirrored with it
            up, chain = PEOPLE[name], [name]
            while up in PEOPLE: chain.insert(0, up); up = PEOPLE[up]
            c = model["parts"][PEOPLE[name]]["pivot"]
            x = UsdGeom.Xform.Define(stage, "%s/crew/%s" % (path, "/".join(chain)))
            x.AddTranslateOp().Set(Gf.Vec3d(*[a - b for a, b in zip(part["pivot"], c)]))
        else:
            x = UsdGeom.Xform.Define(stage, "%s/%s" % (path, name))
            x.AddTranslateOp().Set(Gf.Vec3d(*part["pivot"]))
        if name == "boom":
            ops["boom"] = x.AddRotateYOp()
            if model.get("boomMirror"): ops["boom_s"] = x.AddScaleOp()   # a rival's main, its belly to leeward
        if name == "jib": ops["jib"], ops["jib_s"] = x.AddOrientOp(), x.AddScaleOp()
        if name == "spin": ops["spin"], ops["spin_s"] = x.AddRotateYOp(), x.AddScaleOp()
        if name == "crew": ops["crew"] = x.AddScaleOp()   # mirrored to keep the crew to windward
        for i, (key, g) in enumerate(part["meshes"].items()):
            if (key == model["markKey"] or key in model.get("ownKeys", [])) and not boat["marks"]:
                continue                              # sail marks, and her kite's number and eagle, are Typon's alone
            pts = [tuple(g["pos"][j:j + 3]) for j in range(0, len(g["pos"]), 3)]
            nrm = [tuple(g["nrm"][j:j + 3]) for j in range(0, len(g["nrm"]), 3)]
            if g.get("tex") in model.get("textures", {}):   # Typon's teak planks (typon.glb) and worn sails, on their UVs
                st = uvs_of(g, model)
                mesh(stage, "%s/m%d" % (x.GetPath(), i), *two_sided(pts, nrm, g["idx"]), textured(stage, looks, model, g, key), uvs=st + st)
                continue
            mesh(stage, "%s/m%d" % (x.GetPath(), i), *two_sided(pts, nrm, g["idx"]), material(stage, looks, color=color.get(key, key), finish=g.get("finish", "satin")))
    # a rival's name on its main, white, as on the page: one copy that reads right with the boom to starboard,
    # one with it to port (the main is mirrored to leeward), each shown on its own tack
    names = []
    for j, meshes in enumerate(boat.get("mainName") or []):
        nx = UsdGeom.Xform.Define(stage, "%s/boom/name%d" % (path, j))
        names.append(nx.AddScaleOp())
        for i, (key, g) in enumerate(meshes.items()):
            pts = [tuple(g["pos"][q:q + 3]) for q in range(0, len(g["pos"]), 3)]
            nrm = [tuple(g["nrm"][q:q + 3]) for q in range(0, len(g["nrm"]), 3)]
            mesh(stage, "%s/boom/name%d/m%d" % (path, j, i), *two_sided(pts, nrm, g["idx"]), material(stage, looks, color=key, finish=g.get("finish", "cloth")))
    # a rival's crew, its own colours, mirrored to windward like Typon's
    if boat.get("crew"):
        cx = UsdGeom.Xform.Define(stage, "%s/crew" % path)
        ops["crew"] = cx.AddScaleOp()
        for i, (key, g) in enumerate(boat["crew"].items()):
            pts = [tuple(g["pos"][q:q + 3]) for q in range(0, len(g["pos"]), 3)]
            nrm = [tuple(g["nrm"][q:q + 3]) for q in range(0, len(g["nrm"]), 3)]
            mesh(stage, "%s/crew/m%d" % (path, i), *two_sided(pts, nrm, g["idx"]), material(stage, looks, color=key, finish=g.get("finish", "cloth")))
    ax = Gf.Vec3f(*model["parts"]["jib"]["axis"])
    tiny = Gf.Vec3f(1e-4, 1e-4, 1e-4)
    prev_yaw, last = None, None
    for k, f in frames:
        if f is None:                                 # not on the water now (outside its track or a gap)
            op_s.Set(Gf.Vec3f(1e-6), k)
            if last is None:
                continue
            f = last
        else:
            op_s.Set(Gf.Vec3f(scale), k)
        last = f
        lat, lon, hdg, heel, boom, jib, spin = f
        x, z = P(lat, lon)
        yaw = -hdg
        if prev_yaw is not None:                      # never spin the long way round
            while yaw - prev_yaw > 180: yaw -= 360
            while yaw - prev_yaw < -180: yaw += 360
        prev_yaw = yaw
        op_t.Set(Gf.Vec3d(x, 0, z), k)
        op_yaw.Set(yaw, k)
        op_roll.Set(-heel, k)
        ops["boom"].Set(boom, k)
        a = jib * DEG / 2
        ops["jib"].Set(Gf.Quatf(math.cos(a), ax * math.sin(a)), k)
        ops["jib_s"].Set(Gf.Vec3f(-1 if jib < 0 else 1, 1, 1) if spin is None else tiny, k)   # mirrored: the belly to leeward
        if "boom_s" in ops:
            ops["boom_s"].Set(Gf.Vec3f(-1 if boom < 0 else 1, 1, 1), k)
        for j, op in enumerate(names):
            op.Set(Gf.Vec3f(1, 1, 1) if (boom >= 0) == (j == 0) else tiny, k)
        side = 1 if (spin or 0) > 0 else -1
        # the J/105's asymmetric kite turns half its lead past 20 deg on its sprit (rival3d.js), mirrored by side
        turn = side * (abs(spin) - 20) * 0.5 if model.get("asymKite") and spin is not None else (spin or 0.0)
        ops["spin"].Set(turn, k)
        ops["spin_s"].Set(tiny if spin is None else Gf.Vec3f(side, 1, 1), k)
        if "crew" in ops:
            ops["crew"].Set(Gf.Vec3f(-1 if boom < 0 else 1, 1, 1), k)


def fix_zip_times(path):
    """Stamp every entry of a .usdz (a zip) with the same time (1 Jan 2000), in place, so a rebuild with
    nothing changed writes the very same bytes and git sees no change. USD's zip writer stamps the time of
    writing, which made every AR build commit all the dioramas again, ~100 MB of history each time. Only
    the 4 time bytes of each header change: the 64-byte alignment AR Quick Look needs is kept."""
    DOS = (0, (2000 - 1980) << 9 | 1 << 5 | 1)          # time 00:00:00, date 2000-01-01
    with open(path, "r+b") as f:
        data = bytearray(f.read())
        for sig, at in ((b"PK\x03\x04", 10), (b"PK\x01\x02", 12)):   # local headers, central directory
            i = data.find(sig)
            while i >= 0:
                struct.pack_into("<HH", data, i + at, *DOS)
                i = data.find(sig, i + 4)
        f.seek(0); f.write(data)


def build(data, race, out, offline=False, relief=True, boats=True):
    """One race's diorama as a .usdz. With boats=False the board alone (chart, relief, edge, bridge), for the
    Vision Pro app (tools/make_vision.py), which places the boats itself; returns how lat/lon maps onto it."""
    photo = not boats and not offline                 # the Vision app's board: aerial photos on the land
    frames_all = [f for b in race["boats"] for f in b["frames"] if f]
    xs, ys = zip(*[merc(f[0], f[1]) for f in frames_all] + [merc(*e) for e in data["bridge"]["ends"]])   # the bridge is always on the board
    pad = 0.1 * max(max(xs) - min(xs), max(ys) - min(ys))
    x0, x1, y0, y1 = min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad
    img, zoom, band = draw_base(race, x0, y0, x1, y1, offline, photo)
    work = tempfile.mkdtemp(prefix="diorama-")
    img.save(os.path.join(work, "chart.jpg"), quality=88)
    # roughness, point by point: the chart's water colour gets a soft sheen, everything else is matte
    sea = PHOTO_WATER if photo else paper(WATER)
    diff = ImageChops.difference(img, Image.new("RGB", img.size, sea)).convert("L")
    diff.point(lambda v: 80 if v < 14 else 230).save(os.path.join(work, "rough.png"), optimize=True)
    scale = BASE_M / max(x1 - x0, y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    P = lambda lat, lon: ((merc(lat, lon)[0] - cx) * scale, (merc(lat, lon)[1] - cy) * scale)   # x east, z south

    usdc = os.path.join(work, "diorama.usdc")
    stage = Usd.Stage.CreateNew(usdc)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)
    root = UsdGeom.Xform.Define(stage, "/Root")
    stage.SetDefaultPrim(root.GetPrim())
    end = data["seconds"] * data["fps"]
    stage.SetStartTimeCode(0); stage.SetEndTimeCode(end); stage.SetTimeCodesPerSecond(data["fps"])
    looks = {}
    hw, hh = (x1 - x0) * scale / 2, (y1 - y0) * scale / 2
    hs = hh + 2 * hh * band / (img.size[1] - band)      # south edge, past the title strip
    br = data["bridge"]
    s = scale / (40075016.686 * math.cos(br["mid"][0] * DEG))   # board metres per real metre
    vh, vw = bridge_vex(BASE_M / s)
    # the chart draped over the land's relief, hills as much taller as the bridge (so its towers stand
    # against the headlands as they really do); the water and the title strip stay flat at 0
    rn = RELIEF_PHOTO if photo else RELIEF_N
    nx = rn if hw >= hh else max(2, round(rn * hw / hh))
    nz = rn if hh >= hw else max(2, round(rn * hh / hw))
    gx = [-hw + 2 * hw * i / (nx - 1) for i in range(nx)]
    gz = [-hh + 2 * hh * j / (nz - 1) for j in range(nz)] + [hh + 1e-4, hs]   # a step down to the flat title strip
    hm = heights(x0, y0, x1, y1, [cx + x / scale for x in gx], [cy + z / scale for z in gz[:-2]], not relief) + [[0.0] * nx] * 2
    gy = [[v * s * vh for v in row] for row in hm]
    pts = [(gx[i], gy[j][i], gz[j]) for j in range(len(gz)) for i in range(nx)]
    uvs = [((x + hw) / (2 * hw), 1 - (z + hh) / (hs + hh)) for x, _, z in pts]
    nrm = []
    for j in range(len(gz)):
        for i in range(nx):
            i0, i1, j0, j1 = max(i - 1, 0), min(i + 1, nx - 1), max(j - 1, 0), min(j + 1, len(gz) - 1)
            dx = (gy[j][i1] - gy[j][i0]) / (gx[i1] - gx[i0]); dz = (gy[j1][i] - gy[j0][i]) / (gz[j1] - gz[j0])
            l = math.sqrt(dx * dx + 1 + dz * dz); nrm.append((-dx / l, 1 / l, -dz / l))
    idx = []
    for j in range(len(gz) - 1):
        for i in range(nx - 1):
            a, b = j * nx + i, (j + 1) * nx + i
            idx += [a, b, a + 1, a + 1, b, b + 1]
    mesh(stage, "/Root/Chart", pts, nrm, idx, material(stage, looks, texture="chart.jpg", finish="matte", rough_texture="rough.png"), uvs=uvs)
    # the board's sides, from below the board up to the land along each edge, so it reads as a solid block
    t = 0.012
    ring = [(i, 0) for i in range(nx)] + [(nx - 1, j) for j in range(1, len(gz))] + \
           [(i, len(gz) - 1) for i in range(nx - 2, -1, -1)] + [(0, j) for j in range(len(gz) - 2, 0, -1)] + [(0, 0)]
    ep, ei = [], []
    for k, (i, j) in enumerate(ring):
        ep += [(gx[i], -t, gz[j]), (gx[i], gy[j][i], gz[j])]
        if k:
            a = 2 * (k - 1)
            ei += [a, a + 2, a + 1, a + 1, a + 2, a + 3]
    ep += [(-hw, -t, -hh), (hw, -t, -hh), (hw, -t, hs), (-hw, -t, hs)]
    c = len(ep) - 4
    ei += [c, c + 2, c + 1, c, c + 3, c + 2]
    ep, _, ei = two_sided(ep, [(0, 1, 0)] * len(ep), ei)   # winding varies round the ring: write both faces
    mesh(stage, "/Root/Edge", ep, None, ei, material(stage, looks, color="#0a1628"))
    x = UsdGeom.Xform.Define(stage, "/Root/GoldenGate")   # the Golden Gate Bridge, true length, taller
    bx, bz = P(*br["mid"])
    x.AddTranslateOp().Set(Gf.Vec3d(bx, 0, bz)); x.AddRotateYOp().Set(-br["bearing"])
    x.AddScaleOp().Set(Gf.Vec3f(s * vw, s * vh, s))
    for i, (key, g) in enumerate(br["meshes"].items()):
        pts = [tuple(g["pos"][j:j + 3]) for j in range(0, len(g["pos"]), 3)]
        nrm = [tuple(g["nrm"][j:j + 3]) for j in range(0, len(g["nrm"]), 3)]
        mesh(stage, "/Root/GoldenGate/m%d" % i, pts, nrm, g["idx"], material(stage, looks, color=key, finish=g.get("finish", "satin")))
    keys = range(0, end + 1, data["step"])
    for i, b in enumerate(race["boats"] if boats else []):
        # Typon the Swan, the rivals the page's J/105 or generic boat (export_ar.mjs), all at true relative size
        model = data.get("models", {}).get(b.get("model"), data["model"])
        add_boat(stage, looks, "/Root/Boat%d" % i, b, model, list(zip(keys, b["frames"])), P, BOAT_M / data["model"]["loa"])
    own = next(b for b in race["boats"] if b["own"])
    if boats:
        add_wind(stage, looks, "/Root/Wind", race["wind"], own["frames"], list(keys), data, P)
    stage.GetRootLayer().Save()
    ok = UsdUtils.CreateNewARKitUsdzPackage(usdc, os.path.abspath(out))
    shutil.rmtree(work, ignore_errors=True)
    if not ok:
        raise RuntimeError("could not package " + out)
    fix_zip_times(out)
    print("%s: chart zoom %d, %d boats, %.0f KB" % (out, zoom, len(race["boats"]) if boats else 0, os.path.getsize(out) / 1e3))
    # board x = (merc x - cx) * scale east, z = (merc y - cy) * scale south (merc as above), y up; boats at
    # boat_scale (BOAT_M over Typon's length, every boat at true relative size); the bridge vh times taller
    proj = dict(cx=cx, cy=cy, scale=scale, half=[hw, hh], south=hs, boat_scale=BOAT_M / data["model"]["loa"],
                metres=s, bridge_vex=vh)
    try:
        from pxr.UsdUtils.complianceChecker import ComplianceChecker
    except ImportError:
        return proj
    checker = ComplianceChecker(arkit=True, skipARKitRootLayerCheck=False)
    checker.CheckCompliance(out)
    for msg in checker.GetErrors() + checker.GetFailedChecks():
        print("  check:", msg)
    return proj


def main(src, out_dir, offline=False, relief=True):
    data = json.load(open(src))
    os.makedirs(out_dir, exist_ok=True)
    want = {r["id"] for r in data["races"]}
    for name in os.listdir(out_dir):                   # a race that is gone takes its diorama with it
        if name.endswith(".usdz") and name[:-5] not in want:
            os.remove(os.path.join(out_dir, name)); print("removed", name)
    # A diorama is built again only when what it is made of changed: the race, everything else in the export
    # (the models, the bridge, the clock), this file, and how it is drawn. The chart's map tiles are fetched
    # anew each build and come back a few bytes different now and then, so rebuilding an unchanged race wrote
    # all of them again (about 80 MB of git history a build): the keys stop that.
    kpath = os.path.join(out_dir, "keys.json")
    keys = json.load(open(kpath)) if os.path.exists(kpath) else {}
    shared = {k: v for k, v in data.items() if k != "races"}
    code = hashlib.sha1(open(__file__, "rb").read()).hexdigest()
    for race in data["races"]:
        out = os.path.join(out_dir, race["id"] + ".usdz")
        key = hashlib.sha1(json.dumps([race, shared, code, offline, relief], sort_keys=True).encode()).hexdigest()[:16]
        if keys.get(race["id"]) == key and os.path.exists(out):
            print("%s: unchanged" % out)
            continue
        build(data, race, out, offline, relief)
        keys[race["id"]] = key
    keys = {k: v for k, v in keys.items() if k in want}
    with open(kpath, "w") as f:
        json.dump(keys, f, indent=1, sort_keys=True)


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    main(args[0], args[1], offline="--no-map" in sys.argv, relief="--no-relief" not in sys.argv)
