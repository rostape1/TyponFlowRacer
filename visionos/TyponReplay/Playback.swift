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
    /// the steering buttons held: −1 port, +1 starboard, 0 none
    var hold = 0
    /// −1 ... +1: full lock to port ... starboard. After the buttons it springs back to the middle; turned by
    /// hand (grip) it stays where you leave it, as a real wheel does
    private(set) var wheel = 0.0
    private var springs = true
    /// the wheel turned by hand to this setting (nil: let go)
    func grip(_ w: Double?) {
        guard let w else { return }
        wheel = min(max(w, -1), 1); springs = false
    }
    private(set) var view: HelmView?
    /// metres you are ahead (+) of the real Typon, along her heading; nil when she is not on the water
    private(set) var ghostAhead: Double?
    /// why the session stopped, shown on the panel
    private(set) var ended: String?
    /// a race rebuilt from a tracker's download: its wind and heel are estimates, and the panel says so
    let estimated: Bool

    init(race: RaceFile, own: Track, t: Double) throws {
        guard HelmClock.allowed(t: t, end: race.replay.t1) else { throw HelmError.raceOver }
        let polar = try Polar.bundled()
        guard let f = own.state(at: t, t0: race.replay.t0) else { throw HelmError.notOnWater }
        sailing = try Sailing(polar: polar, own: own, t0: race.replay.t0, at: t, lat0: f.lat, lon0: f.lon)
        guide = HelmGuide(polar: polar)
        self.own = own; t0 = race.replay.t0
        estimated = race.id.hasPrefix("trk-")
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
        if hold != 0 { wheel = min(max(wheel + Double(hold) * 0.8 * dt, -1), 1); springs = true }
        else if springs { wheel = wheel > 0 ? max(0, wheel - 0.5 * dt) : min(0, wheel + 0.5 * dt) }
        sailing.step(seconds: dt, t: t, wheel: wheel)
        if let why = helmStop(t: t, end: end, hasWind: sailing.wind != nil, onWater: own.state(at: t, t0: t0) != nil) { ended = why; return }
        guard let w = sailing.wind else { return }
        let s = sailing.s, sign: Double = sailing.twa < 0 ? -1 : 1
        view = guide.update(t: t, twa: sailing.twa, tws: w.tws, stw: s.stw,
                            awa: sign * sailing.polar.awaByBow(twa: abs(sailing.twa), tws: w.tws, stw: s.stw), side: s.side)
        if let g = own.state(at: t, t0: t0) {
            let y = sailing.frame(), c = cos(g.lat * .pi / 180), h = g.hdg * .pi / 180
            let dx = (y.lon - g.lon) * 111_320 * c, dz = -(y.lat - g.lat) * 111_320
            ghostAhead = dx * sin(h) - dz * cos(h)
        } else { ghostAhead = nil }
    }
}
