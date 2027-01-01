import Foundation

// The Helm tab's instruction (static/js/helm-logic.js decide and bannerHold), for Take Helm's SailGuide. Held to the original by HelmRulesTests (Fixtures/helm.json, P20);
// change a rule there, regenerate the fixture with make_helm_fixture.mjs, and copy it here. The inputs are the
// sailing model's own numbers: it has no instrument errors, so none of the Helm tab's corrections apply.

/// The Helm tab's constants used here (helm-logic.js C).
public enum HelmC {
    public static let FLOOR = 0.3, GROOVE_UP = 1.5, WIDE_UP = 3.0, HOT_DOWN = 2.0, TACK_S = 60.0
    public static let SMOOTH_S = 5.0, VMG_S = 15.0, HOLD_S = 3.0, TACK_HOLD_S = 10.0
    public static let MODE_DOWN = 100.0, MODE_UP = 80.0, REACH_IN = 25.0, REACH_OUT = 20.0, MIN_TWS = 4.0
}

/// One instruction: its key, banner text, kind (groove, build, spend) and which way to steer (0 none).
public struct Advice: Equatable, Sendable {
    public let key, main, kind: String
    public let steer: Int
    public init(key: String, main: String, kind: String, steer: Int) { self.key = key; self.main = main; self.kind = kind; self.steer = steer }
}

/// The instruction (helm-logic.js decide). dA: |AWA| − target AWA (+ low upwind, deep downwind); dS: speed −
/// target speed, knots.
public func decide(up: Bool, reach: Bool, dA: Double, dS: Double, vmgPct: Double, sinceTack: Double) -> Advice {
    let C = HelmC.self
    if reach { return dS < -C.FLOOR ? Advice(key: "reach-slow", main: "REACH", kind: "build", steer: 0) : Advice(key: "reach", main: "REACH", kind: "groove", steer: 0) }
    if up {
        if dS < -C.FLOOR {
            if sinceTack < C.TACK_S { return Advice(key: "bearoff-accel", main: "BEAR OFF", kind: "build", steer: 1) }
            if dA < -C.GROOVE_UP { return Advice(key: "bearoff-pinch", main: "BEAR OFF", kind: "build", steer: 1) }
            return Advice(key: "build", main: "BUILD SPEED", kind: "build", steer: 0)
        }
        if dA > C.GROOVE_UP && (dS >= 0 || dA > C.WIDE_UP) { return Advice(key: "higher", main: "POINT HIGHER", kind: "spend", steer: -1) }
        if dA < -C.GROOVE_UP && vmgPct < 100 { return Advice(key: "bearoff-high", main: "BEAR OFF", kind: "spend", steer: 1) }
        return Advice(key: "groove", main: "IN THE GROOVE", kind: "groove", steer: 0)
    }
    if dS < -C.FLOOR && vmgPct < 100 { return Advice(key: "heat", main: "HEAT UP", kind: "build", steer: -1) }
    if dS >= 0 && dA < -C.HOT_DOWN { return Advice(key: "deeper", main: "SAIL DEEPER", kind: "spend", steer: 1) }
    return Advice(key: "groove", main: "IN THE GROOVE", kind: "groove", steer: 0)
}

/// The banner changes once the shown instruction has been wrong for HOLD_S (helm-logic.js bannerHold); `now`
/// switches at once. t in seconds.
public struct BannerHold: Sendable {
    private var shown: Advice?
    private var wrongSince: Double?
    public init() {}
    public mutating func next(_ d: Advice, t: Double, now: Bool) -> Advice {
        if shown == nil || now || d.key == shown?.key { shown = d; wrongSince = nil }
        else {
            if wrongSince == nil { wrongSince = t }
            if t - wrongSince! >= HelmC.HOLD_S { shown = d; wrongSince = nil }
        }
        return shown!
    }
}
