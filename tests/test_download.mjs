// The download for offline use (data-loader.js): it ends whatever the link does, keeps what it got, and counts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../static/js/data-loader.js', import.meta.url), 'utf8');
const never = new Promise(() => {}), hourOf = (u) => +/hour_(\d+)/.exec(u)[1], ok = (o) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => o });
async function run(answer) {
    const st = { now: 0, most: 0, asked: [], cats: {}, counts: [] };
    const fetch = async (url, o = {}) => {
        st.asked.push(url); if (/hour_/.test(url)) assert.equal(o.cache, 'reload', 'a copy on the device is not a download'); st.now++; st.most = Math.max(st.most, st.now);
        await new Promise((r) => setTimeout(r)); st.now--;
        const a = answer(String(url), st); if (a) return a;
        return /hour_/.test(url) ? ok({ model_run: 't15z 12/28', forecast_hour: hourOf(url) }) : /noaa/.test(url) ? ok({ predictions: [{}] }) : ok({});
    };
    const sb = { fetch, AbortController, setTimeout: (f, ms) => setTimeout(f, (ms || 0) / 3000), clearTimeout, window: undefined, console: { log() {}, warn() {}, error() {} } };
    const api = new Function(...Object.keys(sb), src + '\n; return { downloadAllForOffline };')(...Object.values(sb));
    const res = await Promise.race([api.downloadAllForOffline((n, of) => st.counts.push([n, of]), (c, v) => { st.cats[c] = v; }), new Promise((_, no) => setTimeout(() => no(new Error('the download hangs')), 15000))]);
    return { ...st, res };
}
const gone = { ok: false, status: 404, headers: { get: () => null } }, busy = { ...gone, status: 503 };

let r = await run(() => null);
assert.equal(r.cats.flow.count, 49); assert.equal(r.cats.flow.maxHour, 48); assert.deepEqual(r.cats.flow.gaps, []); assert.equal(r.cats.flow.modelRun, 't15z 12/28');
assert.ok(r.most > 1 && r.most <= 3, r.most + ' at once');
assert.equal(r.asked.filter((u) => u.includes('sfbofs_gg/')).length, 49);
assert.ok(r.counts.every(([n, of], i) => n <= of && (!i || n >= r.counts[i - 1][0])), 'the count only goes up'); assert.equal(r.counts.at(-1)[0], r.counts.at(-1)[1]);
assert.ok(r.cats.tides && r.cats.currents);

// the headers come and the rest never does: it hung here for ever
r = await run((u) => u.includes('/sfbofs/hour_07') ? { ...ok({}), json: () => never } : null);
assert.deepEqual(r.cats.flow.gaps, [7]); assert.equal(r.cats.flow.count, 48); assert.equal(r.asked.filter((u) => u.includes('/sfbofs/hour_07')).length, 2);
// a shorter run ends at its 404, and that is no gap
r = await run((u) => /hour_/.test(u) && hourOf(u) >= 31 ? gone : null);
assert.equal(r.cats.flow.maxHour, 30); assert.deepEqual(r.cats.flow.gaps, []);
// a blip is not the end of the run
r = await run((u, st) => u.includes('/sfbofs/hour_20') && st.asked.filter((x) => x === u).length < 2 ? busy : null);
assert.equal(r.cats.flow.count, 49);
// the link goes at hour 10: what came is kept, the rest are gaps, and it does not try all of them
r = await run((u) => /hour_/.test(u) && hourOf(u) >= 10 ? busy : null);
assert.equal(r.cats.flow.maxHour, 9); assert.equal(r.cats.flow.gaps.length, 39); assert.ok(r.asked.filter((u) => u.includes('/sfbofs/')).length < 40);
// nothing at all: nothing is called saved (the service worker answers 503 when offline)
r = await run(() => busy);
assert.deepEqual([r.cats.flow, r.cats.tides, r.cats.currents, r.cats.wind], [false, false, false, false]);
// NOAA says 'no' with status 200
r = await run((u) => /noaa/.test(u) ? ok({ error: { message: 'x' } }) : null);
assert.deepEqual([r.cats.tides, r.cats.currents], [false, false]);
// single bad hours all along are gaps, not a lost link
const bad = [3, 8, 13, 18, 23, 28, 33, 38];
r = await run((u) => u.includes('/sfbofs/') && bad.includes(hourOf(u)) ? busy : null);
assert.deepEqual(r.cats.flow.gaps, bad); assert.equal(r.cats.flow.maxHour, 48);
// a new run comes out on the way: the old one's hours are fetched again; if they cannot be, they are gaps and the new run is named
const day = (h) => { const d = new Date(Date.now() - h * 3600000), p = (n) => String(n).padStart(2, '0'); return `t${p(d.getUTCHours())}z ${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}`; };
const times = (u, st) => st.asked.filter((x) => x === u).length;
for (const again of [true, false]) {
    r = await run((u, st) => !u.includes('/sfbofs/') ? null : hourOf(u) >= 20 || (again && times(u, st) > 1) ? ok({ model_run: day(3) }) : times(u, st) > 1 ? busy : ok({ model_run: day(9) }));
    assert.equal(r.cats.flow.modelRun, day(3)); assert.equal(r.cats.flow.gaps.length, again ? 0 : 20);
}
// what the page says afterwards
const app = readFileSync(new URL('../static/js/app.js', import.meta.url), 'utf8'), i = app.indexOf('function _dlMissing('), missing = new Function(app.slice(i, app.indexOf('\n}\n', i) + 2) + '; return _dlMissing;')();
assert.deepEqual(missing({ flow: { gaps: [] }, wind: true, tides: true, currents: true }), []);
assert.equal(missing({ wind: true }).length, 3); assert.deepEqual(missing({ flow: { gaps: [7] }, wind: true, tides: true, currents: true }), ['1 hour of tide flow']);
// a body in pieces: slow all the way but never silent for the limit, it finishes; one that falls silent half way ends
const wait = (ms) => new Promise((z) => setTimeout(z, ms)), limited = new Function('fetch', src + '\n; return _fetchJsonWithTimeout;');
const pieces = (list, gap, dies) => limited(async () => ({ ok: true, status: 200, body: { getReader: () => { let k = 0; return { read: async () => { if (dies && k === dies) await never; await wait(gap); return k < list.length ? { value: list[k++] } : { done: true }; } }; } } }))('x', 60);
const bytes = new TextEncoder().encode('{"a":"é","b":[1,2,3,4,5]}');
assert.deepEqual((await pieces(Array.from(bytes, (_, k) => bytes.slice(k, k + 1)), 5)).json, { a: 'é', b: [1, 2, 3, 4, 5] });      // ~130 ms, twice the limit
await assert.rejects(pieces([bytes.slice(0, 9), bytes.slice(9)], 5, 1), /timeout/);
// a route says which of its hours had no tide
const rt = readFileSync(new URL('../static/js/router.js', import.meta.url), 'utf8'), k = rt.indexOf('function routeTideGap('), gapOf = new Function(rt.slice(k, rt.indexOf('\n}\n', k) + 2) + '; return routeTideGap;')();
assert.deepEqual(gapOf({ sfbofsGrids: new Map([[0, 1], [1, 1]]) }, 0.75, 100), { hours: 3, missing: 1 });
console.log('download: ok');
process.exit(0);
