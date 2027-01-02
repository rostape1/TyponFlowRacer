#!/usr/bin/env python3
"""The Big Boat Series' own course list into static/races/courses-bbs2026.json: the app's picker and planner.

Source: RegattaLog's "Rolex BBS 2026 Marks and Courses" (regattalog.com/courses/StFYC/RBB26), read 2 Jan 2027. It says
itself that it is for illustration and that the sailing instructions rule: read the new ones each September.
    python3 tools/bbs_courses.py        # replaces the courses without a `race`, `title`; the rest of the file stays
LIST: number, start, marks each with the side to leave it (p/s; G: a gate), finish, printed length in nm.

Where the list contradicts itself (docs/navigator.md):
- 1: two places. Boats rounded within 30 to 80 m of 37.8109 in R3, R5 and R6, and none went to the one off Crissy Field (37.8082): the first is used.
- 8, 19: each has a second place that does not fit its own description (1.13 nm from Point Blunt; off Point Diablo). 9: the place nearer its description.
- 16o is left out of the names, being 16's offset. "GGB" and "GGB-S" in the drawing are the bridge: our closed south tower covers it.
"""
import json
import math
from pathlib import Path

LIST = """
2 RD 16s 16os 15s Xs 1p RD 6.1
3 RD 16s 16os 17s Xs 12p 1p RD 9.3
4 RD 16s 16os 12p 15p Xs 1p RD 7.1
5 RD 16s 16os 17p 12p Xs 12p 1p RD 10.2
6 RD 16s 16os 15s 1p 15s 1p RD 8.9
7 RD 16s 16os 15s 1p RD 5.3
8 RD 16s 16os 12s Xs 1p RD 6.4
9 RD 1s 12p 15p 17s Xs 1p RD 6.9
10 TS Wp Wop G Wp Wop TS 4.5
11 TS Ws Wos G Ws Wos TS 4.5
12 TI 6p G 6p TI 13.8
13 TI 1p G 6p TI 15.8
14 TI 9p G 9p TI 12.5
15 TI 22p 21s 1p RD 10.1
16 TI 16s 16os 7s 1p RD 12.5
17 TI 19p 21s 1p RD 13.3
18 TI 22p 6p 18p 19p 1p RD 14.3
19 TI 22p 8p 19p 1p RD 15.3
20 TI 16s 16os 8p 19p 1p RD 14.7
21 TI 22p 18p 8p 19p 1p RD 16.4
22 TI 19p 8p 19p 1p RD 18.4
23 TS 19p 21s 16s 16os 9p 19p 1p RD 20.1
24 TI PBp 8p 19p 1p RD 22.8
25 TS 16s 16os 8p 22p 6p 18p 19p 1p RD 19.7
26 TS 16s 16os 8p 19p 18p 1p RD 18.8
27 TS Wp Wop G 19p 1p RD 9.8
30 ALZ Wp Wop G Wp Wop ALZ 4.5
31 ALZ Wp Wop G Wp Wop 1p RD 4.3
32 ALZ Ws Wos G Ws Wos ALZ 4.5
33 ALZ 19p 7s 1p RD 11.7
34 ALZ PBp 7s 1p RD 16.1
35 ALZ 19p 7s 22p 7s 1p RD 18
36 ALZ PBp 7s 19p 1p RD 19.6
37 ALZ 16s 16os 18p 16s 16os 18p 19p 1p RD 20.6
38 ALZ 16s 16os 8p 22p 6p 18p 19p 1p RD 17.7
39 ALZ PBp 18p 12p 15p 7s 1p RD 22.4
40 ALZ PBp 7s 22p 7s 1p RD 22.4
41 ALZ 19p 7s 22p Xp 8p 9p 7s 1p RD 23.7
42 ALZ Wp Wop G 19p 1p RD 7.6
43 ALZ 16s 16os G 16s 16os ALZ 7.8
60 RD PBp OBs PBp B3s PBp 1p RD 16
61 RD PBp OBs R8s 1p RD 16.7
62 RD PBp OBs B3s PBp 21s 1p RD 21
63 RD PBp 18p PBp 1p RD 22.2
64 RD PBp OBs B3s PBp 22p PBp RD 23.5
65 RD PBp OBs 41s OBs B3s PBp RD 23.9
66 RD PBp OBs B3s PBp Ap 18p 16s 16os 17p 12p 1p RD 26.2
67 RD PBp TEp PBp 1p RD 25.2
68 RD PBp OBp PBp OBp Ap 18p 24p PBp RD 33.9
69 RD PBp OBs 41s PBp Ap 18p 24p PBp RD 33.9
70 RD PBp OBs 41s PBp Ap 18p 24p PBp RD 34.1
71 RD PBp 9p PBp Ap 18p 24p PBp RD 35.7
72 RD PBp OBs 41s PBp Ap TEp 24p PBp RD 34.9
73 RD PBp 18p 30p PBp Ap 18p 16s 16os RD 37.3
74 RD 19p 24p 30p 21s 16s 16os 1p RD 20.6
75 RD 16s 16os TEp 30p 21s 16s 16os 1p RD 20.3
76 RD 19p TEp 30p 21s 16s 16os 1p RD 22.8
77 RD 19p 18p 30p 21s 19p Ap 18p 16s 16os 1p RD 30.8
"""
START = {'RD': ('St. Francis YC', 37.8093, -122.4460), 'TS': ('west of Treasure Island', 37.8201, -122.3830),
         'TI': ('north of Treasure Island', 37.8515, -122.3750), 'ALZ': ('Alcatraz', 37.8262, -122.4290)}
