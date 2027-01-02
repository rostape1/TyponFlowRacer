#!/usr/bin/env python3
"""The hourly wind file (.github/scripts/fetch_wind.py): its places, its directions, which run each hour comes from."""
import contextlib
import json
import math
import re
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".github" / "scripts"))
import fetch_wind as W

bad = 0


def ok(what, yes):
    global bad
    bad += not yes
    print("  ok  " if yes else "  FAIL", what)


# the cells eccodes itself finds nearest to these places in HRRR's own files (26 Dec 2026)
for lat, lon, i, j in ((37.8, -122.45, 177, 602), (36.4, -122.95, 149, 556), (38.1, -121.8, 199, 607)):
    x, y = W.cell(lat, lon)
    ok(f"{lat} {lon} is in cell {i} {j}", abs(x - i) <= 0.5 and abs(y - j) <= 0.5)
u, v = W.true_wind(0, 10, -122.45)
ok("up the grid is 15 deg west of north here", abs(math.degrees(math.atan2(u, v)) + 15.5) < 0.2 and abs(math.hypot(u, v) - 10) < 1e-9)
ok("and north itself in the middle of the country", abs(W.true_wind(0, 10, -97.5)[0]) < 1e-9)
js = (ROOT / "static/js/data-loader.js").read_text()
b = {k: float(x) for k, x in re.findall(r"(south|north|west|east): (-?[\d.]+)", re.search(r"WIND_BOUNDS = \{.*?\}", js).group())}
n = [int(re.search(rf"WIND_{k} = (\d+)", js).group(1)) for k in ("NX", "NY")]
ok("the app's own grid", [b["south"], b["north"], b["west"], b["east"], *n] == [W.SOUTH, W.NORTH, W.WEST, W.EAST, W.NX, W.NY])

H = timedelta(hours=1)
now = datetime(2026, 12, 26, 20, 20, tzinfo=timezone.utc)
top, short, long = now.replace(minute=0), now.replace(hour=19, minute=0), now.replace(hour=12, minute=0)
p = W.plan(now, short, long, {})
ok("from this hour, the short run to its 18 h, then the long one to its 48 h", p[0] == (top, short) and p[17] == (top + 17 * H, short) and p[18][1] == long and p[-1][0] == long + 48 * H)
ok("no hour left out", all(b[0] - a[0] == H for a, b in zip(p, p[1:])))
held = dict(p)
ok("an hour later nothing is fetched again", all(held.get(t) == r for t, r in W.plan(now + H, short + H, long, held)[:17]))
ok("a run 3 h newer is", W.plan(now + 3 * H, short + 3 * H, long, held)[0][1] == short + 3 * H)
ok("no run, no hours", W.plan(now, None, None, {}) == [])
ok("air going north and east is a wind from the south west", W.speed_from(5, 5) == (13.7, 225) and W.speed_from(0, 10)[1] == 180)
x, y = W.cell(37.8, -122.45)


class Slope:                                     # one number per column and 1000 per row: a mixed-up corner shows
    def __getitem__(self, k):
        return k % W.COLS + 1000 * (k // W.COLS)


ok("between cells, each way by its own share", abs(W.at(Slope(), 37.8, -122.45) - (x + 1000 * y)) < 1e-6)

# two hourly runs of the whole job with the downloads replaced: the value is the hour of the day it is for
# down the coast a land cell never counts where there is a sea cell: its wind is the trees'
land = [0] * (W.COLS * W.ROWS)
x, y = W.cell(W.C_SOUTH, W.C_WEST)
k0 = int(y) * W.COLS + int(x)
land[k0] = 1
first = W.coast_cells(land)[0][0]
ok("a land cell is left out and the weights still add up", k0 not in [c for c, _ in first] and abs(sum(f for _, f in first) - 1) < 1e-9)
U, V = {c: 0.0 for c, _ in first}, {c: 5.0 for c, _ in first}
e, n = W.coast_wind({"U": U, "V": V}, [(first, W.LON0)])
ok("a wind toward the north on the grid's own meridian is one", e == [0] and n == [97])

with tempfile.TemporaryDirectory() as d:
    W.OUT, W.COAST, asked, quiet = Path(d) / "grid.json", Path(d) / "coast.json", [], open("/dev/null", "w")
    W.fetch = lambda run, lead: asked.append(lead) or ([[(run + lead * H).hour, 270, 30]] * (W.NX * W.NY), ([(run + lead * H).hour * 10] * (W.C_NX * W.C_NY), [0] * (W.C_NX * W.C_NY)))
    run = {"short": short, "long": long}
    W.newest = lambda now, lead, hours: run["short" if lead == 18 else "long"]

    def job(at):
        with contextlib.redirect_stdout(quiet):
            W.main(at)
        f = json.loads(W.OUT.read_text()); p0 = f["points"][0]; h0 = datetime.fromisoformat(p0["current"]["time"]).hour
        return f, all(s == (h0 + i) % 24 for i, s in enumerate(p0["hourly"]["wind_speed_10m"])), h0

    f, right, h0 = job(now)
    ok("the file starts now, each hour its own", right and h0 == 20 and f["runs"][0] == "2026-12-26T19:00")
    asked.clear(); f, right, h0 = job(now + H)
    ok("an hour on: hours kept are not moved, nothing asked twice", right and h0 == 21 and not asked)
    k = json.loads(W.COAST.read_text())
    ok("the coast file has the same hours and runs", len(k["t"]) == len(f["runs"]) == len(k["e"]) == len(k["n"]) and [datetime.fromtimestamp(x, timezone.utc).strftime("%Y-%m-%dT%H:%M") for x in k["runs"]] == json.loads(W.OUT.read_text())["runs"])
    ok("and each hour its own wind", all(e[0] == datetime.fromtimestamp(t, timezone.utc).hour * 10 for t, e in zip(k["t"], k["e"])))
    before = W.OUT.read_text()
    try:
        job(now + 7 * H); stopped = False
    except SystemExit:
        stopped = True
    ok("only an old run: the file is left alone", stopped and W.OUT.read_text() == before)
    # the coast part fails (NOAA renames a record): the grid still goes out, and the coast keeps the hours it has
    whole, W.fetch = W.fetch, lambda run, lead: (whole(run, lead)[0], None)
    run["short"] += 4 * H; f, right, h0 = job(now + 4 * H); k = json.loads(W.COAST.read_text())
    ok("no coast wind: the grid is made all the same", right and f["runs"][0] == run["short"].strftime("%Y-%m-%dT%H:%M"))
    ok("and the coast shows its own, older run", k["runs"][0] == int(short.timestamp()) and k["t"][0] == int((now + 4 * H).replace(minute=0, second=0, microsecond=0).timestamp()))
print("all passed" if not bad else f"{bad} failed")
sys.exit(bad > 0)
