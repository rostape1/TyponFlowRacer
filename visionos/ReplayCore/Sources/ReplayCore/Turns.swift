import Foundation

// The rivals' tacks and gybes, for the app's short "Wowla tacked" note: the wind changing sides on a boat and
// staying changed (hold seconds each side), judged against Typon's logged wind, the only wind the race files have.
// A tack when the new side is upwind (under 90° off the wind), else a gybe. Typon herself is not announced.

public struct TurnEvent: Sendable, Equatable {
    public let name: String
    public let t: Double        // race time (Unix s) of the first frame on the new side
    public let kind: String     // "tacked" or "gybed"
    public init(name: String, t: Double, kind: String) { self.name = name; self.t = t; self.kind = kind }
}

public func turnEvents(looks: [BoatLook], tracks: [Track], t0: Double, hold: Double = 20) -> [TurnEvent] {
    guard let o = looks.firstIndex(where: { $0.own }), o < tracks.count else { return [] }
    let wind = tracks[o]
    var out: [TurnEvent] = []
    for (look, tr) in zip(looks, tracks) where !look.own {
        // runs of one side: (side, start t, end t, angle off the wind at the start)
        var runs: [(side: Int, t0: Double, t1: Double, twa: Double)] = []
        for (i, f) in tr.frames.enumerated() {
            let t = t0 + Double(i) * tr.dt
            guard let f, let w = wind.wind(at: t, t0: t0) else { continue }
            let a = wrap180(f.hdg - w.twd), side = a >= 0 ? 1 : -1
            if let last = runs.last, last.side == side, t - last.t1 <= 30 { runs[runs.count - 1].t1 = t }
            else { runs.append((side, t, t, abs(a))) }
        }
        for k in 1..<max(runs.count, 1) where runs.count > 1 {
            let a = runs[k - 1], b = runs[k]
            guard a.side != b.side, b.t0 - a.t1 <= 30, a.t1 - a.t0 >= hold, b.t1 - b.t0 >= hold else { continue }
            out.append(TurnEvent(name: look.name, t: b.t0, kind: b.twa < 90 ? "tacked" : "gybed"))
        }
    }
    return out.sorted { $0.t < $1.t }
}
