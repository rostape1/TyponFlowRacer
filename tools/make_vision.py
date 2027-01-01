#!/usr/bin/env python3
"""The Vision Pro app's files (visionos/, docs/visionos.md), from tools/export_ar.mjs's output, into
static/races/vision/ on the website, where the app downloads them:

    python3 tools/make_vision.py ar.json static/races/vision [--no-map] [--no-relief]

  models/<swan|generic|j105>.usdz  the boats in their rest pose (as the AR dioramas), each moving part an Xform
                                   at its pivot: boom, jib, spin, crew, and Typon's helm, trimFwd, trimAft. A mesh the app recolours per
                                   boat is named for its role: hull_*, stripe_*, kite0_*, kite1_*, marks_*
                                   (Typon's sail marks), own_* (her kite's number and eagle); the rest keep
                                   their own colours (m*).
  models.json                      per model: its pivots, the jib's hinge axis, and how its main and kite move
  <race>.board.usdz                the race's board: chart on the land's relief, edge, Golden Gate Bridge; no
                                   boats (make_ar.build with boats=False). Rebuilt only when its inputs change.
  <race>.extras.usdz               per rival (prim R<i>, i its index in the race's boats): crew (in the boat's
                                   frame, built to port; each person a prim p<k>, so each goes across in a tack) and name0/name1 (the name on the main, in the boom's
                                   frame: name0 reads right with the boom to starboard, name1 to port)
  <race>.json                      the race: label, the board's projection, each boat's look, and the replay
                                   (every boat on an even clock: export_ar.mjs replayOf), and the course
                                   (static/js/course.js: marks, start and finish lines, the finish card)
  index.json                       the races, newest first, with keys for the app's cached copies of their 3D
                                   files (board_key, extras_key; models.json has the models' key)

The race logic stays in export_ar.mjs (the 3D page's own code): the app interpolates the frames and moves the
parts as make_ar.add_boat does.
"""
import base64
import hashlib, json, math, os, sys, tempfile, shutil

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_ar as AR
import numpy as np
from PIL import Image
from pxr import Usd, UsdGeom, UsdUtils, UsdShade, Sdf, Gf

VERSION = 1          # bump when the files' layout changes; the app checks it


