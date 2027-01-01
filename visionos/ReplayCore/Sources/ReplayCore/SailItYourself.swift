import Foundation

// "Sail it yourself" as on the page (static/js/sail.js): the helmsman, the course with its start and finish, the
// shore, the guidance and the results. A second copy, held to the page's by make_sail_fixture.mjs and
// SailItYourselfTests, which sail the same course in both (P20). Change a rule there, regenerate, copy it here.

private let M = 111_320.0, KN = 0.514444
private func clip(_ v: Double, _ a: Double, _ b: Double) -> Double { min(max(v, a), b) }
private func sgn(_ v: Double) -> Int { v > 0 ? 1 : v < 0 ? -1 : 0 }

/// sail.js Helmsman: while you steer he only follows; let go and the wheel comes back and he holds the wind angle
/// you left her at; turn() tacks or gybes her to a good angle on the other side.
public struct Helmsman: Sendable {
    public var wheel = 0.0
    public var hold: Double?
    public private(set) var turning: (dir: Double, to: Double, kind: String)?
    public init() {}

    /// beat: the target angles; act "tack" or "gybe" as the guide says; nil: a tack upwind, a gybe downwind
    public mutating func turn(twa: Double, beat: (up: Double, down: Double), act: String? = nil) {
        let up = act.map { $0 == "tack" } ?? (abs(twa) < 90), s = twa >= 0 ? 1.0 : -1.0
        let a = up ? max(beat.up, min(abs(twa), 60)) : min(max(abs(twa), 110), beat.down)
        turning = (up ? -s : s, -s * a, up ? "Tacking" : "Gybing")
    }
    public var busy: Bool { turning != nil || abs(wheel) > 0.25 }
    /// your hands on the wheel: he lets go of it, and of any turn he was in
    public mutating func handsOn(_ w: Double) { wheel = clip(w, -1, 1); turning = nil; hold = nil }
    /// turn to this wind angle and keep it
    public mutating func hold(_ twa: Double) { turning = nil; hold = twa }
    /// a little to port (−) or starboard (+) of the angle he holds
    public mutating func nudge(_ degrees: Double, twa: Double) { turning = nil; hold = wrap180((hold ?? twa) + degrees) }

    /// keys: −1...+1 held over (the page's keys; 0 none) -> the wheel now
    public mutating func step(_ dt: Double, twa: Double, keys: Double = 0) -> Double {
        var want: Double
        if keys != 0 { turning = nil; hold = nil; want = keys }
        else if let t = turning {
            let off = wrap180(t.to - twa), through = sgn(twa) == sgn(t.to)
            want = through ? clip(off * 0.08, -0.7, 0.7) : t.dir * 0.7
            if through && abs(off) < 4 { hold = t.to; turning = nil }
        } else {
            if hold == nil && abs(wheel) < 0.05 { hold = twa }
            want = hold.map { clip(wrap180($0 - twa) * 0.05, -0.4, 0.4) } ?? 0
        }
        let k = (keys != 0 ? 1.6 : 4) * dt
        wheel += clip(want - wheel, -k, k)
        return wheel
    }
}

extension Sailing {
    /// how far each sail is from the right trim here: + eased too far
    private var errors: (jib: Double, main: Double) {
        guard let w = wind else { return (0, 0) }
        let a = abs(twa), r = trimFor(twa: a, awa: polar.awaByBow(twa: a, tws: w.tws, stw: s.stw))
        return (s.jib - r.jib, s.boom - r.boom)
    }
    /// The trimmers at work (sail.js autoTrim): both sails toward the right trim, at most `rate` degrees a second.
    public mutating func autoTrim(_ dt: Double, rate: Double = 8) {
        let e = errors, k = rate * dt
        trim(jib: clip(-e.jib, -k, k), main: clip(-e.main, -k, k))
    }
    /// Trimming by hand: which way the worse sail is out (sail.js Guide.right), or nil
    public var trimAdvice: String? {
        let e = errors, j = s.spin != nil ? 0 : e.jib, worst = abs(e.main) > abs(j) ? e.main : j
        return abs(worst) <= 4 ? nil : worst > 0 ? "SHEET IN" : "EASE THE SHEETS"
    }
}

