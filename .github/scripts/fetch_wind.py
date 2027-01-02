#!/usr/bin/env python3
"""
The wind forecast for the app, from NOAA's HRRR (3 km, hourly): static/data/wind/grid.json.

One small file for everybody, instead of every phone asking Open-Meteo for 176 points: its free tier counts each
point against a daily limit per internet address, and phones share addresses (P56).

HRRR runs every hour to 18 h, and at 00/06/12/18z to 48 h. Each valid hour is taken from the newest run that has it,
and only fetched again once a run 3 h newer is out: about 1.7 GB a day from the public S3 copy, not from NOAA itself.
Down the coast to Monterey the same fields again in HRRR's own detail (static/data/coast/wind.json): the lee of the Santa Cruz
mountains is a few miles wide and falls between the app's points, 10 km apart. Only HRRR's sea cells count there: a land cell's
wind is that of the trees and would put a false shadow along every shore.
The file has the shape of an Open-Meteo answer (one entry per point, hour 0 = `time`), so the app reads both alike.
"""
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

OUT = Path(__file__).resolve().parents[2] / "static" / "data" / "wind" / "grid.json"
S3 = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.{:%Y%m%d}/conus/hrrr.t{:%H}z.wrfsfcf{:02d}.grib2"
KN = 1.943844
HOUR = timedelta(hours=1)
OLDEST_RUN_H = 5        # no newer run than this (about 4 h is normal): write nothing, and the app goes to its reserve

# the app's grid (WIND_BOUNDS, WIND_NX, WIND_NY in static/js/data-loader.js; tests/test_wind_forecast.py compares)
SOUTH, NORTH, WEST, EAST, NX, NY = 36.40, 38.10, -122.95, -121.80, 11, 16

COAST = OUT.parents[1] / "coast" / "wind.json"
C_SOUTH, C_WEST, C_STEP, C_NX, C_NY = 36.50, -122.85, 0.03, 37, 41

# HRRR's own grid: Lambert conformal, tangent at 38.5 N, upright at 97.5 W
R, LAT0, LON0, LAT1, LON1, STEP, COLS, ROWS = 6371229.0, 38.5, -97.5, 21.138123, -122.719528, 3000.0, 1799, 1059
N = math.sin(math.radians(LAT0))


def _xy(lat, lon):
    f = math.cos(math.radians(LAT0)) * math.tan(math.pi / 4 + math.radians(LAT0) / 2) ** N / N
    rho = R * f / math.tan(math.pi / 4 + math.radians(lat) / 2) ** N
    a = N * math.radians(lon - LON0)
    return rho * math.sin(a), -rho * math.cos(a)


def cell(lat, lon):
    """Column and row, with fractions, of a place in HRRR's grid."""
    x, y = _xy(lat, lon)
    x1, y1 = _xy(LAT1, LON1)
    return (x - x1) / STEP, (y - y1) / STEP


def true_wind(u, v, lon):
    """HRRR's u and v lie along its grid, which leans about 15 deg here: turn them to true east and north."""
    a = N * math.radians(lon - LON0)
    return u * math.cos(a) + v * math.sin(a), -u * math.sin(a) + v * math.cos(a)


def speed_from(u, v):
    """Knots, and where it comes from: u and v say where it goes."""
    return round(math.hypot(u, v) * KN, 1), round(math.degrees(math.atan2(-u, -v))) % 360


def points():
    return [(SOUTH + j * (NORTH - SOUTH) / (NY - 1), WEST + i * (EAST - WEST) / (NX - 1)) for j in range(NY) for i in range(NX)]


def at(field, lat, lon):
    x, y = cell(lat, lon)
    i, j = int(x), int(y)
    a, b = x - i, y - j
    return sum(float(field[(j + q) * COLS + i + p]) * (a if p else 1 - a) * (b if q else 1 - b) for p in (0, 1) for q in (0, 1))


