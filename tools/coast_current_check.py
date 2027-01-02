#!/usr/bin/env python3
"""
Why no current south of Pacifica is in the race plan: NOAA's West Coast model (WCOFS) against the one buoy we found that
measures the surface current there, 46236 in Monterey Bay (1 m down, NDBC keeps its last 45 days). Result: docs/navigator.md,
Spinnaker Cup. Before such a current goes back in, it has to beat "none" here. Needs numpy and h5py; 17 MB a day from NOAA's S3.
  python tools/coast_current_check.py 2027-01-02 15        the 15 days to that one
"""
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.request import Request, urlopen

import h5py
import numpy as np

KN = 1.943844
MODEL = "https://noaa-nos-ofs-pds.s3.amazonaws.com/wcofs/netcdf/{0:%Y/%m/%d}/wcofs.t03z.{0:%Y%m%d}.stations.nowcast.nc"
BUOY = "https://www.ndbc.noaa.gov/data/realtime2/46236.adcp"
LAT, LON, DEPTH = 36.760, -121.949, 1.0


def get(url):
    with urlopen(Request(url, headers={"User-Agent": "sailing-forecast/1.0"}), timeout=90) as r:
        return r.read()


def day(d):
    """NOAA's own station file: time, surface current, wind, east + i north in kn"""
    with tempfile.NamedTemporaryFile(suffix=".nc") as f:
        f.write(get(MODEL.format(d)))
        f.flush()
        with h5py.File(f.name) as h:
            i = int(np.argmin(np.hypot(h["lat_rho"][:] - LAT, h["lon_rho"][:] - LON)))
            epoch = datetime.fromisoformat(h["ocean_time"].attrs["units"].decode().split("since")[1].strip()[:19]).replace(tzinfo=timezone.utc)
            s, c, hc, deep = h["s_rho"][:], h["Cs_r"][:], h["hc"][()], h["h"][i]
            z = deep * (hc * s + deep * c) / (hc + deep)
            at = lambda k: np.array([np.interp(-DEPTH, z, r) for r in h[k][:-1, i]])
            turn = np.exp(1j * h["angle"][i]) * KN
            return h["ocean_time"][:-1] + epoch.timestamp(), (at("u") + 1j * at("v")) * turn, (h["Uwind"][:-1, i] + 1j * h["Vwind"][:-1, i]) * turn


def buoy():
    t, w = [], []
    for p in (x.split() for x in get(BUOY).decode().splitlines() if x[0] != "#"):
        if "MM" not in p[5:8]:
            a = np.radians(float(p[6]))
            t.append(datetime(*map(int, p[:5]), tzinfo=timezone.utc).timestamp())
            w.append(float(p[7]) / 100 * KN * (np.sin(a) + 1j * np.cos(a)))
    o = np.argsort(t)
    return np.array(t)[o], np.array(w)[o]


def pushed(wind, current):
    """how hard the wind of the last 6 h moves the water"""
    x, y = np.convolve(wind, np.ones(7) / 7)[:len(wind)][6:], current[6:]
    x, y = x - x.mean(), y - y.mean()
    b = np.vdot(x, y) / np.vdot(x, x).real
    return f"{abs(b) * 100:.1f}% of the wind, {-np.degrees(np.angle(b)):.0f} degrees to its right"


def main():
    end, n = datetime.fromisoformat(sys.argv[1]), int(sys.argv[2])
    with ThreadPoolExecutor(5) as ex:
        t, m, w = (np.concatenate(x) for x in zip(*ex.map(day, [end - timedelta(days=i) for i in range(n - 1, -1, -1)])))
    to, o = buoy()
    h = np.arange(max(t[0], to[0]), min(t[-1], to[-1]), 3600)
    h = h[[abs(to - x).min() < 4000 for x in h]]
    hourly = lambda a, b: np.interp(h, a, b.real) + 1j * np.interp(h, a, b.imag)
    m, w, o = hourly(t, m), hourly(t, w), hourly(to, o)
    rms = lambda x: np.sqrt(np.mean(abs(x) ** 2))
    k = np.vdot(m, o).real / np.vdot(m, m).real
    print(f"{len(h)} hours. Measured: median {np.median(abs(o)):.2f} kn, 95% under {np.percentile(abs(o), 95):.2f}, most {abs(o).max():.2f}")
    print(f"error in kn: the model as it is {rms(m - o):.2f}, the best share of it ({k:.2f}) {rms(k * m - o):.2f}, no current at all {rms(o):.2f}")
    print("model:   ", pushed(w, m))
    print("measured:", pushed(w, o))


if __name__ == "__main__":
    main()
