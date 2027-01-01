import Foundation

/// Take Helm: you sail Typon from a minute before the gun, or later in the race from where she was, in her wind and the
/// race's tide, the rivals as they sailed, round her marks to the finish; the page's startHelm and stepHelm
/// (static/replay3d.html). The app draws it and passes on the hands and the buttons. Not thread safe: one owner.
public final class SailSession {
    public private(set) var sailing: Sailing
    public private(set) var helmsman = Helmsman()
    public private(set) var course: SailCourse
    public let plan: SailPlan
    /// where the clock starts; from: the gun's minute, so your time counts (the best is kept)
    public let t0: Double, fresh: Bool
    /// a race rebuilt from a tracker's download: its wind and heel are estimates, and the panel says so
    public let estimated: Bool
    public let hasTide: Bool, hasShore: Bool
    public private(set) var advice: SailAdvice?
    /// metres you are ahead (+) of the real Typon, along her heading; nil when she is not on the water
    public private(set) var ghostAhead: Double?
    /// once you have finished: the table, first home first
    public private(set) var results: [SailResult]?
    /// what just happened ("Top mark rounded"), for a few seconds
    public private(set) var news = ""
    /// what to call out, once: the app speaks it and clears it
    public var call: String?
    public private(set) var aground = false
    /// race seconds per real second: what you chose, and now (SailRate eases it)
    public var want = 1.0
    public private(set) var rate = SailRate()
    /// the crew trim until you do
    public private(set) var autoTrim = true
    /// the helmsman holds her wind angle when you let go; off: the wheel stays where you leave it
    public var holds = true { didSet { if holds { helmsman.hold = nil } } }
    /// your hands are on the wheel now (the rim, or a pinch)
    public var rimHeld = false, pinched = false

    private var guide = SailGuide(), caller = SailCaller(), gun: StartGun?
    private let own: Track, r0: Double, card: FinishCard, shore: Shore?
    private var real = 0.0, advisedAt = -1.0, newsUntil = 0.0, jib: Double, off: Double?, offAt = 0.0, around: [Double]?, aimedFor: [Double] = [], aimedAt = -9.0

    /// t: where the replay is. Throws why she cannot be sailed from here.
    public init(race: RaceFile, own: Track, t: Double, tide: RaceTide? = nil, shore: Shore? = nil) throws {
        guard let c = race.course, let plan = c.sail, plan.valid else { throw HelmError.noCourse }
        let polar = try Polar.bundled(), r0 = race.replay.t0
        fresh = t < plan.gun + 60
        var from = fresh ? max(r0, plan.gun - 60) : t
        while fresh, own.state(at: from, t0: r0) == nil, from < plan.gun + 60 { from += 2 }   // her track may begin late
        guard let f = own.state(at: from, t0: r0) else { throw HelmError.notOnWater }
        t0 = from; self.plan = plan; self.own = own; self.r0 = r0; card = c.card; self.shore = shore
        estimated = race.id.hasPrefix("trk-"); hasTide = tide != nil; hasShore = shore != nil
        sailing = try Sailing(polar: polar, own: own, t0: r0, at: from, lat0: f.lat, lon0: f.lon, wind: plan.wind(at: from))
        sailing.windAt = { plan.wind(at: $0) }
        if let tide { sailing.current = { lat, lon, tt in tideAt(tide, t: tt, lat: lat, lon: lon) } }
        gun = c.start.flatMap { $0.count == 2 && $0.allSatisfy { $0.count == 2 } ? StartGun(t: plan.gun, line: $0, twd: plan.wind(at: plan.gun).twd) : nil }
        course = SailCourse(legs: plan.legs, from: [f.lon, f.lat], after: max(from, plan.gun), at: plan.at, crs: plan.crs, gun: from < plan.gun ? gun : nil)
        jib = Double(sailing.s.side) * sailing.s.jib
        advise(t: from)
    }