def stage_at(work, name):
    path = os.path.join(work, name + ".usdc")
    st = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(st, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(st, 1.0)
    root = UsdGeom.Xform.Define(st, "/Root")
    st.SetDefaultPrim(root.GetPrim())
    return st, path


def package(st, path, out):
    st.GetRootLayer().Save()
    if not UsdUtils.CreateNewARKitUsdzPackage(path, os.path.abspath(out)):
        raise RuntimeError("could not package " + out)
    AR.fix_zip_times(out)


def write_meshes(st, looks, path, meshes, roles=None, finish="satin", part=None, work=None, model=None):
    for i, (key, g) in enumerate(meshes.items()):
        pts = [tuple(g["pos"][q:q + 3]) for q in range(0, len(g["pos"]), 3)]
        nrm = [tuple(g["nrm"][q:q + 3]) for q in range(0, len(g["nrm"]), 3)]
        name = "%s_%d" % ((roles or {}).get(key, "m"), i)
        f = g.get("finish", finish)
        kind = DETAIL_OF.get((part, f)) if work else None
        p2, n2, i2 = AR.two_sided(pts, nrm, g["idx"])
        if model and g.get("tex") in model.get("textures", {}):   # Typon's teak and sails: the page's images, as in AR
            uv = AR.uvs_of(g, model)
            AR.mesh(st, "%s/%s" % (path, name), p2, n2, i2, AR.textured(st, looks, model, g, key), uvs=uv + uv)
        elif kind:
            AR.mesh(st, "%s/%s" % (path, name), p2, n2, i2, detailed(st, looks, work, key, f, kind), uvs=[DETAIL[kind]["uv"](p) for p in p2])
        else:
            AR.mesh(st, "%s/%s" % (path, name), p2, n2, i2, AR.material(st, looks, color=key, finish=f))


# ---- surface detail on the models: teak planking (the rivals'; Typon's comes from typon.glb) and sailcloth, each a greyscale tile (tinted with the
# mesh's own colour through UsdUVTexture's scale) and a normal map, mapped by a flat projection in the part's
# frame (x starboard, y up, z aft, metres). Drawn here, not shipped as images: a few lines, no binary in git.
def _wood(n=512, planks=8, seed=1):
    rnd = np.random.default_rng(seed)
    u = np.arange(n)[None, :].repeat(n, 0); v = np.arange(n)[:, None].repeat(n, 1)
    w = n // planks
    plank = u // w
    base = 0.82 + 0.06 * rnd.standard_normal(planks)[plank]
    # grain: streaks along the plank (v), waving a little
    phase = rnd.uniform(0, 6.3, planks)[plank]
    grain = 0.05 * np.sin((u % w) * 0.9 + 3 * np.sin(v * 0.02 + phase)) + 0.03 * rnd.standard_normal((n, n)) * 0.5
    alb = np.clip(base + grain, 0, 1)
    seam = (u % w) < 3
    butt = ((v + (plank * 97) % n) % n) < 2                         # a butt joint now and then along each plank
    alb[seam] = 0.12; alb[butt & ~seam] = 0.45
    height = np.where(seam, 0.0, 1.0) - 0.4 * butt
    return alb, height


def _cloth(n=512, seed=2):
    rnd = np.random.default_rng(seed)
    u = np.arange(n)[None, :].repeat(n, 0); v = np.arange(n)[:, None].repeat(n, 1)
    alb = 0.95 + 0.01 * rnd.standard_normal((n, n))
    scrim = (((u + v) % 32) < 1) | (((u - v) % 32) < 1)             # the laminate's diagonal scrim
    alb[scrim] -= 0.05
    seam = (v % (n // 2)) < 4                                        # a panel seam every half metre
    alb[seam] -= 0.08
    height = 0.2 * scrim + 1.0 * seam
    return np.clip(alb, 0, 1), height


DETAIL = {
    "teak": dict(draw=_wood, metres=0.48, uv=lambda p: (p[0] / 0.48, p[2] / 0.48), bump=3.0),
    "sail": dict(draw=_cloth, metres=1.0, uv=lambda p: ((p[2] + p[0]) / 1.0, p[1] / 1.0), bump=1.5),
}
DETAIL_REV = 2       # bump when the tiles or their mapping change, so the models are written again
DETAIL_OF = {("hull", "wood"): "teak", ("boom", "cloth"): "sail", ("jib", "cloth"): "sail", ("spin", "cloth"): "sail"}


def _detail_files(work, kind):
    """Writes <kind>.png (greyscale) and <kind>_n.png (normal map) into the stage's folder, once."""
    a, n = os.path.join(work, kind + ".png"), os.path.join(work, kind + "_n.png")
    if not os.path.exists(a):
        d = DETAIL[kind]
        alb, h = d["draw"]()
        Image.fromarray((alb * 255).astype(np.uint8), "L").save(a, optimize=True)
        gy, gx = np.gradient(h * d["bump"] / 8)
        nz = 1 / np.sqrt(gx * gx + gy * gy + 1)
        rgb = np.stack([-gx * nz, gy * nz, nz], -1) * 0.5 + 0.5      # tangent space, +y up the texture
        Image.fromarray((rgb * 255).astype(np.uint8), "RGB").save(n, optimize=True)
    return kind + ".png", kind + "_n.png", MEAN[kind]


MEAN = {"teak": 0.8, "sail": 0.946}                                   # about the tiles' average brightness


def detailed(st, cache, work, color, finish, kind):
    """A UsdPreviewSurface with the finish's roughness, the colour times the detail tile, and its normal map."""
    key = ("detail", kind, color, finish)
    if key in cache:
        return cache[key]
    albedo, normal, mean = _detail_files(work, kind)
    path = "/Root/Looks/D%d" % len(cache)
    mat = UsdShade.Material.Define(st, path)
    sh = UsdShade.Shader.Define(st, path + "/PBR")
    sh.CreateIdAttr("UsdPreviewSurface")
    for k, v in {"roughness": 0.6, "metallic": 0.0, **AR.FINISH[finish]}.items():
        sh.CreateInput(k, Sdf.ValueTypeNames.Float).Set(v)
    reader = UsdShade.Shader.Define(st, path + "/st")
    reader.CreateIdAttr("UsdPrimvarReader_float2")
    reader.CreateInput("varname", Sdf.ValueTypeNames.String).Set("st")
    reader.CreateOutput("result", Sdf.ValueTypeNames.Float2)
    def tex(name, file, raw):
        tx = UsdShade.Shader.Define(st, path + "/" + name)
        tx.CreateIdAttr("UsdUVTexture")
        tx.CreateInput("file", Sdf.ValueTypeNames.Asset).Set(file)
        tx.CreateInput("st", Sdf.ValueTypeNames.Float2).ConnectToSource(reader.ConnectableAPI(), "result")
        for w in ("wrapS", "wrapT"):
            tx.CreateInput(w, Sdf.ValueTypeNames.Token).Set("repeat")
        if raw:
            tx.CreateInput("sourceColorSpace", Sdf.ValueTypeNames.Token).Set("raw")
        return tx
    rgb = [int(color[j:j + 2], 16) / 255 / mean for j in (1, 3, 5)]
    ta = tex("albedo", albedo, False)
    ta.CreateInput("scale", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(*rgb, 1))
    ta.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)
    sh.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(ta.ConnectableAPI(), "rgb")
    tn = tex("normal", normal, True)
    tn.CreateInput("scale", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(2, 2, 2, 1))
    tn.CreateInput("bias", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(-1, -1, -1, 0))
    tn.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)
    sh.CreateInput("normal", Sdf.ValueTypeNames.Normal3f).ConnectToSource(tn.ConnectableAPI(), "rgb")
    sh.CreateOutput("surface", Sdf.ValueTypeNames.Token)
    mat.CreateSurfaceOutput().ConnectToSource(sh.ConnectableAPI(), "surface")
    cache[key] = mat
    return mat


def sun(lat, lon, t):
    """The sun's [azimuth, elevation], degrees (azimuth clockwise from north), at a place and a unix time:
    NOAA's low-precision formulas (within a degree or so, plenty for lighting the race's diorama)."""
    d = t / 86400 + 2440587.5 - 2451545.0                              # days since J2000
    g = math.radians((357.529 + 0.98560028 * d) % 360)                 # mean anomaly
    q = (280.459 + 0.98564736 * d) % 360                               # mean longitude
    L = math.radians(q + 1.915 * math.sin(g) + 0.020 * math.sin(2 * g))
    e = math.radians(23.439 - 0.00000036 * d)
    ra = math.atan2(math.cos(e) * math.sin(L), math.cos(L))
    dec = math.asin(math.sin(e) * math.sin(L))
    gmst = (18.697374558 + 24.06570982441908 * d) % 24
    ha = math.radians((gmst * 15 + lon) % 360) - ra                     # hour angle
    la = math.radians(lat)
    el = math.asin(math.sin(la) * math.sin(dec) + math.cos(la) * math.cos(dec) * math.cos(ha))
    az = math.atan2(-math.sin(ha), math.tan(dec) * math.cos(la) - math.sin(la) * math.cos(ha))
    return [round(math.degrees(az) % 360, 1), round(math.degrees(el), 1)]


def write_panel(st, looks, path, panel, work):
    """Typon's kite, its panels an image (export_ar.mjs panelOf) rather than a colour a triangle. Named own_*,
    so the app leaves its colours as they are."""
    w, h = panel["size"]
    Image.frombytes("RGB", (w, h), base64.b64decode(panel["rgb"])).save(os.path.join(work, "kite.png"), optimize=True)
    trip = lambda a: [tuple(a[q:q + 3]) for q in range(0, len(a), 3)]
    pts, nrm = trip(panel["pos"]), trip(panel["nrm"])
    uv = [tuple(panel["uv"][q:q + 2]) for q in range(0, len(panel["uv"]), 2)]
    p2, n2, i2 = AR.two_sided(pts, nrm, list(range(len(pts))))
    AR.mesh(st, path, p2, n2, i2, AR.material(st, looks, texture="kite.png", finish="cloth"), uvs=uv + uv)


# ---- Typon's wet shell: where the spray wets her (spray.js WET_ZONE, as the page's shader): a copy of her hull
# and deck there, 3 mm out along the normals, one per side (wetPort, wetStbd), u = how wet each point gets
# (0...1). The app draws it dark and glossy, more see-through the drier she is; written fully see-through, so
# an app that does not know it draws nothing.
def _smooth(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def wet_weight(W, x, y, z):
    return _smooth(W["Z0"], W["Z1"], z) * _smooth(W["Y0"], W["Y1"], y) * (1 - _smooth(W["TOP0"], W["TOP1"], y))


def wet_shell(meshes, W, out=0.003):
    sides = {"wetPort": ([], [], [], []), "wetStbd": ([], [], [], [])}   # points, normals, uvs, indices
    seen = {}
    for gid, g in enumerate(meshes.values()):
        P, N, I = g["pos"], g["nrm"], g["idx"]
        for t in range(0, len(I), 3):
            tri = I[t:t + 3]
            ws = [wet_weight(W, *P[3 * k:3 * k + 3]) for k in tri]
            if max(ws) < 0.02:
                continue
            side = "wetStbd" if sum(P[3 * k] for k in tri) > 0 else "wetPort"
            pts, nrm, uvs, idx = sides[side]
            for k, w in zip(tri, ws):                  # each of her points once a side
                key = (side, gid, k)
                if key not in seen:
                    n = N[3 * k:3 * k + 3]
                    seen[key] = len(pts)
                    pts.append(tuple(P[3 * k + j] + out * n[j] for j in range(3))); nrm.append(tuple(n)); uvs.append((w, 0.5))
                idx.append(seen[key])
    return sides


def write_wet(st, path, part, W):
    mat = UsdShade.Material.Define(st, path + "/wetLook")
    sh = UsdShade.Shader.Define(st, path + "/wetLook/s")
    sh.CreateIdAttr("UsdPreviewSurface")
    sh.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0, 0, 0))
    sh.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(W["GLOSS"])
    sh.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(0.0)
    mat.CreateSurfaceOutput().ConnectToSource(sh.ConnectableAPI(), "surface")
    for name, (pts, nrm, uvs, idx) in wet_shell(part["meshes"], W).items():
        if idx:
            AR.mesh(st, "%s/%s" % (path, name), pts, nrm, idx, mat, uvs=uvs)


