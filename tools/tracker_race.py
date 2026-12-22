#!/usr/bin/env python3
"""A race from a race tracker's download, for the 3D replay, when the Pi logged nothing that day.

    python3 tools/tracker_race.py <download.txt> --label "Spring race" [--id trk-2026-04-25] [--rename "Io=IO" ...]

One race per file: a download holding several days is split by day first (one file per race).

The download (a text file of tracks: '// Start of track <sail> <NAME>//AT enabled at: ..._<mmsi>//
Z_FINH_Start:_<date>_<time>_<epoch>_Finish:_<date>_<time>_<epoch>//...' then '<date>_<time>_<lat>_<lon>'
fixes every ~30 s) has positions only. The times written out are the club's local time; the epochs beside
them are not to be trusted (in the April 2026 file they were 3 h out), so they are ignored.

Everything else is estimated, and the race file says so (race['source'] = 'tracker'):
  - speed and heading: over the ground, from the fixes either side of each one;
  - the wind: Open-Meteo's hindcast (10 m, hourly, inside and outside the Gate, mixed by longitude), its
    direction corrected by the fleet's own tacks and gybes: the middle of the courses either side of each one
    points into the wind (or away from it), a far better reading than the model's near the Gate;
  - TWA, upwind/reach/downwind, and so the sail trim, from that wind, upwind no closer than MIN_TWA;
  - heel, from TWA and wind speed (a rough curve for a ~40-50 ft keelboat), to the leeward side.
No % of ORC: there is no boat speed through the water to score. The page's 'who is ahead' uses the boats'
progress along Typon's own track instead of the wind (replay3d.html, whoAhead).

Writes static/races/<id>.json, a regatta of one race with every boat in the file, and lists it in
static/races/index.json (race_tracks.py keeps entries marked "source": "tracker" when it rewrites that).
"""
import argparse, datetime as dt, json, math, os, re, statistics, sys, urllib.request
from zoneinfo import ZoneInfo

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RACES_DIR = os.path.join(REPO, 'static', 'races')
TZ = 'America/Los_Angeles'
OWN = 'Typon'
PRESTART_S = 180                 # as race_tracks.py: the countdown's minutes before the gun
WIND_AT = [(37.81, -122.47), (37.79, -122.65)]   # Open-Meteo: inside the Gate, and offshore
FIELDS = ['t', 'lat', 'lon', 'pct', 'twa', 'tws', 'spd', 'mode', 'tgt_twa', 'tgt_spd']
KN = 1 / 0.514444
MIN_TWA = 38                     # the closest a boat is drawn to the wind (see main)


def wrap(a):
    return (a + 540) % 360 - 180


def parse(path, tz):
    z = ZoneInfo(tz)
    epoch = lambda d, t: int(dt.datetime.fromisoformat(f'{d}T{t}').replace(tzinfo=z).timestamp())
    boats = []
    for chunk in open(path).read().split('// Start of track ')[1:]:
        head = re.match(r'(\S+) (.+?)\s*//', chunk)   # a name can hold one slash: LUCKY DUCK (J/90)
        mmsi = re.search(r'_(\d{9})\s*//', chunk)
        # 'Z_FINH_Start' in the 2025-26 files, 'Z_ FINH_Start' in the 2024 ones
        fin = re.search(r'Z_\s*FINH_Start:_(\S+?)_(\d\d:\d\d:\d\d)_\d+_Finish:_(\S+?)_(\d\d:\d\d:\d\d)_\d+', chunk)
        fixes = re.findall(r'(\d{4}-\d\d-\d\d)_(\d\d:\d\d:\d\d)_(-?\d+\.\d{6})_(-?\d+\.\d{6})', chunk)
        pts = sorted({epoch(d, t): (float(la), float(lo)) for d, t, la, lo in fixes}.items())
        raw = re.sub(r'^usa\d+\s+', '', re.sub(r'\s*\(.*?\)', '', head.group(2)), flags=re.I)   # class in brackets dropped; and a 'usa52 ' sail prefix (2024 files)
        name = ' '.join(w if re.fullmatch(r'[IVX]+', w) else w.capitalize() for w in raw.split())
        boats.append(dict(sail=head.group(1), name=name, mmsi=int(mmsi.group(1)) if mmsi else None,
                          start=epoch(fin.group(1), fin.group(2)) if fin else None,
                          finish=epoch(fin.group(3), fin.group(4)) if fin else None,
                          pts=[(t, la, lo) for t, (la, lo) in pts]))
    return boats


def metres(a, b):
    c = math.cos(math.radians(a[1]))
    return math.hypot((b[2] - a[2]) * c, b[1] - a[1]) * 111320


def bearing(a, b):
    c = math.cos(math.radians(a[1]))
    return (math.degrees(math.atan2((b[2] - a[2]) * c, b[1] - a[1])) + 360) % 360