/// What a race needs to be sailed (course.sail in the race file, from sail.js courseOf and windOf by
/// tools/export_ar.mjs): the gun, every mark in order, the finish, and her wind smoothed (her logged wind swings
/// wildly in her tacks).
public struct SailPlan: Codable, Sendable {
    public let gun: Double
    public let legs: [Leg]
    /// the finish line's middle, [lon, lat], and the course over it
    public let at: [Double]
    public let crs: Double
    /// the wind every `dt` seconds from `t0`: [from, knots]
    public let t0, dt: Double
    public let wind: [[Double]]
    public init(gun: Double, legs: [Leg], at: [Double], crs: Double, t0: Double, dt: Double, wind: [[Double]]) {
        self.gun = gun; self.legs = legs; self.at = at; self.crs = crs; self.t0 = t0; self.dt = dt; self.wind = wind
    }
    public var valid: Bool { at.count == 2 && dt > 0 && !wind.isEmpty && wind.allSatisfy { $0.count == 2 } && legs.allSatisfy { $0.at.count == 2 } }

    /// held past both ends, so you can finish after she did
    public func wind(at t: Double) -> Wind {
        let x = clip((t - t0) / dt, 0, Double(wind.count - 1)), i = min(Int(x), max(wind.count - 2, 0)), f = x - Double(i)
        let p = wind[i], q = wind[min(i + 1, wind.count - 1)]
        return Wind(twd: (p[0] + wrap180(q[0] - p[0]) * f + 360).truncatingRemainder(dividingBy: 360), tws: p[1] + (q[1] - p[1]) * f)
    }
}

/// The gun and the start line, for the guidance and the course: twd the wind at the gun.
public struct StartGun: Sendable {
    public let t: Double, line: [[Double]], twd: Double
    public init(t: Double, line: [[Double]], twd: Double) { self.t = t; self.line = line; self.twd = twd }
    /// metres past the line, up the wind (− below it)
    func past(lat: Double, lon: Double) -> Double {
        let x = (lon - line[0][0]) * M * cos(lat * .pi / 180), y = (lat - line[0][1]) * M
        return x * sin(twd * .pi / 180) + y * cos(twd * .pi / 180)
    }
}

/// sail.js Course: which mark is next, and the finish. Rounded within 50 m, or past it square to the leg from the last
/// one within 300 m; over the line at the gun, nothing counts until she has been back behind it; the finish crossed
/// the right way within 200 m of its middle.
public struct SailCourse: Sendable {
    public enum Event: Equatable, Sendable { case early, cleared, rounded, finished }
    public let legs: [Leg], from: [Double], at: [Double], crs: Double
    public private(set) var index: Int, early = false, done: Double?
    private var gun: StartGun?, was: Double?

    /// from: where she starts, [lon, lat]; after: marks she had rounded by then are left out
    public init(legs: [Leg], from: [Double], after t: Double, at: [Double], crs: Double, gun: StartGun? = nil) {
        self.legs = legs; self.from = from; self.at = at; self.crs = crs; self.gun = gun
        index = legs.firstIndex { $0.t > t } ?? legs.count
    }
    public var next: Leg? { index < legs.count ? legs[index] : nil }
    /// the next mark, or the finish: [lon, lat]
    public var target: [Double] { next?.at ?? at }

    public mutating func update(t: Double, lat: Double, lon: Double) -> Event? {
        if done != nil { return nil }
        let xy = { (o: [Double]) in ((lon - o[0]) * M * cos(o[1] * .pi / 180), (lat - o[1]) * M) }
        if let g = gun {
            if t < g.t { return nil }
            let a = g.twd * .pi / 180, p = xy(g.line[0]), up = p.0 * sin(a) + p.1 * cos(a)
            if !early && up > 0 { early = true; return .early }
            if early && up > 0 { return nil }
            let was = early; early = false; gun = nil
            if was { return .cleared }
        }
        if let n = next {
            let (x, y) = xy(n.at), p = index > 0 ? legs[index - 1].at : from
            let px = (p[0] - n.at[0]) * M * cos(n.at[1] * .pi / 180), py = (p[1] - n.at[1]) * M, L = hypot(px, py)
            if hypot(x, y) < 50 || (L > 1 && -(x * px + y * py) / L > 0 && abs(x * py - y * px) / L < 300) { index += 1; was = nil; return .rounded }
            return nil
        }
        let (x, y) = xy(at), s = sin(crs * .pi / 180), c = cos(crs * .pi / 180), along = x * s + y * c, before = was
        was = along
        if let b = before, b < 0, along >= 0, abs(x * c - y * s) < 200 { done = t; return .finished }
        return nil
    }
}

