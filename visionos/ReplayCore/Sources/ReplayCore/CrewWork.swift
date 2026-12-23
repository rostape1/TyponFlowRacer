import Foundation

// How Typon's crew move: the 3D page's crew.js, rule for rule (P20; held to it by CrewWorkTests on
// make_crew_fixture.mjs's numbers). Change it there first. The boat's frame, metres: x starboard, y up, z aft.
// A pose is written for the port side and mirrored; side +1 = the windward side is port.

public typealias V3 = SIMD3<Double>
private func smooth(_ a: Double, _ b: Double, _ x: Double) -> Double { let t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
private func mix(_ a: Double, _ b: Double, _ u: Double) -> Double { a + (b - a) * u }
private func dot(_ a: V3, _ b: V3) -> Double { (a * b).sum() }
private func len(_ a: V3) -> Double { dot(a, a).squareRoot() }
private func unit(_ a: V3) -> V3 { let l = len(a); return l > 0 ? a / l : a }
private func cross(_ a: V3, _ b: V3) -> V3 { V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x) }

public struct CrewPose: Sendable, Equatable {
    public var hip: V3, yaw: Double, lean: Double, twist: Double, look: Double, nod: Double
    public var hands: [V3], feet: [V3]                             // left first
    public var elbows = 0.7                                         // how far out they bend

    public func mixed(_ b: CrewPose, _ u: Double) -> CrewPose {
        func v(_ p: V3, _ q: V3) -> V3 { p + (q - p) * u }
        return CrewPose(hip: v(hip, b.hip), yaw: mix(yaw, b.yaw, u), lean: mix(lean, b.lean, u), twist: mix(twist, b.twist, u), look: mix(look, b.look, u), nod: mix(nod, b.nod, u),
                        hands: [v(hands[0], b.hands[0]), v(hands[1], b.hands[1])], feet: [v(feet[0], b.feet[0]), v(feet[1], b.feet[1])], elbows: mix(elbows, b.elbows, u))
    }
    func mirrored(_ s: Double) -> CrewPose {
        if s > 0 { return self }
        func m(_ q: V3) -> V3 { V3(-q.x, q.y, q.z) }
        return CrewPose(hip: m(hip), yaw: -yaw, lean: lean, twist: -twist, look: -look, nod: nod, hands: [m(hands[1]), m(hands[0])], feet: [m(feet[1]), m(feet[0])], elbows: elbows)
    }
}

/// A pose as a figure, from its hip: the torso's axes, the head's pitch and yaw on it, each limb's root, joint, end.
public struct CrewFigure: Sendable {
    public let right: V3, up: V3, back: V3, pitch: Double, look: Double, arms: [[V3]], legs: [[V3]]
    static let arm = 0.31, leg = 0.45

    public init(_ q: CrewPose, heel: Double = 0) {
        let h = heel * .pi / 180 * 0.6, f = V3(-sin(q.yaw), 0, -cos(q.yaw)), u = unit(V3(-sin(h), cos(h), 0) + f * tan(q.lean))
        let b = unit(cross(V3(cos(q.yaw - q.twist), 0, -sin(q.yaw - q.twist)), u)), r = cross(u, b)
        right = r; up = u; back = b; pitch = -q.nod - q.lean * 0.7; look = q.look
        arms = [-1.0, 1].enumerated().map { k, s in Self.bend(r * (s * 0.2) + u * 0.5, q.hands[k] - q.hip, Self.arm, V3(0, -1, 0) + r * (s * q.elbows) + b * 0.3) }
        legs = [-1.0, 1].enumerated().map { k, s in Self.bend(V3(cos(q.yaw), 0, -sin(q.yaw)) * (s * 0.1), q.feet[k] - q.hip, Self.leg, f + V3(0, 0.4, 0)) }
    }
    private static func bend(_ a: V3, _ b: V3, _ L: Double, _ pole: V3) -> [V3] {
        let d = b - a, l = min(len(d), 1.98 * L), dir = unit(d), side = unit(pole - dir * dot(pole, dir))
        return [a, a + dir * (l / 2) + side * (L * L - l * l / 4).squareRoot(), a + dir * l]
    }
}

