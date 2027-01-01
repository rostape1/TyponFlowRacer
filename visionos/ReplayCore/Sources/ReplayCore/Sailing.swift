import Foundation

// Take Helm's sailing model (docs/superpowers/specs/2026-12-15-take-helm-design.md §1): Typon sailed by you in
// her logged wind. Speed = her ORC polar at your true wind angle x how well each sail is trimmed, eased over
// seconds; the rudder turns her; heel from her own logged heel at that angle and wind. The polar is real; the
// trim losses are estimates (TrimLoss.estimates).

/// The page's sail trim for a true wind angle (sailboat3d.js trimFor), degrees off the centre line; held to it
/// by SailingTests (Fixtures/helm.json, P20).
/// Under jibInsideAWA apparent (awa given), the genoa is close-hauled: its clew at the rail, just inside the lifelines
/// (the page's JIB_UPWIND).
public func trimFor(twa: Double, awa: Double? = nil) -> (boom: Double, jib: Double, spin: Double?) {
    let c = { (v: Double, a: Double, b: Double) in min(max(v, a), b) }
    let jib = awa.map { $0 < jibInsideAWA } == true ? c(jibUpwind + (awa! - 30) * 0.015, jibUpwind, jibUpwind + 0.3) : c(13 + (twa - 35) * 0.3, 13, 45)
    return (c(4 + (twa - 35) * 0.6, 3, 80), jib, twa >= spinTWA ? c((180 - twa) * 0.6, 0, 45) : nil)
}

/// The page's JIB_INSIDE_AWA: under this apparent wind angle the genoa is sheeted inside the lifelines.
public let jibInsideAWA = 50.0

/// The page's JIB_UPWIND: the genoa's angle close-hauled, degrees off the centre line.
public let jibUpwind = 13.5

/// The page's spinnaker angle (sailboat3d.js SPIN_TWA): the kite goes up at this TWA and above.
public let spinTWA = 110.0

/// How much speed a badly trimmed sail costs, and how fast she speeds up and slows down.
/// ESTIMATES, NOT MEASURED: we log no sheet positions, so no data sets these. Tune them here; the panel says so.
public struct TrimLoss: Sendable {
    /// speed factor by degrees eased past the right angle (the sail luffs)
    public let luff: [(Double, Double)]
    /// speed factor by degrees sheeted in past it (the sail stalls)
    public let stall: [(Double, Double)]
    /// how much of the loss is the jib's: upwind (TWA 45 and under), and on a reach (90 and over)
    public let jibWeightUp, jibWeightReach: Double
    /// extra heel, degrees per degree over-sheeted (both sails added)
    public let heelPerOverSheet: Double
    /// seconds to build speed and to lose it (most of the way): from her 74 logged tacks at BBS 2026 (12 s round,
    /// 37 m lost, medians; with these the model's are 12 s and 39 m). The page's sail.js LOSS has the same (P20)
    public let buildS, loseS: Double

    public static let estimates = TrimLoss(luff: [(0, 1), (5, 0.85), (12, 0.5), (20, 0.2), (40, 0)],
                                           stall: [(0, 1), (5, 0.95), (12, 0.8), (30, 0.6)],
                                           jibWeightUp: 0.6, jibWeightReach: 0.3, heelPerOverSheet: 0.6, buildS: 45, loseS: 20)

    /// error > 0: eased past the right angle; < 0: sheeted in past it.
    public func factor(error: Double) -> Double {
        let pts = error >= 0 ? luff : stall, e = abs(error)
        return interp(e, pts.map { $0.0 }, pts.map { $0.1 })
    }

    func jibWeight(twa: Double) -> Double {
        jibWeightUp + (jibWeightReach - jibWeightUp) * min(1, max(0, (twa - 45) / 45))
    }
}

public enum HelmError: Error, Equatable { case noWind, notOnWater, noCourse }

/// Your boat, in metres east (x) and south (z) of where you took the helm.
public struct SailState: Sendable {
    public var x, z, hdg, stw, heel, rudder: Double
    /// the sails as set, degrees off the centre line (the drawn angle is side x this)
    public var boom, jib: Double
    public var spin: Double?
    /// +1 / −1: the sign of wrap180(hdg − twd), as the page's prepareRace
    public var side: Int
    public var tackedAt: Double?
}

public struct Sailing: Sendable {
    public let polar: Polar
    let own: Track, t0: Double, lat0: Double, lon0: Double
    public let loss: TrimLoss
    public internal(set) var s: SailState
    /// 0...1: how hard each sail is luffing now (the shake)
    public private(set) var luff: (jib: Double, main: Double) = (0, 0)
    /// speed as % of the polar at this angle and wind
    public private(set) var polarPct: Double = 100
    /// the true wind now, and the angle (signed: + wind on the side `side` says)
    public private(set) var wind: Wind?
    public private(set) var twa: Double = 0
    /// her velocity over the ground in the last step, knots east and north
    public private(set) var vel: (e: Double, n: Double) = (0, 0)
    private var heelTable: [(twa: Double, tws: Double, heel: Double)] = []
    private var kiteTimer = 0.0
    /// The wind by race time, where the race file has her wind smoothed (SailPlan); nil: her log's, as it swings
    public var windAt: (@Sendable (Double) -> Wind)? = nil
    /// The tide under her (lat, lon, race time) -> knots east, north, or nil there; set by the session from the
    /// race's tide file (Tide.swift). It carries her over the ground; nil = no tide, as before the laylines.
    public var current: (@Sendable (Double, Double, Double) -> (e: Double, n: Double)?)? = nil