def write_model(model, out):
    """A boat model in its rest pose, each part an Xform at its pivot (the part's meshes are relative to it)."""
    work = tempfile.mkdtemp(prefix="vision-")
    st, path = stage_at(work, "model")
    looks = {}
    roles = {model["hullKey"]: "hull", model["stripeKey"]: "stripe", model["markKey"]: "marks",
             **{k: "kite%d" % j for j, k in enumerate(model["kiteKeys"])}, **{k: "own" for k in model.get("ownKeys", [])}}
    for name, part in model["parts"].items():
        x = UsdGeom.Xform.Define(st, "/Root/" + name)
        x.AddTranslateOp().Set(Gf.Vec3d(*part["pivot"]))
        panel = part.get("panel")
        meshes = {k: g for k, g in part["meshes"].items() if not (panel and k in model["kiteKeys"])}
        write_meshes(st, looks, "/Root/" + name, meshes, roles, part=name, work=work, model=model)
        if panel:
            write_panel(st, looks, "/Root/%s/own_panels" % name, panel, work)
        if name == "hull" and model.get("wet"):
            write_wet(st, "/Root/hull", part, model["wet"])
    package(st, path, out)
    shutil.rmtree(work, ignore_errors=True)
    return {"pivots": {k: p["pivot"] for k, p in model["parts"].items()}, "jibAxis": model["parts"]["jib"]["axis"],
            "boomMirror": bool(model.get("boomMirror")), "asymKite": bool(model.get("asymKite")), "loa": model["loa"],
            "sheet": model.get("sheet"), "mainsheet": model.get("mainsheet"), "spinSheet": model.get("spinSheet"),
            "axes": {k: p["axis"] for k, p in model["parts"].items() if k.endswith("Arms")},
            "wet": model.get("wet"), "rope": model.get("rope"), "display": model.get("display"), "crewRig": model.get("crewRig")}


