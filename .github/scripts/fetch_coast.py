#!/usr/bin/env python3
"""
The current down the coast for the race plan, from NOAA's West Coast model (WCOFS: 4 km, hourly, tides in it, 72 h, one
run a day at 03z): static/data/coast/currents.json. The Bay's own model (fetch_sfbofs.py) ends off Pacifica, 37.61 N.

Its surface files are 74 MB an hour but not compressed, so only the rows we need are read. Public S3 copy, not NOAA's own servers. docs/navigator.md, Spinnaker Cup.
  python fetch_coast.py                      the newest run
  python fetch_coast.py 20260523 out.json    another run, while NOAA keeps its forecast (some days)
"""
import io
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import numpy as np

OUT = Path(__file__).resolve().parents[2] / "static" / "data" / "coast" / "currents.json"
S3 = "https://noaa-nos-ofs-pds.s3.amazonaws.com/wcofs/netcdf/{:%Y/%m/%d}/wcofs.t03z.{:%Y%m%d}.2ds.f{:03d}.nc"
SOUTH, NORTH, WEST, EAST, STEP = 36.48, 37.72, -123.04, -121.76, 0.04      # from Ocean Beach, where the Bay model ends at sea (37.61 N), to Monterey
HOURS, MIN_HOURS, KN = 72, 48, 1.943844
HEAD = 262144           # the file's table of contents lies in its first 256 kB


def get(url, a, b, tries=3):
    """Bytes a..b (b not in it)."""
    for k in range(tries):
        if k:
            time.sleep(5 * k)
        try:
            with urlopen(Request(url, headers={"User-Agent": "sailing-forecast/1.0", "Range": f"bytes={a}-{b - 1}"}), timeout=60) as r:
                d = r.read()
                if len(d) == b - a:
                    return d
        except HTTPError as e:
            if e.code in (403, 404) or k == tries - 1:
                raise
        except (URLError, TimeoutError, ConnectionError):
            if k == tries - 1:
                raise
    raise OSError(f"short answer from {url}")


class Remote(io.RawIOBase):
    """A file on the web, read in blocks as they are asked for."""

    def __init__(self, url, size):
        self.url, self.size, self.pos, self.blocks = url, size, 0, {}

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = off + (0, self.pos, self.size)[whence]
        return self.pos

    def readinto(self, out):
        n, done = min(len(out), self.size - self.pos), 0
        while done < n:
            k = self.pos // HEAD
            if k not in self.blocks:
                self.blocks[k] = get(self.url, k * HEAD, min(self.size, (k + 1) * HEAD))
            part = self.blocks[k][self.pos - k * HEAD:][:n - done]
            out[done:done + len(part)] = part
            done += len(part)
            self.pos += len(part)
        return n


def open_remote(url):
    import h5py
    with urlopen(Request(url, method="HEAD", headers={"User-Agent": "sailing-forecast/1.0"}), timeout=30) as r:
        size = int(r.headers["Content-Length"])
    return h5py.File(Remote(url, size), "r")


def window(url):
    """What is the same in every file: which rows and columns hold our area, the model's points there, and the turn to true north."""
    h = open_remote(url)
    try:
        lat, lon = h["lat_rho"][:], h["lon_rho"][:]
        near = (lat > SOUTH - 0.1) & (lat < NORTH + 0.1) & (lon > WEST - 0.1) & (lon < EAST + 0.1)
        j, i = np.where(near)
        j0, j1, i0, i1 = j.min(), j.max() + 1, i.min(), i.max() + 1
        box = np.s_[j0:j1, i0:i1]
        return dict(j0=j0, j1=j1, i0=i0, i1=i1, lat=lat[box], lon=lon[box], angle=h["angle"][:][box], wet=h["mask_rho"][:][box] > 0.5)
    finally:
        h.close()


def rows(url, h, name, a, b):
    """Rows a..b of a surface field: uncompressed and in one block, so they lie one after the other in the file."""
    d = h[name]
    if d.compression or d.dtype != np.dtype("<f4") or d.chunks != d.shape:
        raise ValueError(f"{name} is not laid out as known here: {d.shape} {d.chunks} {d.dtype} {d.compression}")
    nx, at = d.shape[2], d.id.get_chunk_info(0).byte_offset
    v = np.frombuffer(get(url, at + a * nx * 4, at + b * nx * 4), "<f4").reshape(b - a, nx).astype(float)
    return np.where(np.abs(v) > 20, 0.0, v)         # the model's "no value" on land