def motion(pts):
    """[(sog kn, cog deg)] per fix, from its neighbours (centred), None where they are too far apart."""
    out = []
    for i in range(len(pts)):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        dts = b[0] - a[0]
        out.append((metres(a, b) / dts * KN, bearing(a, b)) if 0 < dts <= 150 and metres(a, b) > 3 else (None, None))
    return out


def model_wind(date, tz):
    """Open-Meteo's hourly 10 m wind at WIND_AT: [[(epoch, kn, from deg)] per place]."""
    q = ('https://archive-api.open-meteo.com/v1/archive?latitude=' + ','.join(str(p[0]) for p in WIND_AT)
         + '&longitude=' + ','.join(str(p[1]) for p in WIND_AT) + f'&start_date={date}&end_date={date}'
         + '&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=kn&timezone=' + tz)
    with urllib.request.urlopen(q, timeout=30) as r:
        d = json.load(r)
    z = ZoneInfo(tz)
    return [[(int(dt.datetime.fromisoformat(t).replace(tzinfo=z).timestamp()), s, w)
             for t, s, w in zip(h['hourly']['time'], h['hourly']['wind_speed_10m'], h['hourly']['wind_direction_10m'])]
            for h in d]


def model_at(rows, t, lon):
    """The model's (kn, deg) at time t, mixed between the two places by longitude."""
    def one(r):
        i = max(0, min(len(r) - 2, next((k for k in range(len(r) - 1) if r[k + 1][0] > t), len(r) - 2)))
        a, b = r[i], r[i + 1]
        f = max(0.0, min(1.0, (t - a[0]) / (b[0] - a[0])))
        return a[1] + (b[1] - a[1]) * f, (a[2] + wrap(b[2] - a[2]) * f) % 360
    (s0, w0), (s1, w1) = one(rows[0]), one(rows[1])
    f = max(0.0, min(1.0, (lon - WIND_AT[0][1]) / (WIND_AT[1][1] - WIND_AT[0][1])))
    return s0 + (s1 - s0) * f, (w0 + wrap(w1 - w0) * f) % 360


def turns(pts, mot, rows):
    """[(t, offset deg)]: at each tack or gybe, the wind the middle of the two courses gives, less the
    model's. A turn: the course 45 s after it differs from 45 s before by 60-130 deg, steady either side
    (each within 20 deg of the next fix's), at over 3 kn."""
    out = []
    by_t = {p[0]: (p, m) for p, m in zip(pts, mot)}
    ts = [p[0] for p in pts]
    def at(t):
        k = min(range(len(ts)), key=lambda k: abs(ts[k] - t))
        return (mot[k], pts[k]) if abs(ts[k] - t) <= 20 else (None, None)
    for i, p in enumerate(pts):
        (m0, _), (m1, _) = at(p[0] - 45), at(p[0] + 45)
        if not m0 or not m1 or m0[1] is None or m1[1] is None or m0[0] < 3 or m1[0] < 3:
            continue
        (n0, _), (n1, _) = at(p[0] - 75), at(p[0] + 75)
        if not n0 or not n1 or n0[1] is None or n1[1] is None:
            continue
        if abs(wrap(n0[1] - m0[1])) > 20 or abs(wrap(n1[1] - m1[1])) > 20:
            continue
        turn = wrap(m1[1] - m0[1])
        if not 60 <= abs(turn) <= 130:
            continue
        mid = (m0[1] + turn / 2) % 360
        _, mw = model_at(rows, p[0], p[2])
        cand = min((mid, (mid + 180) % 360), key=lambda w: abs(wrap(w - mw)))
        if abs(wrap(cand - mw)) <= 50 and (not out or p[0] - out[-1][0] > 90):
            out.append((p[0], wrap(cand - mw)))
    return out