/// The land, a cell about 55 x 44 m (static/races/bay_shore.json, the navigator's). Off the map counts as water here:
/// it only warns, and no race reaches the edge.
public struct Shore: Sendable {
    private let south, west, res: Double, rows, cols: Int, bits: [UInt8]
    public init?(json: Data) {
        struct F: Decodable { struct G: Decodable { let south, west, resolution: Double; let rows, cols: Int; let data: String }; let grid: G }
        guard let g = try? JSONDecoder().decode(F.self, from: json).grid, let d = Data(base64Encoded: g.data), d.count * 8 >= g.rows * g.cols, g.resolution > 0 else { return nil }
        south = g.south; west = g.west; res = g.resolution; rows = g.rows; cols = g.cols; bits = [UInt8](d)
    }
    public func land(lat: Double, lon: Double) -> Bool {
        let i = Int(((lat - south) / res).rounded(.down)), j = Int(((lon - west) / res).rounded(.down))
        guard i >= 0, j >= 0, i < rows, j < cols else { return false }
        let k = i * cols + j
        return bits[k >> 3] >> UInt8(k & 7) & 1 == 1
    }
    /// land within 35 s on this course over the ground (knots east and north), as the page looks
    public func ahead(lat: Double, lon: Double, east: Double, north: Double) -> Bool {
        let perLat: Double = north * KN / M, perLon: Double = east * KN / (M * cos(lat * .pi / 180))
        for s in [15.0, 25.0, 35.0] where land(lat: lat + perLat * s, lon: lon + perLon * s) { return true }
        return false
    }
}

/// What to do now. dir −1 or +1: steer to port or starboard; act "tack" or "gybe" when it is time for one; line the
/// countdown onto the other tack; slow: something is close, and the clock should ease.
public struct SailAdvice: Sendable {
    public let key, text: String
    public let dir: Int
    public let act: String?
    public let line: String
    public let slow: Bool
    public let laylines: LaylineView
    func turned(_ d: Int) -> SailAdvice { SailAdvice(key: key, text: text, dir: d, act: act, line: line, slow: slow, laylines: laylines) }
    /// with the arrow the page puts on it
    public var banner: String { (dir < 0 ? "◀ " : "") + text + (dir > 0 ? " ▶" : "") }
}

/// sail.js Guide: one line at a time, the most urgent first; a robot that does only what it says finishes every race.
public struct SailGuide: Sendable {
    private var hold = BannerHold(), recent: [(t: Double, s: Double)] = [], next: [Double] = [], was = 0
    public init() {}

