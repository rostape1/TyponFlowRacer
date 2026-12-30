"""Reef depths, deep main against flat, bigger genoas, flat water and chop (docs/trim.md, "With the main we have").
Run speed.py lib first. TRIM_OUT=<dir> python3 tools/trim/reef.py; the first run adds its own libraries."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from speed import *
H = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hull.json')))
HEELS = {'as ORC': (H, 11.2), 'heeling as logged': ({**H, 'gm': .72}, 8)}
MAINS = {'deep 12-14%': (.12, 1), 'flat 7-9%': (.07, .09)}
FLOG = -.015                                      # least luff load of a main that does not flog: our threshold
J = 'full jib, outer track'
SAILS = {J: 1, J + ' reef 07': .93, J + ', one reef': .86, J + ' reef 22': .78, J + ' reef 30': .70}
for k, v in SAILS.items(): RIGS.setdefault(k, (1.08, S.OUTER, v, True))
RIGS['genoa 150%, full main'] = (1.5, S.OUTER, 1, True); SAILS['genoa 150%, full main'] = 1
T = (6, 8, 10, 12, 14, 16, 18, 20, 24)            # at 10 m; the instruments read about 8% more

def pick(L, t, h, crew, flog):
    r = sail(L, t, ANG, H=h, crew=crew); v = np.where(r['back'] > flog, r['vmg'], 0); j = np.unravel_index(v.argmax(), v.shape)
    if v[j] < 2: return None                      # she cannot be sailed
    w = np.maximum(0, v - .985 * v[j]) ** 2
    return float(v[j]), float((w * r['heel']).sum() / w.sum())

def job(a):
    main, rig, chop, heel, flog = a; L = load(rig); d = L['X'][:, 2]; m = (d > MAINS[main][0]) & (d < MAINS[main][1])
    h, crew = HEELS[heel]; l = {k: v[m] for k, v in L.items()}
    return a, [pick(l, t, {**h, 'wet': h['wet'] * chop}, crew, flog) for t in T]

if __name__ == '__main__':
    for n in SAILS: load(n)
    A = [(m, n, c, h, f) for h in HEELS for f in (FLOG, -9) for c in (1, 1.4, 1.8) for m in MAINS for n in SAILS if c == 1 or (m[0] == 'd' and ('one' in n or n == J))]
    print('VMG/heel at', T, 'kn at 10 m; chop = hull friction x')
    with ProcessPoolExecutor(4) as ex:
        for (m, n, c, h, f), r in ex.map(job, A, chunksize=2):
            print(f"{h:18s}{'no flog' if f > -1 else 'any    '} chop {c:3} {m:12s}{n:32s}", ' '.join('   -   ' if z is None else f'{z[0]:.2f}/{z[1]:.0f}' for z in r))
