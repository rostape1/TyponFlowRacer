#!/usr/bin/env python3
"""The Vision Pro app's files (visionos/, docs/visionos.md), from tools/export_ar.mjs's output, into
static/races/vision/ on the website, where the app downloads them:

    python3 tools/make_vision.py ar.json static/races/vision [--no-map] [--no-relief]

  models/<swan|generic|j105>.usdz  the boats in their rest pose (as the AR dioramas), each moving part an Xform
                                   at its pivot: boom, jib, spin, crew (Typon). A mesh the app recolours per
                                   boat is named for its role: hull_*, stripe_*, kite0_*, kite1_*, marks_*
                                   (Typon's sail marks), own_* (her kite's number and eagle); the rest keep
                                   their own colours (m*).
  models.json                      per model: its pivots, the jib's hinge axis, and how its main and kite move
  <race>.board.usdz                the race's board: chart on the land's relief, edge, Golden Gate Bridge; no
                                   boats (make_ar.build with boats=False). Rebuilt only when its inputs change.
  <race>.extras.usdz               per rival (prim R<i>, i its index in the race's boats): crew (in the boat's
                                   frame, built to port) and name0/name1 (the name on the main, in the boom's
                                   frame: name0 reads right with the boom to starboard, name1 to port)
  <race>.json                      the race: label, the board's projection, each boat's look, and the replay
                                   (every boat on an even clock: export_ar.mjs replayOf)
  index.json                       the races, newest first, with keys for the app's cached copies of their 3D
                                   files (board_key, extras_key; models.json has the models' key)

The race logic stays in export_ar.mjs (the 3D page's own code): the app interpolates the frames and moves the
parts as make_ar.add_boat does.
"""
import hashlib, json, math, os, sys, tempfile, shutil

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_ar as AR
from pxr import Usd, UsdGeom, UsdUtils, Gf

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


def write_meshes(st, looks, path, meshes, roles=None, finish="satin"):
    for i, (key, g) in enumerate(meshes.items()):
        pts = [tuple(g["pos"][q:q + 3]) for q in range(0, len(g["pos"]), 3)]
        nrm = [tuple(g["nrm"][q:q + 3]) for q in range(0, len(g["nrm"]), 3)]
        name = "%s_%d" % ((roles or {}).get(key, "m"), i)
        AR.mesh(st, "%s/%s" % (path, name), *AR.two_sided(pts, nrm, g["idx"]),
                AR.material(st, looks, color=key, finish=g.get("finish", finish)))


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
        write_meshes(st, looks, "/Root/" + name, part["meshes"], roles)
    package(st, path, out)
    shutil.rmtree(work, ignore_errors=True)
    return {"pivots": {k: p["pivot"] for k, p in model["parts"].items()}, "jibAxis": model["parts"]["jib"]["axis"],
            "boomMirror": bool(model.get("boomMirror")), "asymKite": bool(model.get("asymKite")), "loa": model["loa"]}


def write_extras(race, out):
    work = tempfile.mkdtemp(prefix="vision-")
    st, path = stage_at(work, "extras")
    looks = {}
    for i, b in enumerate(race["boats"]):
        if b["own"]:
            continue
        UsdGeom.Xform.Define(st, "/Root/R%d" % i)
        if b.get("crew"):
            UsdGeom.Xform.Define(st, "/Root/R%d/crew" % i)
            write_meshes(st, looks, "/Root/R%d/crew" % i, b["crew"], finish="cloth")
        for j, meshes in enumerate(b.get("mainName") or []):
            UsdGeom.Xform.Define(st, "/Root/R%d/name%d" % (i, j))
            write_meshes(st, looks, "/Root/R%d/name%d" % (i, j), meshes, finish="cloth")
    package(st, path, out)
    shutil.rmtree(work, ignore_errors=True)


def digest(obj):
    return hashlib.sha1(json.dumps(obj, sort_keys=True).encode()).hexdigest()[:16]


def board_key(data, race, relief, offline):
    """What the board depends on: where the boats go (its bounds), the bridge, and how it is drawn."""
    frames = [f for b in race["boats"] for f in b["frames"] if f]
    lats, lons = [f[0] for f in frames], [f[1] for f in frames]
    key = [round(min(lats), 5), round(max(lats), 5), round(min(lons), 5), round(max(lons), 5),
           data["bridge"]["ends"], data["model"]["loa"], relief, offline, AR.BASE_M, AR.BOAT_M, AR.RELIEF_N, AR.MAX_ZOOM, VERSION]
    return digest(key)


def main(src, out_dir, offline=False, relief=True):
    data = json.load(open(src))
    os.makedirs(os.path.join(out_dir, "models"), exist_ok=True)
    # each 3D file is written only when what it is made of changed (its key), so an unchanged one is not
    # committed again; the keys are also what the app's cached copies are checked against
    mkey, mpath = digest([data["models"], VERSION]), os.path.join(out_dir, "models.json")
    have = json.load(open(mpath)) if os.path.exists(mpath) else {}
    if have.get("key") == mkey and all(os.path.exists(os.path.join(out_dir, "models", k + ".usdz")) for k in data["models"]):
        print("models unchanged")
    else:
        models = {k: write_model(m, os.path.join(out_dir, "models", k + ".usdz")) for k, m in data["models"].items()}
        json.dump({"version": VERSION, "key": mkey, "models": models}, open(mpath, "w"), indent=1)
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
        extras_key = digest([[b.get("crew"), b.get("mainName")] for b in race["boats"]] + [VERSION])
        extras = os.path.join(out_dir, rid + ".extras.usdz")
        if prev and prev.get("extras_key") == extras_key and os.path.exists(extras):
            print("%s: unchanged" % extras)
        else:
            write_extras(race, extras)
        boats = [{"name": b["name"], "own": b["own"], "model": b["model"], "hull": b["hull"], "stripe": b["stripe"],
                  "kite": b["kite"], "marks": b["marks"]} for b in race["boats"]]
        doc = {"version": VERSION, "id": rid, "label": race["label"], "day": race["day"], "span": race["span"],
               "board": proj, "boats": boats, "replay": race["replay"]}
        with open(board[1], "w") as f:
            json.dump(doc, f, separators=(",", ":"))
        index.append({"id": rid, "label": race["label"], "day": race["day"], "start": race["replay"]["t0"] + 60,
                      "boats": len(boats), "board_key": key, "extras_key": extras_key})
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