/// Typon's boom crossing: when, the new side (the boom's sign), and whether the kite is up.
public struct Crossing: Sendable, Equatable {
    public let t: Double, side: Double, kite: Bool
    public init(t: Double, side: Double, kite: Bool) { self.t = t; self.side = side; self.kite = kite }
}

public enum CrewWork {
    public static let from = -8.0, to = 18.0, pulls = 1.0, grind = 7.0
    static let go = (-7.0, -5.0), cast = (-1.5, 1.0), casterUp = (1.5, 4.0)
    static let ready = (-3.0, -1.0), tail = (0.0, 8.0), grindTo = 14.0, tailerUp = (14.0, 17.0), helmGo = (-0.8, 1.6)

    enum Job { case helm, seat, kite, stand, cast, tail, grind }
    enum Who: Int { case helm, fwd, aft }
    private typealias Turn = (from: (Job, Double), to: (Job, Double), u: Double)

    private static func jobs(_ x: Double?, _ side: Double, _ kite: Bool) -> [Turn] {
        let old = -side, w: Job = kite ? .kite : .seat
        guard let x, x <= to, x >= from else {
            let s = x.map { $0 < from } == true ? old : side
            return [((.helm, s), (.helm, s), 1), ((.seat, s), (.seat, s), 1), ((w, s), (w, s), 1)]
        }
        let helm: Turn = ((.helm, old), (.helm, side), smooth(helmGo.0, helmGo.1, x))
        if kite { return [helm, ((.seat, old), (.seat, side), smooth(-1.5, 1.5, x)), ((.kite, old), (.kite, side), smooth(-0.5, 2.5, x))] }
        let fwd: Turn = x < cast.0 ? ((.seat, old), (.stand, side), smooth(go.0, go.1, x))
            : x < casterUp.0 ? ((.stand, side), (.cast, side), smooth(cast.0, cast.0 + 0.4, x)) : ((.cast, side), (.seat, side), smooth(casterUp.0, casterUp.1, x))
        let aft: Turn = x < tail.0 ? ((.seat, old), (.stand, old), smooth(ready.0, ready.1, x))
            : x < tail.1 ? ((.stand, old), (.tail, old), smooth(tail.0, tail.0 + 0.5, x))
            : x < grindTo ? ((.tail, old), (.grind, old), smooth(tail.1, tail.1 + 0.7, x)) : ((.grind, old), (.seat, side), smooth(tailerUp.0, tailerUp.1, x))
        return [helm, fwd, aft]
    }

    /// The winch handle: its length, its grip's height over the winch's anchor, how it lies when nobody winds.
    public static let handleArm = 0.21, handleUp = 0.17, handlePark = 0.6
    /// The handle in a primary winch: the winch's side (+1 port) and the way its arm points (from starboard toward
    /// aft, radians); nil out of it, from casting the old sheet off to winding the new one.
    public static func handle(x: Double?, side: Double, kite: Bool, clock: Double) -> (side: Double, angle: Double)? {
        func at(_ s: Double, _ a: Double) -> (side: Double, angle: Double) { (s, s > 0 ? a : .pi - a) }
        let lies = .pi - handlePark
        guard let x, !kite else { return at((x ?? 0) >= 0 ? -side : side, lies) }
        if x < cast.0 { return at(side, lies) }
        return x < tail.1 ? nil : at(-side, x < grindTo ? clock * grind : lies)
    }

    /// The tailer is winding the sheet in (the winch handle turns, and is heard).
    public static func winding(_ x: Double?, kite: Bool) -> Bool { x.map { !kite && $0 >= tail.1 && $0 < grindTo } ?? false }

    private static func pull(_ ph: Double) -> Double {
        let q = ph - ph.rounded(.down)
        return q < 0.62 ? smooth(0, 0.62, q) : 1 - smooth(0.62, 1, q)
    }

