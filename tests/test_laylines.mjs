// Laylines (static/js/laylines.js): sign conventions, the tide bending the line, the countdown, the leg's mode.
// Each check names what it pins. Mark at 37.82, -122.44; wind from 270 (west), beat 40 at 6 kn.
import assert from 'node:assert/strict';
import { legMode, layline, laylines, countdown, fmt, fmtDist } from '../static/js/laylines.js';

const M = { lat: 37.82, lon: -122.44 }, DEG = Math.PI / 180, K = 0.514444;
const xy = p => [(p[1] - M.lon) * 111320 * Math.cos(M.lat * DEG), (p[0] - M.lat) * 111320];       // metres east, north of the mark
const ll = (x, y) => ({ lat: M.lat + y / 111320, lon: M.lon + x / (111320 * Math.cos(M.lat * DEG)) });
const brg = ([x, y]) => (Math.atan2(x, y) / DEG + 360) % 360;
const none = () => ({ e: 0, n: 0 });
const line = (side, current = none, o = {}) => layline({ mark: M, twd: 270, side, twa: 40, speed: 6, current, tMark: 600, tNow: 0, maxS: 600, ...o });

// no current: straight lines, each the reciprocal of its tack's heading. side +1 = port tack, heading TWD + TWA
{
    for (const [side, want] of [[1, 130], [-1, 50]]) {
        const { pts, partial } = line(side);
        assert.equal(partial, false);
        assert.ok(pts.length > 10);
        pts.slice(1).forEach((p, i) => assert.ok(Math.abs(brg(xy(p)) - want) < 0.5, `side ${side} point ${i + 1} at ${brg(xy(p)).toFixed(2)}°, want ${want}`));
        const d = Math.hypot(...xy(pts[1]));
        assert.ok(Math.abs(d - 6 * K * 10) / (6 * K * 10) < 0.01, `step ${d.toFixed(2)} m`);
    }
}
// a uniform current pushes the line upstream: east-going water puts each point west, by the current times the time
{
    const a = line(1).pts, b = line(1, () => ({ e: 1, n: 0 })).pts;
    for (let i = 1; i < a.length; i++) {
        const dx = xy(a[i])[0] - xy(b[i])[0], want = 1 * K * 10 * i;
        assert.ok(Math.abs(dx - want) / want < 0.01, `point ${i}: ${dx.toFixed(2)} m west, want ${want.toFixed(2)}`);
    }
}
// the tide at the time she would be there: tAt counts down from tMark toward tNow, never under it
{
    const { pts } = line(1, none, { tMark: 300, tNow: 100, maxS: 600 });
    assert.equal(pts[0][2], 300);
    assert.equal(pts[5][2], 250);
    assert.ok(pts.every(p => p[2] >= 100));
}
// current stronger than the boat: stops at maxS, no NaN, quickly
{
    const t0 = Date.now(), { pts, partial } = layline({ mark: M, twd: 270, side: 1, twa: 40, speed: 1, current: () => ({ e: -3, n: 0 }), tMark: 600, tNow: 0, maxS: 600 });
    assert.ok(pts.length <= 61, `${pts.length} points`);
    assert.equal(partial, false);
    assert.ok(pts.every(p => p.every(Number.isFinite)));
    assert.ok(Date.now() - t0 < 100);
}
// no tide off the grid: that step has none, and the line says it is partial
{
    const { pts, partial } = line(-1, (lat, lon) => (lon > -122.43 ? null : { e: 0.5, n: 0 }), { maxS: 3600, tMark: 3600 });
    assert.equal(partial, true);
    assert.ok(pts.length > 100 && pts.every(p => p.every(Number.isFinite)));
}
// the leg's mode, with the wind's wrap at 0/360
{
    assert.equal(legMode(270, 270, 40, 150), 'up');
    assert.equal(legMode(90, 270, 40, 150), 'down');
    assert.equal(legMode(180, 270, 40, 150), 'reach');
    assert.equal(legMode(5, 355, 40, 150), 'up');
    assert.equal(legMode(175, 355, 40, 150), 'down');
}
// laylines: a reach has none; upwind both, the inside point downwind of the mark
{
    const tg = { up: { twa: 40, speed: 6 }, down: { twa: 150, speed: 7 } };
    const reach = laylines({ mark: M, boat: ll(0, 2000), twd: 270, tws: 12, targets: tg, current: none, source: 'forecast', t: 0 });
    assert.equal(reach.mode, 'reach'); assert.equal(reach.port, null); assert.equal(reach.stbd, null);
    const up = laylines({ mark: M, boat: ll(2000, 100), twd: 270, tws: 12, targets: tg, current: none, source: 'forecast', t: 0 });
    assert.equal(up.mode, 'up'); assert.equal(up.source, 'forecast');
    assert.ok(Math.abs(brg(xy(up.port.pts[3])) - 130) < 0.5 && Math.abs(brg(xy(up.stbd.pts[3])) - 50) < 0.5);
    assert.ok(xy([up.inside.lat, up.inside.lon])[0] > 99, 'inside: 100 m east (downwind) of the mark');
}
// the countdown: a boat east of the mark on starboard (heading 230) runs into the port-tack line (130° from the mark)
{
    const L = line(1, none, { maxS: 3600, tMark: 3600 }).pts, inside = ll(100, 0);
    const at = (x, y, cog = 230, sog = 6) => countdown({ boat: ll(x, y), cogDeg: cog, sogKn: sog, line: L, inside });
    // the line through the mark at 130°: points (s sin130, s cos130). From (1500, 0) along 230°, solve for the crossing
    const u = [Math.sin(130 * DEG), Math.cos(130 * DEG)], v = [Math.sin(230 * DEG), Math.cos(230 * DEG)], p = [1500, 0];
    const det = u[0] * -v[1] - u[1] * -v[0], dist = (u[0] * p[1] - u[1] * p[0]) / det;   // p + dist v = s u
    const c = at(1500, 0);
    assert.equal(c.state, 'tack');
    assert.ok(Math.abs(c.s - dist / (6 * K)) < 2, `${c.s.toFixed(1)} s, want ${(dist / (6 * K)).toFixed(1)}`);
    assert.match(c.text, /^TACK in \d+:\d\d · \d+ m$/);   // and how far, so a slower boat still sees it close
    assert.ok(Math.abs(c.m - dist) < 6, `${c.m} m to the line, want ${dist.toFixed(0)}`);
    // 10 m inside the line, square to it: TACK NOW
    const n = [-Math.cos(130 * DEG), Math.sin(130 * DEG)];   // the normal toward the north-east (inside)
    const q = (s, d) => [s * u[0] + d * n[0], s * u[1] + d * n[1]];
    assert.equal(at(...q(800, 10)).text, 'TACK NOW');
    const o = at(...q(800, -100));
    assert.equal(o.state, 'over'); assert.match(o.text, /^OVERSTOOD \+\d+:\d\d · 100 m$/);
    const par = at(...q(800, 300), 130);
    assert.equal(par.state, 'none'); assert.equal(par.text, ''); assert.equal(par.s, null);
    assert.equal(countdown({ boat: ll(1500, 0), cogDeg: 230, sogKn: 6, line: L, inside, kind: 'GYBE' }).text.slice(0, 4), 'GYBE');
}
// review fixes (2026-12-21)
// a current stronger than the boat: the line stops where she can no longer make ground on that tack
{
    const r = layline({ mark: M, twd: 270, side: 1, twa: 40, speed: 2, current: () => ({ e: 3, n: -3 }), tMark: 600, tNow: 0, maxS: 600 });
    assert.equal(r.blocked, true);
    assert.equal(r.pts.length, 1, 'no line drawn backwards');
    assert.equal(line(1).blocked, false);
}
// on her own layline, fetching the mark: not "TACK in" her time to the mark
{
    const P = line(1, none, { maxS: 3600, tMark: 3600 }).pts, S = line(-1, none, { maxS: 3600, tMark: 3600 }).pts;
    const on = ll(...xy(P[40]));                                     // on the port-tack line, 400 s out, heading 310 to the mark
    const c = countdown({ boat: on, cogDeg: 310, sogKn: 6, line: S, inside: ll(100, 0) });
    assert.equal(c.state, 'lay'); assert.equal(c.text, 'ON THE LAYLINE');
}
// the leg's mode can be given: a beat stays a beat however far she has overstood or the tide has bent the line
{
    const tg = { up: { twa: 40, speed: 6 }, down: { twa: 150, speed: 7 } };
    const far = laylines({ mark: M, boat: ll(2000, -1500), twd: 270, tws: 12, targets: tg, current: none, source: 'forecast', t: 0, mode: 'up' });
    assert.equal(far.mode, 'up'); assert.ok(far.port && far.stbd);
}
// the lines reach back to about the boat, not an hour out: a tide missing miles beyond her is not "missing"
{
    const tg = { up: { twa: 40, speed: 6 }, down: { twa: 150, speed: 7 } };
    const far = (lat, lon) => (Math.hypot(...xy([lat, lon])) > 3000 ? null : { e: 0, n: 0 });   // tide only within 3 km of the mark
    const r = laylines({ mark: M, boat: ll(1000, 0), twd: 270, tws: 12, targets: tg, current: far, source: 'forecast', t: 0 });
    assert.equal(r.port.partial || r.stbd.partial, false, 'no tide missing near her');
    const reach = Math.max(...r.port.pts.map(p => Math.hypot(...xy(p))));
    assert.ok(reach > 1000 && reach < 2500, `the line reaches ${reach.toFixed(0)} m from the mark, the boat is 1000 m off`);
}
assert.equal(fmt(80), '1:20');
assert.equal(fmt(5), '0:05');
assert.equal(fmtDist(517), '520 m'); assert.equal(fmtDist(2400), '1.3 nm');
console.log('all passed');