def write_extras(race, out):
    work = tempfile.mkdtemp(prefix="vision-")
    st, path = stage_at(work, "extras")
    looks = {}
    for i, b in enumerate(race["boats"]):
        if b["own"]:
            continue
        UsdGeom.Xform.Define(st, "/Root/R%d" % i)
        if b.get("people"):                         # one prim a person (p0, p1, ...), so each goes across in a tack
            UsdGeom.Xform.Define(st, "/Root/R%d/crew" % i)
            for k, person in enumerate(b["people"]):
                x = UsdGeom.Xform.Define(st, "/Root/R%d/crew/p%d" % (i, k))
                x.AddTranslateOp().Set(Gf.Vec3d(*person["at"]))
                write_meshes(st, looks, "/Root/R%d/crew/p%d" % (i, k), person["meshes"], finish="cloth")
        elif b.get("crew"):
            UsdGeom.Xform.Define(st, "/Root/R%d/crew" % i)
            write_meshes(st, looks, "/Root/R%d/crew" % i, b["crew"], finish="cloth")
        for j, meshes in enumerate(b.get("mainName") or []):
            UsdGeom.Xform.Define(st, "/Root/R%d/name%d" % (i, j))
            write_meshes(st, looks, "/Root/R%d/name%d" % (i, j), meshes, finish="cloth")
    package(st, path, out)
    shutil.rmtree(work, ignore_errors=True)


