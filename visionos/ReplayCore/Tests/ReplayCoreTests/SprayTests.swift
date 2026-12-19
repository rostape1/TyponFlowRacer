import Foundation
import XCTest
@testable import ReplayCore

// The app's bow spray against the 3D page's (P20): spray.js on fixed inputs (make_spray_fixture.mjs).
final class SprayTests: XCTestCase {
    struct Consts: Decodable { let DRAG, GRAVITY, COOLDOWN, DRY, STEADY, RMS_S, AHEAD: Double }
    struct Slam: Decodable { let hb, dt, slam: Double }
    struct Drive: Decodable { let kn, wind, twa, slam: Double; let lee, to: Int; let ax, az, blow, go, steady, hit: Double }
    struct Burst: Decodable { let hit, k: Double; let n: Int }
    struct Puff: Decodable { let k: Double; let to: Int; let kn: Double; let r: [Double]; let p, v: [Double]; let life, size: Double }
    struct Step: Decodable { let p, v: [Double]; let alive: Bool }
    struct Flight: Decodable { let p, v: [Double]; let dt, ax, az: Double; let steps: [Step] }
    struct Wet: Decodable { let to: Int; let k, dt: Double; let wet: [Double] }
    struct Fixture: Decodable { let spray: Consts; let slam: [Slam]; let drive: [Drive]; let bursts: [Burst]; let puffs: [Puff]; let flights: [Flight]; let wets: [Wet] }

    func fixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "spray", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }
    func near(_ a: SIMD3<Double>, _ b: [Double], _ what: String) {
        for i in 0..<3 { XCTAssertEqual(a[i], b[i], accuracy: 1e-9, what) }
    }

    func testSameNumbersAsThePage() throws {
        let c = try fixture().spray
        XCTAssertEqual([Spray.drag, Spray.gravity, Spray.cooldown, Spray.dry, Spray.steadyRate, Spray.rmsSeconds, Spray.ahead],
                       [c.DRAG, c.GRAVITY, c.COOLDOWN, c.DRY, c.STEADY, c.RMS_S, c.AHEAD])
    }
    func testSameSlamAsThePage() throws {
        var st = Spray.Bow()
        for (i, s) in try fixture().slam.enumerated() { XCTAssertEqual(Spray.slam(&st, hb: s.hb, dt: s.dt), s.slam, accuracy: 1e-9, "frame \(i)") }
    }
    func testSameDriveAsThePage() throws {
        let fx = try fixture().drive
        XCTAssertEqual(fx.count, 880)
        for d in fx {
            let m = Spray.drive(kn: d.kn, wind: d.wind, twa: d.twa, slam: d.slam), at = "kn \(d.kn) wind \(d.wind) twa \(d.twa) slam \(d.slam)"
            XCTAssertEqual(m.lee, d.lee, at); XCTAssertEqual(m.to, d.to, at)
            for (a, b) in [(m.ax, d.ax), (m.az, d.az), (m.blow, d.blow), (m.go, d.go), (m.steady, d.steady), (m.hit, d.hit)] { XCTAssertEqual(a, b, accuracy: 1e-9, at) }
        }
    }
    func testSameBurstsAsThePage() throws {
        for b in try fixture().bursts { let m = Spray.burst(hit: b.hit); XCTAssertEqual(m.k, b.k, accuracy: 1e-12); XCTAssertEqual(m.n, b.n) }
    }
    func testSamePuffsAsThePage() throws {
        for f in try fixture().puffs {
            var q = 0
            let m = Spray.puff(k: f.k, to: f.to, kn: f.kn) { q += 1; return f.r[q - 1] }
            near(m.p, f.p, "p k \(f.k) to \(f.to)"); near(m.v, f.v, "v k \(f.k) to \(f.to)")
            XCTAssertEqual(m.life, f.life, accuracy: 1e-9); XCTAssertEqual(m.size, f.size, accuracy: 1e-9)
        }
    }
    func testSameFlightAsThePage() throws {
        for f in try fixture().flights {
            var p = Spray.Puff(p: SIMD3(f.p[0], f.p[1], f.p[2]), v: SIMD3(f.v[0], f.v[1], f.v[2]), life: 9, size: 0)
            for (i, s) in f.steps.enumerated() {
                XCTAssertEqual(Spray.fly(&p, dt: f.dt, ax: f.ax, az: f.az), s.alive, "step \(i)")
                near(p.p, s.p, "p step \(i)"); near(p.v, s.v, "v step \(i)")
            }
        }
    }
    func testSameWetAsThePage() throws {
        var wet = [0.0, 0.0]
        for w in try fixture().wets {
            Spray.wetBurst(&wet, to: w.to, k: w.k); Spray.wetDry(&wet, dt: w.dt)
            XCTAssertEqual(wet[0], w.wet[0], accuracy: 1e-12); XCTAssertEqual(wet[1], w.wet[1], accuracy: 1e-12)
        }
    }
    // The pool: a slam to windward in a breeze throws a burst, then waits out the cooldown; under 6 kn of wind, none
    func testThePoolBurstsOnASlam() {
        var pool = SprayPool()
        pool.step(dt: 1 / 60, kn: 7, wind: 18, twa: 40, slam: 4)
        XCTAssertGreaterThan(pool.puffs.count, 60)
        XCTAssertGreaterThan(pool.wet[1], pool.wet[0], "wind from starboard, upwind: the windward (starboard) bow takes it")
        let n = pool.puffs.count
        pool.step(dt: 1 / 60, kn: 7, wind: 18, twa: 40, slam: 4)
        XCTAssertLessThan(pool.puffs.count, n + 20, "no second burst within the cooldown")
        var calm = SprayPool()
        for _ in 0..<60 { calm.step(dt: 1 / 60, kn: 7, wind: 5, twa: 40, slam: 4) }
        XCTAssertEqual(calm.puffs.count, 0)
    }
}
