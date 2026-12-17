import Foundation

// The Helm tab's instruction (static/js/helm-logic.js decide, label, bannerHold, and the mode, reach and VMG
// parts of create().update), for Take Helm. Held to the original by HelmRulesTests (Fixtures/helm.json, P20);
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

/// The banner with its arrow (helm-logic.js label): upwind ▲ head up, ▼ bear away; downwind the way to turn.
public func helmLabel(_ main: String, steer: Int, up: Bool, side: Int) -> String {
    if steer == 0 { return main }
    if up { return (steer < 0 ? "▲ " : "▼ ") + main }
    return side * -steer < 0 ? "◀ " + main : main + " ▶"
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

/// What the panel shows.
public struct HelmView: Sendable, Equatable {
    public let main, kind: String
    public let up, reach: Bool
    /// the true wind angle (size of the 5 s circular mean), target apparent angle (nil reaching), |AWA| − it,
    /// target speed, speed − it, % of the polar here, VMG % of ORC
    public let twa: Double
    public let tAwa: Double?
    public let dA, tSpeed, dS, polarPct, vmgPct: Double
}

/// The live guidance (helm-logic.js create().update, fed the model's numbers): one sample per 0.2 s; the
/// angles as circular means of the signed values over 5 s; upwind or downwind with hysteresis; a tack once
/// the wind has stayed on the other side 10 s; reaching with a 3 s hold; VMG % over 15 s; the banner held 3 s.
public struct HelmGuide: Sendable {
    let polar: Polar
    private struct Sample { let t, twa, tws, stw, awa: Double }
    private var buf: [Sample] = []
    private var mode: Bool?            // true: upwind
    private var reach = false
    private var reachCand: Bool?, reachSince = 0.0
    private var lastTackT = -Double.infinity
    private var side = 0, flipSide = 0, flipSince = 0.0
    private var hold = BannerHold()
    private var started = false
    /// how many samples it holds (for the tests: one per 0.2 s)
    var sampleCount: Int { buf.count }
    /// the side the guide has the wind on (for the tests: it changes only after TACK_HOLD_S)
    var windSide: Int { side }

    public init(polar: Polar) { self.polar = polar }

    private static func circMean(_ xs: [Double]) -> Double {
        let s = xs.map { sin($0 * .pi / 180) }.reduce(0, +), c = xs.map { cos($0 * .pi / 180) }.reduce(0, +)
        return atan2(s, c) * 180 / .pi
    }

    /// twa and awa signed (+ / − by the side the wind is on); side +1/−1 for the arrows. nil under 4 kn.
    public mutating func update(t: Double, twa: Double, tws: Double, stw: Double, awa: Double, side shownSide: Int) -> HelmView? {
        if let last = buf.last, t < last.t || t - last.t > 30 { self = HelmGuide(polar: polar) }   // a jump: start again
        let sample = Sample(t: t, twa: twa, tws: tws, stw: stw, awa: awa)
        if let last = buf.last, t - last.t < 0.2 { buf[buf.count - 1] = sample } else { buf.append(sample) }   // SAMPLE_MS
        buf.removeAll { t - $0.t > HelmC.VMG_S }
        let recent = buf.filter { t - $0.t <= HelmC.SMOOTH_S }
        let mean = { (f: (Sample) -> Double) in recent.map(f).reduce(0, +) / Double(recent.count) }
        let twaS = Self.circMean(recent.map { $0.twa }), awaS = Self.circMean(recent.map { $0.awa })
        let aTwa = abs(twaS), tws5 = mean { $0.tws }, stw5 = mean { $0.stw }, awa5 = abs(awaS)
        guard tws5 >= HelmC.MIN_TWS else { started = false; hold = BannerHold(); return nil }

        let newMode = mode.map { $0 && aTwa > HelmC.MODE_DOWN ? false : !$0 && aTwa < HelmC.MODE_UP ? true : $0 } ?? (aTwa < 90)
        var switched = mode != nil && newMode != mode
        if switched { lastTackT = t }
        mode = newMode
        let up = newMode

        // a tack or gybe: the wind stays on the other side for TACK_HOLD_S; it counts from the flip
        let sgn = awaS > 0 ? 1 : awaS < 0 ? -1 : (side != 0 ? side : 1)
        if side == 0 { side = sgn }
        else if sgn != side {
            if flipSide != sgn { flipSide = sgn; flipSince = t }
            if t - flipSince >= HelmC.TACK_HOLD_S { side = sgn; lastTackT = flipSince; flipSide = 0 }
        } else { flipSide = 0 }

        let tg = polar.targets(tws: tws5, up: up)
        let off = abs(aTwa - tg.twa), nowReach = reach ? off > HelmC.REACH_OUT : off > HelmC.REACH_IN
        if nowReach == reach { reachCand = nil }
        else if !started || buf.count < 2 { reach = nowReach }
        else {
            if reachCand != nowReach { reachCand = nowReach; reachSince = t }
            if t - reachSince >= HelmC.HOLD_S { reach = nowReach; reachCand = nil; lastTackT = reachSince; switched = true }
        }
        let tSpeed = reach ? polar.speed(twa: aTwa, tws: tws5) : tg.speed
        let tAwa = reach ? nil : polar.awaByBow(twa: tg.twa, tws: tws5, stw: stw5)
        let dA = tAwa.map { awa5 - $0 } ?? 0, dS = stw5 - tSpeed
        let vmgs = buf.map { b -> Double in
            let g = polar.targets(tws: b.tws, up: up)
            return 100 * b.stw * cos(abs(b.twa) * .pi / 180) * (up ? 1 : -1) / g.vmg
        }
        let vmgPct = vmgs.reduce(0, +) / Double(vmgs.count)
        let d = decide(up: up, reach: reach, dA: dA, dS: dS, vmgPct: vmgPct, sinceTack: t - lastTackT)
        let shown = hold.next(d, t: t, now: switched)
        started = true
        return HelmView(main: helmLabel(shown.main, steer: shown.steer, up: up, side: shownSide), kind: shown.kind, up: up, reach: reach,
                        twa: aTwa, tAwa: tAwa, dA: dA, tSpeed: tSpeed, dS: dS, polarPct: 100 * stw5 / tSpeed, vmgPct: vmgPct)
    }
}