    /// turn rate: degrees a second per degree of rudder per knot (with a floor of 1.5 kn, so she turns at a crawl)
    static let turnRate = 0.07
    static let maxRudder = 30.0

    public init(polar: Polar, own: Track, t0: Double, at t: Double, lat0: Double, lon0: Double, loss: TrimLoss = .estimates, wind given: Wind? = nil) throws {
        guard let f = own.state(at: t, t0: t0) else { throw HelmError.notOnWater }
        guard let w = given ?? own.wind(at: t, t0: t0) else { throw HelmError.noWind }
        self.polar = polar; self.own = own; self.t0 = t0; self.lat0 = lat0; self.lon0 = lon0; self.loss = loss
        let a = wrap180(f.hdg - w.twd), v0 = own.knots(at: t, t0: t0) ?? 0
        let trim = trimFor(twa: abs(a), awa: polar.awaByBow(twa: abs(a), tws: w.tws, stw: v0))
        s = SailState(x: 0, z: 0, hdg: f.hdg, stw: own.knots(at: t, t0: t0) ?? 0, heel: f.heel, rudder: 0,
                      boom: trim.boom, jib: trim.jib, spin: f.spin.map { abs($0) }, side: a >= 0 ? 1 : -1, tackedAt: nil)
        wind = w; twa = a
        // her own heel by wind angle and speed, from every frame that has wind
        for (i, fr) in own.frames.enumerated() {
            guard let fr, let ws = own.wind, i < ws.count, let wi = ws[i] else { continue }
            heelTable.append((abs(wrap180(fr.hdg - wi.twd)), wi.tws, abs(fr.heel)))
        }
        heelTable.sort { $0.twa < $1.twa }
    }

    /// Under way like this, the sails trimmed for it (the start of a session in the plan's wind).
    mutating func start(hdg: Double, stw: Double, heel: Double, wind w: Wind) {
        let a = wrap180(hdg - w.twd), r = trimFor(twa: abs(a), awa: polar.awaByBow(twa: abs(a), tws: w.tws, stw: stw))
        s.hdg = hdg; s.stw = stw; s.heel = heel; s.boom = r.boom; s.jib = r.jib; s.side = a >= 0 ? 1 : -1; twa = a; wind = w
    }

    /// Her logged |heel| at a similar angle (±10°) and wind (±3 kn); the nearest angle's if none that close.
    func loggedHeel(twa: Double, tws: Double) -> Double {
        // the table is in order of angle: only the rows within 10° are looked at, this runs every step
        var lo = 0, hi = heelTable.count
        while lo < hi { let m = (lo + hi) / 2; if heelTable[m].twa < twa - 10 { lo = m + 1 } else { hi = m } }
        var sum = 0.0, n = 0.0, i = lo
        while i < heelTable.count, heelTable[i].twa <= twa + 10 {
            if abs(heelTable[i].tws - tws) <= 3 { sum += heelTable[i].heel; n += 1 }
            i += 1
        }
        if n > 0 { return sum / n }
        return heelTable.min { abs($0.twa - twa) < abs($1.twa - twa) }?.heel ?? 0
    }

    /// Ease (+) or sheet in (−) each sail, degrees.
    public mutating func trim(jib: Double, main: Double) {
        s.jib = min(max(s.jib + jib, 8), 50)
        s.boom = min(max(s.boom + main, 2), 85)
    }

