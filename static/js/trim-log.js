/**
 * The trim test log (trim.html): one tap at each change of setting writes the time, so the Pi's log of wind, speed and
 * heel can be split by trim afterwards. Kept in this phone's localStorage only; Send shares it as text. Old iPads: no ?. or ??.
 */
(function () {
    'use strict';
    const KEY = 'typon-trim-log', FULL = 600;                                 // a run is 10 minutes
    const TESTS = [{ name: 'Reef', A: 'Full main', B: 'First reef' }, { name: 'Genoa', A: '108% jib', B: 'Big genoa' },
        { name: 'Twist', A: 'Usual sheet', B: 'Sheet eased' }];
    const FIRST = ['1 Heel', '2 Twist', '3 Reef', '4 Traveller'];             // the first card's tests, logged by number
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const two = n => (n < 10 ? '0' : '') + n;
    const clock = ms => { const d = new Date(ms); return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); };
    const day = ms => { const d = new Date(ms); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };

    let state = { test: 0, rows: [] }, broken = '';
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.rows)) state = s; } catch (e) { broken = 'The saved log could not be read.'; }
    if (!TESTS[state.test]) state.test = 0;
    state.rows.forEach(r => { if (typeof r.test === 'number') r.test = 'Card 1, ' + FIRST[r.test]; });
    function save() {
        try { localStorage.setItem(KEY, JSON.stringify(state)); broken = ''; } catch (e) { broken = 'NOT SAVED: this phone refuses to store it. Send it before you close the page.'; }
        warn.textContent = broken; warn.hidden = !broken;
    }
    // for the analysis: UTC beside the phone's clock, tabs and new lines out of the notes
    function text() {
        const clean = s => String(s || '').replace(/[\t\r\n]+/g, ' ');
        return ['Typon trim log', 'date\ttime\tUTC\ttest\tsetting\ttraveller cm down\tnotes'].concat(state.rows.map(r =>
            [day(r.t), clock(r.t), new Date(r.t).toISOString(), r.test, r.set + (r.sail ? ' ' + r.sail : ''), clean(r.trav), clean(r.note)].join('\t'))).join('\n');
    }

    const root = el('section', 'log'), warn = el('p', 'warn'), pick = el('div', 'pick'), now = el('p', 'now'), list = el('div', 'rows'), said = el('p', 'said');
    root.id = 'log'; root.appendChild(el('h2', '', 'Test log'));
    root.appendChild(el('p', 'hint', 'Pick the test, then tap A or B at the moment the new setting is on. The time is written for you.'));
    warn.hidden = !broken; warn.textContent = broken;
    TESTS.forEach((t, i) => { const b = el('button', '', t.name); b.type = 'button'; b.onclick = () => { state.test = i; save(); draw(); }; pick.appendChild(b); });
    const big = el('div', 'big');
    ['A', 'B', 'Stop'].forEach(set => {
        const b = el('button', 'set-' + set, set); b.type = 'button';
        if (set !== 'Stop') b.appendChild(el('small'));
        b.onclick = () => {
            const t = TESTS[state.test], last = state.rows.filter(r => r.test === t.name && r.set === set).pop();   // the same setting's traveller, to save typing
            state.rows.push({ t: Date.now(), test: t.name, set: set, sail: t[set] || '', trav: last && set !== 'Stop' ? last.trav : '', note: '' });
            save(); draw(); tick();
        };
        big.appendChild(b);
    });
    const send = el('button', 'send', 'Send the log'), clear = el('button', 'clear', 'Clear'), ends = el('div', 'ends'), copy = el('textarea');
    send.type = clear.type = 'button'; copy.readOnly = true; copy.hidden = true;
    const fallback = () => { copy.value = text(); copy.hidden = false; copy.focus(); copy.setSelectionRange(0, copy.value.length); said.textContent = 'Copy this text and send it.'; };
    send.onclick = () => {
        said.textContent = '';
        if (!navigator.share) return fallback();
        navigator.share({ title: 'Typon trim log', text: text() }).catch(e => { if (e.name !== 'AbortError') fallback(); });
    };
    clear.onclick = () => { if (window.confirm('Delete all ' + state.rows.length + ' lines of the log from this phone? Send it first if you need it.')) { state.rows = []; copy.hidden = true; said.textContent = ''; save(); draw(); tick(); } };
    [send, clear].forEach(b => ends.appendChild(b));
    [warn, pick, big, now, list, ends, said, copy].forEach(e => root.appendChild(e));

    function field(r, key, label, mode) {
        const i = el('input', key); i.value = r[key]; i.placeholder = label; i.setAttribute('aria-label', label + ', ' + clock(r.t));
        if (mode) i.setAttribute('inputmode', mode);
        i.oninput = () => { r[key] = i.value; save(); };
        return i;
    }
    function draw() {
        [].forEach.call(pick.children, (b, i) => { b.className = i === state.test ? 'on' : ''; b.setAttribute('aria-pressed', i === state.test); });
        [].forEach.call(big.children, b => { const s = b.querySelector('small'); if (s) s.textContent = TESTS[state.test][b.firstChild.textContent]; });
        list.textContent = '';
        state.rows.slice().reverse().forEach(r => {                            // newest first, by the buttons
            const row = el('div', 'row'), x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Delete ' + clock(r.t));
            x.onclick = () => { if (window.confirm('Delete the line at ' + clock(r.t) + '?')) { state.rows.splice(state.rows.indexOf(r), 1); save(); draw(); tick(); } };
            row.appendChild(el('span', 'set set-' + r.set, r.set)); row.appendChild(el('span', 'time', clock(r.t)));
            row.appendChild(el('span', 'test', (r.sail || r.test) + (day(r.t) === day(Date.now()) ? '' : ', ' + day(r.t)))); row.appendChild(x);
            const more = el('div', 'more');
            if (r.set !== 'Stop') { more.appendChild(field(r, 'trav', 'Traveller', 'decimal')); more.appendChild(el('span', 'unit', 'cm down')); }
            more.appendChild(field(r, 'note', 'Notes')); row.appendChild(more);
            list.appendChild(row);
        });
        ends.hidden = !state.rows.length;
    }
    function tick() {
        const r = state.rows[state.rows.length - 1], s = r ? Math.max(0, Math.floor((Date.now() - r.t) / 1000)) : 0;
        const run = r && r.set !== 'Stop' && s < 3600;
        now.textContent = run ? r.set + ' for ' + Math.floor(s / 60) + ':' + two(s % 60) + (s >= FULL ? '. Time to change' : '') : 'Not timing';
        now.className = 'now' + (run && s >= FULL ? ' due' : '');
    }
    draw(); tick(); setInterval(tick, 1000);
    window.TrimLog = { el: root, text: text };
})();
