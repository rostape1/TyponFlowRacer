import Foundation
import XCTest
@testable import ReplayCore

/// The rivals' tacks and gybes for the "Wowla tacked" note (Turns.swift): the wind changing sides on a boat and
/// staying changed, judged against Typon's logged wind (the only wind the race files have).
final class TurnTests: XCTestCase {
    let looks = [BoatLook(name: "Typon", own: true, model: "swan", hull: "#fff", stripe: "#000", kite: [], marks: nil),
                 BoatLook(name: "Wowla", own: false, model: "generic", hull: "#fff", stripe: "#000", kite: [], marks: nil)]
    /// 2 s frames, 300 of them; wind 12 kn from 000 on Typon's track; the rival's heading by time
    func race(_ hdg: (Double) -> Double) -> [Track] {
        let f = { (h: Double) in Frame(lat: 37.8, lon: -122.45, hdg: h, heel: 0, boom: 0, jib: 0, spin: nil) }
        let own = Track(dt: 2, frames: (0..<300).map { _ in f(30) }, wind: Array(repeating: Wind(twd: 0, tws: 12), count: 300))
        return [own, Track(dt: 2, frames: (0..<300).map { i in f(hdg(Double(i) * 2)) })]
    }

    func testATackIsNamedAndTimed() {
        let e = turnEvents(looks: looks, tracks: race { $0 < 200 ? 45 : 315 }, t0: 0)
        XCTAssertEqual(e, [TurnEvent(name: "Wowla", t: 200, kind: "tacked")])
    }
    func testAGybe() {
        XCTAssertEqual(turnEvents(looks: looks, tracks: race { $0 < 200 ? 140 : 220 }, t0: 0).map(\.kind), ["gybed"])
    }
    func testAWobbleIsNotATurn() {
        XCTAssertEqual(turnEvents(looks: looks, tracks: race { $0 >= 200 && $0 < 210 ? 315 : 45 }, t0: 0), [])
    }
    func testTyponIsNotAnnounced() {
        let own = Track(dt: 2, frames: (0..<300).map { i in Frame(lat: 37.8, lon: -122.45, hdg: i < 100 ? 45 : 315, heel: 0, boom: 0, jib: 0, spin: nil) },
                        wind: Array(repeating: Wind(twd: 0, tws: 12), count: 300))
        XCTAssertEqual(turnEvents(looks: [looks[0]], tracks: [own], t0: 0), [])
    }
}
