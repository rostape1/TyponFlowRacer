import Foundation
import XCTest
@testable import ReplayCore

// The app's tide under a race against the page's (static/js/tide.js tideAt, P20), on a crop of BBS2026-R3's file
// (make_tide_fixture.mjs): inside it, outside it, on land and outside its hours.
final class TideTests: XCTestCase {
    struct C: Decodable { let e, n: Double }
    struct Sample: Decodable { let t, lat, lon: Double; let c: C? }
    struct Fixture: Decodable { let file: RaceTide; let samples: [Sample] }

    func testSameTideAsThePage() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "tide", withExtension: "json", subdirectory: "Fixtures"))
        let f = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(f.samples.filter { $0.c != nil }.count, 20)       // the fixture has water in it
        XCTAssertGreaterThan(f.samples.filter { $0.c == nil }.count, 20)       // and places and times with none
        for s in f.samples {
            let got = tideAt(f.file, t: s.t, lat: s.lat, lon: s.lon)
            if let w = s.c {
                let g = try XCTUnwrap(got, "no tide at \(s.lat), \(s.lon), \(s.t)")
                XCTAssertEqual(g.e, w.e, accuracy: 1e-9); XCTAssertEqual(g.n, w.n, accuracy: 1e-9)
            } else { XCTAssertNil(got) }
        }
    }
}
