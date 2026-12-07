/**
 * Helm calculator (pi/helm_calc.js), the StopWatch's data source. Run: node tests/test_helm_calc.mjs
 * No dependencies, no network. Design: docs/superpowers/specs/2026-12-06-stopwatch-phase-a-design.md
 *
 * The rules themselves are tested in test_helm.mjs. This tests the wiring: the numbers are the Helm
 * tab's, a number that cannot be corrected is null (never raw), and the replay clock is log time.
 */
import { createRequire } from 'module';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { load, snapshot } = require(join(root, 'pi/helm_calc.js'));

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) passed++;
    else { failed++; console.error(`  FAIL: ${msg}`); }
}
const withCk = body => { let c = 0; for (const ch of body) c ^= ch.charCodeAt(0); return `$${body}*${c.toString(16).toUpperCase().padStart(2, '0')}`; };
const T0 = Date.UTC(2026, 8, 19, 15, 0, 0);
const stamp = ms => new Date(ms).toISOString().replace('T', ' ');

/** A boat beating on port tack (wind from the left: AWA 330), heeled to starboard (roll positive). */
function sail(store, from, to, { awa = 330, aws = 16, bsp = 6.5, roll = 18, heel = true } = {}) {
    for (let t = from; t <= to; t += 500) {
        store.ingest(withCk(`IIMWV,${awa},R,${aws.toFixed(2)},N,A`), t);
        store.ingest(withCk(`IIVHW,,T,,M,${bsp.toFixed(2)},N,,K`), t);
        if (heel) store.ingest(withCk(`YXXDR,A,0.00,D,Yaw,A,0.00,D,Pitch,A,${roll.toFixed(2)},D,Roll`), t);
    }
}
function fresh() {
    const L = load();
    return { L, store: new L.NmeaStore(), calc: L.HelmLogic.create() };
}

console.log('corrected numbers are the Helm tab\'s');
{
    const a = fresh(), b = fresh();
    sail(a.store, T0, T0 + 20000);
    sail(b.store, T0, T0 + 20000);
    let m, vm;
    for (let t = T0 + 1000; t <= T0 + 20000; t += 1000) {
        m = snapshot(a.L.HelmLogic, a.calc, a.store.state, t);
        vm = b.calc.update(b.store.state, t);   // the Helm tab's own call, side by side
    }
    assert(m.ok === true && vm.ok === true, 'steady sailing gives an instruction');
    assert(m.instruction === vm.main && m.kind === vm.kind, `instruction = Helm tab (${m.instruction} / ${vm.main})`);
    assert(m.tws === Math.round(vm.tws10 * 10) / 10, `tws = Helm tab tws10 (${m.tws} / ${vm.tws10})`);
    assert(m.stw === Math.round(vm.stw * 100) / 100, 'stw = Helm tab stw');
    assert(m.awa < 0 && Math.abs(m.awa) === Math.round(vm.awa * 10) / 10, `port tack: awa negative, size = Helm tab (${m.awa})`);
    assert(m.stw !== 6.5 && m.awa !== -30, 'the numbers are corrected, not the raw B&G values');
    const awsH = a.L.HelmLogic.heelCorrect(330, 16, 18)[1];
    assert(m.aws === Math.round(awsH * 10) / 10 && m.aws !== 16, `aws heel-corrected (${m.aws})`);
    assert(m.state === '' && m.age.wind === 0 && m.age.heel === 0, 'no state, ages from stream time');
    assert(m.pct === Math.round(vm.vmgPct) && m.pctOf === 'VMG' && m.pct > 0, `% VMG = Helm tab (${m.pct} / ${vm.vmgPct})`);
}

console.log('reaching: % of polar, as on the Helm tab');
{
    const a = fresh(), b = fresh();
    sail(a.store, T0, T0 + 20000, { awa: 260 });
    sail(b.store, T0, T0 + 20000, { awa: 260 });
    let m, vm;
    for (let t = T0 + 1000; t <= T0 + 20000; t += 1000) {
        m = snapshot(a.L.HelmLogic, a.calc, a.store.state, t);
        vm = b.calc.update(b.store.state, t);
    }
    assert(vm.reach === true && m.instruction === 'REACH', `a reach (${m.instruction})`);
    assert(m.pctOf === 'POLAR' && m.pct === Math.round(vm.polarPct), `% polar = Helm tab (${m.pct} / ${vm.polarPct})`);
}