MARK = {'1': ('Anita Rock', 37.8109, -122.4570), '6': ('Fort Mason', 37.8113, -122.4310), '7': ('North Channel 2', 37.8333, -122.3960),
        '8': ('North Channel 4', 37.8470, -122.3960), '9': ('Harding Rock east', 37.8372, -122.4390), '12': ('Little Harding', 37.8435, -122.4533),
        '15': ('Yellow Bluff', 37.8393, -122.4660), '16': ('Blackaller', 37.8095, -122.4670), '16o': ('Blackaller offset', 37.8118, -122.4671),
        '17': ('Harding Rock', 37.8382, -122.4460), '18': ('Blossom Rock', 37.8184, -122.4030), '19': ('Point Diablo', 37.8209, -122.4957),
        '21': ('North Channel 1', 37.8320, -122.4090), '22': ('Point Cavallo', 37.8241, -122.4620), '24': ('North Channel 6', 37.8609, -122.3960),
        '30': ('Southampton Shoal', 37.9162, -122.4220), '41': ('Bonita Channel', 37.8336, -122.5680), 'A': ('St. Francis outer buoy', 37.8108, -122.4450),
        'B3': ('Government mark', 37.8265, -122.5509), 'OB': ('Ocean Beach', 37.7715, -122.5359), 'PB': ('Four Fathom Bank', 37.8125, -122.5410),
        'R8': ('Ship Channel 8', 37.7754, -122.5870), 'TE': ('Treasure Island', 37.8385, -122.3744), 'X': ('Golden Gate YC', 37.8111, -122.4430)}
UP, GATE = 1.25, 0.3        # nm upwind of the start: the windward mark, set on the day, and the gate (toward the first mark)
SAILED = {'62': 'BBS 2026 R1', '30': 'BBS 2026 R2', '34': 'BBS 2026 R3', '10': 'BBS 2026 R4', '19': 'BBS 2026 R5', '33': 'BBS 2026 R6'}


def nm(a, b):
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(37.82))) * 60.04


def toward(a, b, d):
    f = d / nm(a, b)
    return round(a[0] + f * (b[0] - a[0]), 5), round(a[1] + f * (b[1] - a[1]), 5)


def course(line):
    n, s, *codes, f, length = line.split()
    place, *start = START[s]
    marks, names, at, sailed, windy = [], [], start, 0, False
    for c in codes:
        code, side = (c, '') if c == 'G' else (c[:-1], c[-1].upper())
        if code == 'Wo':
            continue                            # 90 m beside the windward mark
        if code in ('W', 'G'):
            windy = windy or codes[0][0] == 'W'
            m = {'name': 'Windward mark' if code == 'W' else 'Gate', 'est': True}
            if windy:                           # NavAdvice.place puts these where the wind says; here as for a wind from the west
                m['up'] = UP if code == 'W' else GATE
                lat, lon = start[0], round(start[1] - m['up'] / 60.04 / math.cos(math.radians(37.82)), 5)
            else:
                lat, lon = toward(start, MARK[codes[0][:-1]][1:], GATE)
        else:
            name, lat, lon = MARK[code]
            m = {'name': code + ' ' + name}
        m.update(lat=lat, lon=lon)
        if side:
            m['side'] = side
        sailed += nm(at, (lat, lon))
        at = (lat, lon)
        marks.append(m)
        if code != '16o':
            names.append({'W': 'Windward', 'G': 'Gate'}.get(code) or MARK[code][0])
    place2, *end = START[f]
    sailed += nm(at, end)
    marks.append({'name': 'Finish, ' + place2, 'lat': end[0], 'lon': end[1], 'finish': True})
    if abs(sailed - float(length)) > 0.6:
        print(f'course {n}: {sailed:.1f} nm, printed {length}: ours is kept')
        length = round(sailed, 1)
    c = {'number': n, 'name': ', '.join(names), 'from': place, 'nm': float(length), 'start': {'lat': start[0], 'lon': start[1]}, 'marks': marks}
    if windy:
        c['windward'] = True
    if n in SAILED:
        c['sailed'] = SAILED[n]
    return c


def main():
    f = Path(__file__).resolve().parent.parent / 'static' / 'races' / 'courses-bbs2026.json'
    d = json.loads(f.read_text())
    d['courses'] = [c for c in d['courses'] if c.get('race') or c.get('title')] + [course(x) for x in LIST.strip().splitlines()]
    f.write_text(json.dumps(d, indent=1, ensure_ascii=False) + '\n')
    print(len(d['courses']), 'courses')


if __name__ == '__main__':
    main()
