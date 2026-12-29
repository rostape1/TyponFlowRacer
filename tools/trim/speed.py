"""Typon's speed upwind for any sail trim: sails.py's airflow, plus friction and stall, balanced against her hull.

    python3 tools/trim/speed.py lib      each rig's library of trims (~1 min, 4 at a time; kept in $TRIM_OUT)
    python3 tools/trim/speed.py fit      her hull numbers, fitted so the best trims make the certificate's targets (~20 s; writes hull.json)
    python3 tools/trim/compare.py        the jib and traveller questions (~1 min)
See docs/trim.md for what it can and can't tell."""
import json, os, sys
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from scipy.optimize import least_squares
from scipy.stats import qmc
sys.path.insert(0, os.path.dirname(__file__))
import sails as S
D = np.pi / 180; KN = 0.514444; RHOW = 1025; G = 9.81; ALPHA = 0.11
OUT = os.environ.get('TRIM_OUT', '/tmp/trim')
TWS = [6, 8, 10, 12, 14, 16, 20]
ORC_ANGLE = [44.1, 41.6, 40.3, 39.3, 38.8, 38.3, 38.0]; ORC_VMG = [3.41, 4.17, 4.72, 5.11, 5.34, 5.46, 5.58]    # build_polar.py's
ORC_HEEL = [2.9, 5.1, 10.1, 14.8, 19.3, 20.7, 22.2]                       # ORC Speed Guide 2026, same winds, on the beat
# trims tried: boom angle (minus = above the centreline), main twist, main depth, jib twist, jib depth
NAMES = ['boom', 'main_twist', 'main_depth', 'jib_twist', 'jib_depth']
LO, HI = np.array([-3, 3, .06, 4, .08]), np.array([14, 30, .14, 32, .15])
SPREADERS = [(0.36, 1.17), (0.68, 0.73)]       # TYPON_LINES.spreaders, from photos: worth measuring
RIGS = {                                         # jib LP / J, its lead's angle, main's share of the hoist, does the leech reach the spreaders
    'full jib, outer track': (1.08, S.OUTER, 1, True), 'rolled to 100%, outer track': (1.0, S.OUTER, 1, False),
    'rolled to 100%, inner track': (1.0, S.INNER, 1, False), 'rolled to 90%, inner track': (0.9, S.INNER, 1, False),
    'full jib, outer track, one reef': (1.08, S.OUTER, 0.86, True), 'genoa 130%, outer track': (1.3, S.OUTER, 1, True)}


def gz(z): return (np.maximum(z, 1) * np.cos(20 * D) / 10) ** ALPHA


def twist_floor(lead):
    """the spreaders hold an overlapping leech out: the least twist that clears them"""
    return max((np.degrees(np.arctan2(w, S.RIG['J'] * (1 - f))) - lead) / f ** 1.2 for f, w in SPREADERS)


def one(a):
    x, (lp, lead, hoist, laps) = a
    m = S.main_sail(*x[:2], x[2])
    if hoist < 1:                              # reefed: the same sail's upper part, dropped
        f = 1 - hoist; z0 = m[0, 0, 2]; s = m - [0, 0, z0]; s[..., :2] *= hoist; s[..., 2] *= hoist; m = s + [0, 0, z0]
    r = S.Rig([m, S.jib_sail(lead, x[3], x[4], lp)]).strips(gz)
    return {k: v.astype(np.float32) if v.dtype != bool else v for k, v in r.items()}


def library(name, n=1024, X=None):
    lp, lead, hoist, laps = RIGS[name]; lo = LO.copy(); hi = HI.copy()
    if laps: lo[3] = twist_floor(lead)
    if X is None: X = lo + (hi - lo) * qmc.Sobol(5, seed=1).random(n)
    X = np.clip(X, lo, hi)
    with ProcessPoolExecutor(4) as ex: R = list(ex.map(one, [(x, RIGS[name]) for x in X], chunksize=20))
    L = {k: np.stack([r[k] for r in R]) for k in R[0]}; L['X'] = X; return L


