import Foundation

// Laylines to a mark, bent by the tide, and the countdown to the tack (or gybe) onto one: a line-for-line copy of
// static/js/laylines.js, held to it by LaylineTests (fixture from make_laylines_fixture.mjs, P20). Units as there:
// lat/lon degrees, TWD where the wind comes from, knots, current (e, n) knots, seconds. side = the sign of
// wrap180(hdg - twd), as Sailing.swift has it: +1 port tack (heading TWD + TWA), -1 starboard.

private let K = 0.514444, R = 111_320.0, DEG = Double.pi / 180

private func angDiff(_ a: Double, _ b: Double) -> Double { abs(wrapLL(a - b)) }
private func wrapLL(_ a: Double) -> Double {            // as the page's ((a % 360) + 540) % 360 - 180
    let m = (a.truncatingRemainder(dividingBy: 360) + 540).truncatingRemainder(dividingBy: 360)
    return m - 180
}

public enum LegMode: String, Sendable { case up, down, reach }

/// "up" when the mark lies within the beat (plus margin) of the wind, "down" within the run's, else "reach".
public func legMode(brgToMark: Double, twd: Double, beatTwa: Double, gybeTwa: Double, margin: Double = 10) -> LegMode {
    if angDiff(brgToMark, twd) < beatTwa + margin { return .up }
    if angDiff(brgToMark, twd + 180) < 180 - gybeTwa + margin { return .down }
    return .reach
}

/// One tack's layline, from the mark outward; partial when a step had no tide; blocked when it stops where the
/// tide carries her backwards against her heading (she cannot lay it there).
public struct Layline: Sendable {
    public let pts: [(lat: Double, lon: Double, t: Double)]
    public let partial: Bool
    public let blocked: Bool
}

public func layline(mark: (lat: Double, lon: Double), twd: Double, side: Int, twa: Double, speed: Double,
                    current: (Double, Double, Double) -> (e: Double, n: Double)?, tMark: Double, tNow: Double,
                    maxS: Double = 3600, stepS: Double = 10) -> Layline {
    let h = (twd + Double(side) * twa) * DEG
    let we = speed * K * sin(h), wn = speed * K * cos(h)
    var lat = mark.lat, lon = mark.lon, partial = false, blocked = false
    var pts: [(lat: Double, lon: Double, t: Double)] = [(lat, lon, tMark)]
    let n = stepS > 0 ? Int((maxS / stepS).rounded(.down)) : 0     // (JS treats 0 as 10; a 0 step never comes here)
    if n >= 1 {
        for k in 1...n {
            let tAt = max(tNow, tMark - Double(k) * stepS)
            let c = current(lat, lon, tAt)
            if c == nil { partial = true }
            let ge = we + (c.map { $0.e * K } ?? 0), gn = wn + (c.map { $0.n * K } ?? 0)
            if ge * we + gn * wn <= 0 { blocked = true; break }         // going backwards: no line past here
            lat -= gn * stepS / R
            lon -= ge * stepS / (R * cos(lat * DEG))
            pts.append((lat, lon, tAt))
        }
    }
    return Layline(pts: pts, partial: partial, blocked: blocked)
}

/// A distance for the panel: metres to the nearest 10 under 1000 m, else nautical miles to a tenth.
public func fmtDistLL(_ m: Double) -> String {
    m < 995 ? "\(Int((m / 10).rounded(.toNearestOrAwayFromZero)) * 10) m" : String(format: "%.1f nm", m / 1852)
}

/// m:ss
public func fmtLL(_ s: Double) -> String {
    let r = Int((s).rounded(.toNearestOrAwayFromZero)), m = r / 60, x = r - 60 * m
    return "\(m):\(x < 10 ? "0" : "")\(x)"
}

public struct Countdown: Sendable, Equatable {
    public let state: String          // "tack", "now", "over", "lay", "none"
    public let s: Double?
    public let m: Double?             // metres to the line (past it when over)
    public let text: String
}

private func local(_ o: (lat: Double, lon: Double), _ lat: Double, _ lon: Double) -> (Double, Double) {
    ((lon - o.lon) * R * cos(o.lat * DEG), (lat - o.lat) * R)
}

/// The countdown to the other tack's layline, as the page's countdown().
public func countdown(boat: (lat: Double, lon: Double), cog: Double, sog: Double, line: [(lat: Double, lon: Double, t: Double)],
                      inside: (lat: Double, lon: Double), kind: String = "TACK") -> Countdown {
    let v = sog * K
    let P = line.map { local(boat, $0.lat, $0.lon) }, I = local(boat, inside.lat, inside.lon)
    func cross(_ a: (Double, Double), _ c: (Double, Double), _ p: (Double, Double)) -> Double {
        (c.0 - a.0) * (p.1 - a.1) - (c.1 - a.1) * (p.0 - a.0)
    }
    var best = Double.infinity, sgn = 1.0, ref = 1.0
    if P.count >= 2 {
        for i in 0..<(P.count - 1) {
            let a = P[i], c = P[i + 1], dx = c.0 - a.0, dy = c.1 - a.1, L2 = dx * dx + dy * dy
            if !(L2 > 0) { continue }
            if ref == 1 && i == 0 { ref = cross(a, c, I) >= 0 ? 1 : -1 }
            let t = max(0, min(1, -(a.0 * dx + a.1 * dy) / L2)), ex = a.0 + t * dx, ey = a.1 + t * dy, d = hypot(ex, ey)
            if d < best { best = d; sgn = cross(a, c, (0, 0)) >= 0 ? 1 : -1 }
        }
    }
    if !best.isFinite { return Countdown(state: "none", s: nil, m: nil, text: "") }
    let d = best * sgn * ref
    if abs(d) <= 15 || (v > 0 && abs(d) / v <= 3) { return Countdown(state: "now", s: 0, m: abs(d), text: kind + " NOW") }
    if d < -15 {
        return v > 0.05 ? Countdown(state: "over", s: -d / v, m: -d, text: "OVERSTOOD +" + fmtLL(-d / v) + " · " + fmtDistLL(-d)) : Countdown(state: "over", s: nil, m: -d, text: "OVERSTOOD · " + fmtDistLL(-d))
    }
    let ux = sin(cog * DEG), uy = cos(cog * DEG)
    var hit = Double.infinity
    if P.count >= 2 {
        for i in 0..<(P.count - 1) {
            let a = P[i], c = P[i + 1], ex = c.0 - a.0, ey = c.1 - a.1, den = ux * ey - uy * ex
            if abs(den) < 1e-9 { continue }
            let t = (a.0 * ey - a.1 * ex) / den, u = (a.0 * uy - a.1 * ux) / den
            if t > 0 && u >= 0 && u <= 1 && t < hit { hit = t }
        }
    }
    if !(v > 0.05) { return Countdown(state: "none", s: nil, m: nil, text: "") }
    // her course passes within 50 m of the mark before any other crossing: she is on her own layline, fetching
    // it, not due to tack (the ray through the mark itself can slip between two pieces of the line)
    let tm = ux * P[0].0 + uy * P[0].1, off = abs(ux * P[0].1 - uy * P[0].0)
    if tm > 0 && off < 50 && !(hit < tm - 50) { return Countdown(state: "lay", s: tm / v, m: tm, text: "ON THE LAYLINE") }
    if !hit.isFinite { return Countdown(state: "none", s: nil, m: nil, text: "") }
    return Countdown(state: "tack", s: hit / v, m: hit, text: kind + " in " + fmtLL(hit / v) + " · " + fmtDistLL(hit))
}
