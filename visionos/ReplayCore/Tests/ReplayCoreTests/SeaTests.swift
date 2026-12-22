import Foundation
import XCTest
@testable import ReplayCore

// The app's sea against the 3D page's (P20): the wave table, the sea state and the height at 200 points,
// from the page's own sea3d.js (make_sea_fixture.mjs). Then the parts the page keeps in replay3d.html: the
// 10-minute wind, the water's pace past Typon and the eased heave.
final class SeaTests: XCTestCase {
    struct Sample: Decodable { let x, z, t: Double; let twd, tws: Double?; let amp, h: Double }
    struct State: Decodable { let tws: Double?; let L, A, lift: Double }
    struct FoamSample: Decodable { let x, z, t, twd, tws, amp, jac, h, foam: Double }
    struct DriftSample: Decodable { let x, z, t: Double; let twd, tws: Double?; let drift: Double }
    struct Fixture: Decodable { let waves: [[Double]]; let states: [State]; let samples: [Sample]; let foam: [FoamSample]; let drift: [DriftSample]; let white: Double; let noise: [UInt8] }

    /// The ripples' and the foam's tile is the page's (a byte may round the other way on another machine's sine)
    func testNoiseIsThePages() throws {
        let want = try fixture().noise, all = seaNoise(), got = stride(from: 0, to: all.count, by: 97).map { all[$0] }
        XCTAssertEqual(got.count, want.count)
        XCTAssertLessThanOrEqual(zip(got, want).map { abs(Int($0) - Int($1)) }.max() ?? 99, 1)
        XCTAssertGreaterThan(Set(want).count, 100)
    }

    func fixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "sea", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    /// The white water on the crests: the fold and the foam as the page's shader works them out (sea3d.js).
    func testSameFoamAsThePage() throws {
        let f = try fixture()
        XCTAssertEqual(f.white, Foam.white)
        for s in f.foam {
            XCTAssertEqual(seaFold(x: s.x, z: s.z, t: s.t, twd: s.twd, tws: s.tws, amp: s.amp), s.jac, accuracy: 1e-9)
            XCTAssertEqual(seaFoam(jac: s.jac, h: s.h, x: s.x, z: s.z, tws: s.tws), s.foam, accuracy: 1e-9)
        }
        XCTAssertGreaterThan(f.foam.filter { $0.foam > 0.05 }.count, 10)            // the fixture has some foam in it
    }

