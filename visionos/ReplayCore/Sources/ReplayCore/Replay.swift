import Foundation

/// a - b's wrap into [-180, 180)
public func wrap180(_ a: Double) -> Double {
    var x = (a + 180).truncatingRemainder(dividingBy: 360)
    if x < 0 { x += 360 }
    return x - 180
}

/// From a toward b the short way round, f of the way (sailboat3d.js angLerp).
public func angLerp(_ a: Double, _ b: Double, _ f: Double) -> Double {
    var r = (a + wrap180(b - a) * f).truncatingRemainder(dividingBy: 360)
    if r < 0 { r += 360 }
    return r
}

func lerp(_ a: Double, _ b: Double, _ f: Double) -> Double { a + (b - a) * f }

extension Frame {
    /// Part way to b, as sailboat3d.js stateAt: angles the short way round; the kite eased only while it
    /// stays on one side, else the nearer frame's.
    public func interpolated(to b: Frame, _ f: Double) -> Frame {
        let spin: Double?
        if let s0 = self.spin, let s1 = b.spin, (s0 < 0) == (s1 < 0) { spin = lerp(s0, s1, f) } else { spin = f < 0.5 ? self.spin : b.spin }
        return Frame(lat: lerp(lat, b.lat, f), lon: lerp(lon, b.lon, f), hdg: angLerp(hdg, b.hdg, f), heel: lerp(heel, b.heel, f),
                     boom: lerp(boom, b.boom, f), jib: lerp(jib, b.jib, f), spin: spin)
    }
}

extension Track {
    /// Where the frames either side of t fall: (index, fraction), or nil outside the track.
    func slot(_ t: Double, t0: Double) -> (Int, Double)? {
        guard !frames.isEmpty else { return nil }
        let u = (t - t0) / dt
        guard u >= 0, u <= Double(frames.count - 1) else { return nil }
        let i = min(Int(u), max(0, frames.count - 2))
        return (i, frames.count > 1 ? u - Double(i) : 0)
    }

    /// The boat at time t (Unix seconds), nil when it is not on the water. Across a missing frame it holds
    /// the frame on its own side of the half-way point, then disappears.
    public func state(at t: Double, t0: Double) -> Frame? {
        guard let (i, f) = slot(t, t0: t0) else { return nil }
        let a = frames[i], b = frames[min(i + 1, frames.count - 1)]
        switch (a, b) {
        case let (a?, b?): return a.interpolated(to: b, f)
        case let (a?, nil): return f < 0.5 ? a : nil
        case let (nil, b?): return f >= 0.5 ? b : nil
        default: return nil
        }
    }

    /// The true wind at time t, where the track carries it.
    public func wind(at t: Double, t0: Double) -> Wind? {
        guard let wind, let (i, f) = slot(t, t0: t0), i + 1 < wind.count || f == 0 else { return nil }
        guard let a = wind[i] else { return nil }
        guard i + 1 < wind.count, let b = wind[i + 1] else { return a }
        return Wind(twd: angLerp(a.twd, b.twd, f), tws: lerp(a.tws, b.tws, f), pct: a.pct.flatMap { p in b.pct.map { lerp(p, $0, f) } } ?? a.pct)
    }
}

/// Spherical Mercator, 0...1 across the world: x east, y south (make_ar.py merc).
public func merc(lat: Double, lon: Double) -> (x: Double, y: Double) {
    let r = lat * .pi / 180
    return ((lon + 180) / 360, (1 - log(tan(r) + 1 / cos(r)) / .pi) / 2)
}

extension Board {
    /// Where a place is on the board: x east and z south of its centre, metres.
    public func point(lat: Double, lon: Double) -> (x: Double, z: Double) {
        let m = merc(lat: lat, lon: lon)
        return ((m.x - cx) * scale, (m.y - cy) * scale)
    }
}

/// A flat ribbon along a line on the board (x east, z south), width wide: two points a side per point of the
/// line, offset along the line's normal there (the mean of the two neighbouring stretches), and two triangles
/// a stretch, facing up. Positions are [x, z] pairs; y is the caller's.
public func ribbon(_ line: [(x: Double, z: Double)], width: Double) -> (points: [[Double]], triangles: [UInt32]) {
    guard line.count >= 2 else { return ([], []) }
    var pts: [[Double]] = [], tri: [UInt32] = []
    for i in line.indices {
        let a = line[max(i - 1, 0)], b = line[min(i + 1, line.count - 1)]
        var dx = b.x - a.x, dz = b.z - a.z
        let l = hypot(dx, dz)
        if l > 0 { dx /= l; dz /= l } else { dx = 1; dz = 0 }
        let h = width / 2, p = line[i]
        pts.append([p.x - dz * h, p.z + dx * h])           // left of the way it goes
        pts.append([p.x + dz * h, p.z - dx * h])           // right
        if i > 0 {
            let k = UInt32(2 * i)
            tri += [k - 2, k, k - 1, k - 1, k, k + 1]          // counter-clockwise seen from above
        }
    }
    return (pts, tri)
}