def coast_cells(land):
    """For each point of the coast grid: [(cell of HRRR, weight)] over its sea cells, and the longitude. land: HRRR's LAND field."""
    out = []
    for j in range(C_NY):
        for i in range(C_NX):
            lat, lon = C_SOUTH + j * C_STEP, C_WEST + i * C_STEP
            x, y = cell(lat, lon)
            a, b, k = x - int(x), y - int(y), int(y) * COLS + int(x)
            w = [(k, (1 - a) * (1 - b)), (k + 1, a * (1 - b)), (k + COLS, (1 - a) * b), (k + COLS + 1, a * b)]
            sea = [(c, f) for c, f in w if land[c] < 0.5 and f > 0]
            s = sum(f for _, f in sea)
            out.append(([(c, f / s) for c, f in sea] if s > 0.05 else w, lon))
    return out


def coast_wind(got, cells):
    """[east], [north] in tenths of a knot, toward where it blows, at each point of the coast grid."""
    e, n = [], []
    for w, lon in cells:
        u, v = true_wind(sum(float(got["U"][c]) * f for c, f in w), sum(float(got["V"][c]) * f for c, f in w), lon)
        e.append(round(u * KN * 10)); n.append(round(v * KN * 10))
    return e, n


def get(url, rng=None, tries=3):
    for k in range(tries):
        try:
            with urlopen(Request(url, headers={"User-Agent": "sailing-forecast/1.0", **({"Range": f"bytes={rng}"} if rng else {})}), timeout=40) as r:
                return r.read()
        except HTTPError as e:
            if e.code == 404 or k == tries - 1:
                raise
        except (URLError, TimeoutError, ConnectionError):
            if k == tries - 1:
                raise


def is_out(run, lead):
    try:
        get(S3.format(run, run, lead) + ".idx")
        return True
    except HTTPError:
        return False


def newest(now, lead, hours):
    """The newest run whose file for that lead is out; hours: how many runs to look back."""
    top = now.replace(minute=0, second=0, microsecond=0)
    for back in range(hours):
        run = top - back * HOUR
        if (lead <= 18 or run.hour % 6 == 0) and is_out(run, lead):
            return run
    return None


def fetch(run, lead):
    """([speed kn, from deg true, gust kn] at each point, the coast's wind)."""
    import eccodes
    url = S3.format(run, run, lead)
    starts, names = [], []
    for line in get(url + ".idx").decode().splitlines():
        p = line.split(":")
        starts.append(int(p[1])); names.append(p[3] + ":" + p[4])
    got = {}
    def field(name):
        k = names.index(name)
        h = eccodes.codes_new_from_message(get(url, f"{starts[k]}-{starts[k + 1] - 1}"))
        try:
            shape = [eccodes.codes_get(h, x) for x in ("Ni", "Nj", "LoVInDegrees", "LaDInDegrees", "uvRelativeToGrid", "jScansPositively")]
            if shape != [COLS, ROWS, 360 + LON0, LAT0, 1, 1]:
                raise ValueError(f"HRRR's grid is not the one known here: {shape}")
            return eccodes.codes_get_values(h)
        finally:
            eccodes.codes_release(h)

    for name in ("UGRD:10 m above ground", "VGRD:10 m above ground", "GUST:surface"):
        got[name[0]] = field(name)
    out = []
    for lat, lon in points():
        u, v = true_wind(at(got["U"], lat, lon), at(got["V"], lat, lon), lon)
        s, frm = speed_from(u, v)
        out.append([s, frm, round(max(s, at(got["G"], lat, lon) * KN), 1)])
    try:                                      # the coast is an extra: whatever is wrong with it, the grid everybody uses goes out
        if not CELLS:
            CELLS[:] = coast_cells(field("LAND:surface"))      # four of these run at once: each writes the same list
        near = coast_wind(got, CELLS)
    except Exception as e:
        print("no coast wind for", run, lead, repr(e))
        near = None
    return out, near


CELLS = []      # coast_cells(), once per run of this script