    private static func pose(_ job: Job, _ who: Who, _ a: [String: V3], _ clock: Double, _ wheel: Double) -> CrewPose {
        let ph = [0, 1.7, 4.1][who.rawValue], sway = sin(clock * 0.9 + ph), glance = sin(clock * 0.31 + ph) * sin(clock * 0.17 + 2 * ph)
        if job == .helm {
            let hub = a["wheel_hub"]!, p = a["crew_helm"]!, G = 0.38
            let m = (wheel / G + 1).truncatingRemainder(dividingBy: 2), g = (m + 2).truncatingRemainder(dividingBy: 2) - 1
            let held = abs(wheel) < G ? wheel : G * (g < 0.7 ? g * 1.21 - 0.15 : 0.7 - (g - 0.7) * 5.7)
            func rim(_ th: Double) -> V3 { V3(hub.x - 0.6 * sin(th), hub.y + 0.6 * cos(th), hub.z + 0.02) }
            return CrewPose(hip: V3(p.x + 0.12 + 0.015 * sway, p.y + 0.83, p.z + 0.06), yaw: -0.12, lean: 0.22, twist: -0.12 * wheel, look: 0.1 + 0.55 * glance, nod: 0.08 * sway - 0.05,
                            hands: [rim(0.86 + held), rim(0.05 + held)], feet: [V3(p.x - 0.12, p.y, p.z + 0.1), V3(p.x + 0.24, p.y, p.z + 0.02)])
        }
        let bridge = a["traveller_port"]!.y - 0.14                  // the bridge deck's teak, under the traveller
        if job == .seat || job == .kite {
            let seat = a[who == .fwd ? "crew_trim_fwd" : "crew_trim_aft"]!
            let kite = job == .kite, yaw = kite ? -0.75 : -.pi / 2 + 0.3
            func at(_ side: Double, _ y: Double, _ ahead: Double) -> V3 { V3(seat.x + cos(yaw) * side - sin(yaw) * ahead, seat.y + y, seat.z - sin(yaw) * side - cos(yaw) * ahead) }
            let ease = 0.5 + 0.5 * sin(clock * 0.8), tug = smooth(0.6, 1, sin(clock * 0.53)) * pull(clock * 0.9), sole = who == .fwd ? bridge - seat.y : -0.36
            return CrewPose(hip: at(0, 0.09, 0), yaw: yaw, lean: (kite ? -0.08 : 0.12) + 0.03 * sway, twist: 0.05 * sway, look: kite ? 0.15 * glance : 0.45 + 0.6 * glance, nod: kite ? -0.42 : 0.05 * sway,
                            hands: kite ? [at(-0.16, 0.3 + 0.03 * ease, 0.3 - 0.1 * tug), at(0.2, 0.26, 0.42 - 0.22 * tug)] : [at(-0.13, 0.2, 0.38), at(0.13, 0.2, 0.38)],
                            feet: [at(-0.13, sole, 0.46), at(0.13, sole, 0.5)])
        }
        let w = a["primary_winch_port"]!, hip = V3(w.x + 0.43, bridge + 0.55, w.z + 0.4), top = w.y + 0.1
        var b = CrewPose(hip: hip, yaw: 0.83, lean: 0.55, twist: 0, look: 0, nod: 0.15, hands: [V3(w.x + 0.02, top, w.z + 0.2), V3(w.x + 0.2, top, w.z + 0.06)],
                         feet: [V3(w.x + 0.3, bridge, w.z + 0.58), V3(w.x + 0.44, bridge, w.z + 0.1)])
        switch job {
        case .stand: b.nod = 0; b.lean = 0.4
        case .cast: let q = -clock * 9; b.hands[1] = V3(w.x + 0.16 * cos(q), top + 0.08, w.z + 0.16 * sin(q))
        case .grind:
            let q = clock * grind, h = V3(w.x + handleArm * cos(q), w.y + handleUp, w.z + handleArm * sin(q))
            b.hip = V3(hip.x + 0.05 * cos(q), hip.y, hip.z + 0.05 * sin(q)); b.lean = 0.6 - 0.12 * sin(q + 0.75); b.twist = 0.2 * cos(q)
            b.hands = [h + V3(-0.05, 0, 0.04), h + V3(0.05, 0, -0.04)]
        default:                                                    // tailing, hand over hand, the pull ending in front of the body
            let out = V3(w.x + 0.16, top + 0.04, w.z + 0.14), fx = -sin(b.yaw), fz = -cos(b.yaw), inn = V3(hip.x + 0.4 * fx, hip.y + 0.2, hip.z + 0.4 * fz)
            let l = pull(clock * pulls / 2), r = pull(clock * pulls / 2 + 0.5)
            func hand(_ u: Double, _ s: Double) -> V3 { let w = s * (0.04 + 0.08 * u); return out + (inn - out) * u + V3(-w * fz, 0.12 * sin(.pi * u), w * fx) }
            b.lean = 0.34 + 0.2 * (1 - max(l, r)); b.twist = 0.4 * (r - l); b.hands = [hand(l, -1), hand(r, 1)]
        }
        return b
    }

