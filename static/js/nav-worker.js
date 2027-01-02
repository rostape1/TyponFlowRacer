/** Race navigator, off the main thread: a look takes a fraction of a second here and a few seconds on an old iPad,
 *  and the map must not freeze for it. All of the thinking is in nav-engine.js and nav-advice.js. docs/navigator.md */
importScripts('helm-targets.js', 'helm-logic.js', 'nav-engine.js', 'nav-advice.js', 'nav-feed.js');
var data = { water: null, polar: NavEngine.makePolar(HelmLogic), layers: [], fc: null }, voice = NavAdvice.create(), called = null, news = 0;
// down the coast: in or out at each headland ahead. A few seconds, so after the route itself, and in the race every 10 min or when a forecast came
function calls(key, res, st, marks, plan) {
    if (!data.coast || !res.legs || !res.legs.length || res.legs.length !== marks.length || !plan && called && called.news === news && called.n === marks.length && st.t - called.t < 600 && st.t >= called.t) return;
    called = plan ? null : { t: st.t, news: news, n: marks.length };
    postMessage({ key: key, calls: NavAdvice.inOrOut(st, res.legs, marks, data), eta: res.eta });
}

onmessage = function (m) {
    m = m.data;
    try {
        if (m.water || m.layers || 'wind' in m) { news++; if (m.water) data.coast = !!m.water.coast; }
        if (m.water) { data.water = NavEngine.makeWater(m.water.shore, m.water.zones); if (m.water.coast) data.water = NavEngine.makeCoast(data.water, m.water.land, m.water.coast); }
        if (m.layers) data.layers = m.layers;
        if ('wind' in m) data.fc = NavFeed.windGrid(m.wind);
        if (m.fresh) voice = NavAdvice.create();
        var res;
        if (m.plan) { postMessage({ id: m.id, res: res = NavAdvice.prestart(m.plan, data) }); calls(m.key, res, m.plan.st, m.plan.marks, true); }
        if (m.leave) { postMessage({ key: m.key, leave: NavAdvice.leave(m.leave.st, m.leave.marks, m.leave.starts, data) }); }
        if (m.look) { postMessage({ id: m.id, res: res = NavAdvice.look(m.look, data, voice) }); if (res.legs) calls(m.key, res, m.look.st, m.look.marks); }
    } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
