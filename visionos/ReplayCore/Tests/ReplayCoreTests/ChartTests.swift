import Foundation
import XCTest
@testable import ReplayCore

/// The chart panel's pure parts (Chart.swift): NOAA's tiles, the region that fits Typon and the next mark, the boats
/// at a time, her recent track.
final class ChartTests: XCTestCase {
    func testNoaaTileURL() throws {
        let u = try XCTUnwrap(noaaTileURL(z: 14, x: 2620, y: 6332))
        XCTAssertTrue(u.absoluteString.hasPrefix("https://gis.charttools.noaa.gov/arcgis/rest/services/MarineChart_Services/NOAACharts/MapServer/tile/"))
        XCTAssertTrue(u.absoluteString.hasSuffix("tile/12/6332/2620"))                 // lod = zoom - 2, then y, x
        XCTAssertNil(noaaTileURL(z: 1, x: 0, y: 0)); XCTAssertNil(noaaTileURL(z: 17, x: 0, y: 0))
    }

    func testRegionFitsBothWithMargin() throws {
        let r = try XCTUnwrap(chartRegion(fit: [(37.80, -122.50), (37.82, -122.46)]))
        XCTAssertEqual(r.lat, 37.81, accuracy: 1e-9); XCTAssertEqual(r.lon, -122.48, accuracy: 1e-9)
        XCTAssertEqual(r.latSpan, 0.028, accuracy: 1e-9)
        XCTAssertEqual(r.lonSpan, 0.056, accuracy: 1e-9)
    }

    func testRegionOfOnePointHasMinimumSpan() throws {
        let r = try XCTUnwrap(chartRegion(fit: [(37.8, -122.45)]))
        XCTAssertEqual(r.latSpan, 0.01, accuracy: 1e-12)
        XCTAssertEqual(r.lonSpan, 0.01 / cos(37.8 * .pi / 180), accuracy: 1e-9)
        XCTAssertTrue(r.lat.isFinite && r.lon.isFinite)
    }

    func testRegionOfNoPointsIsNil() { XCTAssertNil(chartRegion(fit: [])) }

    func testBoatsWithoutAPositionAreLeftOff() {
        let f = Frame(lat: 37.8, lon: -122.45, hdg: 90, heel: 0, boom: 0, jib: 0, spin: nil)
        let looks = [BoatLook(name: "Typon", own: true, model: "swan", hull: "#fff", stripe: "#000", kite: [], marks: nil),
                     BoatLook(name: "Wowla", own: false, model: "generic", hull: "#fff", stripe: "#000", kite: [], marks: nil)]
        let tracks = [Track(dt: 2, frames: [f, f, f], wind: nil), Track(dt: 2, frames: [nil, nil, nil], wind: nil)]
        let b = chartBoats(looks: looks, tracks: tracks, t0: 0, t: 2)
        XCTAssertEqual(b, [ChartBoat(name: "Typon", lat: 37.8, lon: -122.45, hdg: 90, own: true)])
    }

    func testTrailIsTheLastTenMinutes() {
        let frames: [Frame?] = (0..<600).map { i in Frame(lat: 37.8 + Double(i) * 1e-5, lon: -122.45, hdg: 0, heel: 0, boom: 0, jib: 0, spin: nil) }
        let tr = Track(dt: 2, frames: frames, wind: nil)
        let trail = chartTrail(tr, t0: 0, until: 1000)
        XCTAssertEqual(trail.count, 61)
        XCTAssertEqual(trail.last!.lat, 37.8 + 500 * 1e-5, accuracy: 1e-9)             // t = 1000 is frame 500
    }

    /// Her track on the chart (review fixes): a point only when she has moved, the last 10 minutes of race time,
    /// started again after a seek back or a jump.
    func testTrailIgnoresPausesAndSeeks() {
        var tr = ChartTrail()
        for k in 0..<60 { tr.add(lat: 37.8, lon: -122.45, t: 100) }            // paused a minute: one point, not 60
        XCTAssertEqual(tr.points.count, 1)
        for k in 1...100 { tr.add(lat: 37.8 + Double(k) * 1e-4, lon: -122.45, t: 100 + Double(k) * 10) }   // 11 m every 10 s
        XCTAssertEqual(tr.points.count, 61)                                         // the last 600 s
        tr.add(lat: 37.8, lon: -122.45, t: 500)                                    // a seek back
        XCTAssertEqual(tr.points.count, 1)
        tr.add(lat: 37.9, lon: -122.45, t: 510)                                    // a jump of 11 km in 10 s
        XCTAssertEqual(tr.points.count, 1)
        tr.add(lat: 37.9 + 0.004, lon: -122.45, t: 630)                            // 445 m in 120 s at 120x: honest, kept
        XCTAssertEqual(tr.points.count, 2)
    }
}