    /// The drifting foam, which stays with the water: the same as the page's at 300 points.
    func testSameDriftingFoamAsThePage() throws {
        let f = try fixture()
        for s in f.drift { XCTAssertEqual(seaDrift(x: s.x, z: s.z, t: s.t, twd: s.twd, tws: s.tws), s.drift, accuracy: 1e-9) }
        XCTAssertGreaterThan(f.drift.filter { $0.drift > 0.05 }.count, 10)          // the fixture has some in it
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

final class SeaSurfaceTests: XCTestCase {
    // The surface's height is the page's seaHeight less its lift, so the boats (which ride seaHeight) sit on it.
    func testHeightIsSeaHeightLessLift() throws {
        for (x, z, t, twd, tws) in [(0.0, 0.0, 0.0, 240.0, 12.0), (13.7, -40.2, 77.1, 10.0, 22.0), (-200, 150, 3, 300, 5)] as [(Double, Double, Double, Double?, Double?)] {
            let p = seaSurface(x: x, z: z, t: t, twd: twd, tws: tws)
            XCTAssertEqual(p.h, seaHeight(x: x, z: z, t: t, twd: twd, tws: tws) - seaLift(tws), accuracy: 1e-12)
        }
        XCTAssertEqual(seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15, amp: 0), SeaPoint(dx: 0, h: 0, dz: 0, slopeX: 0, slopeZ: 0))
        let half = seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15, amp: 0.5), full = seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15)
        XCTAssertEqual(half.h, full.h / 2, accuracy: 1e-12)
    }

    // The slope is the height's own: a finite difference agrees.
    func testSlopeIsTheHeightsSlope() {
        let e = 1e-5
        for (x, z) in [(0.0, 0.0), (5.3, -2.1), (-31, 17)] {
            let p = seaSurface(x: x, z: z, t: 12, twd: 200, tws: 18)
            let hx = (seaSurface(x: x + e, z: z, t: 12, twd: 200, tws: 18).h - seaSurface(x: x - e, z: z, t: 12, twd: 200, tws: 18).h) / (2 * e)
            let hz = (seaSurface(x: x, z: z + e, t: 12, twd: 200, tws: 18).h - seaSurface(x: x, z: z - e, t: 12, twd: 200, tws: 18).h) / (2 * e)
            XCTAssertEqual(p.slopeX, hx, accuracy: 1e-6); XCTAssertEqual(p.slopeZ, hz, accuracy: 1e-6)
        }
    }

    // Each point runs toward the crests: at a crest of a single long-crested sea it moves downwind's way back
    // and forth, never more than the page's limit (q = 0.6 / (k A n) per wave, at most 1.5 x its height).
    func testPointsMoveAFractionOfAWave() {
        var worst = 0.0
        for i in 0..<500 {
            let p = seaSurface(x: Double(i) * 0.37, z: Double(i) * -0.21, t: Double(i) * 0.1, twd: 240, tws: 20)
            worst = max(worst, hypot(p.dx, p.dz))
        }
        let (L, _) = seaState(20)
        XCTAssertGreaterThan(worst, 0.05)
        XCTAssertLessThan(worst, 0.6 * L / (2 * .pi) * 1.01)           // the 7 waves' q sum at most 0.6 / k₀ of the longest
    }

    // Too coarse a mesh for a wave: it fades out, the longest last; no spacing is the whole sea.
    func testShortWavesFadeOnACoarseMesh() {
        let full = seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15)
        XCTAssertEqual(seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15, spacing: 0), full)
        XCTAssertEqual(seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15, spacing: 0.01), full)
        XCTAssertEqual(seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15, spacing: 100).h, 0)
        // at 15 kn the waves are 1.66 to 9.75 m long: with points 1.15 m apart, the 1.66 m one is gone (under
        // 1.5 spacings), the longest whole (over 3), those between part way
        let (L, A) = seaState(15), sp = 1.15, dir = 180.0 * .pi / 180
        var h = 0.0, factors: [Double] = []
        for w in seaWaves {
            let len = L * w[1], f = smoothstep(1.5 * sp, 3 * sp, len), k = 2 * .pi / len
            factors.append(f)
            h += A * w[2] * f * sin(k * (sin(dir + w[0]) * 3 - cos(dir + w[0]) * 4) - (9.81 * k).squareRoot() * 5 + w[3])
        }
        XCTAssertEqual(factors.first, 1); XCTAssertEqual(factors.last, 0)
        XCTAssertTrue(factors.contains { $0 > 0 && $0 < 1 })
        let p = seaSurface(x: 3, z: 4, t: 5, twd: 0, tws: 15, spacing: sp)
        XCTAssertEqual(p.h, h, accuracy: 1e-12)
        XCTAssertNotEqual(p.h, full.h)
    }

    func testTheFades() {
        XCTAssertEqual(seaEdgeFade(0), 1); XCTAssertEqual(seaEdgeFade(0.35), 1); XCTAssertEqual(seaEdgeFade(0.8), 0)
        XCTAssertEqual(seaEdgeFade(1), 0); XCTAssertEqual(seaEdgeFade(0.575), 0.5, accuracy: 1e-12)
        XCTAssertEqual(seaViewAmp(waveInView: 0.005), 0); XCTAssertEqual(seaViewAmp(waveInView: 0.03), 1)
        XCTAssertEqual(seaViewAmp(waveInView: 2), 1)
    }

    func testTheDisc() {
        let d = seaDisc(radius: 100, rings: 10, segments: 8)
        XCTAssertEqual(d.points.count, 1 + 10 * 8)
        XCTAssertEqual(d.triangles.count, 3 * 8 + 6 * 8 * 9)
        XCTAssertEqual(hypot(d.points.last![0], d.points.last![1]), 100, accuracy: 1e-9)
        XCTAssertEqual(hypot(d.points[1][0], d.points[1][1]), 100 * pow(0.1, 1.8), accuracy: 1e-9)
        XCTAssertTrue(d.triangles.allSatisfy { $0 < UInt32(d.points.count) })
        XCTAssertEqual(d.spacing.count, d.points.count)
        XCTAssertLessThan(d.spacing[1], d.spacing.last!)                  // close together at the centre
        XCTAssertEqual(d.spacing.last!, 2 * .pi * 100 / 8, accuracy: 1e-9) // at the edge, along the ring
        // every triangle counter-clockwise seen from above (+y up, z south): (b - a) x (c - a) has +y
        for i in stride(from: 0, to: d.triangles.count, by: 3) {
            let a = d.points[Int(d.triangles[i])], b = d.points[Int(d.triangles[i + 1])], c = d.points[Int(d.triangles[i + 2])]
            let y = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1])
            XCTAssertGreaterThan(y, 0, "triangle \(i / 3) faces down")
        }
    }
}
