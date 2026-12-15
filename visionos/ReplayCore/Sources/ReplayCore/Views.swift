import Foundation

// How the race is turned and placed in front of you, the instruments, and the small shapes drawn on the water:
// the numbers only, so they are tested here; the app turns them into RealityKit transforms and meshes.

/// Which way the board is turned.
public enum Heading: String, CaseIterable, Sendable {
    /// north away from you, as the chart is drawn
    case north
    /// the race's mean wind blowing from the far side: upwind legs sail away from you
    case windUp
    /// Typon's bow away from you, her heading eased so a tack turns the world over a couple of seconds
    case chase
}

/// The mean of angles in degrees, the short way round (the mean of 350 and 10 is 0); nil for none.
public func circularMean(_ degrees: [Double]) -> Double? {
    guard !degrees.isEmpty else { return nil }
    var s = 0.0, c = 0.0
    for d in degrees { s += sin(d * .pi / 180); c += cos(d * .pi / 180) }
    if s == 0 && c == 0 { return nil }
    let m = (atan2(s, c) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
    return m > 360 - 1e-9 ? 0 : m                       // a hair under 0 is 0, not 360
}

extension Track {
    /// The mean true wind direction over the track (Typon's carries the wind), degrees; nil without wind.
    public var meanWind: Double? { circularMean((wind ?? []).compactMap { $0?.twd }) }

    /// Speed over the ground at t, knots, from the frames either side (2 s apart for Typon).
    public func knots(at t: Double, t0: Double) -> Double? {
        guard let a = state(at: t - dt / 2, t0: t0), let b = state(at: t + dt / 2, t0: t0) else { return nil }
        let la = (a.lat + b.lat) / 2 * .pi / 180
        let m = hypot((b.lat - a.lat) * 111_320, (b.lon - a.lon) * 111_320 * cos(la))
        return m / dt / 0.514444
    }
}

/// Eases an angle (degrees) toward a target the short way round: most of the way in about `seconds` of real
/// time, so a tack in chase view turns the world smoothly rather than in a jump.
public struct AngleFilter: Sendable, Equatable {
    public private(set) var value: Double?
    public let seconds: Double
    public init(seconds: Double) { self.seconds = seconds }
    public mutating func move(toward target: Double, by dt: Double) {
        guard let v = value else { value = target; return }
        let k = 1 - exp(-max(dt, 0) * 3 / seconds)
        value = angLerp(v, target, k)
    }
    public mutating func snap(to target: Double) { value = target }
}

/// Where the board goes: the point `focus` (board metres, x east, z south) is drawn `zoom` times larger, turned
/// `turn` degrees about +y (counter-clockwise seen from above), and put at `anchor` (metres, in the view).
/// Returns the board root's translation; its rotation is `turn` and its scale `zoom`.
public func boardPlacement(focus: (x: Double, z: Double), zoom: Double, turn: Double, anchor: (x: Double, y: Double, z: Double))
    -> (x: Double, y: Double, z: Double) {
    let a = turn * .pi / 180, fx = -focus.x * zoom, fz = -focus.z * zoom
    // rotation about +y: x' = x cos a + z sin a, z' = -x sin a + z cos a
    return (anchor.x + fx * cos(a) + fz * sin(a), anchor.y, anchor.z - fx * sin(a) + fz * cos(a))
}

/// The turn (degrees about +y) that puts a compass direction straight away from you (toward -z): a boat on
/// that heading then sails away from you, and wind from it blows toward you.
public func turnToAway(_ compass: Double) -> Double { compass }

/// A flat arrow on the water pointing toward -z (north before the board turns), one unit long, its tail at the
/// origin's +z side: [x, z] points and triangles counter-clockwise seen from above.
public func arrowShape(width: Double = 0.18, head: Double = 0.35) -> (points: [[Double]], triangles: [UInt32]) {
    let h = width / 2, hw = width * 1.4
    let pts: [[Double]] = [[-h, 0.5], [h, 0.5], [h, -0.5 + head], [-h, -0.5 + head],   // shaft
                           [-hw, -0.5 + head], [hw, -0.5 + head], [0, -0.5]]          // head
    return (pts, [0, 1, 3, 3, 1, 2, 4, 5, 6])
}

/// A boat's pitch now, radians, as the 3D page's pitchAt (replay3d.html): two swells on real time `sec`, so it
/// reads the same at any playback speed, sized and timed from the logged pitch at race time t (rows: [t,
/// spread degrees, period s] every 30 s). The std of sin + 0.6 sin is 0.825 of its amplitude. Rivals ride the
/// same sea a little out of step (a later `sec`). nil without rows.
public func pitch(at t: Double, sec: Double, rows: [[Double]]?) -> Double? {
    guard let rows, let first = rows.first, first.count >= 3 else { return nil }
    let i = max(0, min(rows.count - 1, Int(((t - first[0]) / 30).rounded())))
    let r = rows[i]
    guard r.count >= 3, r[2] > 0 else { return nil }
    let w = 2 * .pi / r[2]
    return r[1] / 0.825 * (sin(w * sec) + 0.6 * sin(w / 1.37 * sec + 2.1)) * .pi / 180
}
