import Foundation

// Take Helm's laylines: the two laylines to it with the countdown onto the other tack's (laylineView, as laylines.js laylines()).
// docs/superpowers/specs/2026-12-21-laylines-design.md.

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
                        t: Double, maxS: Double = 3600, mode known: LegMode? = nil) -> LaylineView {
    let source = current == nil ? "no tide: straight lines" : "tide"
    let c = cos(mark.lat * .pi / 180), bx = (boat.lon - mark.lon) * 111_320 * c, by = (boat.lat - mark.lat) * 111_320
    let brg = (atan2(-bx, -by) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360), dist = hypot(bx, by)
    let up = polar.targets(tws: wind.tws, up: true), down = polar.targets(tws: wind.tws, up: false)
    let mode = known ?? legHalf(brgToMark: brg, twd: wind.twd)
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