    /// −1...+1, full lock to port ... starboard
    public var wheel: Double { helmsman.wheel }
    public var laylines: LaylineView? { advice?.laylines }
    /// the mark you are sailing to, or the finish
    public var target: Leg { course.next ?? Leg(at: course.at, label: "Finish", t: card.t) }
    /// Typon as she is drawn: the genoa goes across in a second or so, it does not jump
    public func frame() -> Frame {
        let f = sailing.frame()
        return Frame(lat: f.lat, lon: f.lon, hdg: f.hdg, heel: f.heel, boom: f.boom, jib: jib, spin: f.spin)
    }
    /// metres to it, and its bearing off the bow (− to port)
    public var mark: (metres: Double, off: Double) {
        let f = sailing.frame(), e = (target.at[0] - f.lon) * 111_320 * cos(f.lat * .pi / 180), n = (target.at[1] - f.lat) * 111_320
        return (hypot(e, n), wrap180(atan2(e, n) * 180 / .pi - f.hdg))
    }
    /// apparent wind angle from the bow
    public var awa: Double? { sailing.wind.map { sailing.polar.awaByBow(twa: abs(sailing.twa), tws: $0.tws, stw: sailing.s.stw) } }

    // ---- your hands and the buttons ----
    public func grip(_ w: Double) { helmsman.handsOn(w) }
    /// a tap: 3° off the angle he holds, or, steering yourself, 5° of rudder that stays
    public func nudge(_ dir: Int) {
        if holds { helmsman.nudge(3 * Double(dir), twa: sailing.twa) } else { helmsman.handsOn(wheel + Double(dir) / 6) }
    }
    public func centre() { helmsman.handsOn(0) }
    /// Tack or gybe: what the guide calls for, else a tack upwind and a gybe downwind
    public func goAbout() {
        guard results == nil, let w = sailing.wind else { return }
        let p = sailing.polar
        helmsman.turn(twa: sailing.twa, beat: (p.targets(tws: w.tws, up: true).twa, p.targets(tws: w.tws, up: false).twa), act: advice?.act)
    }
    /// which of the two that would be
    public var about: String { advice?.act ?? (abs(sailing.twa) < 90 ? "tack" : "gybe") }
    /// a sheet by hand: the crew leave the trim to you
    public func trim(jib: Double, main: Double) { setAutoTrim(false); sailing.trim(jib: jib, main: main) }
    public func setAutoTrim(_ on: Bool) {
        guard on != autoTrim else { return }
        autoTrim = on; say(on ? "AUTO TRIM ON: the crew set the sails" : "AUTO TRIM OFF: you sheet in and ease", 4)
    }
    private func say(_ s: String, _ seconds: Double = 6) { news = s; newsUntil = real + seconds }

    /// The clock's rate for the next `seconds` of real time. Steering is done in real time or little faster.
    public func pace(_ seconds: Double, t: Double) -> Double {
        rate.step(seconds, want: want, ease: rimHeld || pinched || helmsman.busy || advice?.slow == true || t < plan.gun + 3)
    }

    /// On to race time t + h, which took `seconds` of real time.
    public func step(seconds: Double, from t: Double, by h: Double) {
        guard results == nil, h > 0 else { return }
        real += seconds
        if real > newsUntil { news = "" }
        let n = max(1, Int((h / 0.1).rounded(.up))), d = h / Double(n), x = sailing.s.x, z = sailing.s.z
        for i in 0..<n {
            if autoTrim { sailing.autoTrim(d) }
            let turning = helmsman.turning != nil
            if !(rimHeld || pinched) && (holds || turning) {
                _ = helmsman.step(d, twa: sailing.twa)
                if !holds && helmsman.turning == nil { helmsman.handsOn(0) }      // the turn is done: the wheel is yours again
            }
            sailing.step(seconds: d, t: t + Double(i) * d, wheel: wheel)
            jib += (Double(sailing.s.side) * sailing.s.jib - jib) * (1 - exp(-d / 0.8))
        }
        // On land with more of it ahead of her bow: she stops there, and the helmsman turns her off it (unless your hands
        // are on the wheel). With water ahead she sails on, or the corner of a cell, or a tide setting onshore, would
        // hold her there for good.
        aground = onLand() && !clear(sailing.s.hdg, 150)
        if aground {
            sailing.aground(atX: x, z: z)
            if off == nil || real - offAt > 30 { off = wayOff(); offAt = real }
            if let o = off, let w = sailing.wind, !rimHeld, !pinched { helmsman.hold(wrap180(o - w.twd)) }
        } else if off != nil, real - offAt > 30 { off = nil }
        let f = sailing.frame(), tt = t + h
        var event: String?
        switch course.update(t: tt, lat: f.lat, lon: f.lon) {
        case .early: event = "Over early: go back"
        case .cleared: say("CLEAR: now start"); event = "Clear: now start"
        case .rounded: let m = course.legs[course.index - 1].label; say(m + " rounded"); event = m + " rounded"
        case .finished: results = sailResults(mine: tt, card: card); event = "Finished"
        case nil: break
        }
        if event != nil || results != nil || real - advisedAt >= 0.2 { advise(t: tt, event: event) }
    }