console.log('starboard tack');
{
    const a = fresh();
    sail(a.store, T0, T0 + 20000, { awa: 30, roll: -18 });
    let m;
    for (let t = T0 + 1000; t <= T0 + 20000; t += 1000) m = snapshot(a.L.HelmLogic, a.calc, a.store.state, t);
    assert(m.ok && m.awa > 0, `starboard tack: awa positive (${m.awa})`);
}

console.log('a number that cannot be corrected is null, never raw');
{
    const a = fresh();
    sail(a.store, T0, T0 + 10000, { heel: false });
    const m = snapshot(a.L.HelmLogic, a.calc, a.store.state, T0 + 10000);
    assert(m.ok === false && m.state === 'NO HEEL', `no heel: NO HEEL (${m.state})`);
    assert([m.tws, m.stw, m.awa, m.aws].every(v => v === null), 'no heel: every number null');
    assert(m.instruction === '', 'no heel: no instruction');
    assert(m.pct === null && m.pctOf === '', 'no heel: no percentage');

    const s = snapshot(a.L.HelmLogic, a.calc, a.store.state, T0 + 60000);
    assert(s.state === 'NO NMEA' && [s.tws, s.stw, s.awa, s.aws].every(v => v === null), `silence: NO NMEA, numbers null (${s.state})`);

    const b = fresh();
    b.store.ingest(withCk('IIVHW,,T,,M,6.50,N,,K'), T0);
    b.store.ingest(withCk('YXXDR,A,0.00,D,Yaw,A,0.00,D,Pitch,A,10.00,D,Roll'), T0);
    const w = snapshot(b.L.HelmLogic, b.calc, b.store.state, T0 + 1000);
    assert(w.state === 'NO WIND' && w.tws === null && w.stw === null, `no wind: NO WIND, numbers null (${w.state})`);
}

console.log('too light: numbers, no instruction');
{
    const a = fresh();
    sail(a.store, T0, T0 + 10000, { awa: 40, aws: 2.5, bsp: 1.5, roll: 2 });
    let m;
    for (let t = T0 + 1000; t <= T0 + 10000; t += 1000) m = snapshot(a.L.HelmLogic, a.calc, a.store.state, t);
    assert(m.state === 'TOO LIGHT' && m.ok === false, `light air: TOO LIGHT (${m.state})`);
    assert(m.instruction === '', 'light air: no instruction');
    assert(m.tws > 0 && m.tws < 4 && m.stw > 0 && m.awa > 0 && m.aws > 0, `light air: numbers still shown (${m.tws} kn)`);
    // never raw: each number is the correction chain's, and differs from what the B&G sent
    const H = a.L.HelmLogic, st = a.store.state, now = T0 + 10000;
    const c = H.chain(H.carryAwa(st, now).awa, st.aws, st.bsp, st.roll);
    assert(m.awa === Math.round(c.awaCorr * 10) / 10 && m.awa !== 40, `light air: awa corrected (${m.awa}, raw 40)`);
    assert(m.stw === Math.round(c.stw * 100) / 100 && m.stw !== 1.5, `light air: stw corrected (${m.stw}, raw 1.5)`);
    assert(m.tws === Math.round(c.tws10 * 10) / 10, 'light air: tws corrected');
    assert(m.aws === Math.round(H.heelCorrect(40, 2.5, 2)[1] * 10) / 10, `light air: aws heel-corrected (${m.aws})`);
}

