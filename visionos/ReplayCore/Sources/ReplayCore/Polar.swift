import Foundation

/// Typon's ORC certificate as the Helm tab has it (`orc` in static/js/helm-targets.js, written by
/// tools/build_polar.py --write-js), bundled in the app as Resources/polar.json so Take Helm works before a
/// publish. HelmTests hold it, and these functions, to the Helm tab's (P20). Regenerate polar.json with
/// make_helm_fixture.mjs after the certificate changes.
public struct Polar: Codable, Sendable {
    /// the beat and run targets, by true wind speed (kn)
    public let tws, beatAngle, beatVmg, runVmg, gybeAngle: [Double]
    public let polar: Table

    /// boat speed (kn) by true wind angle (rows) and speed (columns)
    public struct Table: Codable, Sendable {
        public let twa, tws: [Double]
        public let bsp: [[Double]]
    }

    public static func bundled() throws -> Polar {
        guard let url = Bundle.module.url(forResource: "polar", withExtension: "json", subdirectory: "Resources")
                ?? Bundle.module.url(forResource: "polar", withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try JSONDecoder().decode(Polar.self, from: Data(contentsOf: url))
    }

    /// ORC's rated speed at a true wind angle and speed: |twa| clamped to the table, bilinear (helm-logic.js
    /// polarSpeed). Under 30° TWA the table's 30° speed: the sailing model takes it down from there.
    public func speed(twa: Double, tws: Double) -> Double {
        let a = min(max(abs(twa), polar.twa[0]), polar.twa[polar.twa.count - 1])
        let col = polar.tws.indices.map { j in interp(a, polar.twa, polar.bsp.map { $0[j] }) }
        return interp(tws, polar.tws, col)
    }

    /// The beat (up) or run target at this wind: true wind angle, VMG and boat speed (helm-logic.js targets).
    public func targets(tws: Double, up: Bool) -> (twa: Double, vmg: Double, speed: Double) {
        let twa = interp(tws, self.tws, up ? beatAngle : gybeAngle), vmg = interp(tws, self.tws, up ? beatVmg : runVmg)
        return (twa, vmg, vmg / (up ? 1 : -1) / cos(twa * .pi / 180))
    }

    /// The apparent wind angle by the bow for a true wind angle at a boat speed: the plain vector sum
    /// (helm-logic.js awaByBow with twsTo10m 1 and no leeway; the model has neither).
    public func awaByBow(twa: Double, tws: Double, stw: Double) -> Double {
        let t = twa * .pi / 180
        return atan2(tws * sin(t), tws * cos(t) + stw) * 180 / .pi
    }
}

/// np.interp, as helm-logic.js interp: linear, clamped at both ends.
func interp(_ x: Double, _ xs: [Double], _ ys: [Double]) -> Double {
    if x <= xs[0] { return ys[0] }
    if x >= xs[xs.count - 1] { return ys[ys.count - 1] }
    var i = 1
    while xs[i] < x { i += 1 }
    return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1])
}