def heel_for(twa, tws, spd):
    """A rough heel, degrees, unsigned: most upwind, less on a reach, little downwind."""
    if twa is None or tws is None or spd is None or spd < 1.5:
        return 0.0
    full = min(24.0, 1.7 * tws + 2)
    return round(full * max(0.15, min(1.0, (150 - twa) / 90)), 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('file')
    ap.add_argument('--label', help='the race name in the picker (default: the date)')
    ap.add_argument('--id', help='regatta and race id (default: trk-<date>)')
    ap.add_argument('--rename', action='append', default=[], metavar='OLD=NEW',
                    help='a boat name as the tracker spells it = as it should read (repeatable): "Io=IO"')
    a = ap.parse_args()
    boats = parse(a.file, TZ)
    names = dict(r.split('=', 1) for r in a.rename)
    for bt in boats: bt['name'] = names.get(bt['name'], bt['name'])
    own = next((b for b in boats if b['name'] == OWN), None)
    if not own or not own['start'] or not own['finish']:
        sys.exit(f'{a.file}: no track with a start and finish for {OWN}')
    gun, finish = own['start'], own['finish']
    date = dt.datetime.fromtimestamp(gun, ZoneInfo(TZ)).date().isoformat()
    rid = a.id or f'trk-{date}'
    label = a.label or dt.datetime.fromtimestamp(gun, ZoneInfo(TZ)).strftime('%a %-d %b %Y')
    rows = model_wind(date, TZ)

    # the wind's direction: the model's, plus the fleet's own reading at its tacks and gybes (the median of
    # those within 10 min, else the nearest within 40 min, else none)
    offs = sorted(o for b in boats for o in turns(b['pts'], motion(b['pts']), rows) if gun - 600 <= o[0] <= finish)
    def twd_at(t, lon):
        s, w = model_at(rows, t, lon)
        near = [o for tt, o in offs if abs(tt - t) <= 600]
        if not near:
            c = min(offs, key=lambda o: abs(o[0] - t), default=None)
            near = [c[1]] if c and abs(c[0] - t) <= 2400 else []
        return s, (w + (statistics.median(near) if near else 0)) % 360

    races_boats, finishes = [], {}
    for b in sorted(boats, key=lambda b: b['name'] != OWN):
        mot = motion(b['pts'])
        rows_b, inst, pre, pre_inst = [], [], [], []
        for p, (sog, cog) in zip(b['pts'], mot):
            if p[0] < gun - PRESTART_S or p[0] > finish:
                continue
            tws, twd = twd_at(p[0], p[2])
            twa = None if cog is None else round(abs(wrap(cog - twd)))
            mode = None if twa is None else 'u' if twa < 75 else 'd' if twa > 115 else 'r'
            side = 0 if cog is None else (1 if wrap(cog - twd) > 0 else -1)   # + = wind from port, heeled to starboard
            # Upwind, the course over the ground can point closer to the wind than any boat sails: a foul tide
            # under her (the ebb out of the Gate) sets her up to windward. The boat is drawn at no less than
            # MIN_TWA, her bow that much off the wind, crabbing along her track.
            hdg = cog
            if mode == 'u' and twa < MIN_TWA:
                twa, hdg = MIN_TWA, (twd + side * MIN_TWA) % 360
            row = [p[0], round(p[1], 6), round(p[2], 6), None, twa, round(tws, 1), None if sog is None else round(sog, 2), mode, None, None]
            ins = [round(side * heel_for(twa, tws, sog), 1), None if hdg is None else round(hdg)]
            (rows_b if p[0] >= gun else pre).append(row)
            (inst if p[0] >= gun else pre_inst).append(ins)
        if not rows_b:
            continue
        e = dict(name=b['name'], mmsi=b['mmsi'], source='tracker', pts=rows_b, inst=inst)
        if pre:
            e['pre'] = dict(pts=pre, inst=pre_inst)
        races_boats.append(e)
        if b['name'] != OWN and b['finish']:
            finishes[b['name']] = b['finish'] * 1000
    starts = sorted({b['start'] for b in boats if b['start']})
    race = dict(id=rid, label=label + ' (tracker)', start=gun * 1000, finish=finish * 1000, source='tracker',
                boats=races_boats, finishes=finishes,
                starts={b['name']: b['start'] * 1000 for b in boats if b['start']},
                wind_note=f'{len(offs)} tacks and gybes set the wind direction')
    doc = dict(series=rid, name=label, generated=dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
               fields=FIELDS, timezone=TZ, inst_fields=['heel', 'hdg'],
               note='From a race tracker: positions every ~30 s for every boat. Speed and heading over the ground; '
                    'wind from Open-Meteo, its direction set by the fleet\'s tacks and gybes; TWA, heel and trim '
                    'estimated from it; no % of ORC. tools/tracker_race.py.',
               races=[race])
    os.makedirs(RACES_DIR, exist_ok=True)
    out = os.path.join(RACES_DIR, f'{rid}.json')
    with open(out, 'w') as f:
        json.dump(doc, f, separators=(',', ':'))
    idx_path = os.path.join(RACES_DIR, 'index.json')
    idx = json.load(open(idx_path)) if os.path.exists(idx_path) else dict(regattas=[])
    idx['regattas'] = [r for r in idx['regattas'] if r['id'] != rid] + [dict(id=rid, name=label, file=f'{rid}.json', source='tracker')]
    with open(idx_path, 'w') as f:
        json.dump(idx, f, indent=1)
    print(f'wrote {os.path.relpath(out, REPO)} ({os.path.getsize(out) / 1024:.0f} KB): {len(races_boats)} boats, '
          f'{len(offs)} tacks/gybes for the wind, starts {[dt.datetime.fromtimestamp(s, ZoneInfo(TZ)).strftime("%H:%M") for s in starts]}')


if __name__ == '__main__':
    main()
