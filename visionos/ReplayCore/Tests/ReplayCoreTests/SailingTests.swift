import Foundation
import XCTest
@testable import ReplayCore

/// The Take Helm sailing model (Sailing.swift): speed from the polar times trim, steering, heel, tacks, the
/// kite. A made-up track: 2 s frames, a steady 12 kn wind from 000, heel 15°.
final class SailingTests: XCTestCase {
    let lat0 = 37.8, lon0 = -122.4

    /// A track on heading `hdg` at `knots` (0: standing still), 600 s long, wind 12 kn from 000 (nil: none).
    func track(hdg: Double, knots: Double, wind: Bool = true) -> Track {
        let n = 300, step = knots * 0.514444 * 2 / 111_320           // degrees per frame
        let frames: [Frame?] = (0..<n).map { i in
            Frame(lat: lat0 + cos(hdg * .pi / 180) * step * Double(i), lon: lon0 + sin(hdg * .pi / 180) * step * Double(i) / cos(lat0 * .pi / 180),
                  hdg: hdg, heel: 15, boom: 20, jib: 20, spin: nil)
        }
        return Track(dt: 2, frames: frames, wind: Array(repeating: wind ? Wind(twd: 0, tws: 12) : nil, count: n))
    }

    func model(hdg: Double, knots: Double = 6, wind: Bool = true) throws -> Sailing {
        try Sailing(polar: try Polar.bundled(), own: track(hdg: hdg, knots: knots, wind: wind), t0: 0, at: 100, lat0: lat0, lon0: lon0)
    }

    func run(_ m: inout Sailing, seconds: Double, wheel: Double = 0, from t: Double = 100) {
        var tt = t
        while tt < t + seconds { m.step(seconds: 0.05, t: tt, wheel: wheel); tt += 0.05 }
    }

    func testTrimForLikeThePage() throws {
        let rows = try HelmFixture.load().trimFor
        XCTAssertTrue(rows.contains { $0[1] != nil })                   // the apparent angle is in the fixture
        for r in rows {
            let t = trimFor(twa: r[0]!, awa: r[1])
            XCTAssertEqual(t.boom, r[2]!, accuracy: 1e-12); XCTAssertEqual(t.jib, r[3]!, accuracy: 1e-12, "jib at \(r[0]!), \(String(describing: r[1]))")
            XCTAssertEqual(t.spin == nil, r[4] == nil, "spin at \(r[0]!)")
            if let s = t.spin, let e = r[4] { XCTAssertEqual(s, e, accuracy: 1e-12) }
        }
    }

    /// The page's copy of the model (static/js/sail.js Boat) sails the same: Fixtures/sailing.json, from
    /// make_sailing_fixture.mjs (P20): a beat, a tack, a bear-away to the kite and back, sails out of trim.
    func testLikeThePage() throws {
        struct Fix: Decodable { struct Step: Decodable { let wheel, jib, main, hdg, stw, heel, boom, jibNow, pct: Double; let spin: Double? }; let dt: Double; let steps: [Step] }
        let url = try XCTUnwrap(Bundle.module.url(forResource: "sailing", withExtension: "json", subdirectory: "Fixtures"))
        let fix = try JSONDecoder().decode(Fix.self, from: Data(contentsOf: url))
        var m = try model(hdg: 45)
        m.s.stw = 6; m.s.heel = 15; let r = trimFor(twa: 45, awa: try Polar.bundled().awaByBow(twa: 45, tws: 12, stw: 6)); m.s.boom = r.boom; m.s.jib = r.jib
        for (i, e) in fix.steps.enumerated() {
            m.trim(jib: e.jib, main: e.main)
            for _ in 0..<10 { m.step(seconds: fix.dt, t: 100, wheel: e.wheel) }
            XCTAssertEqual(m.s.hdg, e.hdg, accuracy: 1e-6, "step \(i)"); XCTAssertEqual(m.s.stw, e.stw, accuracy: 1e-6, "step \(i)")
            XCTAssertEqual(m.s.heel, e.heel, accuracy: 1e-6, "step \(i)"); XCTAssertEqual(m.polarPct, e.pct, accuracy: 1e-5, "step \(i)")
            XCTAssertEqual(m.s.boom, e.boom, accuracy: 1e-9); XCTAssertEqual(m.s.jib, e.jibNow, accuracy: 1e-9); XCTAssertEqual(m.s.spin == nil, e.spin == nil, "step \(i)")
        }
        XCTAssertTrue(fix.steps.contains { $0.spin != nil })
    }

    func testSpinTWAMatches() throws { XCTAssertEqual(spinTWA, try HelmFixture.load().SPIN_TWA) }

    func testReachesPolarWhenTrimmed() throws {
        var m = try model(hdg: 90)
        run(&m, seconds: 60)
        let p = try Polar.bundled()
        XCTAssertEqual(m.s.stw, p.speed(twa: 90, tws: 12), accuracy: p.speed(twa: 90, tws: 12) * 0.01)
        XCTAssertEqual(m.polarPct, 100, accuracy: 1)
    }

    func testEasedJibLoses() throws {
        var m = try model(hdg: 90)
        m.trim(jib: 12, main: 0)
        run(&m, seconds: 60)
        let p = try Polar.bundled(), want = p.speed(twa: 90, tws: 12) * pow(0.5, 0.3)   // jib weight 0.3 on a beam reach
        XCTAssertEqual(m.s.stw, want, accuracy: want * 0.02)
        XCTAssertGreaterThan(m.luff.jib, 0.5)
    }

