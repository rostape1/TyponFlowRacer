import Foundation

// The sea the boats ride, as the 3D page's (static/js/sea3d.js and replay3d.html windTick): the same wave
// trains, sized from Typon's wind over the last 10 minutes, and the water moving past her at the replay speed,
// at most seaPace times her real speed. A copy of the page's numbers, so a test holds the two together (P20):
// SeaTests against the page's own seaHeight (Fixtures/sea.json, make_sea_fixture.mjs).

/// The wave trains: [heading off the wind (rad), length and height as fractions of the dominant wave's, phase].
public let seaWaves: [[Double]] = [[0, 1, 1, 0], [0.45, 0.73, 0.7, 1.7], [-0.5, 0.61, 0.6, 4.1], [0.2, 0.37, 0.35, 2.3],
                                   [-0.25, 0.29, 0.3, 5.2], [0.7, 0.21, 0.2, 0.9], [-0.8, 0.17, 0.18, 3.8]]

/// The water moves past Typon at most this many times her real speed (replay3d.html SEA_PACE).
public let seaPace = 6.0

/// The dominant wave from the true wind (knots): length L and height A (crest to mean), metres.
public func seaState(_ tws: Double?) -> (L: Double, A: Double) {
    let f = min(1.2, max(0.15, (tws ?? 8) / 20))
    return (3 + 9 * f, 0.05 + 0.13 * f)
}

/// How far the page raises its sea over the map's water so the deepest trough stays above it, metres.
public func seaLift(_ tws: Double?, amp: Double = 1) -> Double {
    seaState(tws).A * seaWaves.reduce(0) { $0 + $1[2] } * amp
}

/// The sea's height, metres, at x east and z south (metres in the sea's own frame), real time t (s), the waves
/// running downwind (twd, degrees from). Includes seaLift, as the page's.
public func seaHeight(x: Double, z: Double, t: Double, twd: Double?, tws: Double?, amp: Double = 1) -> Double {
    let (L, A) = seaState(tws), dir = ((twd ?? 240) + 180) * .pi / 180
    var h = 0.0
    for w in seaWaves {
        let k = 2 * .pi / (L * w[1]), a = dir + w[0]
        h += A * w[2] * sin(k * (sin(a) * x - cos(a) * z) - (9.81 * k).squareRoot() * t + w[3])
    }
    return h * amp + seaLift(tws, amp: amp)
}

extension Track {
    /// The wind the sea is made of: the mean of the track's true wind over the 10 minutes of race time up to t
    /// (a sea builds and eases slowly; a gust does not raise it). nil where the track carries no wind.
    public func seaWind(at t: Double, t0: Double) -> Wind? {
        guard let wind, !wind.isEmpty else { return nil }
        let i1 = min(wind.count - 1, Int(((t - t0) / dt).rounded(.down)))
        let i0 = max(0, Int(((t - 600 - t0) / dt).rounded(.up)))
        guard i1 >= 0, i0 <= i1 else { return nil }
        var n = 0.0, sum = 0.0, ex = 0.0, ey = 0.0
        for w in wind[i0...i1] {
            guard let w else { continue }
            n += 1; sum += w.tws; ex += sin(w.twd * .pi / 180); ey += cos(w.twd * .pi / 180)
        }
        guard n > 0 else { return nil }
        return Wind(twd: (atan2(ex, ey) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360), tws: sum / n)
    }

    /// The boat's velocity over the ground at t, metres a second (east, south), from 2 s either side.
    public func velocity(at t: Double, t0: Double) -> (east: Double, south: Double)? {
        guard let a = state(at: t - 2, t0: t0), let b = state(at: t + 2, t0: t0) else { return nil }
        let la = (a.lat + b.lat) / 2 * .pi / 180
        return ((b.lon - a.lon) * 111_320 * cos(la) / 4, -(b.lat - a.lat) * 111_320 / 4)
    }
}

/// Where the wave pattern is under Typon, and each boat's eased heave (replay3d.html windTick).
public struct SeaDrift: Sendable {
    /// metres east and south: the point of the sea under Typon
    public private(set) var at: (x: Double, z: Double) = (0, 0)
    private var heave: [Int: Double] = [:]
    public init() {}

    /// How many times her real speed the water moves past her: the replay's rate, at most seaPace; 0 paused.
    public static func pace(rate: Double) -> Double { min(seaPace, max(0, rate)) }

    /// Moves the pattern on by `seconds` of real time with Typon's velocity (m/s) at `pace`.
    public mutating func advance(velocity v: (east: Double, south: Double)?, seconds: Double, pace: Double) {
        guard let v else { return }
        at.x += v.east * seconds * pace; at.z += v.south * seconds * pace
    }

    /// Boat `k`'s heave, eased toward the sea's height `h` (metres): the faster the water goes past, the more
    /// (0.15 s at 1x, 0.9 s at 6x), so crossing the waves faster than life she rides through the chop. A first
    /// call, or seconds <= 0 (a seek), snaps to it.
    public mutating func heave(_ k: Int, toward h: Double, seconds: Double, pace: Double) -> Double {
        let v: Double
        if let p = heave[k], seconds > 0 { v = p + (h - p) * (1 - exp(-seconds / (0.15 * max(1, pace)))) } else { v = h }
        heave[k] = v
        return v
    }
}