def hour(run, lead, W):
    """(unix time, east, north) in knots at the model's points of the window; None when that hour is not out."""
    url = S3.format(run, run, lead)
    try:
        h = open_remote(url)
    except HTTPError as e:
        if e.code in (403, 404):
            return None
        raise
    try:
        o = h["ocean_time"]
        t0 = datetime.fromisoformat(o.attrs["units"].decode().split("since")[1].strip()[:19]).replace(tzinfo=timezone.utc)
        t = int(t0.timestamp() + float(o[0]))
        u = rows(url, h, "u_sur", W["j0"], W["j1"])
        v = rows(url, h, "v_sur", W["j0"] - 1, W["j1"])
    finally:
        h.close()
    if t != int(run.timestamp()) + lead * 3600:
        raise ValueError(f"{url} says it is for {t}")
    u = (u[:, W["i0"] - 1:W["i1"] - 1] + u[:, W["i0"]:W["i1"]]) / 2
    v = (v[:-1] + v[1:])[:, W["i0"]:W["i1"]] / 2
    c, s = np.cos(W["angle"]), np.sin(W["angle"])
    return t, (u * c - v * s) * KN, (u * s + v * c) * KN


def regrid(W):
    """-> function from the window's points to our grid, flat, south row first; 0 is land."""
    from scipy.spatial import cKDTree
    ny, nx = round((NORTH - SOUTH) / STEP) + 1, round((EAST - WEST) / STEP) + 1
    la, lo = np.meshgrid(SOUTH + np.arange(ny) * STEP, WEST + np.arange(nx) * STEP, indexing="ij")
    k = np.cos(np.radians(37.2))
    at = np.c_[la.ravel(), lo.ravel() * k]
    every, wet = cKDTree(np.c_[W["lat"].ravel(), W["lon"].ravel() * k]), W["wet"].ravel()
    land = ~wet[every.query(at)[1]]                  # the model's own shore
    sea = cKDTree(np.c_[W["lat"].ravel(), W["lon"].ravel() * k][wet])
    d, idx = sea.query(at, k=4)
    w = 1 / np.maximum(d, 1e-6) ** 2
    w /= w.sum(1, keepdims=True)

    def go(f):
        out = (f.ravel()[wet][idx] * w).sum(1)
        return np.where(land, 0.0, out)
    return go, nx, ny


def build(run):
    W = window(S3.format(run, run, 1))
    go, nx, ny = regrid(W)
    with ThreadPoolExecutor(6) as ex:
        got = [x for x in ex.map(lambda k: hour(run, k, W), range(1, HOURS + 1)) if x]
    if len(got) < MIN_HOURS:
        raise OSError(f"only {len(got)} hours of the run of {run:%Y-%m-%d}")
    cents = lambda f, water: [int(x) or (1 if w else 0) for x, w in zip(np.round(go(f) * 100), water)]      # 0/0 means land to the app
    water = go(np.ones_like(W["lat"])) > 0
    return {"source": "NOAA WCOFS", "run": int(run.timestamp()), "south": SOUTH, "west": WEST, "step": STEP, "nx": nx, "ny": ny,
            "t": [g[0] for g in got], "u": [cents(g[1], water) for g in got], "v": [cents(g[2], water) for g in got]}


def main():
    if len(sys.argv) > 2:
        run, out = datetime.strptime(sys.argv[1], "%Y%m%d").replace(hour=3, tzinfo=timezone.utc), Path(sys.argv[2])
    else:
        out, top = OUT, datetime.now(timezone.utc).replace(hour=3, minute=0, second=0, microsecond=0)
        for back in range(3):
            run = top - timedelta(days=back)
            try:
                get(S3.format(run, run, HOURS), 0, 8)      # the last hour is out: so are the others
                break
            except HTTPError as e:
                if e.code not in (403, 404):      # not "not out yet" but trouble: yesterday's run would take the place of today's
                    raise
                continue
        else:
            sys.exit("no WCOFS run of the last three days: file left as it is")
        try:
            if json.loads(out.read_text())["run"] >= int(run.timestamp()):
                print("have the run of", run, "or newer")
                return
        except (OSError, ValueError, KeyError):
            pass
    doc = build(run)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, separators=(",", ":")))
    tmp.replace(out)
    print(f"run {run}: {len(doc['t'])} hours, {doc['nx']} x {doc['ny']}, {out.stat().st_size} bytes")


if __name__ == "__main__":
    main()
