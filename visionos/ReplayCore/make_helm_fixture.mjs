// The Helm tab's numbers and rules (static/js/helm-logic.js, helm-targets.js) and the page's sail trim
// (static/js/sailboat3d.js trimFor), at a spread of inputs, for HelmTests and SailingTests: the Vision app's
// copies in Sources/ReplayCore must agree (P20). awaByBow is taken with twsTo10m = 1 and no leeway: the
// sailing model has neither (docs/superpowers/specs/2026-12-15-take-helm-design.md §2).
//   node visionos/ReplayCore/make_helm_fixture.mjs > visionos/ReplayCore/Tests/ReplayCoreTests/Fixtures/helm.json
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { trimFor, SPIN_TWA } from '../../static/js/sailboat3d.js';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const box = {};
new Function('module', readFileSync(join(root, 'static/js/helm-targets.js'), 'utf8') + '\n' + readFileSync(join(root, 'static/js/helm-logic.js'), 'utf8')
    + '\nmodule.HELM_TARGETS = HELM_TARGETS; module.HelmLogic = HelmLogic;')(box);
const { HELM_TARGETS: H, HelmLogic: L } = box;
L.setTargets({ ...H, cal: { ...H.cal, twsTo10m: 1 } });
let s = 7;
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
const speed = [], awa = [], targets = [], decide = [], label = [], trim = [];
for (let i = 0; i < 200; i++) { const twa = -10 + rnd() * 195, tws = rnd() * 30; speed.push([twa, tws, L.polarSpeed(twa, tws)]); }
for (let i = 0; i < 100; i++) { const twa = 25 + rnd() * 155, tws = 3 + rnd() * 25, stw = rnd() * 10; awa.push([twa, tws, stw, L.awaByBow(twa, tws, stw, 0)]); }
for (let tws = 2; tws <= 28; tws++) for (const up of [true, false]) { const g = L.targets(tws, up); targets.push([tws, up, g.twa, g.vmg, g.speed]); }
for (const up of [true, false]) for (const reach of [true, false]) for (const dA of [-5, -2, -1, 0, 1, 2, 4]) for (const dS of [-1, -0.3, -0.2, 0, 0.5])
    for (const vmgPct of [95, 100, 105]) for (const sinceTack of [10, 100])
        decide.push({ in: { up, reach, dA, dS, vmgPct, sinceTack }, out: L.decide({ up, reach, dA, dS, vmgPct, sinceTack }) });
for (const main of ['BEAR OFF', 'POINT HIGHER']) for (const steer of [-1, 0, 1]) for (const up of [true, false]) for (const side of [-1, 1])
    label.push([main, steer, up, side, L.label(main, steer, up, side)]);
// a banner hold run: t ms, the decision's key, now; and the key shown after
const hold = [], hb = L.bannerHold();
const steps = [[0, 'groove', false], [1000, 'higher', false], [2500, 'higher', false], [3200, 'higher', false], [4000, 'build', false],
    [5000, 'higher', false], [7000, 'build', false], [7500, 'reach', true], [8000, 'groove', false], [11100, 'groove', false]];
for (const [t, key, now] of steps) hold.push([t, key, now, hb.next({ key, main: key, kind: 'k', steer: 0 }, t, now).key]);
for (let twa = 0; twa <= 180; twa += 5) for (const awa of [null, 20, 35, 49.9, 50, 70]) { const r = trimFor(twa, awa); trim.push([twa, awa, r.boom, r.jib, r.spin]); }
console.log(JSON.stringify({ orc: H.orc, speed, awa, targets, decide, label, hold, trimFor: trim, SPIN_TWA }));
