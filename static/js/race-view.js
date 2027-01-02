/**
 * Race mode of the Map: the course, the suggested route, one time slider and why, over the Map's own chart. docs/navigator.md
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
        this.layersFor = null; this.tideMsg = ''; this.fcTide = this.fcWind = this.fcShore = null; this.tideBusy = this.windBusy = false;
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
        if (!this.gRoute) this._layers();
        [this.gCourse, this.gRoute, this.gBoats, this.gWind, this.gView].forEach(g => g.addTo(map));
        this._mapLayers(true);
        this.tideKey = null;
        if (this.opened == null) this._open(window.innerWidth > 900);
        setTimeout(() => { map.invalidateSize(); if (!this.fitted) this._fit(); }, 0);
        this._draw();
    }
    hide() {
        if (!this.visible) return;
        this.visible = false; this.play.on = false;
        if (this.windCv) this.windCv.style.display = 'none';
        if (map.getPane('tidalCanvas')) map.getPane('tidalCanvas').style.display = '';
        [this.gCourse, this.gRoute, this.gBoats, this.gWind, this.gView].forEach(g => map.removeLayer(g));
        document.body.classList.remove('race-peek', 'race-past');
        this._mapLayers(false);
    }
    // The Map's layers that know only "now" step aside: here the slider says which time is shown. Its own buttons do it, and undo it.
    _mapLayers(on) {
        const is = { flow: !!(tidalFlow && tidalFlow.animating), wind: !!(windOverlay && windOverlay.animating), tide: !!tideMarkersVisible, labels: !!competitorLabelsOn };
        if (on) { this.arrows = map.hasLayer(currentLayer); map.removeLayer(currentLayer); } else if (this.arrows) map.addLayer(currentLayer);      // the station arrows: now, too
        if (tidalFlow) tidalFlow.gridOnly = on;
        const want = on ? { flow: true, wind: false, tide: false, labels: true } : this.before || is;
        if (on) this.before = is;
        Object.keys(want).forEach(k => { if (want[k] !== is[k]) document.getElementById(k + '-toggle').click(); });
        if (!on && tidalFlow) { tidalFlow.setGrid(null); loadCurrentField(); }
    }
    _open(on) {
        this.opened = on;
        this.root.classList.toggle('race-closed', !on);
        if (this.visible) { this._draw(); if (!this.held) this._fit(); }
    }
    // as HelmView: the log's time while the app replays a recording, the clock otherwise
    _now() { return this.client && this.client.isReplay ? this.store.state.lastUpdate || Date.now() : Date.now(); }
    _t() { return this.src === 'live' ? this._now() / 1000 : this.play.t; }
    _save() { try { localStorage.setItem('raceNav', JSON.stringify(this.saved)); } catch (e) { /* private mode */ } }

    // ------------------------------------------------------------ data
    _json(url) { return fetch(url).then(r => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }); }
    _load() {
        Promise.all([this._json('races/courses-bbs2026.json'), this._json('races/bay_shore.json')]).then(a => {
            this.doc = a[0]; this.shore = a[1];
            // until 2 Jan 2027 the six courses we sailed were numbered 1 to 6 here; now the event's own numbers
            if (!this.saved.list) { this.saved.list = 2026; this.saved.course = { 1: '62', 2: '30', 3: '34', 4: '10', 5: '19', 6: '33' }[this.saved.course] || this.saved.course; if (this.saved.course) this.saved.idx = 0; this._save(); }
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
            // the calls take a while: a newer look may be under way, and they still hold for this course, mark and start
            if (m.leave) { if (m.key === this._leaveKey()) { this.leave = { key: m.key, L: m.leave }; this.notesFor = null; } return; }
            if (m.calls) { if (m.key === this._callKey()) this._called(m.calls, m.eta); return; }
            if (m.id !== this.asked) return;            // an answer for a course or race since left
            this.busy = 0;
            if (m.error) { this.res = null; this.err = 'Routing failed: ' + m.error; } else { this.res = m.res; this.err = ''; this.resAt = this._t(); }
            // a slow course outlasts the 8 h first loaded: fetch the rest, once
            const T = this.fcTide && this.fcTide.t;
            if (this.res && (this.res.stuck && this.res.stuck.ends || this.res.plan && T && T.length && this.res.eta > T[T.length - 1]) && this.src === 'live' && !this.fcHours && !this._coast()) { this.fcHours = 16; this._liveForecast(); }
            this._draw();
        };
        this._sendWater();
    }
    // the closed areas in force: all of them, less those the crew has opened for today's race
    _zones() { const off = this.saved.open || []; return this.doc.zones.filter(z => off.indexOf(z.name) < 0).concat(this.course && this.course.zones || []); }
    // a course down the coast: its own shore, areas and wind
    _coast() { return this.course && this.course.coast || null; }
    // the way home: the hours after the start (or now) in which we can be in the Gate, by the miles to go; the tide is asked for those
    _gateHours(t) {
        const c = this._coast(); if (!c || !c.home) return null;
        const s = !this._isPre(t) && this.inp && this.inp.st, a = s && s.lat != null ? s : this.course.start, nm = NavEngine.dist(a, this.course.marks[this.course.marks.length - 1]) / 1852;
        return [Math.max(0, Math.floor(nm / 9) - 1), Math.ceil(nm / 4.2) + 1];
    }
    _leaveKey() { return [this.course && this.course.number, this._startT(), this.fcTide && this.fcTide.run, this.fcTide && this.fcTide.t && this.fcTide.t.length, this.fcWind && this.fcWind.made].join(); }
    // when to leave: every 3 h from 12 before the start chosen to 12 after, once all forecasts are in. Sent after the plan itself is back
    _askLeave(t) {
        const c = this._coast(), key = c && c.home && this._leaveKey();
        if (!key || this.leaveFor === key || !this._isPre(t) || this.busy || !this.res || !this.res.plan || this.tideBusy || this.windBusy) return;
        this.leaveFor = key; const s0 = this._startT(), now = this._now() / 1000;
        this.worker.postMessage({ key: key, leave: { st: this.course.start, marks: this.course.marks, starts: [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(k => s0 + k * 10800).filter(x => x > now) } });
    }
    _sendWater() {
        const c = this._coast(), send = more => this.worker.postMessage({ water: Object.assign({ shore: this.shore, zones: this._zones() }, more) });
        this.waterFor = this.course && this.course.zones ? this.course.number : '';
        if (!c) { send(); return; }
        if (this.land) { send({ land: this.land, coast: Object.assign({ zones: this.course.zones }, c) }); return; }
        this._json('data/land_mask.json').then(l => { this.land = l; if (this._coast()) { this._sendWater(); this.lookT = -1e9; this.res = null; this.asked++; this.busy = 0; } }).catch(e => this._fail('The coastline did not load: ' + e.message));
    }
    _fail(msg) { this.err = msg; this.res = null; this.busy = 0; this._draw(); }

    _setSource(src) {
        const n = this.doc.courses.filter(c => c.race === src)[0];
        if (src !== 'live' && !n) src = 'live';
        this.src = this.saved.src = src; this._save();
        this.sSrc.value = src;
        this.res = null; this.feed = null; this.err = ''; this.asked++; this.busy = 0; this.lookT = -1e9; this.fitted = false;
        this.fTwd.value = this.fTws.value = '';
        if (src === 'live') this.fStart.value = this.saved.start && this.saved.start > this._now() - 12 * 3600000 ? RaceView.local(this.saved.start) : '';
        this.worker && this.worker.postMessage({ layers: [], wind: null, fresh: true });
        this._tide([]); this.view = null;
        this.layersFor = null; this.tideMsg = ''; this.fcTide = this.fcWind = this.fcShore = this.windGrid = null;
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
            const past = [NavFeed.tideFile(a[2])];
            this.worker.postMessage({ layers: past, wind: null, fresh: true }); this._tide(past);
            this.play.t = this.feed.start - 600;
            this.play.on = true;
            this._fit(); this._tick();
        }).catch(e => this._fail('This race did not load: ' + e.message));
    }

    // a past race has one course: another one chosen is a plan, so the old race's track and tide go (1 Jan 2027: Duxship over BBS R1's track)
    _pickCourse(number) {
        const c = this.doc.courses.filter(c => c.number === number)[0];
        this.whole = true;
        if (this.src === 'live' || c && c.race === this.src) { this._setCourse(number, 0); return; }
        this.saved.course = number; this.saved.idx = 0;
        this.play.on = false;
        this._setSource('live');
    }
    _setCourse(number, idx) {
        this.course = this.doc.courses.filter(c => c.number === number)[0] || null;
        // its windward mark goes up when the wind is known: until then as it was last, else for the usual westerly
        if (this.course && this.course.windward) this.course = NavAdvice.place(this.course, number === this.saved.course && this.saved.twd != null ? this.saved.twd : 260);
        this.idx = this.course ? Math.min(idx, this.course.marks.length) : 0;
        this.done = []; this.since = this._now() / 1000; this.shiftIdx = 0;
        if (this.worker && this.waterFor !== (this.course && this.course.zones ? number : '')) this._sendWater();
        // the way home needs other hours of tide than a race from here
        const home = !!(this._coast() && this._coast().home), other = home !== !!this.homeHours; this.homeHours = home;
        if (this.src === 'live' && this.fcTry && other) this._liveForecast();
        else if (this.src === 'live' && this.fcTry && this._coast() && !this.fcShore) this._liveWind();
        this.sCourse.textContent = this.course ? RaceView.title(this.course) + ' ›' : 'Choose ›';
        this._pickerMark();
        if (this.src === 'live') { this.saved.course = number; this.saved.idx = this.idx; this._save(); }
        this.lookT = -1e9; this.res = null; this.asked++; this.busy = 0; this.fitted = false;
        this.view = null;
        if (this.gCourse) { this._drawCourse(); this._fit(); }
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
        this.view = null; this.play.on = false;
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
        // measured now says little of a start hours away: then the forecast for the start, if there is one
        const far = this._startT() - t > 5400 && this.windGrid && this.windGrid.covers(this._startT());
        if (now && !far) w = { twd: now.twd, tws: now.tws, from: 'the wind measured now' };
        else if (this.feed && this.feed.replay) { const first = NavAdvice.windTrend(this.feed.at(this.feed.start + 170).wind, this.feed.start + 170); if (first) w = { twd: first.twd, tws: first.tws, from: 'the wind logged just after the gun (a past race has no earlier one)' }; }
        else if (this.windGrid && this.windGrid.covers(this._startT())) { const f = this.windGrid(this.course.start.lat, this.course.start.lon, this._startT()); w = { twd: f.twd, tws: f.tws, from: 'the forecast for the start', forecast: d == null && k == null }; }
        if (!w) return null;
        return { twd: d == null ? w.twd : d, tws: k == null ? w.tws : k, from: w.from, forecast: !!w.forecast };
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
        const s0 = this._startT(), skip = s0 ? Math.max(0, Math.floor(s0 / 3600) - Math.floor(Date.now() / 3600000)) : 0, asked = this.fcAsk = (this.fcAsk || 0) + 1;
        const G = this._gateHours(this._t()), span = (a, b) => Array.from({ length: Math.max(1, b - a + 1) }, (_, h) => h + a), near = G ? span(skip + G[0], skip + G[1]) : span(skip, skip + (this.fcHours || 8));
        // for the choice of when to leave the coarse grid also for 12 h earlier and later
        const wide = G && this._isPre(this._t()) ? span(Math.max(0, skip + G[0] - 12), skip + G[1] + 12).filter(h => h < 49) : near, hours = near.filter(h => !G || h < 49), kinds = [fetchCurrentFieldHighRes, fetchCurrentField];
        this.fcTry = Date.now(); this.tideBusy = true; this.tideGot = 0; this.tideOf = hours.length + wide.length;
        let refused = 0, lost = 0;                     // the age of a run too old to use; hours that did not come
        this._liveWind();                              // small, and nothing is planned without it
        const limit = p => Promise.race([p, new Promise(done => setTimeout(done, 45000, null))]);      // a file that hangs half way
        const ask = (f, h, again) => limit(f(h * 60)).catch(() => null).then(g => {
            if (g && g.stale) refused = g.runAgeHours;
            if (g && g.u && !g.unavailable) { if (asked === this.fcAsk) this.tideGot++; return { h: h, g: g }; }
            if (again && !refused && asked === this.fcAsk) return ask(f, h, false);
            lost++; return null;
        });
        // the first alone, since it tells which run there is; then four at a time
        const grab = (f, hours) => {
            const got = [], rest = hours.slice(1), next = () => rest.length && asked === this.fcAsk ? ask(f, rest.shift(), true).then(x => { if (x) got.push(x); return next(); }) : null;
            return ask(f, hours[0], true).then(x => { if (x) got.push(x); return Promise.all([next(), next(), next(), next()]); }).then(() => got.sort((x, y) => x.h - y.h));
        };
        grab(kinds[0], hours).then(a => grab(kinds[1], wide).then(b => {
            const last = b.length ? b[b.length - 1].g : a.length ? a[a.length - 1].g : null, run = last && _parseSfbofsRunTime(last.model_run), layers = [], held = [[], []];
            if (asked !== this.fcAsk) return;              // the start time changed meanwhile
            this.tideBusy = false;
            // hours still missing: once more in 20 s, a few times
            if (lost && !refused && (this.fcAgain = (this.fcAgain || 0) + 1) <= 3) setTimeout(() => { if (asked === this.fcAsk) this._liveForecast(); }, 20000); else if (!lost) this.fcAgain = 0;
            if (refused && !(this.fcTide && this.fcTide.run)) this.fcTide = { refused: refused };     // one still in use shows its own age
            if (!run || this.src !== 'live') { if (!this.layersFor) this.tideMsg = 'No tide forecast'; return; }
            // a second try on a worse link must not lose the hours the first one got
            const H = this.tideHeld && this.tideHeld.run === last.model_run && this.tideHeld.s0 === s0 ? this.tideHeld.hours : [{}, {}];
            this.tideHeld = { run: last.model_run, s0: s0, hours: H };
            // each file says which hour it is for (_t); keep those of the last one's run
            [a, b].forEach((list, k) => {
                list.forEach(x => { if (x.g._t && !x.g._pastEnd && x.g.model_run === last.model_run) H[k][x.g._t] = x.g; });
                const l = NavFeed.tideGrids(Object.keys(H[k]).map(Number).sort((x, y) => x - y).map(t => ({ t: t, g: H[k][t] })));
                if (l && l.t.length > 1) { layers.push(l); held[k] = l.t; }
            });
            if (!layers.length && !refused && s0 && s0 > run.getTime() / 1000 + 47 * 3600) this.fcTide = { ends: run.getTime() / 1000 + 48 * 3600 };
            if (!layers.length) { if (!this.layersFor) this.tideMsg = 'No tide forecast'; return; }
            this.tideMsg = 'NOAA tide forecast, run ' + this._when(run.getTime() / 1000);
            this.fcTide = { run: run.getTime() / 1000, t: held[1], fine: held[0] };
            this.worker.postMessage({ layers: layers }); this._tide(layers);
            this.layersFor = Date.now(); this.lookT = -1e9;
        })).catch(() => { if (asked === this.fcAsk) { this.tideBusy = false; if (!this.layersFor) this.tideMsg = 'No tide forecast'; } });
    }
    _liveWind() {
        if (this.src !== 'live' || typeof fetchWindField !== 'function') return;
        const s0 = this._startT(), now = Date.now(), asked = this.fcAsk, last = Math.max(now, s0 ? s0 * 1000 : 0) / 1000 + ((this._coast() ? this._coast().home ? 42 : 24 : this.fcHours || 8) + 1) * 3600;
        this.windTry = now; this.windBusy = true;
        const mine = this.windAsk = (this.windAsk || 0) + 1;       // a slower, older answer does not undo this one
        const coast = this._coast() && typeof fetchCoastWind === 'function' ? fetchCoastWind() : Promise.resolve(null);
        // the coast's wind 3 s after the other at most, or a second time when it comes: on a slow link the other does not wait for it
        let late = false;
        fetchWindField(0).then(w => { const use = c => {
            if (asked !== this.fcAsk || mine !== this.windAsk) return;
            this.windBusy = false;
            if (!w || !w.grid) return;
            // hour 0 is the hour the forecast was made for, not this one: the Pi may hand out one it fetched hours ago
            const g0 = w.grid, b = g0.bounds, T = [], e = [], n = [], told = Date.parse(String(g0.fetched_at).replace(' UTC', ':00Z').replace(' ', 'T')) || now, made = RaceView.hourOf(g0.model_obs_time) || told;
            const base = Math.floor(made / 3600000) * 3600, got = Math.min(told, made + 3600000), ran = (RaceView.hourOf(g0.model_run) || got) / 1000;      // a cache may not say its age, but the forecast's own clock does
            for (let h = Math.max(0, Math.floor((now / 1000 - base) / 3600)); base + h * 3600 <= last; h++) {
                const g = getWindGridForHour(h);
                if (!g) break;
                T.push(base + h * 3600); e.push([].concat.apply([], g.u)); n.push([].concat.apply([], g.v));
            }
            if (T.length < 2) { this.fcWind = { got: got / 1000, made: ran, t: [] }; return; }
            const W = { t: T, south: b.south, west: b.west, dlat: (b.north - b.south) / (g0.ny - 1), dlon: (b.east - b.west) / (g0.nx - 1), nx: g0.nx, ny: g0.ny, e: e, n: n };
            // one as old as the other may be (6 h), or it is left out
            this.fcShore = c ? { run: c.runs[0], t: c.t } : null;
            if (c && now / 1000 - c.runs[0] <= 6 * 3600) W.fine = NavFeed.coastWind(c);
            this.windGrid = NavFeed.windGrid(W); this.windBox = { south: W.south, west: W.west, north: b.north, east: b.east }; this.fcWind = { got: got / 1000, made: ran, t: T }; this.lookT = -1e9;
            this.worker.postMessage({ wind: W });
        };
            return Promise.race([coast, new Promise(done => setTimeout(() => { late = true; done(null); }, 3000))]).then(c => { use(c); if (late && !c) coast.then(x => { if (x) use(x); }); });
        }).catch(() => { if (asked === this.fcAsk && mine === this.windAsk) this.windBusy = false; });
    }
    /** The forecasts, checked against the hours this race needs: from now or the start, to the finish we expect. */
    _forecasts(t) {
        const C = this.course, s0 = this._startT(), from = Math.max(t, s0 || 0), res = this.res;
        let m = 0, p = this.idx ? C.marks[this.idx - 1] : C.start;
        C.marks.slice(this.idx).forEach(k => { m += NavEngine.dist(p, k); p = k; });
        const to = res && res.eta > from ? res.eta : from + Math.max(1800, m / (6 * NavEngine.KN));     // no route yet: at 6 kn round the marks
        // to Monterey: the Bay's tide for the first 4 h, less once we are out there
        const c = this._coast(), st = this.inp && this.inp.st, G = this._gateHours(t), out = c && !G && st && !this._isPre(t) && st.lat < 37.6;
        return NavFeed.forecasts({ now: t, from: from, to: to, coasting: !!c, shoreWind: this.fcShore, outside: !!out, tideFrom: G ? Math.max(from, (res && res.eta > from ? res.eta : from + G[1] * 3600) - 3 * 3600) : 0, tideTo: G ? to : c ? Math.min(to, from + (out ? 0 : 4 * 3600)) : 0, tide: this.fcTide, wind: this.fcWind, tideBusy: this.tideBusy, windBusy: this.windBusy || !this.fcWind && this.tideBusy }, x => this._when(x));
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
        if (this.src === 'live' && typeof fetchShoreWinds === 'function' && !(wall - this.shoreTry < 330000)) {
            this.shoreTry = wall;
            fetchShoreWinds().then(s => { this.shoreWinds = s; });
        }
        if (this.src === 'live' && !this.tideBusy && this.fcTry && wall - this.fcTry > (this.layersFor && wall - this.layersFor < 3600000 ? 3600000 : 300000)) this._liveForecast();
        // an old wind is asked for again every 5 min, none at all every 15
        else if (this.src === 'live' && !this.tideBusy && !this.windBusy && this.windTry && wall - this.windTry > (this.fcWind ? 330000 : 60000) && !(this.fcWind && wall / 1000 - this.fcWind.got < 5400)) this._liveWind();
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
            // a windward mark set on the day: upwind of the start, in the wind we plan with
            if (w && this.course.windward && Math.abs(NavEngine.norm(w.twd - this.course.twd + 180) - 180) > 4) {
                this.course = NavAdvice.place(this.course, w.twd); this.saved.twd = this.course.twd; this._save();
                this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0;
                if (this.gCourse) this._drawCourse();
            }
            this.preNote.textContent = w ? 'Wind: ' + w.from + '. Type over it to compare; clear it to go back.' + (this.course.windward ? ' The windward mark is drawn 1.25 nm upwind of the start; the real one is set on the day.' : '') : '';
            this.fTwd.placeholder = w ? Math.round(w.twd) + '°' : 'none yet'; this.fTws.placeholder = w ? Math.round(w.tws) + ' kts' : 'none yet';
            if (w && !this.busy && this.worker && (key !== this.preKey || !this.res || !this.res.plan || this.lookT === -1e9)) {
                this.preKey = key; this.lookT = t; this.busy = wall; this.asked++;
                this.worker.postMessage({ id: this.asked, key: this._callKey(), plan: { st: { t: this._startT(), lat: this.course.start.lat, lon: this.course.start.lon, twd: w.twd, tws: w.tws, forecast: w.forecast }, marks: this.course.marks } });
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
                this.worker.postMessage({ id: this.asked, key: this._callKey(), look: inp });
            }
        } else this.inp = this.feed.at(t);
        this._helm(t); this._askLeave(t);
        if (this.visible) this._draw();
    }
    _callKey() { return [this.src, this.course && this.course.number, this.idx, this._startT()].join(); }
    /** In or out at each headland came in. After a new forecast: what it changed, said for 15 min. */
    _called(calls, eta) {
        const key = [this.course.number, this._startT()].join(), run = [this.fcTide, this.fcWind].map(f => f ? f.run || f.made : 0).join(), old = this.calls;
        if (old && old.key === key && old.run !== run && calls.length) { const s = NavAdvice.changed(old, { eta: eta, calls: calls }); if (s) this.fcNews = { s: s, at: Date.now(), key: key }; }
        // the forecast's word on the spinnaker, when it has to come down
        const legs = this.res && this.res.legs, W = this.windGrid, kite = legs && W && this.tideAt ? NavAdvice.coastWords(legs[legs.length - 1].path, (a, b, x) => W.covers(x) ? W(a, b, x) : null, this.tideAt, x => this._clock(x), []).short || '' : '';
        this.calls = { at: this._t(), key: key, run: run, eta: eta, calls: calls, kite: /down by|Too much/.test(kite) ? kite : '' }; this.briefOf = null; this._draw();
    }
    // made again every 10 min in the race: none from before that is shown as if it were
    // (t may be the slider's time: how old they are goes by the clock)
    _callsNow(t) { const now = this._t(); return this.calls && this.course && (this._isPre(now) || now - this.calls.at < 1800) && this.calls.key === [this.course.number, this._startT()].join() ? this.calls.calls.filter(k => k.t > t) : []; }
    // down the coast, when there is no turn to call: the next headland in big letters, under it what a new forecast changed or the spinnaker
    _coastSay(t, s) {
        // going home: the engine first, for as long as the plan has it on
        const on = this._coast().home && this.res && this.res.legs && (!s.main || s.kind === 'hold') && NavAdvice.stretches(this.res.legs[0].path).filter(m => m.from <= t + 60 && m.to > t)[0];
        if (on) return { kind: 'hold', main: 'Engine until ' + this._clock(on.to), sub: 'too little wind to sail at 4 kts', why: [] };
        const n = this.fcNews, k = this._callsNow(t)[0], at = k && (k.turn ? NavAdvice.offWords(k.off) + ' ' + k.name : k.name + (k.near ? '' : ', ' + NavAdvice.offWords(k.off)));
        if (!k) return s;
        const news = n && Date.now() - n.at < 900000 && n.key === this.calls.key ? n.s : '';
        if (s.main && s.kind !== 'hold') return { kind: s.kind, main: s.main, sub: news || s.sub, why: s.why };
        return { kind: s.kind, main: k.turn ? 'Turn at ' + this._clock(k.t) : k.near ? 'Pass ' + NavAdvice.offWords(k.off) : 'Stay in', sub: news || at + (this.calls.kite ? ' · ' + this.calls.kite : ''), why: s.main && s.sub ? [s.sub.charAt(0).toUpperCase() + s.sub.slice(1)].concat(s.why) : s.why };
    }
    /** What can be said now: the last look's words, counted down, or why there are none. */
    _say(t) {
        if (this.err) return { kind: 'bad', main: 'NO ROUTE', sub: this.err, why: [] };
        if (!this.course) return { kind: 'none', main: 'Race plan', sub: 'pick a course, then the start', why: [] };
        if (this.idx >= this.course.marks.length) return { kind: 'none', main: 'FINISHED', sub: '', why: [] };
        if (!this.feed || !this.inp) return { kind: 'none', main: 'LOADING', sub: '', why: [] };
        if (this._isPre(t)) {
            const s = this._startT() - t, m = 'START in ' + (s < 3600 ? NavAdvice.mmss(s) : Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min');
            if (!this.res) return { kind: 'plan', main: m, sub: this.tideBusy || this.windBusy ? 'loading the forecast' + (this.tideBusy ? ': tide ' + this.tideGot + ' of ' + this.tideOf : '') : this._preWind(t) ? 'working out the route' : 'the wind forecast did not load: trying again', why: [] };
            if (!this.res.legs && this.src === 'live' && (this.tideBusy || this.busy || this.lookT === -1e9)) return { kind: 'plan', main: m, sub: 'loading the tide forecast', why: [] };
            const side = /^first leg/.test(this.res.say.sub) ? '' : this.res.say.sub;
            if (this.res.stuck && this.res.stuck.ends && this.tideBusy) return { kind: 'plan', main: m, sub: 'a slow race: loading later tide hours', why: this.res.say.why };
            const wait = this.res.wait ? 'wait ' + (this.res.wait < 5400 ? Math.round(this.res.wait / 60) + ' min' : Math.round(this.res.wait / 360) / 10 + ' h') + ' for wind' : '', light = this.res.wind && this.res.wind.tws < 5 ? 'only ' + Math.round(this.res.wind.tws) + ' kn at the start' : '';
            return { kind: 'plan', main: m, sub: (this.res.eta ? 'Finish about ' + this._clock(this.res.eta) + (wait || light || side ? ' · ' : '') : '') + (wait || light || side), why: this.res.say.why };
        }
        if (this._away(t)) return { kind: 'plan', main: 'SET THE START', sub: this._startT() ? 'that start has passed: tap Tomorrow, or pick a time' : 'pick the day and time below to see the route', why: ['You are not at the course, so there is no route from here. With a start time ahead, it plans the whole race from the start line.'] };
        if (this.inp.st.bad) return { kind: 'bad', main: 'NO ADVICE', sub: this.inp.st.bad, why: [] };
        if (!this.res) return { kind: 'none', main: '…', sub: 'working out the route', why: [] };
        if (t - this.res.t > RaceView.STALE_S * Math.max(1, this.feed.replay ? this.play.rate / 10 : 1)) return { kind: 'bad', main: 'NO ADVICE', sub: 'the last route is ' + Math.round((t - this.res.t) / 60) + ' min old', why: [] };
        const s = this.res.say;
        if (!this.res.legs) return { kind: 'bad', main: 'NO ADVICE', sub: s.sub || this.res.why, why: [] };
        if (s.kind !== 'count') { const c = this._coast() && s.kind !== 'tack' ? this._coastSay(t, s) : s; return { kind: c.kind, main: c.main || '—', sub: c.sub, why: c.why }; }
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
    _el(tag, cls, parent, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = RaceView.kts(text); if (parent) parent.appendChild(e); return e; }
    /** Speeds as the crew says them. The engine's words have kn. */
    static kts(s) { return String(s).replace(/(\d\+?) kn\b/g, '$1 kts'); }
    _button(parent, text, f) { const b = this._el('button', 'race-btn', parent, text); b.addEventListener('click', f); return b; }
    _build() {
        const r = this.root;
        this.banner = this._el('div', 'race-banner', r);
        // everything that is not time stands here: close, what comes next, the plan in words, what the map shows
        const bar1 = (text, name, cls, f) => { const b = this._button(this.banner, text, f); b.className = 'race-ib ' + cls; b.setAttribute('aria-label', name); return b; };
        bar1('✕', 'Close race mode', 'race-x', () => window._raceMode(false));
        const say = this._el('div', 'race-banner-words', this.banner); say.addEventListener('click', () => { if (this.course) { this._fit(); this._draw(); } });      // and back to the whole course
        this.bMain = this._el('div', 'race-banner-main', say, '—');
        this.bSub = this._el('div', 'race-banner-sub', say, '');
        this.bNotes = bar1('i', 'This plan explained', 'race-i', () => { this._menu(false); this._notes(!this.notesOn); });
        this.bMenu = bar1('', 'What the map shows', 'race-layers-btn', () => this._menu(!this.menuOn)); this.bMenu.setAttribute('aria-expanded', 'false');
        for (let i = 0; i < 3; i++) this._el('span', '', this.bMenu);
        this.mapEl = this._el('div', 'race-map', r);
        const right = this._el('div', 'race-fit', r);
        // tide as colours and streaks, the forecast wind as white arrows with knots, the shore stations' wind as it is now
        this.showTide = true; this.showWind = false;
        this.menu = this._el('div', 'race-menu', right); this.menu.setAttribute('role', 'group'); this.menu.setAttribute('aria-label', 'What the map shows');
        const tick = (name, note, flip) => { const b = this._el('button', '', this.menu); b.setAttribute('role', 'checkbox'); this._el('i', '', b, '✓').setAttribute('aria-hidden', 'true'); const w = this._el('span', '', b, name); b.note = this._el('small', '', w, note); b.addEventListener('click', () => { flip(); this.tideKey = null; this._draw(); }); return b; };
        this.mTide = tick('Tide', 'colour: how strong, in kts', () => { this.showTide = !this.showTide; });
        this.key = this._el('div', 'race-key', this.menu); ['0', '1', '2', '3', '4+'].forEach(x => this._el('span', '', this.key, x));
        this.mWind = tick('Forecast wind', 'white arrows, in kts', () => { this.showWind = !this.showWind; });
        this.mNow = tick('Live wind', '', () => { this.windOn = !this.windOn; });
        this.windNote = this._el('div', 'race-wind-note', right);
        const zoom = this._el('div', 'race-zoom', right);
        this._button(zoom, '+', () => map.zoomIn()).setAttribute('aria-label', 'Zoom in'); this._button(zoom, '−', () => map.zoomOut()).setAttribute('aria-label', 'Zoom out');
        // always in reach: the course, the start, and one slider for the time shown
        const bar = this._el('div', 'race-time', r), sum = this.sum = this._el('button', 'race-sum', bar), words = this._el('span', 'race-sum-words', sum);
        this.sumMain = this._el('span', 'race-sum-main', words); this.sumSub = this._el('span', 'race-sum-sub', words); this.sumDo = this._el('span', 'race-sum-do', sum);
        sum.addEventListener('click', () => this._open(!this.opened));
        const plan = this._el('div', 'race-row race-plan-row', bar);
        this.clock = this._el('div', 'race-clock', bar, '');
        this.transport = this._el('div', 'race-go', bar);
        this.bPlay = this._button(this.transport, '', () => { this.play.on = !this.play.on; this.play.last = Date.now(); if (this.play.on && !this.feed.replay && this._viewT(this._t()) >= this._range(this._t())[1]) this.view = this._range(this._t())[0]; this._draw(); }); this.bPlay.className = 'race-play';
        this.bRate = this._button(this.transport, '30×', () => { const R = [1, 10, 30, 60]; this.play.rate = R[(R.indexOf(this.play.rate) + 1) % R.length]; this._draw(); });
        const line = this._el('div', 'race-lines', this.transport), one = this._el('div', 'race-line1', line);
        this.clock = this._el('span', 'race-clock', one, ''); this.to = this._el('span', 'race-to', one, ''); const two = this._el('div', 'race-line2', line); this.soon = this._el('span', 'race-soon', two, ''); this.there = this._el('span', 'race-there', two, ''); this.here2 = this._el('span', 'race-here2', two, '');
        this.bNow = this._button(this.transport, 'Now', () => { this.view = null; this.play.on = false; this._draw(); });
        this.bEdit = this._button(this.transport, 'Edit', () => this._open(true)); this.bEdit.className += ' race-edit';
        const nums = this._el('div', 'race-nums', this.transport); this.here = this._el('span', 'race-here', nums, ''); this.ends = this._el('span', 'race-ends', nums, '');
        // one line of time, with the plan's marks on it: drag the knob, tap a mark, or tap anywhere on the line
        const track = this.track = this._el('div', 'race-track', this.transport);
        this.stops = this._el('div', 'race-stops', track);
        this.slider = this._el('input', 'race-slider', track); this.slider.type = 'range'; this.slider.setAttribute('aria-label', 'Time shown on the map');
        this.slider.addEventListener('input', () => {
            const v = +this.slider.value;
            if (this.feed && this.feed.replay) { this.play.t = v; this._tick(); return; }
            this.view = v; this.viewAt = Date.now(); this._drawTime(this._t());
        });
        this._dragging(track);
        this.warn = this._el('div', 'race-warn', bar, '');
        const side = this._el('div', 'race-side', r), list = this._el('div', 'race-list', side);
        // the settings, as a list: what on the left, its value on the right
        const item = (label, kind, more) => { const l = this._el('label', 'race-item', list), w = this._el('span', 'race-item-k', l, label); if (more) this._el('small', '', w, more); const e = this._el(kind, 'race-value', l); e.setAttribute('aria-label', label); return e; };
        this.sCourse = item('Course', 'button'); this.sCourse.addEventListener('click', () => this._picker(true));
        const field = (label, type, more) => { const e = item(label, 'input', more); e.type = type; e.addEventListener('change', () => { if (type === 'number') this.typedAt = Date.now(); this._preChanged(); }); return e; };
        this.fStart = field('Start', 'datetime-local', 'San Francisco time');
        this.fTwd = field('Wind from', 'number', '° true'); this.fTws = field('Wind speed', 'number', 'knots');
        this.fTwd.min = 0; this.fTwd.max = 360; this.fTws.min = 0; this.fTws.max = 50;
        this.fTwd.inputMode = this.fTws.inputMode = 'numeric';
        this.sSrc = item('Follow', 'select'); this.sSrc.addEventListener('change', () => this._setSource(this.sSrc.value));
        const gps = () => { this.saved.gps = !this.saved.gps; this._save(); this._gps(); this.lookT = -1e9; this._tick(); };
        this.bGpsSet = item('This device\'s GPS', 'button', 'when the boat\'s is out of reach'); this.bGpsSet.addEventListener('click', gps);
        this.preNote = this._el('div', 'race-note', side, '');
        this.bPick = this._button(plan, 'Choose a course', () => { this._open(true); this._picker(true); });
        this.bTomorrow = this._button(plan, 'Tomorrow', () => { this.fStart.value = RaceView.tomorrow(this.fStart.value, this._now()); this._preChanged(); });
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
        this.pickEl = this._el('div', 'race-pick', r);
        // the plan in words, for the whole crew. Under the banner, which stays in sight
        const notes = this.notesEl = this._el('div', 'race-notes', r), top = this._el('div', 'race-notes-top', notes);
        this._el('b', '', top, 'The plan explained'); this._button(top, 'Done', () => this._notes(false));
        this.notesBody = this._el('div', 'race-notes-body', notes); this.notesPlan = this._el('div', '', this.notesBody);
        const fold = title => { const d = this._el('details', 'race-fold', this.notesBody); this._el('summary', '', d, title); return d; };
        this.notesMore = fold('The numbers behind it'); this.notesNums = this._el('div', '', this.notesMore);
        const how = fold('How the navigator works');
        RaceView.NOTES.forEach(n => { this._el('h3', '', how, n[0]); n[1].forEach(p => this._el('p', '', how, p)); });
        // playing a plan: ten steps a second, not one
        setInterval(() => { if (this.visible && this.play.on && this.feed && !this.feed.replay) this._playPlan(); }, 100);
    }
    _notes(on) {
        this.notesOn = on; this.root.classList.toggle('race-reading', on);
        if (on) { this.notesFor = null; this._notesPlan(this._t()); this.notesBody.scrollTop = 0; }
    }
    /** NavAdvice.brief of the route as it stands, kept until the route or the tide is another. */
    _brief(t, res) {
        if (this.briefOf && this.briefOf[0] === res && this.briefOf[1] === this.tideAt && this.briefOf[2] === this.windGrid) return this.briefOf[3];
        const C = this.course, pre = this._isPre(t), live = this.src === 'live', say = this._say(t);
        const first = C.marks.length - res.legs.length, by = pre ? this._preWind(t) : null, st = this.inp && this.inp.st, own = !pre && st && st.twd != null ? { twd: st.twd, tws: st.tws } : null;
        const b = NavAdvice.brief({
            title: RaceView.title(C), start: pre ? this._when(this._startT()) : null, from: by ? by.from : st && st.backup ? 'the backup, not our instruments' : '',
            wind: by || own, eta: res.eta, late: res.why || 'the rest is not worked out', legs: res.legs, marks: C.marks.slice(first), calls: this._callsNow(t), why: say.why, clock: x => this._clock(x),
            tideAt: this.tideAt, windAt: live && this.windGrid ? (la, lo, x) => this.windGrid.covers(x) ? this.windGrid(la, lo, x) : null : null
        });
        this.briefOf = [res, this.tideAt, this.windGrid, b];
        return b;
    }
    /** This plan: its times, wind, sides and reasons, in words. Written again only when the words change, so it can be read in peace. */
    _notesPlan(t) {
        const S = [], N = [], C = this.course, pre = !!C && this._isPre(t), say = this._say(t), ok = say.kind !== 'bad' && !this._away(t), res = ok ? this.res : null, live = this.src === 'live';
        if (!res || !res.legs) S.push(['No plan yet', [!C ? 'Choose a course and a start time first.' : 'No route to explain just now: ' + (say.main + ', ' + say.sub).replace(/, $/, '') + '.'].concat(say.why)]);
        else {
            const first = C.marks.length - res.legs.length;
            this._brief(t, res).forEach(x => S.push(x));
            const go = this.leave && this.leave.key === this._leaveKey() && pre ? NavAdvice.leaveWords(this.leave.L, x => this._when(x)) : [];
            if (go.length) S.splice(1, 0, ['When to leave', go, true]);
            if (live && (this.tideBusy || this.windBusy)) S.unshift(['Still loading', ['The ' + (this.tideBusy ? 'tide' : 'wind') + ' forecast is not all here yet, so this plan will still change.']]);
            const way = (d, at) => NavAdvice.doorWords(d, at);
            if (res.doors) N.push(['City side, middle or north' + (res.home ? ', going out' : ''), way(res.doors, pre ? res.t : t)]);
            if (res.home) N.push(['The same on the way to ' + C.marks[first + res.home.i].name, way(res.home.doors, res.t)]);
            if (say.why.length) N.push(['What was compared', say.why]);
        }
        if (live && C) N.push(['The forecasts it uses', this._forecasts(t).map(f => f.name + ': ' + f.text)]);
        const key = JSON.stringify([S, N]); if (key === this.notesFor) return;
        this.notesFor = key;
        const put = (e, list, top) => { while (e.firstChild) e.removeChild(e.firstChild); list.forEach((s, i) => { this._el(top && !i ? 'h2' : 'h3', '', e, s[0]); (top && !s[2] ? [s[1].join(' ')] : s[1]).forEach(p => this._el('p', '', e, p.charAt(0).toUpperCase() + p.slice(1))); }); };
        put(this.notesPlan, S, true); put(this.notesNums, N, false); this.notesMore.style.display = N.length ? '' : 'none';
    }
    _fillCourses() {
        const o = (sel, v, text) => { const e = this._el('option', '', sel, text); e.value = v; };
        o(this.sSrc, 'live', 'Live: the boat');
        this._el('div', 'race-k', this.zoneBox, 'Closed areas: the route keeps out. Set from the sailing instructions');
        this.doc.zones.forEach(z => {
            const l = this._el('label', 'race-line race-check', this.zoneBox), i = this._el('input', '', l); i.type = 'checkbox'; i.checked = this._zones().indexOf(z) >= 0; this._el('span', '', l, ' ' + z.name);
            i.addEventListener('change', () => {
                this.saved.open = (this.saved.open || []).filter(n => n !== z.name).concat(i.checked ? [] : [z.name]); this._save();
                this._sendWater(); if (this.gCourse) this._drawCourse();
                this.res = null; this.lookT = -1e9; this.asked++; this.busy = 0; this._tick();
            });
        });
        this.doc.courses.forEach(c => { if (c.race) o(this.sSrc, c.race, 'Past race: ' + this.doc.regatta + ' R' + c.race.slice(-1)); });
        this._fillPicker();
    }
    /** The list of courses: those we have sailed first, then the event's own by number. A tap draws the course above and leaves the list open, to look through them. */
    _fillPicker() {
        const P = this.pickEl, top = this._el('div', 'race-pick-top', P), find = this._el('input', 'race-pick-find', top);
        find.type = 'text'; find.inputMode = 'numeric'; find.placeholder = 'Number or mark'; find.setAttribute('aria-label', 'Find a course by number or mark');
        this._button(top, 'Done', () => this._picker(false));
        const box = this.pickList = this._el('div', 'race-pick-list', P), C = this.doc.courses.filter(c => !c.race);
        this.pickRows = []; this.pickHeads = [];
        const part = (title, list, own) => {
            const h = this._el('div', 'race-pick-head', box, title), rows = list.map(c => {
                const b = this._el('button', 'race-pick-row', box), n = /^\d/.test(c.number);
                b.type = 'button'; b.course = c.number; b.own = own; b.words = (c.number + ' ' + c.name + ' ' + (c.from || '') + ' ' + (c.sailed || '')).toLowerCase();
                this._el('b', n ? '' : 'race-pick-word', b, n ? c.number : RaceView.title(c));
                const w = this._el('span', '', b); this._el('span', 'race-pick-name', w, c.name);
                const small = [own ? c.sailed : '', c.from ? 'Starts ' + (/^(north|west)/.test(c.from) ? '' : 'off ') + c.from : '', c.nm ? c.nm + ' nm' : ''].filter(Boolean).join(' · ');
                if (small) this._el('small', '', w, small);
                b.addEventListener('click', () => this._pickCourse(c.number));
                return b;
            });
            this.pickHeads.push([h, rows]); this.pickRows = this.pickRows.concat(rows);
        };
        part('Courses we have sailed', C.filter(c => c.sailed).sort((a, b) => a.sailed < b.sailed ? -1 : 1), true);
        part('All ' + this.doc.regatta + ' courses', C.filter(c => !c.title), false);
        // a number finds that course alone, anything else any part of the words
        find.addEventListener('input', () => {
            const q = find.value.trim().toLowerCase(), num = /^\d+$/.test(q);
            this.pickRows.forEach(b => { b.style.display = !q || (num ? b.course.indexOf(q) === 0 : b.words.indexOf(q) >= 0) ? '' : 'none'; });
            this.pickHeads.forEach(x => { x[0].style.display = x[1].some(b => !b.style.display) ? '' : 'none'; });
            box.scrollTop = 0;
        });
        find.addEventListener('keydown', e => { if (e.key === 'Enter') { const hit = this.pickRows.filter(b => !b.style.display); if (hit.length) this._pickCourse(hit[0].course); find.blur(); } });
        this._pickerMark();
    }
    _picker(on) {
        this.root.classList.toggle('race-picking', on);
        if (on && this.pickList) {      // tapped before the courses came: the list shows as soon as it is in
            const r = (this.pickRows || []).filter(b => b.className.indexOf(' on') > 0)[0];
            this.pickList.scrollTop = r ? Math.max(0, r.offsetTop - this.pickList.offsetTop - 60) : 0;
        } else if (!on) { this.held = false; }
        this._draw(); if (!this.held) this._fit();
    }
    _pickerMark() { const n = this.src === 'live' && this.course ? this.course.number : ''; (this.pickRows || []).forEach(b => { b.className = 'race-pick-row' + (b.course === n ? ' on' : ''); b.setAttribute('aria-pressed', b.course === n); }); }

    /** The time line under a finger. Our own, as the range control of iOS moves only by its knob, and the knob must win over a mark under it. */
    _dragging(track) {
        const KNOB = 14, S = this.slider, px = e => (e.touches && e.touches[0] || e).clientX;
        let d = null;
        const at = x => { const b = track.getBoundingClientRect(); return +S.min + (S.max - S.min) * Math.max(0, Math.min(1, (x - b.left - KNOB) / (b.width - 2 * KNOB))); };
        const put = v => { S.value = Math.round(v); S.dispatchEvent(new Event('input', { bubbles: true })); };
        const down = e => {
            if (e.touches && e.touches.length > 1) return;
            e.preventDefault(); if (this.play.on && !this.feed.replay) { this.play.on = false; }
            const b = track.getBoundingClientRect(), x = px(e), knob = b.left + KNOB + (b.width - 2 * KNOB) * (S.value - S.min) / (S.max - S.min || 1);
            let m = e.target; while (m && m !== track && !m.stop) m = m.parentNode;
            d = { x: x, off: Math.abs(x - knob) < 22 ? x - knob : 0, stop: Math.abs(x - knob) < 16 ? null : m && m.stop, moved: false };
            if (!d.stop && !d.off) put(at(x));
        };
        const move = e => { if (!d) return; e.preventDefault(); const x = px(e); if (!d.moved && Math.abs(x - d.x) < 5) return; d.moved = true; put(at(x - d.off)); };
        const up = () => { if (d && d.stop && !d.moved) this._goTo(d.stop); d = null; this._draw(); };
        track.addEventListener('touchstart', down, { passive: false }); track.addEventListener('touchmove', move, { passive: false }); track.addEventListener('touchend', up); track.addEventListener('touchcancel', () => { d = null; });
        track.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', () => { if (d) up(); });
    }
    _menu(on) { this.menuOn = on; this.root.classList.toggle('race-menu-on', on); this.bMenu.setAttribute('aria-expanded', on ? 'true' : 'false'); }

    // ------------------------------------------------------------ map
    _layers() {
        // a finger or the wheel takes the map over: it stays where it is put until the leg changes or the top bar is tapped; in a race it comes back by itself after 30 s untouched (fitBounds here is not animated)
        map.on('click dragstart', () => this._menu(false));
        map.on('click', () => this.gWind.eachLayer(m => m.closeTooltip()));
        map.on('zoomstart dragstart', () => { if (this.visible && !this.fitting) { this.held = true; } if (this.visible) this.heldAt = Date.now(); });
        map.on('moveend zoomend resize', () => { if (this.visible && this.showWind) this._drawTime(this._t()); });
        map.on('zoomstart', () => { if (this.windCv) { this.windCv.style.display = 'none'; this.windCvKey = null; } });
        this._drawLand();
        this.gCourse = L.layerGroup(); this.gRoute = L.layerGroup(); this.gBoats = L.layerGroup(); this.gWind = L.layerGroup(); this.gView = L.layerGroup();
        if (this.course) this._drawCourse();
    }
    // ------------------------------------------------------------ the time shown
    _tide(layers) { this.tideLayers = layers; this.tideAt = NavEngine.makeTide(layers).raw; this.tideKey = null; }
    /** What the slider spans: the planned race, from now to the finish, or the past race. */
    _range(t) {
        if (this.feed && this.feed.replay) return [this.feed.start - 600, this.feed.finish];
        const from = this._isPre(t) ? this._startT() : t, legs = this.res && this.res.legs, eta = this.res && this.res.eta || legs && legs.length && legs[legs.length - 1].t;
        return [from, eta > from + 60 ? eta : from + 3 * 3600];
    }
    /** Every stop of the plan: [{t, name, short, i: the mark's number in the course, or -1 for the start}] */
    _stops() {
        const legs = this.res && this.res.legs, C = this.course;
        if (!legs || !C || this.feed && this.feed.replay) return [];
        return (this.res.plan ? [{ t: this._startT(), name: 'the start', short: 'Start', i: -1 }] : []).concat(legs.map((l, j) => { const i = this.idx + j, k = C.marks[i]; return k && { t: l.t, name: k.finish ? 'the finish' : 'mark ' + (i + 1) + ', ' + k.name.replace(/^\d+ /, ''), short: k.finish ? 'Finish' : String(i + 1), i: i }; }).filter(Boolean));
    }
    _goTo(stop) { this.play.on = false; this.view = stop.t; this.viewAt = Date.now(); this._drawTime(this._t()); }
    // a mark tapped on the map; one rounded twice: the next time round, then the first again
    _goToMark(n) { const at = this._stops().filter(s => n.indexOf(s.i) >= 0), T = this._viewT(this._t()); if (at.length) this._goTo(at.filter(s => s.t > T + 30)[0] || at[0]); }
    /** The time shown: where the slider was put, else the start of a plan, else now. */
    _viewT(t) {
        if (this.feed && this.feed.replay) return this.play.t;
        const r = this._range(t);
        return this.view == null || this.view <= r[0] ? r[0] : Math.min(this.view, r[1]);
    }
    _playPlan() {
        const t = this._t(), r = this._range(t), now = Date.now();
        this.view = this._viewT(t) + Math.min(1, (now - this.play.last) / 1000) * 300; this.play.last = this.viewAt = now;
        if (this.view >= r[1]) { this.view = r[1]; this.play.on = false; this._draw(); } else this._drawTime(t);
    }
    /** Where the route has us at that time: {lat, lon, hdg over the ground, kn} or null. */
    static along(legs, t) {
        const P = (legs || []).reduce((a, l) => a.concat(l.path), []);
        if (!P.length || t < P[0].t - 1 || t > P[P.length - 1].t + 1) return null;
        for (let i = 1; i < P.length; i++) {
            const a = P[i - 1], b = P[i];
            if (b.t <= a.t || t > b.t && i < P.length - 1) continue;
            const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
            return { lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon), hdg: NavEngine.bearing(a, b), motor: !!b.motor, kn: NavEngine.dist(a, b) / (b.t - a.t) / NavEngine.KN };
        }
        return null;
    }
    /** The forecast tide at one time as a grid for the Map's flow layer: the hour before and after, mixed. null where it does not reach. */
    static tideMap(layer, t) {
        const T = layer && layer.t, n = T ? T.length : 0;
        if (n < 2 || t < T[0] - 60 || t > T[n - 1] + 60) return null;
        let h = 0; while (h < n - 2 && T[h + 1] <= t) h++;
        if (layer.gap && T[h + 1] - T[h] > layer.gap) return null;      // hours missing: as the route takes it
        const f = Math.max(0, Math.min(1, (t - T[h]) / (T[h + 1] - T[h]))), nx = layer.nx;
        const mix = (a, b) => { const rows = []; for (let y = 0; y < layer.ny; y++) { const r = new Float32Array(nx); for (let x = 0, i = y * nx; x < nx; x++, i++) r[x] = a[i] + f * (b[i] - a[i]); rows.push(r); } return rows; };
        return { bounds: { south: layer.south, north: layer.south + layer.dlat * (layer.ny - 1), west: layer.west, east: layer.west + layer.dlon * (nx - 1) }, nx: nx, ny: layer.ny, u: mix(layer.u[h], layer.u[h + 1]), v: mix(layer.v[h], layer.v[h + 1]) };
    }
    _drawTime(t) {
        if (!this.gView) return;
        const replay = !!(this.feed && this.feed.replay), pre = !!this.course && this._isPre(t), r = this._range(t), T = this._viewT(t), peek = !replay && (pre || T > r[0] + 30), away = this._away(t);
        document.body.classList.toggle('race-peek', peek); document.body.classList.toggle('race-past', replay);
        this.slider.min = Math.round(r[0]); this.slider.max = Math.round(r[1]); this.slider.step = 60;
        if (Math.abs(+this.slider.value - T) > 60 || T <= r[0]) this.slider.value = Math.round(T);
        const m = Math.round((T - r[0]) / 60), late = (m >= 60 ? Math.floor(m / 60) + ' h ' : '') + m % 60 + ' min';
        this.clock.textContent = replay ? this._when(T) : pre || m ? this._clock(T) : 'Now, ' + this._clock(T);
        this.clock.className = 'race-clock' + (peek && !pre ? ' race-later' : '');
        this.bNow.style.display = !replay && m && !pre ? '' : 'none'; this.bEdit.style.display = !replay && m && !pre ? 'none' : '';      // room for the words on a phone
        this.bPlay.classList.toggle('on', !!this.play.on); this.bPlay.setAttribute('aria-label', this.play.on ? 'Pause' : 'Play'); this.bPlay.style.display = replay || this.res && this.res.legs && !away ? '' : 'none';
        this.bRate.textContent = this.play.rate + '×'; this.bRate.style.display = replay ? '' : 'none';
        // the boat where the plan has it, never drawn as if it were us now
        const G = this.gView, s = this.inp && this.inp.st, ghost = peek && !away && this.res && RaceView.along(this.res.legs, T), at = ghost || !pre && !away && !peek && s && s.lat != null && !s.bad && s || null;
        G.clearLayers();
        if (ghost) {
            const el = document.createElement('div'); el.className = 'race-ghost'; el.style.transform = el.style.webkitTransform = 'rotate(' + Math.round(ghost.hdg) + 'deg)';
            L.marker([ghost.lat, ghost.lon], { icon: L.divIcon({ html: el, className: '', iconSize: [30, 30], iconAnchor: [15, 15] }), interactive: false, pane: 'popupPane' }).addTo(G);      // over the marks
        }
        const c = at && this.tideAt && this.tideAt(at.lat, at.lon, T), typed = this.fTwd.value !== '' || this.fTws.value !== '', w = at && !replay && !typed && this.windGrid && this.windGrid.covers(T) && this.windGrid(at.lat, at.lon, T);
        // the start's own label gives way to the boat standing on it
        if (this.startTip) this.startTip.setOpacity(ghost && map.latLngToContainerPoint([ghost.lat, ghost.lon]).distanceTo(map.latLngToContainerPoint(this.startTip.getLatLng())) < 34 ? 0 : 1);
        const stops = away ? [] : this._stops(), here = stops.filter(s => Math.abs(s.t - T) < 45)[0];
        const legs = this.res && this.res.legs, i = legs && !away ? legs.findIndex(l => T <= l.t) : -1, goal = i >= 0 && this.course && this.course.marks[this.idx + i], turn = goal && (this.res.turns || []).filter(u => u.t > T && u.t < legs[i].t)[0];
        const stall = goal && pre && legs[i].stall, last = this.course && !away && legs && T >= legs[legs.length - 1].t - 45;
        const atMark = here && here.i >= 0 && !away, plan = pre || peek, name = k => k.finish ? 'the finish' : NavAdvice.plainName(k);
        // with the mark's number as the map has it, so the name can be found there
        const mk = atMark ? this.course.marks[here.i] : goal && plan ? goal : null;
        this.to.textContent = mk ? atMark ? 'at ' : 'to ' : last ? 'finished' : '';
        if (mk && !mk.finish) this._el('span', 'race-num' + (mk.side === 'S' ? ' race-num-s' : mk.side === 'P' ? ' race-num-p' : ''), this.to, this.course.marks.indexOf(mk) + 1);
        if (mk) this.to.appendChild(document.createTextNode(name(mk)));
        // what comes next on this leg, and from 15 min before the mark the side the spinnaker goes up on there
        const at0 = plan && !away && legs ? atMark ? here.i - this.idx + 1 : goal && legs[i].t - T < 900 ? i + 1 : here && here.i < 0 ? 0 : -1 : -1, hoist = at0 >= 0 && this._brief(t, this.res).hoists[at0];
        const slow = stall && T < stall.to && !atMark ? 'hardly moving ' + this._clock(stall.from) + ' to ' + this._clock(stall.to) : '';
        this.soon.textContent = (peek && !pre && m ? ['in ' + late] : []).concat(slow ? [slow] : turn && plan && !atMark ? [(turn.up ? 'tack ' : 'gybe ') + this._clock(turn.t)] : [], hoist ? [hoist + ' hoist'] : []).join(' · ');
        this.there.textContent = goal && plan && !atMark ? 'there ' + this._clock(legs[i].t) : '';
        // all of them the forecast's, also in the race: what we measure is in the details
        this.here.textContent = (ghost ? [(ghost.motor ? 'engine ' : 'boat ') + ghost.kn.toFixed(1) + ' kts'] : []).concat(at && w ? ['wind ' + Math.round(w.tws) + ' kts'] : [], at ? c ? ['tide ' + Math.hypot(c.e, c.n).toFixed(1) + ' kts'] : at.lat < NavEngine.TIDE_SOUTH ? [] : ['no tide forecast here'] : []).join(' · ');
        this.here2.textContent = this.here.textContent;      // on its side a phone has no line to spare
        this.ends.textContent = pre && this.res && this.res.eta && !away ? 'finish ' + this._clock(this.res.eta) : '';
        // the marks on the line, last: the words above take their room first
        const wide = this.track.clientWidth - 28, show = [wide, r[0], r[1]].concat(stops.map(s => [s.short, s.t].join())).join('|');
        if (show !== this.stopsFor) {
            this.stopsFor = show; this.stops.textContent = '';
            const list = stops.filter(s => s.i >= 0), x = RaceView.spread(list.map(s => wide * (s.t - r[0]) / (r[1] - r[0])), 24, wide);
            list.forEach((s, j) => { const b = this._el('button', '', this.stops, s.short === 'Finish' ? 'F' : s.short); b.stop = s; b.style.left = x[j] + 3 + 'px'; b.setAttribute('aria-label', s.name + ', ' + this._clock(s.t)); b.addEventListener('click', e => { if (!e.detail) this._goTo(s); }); });      // e.detail 0: the keyboard
        }
        for (let j = 0; j < this.stops.children.length; j++) this.stops.children[j].className = this.stops.children[j].stop.t <= T + 45 ? 'by' : '';
        // the Map's tide layer, for this time: a new picture every 5 min of it
        const L0 = this.tideLayers && this.tideLayers[this.tideLayers.length - 1], key = Math.round(T / 300);
        const wind = this.showWind && this.src === 'live';
        if (tidalFlow && key !== this.tideKey) { const g = this.showTide ? RaceView.tideMap(L0, key * 300) : null; this.tideOn = !!g; tidalFlow.setGrid(g); this.tideKey = key; }
        this.key.style.opacity = this.tideOn && tidalFlow && tidalFlow.animating ? 1 : 0.35;
        // without a grid the streaks go on from the tide stations, which know only now
        if (map.getPane('tidalCanvas')) map.getPane('tidalCanvas').style.display = this.tideOn ? '' : 'none';
        this._drawWind(wind, T);
    }
    /** The forecast wind for the time shown, as arrows with their knots at an even spacing on the water. Never over a past race (there is
     *  none for it), and where there is none for that time the map says so (P01). */
    _drawWind(on, T) {
        const has = on && this.windGrid && this.windGrid.covers(T), old = this.fcWind && this._t() - this.fcWind.made > 6 * 3600;
        this.mWind.style.display = this.src === 'live' ? '' : 'none';
        [[this.mTide, this.showTide], [this.mWind, on], [this.mNow, this.windOn]].forEach(x => { x[0].className = x[1] ? 'on' : ''; x[0].setAttribute('aria-checked', !!x[1]); });
        const note = !on ? '' : has ? old && !/wind/i.test(this.warn.textContent) ? 'Old forecast: ' + Math.round((this._t() - this.fcWind.made) / 3600) + ' h' : '' : this.windBusy ? 'Loading wind' : this.windGrid ? 'No wind forecast for this time' : 'No wind forecast';
        this.windNote.textContent = [note, this.nowNote].filter(Boolean).join(' · ');
        const size = map.getSize(), key = has && [Math.round(T / 300), this.fcWind.got, map.getZoom(), map.getPixelBounds().min, size, this.course && this.course.number].join();
        if (!this.windCv) { if (!has) return; this.windCv = document.createElement('canvas'); this.windCv.className = 'race-wind-cv'; map.createPane('racewind').style.zIndex = 560; map.getPane('racewind').style.pointerEvents = 'none'; map.getPane('racewind').appendChild(this.windCv); }
        const cv = this.windCv; cv.style.display = has ? '' : 'none';
        if (!has || key === this.windCvKey) return;
        this.windCvKey = key;
        // a margin all round, so that a drag does not run off the arrows at once
        const M = 120, k = window.devicePixelRatio || 1, w = size.x + 2 * M, h = size.y + 2 * M, c = cv.getContext('2d'), P = map.getPixelBounds().min, B = this.windBox, STEP = 118;
        cv.width = w * k; cv.height = h * k; cv.style.width = w + 'px'; cv.style.height = h + 'px';
        L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([-M, -M]));
        c.scale(k, k); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineCap = c.lineJoin = 'round'; c.font = '700 13px -apple-system, system-ui, sans-serif';
        // the places stay put on the chart while it is dragged
        const marks = this.course ? [this.course.start].concat(this.course.marks).map(m => map.project([m.lat, m.lon])) : [];
        for (let y = Math.ceil((P.y - M) / STEP) * STEP; y < P.y + size.y + M; y += STEP) for (let x = Math.ceil((P.x - M) / STEP) * STEP; x < P.x + size.x + M; x += STEP) {
            const q = map.unproject([x, y]);
            if (marks.some(m => Math.abs(m.x - x) < 34 && Math.abs(m.y - y) < 34)) continue;      // not under a mark
            if (q.lat < B.south || q.lat > B.north || q.lng < B.west || q.lng > B.east || this._onLand(q.lat, q.lng)) continue;
            const f = this.windGrid(q.lat, q.lng, Math.round(T / 300) * 300), kn = Math.round(f.tws), a = (f.twd + 180) * Math.PI / 180, n = 7 + Math.min(28, f.tws) * 0.4;
            const X = x - P.x + M, Y = y - P.y + M, dx = Math.sin(a), dy = -Math.cos(a), at = (u, v) => [X + dx * u - dy * v, Y + dy * u + dx * v], line = () => { c.beginPath(); c.moveTo.apply(c, at(-n, 0)); c.lineTo.apply(c, at(n, 0)); c.moveTo.apply(c, at(n - 7, -5.5)); c.lineTo.apply(c, at(n, 0)); c.lineTo.apply(c, at(n - 7, 5.5)); c.stroke(); };
            // the number beside the shaft, on the side with the more room: never on the arrow itself
            const side = 13 + 3 * Math.abs(dy), t = at(0, dy > 0 ? -side : side);
            if (kn > 0) { c.strokeStyle = 'rgba(7, 20, 40, 0.85)'; c.lineWidth = 6; line(); c.strokeStyle = '#fff'; c.lineWidth = 2.6; line(); }
            c.strokeStyle = 'rgba(7, 20, 40, 0.85)'; c.lineWidth = 4; c.strokeText(kn, t[0], t[1]); c.fillStyle = '#fff'; c.fillText(kn, t[0], t[1]);
        }
    }
    _onLand(lat, lon) {
        const g = this.shore && this.shore.grid;
        if (!g) return false;
        if (!this.landBits) this.landBits = atob(g.data);
        const i = Math.floor((lon - g.west) / (g.east - g.west) * g.cols), j = Math.floor((lat - g.south) / (g.north - g.south) * g.rows), k = j * g.cols + i;
        return i >= 0 && j >= 0 && i < g.cols && j < g.rows && !!(this.landBits.charCodeAt(k >> 3) >> (k & 7) & 1);
    }
    // the shoreline itself, under the tiles: still a chart of sorts when none load. The map and the shoreline arrive in either order
    _drawLand() {
        const g = this.shore && this.shore.grid, m = map;
        if (!g || !this.visible || m.getPane('land')) return;
        m.createPane('land'); m.getPane('land').style.zIndex = 150;
        const cv = document.createElement('canvas'), bits = atob(g.data); cv.width = g.cols; cv.height = g.rows;
        const c = cv.getContext('2d'); c.fillStyle = '#4a4f45';
        for (let j = 0; j < g.rows; j++) for (let i = 0; i < g.cols; i++) { const k = j * g.cols + i; if (bits.charCodeAt(k >> 3) >> (k & 7) & 1) c.fillRect(i, g.rows - 1 - j, 1, 1); }
        L.imageOverlay(cv.toDataURL(), [[g.south, g.west], [g.north, g.east]], { pane: 'land' }).addTo(m);
    }
    // above the Map's tide colours, under its boats
    _path(kind, at, o) {
        if (!map.getPane('race')) { const e = map.createPane('race'); e.style.zIndex = 590; e.style.pointerEvents = 'none'; }
        return L[kind](at, Object.assign({ pane: 'race' }, o));
    }
    _label(latlng, text, cls, dir, tap) {
        const span = document.createElement('span'); span.textContent = text;
        const tip = L.tooltip({ interactive: !!tap, permanent: true, direction: dir || 'right', className: 'race-tip ' + (cls || ''), offset: [dir === 'left' ? -8 : dir === 'top' || dir === 'bottom' || dir === 'center' ? 0 : 8, dir === 'bottom' ? 24 : 0] }).setLatLng(latlng).setContent(span);
        if (tap) tip.on('click', e => { L.DomEvent.stopPropagation(e); tap(); });
        return tip;
    }
    /** The side of a point on the map with room for a label of that size: off the marks, the boat and the edges. */
    _room(p, w, h) {
        const at = q => map.latLngToContainerPoint([q.lat, q.lon]), o = at(p), C = this.course, boat = RaceView.along(this.res && this.res.legs, this._viewT(this._t())), pts = [C.start].concat(C.marks, boat || []).map(at), W = map.getSize().x, all = map.getContainer().getBoundingClientRect().top, clear = this.mapEl.getBoundingClientRect();
        const box = { top: [-w / 2, -h - 4], bottom: [-w / 2, 12], right: [8, -h / 2], left: [-w - 8, -h / 2] };
        const cost = k => { const x = o.x + box[k][0], y = o.y + box[k][1]; return pts.filter(q => q.x > x - 14 && q.x < x + w + 14 && q.y > y - 12 && q.y < y + h + 12).length + (x < 4 || x + w > W - 4 || y + all < clear.top || y + h + all > clear.bottom ? 3 : 0); };
        return Object.keys(box).sort((a, b) => cost(a) - cost(b) || (a === 'top' ? -1 : b === 'top' ? 1 : 0))[0];
    }
    /** Places along a line, in order, moved apart so that none lies on the next. */
    static spread(x, gap, max) {
        const g = x.length > 1 ? Math.min(gap, max / (x.length - 1)) : gap, y = x.slice();
        for (let i = 0; i < y.length; i++) y[i] = Math.max(y[i], i ? y[i - 1] + g : 0);
        for (let i = y.length - 1, top = max; i >= 0; i--, top = y[i + 1] - g) y[i] = Math.min(y[i], top);
        return y;
    }
    _drawCourse() {
        const g = this.gCourse; g.clearLayers();
        this._zones().forEach(z => { this._path(z.ring ? 'polygon' : 'circle', z.ring || [z.lat, z.lon], { color: '#ff5a5a', weight: 1, fillOpacity: 0.3, radius: z.r }).addTo(g); });
        this.drawnIdx = null;
        if (!this.course) return;
        const C = this.course, pts = [C.start].concat(C.marks).map(p => [p.lat, p.lon]);
        this.startTip = this._label([C.start.lat, C.start.lon], 'Start', 'race-mark', 'center', () => this._goToMark([-1])).addTo(g);
        this.straight = pts;
        // a mark rounded twice is one dot with both its numbers
        const by = {};
        C.marks.forEach((k, i) => { const key = k.lat + ',' + k.lon; (by[key] = by[key] || { k: k, n: [] }).n.push(i + 1); });
        Object.keys(by).forEach(key => {
            const k = by[key].k;
            this._label([k.lat, k.lon], k.finish ? 'Finish' : by[key].n.join(' · '), 'race-mark' + (k.side === 'S' ? ' race-mark-s' : k.side === 'P' ? ' race-mark-p' : ''), 'center', () => this._goToMark(by[key].n.map(n => n - 1))).addTo(g);
        });
    }
    // the leg we are on (boat, route, next mark), or the whole course
    _fit() {
        if (!this.gCourse || !this.course || !this.visible) return;
        const s = this.inp && this.inp.st, k = this.course.marks[this.idx], near = !this._all() && k && s && s.lat != null && NavEngine.dist(s, k) < 30000;
        const legs = this.res && this.res.legs || [];
        const p = near ? [k, s].concat(legs.length ? legs[0].path : []) : legs.reduce((a, l) => a.concat(l.path), [this.course.start].concat(this.course.marks));
        this.fitting = true;
        // the chart runs under everything: fit the course into the part left clear, and out from under its buttons
        const all = map.getContainer().getBoundingClientRect(), c = this.mapEl.getBoundingClientRect(), small = c.width < 500, flat = window.innerHeight <= 500 && window.innerWidth > window.innerHeight;
        map.invalidateSize({ animate: false });
        if (c.height < (flat ? 120 : 190)) { this.fitting = false; return; }      // the details cover the chart: leave it as it was
        map.fitBounds(p.map(q => [q.lat, q.lon]), { paddingTopLeft: [c.left - all.left + (small ? 20 : 50), c.top - all.top + (flat ? 14 : small ? 30 : 50)], paddingBottomRight: [all.right - c.right + (small ? 24 : 80), all.bottom - c.bottom + (flat ? 14 : 34)], maxZoom: 15, animate: false });
        this.fitting = this.held = false; this.fitted = this._view(); this.fitH = c.height;
    }
    // what the map was last fitted to: it moves by itself only when this changes
    _all() { return this.whole || !!this.course && this._isPre(this._t()); }
    _view() { return (this._all() ? 'whole' : 'leg' + this.idx) + (!this.res || !this.res.legs ? '' : this.res.plan ? 'plan' : 'route'); }
    _drawMap(t, say) {
        if (!this.gRoute) return;
        const G = this.gRoute, B = this.gBoats, res = this.res; G.clearLayers(); B.clearLayers();
        if (this.feed) {
            const from = this.feed.replay ? this.feed.start : t - 7200, tr = this.feed.track.filter(p => p.t >= from && p.t <= t);
            if (tr.length > 1) this._path('polyline', tr.map(p => [p.lat, p.lon]), { color: '#ffd23f', weight: 3, opacity: 0.8, interactive: false }).addTo(G);
        }
        const T = this._viewT(t), route = res && res.legs && say.kind !== 'bad', on = route ? Math.max(0, res.legs.findIndex(l => T <= l.t)) : 0;
        // until there is a route: straight from mark to mark, thin
        if (!route && this.course) this._path('polyline', this.straight, { color: '#1c2c4c', weight: 1.5, dashArray: '3 6', interactive: false }).addTo(G);
        // a leg without a route is drawn as one, never left out in silence
        if (res && res.stuck && this.course && say.kind === 'plan') {
            const a = res.stuck.from, b = this.course.marks[res.stuck.leg];
            this._path('polyline', [[a.lat, a.lon], [b.lat, b.lon]], { color: '#ff5a5a', weight: 4, dashArray: '2 9', interactive: false }).addTo(G);
            this._label([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], 'No route: ' + (res.stuck.ends ? 'forecast ends ' + this._clock(res.stuck.ends) : res.stuck.foul ? 'tide too strong' : 'no way through'), 'race-tip-bad', 'bottom').addTo(G);
        }
        // one track, edged in dark to stand out on any chart: the leg we are on bright and wide, the others thinner
        if (route) {
            const past = !(this.feed && this.feed.replay) && this._isPre(t) ? -1e12 : t, lines = res.legs.map((l, i) => ({ i: i, at: l.path.filter((p, j) => i || p.t >= past || j === l.path.length - 1 || l.path[j + 1].t >= past).map(p => [p.lat, p.lon]) }));
            lines.forEach(l => this._path('polyline', l.at, { color: '#07203a', weight: l.i === on ? 9 : 6, opacity: 0.75, interactive: false }).addTo(G));
            lines.sort((a, b) => (a.i === on) - (b.i === on)).forEach(l => this._path('polyline', l.at, { color: l.i === on ? '#27e0ff' : '#d9f6ff', weight: l.i === on ? 5 : 2.5, interactive: false }).addTo(G));
            // the way home: where the engine runs, white dashes along it
            if (this._coast() && this._coast().home) res.legs.forEach(l => { let run = []; l.path.forEach((p, j) => { if (p.motor) { if (!run.length) run.push(l.path[j - 1]); run.push(p); } if (run.length && (!p.motor || j === l.path.length - 1)) { this._path('polyline', run.map(q => [q.lat, q.lon]), { color: '#fff', weight: 4, dashArray: '3 9', interactive: false }).addTo(G); run = []; } }); });
            // the second route, dotted, with what it would win or lose against ours
            const pre = this._isPre(t), alt = on === 0 && res.alt, two = pre && res.legs[on].other || alt;
            if (two) this._path('polyline', two.path.map(p => [p.lat, p.lon]), { color: '#07203a', weight: 3, opacity: 0.85, dashArray: '2 7', interactive: false }).addTo(G);
            this.altAt = two && two.at || null;
            if (two && two.at) this._label([two.at.lat, two.at.lon], RaceView.kts(RaceView.short(two.says)), 'race-tip-alt', this._room(two.at, 100, 26)).addTo(G);
            (res.turns || []).filter(u => u.t > T).forEach(u => this._path('circleMarker', [u.lat, u.lon], { radius: 5, color: '#07203a', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(G));
        }
        // down the coast: how far off at each headland, and the turn for Monterey
        // (the turn first, and none over another: at the scale of the whole race some headlands lie a finger apart)
        const put = route && this.altAt ? [map.latLngToContainerPoint([this.altAt.lat, this.altAt.lon])] : [];
        if (route) this._callsNow(Math.max(t, T)).sort((a, b) => (b.turn ? 1 : 0) - (a.turn ? 1 : 0)).forEach(k => {
            const p = map.latLngToContainerPoint([k.lat, k.lon]); if (put.some((q, i) => Math.abs(q.y - p.y) < (i || !this.altAt ? 30 : 64))) return;
            put.push(p); this._label([k.lat, k.lon], k.turn ? 'Turn ' + this._clock(k.t) : (Math.round(k.off * 10) / 10) + ' nm off', 'race-tip-alt', 'left').addTo(G);
        });
        // live, the Map shows every boat itself
        (this.feed && this.feed.replay && res && res.fleet && say.kind !== 'bad' ? res.fleet.boats : []).forEach(b => {
            const e = b.name || ''; this._path('circleMarker', [b.lat, b.lon], { radius: 4, color: '#c8a2ff', weight: 1, fillOpacity: 0.9, fillColor: '#c8a2ff' }).bindTooltip(document.createTextNode(e).data.replace(/[<>&]/g, '')).addTo(B);
        });
        this._drawShoreWinds(t, T);
        const s = this.inp && this.inp.st;
        if (s && s.lat != null) this._path('circleMarker', [s.lat, s.lon], { radius: 8, color: '#0c111b', weight: 2, fillColor: s.bad ? '#8a97ad' : '#ffd23f', fillOpacity: 1 }).addTo(B);
    }

    /** The shore stations' wind as it is now. Over a plan for later only when asked for (Live wind), and then the button says of what time
     *  it is and the arrows turn orange; never over a past race. Its own layer, drawn again only when a
     *  reading changes: the rest of the map is redrawn each second, which would close a label just opened. */
    _drawShoreWinds(t, T) {
        const live = this.src === 'live' && !!this.course, later = Math.abs(T - t) >= 900;
        const now = live && this.shoreWinds && (!later || this.windOn) ? this.shoreWinds.map(x => ({ at: x, w: NavAdvice.shoreNow(x, t) })).filter(x => x.w) : [];
        this.mNow.style.display = live && later ? '' : 'none'; this.mNow.note.textContent = 'at the shore stations, now';
        // on over a plan for later: the map itself says of what time it is
        this.nowNote = !live || !later || !this.windOn ? '' : now.length ? 'Live wind of ' + this._clock(Math.max.apply(null, now.map(x => x.w.t))) : this.shoreWinds ? 'No live wind' : 'Loading live wind';
        const key = later + now.map(x => x.at.id + x.w.t).join();
        if (key === this.shoreKey) return;
        this.shoreKey = key; this.gWind.clearLayers();
        const shut = () => this.gWind.eachLayer(m => m.closeTooltip());
        now.forEach(x => {
            const w = x.w, el = document.createElement('div'), a = document.createElement('span'), kn = document.createElement('b'); el.className = 'race-wind' + (later ? ' race-wind-now' : '');
            a.textContent = '↓'; a.style.transform = a.style.webkitTransform = 'rotate(' + Math.round(w.twd) + 'deg)'; kn.textContent = Math.round(w.tws);
            el.appendChild(a); el.appendChild(kn);
            const m = L.marker([x.at.lat, x.at.lon], { icon: L.divIcon({ html: el, className: '', iconSize: [44, 22], iconAnchor: [22, 11] }), keyboard: false })
                .bindTooltip(w.name + ' at ' + this._clock(w.t) + ': ' + Math.round(w.tws) + ' kts from ' + Math.round(w.twd) + '°' + (w.gate ? '. On the water near the Gate about ' + Math.round(w.gate.tws) + ' kts from ' + Math.round(w.gate.twd) + '°' : ''), { className: 'race-wind-tip' }).addTo(this.gWind);
            m.on('click', () => { shut(); setTimeout(() => m.openTooltip(), 0); });      // a finger has no hover
        });
    }

    static get NOTES() { return NavAdvice.NOTES; }
    /** The second route's words for its label on the map. Quicker but not chosen: the turns are why, so the label gives those. */
    static short(says) { const m = says.match(/faster but (\d+ more turns?)/); return m ? m[1] : says.replace(/^.*?: |(,| but) .*$/g, ''); }
    static title(c) { return c.title || 'Course ' + c.number; }
    /** '2026-12-27T00:00' as UTC, ms, or NaN. Open-Meteo names no run, and Chrome reads 'null:00Z' as the year 2000: a fresh forecast was TOO OLD. */
    static hourOf(s) { return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s) ? Date.parse(s + ':00Z') : NaN; }

    // ------------------------------------------------------------ render
    _when(t) { return new Date(t * 1000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }); }
    _clock(t) { return new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }); }
    _lines(box, title, lines) { while (box.firstChild) box.removeChild(box.firstChild); this._el('div', 'race-k', box, title); lines.forEach(l => this._el('div', 'race-line', box, l)); }
    _draw() {
        if (!this.visible || !this.root) return;
        const t = this._t(), pre = !!this.course && this._isPre(t), say = this._say(t), C = this.course, res = say.kind === 'bad' || this._away(t) ? null : this.res;
        this.banner.className = 'race-banner race-' + say.kind + (pre && this._startT() - t > 3600 || say.main === 'NO ADVICE' ? ' race-calm' : '');
        // the evening before, a countdown says nothing: the course and its times instead
        const calm = pre && this._startT() - t > 3600 && say.kind === 'plan', eta = res && res.eta, sub = calm ? say.sub.replace(/^Finish about [^·]*(· )?/, '').replace(/^go (left|right) first.*/, '') || res && res.legs && this._brief(t, res).short || C.name : say.sub;      // which side first is on the map, and here again in the last hour
        this.bMain.textContent = calm ? RaceView.title(C) + ' · ' + this._when(this._startT()) + (eta && this.banner.clientWidth >= 520 ? ' to ' + this._clock(eta) : '') : say.main;
        this.bSub.textContent = (this.src === 'live' && this.course && this.inp && this.inp.st.backup && !pre && say.kind !== 'bad' && !this._away(t) ? 'BACKUP · ' : '') + RaceView.kts(calm ? sub.charAt(0).toUpperCase() + sub.slice(1) : sub);
        // nothing to advise: the reason, in small letters, and what to do about it
        if (say.main === 'NO ADVICE') {
            const why = String(say.sub || 'No route'), lost = /^No GPS/.test(why) && this.src === 'live';
            this.bMain.textContent = lost ? 'No position from the boat' : RaceView.kts(why.charAt(0).toUpperCase() + why.slice(1));
            this.bSub.textContent = lost && !this.saved.gps ? 'Turn on GPS in Edit' : '';
        }
        // looking ahead during a race ends by itself: the map goes back to now
        if (this.view != null && !pre && !this.play.on && Date.now() - this.viewAt > 30000) this.view = null;
        this._drawTime(t);
        if (this.held && !pre && this.src === 'live' && Date.now() - this.heldAt > 30000) this._fit();      // at the wheel nobody has a hand free for it
        // next mark and how far round we are
        const s = this.inp && this.inp.st, k = C && C.marks[this.idx], n = this.next;
        while (n.firstChild) n.removeChild(n.firstChild);
        n.style.display = k ? '' : 'none';
        if (k) {
            this._el('div', 'race-k', n, 'Next: mark ' + (this.idx + 1) + ' of ' + C.marks.length + (k.finish ? '' : k.side === 'S' ? ', leave to starboard' : k.side === 'P' ? ', leave to port' : ', go through'));
            this._el('div', 'race-big', n, k.name);
            if (s && s.lat != null && !s.bad && !pre && !this._away(t)) this._el('div', 'race-line', n, (NavEngine.dist(s, k) / 1852).toFixed(2) + ' nm at ' + Math.round(NavEngine.bearing(s, k)) + '° true' +
                (res && res.legs ? ' · ' + Math.max(0, Math.round((res.legs[0].t - t) / 60)) + ' min, ' + this._clock(res.legs[0].t) : ''));
            if (res) this._el('div', 'race-line', n, res.eta ? 'Finish about ' + this._clock(res.eta) : res.why ? 'No finish time: ' + res.why : '');
            const bar = this._el('div', 'race-bar', n), f = this._el('div', 'race-bar-in', bar); f.style.width = Math.round(100 * this._share(s)) + '%';
        }
        this.doorBox.style.display = res && (res.doors || res.home) ? '' : 'none';
        if (res && (res.doors || res.home)) this._lines(this.doorBox, 'City or north, and when to cross', (res.doors ? NavAdvice.doorWords(res.doors, pre ? res.t : t) : [])
            .concat(res.home ? ['To ' + C.marks[res.home.i].name + ', then:'].concat(NavAdvice.doorWords(res.home.doors, res.t)) : []));
        this._lines(this.whyBox, 'Why', say.why.length ? say.why : ['—']);
        if (this.notesOn) this._notesPlan(t);
        const silent = this.src === 'live' && !this.live.instruments(t), backup = silent && this.inp && this.inp.st.backup;
        const live = this.src === 'live', short = C && RaceView.title(C), st = this._startT();
        this.sumMain.textContent = !C ? 'Choose a course' : !live ? (C.race ? this.doc.regatta + ' R' + C.race.slice(-1) : short) + ' · past race' : short + (pre ? ' · ' + this._when(st) : '');
        this.sumSub.textContent = !C ? 'then the start time' : !live ? short + ': ' + C.name : C.name;
        this.sumDo.textContent = this.opened ? 'Done' : 'Edit'; this.root.classList.toggle('race-set', !!C);
        this.fStart.parentNode.style.display = live ? '' : 'none';
        this.fTwd.parentNode.style.display = this.fTws.parentNode.style.display = pre || silent ? '' : 'none';
        if (!pre) this.fTwd.placeholder = this.fTws.placeholder = 'forecast';
        this.bTomorrow.style.display = this._away(t) ? '' : 'none';
        this.bPick.style.display = C ? 'none' : ''; this.transport.style.display = C ? '' : 'none';
        this.bGpsSet.parentNode.style.display = silent || live && this.saved.gps ? '' : 'none'; this.bGpsSet.textContent = this.saved.gps ? 'On' : 'Off';
        if (!pre) this.preNote.textContent = silent && this.gpsMsg ? this.gpsMsg : backup ? 'BACKUP: position from this device, ' + this.hand.from + '. Magnetic wind plus 13° is true. No measured tide, no wind shifts. Enter the wind again when it changes.' : silent && this.saved.gps ? 'Enter the wind (true direction and knots); an entry counts for 45 min.' : '';
        // what it plans with, live only: at the top until the start and whenever something is wrong, else under what it sees
        this.warn.textContent = '';
        this.fcBox.style.display = this.src === 'live' && C ? '' : 'none';
        if (this.src === 'live' && C) {
            const F = this.fcTry || this.src !== 'live' ? this._forecasts(t) : ['Tide', 'Wind'].map(n => ({ name: n, state: 'wait', text: 'loading' })), bad = F.some(f => f.state === 'bad'), next = pre || bad ? this.next : this.marks;
            if (this.fcBox.nextSibling !== next) this.fcBox.parentNode.insertBefore(this.fcBox, next);
            // in a few words; the whole account is in the card under Edit
            // the last hour of a forecast that runs out on the way, or 0
            const ends = f => { const x = { Tide: this.fcTide, Wind: this.fcWind, 'Coast wind': this.fcShore }[f.name], e = x && x.t && x.t.length ? x.t[x.t.length - 1] : 0; return e > Math.max(t, this._startT() || 0) ? e : 0; };
            const plain = f => (/MISSING/.test(f.text) ? ' forecast has hours missing: ' + ((this.fcAgain || 0) <= 3 && f.name === 'Tide' ? 'loading them again' : 'the route there is a guess') : /NOT LOADED/.test(f.text) ? ' forecast did not load: trying again' : /TOO EARLY/.test(f.text) ? ' forecast does not reach that far yet: look again nearer the start' : /DOES NOT COVER/.test(f.text) ? ends(f) ? ' forecast ends at ' + this._clock(ends(f)) + ': the route after that is a guess' : ' forecast does not cover the race' : ' forecast is ' + (/(\d+) h old/.exec(f.text) || ['', 'many'])[1] + ' hours old');
            const said = {}, stale = F.filter(f => /^TOO OLD/.test(f.text)); F.filter(f => f.state === 'bad' && stale.indexOf(f) < 0 && !(f.name === 'Coast wind' && F[1].state === 'bad')).forEach(f => { const w = plain(f); said[w] = (said[w] || []).concat(f.name); });      // the same wrong with both: said once
            const ages = stale.map((f, i) => i ? f.name.toLowerCase() + plain(f).replace(/ forecast is| hours old/g, '') : f.name + plain(f)).join(', ');      // 'Tide forecast is 14 hours old, wind 8'
            this.warn.textContent = (stale.length ? [ages + '. Go online to refresh'] : []).concat(Object.keys(said).map(w => said[w].join(' and ').replace('and W', 'and w') + w)).concat(silent && this.gpsMsg && !pre ? [this.gpsMsg] : []).join('. ');
            this._lines(this.fcBox, 'Forecasts', []);
            F.forEach(f => { const l = this._el('div', 'race-line race-fc race-fc-' + f.state, this.fcBox); this._el('b', '', l, f.name + ' '); this._el('span', '', l, f.text); });
            if (F[1].state === 'bad') this._el('div', 'race-note', this.fcBox, (F[1].text.indexOf('TOO OLD') ? '' : 'Trying for a newer one every ' + (this.fcWind ? '5 min' : 'minute') + '. ') + (pre ? this._preWind(t) ? 'The plan uses the old one meanwhile.' : 'The route is drawn as soon as it is in.' : 'The route uses the measured or entered wind.'));
        }
        const o = [];
        if (!pre && res && res.wind) o.push('Wind ' + Math.round(res.wind.twd) + '° true, ' + res.wind.tws.toFixed(0) + ' kn' + (res.wind.shift == null ? '' : ', ' + (Math.abs(res.wind.shift) < 5 ? 'steady' : Math.abs(Math.round(res.wind.shift)) + '° ' + (res.wind.shift > 0 ? 'right' : 'left') + ' of its 20 min average')));
        if (this.src === 'live' && this.shoreWinds && (!pre || this._startT() - t < 10800)) {
            const f = NavAdvice.shoreNow(this.shoreWinds.filter(s => s.name === 'Fort Point')[0], t), say = w => Math.round(w.tws) + ' kn from ' + Math.round(w.twd) + '°';
            o.push(f ? 'Fort Point: ' + say(f) + ', ' + Math.round((t - f.t) / 60) + ' min ago. On the water near the Gate expect about ' + say(f.gate) + ' (a guide: the route does not use it)' : 'Fort Point: no fresh reading');
        }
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
        const tall = this.mapEl.clientHeight, least = window.innerHeight <= 500 && window.innerWidth > window.innerHeight ? 120 : 190;
        if (this.fitted && !this.held && tall >= least && Math.abs(tall - this.fitH) > 12) this._fit();      // the sheet grew over the course, or shrank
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
        this._lines(this.marks, C ? RaceView.title(C) : 'Course', []);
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
