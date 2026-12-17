import Foundation
import XCTest
@testable import ReplayCore

/// The Helm tab's polar and rules, as copied into ReplayCore for Take Helm, against the originals
/// (Fixtures/helm.json, written by make_helm_fixture.mjs from helm-logic.js and helm-targets.js; P20).
struct HelmFixture: Decodable {
    let orc: Polar
    let speed: [[Double]]
    let awa: [[Double]]
    let targets: [Target]
    let decide: [Case]
    let label: [LabelCase]
    let hold: [HoldStep]
    let trimFor: [[Double?]]
    let SPIN_TWA: Double

    struct Target: Decodable {
        let tws: Double, up: Bool, twa: Double, vmg: Double, speed: Double
        init(from d: Decoder) throws {
            var c = try d.unkeyedContainer()
            tws = try c.decode(Double.self); up = try c.decode(Bool.self)
            twa = try c.decode(Double.self); vmg = try c.decode(Double.self); speed = try c.decode(Double.self)
        }
    }
    struct Case: Decodable {
        struct In: Decodable { let up, reach: Bool; let dA, dS, vmgPct, sinceTack: Double }
        struct Out: Decodable { let key, main, kind: String; let steer: Int }
        let `in`: In
        let out: Out
    }
    struct LabelCase: Decodable {
        let main: String, steer: Int, up: Bool, side: Int, text: String
        init(from d: Decoder) throws {
            var c = try d.unkeyedContainer()
            main = try c.decode(String.self); steer = try c.decode(Int.self); up = try c.decode(Bool.self)
            side = try c.decode(Int.self); text = try c.decode(String.self)
        }
    }
    struct HoldStep: Decodable {
        let t: Double, key: String, now: Bool, shown: String
        init(from d: Decoder) throws {
            var c = try d.unkeyedContainer()
            t = try c.decode(Double.self); key = try c.decode(String.self); now = try c.decode(Bool.self); shown = try c.decode(String.self)
        }
    }

    static func load() throws -> HelmFixture {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "helm", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(HelmFixture.self, from: Data(contentsOf: url))
    }
}

final class HelmTests: XCTestCase {
    func testBundledPolarIsTheHelmTabs() throws {
        let p = try Polar.bundled(), o = try HelmFixture.load().orc
        XCTAssertEqual(p.tws, o.tws); XCTAssertEqual(p.beatAngle, o.beatAngle); XCTAssertEqual(p.beatVmg, o.beatVmg)
        XCTAssertEqual(p.runVmg, o.runVmg); XCTAssertEqual(p.gybeAngle, o.gybeAngle)
        XCTAssertEqual(p.polar.twa, o.polar.twa); XCTAssertEqual(p.polar.tws, o.polar.tws); XCTAssertEqual(p.polar.bsp, o.polar.bsp)
    }

    func testSpeedLikeThePage() throws {
        let fx = try HelmFixture.load()
        for r in fx.speed { XCTAssertEqual(fx.orc.speed(twa: r[0], tws: r[1]), r[2], accuracy: 1e-9, "twa \(r[0]) tws \(r[1])") }
    }

    func testTargetsLikeThePage() throws {
        let fx = try HelmFixture.load()
        for g in fx.targets {
            let t = fx.orc.targets(tws: g.tws, up: g.up)
            XCTAssertEqual(t.twa, g.twa, accuracy: 1e-9); XCTAssertEqual(t.vmg, g.vmg, accuracy: 1e-9); XCTAssertEqual(t.speed, g.speed, accuracy: 1e-9)
        }
    }

    func testAwaByBowLikeThePage() throws {
        let fx = try HelmFixture.load()
        for r in fx.awa { XCTAssertEqual(fx.orc.awaByBow(twa: r[0], tws: r[1], stw: r[2]), r[3], accuracy: 1e-9) }
    }

    func testPolarEdges() throws {
        let p = try Polar.bundled()
        XCTAssertEqual(p.speed(twa: 0, tws: 10), p.speed(twa: 30, tws: 10), accuracy: 1e-12)    // clamped, as the JS
        XCTAssertEqual(p.speed(twa: 90, tws: 40), p.speed(twa: 90, tws: 24), accuracy: 1e-12)
        for tws in stride(from: 0.0, through: 50, by: 0.5) { XCTAssertTrue(p.speed(twa: 75, tws: tws).isFinite) }
    }
}