    /// The two for the kite, each on the rail and at work, for the port side: the trimmer (0) stands on the windward side
    /// deck, eyes on the luff, sheet in hand; the other (1) is at the windward aft winch, on the guy that holds the
    /// pole, and gets there along the side deck (way).
    private static func kitePose(_ who: Int, _ a: [String: V3], _ clock: Double) -> (rail: CrewPose, way: CrewPose?, work: CrewPose) {
        func at(_ o: V3, _ yaw: Double) -> (Double, Double, Double) -> V3 { { side, y, ahead in V3(o.x + cos(yaw) * side - sin(yaw) * ahead, o.y + y, o.z - sin(yaw) * side - cos(yaw) * ahead) } }
        let trim = who == 0, ph = trim ? 2.6 : 5.2, sway = sin(clock * 0.9 + ph), glance = sin(clock * 0.31 + ph) * sin(clock * 0.17 + 2 * ph)
        let r = at(a[trim ? "kite_rail_trim" : "kite_rail_guy"]!, .pi / 2)
        let rail = CrewPose(hip: r(0, 0.09, 0), yaw: .pi / 2, lean: 0.03 * sway, twist: 0.05 * sway, look: 0.7 * glance - 0.3, nod: 0.05 * sway,
                            hands: [r(-0.1, 0.22, 0.27), r(0.1, 0.22, 0.27)], feet: [r(-0.1, -0.25, 0.74), r(0.1, -0.25, 0.76)], elbows: 0)
        let ease = 0.5 + 0.5 * sin(clock * 0.8), tug = smooth(0.6, 1, sin(clock * 0.53)) * pull(clock * 0.9)
        if trim {
            let w = at(a["kite_deck_trim"]!, -0.3)
            return (rail, nil, CrewPose(hip: w(0, 0.82, 0), yaw: -0.3, lean: -0.05 + 0.03 * sway, twist: -0.12 - 0.1 * tug, look: 0.35 + 0.1 * glance, nod: -0.5,
                                        hands: [w(0.16, 1.14 + 0.04 * ease, 0.36 - 0.08 * tug), w(0.32, 1.02, 0.34 - 0.22 * tug)], feet: [w(-0.15, 0, 0.1), w(0.15, 0, -0.08)]))
        }
        let win = a["kite_winch_port"]!, w = at(V3(win.x + 0.5, a["kite_floor"]!.y, win.z + 0.34), 0.83), take = 1 - ease
        let aft = Double.pi * 0.9, d = at(a["kite_way_guy"]!, aft)
        let way = CrewPose(hip: d(0, 0.76, 0), yaw: aft, lean: 0.4, twist: 0, look: 0, nod: 0, hands: [d(-0.2, 0.9, 0.36), d(0.2, 0.9, 0.36)], feet: [d(-0.12, 0, 0.05), d(0.12, 0, -0.05)])
        return (rail, way, CrewPose(hip: w(0, 0.76, 0), yaw: 0.83, lean: 0.42 + 0.03 * sway, twist: 0.12 * (take - 0.5), look: -0.35 + 0.3 * glance, nod: -0.05,
                                    hands: [V3(win.x + 0.04, win.y + 0.1, win.z + 0.17), w(0.14, 0.98 + 0.06 * take, 0.44 - 0.12 * take)], feet: [w(-0.16, 0, 0.14), w(0.16, 0, -0.04)]))
    }

