import Foundation

// Turns and tacks for the immersive view. The frames come every two seconds, so a tack is three or four of
// them: drawn straight between them, the bow swings in jerks. Here a smooth curve runs through the same
// frames, and the crew, the genoa sheets and the primary winch are worked out from the logged boom and jib.

extension Track {
    /// The boat at time t on a smooth curve (Catmull-Rom) through the frames: it passes through each logged
    /// frame, and its turn rate changes without a jerk at each. Falls back to state(at:) next to a gap.
    public func smoothState(at t: Double, t0: Double) -> Frame? {
        guard let (i, f) = slot(t, t0: t0), i + 1 < frames.count, let a = frames[i], let b = frames[i + 1] else { return state(at: t, t0: t0) }
        let p = (i > 0 ? frames[i - 1] : nil) ?? a, q = (i + 2 < frames.count ? frames[i + 2] : nil) ?? b
        func cr(_ p0: Double, _ p1: Double, _ p2: Double, _ p3: Double) -> Double {
            0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f)
        }
        func near(_ x: Double) -> Double { a.hdg + remainder(x - a.hdg, 360) }    // unwrapped about a's heading
        let h = cr(near(p.hdg), a.hdg, near(b.hdg), near(near(b.hdg) + remainder(q.hdg - b.hdg, 360)))
        return Frame(lat: cr(p.lat, a.lat, b.lat, q.lat), lon: cr(p.lon, a.lon, b.lon, q.lon), hdg: (h.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360),
                     heel: cr(p.heel, a.heel, b.heel, q.heel), boom: cr(p.boom, a.boom, b.boom, q.boom), jib: cr(p.jib, a.jib, b.jib, q.jib),
                     spin: a.interpolated(to: b, f).spin)
    }

    /// The boom's crossing (a tack or gybe) nearest t within `window` seconds: when, between frames, and the
    /// side it went to (+1 the boom to starboard).
    public func boomCross(near t: Double, t0: Double, window: Double = 8) -> (t: Double, side: Double)? {
        guard frames.count > 1 else { return nil }
        let lo = max(0, Int(((t - window - t0) / dt).rounded(.down))), hi = min(frames.count - 1, Int(((t + window - t0) / dt).rounded(.up)))
        guard lo < hi else { return nil }
        var best: (t: Double, side: Double)?
        for i in lo..<hi {
            guard let a = frames[i], let b = frames[i + 1], (a.boom < 0) != (b.boom < 0) else { continue }
            let tc = t0 + dt * (Double(i) + (a.boom == b.boom ? 0.5 : a.boom / (a.boom - b.boom)))
            if abs(tc - t) <= window, best == nil || abs(tc - t) < abs(best!.t - t) { best = (tc, b.boom < 0 ? -1 : 1) }
        }
        return best
    }
}

/// One of the crew going across in a tack: side +1 sits as built (to port, the boom to starboard), -1
/// mirrored, in between on the way; lift 0...1, up off the seat mid-way. delay: when this one goes, seconds
/// after the boom crosses (the trimmer for the new sheet goes first).
public func crewCrossing(at t: Double, boom: Double, cross: (t: Double, side: Double)?, delay: Double, seconds: Double = 2.4) -> (side: Double, lift: Double) {
    guard let c = cross else { return (boom < 0 ? -1 : 1, 0) }
    let x = min(max((t - c.t - delay) / seconds + 0.5, 0), 1), u = x * x * (3 - 2 * x)
    return (c.side * (2 * u - 1), sin(.pi * u))
}

/// The genoa sheets from the jib angle (degrees, + to starboard) and how fast it is changing (degrees a
/// second, + sheeting in): the working sheet's sag, metres (released and slack as the genoa crosses), and
/// whether its winch is being ground in.
public func sheeting(jib: Double, rate: Double) -> (sag: Double, grinding: Bool) {
    (max(0, 1 - abs(jib) / 12) * 0.5 + (rate < -1 ? 0.15 : 0), rate > 0.8)
}

extension Track {
    /// Every crossing of the boom (each tack and gybe), in Unix seconds: when to slow the replay down.
    public func boomCrossings(t0: Double) -> [Double] {
        guard frames.count > 1 else { return [] }
        return (0..<(frames.count - 1)).compactMap { i in
            guard let a = frames[i], let b = frames[i + 1], (a.boom < 0) != (b.boom < 0) else { return nil }
            return t0 + dt * (Double(i) + (a.boom == b.boom ? 0.5 : a.boom / (a.boom - b.boom)))
        }
    }
}

/// The boom as drawn: it follows the logged angle on a spring, so it swings across in a tack or gybe and
/// overshoots a little before the sheet stops it. In race seconds; a seek or a long step snaps it.
public struct BoomSpring: Sendable, Equatable {
    public private(set) var angle: Double?
    private var speed = 0.0
    public init() {}
    public mutating func follow(_ target: Double, raceSeconds dt: Double) -> Double {
        guard let a = angle, dt >= 0, dt < 4 else { angle = target; speed = 0; return target }
        let w = 5.0, zeta = 0.6                                    // rad/s and damping: about 10% overshoot
        var x = a, v = speed, left = dt
        while left > 0 {
            let h = min(left, 0.02)
            v += (-2 * zeta * w * v - w * w * (x - target)) * h
            x += v * h
            left -= h
        }
        angle = x; speed = v
        return x
    }
}
