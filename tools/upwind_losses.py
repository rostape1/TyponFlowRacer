"""Where a regatta's upwind time went against Typon's ORC targets, and what a flat main or a reef would save
(docs/polar.md section 11). python3 tools/upwind_losses.py [series]; reads static/races/<series>.json."""
import json, os, sys
from datetime import datetime
import numpy as np
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); S = sys.argv[1] if len(sys.argv) > 1 else 'bbs2026'
c = lambda a: np.cos(np.radians(a)); sec = lambda s: (datetime.strptime(s, '%H:%M:%S') - datetime(1900, 1, 1)).total_seconds()
races = json.load(open(f'{R}/static/races/{S}.json'))['races']
reg = next(g for g in json.load(open(f'{R}/tools/regattas.json'))['regattas'] if g['id'] == S)
# kn of upwind VMG by TWS on our instruments (10 m x 1.08), from trim/reef.py: best guess and high
W = [12, 13, 15, 17.3, 19.4, 21.6]; MAIN = [.02, .03, .08, .11, .09, .16]; HIGH = [.1, .11, .2, .2, .2, .3]; REEF = [0, 0, 0, 0, .15, .36]
tack_s = lambda w: 7.5 if w < 13 else 11 if w < 16 else 16         # measured, docs/polar.md section 6
bands = {}
for x in races:
    P = next(b for b in x['boats'] if b['name'] == 'Typon')['pts']; n = len(P)
    U = [k for k in range(n) if P[k][7] == 'u' and P[k][3] is not None and P[k][8]]; inU = set(U)
    speed = angle = tacks = nt = 0; save = np.zeros(3)
    for k in U:
        _, _, _, pct, twa, w, v, _, ta, tv = P[k]; tot = 5 / 60 * (1 - pct / 100); a = 5 / 60 * (1 - c(twa) / c(ta))
        angle += a; speed += tot - a
        bands.setdefault('<10' if w < 10 else '10-13' if w < 13 else '13-16' if w < 16 else '16+', []).append((tot, tot - a, a, twa - ta, v / tv, pct))
        save += [5 / 60 * np.interp(w * 1.08, W, y) / max(2.5, v * c(twa)) for y in (MAIN, HIGH, REEF)]
    i = 0
    while i < n:                                                     # a tack = an unscored gap between two upwind stretches
        j = i
        while j < n and P[j][3] is None: j += 1
        if j > i and any(k in inU for k in range(i - 6, i)) and any(k in inU for k in range(j, j + 6)):
            nt += 1; tacks += tack_s(P[i - 1][5] or 10) / 60
        i = max(j, i + 1)
    r = next(q for q in reg['races'] if q['id'] == x['id'].split('-')[-1]); me = (sec(r['finish']) - sec(r['start'])) * r['handicap']
    ahead = [(k, me - (sec(q['finish']) - sec(r['start'])) * q['handicap']) for k, q in r['rivals'].items() if q.get('finish') and q.get('handicap')]
    gap = min([z for z in ahead if z[1] > 0], key=lambda z: z[1], default=('-', 0))
    print(f"{x['id']} upwind {len(U) * 5 / 60:.0f} min | lost: speed {speed:.1f} angle {angle:.1f} tacks {tacks:.1f} ({nt}) min | would save: flat main {save[0]:.1f}"
          f" (high {save[1]:.1f}) reef {save[2]:.1f} | next boat {gap[0]} {gap[1] / 60:.1f} min ahead, corrected")
print('beats over 6 min, rounding to rounding through the water; route = total - straight line - tacks (shifts, side, fetching; minus = gained)')
for x in races:
    b = next(b for b in x['boats'] if b['name'] == 'Typon'); P = b['pts']; I = b['inst']; legs = []
    for k in (k for k in range(len(P)) if P[k][7] == 'u'):
        if legs and P[k][0] - P[legs[-1][1]][0] <= 75: legs[-1][1] = k
        else: legs.append([k, k])
    for s, e in legs:
        T = (P[e][0] - P[s][0]) / 60; up = [k for k in range(s, e + 1) if P[k][7] == 'u' and P[k][3] is not None and P[k][8] and I[k][1] is not None]
        if T < 6 or not up: continue
        ce, cn = np.mean([I[k][2:4] for k in range(s, e + 1) if I[k][2] is not None and I[k][3] is not None], axis=0)
        dx = (P[e][2] - P[s][2]) * 60 * c(P[s][1]) - ce * T / 60; dy = (P[e][1] - P[s][1]) * 60 - cn * T / 60; to = np.degrees(np.arctan2(dx, dy))
        h = np.array([I[k][1] for k in up]); side = np.where((h - to + 540) % 360 < 180, 1, -1); w = np.radians(h + side * np.array([P[k][4] for k in up]))
        steady = np.hypot(np.sin(w).mean(), np.cos(w).mean()); off = to - np.degrees(np.arctan2(np.sin(w).mean(), np.cos(w).mean()))
        total = T - 60 * np.hypot(dx, dy) * c(off) / np.mean([P[k][9] * c(P[k][8]) for k in up]); line = sum(5 / 60 * (1 - P[k][3] / 100) for k in up)
        nt = sum(1 for k in range(s + 1, e) if P[k][3] is None and P[k - 1][3] is not None); tk = nt * tack_s(np.mean([P[k][5] for k in up])) / 60
        print(f"  {x['id']} {T:.0f} min: lost {total:.1f} = straight line {line:.1f} + tacks {tk:.1f} + route {total - line - tk:+.1f}" + ('' if steady > .95 else '  (wind too unsteady to trust)'))
for k, v in sorted(bands.items(), key=lambda z: ['<10', '10-13', '13-16', '16+'].index(z[0])):
    v = np.array(v); q = np.percentile(v[:, 5], [25, 50, 75])
    print(f"{k:6s}kn at 10 m {len(v) * 5 / 60:.0f} min | lost {v[:, 0].sum():.1f} = speed {v[:, 1].sum():.1f} + angle {v[:, 2].sum():.1f} | {v[:, 3].mean():.1f} deg wide, {100 * v[:, 4].mean():.0f}% speed"
          f" | quarter, half, three quarters of the time under {q.round()} % | sailed at the best quarter's edge saves {5 / 60 * (np.maximum(0, q[2] - v[:, 5])).sum() / 100:.1f} min")
