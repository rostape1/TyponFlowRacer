import Foundation
import ReplayCore

/// Where you watch from when fully immersed: at Typon's helm, or following her from behind and above.
enum Stance: String, CaseIterable, Sendable {
    case onboard, behind
}

/// The race's clock, shared by the diorama and the immersive view so both show the same moment. Each view
/// calls tick every frame; it moves on by the real time since the last tick, whoever calls, so two views
/// together do not run it twice as fast.
@MainActor
final class Playback {
    var clock: ReplayClock
    private var last: Double?
    /// Typon's tacks and gybes (the boom's crossings, Unix seconds), and whether to slow down through them:
    /// immersed, at most 3x from 8 race seconds before each to 8 after, so you can watch the crew work.
    var tacks: [Double] = []
    var slowTacks = false
    /// The wind arrows shown or not (the Wind button, as the page's Wind box): both views read it every frame.
    var windOn = true
    private(set) var slowed = false
    /// Take Helm: you sail Typon (HelmSession); nil while replaying. Shared by both views, stepped here once a
    /// frame of real time, like the clock.
    var helm: HelmSession?

    init(_ clock: ReplayClock) { self.clock = clock }

    func tick() {
        let now = Date().timeIntervalSinceReferenceDate
        defer { last = now }
        guard let last, clock.playing else { return }
        let t = clock.t
        slowed = slowTacks && clock.speed > 3 && tacks.contains { abs($0 - t) < 8 }
        let dt = min(now - last, 0.25)
        clock.advance(by: dt * (slowed ? 3 / clock.speed : 1))   // a stall does not jump the race
        if let helm {
            helm.step(seconds: dt, t: clock.t, end: clock.end)
            if helm.ended != nil { clock.pause() }
        }
    }
}

/// Take Helm (docs/superpowers/specs/2026-12-15-take-helm-design.md): you sail Typon from where she was, in her
/// logged wind, the rivals as they sailed. The model and the guidance are ReplayCore's (Sailing, HelmGuide);
/// this holds them, the wheel and what the panel shows.
@MainActor
final class HelmSession {
    private(set) var sailing: Sailing
    private var guide: HelmGuide
    let own: Track
    let t0: Double
    /// −1 ... +1: full lock to port ... starboard (half a turn of the wheel each way). It stays where you set
    /// it, by hand or by the buttons, as a real wheel does
    private(set) var wheel = 0.0
    /// the wheel turned by hand to this setting
    func grip(_ w: Double?) {
        guard let w else { return }
        wheel = min(max(w, -1), 1)
    }
    /// the panel's buttons: a step of a sixth of the way to lock (5° of rudder) to port (−) or starboard (+)
    func nudge(_ dir: Int) { wheel = min(max(wheel + Double(dir) / 6, -1), 1) }
    func centre() { wheel = 0 }
    private(set) var view: HelmView?
    /// metres you are ahead (+) of the real Typon, along her heading; nil when she is not on the water
    private(set) var ghostAhead: Double?
    /// why the session stopped, shown on the panel
    private(set) var ended: String?
    /// a race rebuilt from a tracker's download: its wind and heel are estimates, and the panel says so
    let estimated: Bool
    /// The laylines to the next mark (LegTracker.swift) and the countdown onto the other tack, recomputed every
    /// 0.2 s of race time; the countdown's seconds the mean of the last 3 s, as the Helm guidance smooths. Nil
    /// past the last mark or with no course.
    private(set) var laylines: LaylineView?
    private(set) var countdownText = ""
    private var legs: LegTracker
    /// the mark you are sailing to (for the chart panel); nil past the last
    var nextMark: Leg? { legs.next }
    private let tide: (@Sendable (Double, Double, Double) -> (e: Double, n: Double)?)?
    /// whether the race's tide carries her (the panel's note)
    var hasTide: Bool { tide != nil }
    private var lastLines = -Double.infinity, recent: [(t: Double, s: Double)] = []