console.log('the clock jumping back does not make old numbers live (P33)');
{
    const a = fresh();
    sail(a.store, T0, T0 + 20000);
    let m;
    for (let t = T0 + 1000; t <= T0 + 20000; t += 1000) m = snapshot(a.L.HelmLogic, a.calc, a.store.state, t);
    assert(m.ok, 'sailing first');
    m = snapshot(a.L.HelmLogic, a.calc, a.store.state, T0 + 20000 - 3600 * 1000);   // an hour back, feed stopped
    assert(!m.ok && m.state === 'NO NMEA' && [m.tws, m.stw, m.awa, m.aws].every(v => v === null),
        `clock back 1 h: NO NMEA, numbers null (${m.state} ${m.instruction})`);
}

console.log('replay: one line per second of log time');
{
    const lines = [];
    for (let t = T0; t <= T0 + 10000; t += 500) {
        lines.push(`${stamp(t)}  ${withCk('IIMWV,330,R,16.00,N,A')}`);
        lines.push(`${stamp(t)}  ${withCk('IIVHW,,T,,M,6.50,N,,K')}`);
        lines.push(`${stamp(t)}  ${withCk('YXXDR,A,0.00,D,Yaw,A,0.00,D,Pitch,A,18.00,D,Roll')}`);
    }
    lines.push('# a comment', 'garbage that is not NMEA', '$IIVHW,bad,checksum*00');
    const r = spawnSync(process.execPath, [join(root, 'pi/helm_calc.js'), '--log'], { input: '# header\n' + lines.join('\n') + '\n', encoding: 'utf8' });
    assert(r.status === 0, `exits 0 at end of log (status ${r.status}, ${r.stderr.slice(0, 200)})`);
    const out = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    assert(out.length === 10, `10 s of log -> 10 messages (${out.length})`);
    assert(out.every((m, i) => m.t === Math.round(T0 / 1000) + 1 + i), 'timestamps are log time, one second apart');
    assert(out[out.length - 1].ok === true, 'last message has an instruction');
}

console.log('live mode: wall-clock lines in, messages out at least every 250 ms');
{
    const child = spawn(process.execPath, [join(root, 'pi/helm_calc.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    const send = () => {   // live lines carry no timestamp; the calculator stamps them itself
        child.stdin.write(withCk('IIMWV,330,R,16.00,N,A') + '\r\n' + withCk('IIVHW,,T,,M,6.50,N,,K') + '\r\n' +
            withCk('YXXDR,A,0.00,D,Yaw,A,0.00,D,Pitch,A,18.00,D,Roll') + '\r\n');
    };
    send();
    const tick = setInterval(send, 300);
    await new Promise(r => setTimeout(r, 2600));
    clearInterval(tick);
    child.stdin.end();
    await new Promise(r => child.on('exit', r));
    const msgs = out.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert(msgs.length >= 10, `at least 4 a second (${msgs.length} in 2.6 s)`);
    const last = msgs[msgs.length - 1] || {};
    assert(last.ok === true && last.tws > 0, `live lines give corrected numbers (${last.state || last.instruction})`);
}

console.log('live mode: a new wind reading goes out at once, not at the next tick');
{
    const child = spawn(process.execPath, [join(root, 'pi/helm_calc.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
    const roll = withCk('YXXDR,A,0.00,D,Yaw,A,0.00,D,Pitch,A,18.00,D,Roll');
    const speed = withCk('IIVHW,,T,,M,6.50,N,,K');
    child.stdin.write(withCk('IIMWV,330,R,16.00,N,A') + '\r\n' + speed + '\r\n' + roll + '\r\n');
    let buf = '', sentAt = null, latency = null, base = null;
    child.stdout.on('data', d => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
            const now = Date.now();
            if (sentAt === null && m.ok && base === null) base = m.aws;
            else if (sentAt === null && m.ok) {
                // just after a tick: the next tick is ~250 ms away, so only an immediate send is fast
                sentAt = now;
                child.stdin.write(withCk('IIMWV,330,R,24.00,N,A') + '\r\n');
            } else if (sentAt !== null && latency === null && m.aws > base + 4) latency = now - sentAt;
        }
    });
    await new Promise(r => setTimeout(r, 1500));
    child.stdin.end();
    await new Promise(r => child.on('exit', r));
    assert(latency !== null && latency < 120, `new AWS out within 120 ms (${latency} ms)`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
