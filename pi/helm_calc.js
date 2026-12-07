#!/usr/bin/env node
/**
 * Helm calculator: the Helm tab's corrected numbers and steering instruction, for the StopWatch.
 *
 * Reads NMEA lines on stdin, writes one JSON line per second on stdout. Runs the browser files
 * unchanged (nmea-parser, nmea-store, helm-targets, helm-logic), so the watch and the Helm tab can
 * never disagree. Design: docs/superpowers/specs/2026-12-06-stopwatch-phase-a-design.md
 *
 *   node pi/helm_calc.js            live: boat_server.py pipes the /nmea feed in; clock = now
 *   node pi/helm_calc.js --log < f  replay a recorded log as fast as it reads; clock = log time,
 *                                   one output line per second of log time
 *
 * Wording: this is the "helm calculator". Never call it an engine; on board that means the diesel.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { performance } = require('perf_hooks');   // a global only from Node 16

const JS = path.join(__dirname, '..', 'static', 'js');
const src = f => fs.readFileSync(path.join(JS, f), 'utf8');

/** Load the browser files into one scope, the way tests/test_helm.mjs does. */
function load() {
    const box = {};
    new Function('module', 'requestAnimationFrame', 'CustomEvent', 'AISDecoder',
        src('nmea-parser.js') + '\n' + src('nmea-store.js') + '\n' + src('helm-targets.js') + '\n' +
        src('helm-logic.js') + '\nmodule.NmeaStore = NmeaStore; module.HelmLogic = HelmLogic;')(
        box, () => 0,
        class { constructor(type, o) { this.type = type; this.detail = o && o.detail; } },
        { processSentence: () => null });   // AIS is not needed here
    return box;
}

const r1 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const r2 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/**
 * One output message from the store's state at stream time `now` (ms).
 * Numbers are null whenever they cannot be corrected; the watch never gets raw values from here.
 */
function snapshot(L, calc, st, now) {
    const age = at => (at == null ? null : r1((now - at) / 1000));
    const out = {
        t: Math.round(now / 1000), ok: false, state: '', detail: '',
        tws: null, stw: null, awa: null, aws: null, instruction: '', kind: 'nodata',
        pct: null, pctOf: '',   // the Helm tab's "92% VMG" / "101% polar"; null without an instruction
        age: { wind: age(st.awaAt), speed: age(st.bspAt), heel: age(st.rollAt) },
    };
    // A reading stamped later than `now` means the clock went backwards. Its age would be
    // negative and pass every freshness check, so frozen numbers would go out as live (P33).
    const ahead = [st.awaAt, st.bspAt, st.rollAt].some(at => at != null && at - now > 1000);
    if (ahead) return Object.assign(out, { state: 'NO NMEA', detail: 'clock jumped back' });
    const vm = calc.update(st, now);
    const awsCorr = () => L.heelCorrect(st.awa, st.aws, st.roll)[1];
    if (vm.ok) {
        // the same smoothed values the Helm tab draws; awa signed, negative = port
        Object.assign(out, {
            ok: true, tws: r1(vm.tws10), stw: r2(vm.stw), awa: r1((vm.side || 1) * vm.awa),
            aws: r1(awsCorr()), instruction: vm.main, kind: vm.kind,
            // as the Helm tab's banner: speed vs the polar on a reach, VMG vs the target otherwise
            pct: Math.round(vm.reach ? vm.polarPct : vm.vmgPct), pctOf: vm.reach ? 'POLAR' : 'VMG',
        });
    } else if (vm.main === 'TOO LIGHT') {
        // no ORC targets under 4 kn, so no instruction, but every input is fresh: show the numbers
        const c = L.chain(L.carryAwa(st, now).awa, st.aws, st.bsp, st.roll);
        Object.assign(out, {
            state: vm.main, detail: vm.sub,
            tws: r1(c.tws10), stw: r2(c.stw), awa: r1(c.awaCorr), aws: r1(awsCorr()),
        });
    } else {
        Object.assign(out, { state: vm.main, detail: vm.sub });
    }
    return out;
}

const TICK_MS = 250;      // live: a message at least this often
const MIN_GAP_MS = 100;   // live: and never more often than this, whatever the feed does

function main() {
    const { NmeaStore, HelmLogic: L } = load();
    const store = new NmeaStore();
    const calc = L.create();
    const replay = process.argv.includes('--log');
    // Live clock: wall time at start plus a monotonic count, so a step of the Pi's clock (NTP, or
    // nmea_capture.py setting it from GPS) cannot make an old reading look new (P33).
    const clock = () => performance.timeOrigin + performance.now();
    let lastEmit = -Infinity;
    const emit = now => {
        lastEmit = now;
        let msg;
        try {
            msg = snapshot(L, calc, store.state, now);
        } catch (e) {
            // fail visibly: the watch shows NO HELM rather than a frozen number
            process.stderr.write(`helm_calc: ${e.stack || e}\n`);
            msg = { t: Math.round(now / 1000), ok: false, state: 'NO HELM', detail: 'calculator error' };
        }
        process.stdout.write(JSON.stringify(msg) + '\n');
    };

    let next = null;   // replay: log time (ms) of the next output
    let seenAwa = null, seenBsp = null;   // live: the reading times last sent
    let pending = false;                  // live: a send held back by MIN_GAP_MS
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', line => {
        if (!line || line.startsWith('#')) return;
        try {
            store.ingest(line, clock());
        } catch (e) {
            process.stderr.write(`helm_calc: bad line skipped: ${String(e).slice(0, 120)}\n`);
            return;
        }
        if (!replay) {
            // A new wind or speed reading goes out at once, not at the next tick: the B&G sends
            // apparent wind only every ~5 s, so a second of extra delay is worth removing.
            const st = store.state;
            if ((st.awaAt === seenAwa && st.bspAt === seenBsp) || pending) return;
            seenAwa = st.awaAt; seenBsp = st.bspAt;
            const wait = lastEmit + MIN_GAP_MS - clock();
            if (wait <= 0) emit(clock());
            else { pending = true; setTimeout(() => { pending = false; emit(clock()); }, wait); }
            return;
        }
        const t = store.state.lastUpdate;
        if (t == null) return;
        if (next === null) next = Math.floor(t / 1000) * 1000 + 1000;
        while (t >= next) { emit(next); next += 1000; }
    });
    // Between readings, 4 a second, so AWA carried forward by the 20 Hz heading turns smoothly
    if (!replay) setInterval(() => emit(clock()), TICK_MS);
    // stdin closed: the server went away (live) or the log ended (replay)
    rl.on('close', () => process.exit(0));
}

if (require.main === module) main();
module.exports = { load, snapshot };