    /// From pose A to B, u of the way: up off the seat, crouched under the boom, stepping.
    private static func move(_ A: CrewPose, _ B: CrewPose, _ u: Double, _ rise: Double, _ crouch: Double, hold: Bool = false) -> CrewPose {
        if u >= 1 { return B }
        if u <= 0 { return A }
        var p = A.mixed(B, u)
        let far = ((A.hip.x - B.hip.x) * (A.hip.x - B.hip.x) + (A.hip.z - B.hip.z) * (A.hip.z - B.hip.z)).squareRoot(), go = sin(.pi * u) * min(1, far)
        if far > 0.25 {
            p.hip.y += rise * go; p.lean += crouch * go
            if !hold { for k in 0..<2 { p.hands[k] += V3(-0.16 * go * sin(p.yaw), (rise - 0.18) * go, -0.16 * go * cos(p.yaw)) } }   // clear of the body
            for k in 0..<2 { p.feet[k].y += (rise - 0.18) * go + 0.14 * go * max(0, sin(u * 6 * .pi + Double(k) * .pi)) }
        }
        return p
    }

    /// The anchors the kite's two need (models.json from before them has none: then the crew are three).
    public static let kiteAnchors = ["kite_winch_port", "kite_floor", "kite_deck_trim", "kite_rail_trim", "kite_rail_guy", "kite_way_guy"]

    /// The helm, the forward and the aft trimmer x seconds after the boom crosses (nil: none near), side the windward
    /// side then; with the kite's anchors also its trimmer and the one on the guy, `up` of the way (KiteLog) from the
    /// rail to their work, and the aft trimmer is then free of the kite's sheet.
    public static func crew(x: Double?, side: Double, kite: Bool, clock: Double, wheel: Double, up: Double? = nil, anchors: [String: V3]) -> [CrewPose] {
        let five = kiteAnchors.allSatisfy { anchors[$0] != nil }, up = up ?? (kite ? 1 : 0)
        var out = jobs(x, side, kite).enumerated().map { i, turn -> CrewPose in
            let who = Who(rawValue: i)!
            func one(_ j: (Job, Double)) -> CrewPose { pose(five && j.0 == .kite ? .seat : j.0, who, anchors, clock, j.1 * wheel).mirrored(j.1) }
            return who == .helm ? move(one(turn.from), one(turn.to), turn.u, 0, 0.05, hold: true) : move(one(turn.from), one(turn.to), turn.u, 0.18, 0.45)
        }
        guard five else { return out }
        for (who, a, b) in [(0, -1.0, 3.0), (1, -0.4, 3.6)] {            // across as the boom goes, over the coach roof
            let p = kitePose(who, anchors, clock), u = x.map { $0 > to ? 1 : smooth(a, b, $0) } ?? 1
            func here(_ s: Double) -> CrewPose {
                guard let way = p.way else { return move(p.rail.mirrored(s), p.work.mirrored(s), up, 0.25, 0.2) }
                return up < 0.65 ? move(p.rail.mirrored(s), way.mirrored(s), smooth(0, 0.65, up), 0.25, 0.2) : move(way.mirrored(s), p.work.mirrored(s), smooth(0.65, 1, up), 0.3, 0.2)
            }
            out.append(u >= 1 ? here(side) : move(here(-side), here(side), u, 0.6, 0.8))
        }
        return out
    }

    /// The rope from a winch to the hands on it: the near hand, then the far; nil while they have it not in hand
    /// (the page's kiteLines, sailboat3d.js). guy: the one at the winch, else the trimmer, who takes it once standing.
    public static func tail(winch: V3, _ p: CrewPose, guy: Bool) -> [V3]? {
        let near = p.hands.map { ($0.x - winch.x) * ($0.x - winch.x) + ($0.z - winch.z) * ($0.z - winch.z) }
        guard guy ? near.min()! < 0.64 && abs(p.hip.x) < 1 : p.nod < -0.35 else { return nil }
        return near[0] < near[1] ? [winch, p.hands[0], p.hands[1]] : [winch, p.hands[1], p.hands[0]]
    }

