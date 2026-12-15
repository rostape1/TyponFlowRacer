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

    init(_ clock: ReplayClock) { self.clock = clock }

    func tick() {
        let now = Date().timeIntervalSinceReferenceDate
        defer { last = now }
        guard let last, clock.playing else { return }
        clock.advance(by: min(now - last, 0.25))         // a stall does not jump the race
    }
}