# air: separation starts at these lift coefficients (main behind its mast, jib in the main's upwash); how much of the
# luff's suction a thin sail keeps when the wind doesn't meet it edge-on; extra drag and lost suction of a rolled luff
AIR = dict(cl_main=1.5, cl_jib=1.9, keep=0.3, cd0=0.012, cd2=0.008, roll=0.0)
# weight and wetted area in sailing trim, and the crew's weight: the certificate's (2026-08-13)
HULL = dict(disp=16254, gm=1.15, wet=42.87, rr=1.0, rr_n=5.0, te=2.0, cda=11.0, heel=0.12)


def air(L, u, v, w, A=AIR):
    """Force [thrust, sideways (square to the mast)], its moment about the water, and the least luff load of the main.
    u boat speed, v, w true wind from ahead and abeam (m/s at 10 m), each (trims, angles)."""
    b = np.stack([u, v, w], -1)                                              # t a 3
    q3 = b[..., :, None] * b[..., None, :]
    F = np.einsum('tsfij,taij->tasf', L['K'], q3, optimize=True)
    g = gz(L['z'])[:, None]; ux = u[..., None] + v[..., None] * g; uy = w[..., None] * g; U2 = ux ** 2 + uy ** 2; U = np.sqrt(U2)
    cl = np.einsum('tsi,tai->tas', L['g'], b) / U; a0 = np.einsum('tsi,tai->tas', L['a'], b) / U
    q = 0.5 * S.RHO * U2 * L['area'][:, None]; m = L['main'][:, None]
    over = np.maximum(0, np.abs(cl) - np.where(m, A['cl_main'], A['cl_jib']))
    F = F * (1 - np.minimum(0.9, 0.7 * over))[..., None]
    rough = np.where(m, 0, A['roll'])
    cd = A['cd0'] + A['cd2'] * cl ** 2 + 0.6 * over ** 1.5 + rough * (0.01 + 0.01 * cl ** 2)
    F[..., 0] -= cd * q * ux / U; F[..., 1] += cd * q * uy / U
    F -= ((1 - A['keep'] * (1 - rough)) * 2 * np.pi * a0 ** 2 * q)[..., None] * L['fwd'][:, None]
    back = np.where(m & (L['z'][:, None] < 14), a0, np.nan)
    return F.sum(2), (F[..., 1] * L['z'][:, None]).sum(2), np.nanmean(back, 2)


def sail(L, tws, twa, H=HULL, A=AIR, crew=11.2, it=22):
    """Balance every trim at every track angle: speed (kn), heel, leeway, VMG, main's luff load."""
    n = len(L['X']); twa = np.broadcast_to(np.asarray(twa, float), (n, len(twa))); vt = tws * KN
    V = np.full(twa.shape, 5.5 * KN if tws < 9 else 6.5 * KN); ph = np.full(twa.shape, 15.0)
    for k in range(it):
        lee = 3.0 * (ph / 20) ** 2 * (6.5 / np.maximum(V / KN, 3)) ** 2; lee = np.clip(lee, 0, 9); b = (twa - lee) * D
        c = np.cos(ph * D)
        F, M, bk = air(L, V * np.cos(lee * D), vt * np.cos(b), (vt * np.sin(b) + V * np.sin(lee * D) * 0) * c, A)
        ax, ay = V + vt * np.cos(b), vt * np.sin(b); aw = np.hypot(ax, ay)
        wind = 0.5 * S.RHO * H['cda'] * aw
        X = F[..., 0] - wind * ax; Y = F[..., 1] + 0.3 * wind * ay
        arm = M + 0.3 * wind * ay * 3 + Y * 1.0
        rail = max(0, crew - 3) * 85 * G * 1.85 * c
        s = np.clip((arm - rail) / (H['disp'] * G * H['gm']), 0, 0.68); ph2 = np.degrees(np.arcsin(s))
        Re = np.maximum(V, 1) * 9.5 / 1.1e-6; cf = 0.075 / (np.log10(Re) - 2) ** 2 * 1.12
        fn = np.maximum(V, 1) / np.sqrt(G * 11.6)
        qw = 0.5 * RHOW * np.maximum(V, 1) ** 2
        R = qw * H['wet'] * cf + H['rr'] * H['disp'] * G * 0.012 * (fn / 0.35) ** H['rr_n']
        R = R * (1 + H['heel'] * (ph / 20) ** 2) + Y ** 2 / (np.pi * qw * H['te'] ** 2 * c ** 2)
        V = np.maximum(1.0, V * (1 + np.clip(0.25 * (X - R) / R, -0.12, 0.12))); ph = ph + 0.5 * (ph2 - ph)
    ok = np.abs(X - R) < 0.04 * R
    V = np.where(ok, V, 1.0)
    return dict(v=V / KN, heel=ph, lee=lee, vmg=V / KN * np.cos(twa * D), back=bk, fx=F[..., 0], fy=Y, twa=twa)


