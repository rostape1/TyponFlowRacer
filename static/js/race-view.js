/**
 * Race tab: the course, the suggested route and our progress round it, and why. docs/navigator.md
 *
 * Draws what nav-worker.js works out. The inputs come from the boat (NavFeed.live) or from a past race
 * (NavFeed.replay), chosen here. Advice older than STALE_S, or made on inputs that have since stopped, is
 * taken off the screen, not left on it. The Helm tab shows one line of it (HelmView.setNav), live only.
 * Old iPads run this: nothing newer than helm.js uses.
 */
class RaceView {
    constructor(store, client) {
        this.store = store; this.client = client;
        this.visible = false;
        this.src = null;              // 'live' or a race id
        this.course = null; this.idx = 0; this.done = [];
        this.res = null; this.resAt = 0; this.busy = 0; this.lookT = -1e9; this.asked = 0;
        this.play = { on: false, t: 0, rate: 30, last: 0 };
        this.layersFor = null; this.tideMsg = ''; this.fcTide = this.fcWind = null; this.tideBusy = this.windBusy = false;
        this.saved = {};
        try { this.saved = JSON.parse(localStorage.getItem('raceNav') || '{}'); } catch (e) { /* private mode */ }
    }

    init() {
        this.root = document.getElementById('race-view');
        if (!this.root) return;
        this._build();
        this.live = NavFeed.live(HelmLogic);
        const now = () => this._now();
        this.store.addEventListener('ais', e => this.live.ais(e.detail, now()));
        this.store.addEventListener('ais-batch', e => (e.detail || []).forEach(v => this.live.ais(v, now())));
        setInterval(() => this._tick(), 1000);
        this._gps();
        this._load();
    }
    show() {
        this.visible = true;
        if (!this.map) this._buildMap();
        setTimeout(() => { this.map.invalidateSize(); if (!this.fitted) this._fit(); }, 0);
        this._draw();
    }
    hide() { this.visible = false; }
    // as HelmView: the log's time while the app replays a recording, the clock otherwise
    _now() { return this.client && this.client.isReplay ? this.store.state.lastUpdate || Date.now() : Date.now(); }
    _t() { return this.src === 'live' ? this._now() / 1000 : this.play.t; }
    _save() { try { localStorage.setItem('raceNav', JSON.stringify(this.saved)); } catch (e) { /* private mode */ } }

