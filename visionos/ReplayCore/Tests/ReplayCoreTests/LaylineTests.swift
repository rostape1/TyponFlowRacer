import Foundation
import XCTest
@testable import ReplayCore

// The app's laylines against the page's (P20): static/js/laylines.js on fixed cases (make_laylines_fixture.mjs),
// the current an analytic field written out here as there.
final class LaylineTests: XCTestCase {
    struct LL: Decodable { let lat, lon: Double }
    struct Line: Decodable { let mark: LL; let twd: Double; let side: Int; let twa, speed, tMark, tNow, maxS, stepS: Double; let pts: [[Double]]; let partial: Bool }
    struct Count: Decodable { let line: Int; let boat, inside: LL; let cogDeg, sogKn: Double; let kind, state, text: String; let s: Double? }
    struct Mode: Decodable { let brg, twd, beat, gybe: Double; let mode: String }
    struct Fixture: Decodable { let lines: [Line]; let countdowns: [Count]; let modes: [Mode] }

    static func field(_ lat: Double, _ lon: Double, _ t: Double) -> (e: Double, n: Double)? {
        lon < -122.47 ? nil : (0.8 * sin(lat * 900 + t / 3000), 0.5 * cos(lon * 700))
    }
    func fixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "laylines", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }
    func line(_ l: Line) -> Layline {
        layline(mark: (l.mark.lat, l.mark.lon), twd: l.twd, side: l.side, twa: l.twa, speed: l.speed, current: Self.field,
                tMark: l.tMark, tNow: l.tNow, maxS: l.maxS, stepS: l.stepS)
    }

    func testSameLaylinesAsThePage() throws {
        for l in try fixture().lines {
            let got = line(l)
            XCTAssertEqual(got.partial, l.partial)
            XCTAssertEqual(got.pts.count, l.pts.count)
            for (g, w) in zip(got.pts, l.pts) {
                XCTAssertEqual(g.lat, w[0], accuracy: 1e-9); XCTAssertEqual(g.lon, w[1], accuracy: 1e-9); XCTAssertEqual(g.t, w[2], accuracy: 1e-9)
            }
        }
    }

    func testSameCountdownAsThePage() throws {
        let f = try fixture()
        for c in f.countdowns {
            let got = countdown(boat: (c.boat.lat, c.boat.lon), cog: c.cogDeg, sog: c.sogKn, line: line(f.lines[c.line]).pts,
                                inside: (c.inside.lat, c.inside.lon), kind: c.kind)
            XCTAssertEqual(got.state, c.state); XCTAssertEqual(got.text, c.text)
            if let s = c.s { XCTAssertEqual(got.s ?? .nan, s, accuracy: 1e-6) } else { XCTAssertNil(got.s) }
        }
    }

    func testSameModeAsThePage() throws {
        for m in try fixture().modes {
            XCTAssertEqual(legMode(brgToMark: m.brg, twd: m.twd, beatTwa: m.beat, gybeTwa: m.gybe).rawValue, m.mode)
        }
    }
}