ANG = np.arange(35, 50.1, 1.5)


def best(L, tws, soft=0.02, ang=ANG, **k):
    """The best VMG, and the average trim of everything within `soft` of it: the plateau, not one lucky sample."""
    r = sail(L, tws, ang, **k); v = r['vmg']; j = np.unravel_index(v.argmax(), v.shape); m = v[j]
    w = np.maximum(0, v - (1 - soft) * m) ** 2; w /= w.sum()
    o = {q: float((w * r[q]).sum()) for q in ('v', 'heel', 'lee', 'back', 'twa')}; o['vmg'] = float(m)
    o['trim'] = dict(zip(NAMES, [round(float(z), 3) for z in (w.sum(1)[:, None] * L['X']).sum(0)])); return o


def load(name):
    p = f"{OUT}/{name.replace(' ', '_').replace(',', '').replace('%', '')}.npz"
    if os.path.exists(p): return dict(np.load(p))
    L = library(name); os.makedirs(OUT, exist_ok=True); np.savez(p, **L); return L


def _err(a):
    L, x, i = a; b = best(L, TWS[i], H={**HULL, **dict(zip(KEYS, x))}, ang=ANG[::2])
    return (b['vmg'] - ORC_VMG[i]) / ORC_VMG[i] * 30, (b['twa'] - ORC_ANGLE[i]) / 6, (b['heel'] - ORC_HEEL[i]) / 3


KEYS = ['gm', 'rr', 'rr_n', 'te']


def fit(nfev=9):
    """Four hull numbers against 21 ORC figures (speed made good, angle and heel in 7 winds); stability and keel
    efficiency are also held near what a Swan 47's weight and draft suggest."""
    L = load('full jib, outer track'); use = set()
    for t in TWS:                                          # only trims that are ever good, for speed
        v = sail({k: a for k, a in L.items()}, t, ANG[1:8:3])['vmg'].max(1); use |= set(np.argsort(-v)[:60])
    L = {k: v[sorted(use)] for k, v in L.items()}; x0 = np.array([1.15, 1.0, 5.0, 2.0])
    with ProcessPoolExecutor(4) as ex:
        def many(xs):
            r = list(ex.map(_err, [(L, x, i) for x in xs for i in range(len(TWS))]))
            return [np.array([q for e in r[k * len(TWS):(k + 1) * len(TWS)] for q in e] + [(x[0] - 1.15) / 0.2, (x[3] - 2.0) / 0.4]) for k, x in enumerate(xs)]
        def jac(x): h = np.abs(x) * 0.03; e = many([x] + [x + h * (np.arange(4) == k) for k in range(4)]); return np.stack([(e[k + 1] - e[0]) / h[k] for k in range(4)], 1)
        r = least_squares(lambda x: many([x])[0], x0, jac=jac, bounds=([0.8, 0.2, 3, 1.4], [1.6, 4, 9, 2.8]), x_scale=x0, max_nfev=nfev)
    return {**HULL, **{k: round(float(v), 3) for k, v in zip(KEYS, r.x)}}


if __name__ == '__main__':
    if 'lib' in sys.argv:
        for n in RIGS: load(n)
    if 'fit' in sys.argv:
        H = fit(); json.dump(H, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hull.json'), 'w')); print(H); L = load('full jib, outer track')
        for t, a, v in zip(TWS, ORC_ANGLE, ORC_VMG): b = best(L, t, H=H); print(t, 'VMG', round(b['vmg'], 2), 'cert', v, '| angle', round(b['twa'], 1), 'cert', a, '| speed', round(b['v'], 2), 'heel', round(b['heel']), 'luff load', round(b['back'], 3), b['trim'])
