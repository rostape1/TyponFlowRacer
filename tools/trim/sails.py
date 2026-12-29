"""Typon's main and jib upwind as thin lifting surfaces (a vortex lattice), for the trim plan (docs/trim.md).

Rig frame: x forward, y to leeward, z up the mast, metres from the water. Angles in degrees from the centreline.
The lattice knows the sails' effect on each other, their twist, camber and size. It knows no friction and no stall:
those are added strip by strip in speed.py, from textbook thin-sail behaviour, and are the least certain part.
"""
import numpy as np
D = np.pi / 180
RHO = 1.225

# From the certificate (BAS, P, J, HLP) and our measured lines (static/js/sailboat3d.js). E from the published main area.
RIG = dict(P=16.97, BAS=1.55, J=6.03, HLP=6.52, E=4.88, DECK=1.4, IG=18.8, HOIST=17.0)     # HOIST: the jib's, so its area is the certificate's 58.1 m2
# The jib's lead: angle at the tack to the outer and inner tracks (47/043 deck plan: 1.62 m out at 8.1 m aft, 1.22 m)
OUTER, INNER = 11.6, 8.9
INNER_MAX_LP = 1.0      # of J: longer than this the leech overlaps the shrouds and the inner track is of no use

NC, NS = 5, 10


def sail(luff0, luff1, chord, angle, twist, camber, roach=0.0, nc=NC, ns=NS):
    """Corner points (ns+1, nc+1, 3). chord(s) at s = 0 foot .. 1 head; angle at the foot, opening by twist to the head."""
    s = 0.5 * (1 - np.cos(np.pi * np.arange(ns + 1) / ns)); u = 0.5 * (1 - np.cos(np.pi * np.arange(nc + 1) / nc))
    P = np.zeros((ns + 1, nc + 1, 3))
    for i, si in enumerate(s):
        c = chord(si); a = (angle + twist * si ** 1.2) * D
        base = luff0 + (luff1 - luff0) * si
        back = np.array([-np.cos(a), np.sin(a), 0]); lee = np.array([np.sin(a), np.cos(a), 0])
        # deepest at 40%: a cubic through the edges
        w = camber * (1 - 0.15 * si) * 6.94 * u * (1 - u) * (1 - 0.8 * u + 0.12 * u * u) * 0.8
        P[i] = base + np.outer(c * u, back) + np.outer(c * w, lee)
    return P


def main_sail(angle, twist, camber):
    r = RIG; z0 = r['DECK'] + r['BAS']
    m = np.array([0, 0, z0])
    return sail(m, m + [0, 0, r['P']], lambda s: r['E'] * ((1 - s) + 0.35 * s * (1 - s) + 0.04), angle, twist, camber)


def jib_sail(angle, twist, camber, lp):
    """lp: the jib's longest perpendicular as a share of J (1.08 full; rolled, less)."""
    r = RIG; z0 = r['DECK'] + 0.35; rake = r['J'] / (r['IG'] - 0.3)
    a = np.array([r['J'], 0, z0]); h = r['HOIST']; b = np.array([r['J'] - rake * h, 0, z0 + h])
    foot = lp * r['J'] * 1.03
    return sail(a, b, lambda s: foot * (1 - s) * (1 - 0.12 * s) + 0.08, angle, twist, camber)


def _seg(P, A, B):
    """velocity at points P (n,3) of unit vortex segments A->B (m,3): (n,m,3)"""
    r1 = P[:, None] - A[None]; r2 = P[:, None] - B[None]
    c = np.cross(r1, r2); n1 = np.linalg.norm(r1, axis=2); n2 = np.linalg.norm(r2, axis=2)
    d = n1 * n2 * (n1 * n2 + np.einsum('ijk,ijk->ij', r1, r2))
    return c * np.where(np.abs(d) > 1e-9, (n1 + n2) / np.where(np.abs(d) > 1e-9, d, 1), 0)[..., None] / (4 * np.pi)


MIR = np.array([1, 1, -1.0])


