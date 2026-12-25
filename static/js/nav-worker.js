/** Race navigator, off the main thread: a look takes a fraction of a second here and a few seconds on an old iPad,
 *  and the map must not freeze for it. All of the thinking is in nav-engine.js and nav-advice.js. docs/navigator.md */
importScripts('helm-targets.js', 'helm-logic.js', 'nav-engine.js', 'nav-advice.js', 'nav-feed.js');
var data = { water: null, polar: NavEngine.makePolar(HelmLogic), layers: [], fc: null }, voice = NavAdvice.create();

onmessage = function (m) {
    m = m.data;
    try {
        if (m.water) data.water = NavEngine.makeWater(m.water.shore, m.water.zones);
        if (m.layers) data.layers = m.layers;
        if ('wind' in m) data.fc = NavFeed.windGrid(m.wind);
        if (m.fresh) voice = NavAdvice.create();
        if (m.plan) postMessage({ id: m.id, res: NavAdvice.prestart(m.plan, data) });
        if (m.look) postMessage({ id: m.id, res: NavAdvice.look(m.look, data, voice) });
    } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