    /// now: real seconds (the banner's 3 s hold). at: the mark or the finish, [lon, lat].
    public mutating func update(_ b: Sailing, t: Double, now: Double, at: [Double], shore: Bool = false, aground: Bool = false,
                                turning: String? = nil, gun: StartGun? = nil, early: Bool = false, auto: Bool = true) -> SailAdvice? {
        guard let w = b.wind else { return nil }
        let f = b.frame(), polar = b.polar, s = b.s, up = polar.targets(tws: w.tws, up: true), dn = polar.targets(tws: w.tws, up: false)
        let twa = abs(b.twa), side = b.twa >= 0 ? 1 : -1, awa = polar.awaByBow(twa: twa, tws: w.tws, stw: s.stw)
        let brg = (atan2((at[0] - f.lon) * cos(f.lat * .pi / 180), at[1] - f.lat) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
        let c = b.current?(f.lat, f.lon, t) ?? (e: 0, n: 0), r = brg * .pi / 180
        // the heading that takes her there: the bearing, crabbed for the tide across it
        let across: Double = c.e * cos(r) - c.n * sin(r)
        let steer: Double = brg - asin(clip(across / max(s.stw, 3), -0.7, 0.7)) * 180 / .pi
        let to = wrap180(steer - w.twd), off = abs(to)
        let leg: LegMode = off < up.twa ? .up : off > dn.twa ? .down : .reach, half: LegMode = off < 90 ? .up : .down
        let ve = b.vel.e, vn = b.vel.n, sog = hypot(ve, vn)
        let L = laylineView(boat: (f.lat, f.lon), cog: (atan2(ve, vn) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360), sog: sog, hdg: s.hdg,
                            mark: (at[1], at[0]), wind: w, polar: polar, current: b.current, t: t, mode: half)
        let other = s.side == 1 ? L.stbd : L.port, kind = half == .up ? "TACK" : "GYBE"
        let cd = (twa < 90 ? LegMode.up : .down) == half && (other?.pts.count ?? 0) > 1 ? L.countdown : Countdown(state: "none", s: nil, m: nil, text: "")
        var line = leg == .reach ? "" : cd.text
        if at != next || cd.state != "tack" { recent = [] }
        next = at
        if cd.state == "tack", let sec = cd.s {                         // the mean of the last 3 s, each brought to now
            recent = recent.filter { $0.t >= t - 3 && $0.t < t } + [(t, sec)]
            var sum = 0.0
            for r in recent { sum += r.s + r.t - t }
            if !line.isEmpty { line = kind + " in " + fmtLL(max(0, sum / Double(recent.count))) + " · " + fmtDistLL(cd.m ?? 0) }
        }
        let far = hypot((f.lon - at[0]) * M * cos(f.lat * .pi / 180), (f.lat - at[1]) * M)
        let soon = cd.state == "now" || (cd.state == "tack" && (cd.s ?? .infinity) < 20)
        let slow = shore || (leg != .reach && soon) || (sog > 0 && far / (sog * KN) < 20)
        func out(_ key: String, _ text: String, _ dir: Int = 0, _ act: String? = nil) -> SailAdvice {
            SailAdvice(key: key, text: text, dir: dir, act: act, line: line, slow: slow, laylines: L)
        }
        func urgent(_ key: String, _ text: String, _ dir: Int = 0, _ act: String? = nil) -> SailAdvice { hold = BannerHold(); return out(key, text, dir, act) }
        // held 3 s against flicker, but an arrow goes as soon as it is obeyed. steer: −1 toward the wind, +1 away; abs: already a side
        func show(_ d: Advice, abs: Bool = false) -> SailAdvice {
            let d = Advice(key: d.key, main: d.main, kind: abs ? "abs" : d.kind, steer: d.steer), k = hold.next(d, t: now, now: was != 0 && was != d.steer)
            was = k.steer
            return out(k.key, k.main, k.kind == "abs" ? k.steer : k.steer * side)
        }
        let about = twa < 90 ? "tack" : "gybe"
        if aground { return urgent("aground", "AGROUND: turn away from the shore", -side) }
        if let turning { return urgent("turning", turning + "…") }
        if shore { return urgent("shore", "SHORE AHEAD: " + about.uppercased() + " NOW", 0, about) }
        if let g = gun, t < g.t || early {                              // before the start: where the line is, and when she gets there
            let d = g.past(lat: f.lat, lon: f.lon), a = g.twd * .pi / 180, v = (ve * sin(a) + vn * cos(a)) * KN, left = g.t - t
            if early { return urgent("early", "OVER EARLY: go back, " + fmtDistLL(max(10, d)) + " to the line") }
            if d > 0 { return urgent("over", "OVER THE LINE by " + fmtDistLL(max(10, d)) + ": go back") }
            var when = ": sailing away from it"
            if v > 0.3 {
                let eta = -d / v
                when = eta < left - 3 ? ": \(Int((left - eta).rounded())) s TOO SOON" : eta > left + 3 ? ": \(Int((eta - left).rounded())) s LATE" : ": ON TIME"
            }
            return urgent("start", fmtDistLL(-d) + " to the line" + when)
        }
        if awa < 18 && s.stw < up.speed * 0.8 { return urgent("irons", "HEAD TO WIND: bear away", side) }
        if !auto, let e = b.trimAdvice { return urgent("trim", e) }
        if leg == .reach {                                              // she can point straight at it
            let rel = wrap180(steer - s.hdg)
            if sgn(to) != sgn(b.twa) && min(off, twa) > 3 {             // the wind is between her and it
                let act = twa + off < 180 ? "tack" : "gybe"
                return urgent("fetch-" + act, act.uppercased() + " for the mark", 0, act)
            }
            return abs(rel) > 4 ? show(Advice(key: "steer\(sgn(rel))", main: "STEER FOR THE MARK \(Int((abs(rel) / 5).rounded()) * 5)°", kind: "", steer: sgn(rel)), abs: true)
                : show(Advice(key: "fetch", main: "ON COURSE FOR THE MARK", kind: "groove", steer: 0))
        }
        if cd.state == "now" || cd.state == "over" { return urgent("layline", kind + " NOW" + (cd.state == "over" ? ": past the layline" : ""), 0, kind.lowercased()) }
        // a beat or a run: first onto it, then the Helm tab's rules
        let isUp = leg == .up, tg = isUp ? up : dn
        if isUp && twa > up.twa + 25 { return show(Advice(key: "head-up", main: "HEAD UP: the mark is upwind", kind: "", steer: -1)) }
        if !isUp && twa < dn.twa - 25 { return show(Advice(key: "bear-away", main: "BEAR AWAY: the mark is downwind", kind: "", steer: 1)) }
        let dA = awa - polar.awaByBow(twa: tg.twa, tws: w.tws, stw: s.stw)
        let vmg: Double = s.stw * cos(twa * .pi / 180) * (isUp ? 1 : -1)
        let d = decide(up: isUp, reach: false, dA: dA, dS: s.stw - tg.speed, vmgPct: 100 * vmg / tg.vmg,
                       sinceTack: s.tackedAt.map { t - $0 } ?? .infinity)
        // slow after a tack: a little wide of the angle is enough, not ever wider
        if d.key == "bearoff-accel" && dA > 4 { return show(Advice(key: "build", main: "BUILD SPEED", kind: "build", steer: 0)) }
        return show(d)
    }
}

/// How fast the race runs while you sail (the page's stepHelm): at the speed you chose, easing to 2x while she turns,
/// before the gun, and as a layline, a mark or the shore comes up.
public struct SailRate: Sendable {
    public static let choices: [Double] = [1, 2, 5, 10]
    public private(set) var now = 1.0
    public init() {}
    public mutating func step(_ dt: Double, want: Double, ease: Bool) -> Double {
        let goal = ease ? min(want, 2) : want
        now = goal < now ? goal : min(goal, now + 6 * dt)
        return now
    }
}

/// The finish table (sail.js results): you, the real Typon and every rival with a finish time, first home first.
public struct SailResult: Sendable, Equatable { public let name: String; public let t: Double; public let you: Bool }
public func sailResults(mine: Double, card: FinishCard) -> [SailResult] {
    let all = [SailResult(name: "You", t: mine, you: true), SailResult(name: "The real Typon", t: card.t, you: false)]
        + card.rows.map { SailResult(name: $0.name, t: card.t + $0.seconds, you: false) }
    return all.enumerated().sorted { ($0.element.t, $0.offset) < ($1.element.t, $1.offset) }.map(\.element)
}

/// What the voice calls, so you can keep your eyes on the sea: a tack, the shore or the start at once; steering and
/// trim at most every 12 s; the last minute to the gun. Real seconds in `now`. The app's own; the page has no voice.
public struct SailCaller: Sendable {
    private var key = "", at = -Double.infinity, called = Double.infinity
    public init() {}
    public mutating func next(_ a: SailAdvice, event: String?, toGun: Double?, now: Double) -> String? {
        if let event { at = now; return event }
        if let g = toGun {
            for s in [60.0, 30, 20, 10, 5, 4, 3, 2, 1, 0] where g <= s && called > s && g > s - 1 {
                called = s; at = now
                return s == 0 ? "Gun!" : s >= 10 ? "\(Int(s)) seconds" : "\(Int(s))"
            }
            if g > 0 && !["over", "aground", "shore"].contains(a.key) { return nil }
        }
        guard a.key != key else { return nil }
        let urgent = a.act != nil || ["aground", "shore", "irons", "over", "early"].contains(a.key)
        guard urgent || now - at >= 12 else { return nil }
        if ["turning", "start", "groove", "fetch"].contains(a.key) { key = a.key; return nil }   // nothing to do: no chatter
        key = a.key; at = now
        let side = a.dir == 0 || a.key == "irons" ? "" : a.dir < 0 ? ", to port" : ", to starboard"
        return String(a.text.prefix(1)) + a.text.dropFirst().lowercased() + side
    }
}