    init(race: RaceFile, own: Track, t: Double, tide raceTide: RaceTide? = nil) throws {
        guard HelmClock.allowed(t: t, end: race.replay.t1) else { throw HelmError.raceOver }
        let polar = try Polar.bundled()
        guard let f = own.state(at: t, t0: race.replay.t0) else { throw HelmError.notOnWater }
        sailing = try Sailing(polar: polar, own: own, t0: race.replay.t0, at: t, lat0: f.lat, lon0: f.lon)
        guide = HelmGuide(polar: polar)
        self.own = own; t0 = race.replay.t0
        estimated = race.id.hasPrefix("trk-")
        // the race's tide carries her (so the gap to the ghost is fair) and bends the laylines
        tide = raceTide.map { rt in { lat, lon, tt in tideAt(rt, t: tt, lat: lat, lon: lon) } }
        sailing.current = tide
        legs = LegTracker(legs: race.course?.legs ?? [], after: t, from: (f.lat, f.lon))
    }

    /// The reason a session cannot start here, in the panel's words.
    static func reason(_ e: Error) -> String {
        switch e as? HelmError {
        case .noWind: return "no wind logged here"
        case .notOnWater: return "Typon is not on the water here"
        case .raceOver: return "the race is over here"
        case nil: return "no polar in the app"
        }
    }

    func trim(jib: Double, main: Double) { sailing.trim(jib: jib, main: main) }

    func step(seconds dt: Double, t: Double, end: Double) {
        guard ended == nil, dt > 0 else { return }
        sailing.step(seconds: dt, t: t, wheel: wheel)
        if let why = helmStop(t: t, end: end, hasWind: sailing.wind != nil, onWater: own.state(at: t, t0: t0) != nil) { ended = why; return }
        guard let w = sailing.wind else { return }
        let s = sailing.s, sign: Double = sailing.twa < 0 ? -1 : 1
        view = guide.update(t: t, twa: sailing.twa, tws: w.tws, stw: s.stw,
                            awa: sign * sailing.polar.awaByBow(twa: abs(sailing.twa), tws: w.tws, stw: s.stw), side: s.side)
        stepLaylines(t: t, wind: w)
        if let g = own.state(at: t, t0: t0) {
            let y = sailing.frame(), c = cos(g.lat * .pi / 180), h = g.hdg * .pi / 180
            let dx = (y.lon - g.lon) * 111_320 * c, dz = -(y.lat - g.lat) * 111_320
            ghostAhead = dx * sin(h) - dz * cos(h)
        } else { ghostAhead = nil }
    }

    /// The next mark, its laylines and the countdown: her course over the ground is her heading and speed plus the tide.
    private func stepLaylines(t: Double, wind w: Wind) {
        let y = sailing.frame(), s = sailing.s
        if legs.update(lat: y.lat, lon: y.lon) { recent = []; lastLines = -.infinity }
        guard let next = legs.next else { laylines = nil; countdownText = ""; return }
        guard t - lastLines >= 0.2 else { return }
        lastLines = t
        let h = s.hdg * .pi / 180, c = tide?(y.lat, y.lon, t)
        let ve = s.stw * sin(h) + (c?.e ?? 0), vn = s.stw * cos(h) + (c?.n ?? 0)
        let cog = (atan2(ve, vn) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360), sog = hypot(ve, vn)
        let v = laylineView(boat: (y.lat, y.lon), cog: cog, sog: sog, hdg: s.hdg, mark: (next.at[1], next.at[0]), wind: w,
                            polar: sailing.polar, current: tide, t: t)
        laylines = v
        if v.countdown.state == "tack", let sec = v.countdown.s {
            recent.append((t, sec)); recent.removeAll { $0.t < t - 3 }
            let mean = recent.map { $0.s + ($0.t - t) }.reduce(0, +) / Double(recent.count)   // each brought to now
            countdownText = (v.mode == .up ? "TACK" : "GYBE") + " in " + fmtLL(max(0, mean)) + (v.countdown.m.map { " · " + fmtDistLL($0) } ?? "")
        } else {
            recent = []; countdownText = v.countdown.text
        }
    }
}
