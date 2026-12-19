import XCTest
@testable import ReplayCore

/// Who's ahead, as export_ar.mjs writes it from static/js/ahead.js: [boat, metres, seconds | null] per frame.
final class AheadTests: XCTestCase {
    func testDecodeAndLookup() throws {
        let json = #"{"dt":2,"frames":[null,null,null],"ahead":[null,[[1,-120.0,null],[2,420,155.8]],[[3,5,2]]]}"#
        let tr = try JSONDecoder().decode(Track.self, from: Data(json.utf8))
        XCTAssertEqual(tr.ahead(t0: 100, at: 101), [])
        let at = tr.ahead(t0: 100, at: 103.9)                       // the frame at or before t
        XCTAssertEqual(at.map(\.boat), [2, 1])                       // leaders first
        XCTAssertEqual(at[0].line(name: "Wowla"), "Wowla 420 m ahead · 2:35")
        XCTAssertEqual(at[1].line(name: "Zephyr"), "Zephyr 120 m behind")
        XCTAssertEqual(tr.ahead(t0: 100, at: 104).map(\.boat), [3])
        XCTAssertEqual(tr.ahead(t0: 100, at: 200), [])
        let back = try JSONDecoder().decode(Track.self, from: JSONEncoder().encode(tr))
        XCTAssertEqual(back.ahead(t0: 0, at: 2), at)
        XCTAssertEqual(tr.ahead(t0: 100, at: 103, most: 1).map(\.boat), [1])   // the closest in time
    }
}

/// The course, as export_ar.mjs writes it from static/js/course.js.
final class CourseTests: XCTestCase {
    func testDecode() throws {
        let json = #"{"marks":[{"at":[-122.4,37.8],"color":"GR","label":"1 Anita Rock"}],"start":[[-122.41,37.81],[-122.42,37.81]],"finish":[[-122.43,37.8],[-122.44,37.8]],"card":{"t":100,"headline":null,"rows":[["Wowla",-895,770],["Loon",659,null]]}}"#
        let c = try JSONDecoder().decode(Course.self, from: Data(json.utf8))
        XCTAssertEqual(c.buoys.map(\.label), ["1 Anita Rock", "start pin (est.)", "committee boat (est.)", "finish (est.)", "finish (est.)"])
        XCTAssertEqual(c.marks[0].rgb.count, 2)                      // banded
        XCTAssertEqual(c.card.rows.map(\.gap), ["ahead 14:55", "behind 10:59"])
        XCTAssertNil(c.card.rows[1].metres)
    }
}