    func testOverSheetedHeelsMore() throws {
        var a = try model(hdg: 90), b = try model(hdg: 90)
        b.trim(jib: 0, main: -12)
        run(&a, seconds: 60); run(&b, seconds: 60)
        XCTAssertEqual(abs(b.s.heel) - abs(a.s.heel), 7.2, accuracy: 1.2)
    }

    /// The genoa luffs pointing too high only from 25° apparent and under (the owner, 2026-12-21): close-hauled at
    /// 45° true, sheeted hard in, it does not shake; pinched to 32° true (under 25° apparent) it does.
    func testJibLuffsOnlyUnder25Apparent() throws {
        var a = try model(hdg: 45)
        a.trim(jib: -6, main: 0)                                 // over-sheeted: slower, not shaking
        run(&a, seconds: 30)
        XCTAssertEqual(a.luff.jib, 0, accuracy: 1e-9)
        var b = try model(hdg: 32)                               // over the old 30° true rule, under 25° apparent
        run(&b, seconds: 30)
        XCTAssertLessThan(b.polar.awaByBow(twa: 32, tws: 12, stw: b.s.stw), 25)
        XCTAssertGreaterThan(b.luff.jib, 0)
    }

    func testHeadToWindStops() throws {
        var m = try model(hdg: 0)
        run(&m, seconds: 60)
        XCTAssertLessThan(m.s.stw, 0.2)
        XCTAssertEqual(m.luff.jib, 1, accuracy: 1e-9)
    }

    func testTurnsFromStandstill() throws {
        var m = try model(hdg: 0, knots: 0)                   // stopped head to wind: no speed to steer with
        XCTAssertEqual(m.s.stw, 0, accuracy: 0.01)
        let h0 = m.s.hdg
        run(&m, seconds: 5, wheel: 1)
        XCTAssertGreaterThanOrEqual(abs(wrap180(m.s.hdg - h0)), 10)
    }

    func testTackSwapsSide() throws {
        var m = try model(hdg: 40)
        let side = m.s.side
        m.trim(jib: 3, main: 0)
        let jib = m.s.jib
        run(&m, seconds: 12, wheel: -1)                       // to port, through head to wind
        XCTAssertEqual(m.s.side, -side)
        XCTAssertNotNil(m.s.tackedAt)
        XCTAssertEqual(m.s.jib, jib)
    }

    func testKiteFollowsAngle() throws {
        var m = try model(hdg: 140)
        run(&m, seconds: 16)
        XCTAssertNotNil(m.s.spin)
        m.s.hdg = 90
        run(&m, seconds: 11, from: 116)
        XCTAssertNil(m.s.spin)
    }

    func testNoWindNoHelm() throws {
        XCTAssertThrowsError(try model(hdg: 90, wind: false)) { XCTAssertEqual($0 as? HelmError, .noWind) }
    }

    func testFramePosition() throws {
        var m = try model(hdg: 90)
        m.s.x = 100; m.s.z = -50                              // 100 m east, 50 m north
        let f = m.frame()
        XCTAssertEqual(f.lon, lon0 + 100 / (111_320 * cos(lat0 * .pi / 180)), accuracy: 1e-7)
        XCTAssertEqual(f.lat, lat0 + 50 / 111_320, accuracy: 1e-7)
        XCTAssertEqual(f.boom, Double(m.s.side) * m.s.boom)
    }
}

final class SheetLeadTests: XCTestCase {
    func testInnerLeadUnderTheInnerMax() throws {
        let json = #"{"clew":[0,0,1],"lead":[[1.6,1,2],[1.3,1,4],[1,2,3]],"leadInner":[[1.3,1,2],[1.3,1,4],[1,2,3]],"innerMax":11}"#
        let sh = try JSONDecoder().decode(BoatModel.Sheet.self, from: Data(json.utf8))
        XCTAssertEqual(sh.lead(jib: 10)[0][0], 1.3)      // in: the inner car
        XCTAssertEqual(sh.lead(jib: -11)[0][0], 1.3)
        XCTAssertEqual(sh.lead(jib: 14)[0][0], 1.6)      // eased: the outer car
        let old = try JSONDecoder().decode(BoatModel.Sheet.self, from: Data(#"{"clew":[0,0,1],"lead":[[1.6,1,2]]}"#.utf8))
        XCTAssertEqual(old.lead(jib: 9)[0][0], 1.6)      // a models.json from before: the one lead
    }
}

/// Turning the wheel by hand (Take Helm phase 2): the hand's angle round the hub, the wheel following it.
final class WheelGripTests: XCTestCase {
    func testGripFollowsTheHand() {
        let g = WheelGrip(handAngle: 0, wheel: 0)
        XCTAssertEqual(g.wheel(handAngle: -.pi / 2), 0.5, accuracy: 1e-12)     // a quarter turn clockwise: half to starboard
        XCTAssertEqual(g.wheel(handAngle: .pi / 4), -0.25, accuracy: 1e-12)
    }
    func testDragAcrossTheWrap() {
        let g = WheelGrip(handAngle: 3.0, wheel: 0)
        XCTAssertEqual(g.wheel(handAngle: -3.0), -(2 * .pi - 6) / .pi, accuracy: 1e-9)   // through π, not a whole turn
    }
    func testDragClampsAtLock() {
        var g = WheelGrip(handAngle: 0, wheel: 0)
        var a = 0.0, w = 0.0
        for _ in 0..<15 { a -= 0.3; w = g.wheel(handAngle: a); g.follow(handAngle: a) }   // 0.7 of a turn clockwise, in steps
        XCTAssertEqual(w, 1, accuracy: 1e-12)
    }
    func testWheelAngle() { XCTAssertEqual(wheelAngle(1), -.pi, accuracy: 1e-12) }      // full lock: half a turn
}
