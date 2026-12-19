import Foundation

/// Take Helm with your hands on the wheel (the headset's hand tracking): a closed hand on the rim holds it,
/// and the wheel follows the hands round the hub. Points are in the wheel's parent's frame (the boat's,
/// metres) less the hub, x starboard, y up, z aft along the wheel's axle.
public enum RimGrab {
    /// a hand this close to the rim (metres, in the wheel's plane) and the wheel's plane holds it
    public static let reach = 0.09, depth = 0.12
    /// the hand's angle round the hub (counter-clockwise seen from the helm, as WheelGrip), if it is on the rim
    public static func onRim(_ p: SIMD3<Double>, radius: Double) -> Double? {
        let r = (p.x * p.x + p.y * p.y).squareRoot()
        guard abs(r - radius) < reach, abs(p.z) < depth else { return nil }
        return atan2(p.y, p.x)
    }
    /// a fist: the fingertips curled in near the palm
    public static func closed(tips: [SIMD3<Double>], palm: SIMD3<Double>, within: Double = 0.07) -> Bool {
        !tips.isEmpty && tips.allSatisfy { simd_distance($0, palm) < within }
    }
    private static func simd_distance(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
        let d = a - b
        return (d * d).sum().squareRoot()
    }
}

/// One or both hands on the rim. Each hand's turn round the hub is followed as WheelGrip follows one (the
/// short way round each step); the wheel moves by the hands' mean turn. When a hand takes hold or lets go, the
/// grip starts again from where the wheel is, so nothing jumps.
public struct RimGrip: Sendable {
    private var start = 0.0
    private var hands: [Int: (last: Double, turned: Double)] = [:]
    public init() {}
    private static func short(_ d: Double) -> Double { atan2(sin(d), cos(d)) }
    /// hands: each hand on the rim (an id: 0 left, 1 right) and its angle; wheel: where the wheel is now.
    /// The wheel's new setting (−1...1), or nil with no hand on it.
    public mutating func update(hands now: [Int: Double], wheel: Double) -> Double? {
        guard !now.isEmpty else { hands = [:]; return nil }
        if Set(now.keys) != Set(hands.keys) {
            start = wheel
            hands = now.mapValues { (last: $0, turned: 0) }
            return wheel
        }
        for (id, a) in now { if let h = hands[id] { hands[id] = (a, h.turned + Self.short(a - h.last)) } }
        let mean = hands.values.map(\.turned).reduce(0, +) / Double(hands.count)
        return min(max(start - mean / .pi, -1), 1)
    }
}