    // ------------------------------------------------------------ data
    _json(url) { return fetch(url).then(r => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }); }
    _load() {
        Promise.all([this._json('races/courses-bbs2026.json'), this._json('races/bay_shore.json')]).then(a => {
            this.doc = a[0]; this.shore = a[1];
            this._startWorker();
            this._drawLand();
            this._fillCourses();
            this._setSource(this.saved.src || 'live');
        }).catch(e => this._fail('Courses or shoreline did not load: ' + e.message));
    }
    _startWorker() {
        try {
            this.worker = new Worker('js/nav-worker.js');
        } catch (e) { this._fail('Routing cannot run in this browser'); return; }
        this.worker.onerror = e => this._fail('Routing stopped: ' + (e.message || 'its code did not load'));
        this.worker.onmessage = m => {
            m = m.data;
            if (m.id !== this.asked) return;            // an answer for a course or race since left
            this.busy = 0;
            if (m.error) { this.res = null; this.err = 'Routing failed: ' + m.error; } else { this.res = m.res; this.err = ''; this.resAt = this._t(); }
            // a slow course outlasts the 8 h first loaded: fetch the rest, once
            if (this.res && this.res.stuck && this.res.stuck.ends && this.src === 'live' && !this.fcHours) { this.fcHours = 16; this._liveForecast(); }
            this._draw();
        };
        this._sendWater();
    }
    // the closed areas in force: all of them, less those the crew has opened for today's race
    _zones() { const off = this.saved.open || []; return this.doc.zones.filter(z => off.indexOf(z.name) < 0); }
    _sendWater() { this.worker.postMessage({ water: { shore: this.shore, zones: this._zones() } }); }
    _fail(msg) { this.err = msg; this.res = null; this.busy = 0; this._draw(); }

    _setSource(src) {
        const n = this.doc.courses.filter(c => c.race === src)[0];
        if (src !== 'live' && !n) src = 'live';
        this.src = this.saved.src = src; this._save();
        this.sSrc.value = src;
        this.res = null; this.feed = null; this.err = ''; this.asked++; this.busy = 0; this.lookT = -1e9; this.fitted = false;
        this.transport.style.display = src === 'live' ? 'none' : '';
        this.fStart.parentNode.style.display = src === 'live' ? '' : 'none';
        this.fTwd.value = this.fTws.value = '';
        if (src === 'live') this.fStart.value = this.saved.start && this.saved.start > this._now() - 12 * 3600000 ? RaceView.local(this.saved.start) : '';
        this.worker && this.worker.postMessage({ layers: [], wind: null, fresh: true });
        this.layersFor = null; this.tideMsg = ''; this.fcTide = this.fcWind = this.windGrid = null;
        this.tideBusy = this.windBusy = false; this.fcAsk = (this.fcAsk || 0) + 1;
        if (src === 'live') {
            this.feed = this.live;
            this._setCourse(this.saved.course || null, this.saved.idx || 0);
            this._liveForecast();
            return;
        }
        this._setCourse(n.number, 0);
        this.play.on = false; this._draw();
        Promise.all([this._json('races/bbs2026.json'), this._json('races/' + src + '-fleet.json').catch(() => null), this._json('races/tide/' + src + '.json')]).then(a => {
            if (this.src !== src) return;
            this.feed = NavFeed.replay(a[0].races.filter(r => r.id === src)[0], a[0].fields, a[1]);
            this.worker.postMessage({ layers: [NavFeed.tideFile(a[2])], wind: null, fresh: true });
            this.play.t = this.feed.start - 600;
            this.slider.min = Math.round(this.feed.start - 600); this.slider.max = Math.round(this.feed.finish);
            this.play.on = true;
            this._fit(); this._tick();
        }).catch(e => this._fail('This race did not load: ' + e.message));
    }

    _setCourse(number, idx) {
        this.course = this.doc.courses.filter(c => c.number === number)[0] || null;
        this.idx = this.course ? Math.min(idx, this.course.marks.length) : 0;
        this.done = []; this.since = this._now() / 1000; this.shiftIdx = 0;
        this.sCourse.value = number || '';
        if (this.src === 'live') { this.saved.course = number; this.saved.idx = this.idx; this._save(); }
        this.lookT = -1e9; this.res = null; this.asked++; this.busy = 0; this.fitted = false;
        if (this.map) { this._drawCourse(); this._fit(); }
        this._draw();
    }
    // ------------------------------------------------------------ before the start
    _startT() { return this.src === 'live' ? this.fStart.value ? RaceView.at(this.fStart.value) / 1000 || null : null : this.feed && this.feed.start; }
    // At home, not on the Bay: this device's GPS is far from the course, or there is no position at all and no start was set
    _away(t) {
        if (this.src !== 'live' || !this.course || this._isPre(t) || this.live.instruments(t)) return false;
        const p = this.live.track[this.live.track.length - 1];
        return p ? NavEngine.dist(p, this.course.start) > RaceView.AWAY_M : this._startT() == null;
    }
    _isPre(t) { const s = this._startT(); return s != null && t < s; }
    _preChanged() {
        if (this.src === 'live') {
            const old = this.saved.start; this.saved.start = this.fStart.value ? RaceView.at(this.fStart.value) || null : null; this._save();
            if (this.saved.start !== old) { if (this.saved.start > this._now()) { this.idx = this.saved.idx = 0; this._save(); } this._liveForecast(); }
        }
        this.lookT = -1e9; this.res = null; this.asked++; this.busy = 0; this._tick();
    }
    // Backup when the boat's instruments are not reachable (on the website, or with the Pi down): this device's GPS
    _gps() {
        this.gpsMsg = '';
        if (!this.saved.gps) { if (this.gpsId != null) navigator.geolocation.clearWatch(this.gpsId); this.gpsId = null; return; }
        if (!navigator.geolocation || window.isSecureContext === false) { this.gpsMsg = 'This page may not use the device GPS (it needs https: use the website).'; return; }
        if (this.gpsId != null) return;
        this.gpsId = navigator.geolocation.watchPosition(p => {
            this.gpsMsg = '';
            if (Date.now() - p.timestamp < 15000 && p.coords.accuracy < 100) this.live.gps({ lat: p.coords.latitude, lon: p.coords.longitude, sog: p.coords.speed == null || isNaN(p.coords.speed) ? 0 : p.coords.speed / 0.514444, cog: p.coords.heading == null || isNaN(p.coords.heading) ? null : p.coords.heading }, p.timestamp);
        }, e => { this.gpsMsg = e.code === 1 ? 'GPS not allowed for this site in the device settings.' : 'No GPS fix yet.'; }, { enableHighAccuracy: true, maximumAge: 5000 });
    }
    /** Wind for the backup: typed in within the last 45 min, else the forecast here and now. */
    _handWind(t) {
        if (this.src !== 'live' || !this.saved.gps || this.live.instruments(t)) return null;
        if (this.fTwd.value !== '' && this.fTws.value !== '') {
            const old = Math.round((Date.now() - this.typedAt) / 60000);
            return old < 45 ? { twd: +this.fTwd.value, tws: +this.fTws.value, from: 'wind you entered ' + old + ' min ago' } : null;
        }
        const s = this.live.track[this.live.track.length - 1], f = s && this.windGrid && this.windGrid.covers(t) && this.windGrid(s.lat, s.lon, t);
        return f ? { twd: f.twd, tws: f.tws, from: 'the forecast wind, ' + Math.round(f.twd) + '° true ' + Math.round(f.tws) + ' kn' } : null;
    }

    /** The wind to plan with: typed in, else measured on board, else the forecast at the start. */
    _preWind(t) {
        const d = this.fTwd.value === '' ? null : +this.fTwd.value, k = this.fTws.value === '' ? null : +this.fTws.value;
        if (d != null && k != null) return { twd: d, tws: k, from: 'the wind you entered' };
        const now = this.inp && NavAdvice.windTrend(this.inp.wind, t);
        let w = null;
        if (now) w = { twd: now.twd, tws: now.tws, from: 'the wind measured now' };
        else if (this.feed && this.feed.replay) { const first = NavAdvice.windTrend(this.feed.at(this.feed.start + 170).wind, this.feed.start + 170); if (first) w = { twd: first.twd, tws: first.tws, from: 'the wind logged just after the gun (a past race has no earlier one)' }; }
        else if (this.windGrid && this.windGrid.covers(this._startT())) { const f = this.windGrid(this.course.start.lat, this.course.start.lon, this._startT()); w = { twd: f.twd, tws: f.tws, from: 'the forecast for the start' }; }
        if (!w) return null;
        return { twd: d == null ? w.twd : d, tws: k == null ? w.tws : k, from: w.from };
    }

    // the crew's word over ours: which mark is next
    _step(d) {
        if (!this.course) return;
        const n = Math.max(0, Math.min(this.course.marks.length, this.idx + d));
        if (this.src === 'live') { this.idx = n; this.saved.idx = n; this.since = this._now() / 1000; this._save(); } else { this.shiftIdx += d; this.idx = n; }
        this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0; this._draw();
    }

    // The tide forecast (100 m near the Gate, 1 km cells round it) and the wind forecast, for the next 8 h; 16 once a plan runs past that
    _liveForecast() {
        if (this.src !== 'live' || typeof fetchCurrentField !== 'function') return;
        const s0 = this._startT(), skip = s0 ? Math.max(0, Math.floor((s0 - Date.now() / 1000) / 3600) - 1) : 0, asked = this.fcAsk = (this.fcAsk || 0) + 1;
        const hours = Array.from({ length: (this.fcHours || 8) + 1 }, (_, h) => h + skip), kinds = [fetchCurrentFieldHighRes, fetchCurrentField];
        this.fcTry = Date.now(); this.tideBusy = true;
        let refused = 0;                               // the age of a run too old to use
        // one after the other: the boat's link is slow
        const grab = f => hours.reduce((p, h) => p.then(list => { return f(h * 60).catch(() => null).then(g => { if (g && g.stale) refused = g.runAgeHours; if (g && g.u && !g.unavailable) list.push({ g: g }); return list; }); }), Promise.resolve([]));
        grab(kinds[0]).then(a => grab(kinds[1]).then(b => {
            const last = b.length ? b[b.length - 1].g : a.length ? a[a.length - 1].g : null, run = last && _parseSfbofsRunTime(last.model_run), layers = [], held = [[], []];
            if (asked !== this.fcAsk) return;              // the start time changed meanwhile
            this.tideBusy = false;
            if (refused && !(this.fcTide && this.fcTide.run)) this.fcTide = { refused: refused };     // one still in use shows its own age
            if (!run || this.src !== 'live') { if (!this.layersFor) this.tideMsg = 'No tide forecast'; return; }
            // each file says which hour it is for (_t); keep those of the last one's run
            [a, b].forEach((list, k) => {
                const l = NavFeed.tideGrids(list.filter(x => x.g._t && !x.g._pastEnd && x.g.model_run === last.model_run).map(x => ({ t: x.g._t, g: x.g })));
                if (l && l.t.length > 1) { layers.push(l); held[k] = l.t; }
            });
            if (!layers.length && !refused && s0 && s0 > run.getTime() / 1000 + 47 * 3600) this.fcTide = { ends: run.getTime() / 1000 + 48 * 3600 };
            if (!layers.length) { if (!this.layersFor) this.tideMsg = 'No tide forecast'; return; }
            this.tideMsg = 'NOAA tide forecast, run ' + this._when(run.getTime() / 1000);
            this.fcTide = { run: run.getTime() / 1000, t: held[1], fine: held[0] };
            this.worker.postMessage({ layers: layers });
            this.layersFor = Date.now(); this.lookT = -1e9;
        })).catch(() => { if (asked === this.fcAsk) { this.tideBusy = false; if (!this.layersFor) this.tideMsg = 'No tide forecast'; } }).then(() => { if (asked === this.fcAsk) this._liveWind(); });
    }
    _liveWind() {
        if (this.src !== 'live' || typeof fetchWindField !== 'function') return;
        const s0 = this._startT(), now = Date.now(), asked = this.fcAsk, last = Math.max(now, s0 ? s0 * 1000 : 0) / 1000 + ((this.fcHours || 8) + 1) * 3600;
        this.windTry = now; this.windBusy = true;
        fetchWindField(0).then(w => {
            if (asked !== this.fcAsk) return;
            this.windBusy = false;
            if (!w || !w.grid) return;
            // hour 0 is the hour the forecast was made for, not this one: the Pi may hand out one it fetched hours ago
            const g0 = w.grid, b = g0.bounds, T = [], e = [], n = [], told = Date.parse(String(g0.fetched_at).replace(' UTC', ':00Z').replace(' ', 'T')) || now, made = Date.parse(g0.model_obs_time + ':00Z') || told;
            const base = Math.floor(made / 3600000) * 3600, got = Math.min(told, made + 3600000);      // a cache may not say its age, but the forecast's own clock does
            for (let h = Math.max(0, Math.floor((now / 1000 - base) / 3600)); base + h * 3600 <= last; h++) {
                const g = getWindGridForHour(h);
                if (!g) break;
                T.push(base + h * 3600); e.push([].concat.apply([], g.u)); n.push([].concat.apply([], g.v));
            }
            if (T.length < 2) { this.fcWind = { got: got / 1000, t: [] }; return; }
            const W = { t: T, south: b.south, west: b.west, dlat: (b.north - b.south) / (g0.ny - 1), dlon: (b.east - b.west) / (g0.nx - 1), nx: g0.nx, ny: g0.ny, e: e, n: n };
            this.windGrid = NavFeed.windGrid(W); this.fcWind = { got: got / 1000, t: T }; this.lookT = -1e9;
            this.worker.postMessage({ wind: W });
        }).catch(() => { if (asked === this.fcAsk) this.windBusy = false; });
    }
    /** The forecasts, checked against the hours this race needs: from now or the start, to the finish we expect. */
    _forecasts(t) {
        const C = this.course, s0 = this._startT(), from = Math.max(t, s0 || 0), res = this.res;
        let m = 0, p = this.idx ? C.marks[this.idx - 1] : C.start;
        C.marks.slice(this.idx).forEach(k => { m += NavEngine.dist(p, k); p = k; });
        const to = res && res.eta > from ? res.eta : from + Math.max(1800, m / (6 * NavEngine.KN));     // no route yet: at 6 kn round the marks
        return NavFeed.forecasts({ now: t, from: from, to: to, tide: this.fcTide, wind: this.fcWind, tideBusy: this.tideBusy, windBusy: this.windBusy || !this.fcWind && this.tideBusy }, x => this._when(x));
    }

    // ------------------------------------------------------------ each second
    _tick() {
        const wall = Date.now();
        this.live.feed(this.store.state, this._now());
        // internet AIS reaches the app's own vessel list, not the store
        if (!this.pollAt || wall - this.pollAt > 10000) {
            this.pollAt = wall;
            if (!(this.client && this.client.isReplay) && typeof vessels !== 'undefined') vessels.forEach(v => { if (v.mmsi !== 338361814) this.live.ais(v, this._now()); });
        }
        if (this.src === 'live' && this.fcTry && wall - this.fcTry > (this.layersFor && wall - this.layersFor < 3600000 ? 3600000 : 300000)) this._liveForecast();
        // an old wind is asked for again every 5 min, none at all every 15
        else if (this.src === 'live' && !this.tideBusy && !this.windBusy && this.windTry && wall - this.windTry > (this.fcWind ? 330000 : 900000) && !(this.fcWind && wall / 1000 - this.fcWind.got < 5400)) this._liveWind();
        if (!this.feed) return;
        if (this.feed.replay) {
            const p = this.play;
            if (p.on && p.last && this.visible) p.t = Math.min(this.feed.finish, p.t + (wall - p.last) / 1000 * p.rate);
            p.last = wall;
            if (p.t >= this.feed.finish) p.on = false;
        }
        const t = this._t();
        if (this.course && this._isPre(t)) {
            this.inp = this.feed.at(t);
            const w = this._preWind(t), key = w && [Math.round(w.twd / 3), Math.round(w.tws), this._startT()].join();
            if (this.idx) { this.idx = 0; this.done = []; }
            this.preNote.textContent = w ? 'Planned with ' + Math.round(w.twd) + '° true, ' + Math.round(w.tws) + ' kn: ' + w.from + '. Type another wind to try it. After the start it follows the instruments.' : '';
            if (w && !this.busy && this.worker && (key !== this.preKey || !this.res || !this.res.plan || this.lookT === -1e9)) {
                this.preKey = key; this.lookT = t; this.busy = wall; this.asked++;
                this.worker.postMessage({ id: this.asked, plan: { st: { t: this._startT(), lat: this.course.start.lat, lon: this.course.start.lon, twd: w.twd, tws: w.tws }, marks: this.course.marks } });
            }
        } else if (this.course) {
            if (this.res && this.res.plan) { this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0; this.since = t; this.preNote.textContent = ''; }
            if (this.feed.replay) {
                const g = NavAdvice.progress(this.feed.track.filter(p => p.t <= t), this.course.marks, 0, this.feed.start);
                const n = Math.max(0, Math.min(this.course.marks.length, g.idx + this.shiftIdx));
                this.done = g.at;
                if (n !== this.idx) { this.idx = n; this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0; }
            } else {
                const g = NavAdvice.progress(this.feed.track, this.course.marks, this.idx, this.since);
                if (g.idx !== this.idx) { this.idx = g.idx; this.saved.idx = g.idx; this.since = t; this._save(); this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0; }
            }
            // look again each minute, at once after a tack, and when a seek moved the clock
            this.hand = this._handWind(t);
            const inp = this.feed.at(t, this.hand), side = inp.st.side, due = t - this.lookT >= 60 || t < this.lookT - 5 || side !== this.lookSide;
            this.inp = inp;
            if (due && !this.busy && this.idx < this.course.marks.length && this.worker) {
                inp.marks = this.course.marks.slice(this.idx);
                this.lookT = t; this.lookSide = side; this.busy = wall; this.asked++;
                this.worker.postMessage({ id: this.asked, look: inp });
            }
        } else this.inp = this.feed.at(t);
        this._helm(t);
        if (this.visible) this._draw();
    }
    /** What can be said now: the last look's words, counted down, or why there are none. */
    _say(t) {
        if (this.err) return { kind: 'bad', main: 'NO ROUTE', sub: this.err, why: [] };
        if (!this.course) return { kind: 'none', main: 'PICK A COURSE', sub: 'by its number', why: [] };
        if (this.idx >= this.course.marks.length) return { kind: 'none', main: 'FINISHED', sub: '', why: [] };
        if (!this.feed || !this.inp) return { kind: 'none', main: 'LOADING', sub: '', why: [] };
        if (this._isPre(t)) {
            const s = this._startT() - t, m = 'START in ' + (s < 3600 ? NavAdvice.mmss(s) : Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min');
            if (!this.res) return { kind: 'plan', main: m, sub: this._preWind(t) ? 'working out the plan' : 'enter the wind to plan with', why: [] };
            if (!this.res.legs && this.src === 'live' && (this.tideBusy || this.busy || this.lookT === -1e9)) return { kind: 'plan', main: m, sub: 'loading the tide forecast', why: [] };
            return { kind: 'plan', main: m, sub: this.res.say.sub, why: this.res.say.why };
        }
        if (this._away(t)) return { kind: 'plan', main: 'SET THE START', sub: this._startT() ? 'that start has passed: tap Tomorrow, or pick a time' : 'pick the day and time below to see the route', why: ['You are not at the course, so there is no route from here. With a start time ahead, it plans the whole race from the start line.'] };
        if (this.inp.st.bad) return { kind: 'bad', main: 'NO ADVICE', sub: this.inp.st.bad, why: [] };
        if (!this.res) return { kind: 'none', main: '…', sub: 'working out the route', why: [] };
        if (t - this.res.t > RaceView.STALE_S * Math.max(1, this.feed.replay ? this.play.rate / 10 : 1)) return { kind: 'bad', main: 'NO ADVICE', sub: 'the last route is ' + Math.round((t - this.res.t) / 60) + ' min old', why: [] };
        const s = this.res.say;
        if (!this.res.legs) return { kind: 'bad', main: 'NO ADVICE', sub: s.sub || this.res.why, why: [] };
        if (s.kind !== 'count') return { kind: s.kind, main: s.main || '—', sub: s.sub, why: s.why };
        const left = s.at - t, word = s.main.split(' ')[0];
        return left < 3 ? { kind: 'tack', main: word + ' NOW', sub: s.sub, why: s.why, left: 0 } : { kind: 'count', main: word + ' in ' + NavAdvice.mmss(left), sub: s.sub, why: s.why, left: left };
    }
    // One line on the Helm tab: a call, or a countdown under 5 min. Blank otherwise, and never from a past race.
    _helm(t) {
        const h = window._helmView;
        if (!h || !h.setNav) return;
        if (this.src !== 'live' || !this.course) { h.setNav('', ''); return; }
        const s = this._say(t);
        h.setNav(s.kind === 'tack' || s.kind === 'count' && s.left <= 300 ? s.main + ' · ' + s.sub : '', s.kind);
    }

    // ------------------------------------------------------------ DOM
    _el(tag, cls, parent, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; if (parent) parent.appendChild(e); return e; }
    _button(parent, text, f) { const b = this._el('button', 'race-btn', parent, text); b.addEventListener('click', f); return b; }
    _build() {
        const r = this.root;
        this.banner = this._el('div', 'race-banner', r);
        this.bMain = this._el('div', 'race-banner-main', this.banner, '—');
        this.bSub = this._el('div', 'race-banner-sub', this.banner, '');
        this.mapEl = this._el('div', 'race-map', r);
        this.bFit = this._button(this._el('div', 'race-fit', r), 'Whole course', () => { this.whole = !this.whole; this.bFit.textContent = this.whole ? 'This leg' : 'Whole course'; this._fit(); });
        this.bBig = this._button(this.bFit.parentNode, 'Bigger map', () => { const on = this.root.classList.toggle('race-big-map'); this.bBig.textContent = on ? 'Smaller map' : 'Bigger map'; this.map.invalidateSize(); if (!this.held) this._fit(); });
        const side = this._el('div', 'race-side', r), top = this._el('div', 'race-row race-pick', side);
        this.sSrc = this._el('select', 'race-select', top); this.sSrc.setAttribute('aria-label', 'Live or a past race');
        this.sCourse = this._el('select', 'race-select', top); this.sCourse.setAttribute('aria-label', 'Course number');
        this.sSrc.addEventListener('change', () => this._setSource(this.sSrc.value));
        this.sCourse.addEventListener('change', () => this._setCourse(this.sCourse.value, 0));
        this.transport = this._el('div', 'race-row race-transport', side);
        this.bPlay = this._button(this.transport, 'Pause', () => { this.play.on = !this.play.on; this.play.last = Date.now(); this._draw(); });
        this.bRate = this._button(this.transport, '30×', () => { const R = [1, 10, 30, 60]; this.play.rate = R[(R.indexOf(this.play.rate) + 1) % R.length]; this._draw(); });
        this.slider = this._el('input', 'race-slider', this.transport); this.slider.type = 'range'; this.slider.setAttribute('aria-label', 'Time in the race');
        this.slider.addEventListener('input', () => { this.play.t = +this.slider.value; this._tick(); });
        this.clock = this._el('span', 'race-clock', this.transport, '');
        // before the start: when, and the wind to plan with
        this.pre = this._el('div', 'race-row', side);
        const field = (label, type, w) => { const l = this._el('label', 'race-field', this.pre, label + ' '), i = this._el('input', 'race-select', l); i.type = type; i.style.width = w; i.addEventListener('change', () => { if (type === 'number') this.typedAt = Date.now(); this._preChanged(); }); return i; };
        this.fStart = field('Start (San Francisco time)', 'datetime-local', '215px');
        this.bTomorrow = this._button(this.pre, 'Tomorrow', () => { this.fStart.value = RaceView.tomorrow(this.fStart.value, this._now()); this._preChanged(); });
        this.fTwd = field('Wind from', 'number', '80px'); this.fTws = field('Knots', 'number', '70px');
        this.fTwd.min = 0; this.fTwd.max = 360; this.fTws.min = 0; this.fTws.max = 50;
        this.fTwd.placeholder = this.fTws.placeholder = 'auto';
        this.preNote = this._el('div', 'race-note', side, '');
        this.bGps = this._button(this.pre, '', () => { this.saved.gps = !this.saved.gps; this._save(); this._gps(); this.lookT = -1e9; this._tick(); });
        this.fcBox = this._el('div', 'race-card', side);
        this.next = this._el('div', 'race-card race-next', side);
        this.doorBox = this._el('div', 'race-card', side);
        this.whyBox = this._el('div', 'race-card', side);
        this.obs = this._el('div', 'race-card', side);
        this.marks = this._el('div', 'race-card', side);
        this.zoneBox = this._el('div', 'race-card', side);
        const ai = this._el('div', 'race-card', side), row = this._el('div', 'race-row', ai);
        this._el('div', 'race-k', row, 'Routing');
        this.sMode = this._el('select', 'race-select', row); this.sMode.setAttribute('aria-label', 'Routing mode');
        [['onboard', 'Onboard only, no AI'], ['ai', 'Onboard, plus ask AI']].forEach(o => { const e = this._el('option', '', this.sMode, o[1]); e.value = o[0]; });
        this.sMode.value = this.saved.mode === 'ai' ? 'ai' : 'onboard';
        this.sMode.addEventListener('change', () => { this.saved.mode = this.sMode.value; this._save(); this._aiState(); });
        this.bAsk = this._button(ai, 'Ask AI: why this route?', () => this._askAI());
        this.aiText = this._el('div', 'race-ai', ai, '');
        this._el('div', 'race-note', side, 'Not for navigation. Keeps 100 m off the shoreline; knows no depths, piers, moorings or traffic. Check the closed areas and marks against the sailing instructions.');
        this._aiState();
    }
    _fillCourses() {
        const o = (sel, v, text) => { const e = this._el('option', '', sel, text); e.value = v; };
        o(this.sSrc, 'live', 'Live: the boat');
        o(this.sCourse, '', 'Course…');
        this._el('div', 'race-k', this.zoneBox, 'Closed areas: the route keeps out. Set from the sailing instructions');
        this.doc.zones.forEach(z => {
            const l = this._el('label', 'race-line race-check', this.zoneBox), i = this._el('input', '', l); i.type = 'checkbox'; i.checked = this._zones().indexOf(z) >= 0; this._el('span', '', l, ' ' + z.name);
            i.addEventListener('change', () => {
                this.saved.open = (this.saved.open || []).filter(n => n !== z.name).concat(i.checked ? [] : [z.name]); this._save();
                this._sendWater(); if (this.map) this._drawCourse();
                this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0; this._tick();
            });
        });
        this.doc.courses.forEach(c => { o(this.sSrc, c.race, 'Past race: ' + this.doc.regatta + ' R' + c.race.slice(-1)); o(this.sCourse, c.number, 'Course ' + c.number + ': ' + c.name); });
    }

    // ------------------------------------------------------------ map
    _buildMap() {
        const m = this.map = L.map(this.mapEl, { zoomControl: true, attributionControl: true }).setView([37.822, -122.45], 12);
        // a finger or the wheel takes the map over: it stays where it is put until the leg changes or a button asks (fitBounds here is not animated)
        m.on('zoomstart dragstart', () => { if (!this.fitting) this.held = true; });
        this._drawLand();
        const T = _tileTemplates(_tilesFromDisk);
        L.tileLayer(T.dark, Object.assign({ attribution: '© Esri', maxZoom: 16 }, _nativeZoomOpts(_tilesFromDisk))).addTo(m);
        this.gCourse = L.layerGroup().addTo(m); this.gRoute = L.layerGroup().addTo(m); this.gBoats = L.layerGroup().addTo(m);
        if (this.course) this._drawCourse();
    }
    // the shoreline itself, under the tiles: still a chart of sorts when none load. The map and the shoreline arrive in either order
    _drawLand() {
        const g = this.shore && this.shore.grid, m = this.map;
        if (!g || !m || m.getPane('land')) return;
        m.createPane('land'); m.getPane('land').style.zIndex = 150;
        const cv = document.createElement('canvas'), bits = atob(g.data); cv.width = g.cols; cv.height = g.rows;
        const c = cv.getContext('2d'); c.fillStyle = '#4a4f45';
        for (let j = 0; j < g.rows; j++) for (let i = 0; i < g.cols; i++) { const k = j * g.cols + i; if (bits.charCodeAt(k >> 3) >> (k & 7) & 1) c.fillRect(i, g.rows - 1 - j, 1, 1); }
        L.imageOverlay(cv.toDataURL(), [[g.south, g.west], [g.north, g.east]], { pane: 'land' }).addTo(m);
    }
    _label(latlng, text, cls, dir) {
        const span = document.createElement('span'); span.textContent = text;
        return L.tooltip({ permanent: true, direction: dir || 'right', className: 'race-tip ' + (cls || ''), offset: [dir === 'left' ? -8 : dir === 'top' || dir === 'bottom' ? 0 : 8, dir === 'bottom' ? 24 : 0] }).setLatLng(latlng).setContent(span);
    }
    _drawCourse() {
        const g = this.gCourse; g.clearLayers();
        this._zones().forEach(z => { L.polygon(z.ring, { color: '#ff5a5a', weight: 1, fillOpacity: 0.3 }).addTo(g); });
        this.drawnIdx = null;
        if (!this.course) return;
        const C = this.course, pts = [C.start].concat(C.marks).map(p => [p.lat, p.lon]);
        L.polyline(pts, { color: '#9aa6bd', weight: 1, dashArray: '3 6' }).addTo(g);
        // a mark rounded twice is one dot with both its numbers
        const by = {};
        C.marks.forEach((k, i) => { const key = k.lat + ',' + k.lon; (by[key] = by[key] || { k: k, n: [] }).n.push(i + 1); });
        Object.keys(by).forEach(key => {
            const k = by[key].k;
            L.circleMarker([k.lat, k.lon], { radius: 6, color: k.side === 'S' ? '#35c46a' : k.side === 'P' ? '#ff5a5a' : '#fff', weight: 3, fillColor: '#161d2b', fillOpacity: 1 }).addTo(g);
            this._label([k.lat, k.lon], k.finish ? 'Finish' : by[key].n.join(', ')).addTo(g);
        });
    }
    // the leg we are on (boat, route, next mark), or the whole course
    _fit() {
        if (!this.map || !this.course || !this.visible) return;
        const s = this.inp && this.inp.st, k = this.course.marks[this.idx], near = !this.whole && k && s && s.lat != null && NavEngine.dist(s, k) < 30000;
        const legs = this.res && this.res.legs || [];
        const p = near ? [k, s].concat(legs.length ? legs[0].path : []) : legs.reduce((a, l) => a.concat(l.path), [this.course.start].concat(this.course.marks));
        this.fitting = true;
        // on a phone the buttons cover a good part of the map: keep the course out from under them
        const small = this.mapEl.clientWidth < 500, left = small ? 62 : 50, right = small ? 112 : 50, edge = small ? 28 : 50;
        this.map.fitBounds(p.map(q => [q.lat, q.lon]), { paddingTopLeft: [left, edge], paddingBottomRight: [right, edge], maxZoom: 15, animate: false });
        this.fitting = this.held = false; this.fitted = this._view();
    }
    // what the map was last fitted to: it moves by itself only when this changes
    _view() { return (this.whole ? 'whole' : 'leg' + this.idx) + (this.whole || !this.res || !this.res.legs ? '' : this.res.plan ? 'plan' : 'route'); }
    _drawMap(t, say) {
        if (!this.map) return;
        const G = this.gRoute, B = this.gBoats, res = this.res; G.clearLayers(); B.clearLayers();
        if (this.feed) {
            const from = this.feed.replay ? this.feed.start : t - 7200, tr = this.feed.track.filter(p => p.t >= from && p.t <= t);
            if (tr.length > 1) L.polyline(tr.map(p => [p.lat, p.lon]), { color: '#ffd23f', weight: 3, opacity: 0.8, interactive: false }).addTo(G);
        }
        if (this.course && this.course.marks[this.idx]) { const k = this.course.marks[this.idx]; L.circleMarker([k.lat, k.lon], { radius: 13, color: '#fff', weight: 2, fill: false }).addTo(G); this._label([k.lat, k.lon], k.name + (k.est ? ' (est.)' : ''), 'race-tip-next', 'bottom').addTo(G); }
        if (res && res.alt && say.kind === 'plan') L.polyline(res.alt.map(p => [p.lat, p.lon]), { color: '#e8edf5', weight: 2, dashArray: '2 7', opacity: 0.7, interactive: false }).addTo(G);
        if (res && res.altWords && res.alt && say.kind === 'plan') { const m = res.alt[res.alt.length >> 1]; this._label([m.lat, m.lon], res.altWords, 'race-tip-alt', 'top').addTo(G); }
        // a leg without a route is drawn as one, never left out in silence
        if (res && res.stuck && this.course && say.kind === 'plan') {
            const a = res.stuck.from, b = this.course.marks[res.stuck.leg];
            L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color: '#ff5a5a', weight: 4, dashArray: '2 9', interactive: false }).addTo(G);
            this._label([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], 'No route: ' + (res.stuck.ends ? 'forecast ends ' + this._clock(res.stuck.ends) : res.stuck.foul ? 'tide too strong' : 'no way through'), 'race-tip-bad', 'bottom').addTo(G);
        }
        if (res && res.legs && say.kind !== 'bad') {
            res.legs.forEach((l, i) => {
                L.polyline(l.path.filter((p, j) => i || p.t >= t || j === l.path.length - 1 || l.path[j + 1].t >= t).map(p => [p.lat, p.lon]), i ? { color: '#4fb3ff', weight: 3, dashArray: '7 5', opacity: 0.9, interactive: false } : { color: '#27e0ff', weight: 5, interactive: false }).addTo(G);
            });
            (res.turns || []).filter(u => u.t > t).slice(0, 2).forEach(u => {
                L.circleMarker([u.lat, u.lon], { radius: 5, color: '#0c111b', weight: 1, fillColor: '#27e0ff', fillOpacity: 1 }).addTo(G);
                this._label([u.lat, u.lon], (u.up ? 'tack ' : 'gybe ') + NavAdvice.mmss(u.t - (say.kind === 'plan' ? res.t : t)) + ' · ' + NavAdvice.WHY[u.why], 'race-tip-turn', 'left').addTo(G);
            });
        }
        (res && res.fleet && say.kind !== 'bad' ? res.fleet.boats : []).forEach(b => {
            const e = b.name || ''; L.circleMarker([b.lat, b.lon], { radius: 4, color: '#c8a2ff', weight: 1, fillOpacity: 0.9, fillColor: '#c8a2ff' }).bindTooltip(document.createTextNode(e).data.replace(/[<>&]/g, '')).addTo(B);
        });
        const s = this.inp && this.inp.st;
        if (s && s.lat != null) L.circleMarker([s.lat, s.lon], { radius: 8, color: '#0c111b', weight: 2, fillColor: s.bad ? '#8a97ad' : '#ffd23f', fillOpacity: 1 }).addTo(B);
    }

    // ------------------------------------------------------------ render
    _when(t) { return new Date(t * 1000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }); }
    _clock(t) { return new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }); }
    _lines(box, title, lines) { while (box.firstChild) box.removeChild(box.firstChild); this._el('div', 'race-k', box, title); lines.forEach(l => this._el('div', 'race-line', box, l)); }
    _draw() {
        if (!this.visible || !this.root) return;
        const t = this._t(), pre = !!this.course && this._isPre(t), say = this._say(t), C = this.course, res = say.kind === 'bad' || this._away(t) ? null : this.res;
        this.banner.className = 'race-banner race-' + say.kind;
        this.bMain.textContent = say.main; this.bSub.textContent = (this.src === 'live' && this.course && this.inp && this.inp.st.backup && !pre && say.kind !== 'bad' && !this._away(t) ? 'BACKUP · ' : '') + say.sub;
        if (this.feed && this.feed.replay) { this.bPlay.textContent = this.play.on ? 'Pause' : 'Play'; this.bRate.textContent = this.play.rate + '×'; this.slider.value = Math.round(t); this.clock.textContent = this._clock(t); }
        // next mark and how far round we are
        const s = this.inp && this.inp.st, k = C && C.marks[this.idx], n = this.next;
        while (n.firstChild) n.removeChild(n.firstChild);
        n.style.display = k ? '' : 'none';
        if (k) {
            this._el('div', 'race-k', n, 'Next: mark ' + (this.idx + 1) + ' of ' + C.marks.length + (k.finish ? '' : k.side === 'S' ? ', leave to starboard' : ', leave to port'));
            this._el('div', 'race-big', n, k.name);
            if (s && s.lat != null && !s.bad && !pre && !this._away(t)) this._el('div', 'race-line', n, (NavEngine.dist(s, k) / 1852).toFixed(2) + ' nm at ' + Math.round(NavEngine.bearing(s, k)) + '° true' +
                (res && res.legs ? ' · ' + Math.max(0, Math.round((res.legs[0].t - t) / 60)) + ' min, ' + this._clock(res.legs[0].t) : ''));
            if (res) this._el('div', 'race-line', n, res.eta ? 'Finish about ' + this._clock(res.eta) : res.why ? 'No finish time: ' + res.why : '');
            const bar = this._el('div', 'race-bar', n), f = this._el('div', 'race-bar-in', bar); f.style.width = Math.round(100 * this._share(s)) + '%';
        }
        this.doorBox.style.display = res && res.doors ? '' : 'none';
        if (res && res.doors) this._lines(this.doorBox, 'City or north, and when to cross', NavAdvice.doorWords(res.doors, pre ? res.t : t));
        this._lines(this.whyBox, 'Why', say.why.length ? say.why : ['—']);
        const silent = this.src === 'live' && !this.live.instruments(t), backup = silent && this.inp && this.inp.st.backup;
        this.fTwd.parentNode.style.display = this.fTws.parentNode.style.display = pre || silent ? '' : 'none';
        this.bTomorrow.style.display = this.src === 'live' && !pre && silent ? '' : 'none';
        this.bGps.style.display = silent || this.src === 'live' && this.saved.gps ? '' : 'none';
        this.bGps.textContent = this.saved.gps ? 'Stop using this device\'s GPS' : 'No instruments? Use this device\'s GPS';
        if (!pre) this.preNote.textContent = silent && this.gpsMsg ? this.gpsMsg : backup ? 'BACKUP: position from this device, ' + this.hand.from + '. Magnetic wind plus 13° is true. No measured tide, no wind shifts. Enter the wind again when it changes.' : silent && this.saved.gps ? 'Enter the wind (true direction and knots); an entry counts for 45 min.' : '';
        // what it plans with, live only: at the top until the start and whenever something is wrong, else under what it sees
        this.fcBox.style.display = this.src === 'live' && C ? '' : 'none';
        if (this.src === 'live' && C) {
            const F = this._forecasts(t), bad = F.some(f => f.state === 'bad'), next = pre || bad ? this.next : this.marks;
            if (this.fcBox.nextSibling !== next) this.fcBox.parentNode.insertBefore(this.fcBox, next);
            this._lines(this.fcBox, 'Forecasts', []);
            F.forEach(f => { const l = this._el('div', 'race-line race-fc race-fc-' + f.state, this.fcBox); this._el('b', '', l, f.name + ' '); this._el('span', '', l, f.text); });
            if (F[1].state === 'bad') this._el('div', 'race-note', this.fcBox, (F[1].text.indexOf('TOO OLD') ? '' : 'Trying for a newer one every 5 min. ') + (pre ? this._preWind(t) ? 'Better to enter the wind above.' : 'Enter the wind above: there is none to plan with.' : 'The route uses the measured or entered wind.'));
        }
        const o = [];
        if (!pre && res && res.wind) o.push('Wind ' + Math.round(res.wind.twd) + '° true, ' + res.wind.tws.toFixed(0) + ' kn' + (res.wind.shift == null ? '' : ', ' + (Math.abs(res.wind.shift) < 5 ? 'steady' : Math.abs(Math.round(res.wind.shift)) + '° ' + (res.wind.shift > 0 ? 'right' : 'left') + ' of its 20 min average')));
        const tm = res && res.timing;
        if (tm && tm.measured && tm.forecast) o.push('Tide here: measured ' + this._vec(tm.measured) + ', forecast ' + this._vec(tm.forecast) + (tm.both ? '' : ' (measured on one tack only: unconfirmed)'));
        else if (tm) o.push('Tide here: not measured yet, forecast only');
        if (tm) o.push(tm.known ? tm.shiftS ? 'Tide clock: ' + Math.abs(Math.round(tm.shiftS / 60)) + ' min ' + (tm.shiftS > 0 ? 'ahead of' : 'behind') + ' the forecast' : 'Tide clock: no clear difference from the forecast' : 'Tide clock: not enough measured yet');
        if (res && res.fleet) o.push('Other boats on this leg: ' + res.fleet.n + (res.fleet.gain == null ? ', too few on both sides to compare' : ', ' + (Math.abs(res.fleet.gain) < 0.4 ? 'neither side gaining' : (res.fleet.gain > 0 ? 'right' : 'left') + ' side gaining ' + Math.abs(res.fleet.gain).toFixed(1) + ' kn')));
        if (this.src === 'live') o.push((this.tideMsg || 'Tide forecast loading') + (res ? ' · route ' + Math.max(0, Math.round(t - res.t)) + ' s old' : ''));
        else o.push('Past race: only what was known at this moment is used');
        this._lines(this.obs, 'What it sees', o);
        this._marks(C);
        this._drawMap(t, say);
        const v = this._view();
        if (this.res && this.fitted !== v) { if (this.held && String(this.fitted).split(/plan|route/)[0] === v.split(/plan|route/)[0]) this.fitted = v; else this._fit(); }
    }
    _vec(c) { return Math.hypot(c.e, c.n).toFixed(1) + ' kn toward ' + Math.round(NavEngine.norm(Math.atan2(c.e, c.n) * 180 / Math.PI)) + '°'; }
    _share(s) {
        const P = [this.course.start].concat(this.course.marks); let all = 0, got = 0;
        for (let i = 1; i < P.length; i++) {
            const d = NavEngine.dist(P[i - 1], P[i]); all += d;
            if (i <= this.idx) got += d; else if (i === this.idx + 1 && s && s.lat != null) got += Math.max(0, d - NavEngine.dist(s, P[i]));
        }
        return all ? got / all : 0;
    }
    _marks(C) {
        const key = (C ? C.number : '') + '|' + this.idx + '|' + this.done.length;
        if (key === this.marksKey) return;
        this.marksKey = key;
        this._lines(this.marks, C ? 'Course ' + C.number : 'Course', []);
        if (!C) { this._el('div', 'race-line', this.marks, 'Pick a course number above'); return; }
        C.marks.forEach((k, i) => this._el('div', 'race-line' + (i < this.idx ? ' race-done' : i === this.idx ? ' race-now' : ''), this.marks,
            (i < this.idx ? '✓ ' : (i + 1) + '. ') + k.name + (k.side ? k.side === 'S' ? ' · starboard' : ' · port' : '') + (i < this.idx && this.done[i] ? ' · ' + this._clock(this.done[i]) : '')));
        const row = this._el('div', 'race-row', this.marks);
        this._button(row, '◀ Previous mark', () => this._step(-1));
        this._button(row, 'Rounded it ▶', () => this._step(1));
    }

    // ------------------------------------------------------------ the AI option: a second opinion, on request only
    _aiState() {
        const on = this.saved.mode === 'ai';
        this.bAsk.style.display = on ? '' : 'none';
        this.aiText.textContent = '';
        if (!on) return;
        this.bAsk.disabled = true; this.aiText.textContent = 'Checking…';
        fetch('api/race-ai').then(r => r.ok ? r.json() : null).catch(() => null).then(r => {
            if (this.saved.mode !== 'ai') return;
            this.bAsk.disabled = !(r && r.ready);
            this.aiText.textContent = !r || r.ready === undefined ? 'AI works only on the boat\'s own server (the Pi, or a Mac running it), not on this website. The route above does not need it.' : r.ready ? 'Allowed only where the race rules allow it. Nothing is sent until you ask.' : r.why;
        });
    }
    _askAI() {
        const t = this._t(), say = this._say(t), r = this.res;
        if (!r || !r.legs || say.kind === 'bad' || r.plan) { this.aiText.textContent = 'No route to explain right now.'; return; }
        const round = x => x == null ? null : Math.round(x * 10) / 10, T = r.timing, F = r.fleet;
        const facts = { advice: say.main + (say.sub ? ', ' + say.sub : ''), reasons: say.why, next_mark: this.course.marks[this.idx].name, marks_after: this.course.marks.slice(this.idx + 1).map(k => k.name),
            distance_nm: round(NavEngine.dist(this.inp.st, this.course.marks[this.idx]) / 1852), bearing_true: Math.round(NavEngine.bearing(this.inp.st, this.course.marks[this.idx])), leg: r.up ? 'upwind' : 'downwind or reach',
            tack: this.inp.st.side > 0 ? 'port' : 'starboard', wind_true: Math.round(r.wind.twd), wind_kn: round(r.wind.tws), shift_from_20min_mean_deg: round(r.wind.shift),
            city_or_north: r.doors ? NavAdvice.doorWords(r.doors, t).join('. ') : null, planned_turns: (r.turns || []).map(u => ({ in_s: Math.round(u.t - t), why: NavAdvice.WHY[u.why] })), minutes_to_mark: round((r.legs[0].t - t) / 60),
            seconds_gained_by_turning_now: r.tack ? r.tack.gains.map(Math.round) : null, tide_measured_kn_toward: T.measured ? this._vec(T.measured) : null, tide_forecast_kn_toward: T.forecast ? this._vec(T.forecast) : null,
            tide_minutes_ahead_of_forecast: T.known ? Math.round(T.shiftS / 60) : null, other_boats: F ? { left: F.left, right: F.right, right_minus_left_kn_toward_mark: round(F.gain), wind_right_minus_left_deg: F.lift ? round(F.lift.seen) : null } : null };
        this.bAsk.disabled = true; this.aiText.textContent = 'Asking…';
        const at = this._clock(t);
        fetch('api/race-ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(facts) }).then(x => x.json()).then(x => { this.aiText.textContent = x.text ? 'AI, about ' + at + ': ' + x.text : 'AI: ' + (x.error || 'no answer'); })
            .catch(() => { this.aiText.textContent = 'AI: no connection. The onboard route carries on.'; }).then(() => { this.bAsk.disabled = false; });
    }
}
RaceView.STALE_S = 150;
// a time as a datetime-local field wants it, in the device's own zone
// The start is a time in San Francisco, wherever this device's clock is set: a phone one zone east planned the tide of an hour too early.
// local: ms -> '2026-12-27T09:00' there; at: back to ms (NaN when it is not a time).
RaceView.local = ms => {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day + 'T' + (p.hour === '24' ? '00' : p.hour) + ':' + p.minute;
};
RaceView.at = text => {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(text)) return NaN;
    const utc = s => Date.parse(s.slice(0, 16) + ':00Z'), want = utc(text);
    let ms = want;
    for (let i = 0; i < 2; i++) ms += want - utc(RaceView.local(ms));      // twice: the first guess may be across a clock change
    return ms;
};
// the same time of day tomorrow (10:00 when none is set)
RaceView.tomorrow = (text, now) => RaceView.local(RaceView.at(RaceView.local(now).slice(0, 10) + 'T12:00') + 24 * 3600000).slice(0, 10) + 'T' + (/T(\d\d:\d\d)/.exec(text) || [0, '10:00'])[1];
RaceView.AWAY_M = 15 * 1852;
