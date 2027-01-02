#!/usr/bin/env python3
"""The tide under each race: NOAA's SF Bay current model (SFBOFS) for the race's hours, set against the
current Typon measured, for the 3D replay's tide map (static/races/tide/<race id>.json).

Past hours come from NOAA's archive on AWS (noaa-nos-ofs-pds): the nowcast file nNNN of the cycle at or
after the hour (cycle 21z: n000 = 15z ... n006 = 21z). Each file is ~57 MB, so each is fetched ONCE and
kept in a cache outside the repo (TIDE_CACHE, default ~/.cache/typon-sfbofs) with the race area cut
from it; reruns read the cache. Delete the .nc files there once the tide files are written, if space matters. The regridding is the live pipeline's own (.github/scripts/fetch_sfbofs.py).

Where Typon's instrument rows carry the measured current (tools/race_tracks.py, inst [.., cur_e, cur_n]),
the model is scaled to it: one factor k per race, least squares of measured against model along her track.
A rerun reuses the grids in an existing tide file (same area and hours), so refitting downloads nothing.
The model says where the tide is stronger (a side, the middle, a point); her log says how strong it was.

    python3 tools/race_tide.py                 # every race in static/races/index.json
    python3 tools/race_tide.py BBS2026-R1      # one race
"""
import json
import math
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / '.github' / 'scripts'))
from fetch_sfbofs import S3_BUCKET, _extract_and_regrid  # noqa: E402  the live pipeline's regrid (P20)

RACES = ROOT / 'static' / 'races'
OUT = RACES / 'tide'
CACHE = Path(os.environ.get('TIDE_CACHE', Path.home() / '.cache' / 'typon-sfbofs'))
STEP = 0.002            # degrees, ~200 m: the live map's grid
MARGIN = 0.012          # degrees round the boats' tracks
BAY = {'south': 37.77, 'north': 37.93, 'west': -122.58, 'east': -122.30}   # always shown: the Bay from Bonita to Berkeley and Richmond
PAD_S = 1800            # the hours from half an hour before the start to half an hour after the finish
CYCLES = (3, 9, 15, 21)


def nowcast_url(h):
    """The archived nowcast file for UTC hour h (a datetime on the hour)."""
    c = next((c for c in CYCLES if c >= h.hour), None)
    day = h if c is not None else h + timedelta(days=1)
    c = 3 if c is None else c
    n = 6 - ((c - h.hour) % 24)
    d = day.strftime('%Y%m%d')
    return f'{S3_BUCKET}/sfbofs/netcdf/{day:%Y/%m/%d}/sfbofs.t{c:02d}z.{d}.fields.n{n:03d}.nc'


def hour_grid(h, bounds):
    """The model's surface current for hour h over bounds: (u, v) in knots, rows south to north."""
    key = f'{h:%Y%m%dT%H}_{bounds["south"]:.3f}_{bounds["north"]:.3f}_{bounds["west"]:.3f}_{bounds["east"]:.3f}.json'
    f = CACHE / key
    if f.exists():
        g = json.loads(f.read_text())
    else:
        CACHE.mkdir(parents=True, exist_ok=True)
        url = nowcast_url(h)
        nc = CACHE / url.rsplit('/', 1)[1]           # kept: races on the same day share their hours
        if not nc.exists():
            print(f'  fetching {nc.name}', file=sys.stderr)
            urllib.request.urlretrieve(url, str(nc) + '.part')
            os.replace(str(nc) + '.part', nc)
        try:
            import netCDF4
            with netCDF4.Dataset(str(nc)) as ds:     # the file's own time must be the hour asked for
                got = netCDF4.num2date(ds.variables['time'][0], ds.variables['time'].units)
            if (got.year, got.month, got.day, got.hour) != (h.year, h.month, h.day, h.hour):
                raise SystemExit(f'{url} is for {got}, not {h}')
            g = _extract_and_regrid(str(nc), 0, bounds=bounds, grid_spacing=STEP)
        except SystemExit:
            nc.unlink(missing_ok=True)
            raise
        if g is None:
            raise SystemExit(f'could not read {url}')
        g = {'u': g['u'], 'v': g['v']}
        f.write_text(json.dumps(g))
    return np.array(g['u']), np.array(g['v'])


def sample(U, V, bounds, lat, lon):
    """Bilinear (u, v) at a point; None off the grid or on land (0/0 is land)."""
    ny, nx = U.shape
    fy = (lat - bounds['south']) / STEP
    fx = (lon - bounds['west']) / STEP
    if not (0 <= fy < ny - 1 and 0 <= fx < nx - 1):
        return None
    y, x = int(fy), int(fx)
    a, b = fy - y, fx - x
    c = [(y, x), (y, x + 1), (y + 1, x), (y + 1, x + 1)]
    if any(U[p] == 0 and V[p] == 0 for p in c):
        return None
    w = [(1 - a) * (1 - b), (1 - a) * b, a * (1 - b), a * b]
    return sum(wi * U[p] for wi, p in zip(w, c)), sum(wi * V[p] for wi, p in zip(w, c))