def plan(now, short, long, held):
    """[(valid hour, run)] from this hour on, without a gap. held: {valid hour: run} already in the file, kept unless 3 h behind."""
    out, t = [], now.replace(minute=0, second=0, microsecond=0)
    for _ in range(49):
        runs = [r for r, reach in ((short, 18), (long, 48)) if r and r <= t <= r + reach * HOUR]
        best = max(runs) if runs else None
        have = held.get(t)
        if have and (best is None or best - have < 3 * HOUR):
            best = have
        if best is None:
            break
        out.append((t, best)); t += HOUR
    return out


def save(path, doc):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, separators=(",", ":")))
    tmp.replace(path)


def main(now=None):
    now = now or datetime.now(timezone.utc)
    held, data, coast = {}, {}, {}
    try:
        was = json.loads(COAST.read_text())
        if [was[k] for k in ("south", "west", "step", "nx", "ny")] == [C_SOUTH, C_WEST, C_STEP, C_NX, C_NY]:
            coast = {t: (r, e, n) for t, r, e, n in zip(was["t"], was["runs"], was["e"], was["n"])}
    except (OSError, ValueError, KeyError, TypeError) as e:
        print("no earlier coast file to build on:", repr(e))
    try:
        old = json.loads(OUT.read_text())
        t0 = datetime.fromisoformat(old["points"][0]["current"]["time"] + "+00:00")
        for h, run in enumerate(old["runs"]):
            t = t0 + h * HOUR
            held[t] = datetime.fromisoformat(run + "+00:00")
            data[t] = [[p["hourly"][k][h] for k in KEYS] for p in old["points"]]
    except (OSError, ValueError, KeyError, IndexError, TypeError) as e:
        print("no earlier file to build on:", repr(e))
        held, data = {}, {}
    short, long = newest(now, 18, 8), newest(now, 48, 14)
    hours = plan(now, short, long, held)
    if not hours or now - hours[0][1] > OLDEST_RUN_H * HOUR or len(hours) < 30:
        sys.exit(f"no usable HRRR run (18 h: {short}, 48 h: {long}, hours: {len(hours)}): file left as it is")
    sec = lambda t: int(t.timestamp())
    todo = [(t, r) for t, r in hours if held.get(t) != r or coast.get(sec(t), [0])[0] != sec(r)]
    print(f"runs {short} and {long}: {len(todo)} of {len(hours)} hours to fetch")
    with ThreadPoolExecutor(4) as ex:
        for (t, r), (got, near) in zip(todo, ex.map(lambda x: fetch(x[1], round((x[0] - x[1]) / HOUR)), todo)):
            data[t] = got
            if near:
                coast[sec(t)] = (sec(r), *near)      # else an earlier run's, if there is one
    iso = "%Y-%m-%dT%H:%M"
    pts = []
    for k in range(NX * NY):
        cols = [[data[t][k][c] for t, _ in hours] for c in range(3)]
        pts.append({"current": {"time": hours[0][0].strftime(iso), **{n: c[0] for n, c in zip(KEYS, cols)}}, "hourly": dict(zip(KEYS, cols))})
    save(OUT, {"source": "NOAA HRRR", "fetched_at": now.strftime("%Y-%m-%d %H:%M UTC"), "runs": [r.strftime(iso) for _, r in hours], "points": pts})
    print(f"wrote {OUT.stat().st_size} bytes, {len(hours)} hours from {hours[0][0]:%a %H}z")
    have = []
    for t, _ in hours:                        # in one piece, from now on
        if sec(t) not in coast:
            break
        have.append(sec(t))
    if len(have) < 2:
        print("no coast wind: that file is left as it is")
        return
    save(COAST, {"source": "NOAA HRRR", "south": C_SOUTH, "west": C_WEST, "step": C_STEP, "nx": C_NX, "ny": C_NY, "t": have,
                 **{k: [coast[t][c] for t in have] for c, k in enumerate(("runs", "e", "n"))}})


KEYS = ("wind_speed_10m", "wind_direction_10m", "wind_gusts_10m")

if __name__ == "__main__":
    main()
