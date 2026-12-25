/** Race navigator, off the main thread: a look takes a fraction of a second here and a few seconds on an old iPad,
 *  and the map must not freeze for it. All of the thinking is in nav-engine.js and nav-advice.js. docs/navigator.md */
importScripts('helm-targets.js', 'helm-logic.js', 'nav-engine.js', 'nav-advice.js');
var data = { water: null, polar: NavEngine.makePolar(HelmLogic), layers: [], fc: null }, voice = NavAdvice.create();

// the wind forecast, sampled by the page: {t: [unix s], south, west, dlat, dlon, nx, ny, e: [per hour], n} in knots, blowing toward
function forecast(g) {
    if (!g || g.t.length < 2) return null;
    return function (lat, lon, t) {
        var h = 0, T = g.t;
        while (h < T.length - 2 && T[h + 1] <= t) h++;
        var f = NavEngine.clip((t - T[h]) / (T[h + 1] - T[h]), 0, 1);
        var y = NavEngine.clip((lat - g.south) / g.dlat, 0, g.ny - 1.001), x = NavEngine.clip((lon - g.west) / g.dlon, 0, g.nx - 1.001), j = Math.floor(y), i = Math.floor(x), e = 0, n = 0;
        for (var q = 0; q < 4; q++) {
            var k = (j + (q >> 1)) * g.nx + i + (q & 1), w = (q >> 1 ? y - j : 1 - y + j) * (q & 1 ? x - i : 1 - x + i);
            e += w * (g.e[h][k] * (1 - f) + g.e[h + 1][k] * f); n += w * (g.n[h][k] * (1 - f) + g.n[h + 1][k] * f);
        }
        return { twd: NavEngine.norm(Math.atan2(-e, -n) * 180 / Math.PI), tws: Math.hypot(e, n) };
    };
}
onmessage = function (m) {
    m = m.data;
    try {
        if (m.water) data.water = NavEngine.makeWater(m.water.shore, m.water.zones);
        if (m.layers) data.layers = m.layers;
        if ('wind' in m) data.fc = forecast(m.wind);
        if (m.fresh) voice = NavAdvice.create();
        if (m.look) postMessage({ id: m.id, res: NavAdvice.look(m.look, data, voice) });
    } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
