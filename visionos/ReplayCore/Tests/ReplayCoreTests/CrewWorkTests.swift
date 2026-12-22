import XCTest
@testable import ReplayCore

// The app's crew against the 3D page's (P20): crew.js on fixed inputs (make_crew_fixture.mjs).
final class CrewWorkTests: XCTestCase {
    struct Pose: Decodable { let hip: [Double], yaw: Double, lean: Double, twist: Double, look: Double, nod: Double, hands: [[Double]], feet: [[Double]] }
    struct Fig: Decodable { let right: [Double], up: [Double], back: [Double], head: [Double], arms: [[[Double]]], legs: [[[Double]]] }
    struct Case: Decodable { let x: Double?, side: Double, kite: Bool, clock: Double, wheel: Double, heel: Double, poses: [Pose], figures: [Fig], handle: Handle? }
    struct Handle: Decodable { let side: Double, angle: Double }
    struct At: Decodable { let x: Double, side: Double, kite: Bool }
    struct Moment: Decodable { let t: Double, k: Double, at: At? }
    struct Cross: Decodable { let t: Double, side: Double, kite: Bool }
    struct Range: Decodable { let from: Double, to: Double }
    struct Stretch: Decodable { let rate: Double, k: Double }
    struct Late: Decodable { let s: Double, x: Double }
    struct Wheel: Decodable { let rate: Double, clock: Double, w: Double }
    struct Fixture: Decodable { let tack: Range, grind: Double, anchors: [String: [Double]], crew: [Case], crossings: [Cross], moments: [Moment], stretch: [Stretch], late: [Late], wheels: [Wheel] }

    func testAgreesWithThePage() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "crew", withExtension: "json", subdirectory: "Fixtures"))
        let fx = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url)), anchors = fx.anchors.mapValues { V3($0[0], $0[1], $0[2]) }
        func same(_ a: V3, _ b: [Double], _ what: String) { for i in 0..<3 { XCTAssertEqual(a[i], b[i], accuracy: 1e-6, what) } }
        XCTAssertEqual(CrewWork.from, fx.tack.from); XCTAssertEqual(CrewWork.to, fx.tack.to); XCTAssertEqual(CrewWork.grind, fx.grind)
        XCTAssertGreaterThan(fx.crew.count, 80)
        for c in fx.crew {
            let got = CrewWork.crew(x: c.x, side: c.side, kite: c.kite, clock: c.clock, wheel: c.wheel, anchors: anchors)
            let h = CrewWork.handle(x: c.x, side: c.side, kite: c.kite, clock: c.clock)
            XCTAssertEqual(h == nil, c.handle == nil, "the winch handle at \(c.x ?? .nan)")
            if let h, let e = c.handle { XCTAssertEqual(h.side, e.side); XCTAssertEqual(h.angle, e.angle, accuracy: 1e-6) }
            for (i, (p, q)) in zip(got, c.poses).enumerated() {
                let what = "person \(i) at \(c.x ?? .nan), side \(c.side), kite \(c.kite)", f = CrewFigure(p, heel: c.heel), g = c.figures[i]
                same(p.hip, q.hip, what)
                for (a, b) in [(p.yaw, q.yaw), (p.lean, q.lean), (p.twist, q.twist), (p.look, q.look), (p.nod, q.nod), (f.pitch, g.head[0]), (f.look, g.head[1])] { XCTAssertEqual(a, b, accuracy: 1e-6, what) }
                for k in 0..<2 {
                    same(p.hands[k], q.hands[k], what); same(p.feet[k], q.feet[k], what)
                    for j in 0..<3 { same(f.arms[k][j], g.arms[k][j], what); same(f.legs[k][j], g.legs[k][j], what) }
                }
                same(f.right, g.right, what); same(f.up, g.up, what); same(f.back, g.back, what)
            }
        }
        let C = fx.crossings.map { Crossing(t: $0.t, side: $0.side, kite: $0.kite) }
        for m in fx.moments {
            let got = CrewWork.moment(m.t, C, stretch: m.k)
            XCTAssertEqual(got == nil, m.at == nil, "at \(m.t)")
            if let got, let at = m.at { XCTAssertEqual(got.x, at.x, accuracy: 1e-6); XCTAssertEqual(got.side, at.side); XCTAssertEqual(got.kite, at.kite) }
        }
        for s in fx.stretch { XCTAssertEqual(CrewWork.stretch(s.rate), s.k, accuracy: 1e-9) }
        for l in fx.late { XCTAssertEqual(CrewWork.lateStart(l.s), l.x, accuracy: 1e-9) }
        for w in fx.wheels { XCTAssertEqual(CrewWork.wheel(rate: w.rate, clock: w.clock), w.w, accuracy: 1e-6) }
    }

    func testCrossingsFromTheTrack() {
        func f(_ boom: Double, _ spin: Double? = nil) -> Frame { Frame(lat: 0, lon: 0, hdg: 0, heel: 0, boom: boom, jib: boom, spin: spin) }
        let tr = Track(dt: 2, frames: [f(-5), f(5), nil, f(-5, 3), f(5, 3)], wind: nil, ahead: nil)
        XCTAssertEqual(tr.crossings(t0: 10), [Crossing(t: 11, side: 1, kite: false), Crossing(t: 17, side: 1, kite: true)])
    }
}
