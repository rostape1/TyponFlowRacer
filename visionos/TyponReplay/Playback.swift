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
    /// Take Helm: you sail Typon (ReplayCore SailSession); nil while replaying. Shared by both views, stepped here once a
    /// frame, like the clock, which then runs at the session's pace.
    var helm: SailSession?

    init(_ clock: ReplayClock) { self.clock = clock }

    func tick() {
        let now = Date().timeIntervalSinceReferenceDate
        defer { last = now }
        guard let last, clock.playing else { return }
        let t = clock.t, dt = min(now - last, 0.25)                                     // a stall does not jump the race
        if let helm {
            slowed = false
            clock.speed = helm.pace(dt, t: t)
            clock.advance(by: dt)
            helm.step(seconds: dt, from: t, by: clock.t - t)
            if helm.results != nil { clock.pause() }
            return
        }
        slowed = slowTacks && clock.speed > 3 && tacks.contains { abs($0 - t) < 8 }
        clock.advance(by: dt * (slowed ? 3 / clock.speed : 1))
    }
}

extension SailSession {
    /// The reason a session cannot start here, in the panel's words.
    static func reason(_ e: Error) -> String {
        switch e as? HelmError {
        case .noWind: return "no wind logged here"
        case .notOnWater: return "Typon is not on the water here"
        case .noCourse: return "no wind logged in this race, so it cannot be sailed"
        case nil: return "no polar in the app"
        }
    }
}
