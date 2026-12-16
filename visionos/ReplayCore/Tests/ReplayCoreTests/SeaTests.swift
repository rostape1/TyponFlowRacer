import Foundation
import XCTest
@testable import ReplayCore

// The app's sea against the 3D page's (P20): the wave table, the sea state and the height at 200 points,
// from the page's own sea3d.js (make_sea_fixture.mjs). Then the parts the page keeps in replay3d.html: the
// 10-minute wind, the water's pace past Typon and the eased heave.
final class SeaTests: XCTestCase {
    struct Sample: Decodable { let x, z, t: Double; let twd, tws: Double?; let amp, h: Double }
    struct State: Decodable { let tws: Double?; let L, A, lift: Double }
    struct Fixture: Decodable { let waves: [[Double]]; let states: [State]; let samples: [Sample] }

    func fixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "sea", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    func testSameWavesAsThePage() throws {
        XCTAssertEqual(try fixture().waves, seaWaves)
    }

    func testSameSeaStateAsThePage() throws {
        for s in try fixture().states {
            let (L, A) = seaState(s.tws)
            XCTAssertEqual(L, s.L, accuracy: 1e-12, "L at \(String(describing: s.tws))")
            XCTAssertEqual(A, s.A, accuracy: 1e-12, "A at \(String(describing: s.tws))")
            XCTAssertEqual(seaLift(s.tws), s.lift, accuracy: 1e-12)
        }
    }

    func testSameHeightAsThePage() throws {
        let fx = try fixture()
        XCTAssertEqual(fx.samples.count, 200)
        var worst = 0.0
        for s in fx.samples {
            let h = seaHeight(x: s.x, z: s.z, t: s.t, twd: s.twd, tws: s.tws, amp: s.amp)
            worst = max(worst, abs(h - s.h))
        }
        XCTAssertLessThan(worst, 1e-9, "the app's sea differs from the page's by \(worst) m")
    }

    func testTheWavesRunDownwind() {
        // wind from the north (0): the waves run south (+z). A crest found at t=0 is further south a moment later.
        func crest(_ t: Double) -> Double {
            (0..<2000).map { Double($0) * 0.01 }.max { seaHeight(x: 0, z: $0, t: t, twd: 0, tws: 1) < seaHeight(x: 0, z: $1, t: t, twd: 0, tws: 1) }!
        }
        let c0 = crest(0), c1 = crest(0.2)
        XCTAssertGreaterThan(c1, c0)
        XCTAssertLessThan(c1 - c0, 2)
    }

    func testSeaWindIsTheLastTenMinutes() {
        // every 2 s: 5 kn for the first 20 minutes, then 25 kn; from the north, then from 090
        let n = 1200
        let wind: [Wind?] = (0..<n).map { i in i < 600 ? Wind(twd: 0, tws: 5) : Wind(twd: 90, tws: 25) }
        let tr = Track(dt: 2, frames: Array(repeating: nil, count: n), wind: wind)
        let early = tr.seaWind(at: 1000, t0: 0)!
        XCTAssertEqual(early.tws, 5, accuracy: 1e-9)
        let mid = tr.seaWind(at: 1500, t0: 0)!                  // 300 s each side of the change
        XCTAssertEqual(mid.tws, 15, accuracy: 0.2)
        XCTAssertEqual(mid.twd, 45, accuracy: 1)
        let late = tr.seaWind(at: 2398, t0: 0)!
        XCTAssertEqual(late.tws, 25, accuracy: 1e-9)
        XCTAssertEqual(late.twd, 90, accuracy: 1e-6)
        XCTAssertNil(Track(dt: 2, frames: [nil], wind: nil).seaWind(at: 0, t0: 0))
        XCTAssertNil(Track(dt: 2, frames: [nil, nil], wind: [nil, nil]).seaWind(at: 2, t0: 0))
    }

    func testVelocity() {
        // north at 0.0001° a 2 s frame: 111.32 m / 20 s... = 5.566 m/s north, so south is negative
        let frames: [Frame?] = (0..<20).map { Frame(lat: 37.8 + Double($0) * 0.0001, lon: -122.4, hdg: 0, heel: 0, boom: 0, jib: 0, spin: nil) }
        let v = Track(dt: 2, frames: frames).velocity(at: 10, t0: 0)!
        XCTAssertEqual(v.east, 0, accuracy: 1e-9)
        XCTAssertEqual(v.south, -5.566, accuracy: 0.001)
        // east at 0.0001° of longitude a frame at 60° north: half as many metres as at the equator
        let east: [Frame?] = (0..<20).map { Frame(lat: 60, lon: -122.4 + Double($0) * 0.0001, hdg: 90, heel: 0, boom: 0, jib: 0, spin: nil) }
        let w = Track(dt: 2, frames: east).velocity(at: 10, t0: 0)!
        XCTAssertEqual(w.east, 2.783, accuracy: 0.001)
        XCTAssertEqual(w.south, 0, accuracy: 1e-9)
    }

    func testThePaceIsTheRateUpToSix() {
        XCTAssertEqual(SeaDrift.pace(rate: 0), 0)
        XCTAssertEqual(SeaDrift.pace(rate: 0.5), 0.5)
        XCTAssertEqual(SeaDrift.pace(rate: 4), 4)
        XCTAssertEqual(SeaDrift.pace(rate: 30), 6)
        var d = SeaDrift()
        d.advance(velocity: (east: 2, south: -1), seconds: 0.5, pace: 6)
        XCTAssertEqual(d.at.x, 6, accuracy: 1e-12)
        XCTAssertEqual(d.at.z, -3, accuracy: 1e-12)
        d.advance(velocity: nil, seconds: 1, pace: 6)          // no velocity: it stays
        XCTAssertEqual(d.at.x, 6, accuracy: 1e-12)
    }

    func testTheHeaveEasesMoreTheFasterTheWaterGoesPast() {
        var d = SeaDrift()
        XCTAssertEqual(d.heave(0, toward: 0, seconds: 0.016, pace: 1), 0)          // a first call snaps
        let slow = d.heave(0, toward: 1, seconds: 0.15, pace: 1)
        XCTAssertEqual(slow, 1 - exp(-1), accuracy: 1e-12)                        // 0.15 s at 1x
        var e = SeaDrift()
        _ = e.heave(0, toward: 0, seconds: 0.016, pace: 6)
        let fast = e.heave(0, toward: 1, seconds: 0.15, pace: 6)
        XCTAssertEqual(fast, 1 - exp(-0.15 / 0.9), accuracy: 1e-12)               // 0.9 s at 6x
        XCTAssertEqual(e.heave(0, toward: 0.3, seconds: 0, pace: 6), 0.3)          // a seek snaps
        XCTAssertEqual(e.heave(1, toward: 0.7, seconds: 0.1, pace: 6), 0.7)        // each boat its own
    }
}
