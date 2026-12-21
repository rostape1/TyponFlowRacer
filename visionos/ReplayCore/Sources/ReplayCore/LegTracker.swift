import Foundation

// Take Helm's laylines: which mark is next (LegTracker, from the course's legs in the order Typon rounded them),
// and the two laylines to it with the countdown onto the other tack's (laylineView, as laylines.js laylines()).
// docs/superpowers/specs/2026-12-21-laylines-design.md.

/// The next mark to sail to, moving on at each rounding: within 50 m of the mark, or past the line through it
/// square to the leg from the mark before (within 300 m of the mark along that line). For the first mark, the
/// "mark before" is where she was when you took the helm (from), so a wide rounding still counts.
public struct LegTracker: Sendable {
    public let legs: [Leg]
    public private(set) var index: Int
    private let start: (lat: Double, lon: Double)?
    /// legs: the course's, in order; after: the race time the session starts, so legs already rounded are skipped
    public init(legs: [Leg], after t: Double = -.infinity, from: (lat: Double, lon: Double)? = nil) {
        self.legs = legs; start = from
        index = legs.firstIndex { $0.t > t } ?? legs.count
    }
    public var next: Leg? { index < legs.count ? legs[index] : nil }

    /// Where she is now; true when that rounds the next mark.
    public mutating func update(lat: Double, lon: Double) -> Bool {
        guard let n = next else { return false }
        let c = cos(n.at[1] * .pi / 180)
        let x = (lon - n.at[0]) * 111_320 * c, y = (lat - n.at[1]) * 111_320
        var rounded = hypot(x, y) < 50
        let prev: (lon: Double, lat: Double)? = index > 0 ? (legs[index - 1].at[0], legs[index - 1].at[1]) : start.map { ($0.lon, $0.lat) }
        if !rounded, let p = prev {
            let px = (p.lon - n.at[0]) * 111_320 * c, py = (p.lat - n.at[1]) * 111_320, L = hypot(px, py)
            if L > 1 {
                let along = -(x * px + y * py) / L, across = abs(x * py - y * px) / L     // along: past the mark (+)
                rounded = along > 0 && across < 300
            }
        }
        if rounded { index += 1 }
        return rounded
    }
}

/// What the panel and the water show: the leg's mode, both laylines (nil on a reach), the countdown onto the
/// other tack's, and where the tide came from.
public struct LaylineView: Sendable {
    public let mode: LegMode
    public let port, stbd: Layline?
    public let countdown: Countdown
    public let source: String
}

/// Which half of the wind the mark is in: every leg in Take Helm is a beat or a run (the course's legs are
/// Typon's switches between upwind and downwind), so a beat stays a beat however far she has overstood it or
/// the tide has bent its laylines (legMode's narrow band made them vanish there).
public func legHalf(brgToMark: Double, twd: Double) -> LegMode {
    abs(wrap180(brgToMark - twd)) < 90 ? .up : .down
}

/// laylines.js laylines() and countdown() for her: the targets from the polar at this wind, the tide if given.
public func laylineView(boat: (lat: Double, lon: Double), cog: Double, sog: Double, hdg: Double, mark: (lat: Double, lon: Double),
                        wind: Wind, polar: Polar, current: (@Sendable (Double, Double, Double) -> (e: Double, n: Double)?)?,
                        t: Double, maxS: Double = 3600) -> LaylineView {
    let source = current == nil ? "no tide: straight lines" : "tide"
    let c = cos(mark.lat * .pi / 180), bx = (boat.lon - mark.lon) * 111_320 * c, by = (boat.lat - mark.lat) * 111_320
    let brg = (atan2(-bx, -by) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360), dist = hypot(bx, by)
    let up = polar.targets(tws: wind.tws, up: true), down = polar.targets(tws: wind.tws, up: false)
    let mode = legHalf(brgToMark: brg, twd: wind.twd)
    let none = Countdown(state: "none", s: nil, m: nil, text: "")
    guard mode != .reach else { return LaylineView(mode: mode, port: nil, stbd: nil, countdown: none, source: source) }
    let tg = mode == .up ? up : down, vmg = tg.speed * abs(cos(tg.twa * .pi / 180)) * 0.514444
    let tMark = t + min(maxS, vmg > 0 ? dist / vmg : maxS)
    let f: (Double, Double, Double) -> (e: Double, n: Double)? = { lat, lon, tt in current?(lat, lon, tt) }
    // each line reaches back to about the boat (1.5 times her distance from the mark, plus a minute), as laylines.js
    let lineS = min(maxS, 1.5 * dist / (tg.speed * 0.514444) + 60)
    let one = { (side: Int) in layline(mark: mark, twd: wind.twd, side: side, twa: tg.twa, speed: tg.speed, current: f, tMark: tMark, tNow: t, maxS: lineS) }
    let port = one(1), stbd = one(-1)
    let said = current != nil && (port.partial || stbd.partial) ? "tide missing on part of the line" : source
    let ib = (mode == .up ? wind.twd + 180 : wind.twd) * .pi / 180
    let inside = (lat: mark.lat + 100 * cos(ib) / 111_320, lon: mark.lon + 100 * sin(ib) / (111_320 * c))
    let side = wrap180(hdg - wind.twd) >= 0 ? 1 : -1                     // the tack she is on; the countdown is onto the other
    let cd = countdown(boat: boat, cog: cog, sog: sog, line: (side == 1 ? stbd : port).pts, inside: inside, kind: mode == .up ? "TACK" : "GYBE")
    return LaylineView(mode: mode, port: port, stbd: stbd, countdown: cd, source: said)
}