SKIES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "skies")      # tools/bake_sky.mjs


def write_sky(image, out, n=96, m=24):
    """The race's sky on a dome a metre round you, seen from inside (the app makes it 20 km): x east, y up, z south, as the
    board. The image is azimuth 0..360 from north by height 0..90; below the horizon its lowest row, the haze."""
    work = tempfile.mkdtemp(prefix="vision-")
    st, path = stage_at(work, "sky")
    shutil.copy(image, os.path.join(work, "sky.jpg"))
    rows = [(-90, 0.002), (-30, 0.002)] + [(90 * j / m, max(0.002, min(j / m, 0.998))) for j in range(m + 1)]
    pts, uvs, idx = [], [], []
    for el, v in rows:
        for i in range(n + 1):
            a, e = 2 * math.pi * i / n, math.radians(el)
            pts.append((math.cos(e) * math.sin(a), math.sin(e), -math.cos(e) * math.cos(a))); uvs.append((0.0005 + 0.999 * i / n, v))
    for j in range(len(rows) - 1):
        for i in range(n):
            a, b = j * (n + 1) + i, (j + 1) * (n + 1) + i
            idx += [a, a + 1, b + 1, a, b + 1, b]                      # anticlockwise from within
    AR.mesh(st, "/Root/Sky", pts, [tuple(-c for c in p) for p in pts], idx, AR.material(st, {}, texture="sky.jpg", finish="matte"), uvs=uvs)
    package(st, path, out)
    shutil.rmtree(work, ignore_errors=True)


def digest(obj):
    return hashlib.sha1(json.dumps(obj, sort_keys=True).encode()).hexdigest()[:16]


def board_key(data, race, relief, offline):
    """What the board depends on: where the boats go (its bounds), the bridge, and how it is drawn."""
    frames = [f for b in race["boats"] for f in b["frames"] if f]
    lats, lons = [f[0] for f in frames], [f[1] for f in frames]
    key = [round(min(lats), 5), round(max(lats), 5), round(min(lons), 5), round(max(lons), 5),
           data["bridge"]["ends"], data["model"]["loa"], relief, offline, AR.BASE_M, AR.BOAT_M, AR.RELIEF_PHOTO, AR.MAX_ZOOM, "photo1", VERSION]
    return digest(key)