    /// water all the way out to `metres` on this heading
    private func clear(_ hdg: Double, _ metres: Double) -> Bool {
        let f = sailing.frame(), h = hdg * .pi / 180
        return !stride(from: 50, through: metres, by: 50).contains { m in
            shore?.land(lat: f.lat + m * cos(h) / 111_320, lon: f.lon + m * sin(h) / (111_320 * cos(f.lat * .pi / 180))) ?? false
        }
    }
    /// The heading off the shore nearest to hers: open water for 500 m (or 250, or 100), at an angle she can sail
    private func wayOff() -> Double? {
        guard let w = sailing.wind else { return nil }
        for far in [500.0, 250, 100] {
            let open = stride(from: 0.0, to: 360, by: 15).filter { abs(wrap180($0 - w.twd)) >= 50 && clear($0, far) }
            if let best = open.min(by: { abs(wrap180($0 - sailing.s.hdg)) < abs(wrap180($1 - sailing.s.hdg)) }) { return best }
        }
        return nil
    }
    /// What the guide steers for: the mark, or, with land between, the furthest point of the real Typon's track to it that
    /// is in clear sight (she sailed round that land), kept until you are there or the mark comes into sight.
    private func aim() -> [Double] {
        let f = sailing.frame(), at = course.target
        guard let shore else { return at }
        func sight(_ p: [Double]) -> Bool {
            let n = (p[0] - f.lon) * 111_320 * cos(f.lat * .pi / 180), m = (p[1] - f.lat) * 111_320, d = hypot(n, m)
            guard d > 150 else { return true }
            return !stride(from: 50, to: d - 100, by: 50).contains { shore.land(lat: f.lat + (p[1] - f.lat) * $0 / d, lon: f.lon + (p[0] - f.lon) * $0 / d) }
        }
        if real - aimedAt < 2, aimedFor == at { return around ?? at }
        aimedAt = real
        if aimedFor != at { around = nil; aimedFor = at }
        if sight(at) { around = nil; return at }
        if let a = around, sight(a), hypot((a[0] - f.lon) * 88_000, (a[1] - f.lat) * 111_320) > 200 { return a }
        let from = course.index > 0 ? plan.legs[course.index - 1].t : plan.gun
        around = nil
        for tt in stride(from: course.next?.t ?? card.t, to: from, by: -10) {
            if let g = own.state(at: tt, t0: r0), sight([g.lon, g.lat]) { around = [g.lon, g.lat]; break }
        }
        return around ?? at
    }
    private func onLand() -> Bool { let f = sailing.frame(); return shore?.land(lat: f.lat, lon: f.lon) ?? false }

    private func advise(t: Double, event: String? = nil) {
        advisedAt = real
        let f = sailing.frame()
        advice = guide.update(sailing, t: t, now: real, at: aim(), shore: !aground && (shore?.ahead(lat: f.lat, lon: f.lon, east: sailing.vel.e, north: sailing.vel.n) ?? false),
                              aground: aground, turning: helmsman.turning?.kind, gun: gun, early: course.early, auto: autoTrim)
        // aground the way to turn is the way off the land, which the page's guide cannot know
        if let a = advice, a.key == "aground", let o = off { advice = a.turned(wrap180(o - sailing.s.hdg) < 0 ? -1 : 1) }
        if let a = advice, let c = caller.next(a, event: event, toGun: fresh && t < plan.gun + 2 ? plan.gun - t : nil, now: real) { call = c }
        if let g = own.state(at: t, t0: r0) {
            let c = cos(g.lat * .pi / 180), h = g.hdg * .pi / 180
            ghostAhead = ((f.lon - g.lon) * c * sin(h) + (f.lat - g.lat) * cos(h)) * 111_320
        } else { ghostAhead = nil }
    }

    /// The banner: the countdown to the gun, then what just happened unless something is urgent, then what to do.
    public func banner(t: Double) -> String {
        guard let a = advice else { return "" }
        let left = plan.gun - t, m = Int(left.rounded(.up))
        let gun = left > 0 ? "\(m / 60):" + (m % 60 < 10 ? "0" : "") + "\(m % 60) · " : fresh && left > -6 ? "GUN · " : ""
        return gun + (!news.isEmpty && a.act == nil && !["aground", "shore", "irons"].contains(a.key) ? news : a.banner)
    }
}