class Rig:
    """One trim. Solve once per wake direction, then any wind along the mast is a matter of milliseconds."""
    def __init__(self, sails, wake_deg=24.0, mirror=0.6):
        self.parts = []; A = []; B = []; C = []; Dd = []; cp = []; nn = []; te = []; off = 0
        for S in sails:
            ns, nc = S.shape[0] - 1, S.shape[1] - 1
            R = S.copy(); R[:, :-1] += 0.25 * (S[:, 1:] - S[:, :-1]); R[:, -1] += 0.25 * (S[:, -1] - S[:, -2])
            a, b, c, d = R[:-1, :-1], R[1:, :-1], R[1:, 1:], R[:-1, 1:]     # a-b the bound vortex, up the sail
            q = 0.75 * 0.5 * (S[:-1, 1:] + S[1:, 1:]) + 0.25 * 0.5 * (S[:-1, :-1] + S[1:, :-1])
            n = np.cross(S[1:, 1:] - S[:-1, :-1], S[1:, :-1] - S[:-1, 1:]); ar = np.linalg.norm(n, axis=2) / 2; n /= 2 * ar[..., None]
            t = np.zeros((ns, nc), bool); t[:, -1] = True
            ch = np.linalg.norm(S[:, -1] - S[:, 0], axis=1); mid = 0.5 * (S[:-1] + S[1:])
            self.parts.append(dict(sl=slice(off, off + ns * nc), ns=ns, nc=nc, area=ar.sum(1), chord=0.5 * (ch[1:] + ch[:-1]),
                                   back=(mid[:, -1] - mid[:, 0]), le=mid[:, 0], z=mid[..., 2].mean(1), n0=n[:, 0]))
            for l, v in ((A, a), (B, b), (C, c), (Dd, d), (cp, q), (nn, n), (te, t)): l.append(v.reshape(-1, 3) if v.dtype != bool else v.reshape(-1))
            off += ns * nc
        self.A, self.B, self.C, self.D, self.cp, self.n = map(np.concatenate, (A, B, C, Dd, cp, nn)); self.te = np.concatenate(te)
        self.mirror = np.array([0, 0, 2 * mirror]); w = wake_deg * D; self.far = 150 * np.array([-np.cos(w), np.sin(w), 0])
        self.lu = np.linalg.inv(np.einsum('ijk,ik->ij', self._v(self.cp), self.n))
        self.mid = 0.5 * (self.A + self.B); self.Vmid = self._v(self.mid)

    def _v(self, P):
        te = self.te[None, :, None]
        def rings(A, B, C, D_):
            v = _seg(P, A, B) + _seg(P, B, C) + _seg(P, D_, A)
            return v + np.where(te, _seg(P, C, C + self.far) + _seg(P, D_ + self.far, D_), _seg(P, C, D_))
        m = self.mirror
        return rings(self.A, self.B, self.C, self.D) - rings(self.A * MIR + m, self.B * MIR + m, self.C * MIR + m, self.D * MIR + m)

    def strips(self, gz):
        """The airflow is linear in the wind, so solve it for three winds and any wind after that is arithmetic.
        Winds: the boat's own speed (from ahead), true wind from ahead, true wind from abeam, the last two gz(height).
        Per strip: K (2,3,3) the force's quadratic form; cl, a0 (3) lift and luff load per wind; area, height, chord dirs."""
        def basis(z):
            g = gz(z); o = np.ones_like(z); n = 0 * z
            return np.stack([np.stack([-o, n, n], 1), np.stack([-g, n, n], 1), np.stack([n, g, n], 1)])
        Wc, Wm = basis(self.cp[:, 2]), basis(self.mid[:, 2]); seg = self.B - self.A; o = {k: [] for k in ('K', 'g', 'a', 'area', 'z', 'chord', 'fwd', 'main')}
        G = -np.einsum('ij,wjk,jk->wi', self.lu, Wc, self.n)
        V = Wm + np.einsum('ijk,wj->wik', self.Vmid, G)
        for j, p in enumerate(self.parts):
            sl = p['sl']; g = G[:, sl].reshape(3, p['ns'], p['nc']); net = np.diff(np.concatenate([np.zeros((3, p['ns'], 1)), g], 2), axis=2)
            F = RHO * net.reshape(3, 1, -1, 1) * np.cross(V[None, :, sl], seg[None, None, sl])       # (circulation of w1, flow of w2)
            F = F.reshape(3, 3, p['ns'], p['nc'], 3).sum(3)[..., :2]; F = 0.5 * (F + F.transpose(1, 0, 2, 3))
            # split the circulation into the smooth part and the luff's share: flat plate at an angle has 0.387 of it on
            # the first panel, a cambered sail met edge-on 0.049 (thin-aerofoil theory, 5 cosine-spaced panels)
            tot = g[:, :, -1]; luff = (g[:, :, 0] - 0.0486 * tot) / 0.338
            t = p['back']; e = p['n0']; d = p['le'] * 0; d[:, :2] = t[:, :2] / np.linalg.norm(t[:, :2], axis=1)[:, None]
            o['K'].append(F.transpose(2, 3, 0, 1)); o['g'].append(2 * tot.T / p['chord'][:, None]); o['a'].append(2 * luff.T / p['chord'][:, None] / (2 * np.pi))
            o['area'].append(p['area']); o['z'].append(p['z']); o['chord'].append(p['chord']); o['fwd'].append(-d[:, :2]); o['main'].append(np.full(p['ns'], j == 0))
        return {k: np.concatenate(v) for k, v in o.items()}