final class HelmRulesTests: XCTestCase {
    func testDecideLikeThePage() throws {
        let fx = try HelmFixture.load()
        XCTAssertEqual(fx.decide.count, 840)
        for c in fx.decide {
            let i = c.in, a = decide(up: i.up, reach: i.reach, dA: i.dA, dS: i.dS, vmgPct: i.vmgPct, sinceTack: i.sinceTack)
            XCTAssertEqual(a, Advice(key: c.out.key, main: c.out.main, kind: c.out.kind, steer: c.out.steer), "\(i)")
        }
    }

    func testLabelLikeThePage() throws {
        for c in try HelmFixture.load().label {
            XCTAssertEqual(helmLabel(c.main, steer: c.steer, up: c.up, side: c.side), c.text)
        }
    }

    func testHoldLikeThePage() throws {
        var h = BannerHold()
        for s in try HelmFixture.load().hold {
            let shown = h.next(Advice(key: s.key, main: s.key, kind: "k", steer: 0), t: s.t / 1000, now: s.now)
            XCTAssertEqual(shown.key, s.shown, "at \(s.t) ms")
        }
    }

    /// Feeds the guide `seconds` of a steady state, 5 updates a second, and returns the last view.
    func steady(_ g: inout HelmGuide, from t0: Double, seconds: Double, twa: Double, tws: Double = 12, stw: Double = 6, polar: Polar) -> HelmView? {
        var v: HelmView?
        var t = t0
        while t < t0 + seconds {
            v = g.update(t: t, twa: twa, tws: tws, stw: stw, awa: polar.awaByBow(twa: twa, tws: tws, stw: stw), side: 1, tacked: false)
            t += 0.2
        }
        return v
    }

    func testGuideModeHysteresis() throws {
        let p = try Polar.bundled()
        var g = HelmGuide(polar: p)
        // each held 8 s, past the 5 s mean
        XCTAssertEqual(steady(&g, from: 0, seconds: 8, twa: 70, polar: p)?.up, true)
        XCTAssertEqual(steady(&g, from: 8, seconds: 8, twa: 97, polar: p)?.up, true)       // under 100: still up
        XCTAssertEqual(steady(&g, from: 16, seconds: 8, twa: 101, polar: p)?.up, false)    // past 100: down
        XCTAssertEqual(steady(&g, from: 24, seconds: 8, twa: 83, polar: p)?.up, false)     // over 80: still down
        XCTAssertEqual(steady(&g, from: 32, seconds: 8, twa: 79, polar: p)?.up, true)      // under 80: up
    }

    func testGuideReachHolds3s() throws {
        let p = try Polar.bundled()
        var g = HelmGuide(polar: p)
        let beat = p.targets(tws: 12, up: true).twa
        XCTAssertEqual(steady(&g, from: 0, seconds: 5, twa: beat, polar: p)?.reach, false)
        // the 5 s mean passes 25° off the target about 4.2 s after a 30° jump; then the 3 s hold: ~7.2 s
        XCTAssertEqual(steady(&g, from: 5, seconds: 6.6, twa: beat + 30, polar: p)?.reach, false)  // 6.6 s: not yet
        XCTAssertEqual(steady(&g, from: 11.6, seconds: 1.2, twa: beat + 30, polar: p)?.reach, true) // 7.8 s: reaching
    }

    func testGuideNoWindNoAdvice() throws {
        let p = try Polar.bundled()
        var g = HelmGuide(polar: p)
        XCTAssertNil(steady(&g, from: 0, seconds: 5, twa: 45, tws: 3, polar: p))
    }

    func testGuideInTheGrooveOnTarget() throws {
        let p = try Polar.bundled()
        var g = HelmGuide(polar: p)
        let tg = p.targets(tws: 12, up: true)
        let v = steady(&g, from: 0, seconds: 20, twa: tg.twa, stw: tg.speed, polar: p)
        XCTAssertEqual(v?.main, "IN THE GROOVE")
        XCTAssertEqual(v?.vmgPct ?? 0, 100, accuracy: 0.5)
        XCTAssertEqual(v?.dA ?? 9, 0, accuracy: 1e-9)
    }
}
