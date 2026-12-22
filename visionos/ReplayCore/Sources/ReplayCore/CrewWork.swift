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

    public func mixed(_ b: CrewPose, _ u: Double) -> CrewPose {
        func v(_ p: V3, _ q: V3) -> V3 { p + (q - p) * u }
        return CrewPose(hip: v(hip, b.hip), yaw: mix(yaw, b.yaw, u), lean: mix(lean, b.lean, u), twist: mix(twist, b.twist, u), look: mix(look, b.look, u), nod: mix(nod, b.nod, u),
                        hands: [v(hands[0], b.hands[0]), v(hands[1], b.hands[1])], feet: [v(feet[0], b.feet[0]), v(feet[1], b.feet[1])])
    }
    func mirrored(_ s: Double) -> CrewPose {
        if s > 0 { return self }
        func m(_ q: V3) -> V3 { V3(-q.x, q.y, q.z) }
        return CrewPose(hip: m(hip), yaw: -yaw, lean: lean, twist: -twist, look: -look, nod: nod, hands: [m(hands[1]), m(hands[0])], feet: [m(feet[1]), m(feet[0])])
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
        arms = [-1.0, 1].enumerated().map { k, s in Self.bend(r * (s * 0.2) + u * 0.5, q.hands[k] - q.hip, Self.arm, V3(0, -1, 0) + r * (s * 0.7) + b * 0.3) }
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

    /// The helm, the forward and the aft trimmer x seconds after the boom crosses (nil: none near), side the windward side then.
    public static func crew(x: Double?, side: Double, kite: Bool, clock: Double, wheel: Double, anchors: [String: V3]) -> [CrewPose] {
        jobs(x, side, kite).enumerated().map { i, turn in
            let who = Who(rawValue: i)!
            func one(_ j: (Job, Double)) -> CrewPose { pose(j.0, who, anchors, clock, j.1 * wheel).mirrored(j.1) }
            if turn.u >= 1 { return one(turn.to) }
            if turn.u <= 0 { return one(turn.from) }
            let A = one(turn.from), B = one(turn.to), u = turn.u
            var p = A.mixed(B, u)
            let far = ((A.hip.x - B.hip.x) * (A.hip.x - B.hip.x) + (A.hip.z - B.hip.z) * (A.hip.z - B.hip.z)).squareRoot(), go = sin(.pi * u) * min(1, far)
            if far > 0.25 {
                p.hip.y += (who == .helm ? 0 : 0.18) * go; p.lean += (who == .helm ? 0.05 : 0.45) * go
                if who != .helm { for k in 0..<2 { p.hands[k] += V3(-0.16 * go * sin(p.yaw), 0, -0.16 * go * cos(p.yaw)) } }   // clear of the body
                for k in 0..<2 { p.feet[k].y += 0.14 * go * max(0, sin(u * 6 * .pi + Double(k) * .pi)) }
            }
            return p
        }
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

extension Track {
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