def main(src, out_dir, offline=False, relief=True):
    data = json.load(open(src))
    os.makedirs(os.path.join(out_dir, "models"), exist_ok=True)
    # each 3D file is written only when what it is made of changed (its key), so an unchanged one is not
    # committed again; the keys are also what the app's cached copies are checked against
    mkey, mpath = digest([data["models"], VERSION, DETAIL_REV]), os.path.join(out_dir, "models.json")
    have = json.load(open(mpath)) if os.path.exists(mpath) else {}
    if have.get("key") == mkey and all(os.path.exists(os.path.join(out_dir, "models", k + ".usdz")) for k in data["models"]):
        print("models unchanged")
    else:
        models = {k: write_model(m, os.path.join(out_dir, "models", k + ".usdz")) for k, m in data["models"].items()}
        json.dump({"version": VERSION, "key": mkey, "models": models}, open(mpath, "w"), indent=None, separators=(",", ":"))
    old = {}
    idx_path = os.path.join(out_dir, "index.json")
    if os.path.exists(idx_path):
        old = {r["id"]: r for r in json.load(open(idx_path)).get("races", [])}
    index = []
    for race in data["races"]:
        rid, key = race["id"], board_key(data, race, relief, offline)
        board = os.path.join(out_dir, rid + ".board.usdz"), os.path.join(out_dir, rid + ".json")
        prev = old.get(rid)
        if prev and prev.get("board_key") == key and os.path.exists(board[0]) and os.path.exists(board[1]):
            proj = json.load(open(board[1]))["board"]
            print("%s: board unchanged" % board[0])
        else:
            proj = AR.build(data, race, board[0], offline, relief, boats=False)
        extras_key = digest([[b.get("crew"), b.get("people"), b.get("mainName")] for b in race["boats"]] + [VERSION])
        extras = os.path.join(out_dir, rid + ".extras.usdz")
        if prev and prev.get("extras_key") == extras_key and os.path.exists(extras):
            print("%s: unchanged" % extras)
        else:
            write_extras(race, extras)
        # its sky, where there is an image of it; a new race without one gets the app's plain gradient until bake_sky.mjs is run
        sky, sky_out, sky_key = os.path.join(SKIES, rid + ".jpg"), os.path.join(out_dir, rid + ".sky.usdz"), None
        if os.path.exists(sky):
            sky_key = digest([hashlib.sha1(open(sky, "rb").read()).hexdigest(), 1, VERSION])
            if not (prev and prev.get("sky_key") == sky_key and os.path.exists(sky_out)):
                write_sky(sky, sky_out)
        else:
            print("%s: no sky image (tools/bake_sky.mjs)" % rid)
        boats = [{"name": b["name"], "own": b["own"], "model": b["model"], "hull": b["hull"], "stripe": b["stripe"],
                  "kite": b["kite"], "marks": b["marks"]} for b in race["boats"]]
        lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * proj["cy"])))); lon = proj["cx"] * 360 - 180
        doc = {"version": VERSION, "id": rid, "label": race["label"], "day": race["day"], "span": race["span"],
               "board": proj, "boats": boats, "replay": race["replay"],
               "sun": sun(lat, lon, (race["replay"]["t0"] + race["replay"]["t1"]) / 2),
               # the sky the boats reflect aboard (sky3d.js visionSky): equirectangular, the sun's azimuth in the
               # middle column, linear RGB, row 0 at the top; with the race's cloud cover
               "sky": race.get("sky"),
               # the tracks, coloured by % of ORC as on the chart: drawn as ribbons over the water when zoomed in
               "segments": [{"rgb": g["rgb"], "own": g["own"], "pts": g["pts"]} for g in race["segments"]],
               # the start, each bear-away and round-up, the finish: the jump buttons (the 3D page's slow motion)
               "highlights": [{"label": h["label"], "t": h["mid"]} for h in race["highlights"]],
               # Typon's logged pitching, [t, spread deg, encounter period s] every 30 s (none for tracker races)
               "pitch": race.get("pitch"),
               # the marks Typon rounded, the estimated start and finish lines, the finish card (course.js)
               "course": race.get("course")}
        with open(board[1], "w") as f:
            json.dump(doc, f, separators=(",", ":"))
        index.append({"id": rid, "label": race["label"], "day": race["day"], "start": race["replay"]["t0"] + 60,
                      "boats": len(boats), "board_key": key, "extras_key": extras_key, **({"sky_key": sky_key} if sky_key else {})})
        print("%s: %d boats, %.0f KB" % (board[1], len(boats), os.path.getsize(board[1]) / 1e3))
    want = {r["id"] for r in index}
    for name in os.listdir(out_dir):                   # a race that is gone takes its files with it
        rid = name.split(".")[0]
        if name.endswith((".usdz", ".json")) and name not in ("index.json", "models.json") and rid not in want:
            os.remove(os.path.join(out_dir, name)); print("removed", name)
    index.sort(key=lambda r: -r["start"])
    json.dump({"version": VERSION, "races": index}, open(idx_path, "w"), indent=1)


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    main(args[0], args[1], offline="--no-map" in sys.argv, relief="--no-relief" not in sys.argv)