def fit(own, hours, grids, bounds):
    """k = the measured current against the model along Typon's track (least squares), with the rms
    misfit before and after, in knots. None without measured current."""
    if not own or not own.get('inst') or len(own['inst'][0]) < 4:
        return None
    mm = mk = 0.0
    pairs = []
    for p, i in zip(own['pts'], own['inst']):
        if i[2] is None or i[3] is None:
            continue
        x = (p[0] - hours[0]) / 3600
        if not (0 <= x <= len(hours) - 1):
            continue
        j = min(int(x), len(hours) - 2)
        f = x - j
        s0, s1 = sample(*grids[j], bounds, p[1], p[2]), sample(*grids[j + 1], bounds, p[1], p[2])
        if s0 is None or s1 is None:
            continue
        mu, mv = s0[0] + f * (s1[0] - s0[0]), s0[1] + f * (s1[1] - s0[1])
        pairs.append((i[2], i[3], mu, mv))
        mm += mu * mu + mv * mv
        mk += i[2] * mu + i[3] * mv
    if len(pairs) < 60 or mm == 0:
        return None
    k = float(min(max(mk / mm, 0.5), 2.0))
    rms = lambda s: round(float(math.sqrt(sum((a - s * c) ** 2 + (b - s * d) ** 2 for a, b, c, d in pairs) / len(pairs))), 2)
    return {'k': round(k, 2), 'n': len(pairs), 'rms_model': rms(1.0), 'rms_fitted': rms(k)}


def race_tide(race):
    pts = [p for b in race['boats'] for p in b['pts'] if p[1] is not None and p[2] is not None]
    lat = [p[1] for p in pts]
    lon = [p[2] for p in pts]
    snap = lambda v, d: round(math.floor(v / STEP) * STEP if d < 0 else math.ceil(v / STEP) * STEP, 3)
    bounds = {'south': snap(min(lat) - MARGIN, -1), 'north': snap(max(lat) + MARGIN, 1),
              'west': snap(min(lon) - MARGIN, -1), 'east': snap(max(lon) + MARGIN, 1)}
    bounds = {k: (min if k in ('south', 'west') else max)(v, BAY[k]) for k, v in bounds.items()}
    t0, t1 = race['start'] / 1000 - PAD_S, race['finish'] / 1000 + PAD_S
    h0 = datetime.fromtimestamp(t0 // 3600 * 3600, timezone.utc)
    hours = [h0 + timedelta(hours=i) for i in range(int((t1 - h0.timestamp()) // 3600) + 2)]
    secs = [int(h.timestamp()) for h in hours]
    old = OUT / f'{race["id"]}.json'
    prev = json.loads(old.read_text()) if old.exists() else None
    if prev and prev['bounds'] == bounds and prev['hours'] == secs and prev['step'] == STEP and prev['ny'] == round((bounds['north'] - bounds['south']) / STEP) + 1:
        # the grids already in the repo: a rerun after race_tracks.py (for the fit) downloads nothing
        shape = (prev['ny'], prev['nx'])
        grids = [(np.array(u).reshape(shape) / 100, np.array(v).reshape(shape) / 100) for u, v in zip(prev['u'], prev['v'])]
    else:
        grids = [hour_grid(h, bounds) for h in hours]
    own = next((b for b in race['boats'] if b['name'] == 'Typon' and b.get('source') == 'instruments'), None)
    ny, nx = grids[0][0].shape
    # knots × 100 as integers, row by row from the south-west corner
    pack = lambda a: [int(round(v * 100)) for v in a.ravel()]
    return {'race': race['id'], 'source': 'NOAA SFBOFS nowcast (archive)', 'bounds': bounds, 'step': STEP,
            'nx': nx, 'ny': ny, 'hours': secs, 'unit': 'kn*100',
            'u': [pack(u) for u, _ in grids], 'v': [pack(v) for _, v in grids],
            'fit': fit(own, secs, grids, bounds)}


def main():
    want = set(sys.argv[1:])
    OUT.mkdir(exist_ok=True)
    for r in json.loads((RACES / 'index.json').read_text())['regattas']:
        for race in json.loads((RACES / r['file']).read_text())['races']:
            if want and race['id'] not in want:
                continue
            print(race['id'], file=sys.stderr)
            t = race_tide(race)
            (OUT / f'{race["id"]}.json').write_text(json.dumps(t, separators=(',', ':')))
            print(f'  {len(t["hours"])} h, {t["nx"]}x{t["ny"]}, fit {t["fit"]}', file=sys.stderr)


if __name__ == '__main__':
    main()