    /// One step of `seconds` at race time t, the wheel −1 (full to port) ... +1 (full to starboard).
    public mutating func step(seconds dt: Double, t: Double, wheel: Double) {
        guard dt > 0 else { return }
        wind = windAt?(t) ?? own.wind(at: t, t0: t0)
        var target = 0.0, heelTo = 0.0
        if let w = wind {
            let a = wrap180(s.hdg - w.twd), at = abs(a), side = a >= 0 ? 1 : -1
            if side != s.side { s.side = side; s.tackedAt = t }
            twa = a
            // the kite: up once past spinTWA for 15 s, down 10 s after coming back under
            if (s.spin == nil) == (at >= spinTWA) { kiteTimer += dt } else { kiteTimer = 0 }
            if s.spin == nil && kiteTimer >= 15 { s.spin = trimFor(twa: at).spin ?? 0; kiteTimer = 0 }
            else if s.spin != nil && kiteTimer >= 10 { s.spin = nil; kiteTimer = 0 }
            if s.spin != nil { s.spin = trimFor(twa: max(at, spinTWA)).spin ?? 0 }   // the crew trims the kite
            // the polar here, taken down to 0 head to wind under the table's 30°, and with the wind under 4 kn
            var p = polar.speed(twa: at, tws: max(w.tws, 4)) * min(1, w.tws / 4)
            if at < 30 { p *= at / 30 }
            let right = trimFor(twa: at, awa: polar.awaByBow(twa: at, tws: w.tws, stw: s.stw))
            let eJib = s.jib - right.jib, eMain = s.boom - right.boom
            let wj = s.spin != nil ? 0 : loss.jibWeight(twa: at)
            let factor = pow(loss.factor(error: eJib), wj) * pow(loss.factor(error: eMain), 1 - wj)
            target = p * factor
            // pointing too high: the genoa luffs from 25° apparent and under, fully head to wind (the owner,
            // 2026-12-21: drive by apparent; over-sheeting slows her but never shakes it)
            let awaNow = polar.awaByBow(twa: at, tws: w.tws, stw: s.stw)
            let headToWind = awaNow < 25 ? 1 - awaNow / 25 : 0
            luff = (max(min(max(eJib, 0) / 12, 1), headToWind), max(min(max(eMain, 0) / 12, 1), headToWind))
            let over = max(-eJib, 0) * (s.spin != nil ? 0 : 1) + max(-eMain, 0)
            heelTo = (loggedHeel(twa: at, tws: w.tws) * (target > 0 ? min(1, s.stw / target) : 0) + loss.heelPerOverSheet * over) * Double(side)
            let full = polar.speed(twa: at, tws: max(w.tws, 4)) * min(1, w.tws / 4)
            polarPct = full > 0.05 ? 100 * s.stw / full : 0
        } else {
            luff = (1, 1)
        }
        let tau = target > s.stw ? loss.buildS / 3 : loss.loseS / 3          // most of the way (95%) in buildS / loseS
        s.stw += (target - s.stw) * (1 - exp(-dt / tau))
        s.heel += (heelTo - s.heel) * (1 - exp(-dt / 1.5))
        s.rudder = Self.maxRudder * min(max(wheel, -1), 1)
        s.hdg = (s.hdg + s.rudder * max(s.stw, 1.5) * Self.turnRate * dt + 360).truncatingRemainder(dividingBy: 360)
        // over the ground with the tide (z is south); x in metres at lat0, so the longitude is right where she is now
        let h = s.hdg * .pi / 180, lat = lat0 - s.z / 111_320, c0 = cos(lat0 * .pi / 180)
        let c = current?(lat, lon0 + s.x / (111_320 * c0), t)
        vel = (s.stw * sin(h) + (c?.e ?? 0), s.stw * cos(h) + (c?.n ?? 0))
        s.x += vel.e * 0.514444 * dt * c0 / cos(lat * .pi / 180)
        s.z -= vel.n * 0.514444 * dt
    }

    /// Aground: back to where she was, stopped.
    public mutating func aground(atX x: Double, z: Double) { s.x = x; s.z = z; s.stw = 0; vel = (0, 0) }

    /// Your boat as a replay frame, for drawing her as the replay does.
    public func frame() -> Frame {
        let sd = Double(s.side)
        return Frame(lat: lat0 - s.z / 111_320, lon: lon0 + s.x / (111_320 * cos(lat0 * .pi / 180)), hdg: s.hdg,
                     heel: s.heel, boom: sd * s.boom, jib: sd * s.jib, spin: s.spin.map { sd * max($0, 0.01) })
    }
}

/// The wheel turned by hand (Take Helm phase 2): grip it, move your hand round the hub, and it follows.
/// Angles in radians round the hub, counter-clockwise seen from the helm; the hand turning counter-clockwise
/// turns the wheel to port (−). Full lock (±1) is half a turn each way (lock to lock one turn: the owner found a
/// whole turn each way too slow to steer by). Each
/// step is taken the short way round, so a hand crossing 12 o'clock does not jump a whole turn.
public struct WheelGrip: Sendable {
    let start: Double
    private var turned = 0.0, last: Double
    public init(handAngle: Double, wheel: Double) { start = wheel; last = handAngle }
    private static func short(_ d: Double) -> Double { atan2(sin(d), cos(d)) }
    /// the wheel with the hand at this angle now
    public func wheel(handAngle a: Double) -> Double {
        min(max(start - (turned + Self.short(a - last)) / .pi, -1), 1)
    }
    /// take the hand's move into the grip (call after each wheel(handAngle:))
    public mutating func follow(handAngle a: Double) { turned += Self.short(a - last); last = a }
}

/// The wheel's turn for a wheel setting, radians about the boat's +z (toward the stern): + (starboard) is
/// clockwise seen from the helm.
public func wheelAngle(_ wheel: Double) -> Double { -.pi * wheel }