    public static func stretch(_ rate: Double) -> Double { max(1, min(3, rate / 10)) }
    /// Where race time t is in a tack; two close together share the time between them.
    public static func moment(_ t: Double, _ C: [Crossing], stretch k: Double = 1) -> (x: Double, side: Double, kite: Bool)? {
        for i in C.indices.reversed() {
            let c = C[i], whole = to - from, q = min(k, i > 0 ? (c.t - C[i - 1].t) / whole : k, i + 1 < C.count ? (C[i + 1].t - c.t) / whole : k), x = (t - c.t) / q
            if x >= from { return x <= to ? (x, c.side, c.kite) : nil }
        }
        return nil
    }
    /// At the helm nobody knows of your tack before it happens: the crew start as the boom crosses and hurry to catch up.
    public static func lateStart(_ s: Double) -> Double { min(s, go.0 + 2.5 * s) }
    public static func wheel(rate: Double, clock: Double) -> Double { -max(-2.4, min(2.4, rate * 0.16)) + 0.09 * sin(clock * 0.7) + 0.05 * sin(clock * 1.63 + 1) }
}

/// When the kite has been up, for how far its two are to their places (the page's kiteStation): 0 on the rail .. 1 at
/// work, k * 6 s after it goes up, and back.
public struct KiteLog: Sendable {
    private var at: [(t: Double, up: Bool)] = []
    public init() {}
    public init(_ samples: [(t: Double, up: Bool)]) { at = samples }
    /// As you sail her: each moment's kite, in order. The first counts as from long before; back in time starts again.
    public mutating func add(_ t: Double, up: Bool) {
        if let last = at.last, t < last.t { at = [] }
        if at.last?.up != up { at.append((at.isEmpty ? -1e12 : t, up)) }
    }
    public func station(_ t: Double, stretch k: Double = 1) -> Double {
        let T = 6 * k; var up = 0.0, end = t
        for s in at.reversed() where s.t <= t {
            if end <= t - T { break }
            if s.up { up += end - max(s.t, t - T) }
            end = s.t
        }
        return smooth(0, 1, up / T)
    }
}

extension Track {
    /// The kite in the log round time t, for KiteLog.station.
    public func kite(near t: Double, t0: Double, stretch k: Double = 1) -> KiteLog {
        let hi = min(frames.count - 1, Int(((t - t0) / dt).rounded(.down))), lo = max(0, hi - Int(6 * k / dt) - 2)
        guard hi >= lo else { return KiteLog() }
        return KiteLog((lo...hi).compactMap { i in frames[i].map { (t0 + dt * Double(i), $0.spin != nil) } })
    }
    /// Every crossing of the boom with its new side, for CrewWork.moment.
    public func crossings(t0: Double) -> [Crossing] {
        guard frames.count > 1 else { return [] }
        return (0..<(frames.count - 1)).compactMap { i in
            guard let a = frames[i], let b = frames[i + 1], (a.boom < 0) != (b.boom < 0) else { return nil }
            return Crossing(t: t0 + dt * (Double(i) + (a.boom == b.boom ? 0.5 : a.boom / (a.boom - b.boom))), side: b.boom < 0 ? -1 : 1, kite: b.spin != nil)
        }
    }
}

/// Typon's crew in pieces (models.json, from tools/export_ar.mjs crewRigOf): each about its own joint, a limb's half
/// 1 m long about its middle.
public struct CrewRig: Codable, Sendable {
    public struct Mesh: Codable, Sendable { public let color: String, finish: String, pos: [Float], nrm: [Float], idx: [UInt32] }
    public let anchors: [String: [Double]], headY: Double, torsos: [[Mesh]]
    public let head: [Mesh], arm: [Mesh], forearm: [Mesh], thigh: [Mesh], shin: [Mesh], elbow: [Mesh], knee: [Mesh], shoulder: [Mesh], glove: [Mesh], boot: [Mesh]
    /// the anchors as points; nil if one CrewWork needs is missing
    public var points: [String: V3]? {
        let p = anchors.compactMapValues { $0.count == 3 ? V3($0[0], $0[1], $0[2]) : nil }
        return ["wheel_hub", "crew_helm", "crew_trim_fwd", "crew_trim_aft", "primary_winch_port", "traveller_port"].allSatisfy { p[$0] != nil } && torsos.count == 3 ? p : nil
    }
}
