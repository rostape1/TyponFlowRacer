import Foundation
import XCTest
@testable import ReplayCore

/// Take Helm's laylines (LegTracker.swift) and the tide carrying her (Sailing.current): a made-up track, 2 s
/// frames, a steady 12 kn wind from 000, as SailingTests.
final class LegTrackerTests: XCTestCase {
    let lat0 = 37.8, lon0 = -122.4, K = 0.514444

    func model(hdg: Double, knots: Double = 6) throws -> Sailing {
        let n = 300, step = knots * K * 2 / 111_320
        let frames: [Frame?] = (0..<n).map { i in
            Frame(lat: lat0 + cos(hdg * .pi / 180) * step * Double(i), lon: lon0 + sin(hdg * .pi / 180) * step * Double(i) / cos(lat0 * .pi / 180),
                  hdg: hdg, heel: 15, boom: 20, jib: 20, spin: nil)
        }
        let track = Track(dt: 2, frames: frames, wind: Array(repeating: Wind(twd: 0, tws: 12), count: n))
        return try Sailing(polar: try Polar.bundled(), own: track, t0: 0, at: 100, lat0: lat0, lon0: lon0)
    }
    func ll(_ x: Double, _ y: Double) -> (lat: Double, lon: Double) { (lat0 + y / 111_320, lon0 + x / (111_320 * cos(lat0 * .pi / 180))) }

    func testTheTideCarriesHer() throws {
        var a = try model(hdg: 90), b = try model(hdg: 90)
        b.current = { _, _, _ in (e: 1, n: 0) }
        var t = 100.0
        while t < 160 { a.step(seconds: 0.05, t: t, wheel: 0); b.step(seconds: 0.05, t: t, wheel: 0); t += 0.05 }
        XCTAssertEqual(b.s.x - a.s.x, 60 * K, accuracy: 0.5)
        XCTAssertEqual(b.s.z, a.s.z, accuracy: 0.01)
        let c = try model(hdg: 90); XCTAssertNil(c.current)                       // no tide unless the session gives one
    }

    func testLegTrackerAdvances() {
        let A = ll(0, 1000), B = ll(0, -1000)
        let legs = [Leg(at: [A.lon, A.lat], label: "A", t: 10), Leg(at: [B.lon, B.lat], label: "B", t: 20)]
        var near = LegTracker(legs: legs), far = LegTracker(legs: legs)
        var advances = 0
        for y in stride(from: 0.0, through: 1100, by: 10) { if near.update(lat: ll(30, y).lat, lon: ll(30, y).lon) { advances += 1 } }
        XCTAssertEqual(advances, 1); XCTAssertEqual(near.next?.label, "B")
        for y in stride(from: 0.0, through: 900, by: 10) { _ = far.update(lat: ll(400, y).lat, lon: ll(400, y).lon) }
        XCTAssertEqual(far.next?.label, "A")                                       // 400 m off and short of it: not rounded
        XCTAssertEqual(LegTracker(legs: legs, after: 15).next?.label, "B")         // a session started after the first rounding
        XCTAssertNil(LegTracker(legs: legs, after: 25).next)
    }

    func testCountdownUsesTheOtherTack() throws {
        let polar = try Polar.bundled(), mark = ll(0, 2000), tg = polar.targets(tws: 12, up: true)
        let boat = ll(300, 0), hdg = 360 - tg.twa                                  // starboard tack (side -1) in a northerly
        let v = laylineView(boat: boat, cog: hdg, sog: 6, hdg: hdg, mark: (mark.lat, mark.lon), wind: Wind(twd: 0, tws: 12),
                            polar: polar, current: nil, t: 0)
        XCTAssertEqual(v.mode, .up); XCTAssertEqual(v.source, "no tide: straight lines")
        let port = try XCTUnwrap(v.port)
        let inside = (lat: mark.lat - 100 / 111_320, lon: mark.lon)
        XCTAssertEqual(v.countdown, countdown(boat: boat, cog: hdg, sog: 6, line: port.pts, inside: inside, kind: "TACK"))
        XCTAssertEqual(v.countdown.state, "tack")
        let reach = laylineView(boat: ll(-2000, 2000), cog: 90, sog: 6, hdg: 90, mark: (mark.lat, mark.lon), wind: Wind(twd: 0, tws: 12),
                                polar: polar, current: { _, _, _ in (e: 0, n: 0) }, t: 0)
        XCTAssertEqual(reach.mode, .down); XCTAssertNotNil(reach.port); XCTAssertEqual(reach.source, "tide")   // no reaches in the game: the mark abeam is a run
    }

    // review fixes (2026-12-21)
    func testRoundsTheFirstMarkWide() {
        let A = ll(0, 1000), B = ll(0, -1000), start = ll(0, 0)
        let legs = [Leg(at: [A.lon, A.lat], label: "A", t: 10), Leg(at: [B.lon, B.lat], label: "B", t: 20)]
        var tr = LegTracker(legs: legs, after: 0, from: start)
        for y in stride(from: 0.0, through: 1100, by: 10) { _ = tr.update(lat: ll(80, y).lat, lon: ll(80, y).lon) }   // 80 m wide of A
        XCTAssertEqual(tr.next?.label, "B")
    }

    func testABeatStaysABeatWhenOverstood() throws {
        let polar = try Polar.bundled(), mark = ll(0, 2000)
        let boat = ll(2500, 0)                                                     // ~51° off the wind: past the layline
        let v = laylineView(boat: boat, cog: 42, sog: 6, hdg: 42, mark: (mark.lat, mark.lon), wind: Wind(twd: 0, tws: 12),   // still on port
                            polar: polar, current: nil, t: 0)
        XCTAssertEqual(v.mode, .up); XCTAssertEqual(v.countdown.state, "over")
        XCTAssertEqual(legHalf(brgToMark: 90.5, twd: 0), .down); XCTAssertEqual(legHalf(brgToMark: 355, twd: 0), .up)
    }

    func testTheSourceSaysWhenTheTideIsMissing() throws {
        let polar = try Polar.bundled(), mark = ll(0, 2000)
        let v = laylineView(boat: ll(300, 0), cog: 318, sog: 6, hdg: 318, mark: (mark.lat, mark.lon), wind: Wind(twd: 0, tws: 12),
                            polar: polar, current: { _, _, _ in nil }, t: 0)
        XCTAssertEqual(v.source, "tide missing on part of the line")
    }

    /// The lines reach back to about the boat: a tide missing miles beyond her is not "missing" (as laylines.js).
    func testTideMissingFarAwayIsNotMissing() throws {
        let polar = try Polar.bundled(), mark = ll(0, 2000), m = mark
        let near: @Sendable (Double, Double, Double) -> (e: Double, n: Double)? = { lat, lon, _ in
            hypot((lon - m.lon) * 111_320 * cos(m.lat * .pi / 180), (lat - m.lat) * 111_320) > 3000 ? nil : (e: 0, n: 0)
        }
        let v = laylineView(boat: ll(0, 1000), cog: 318, sog: 6, hdg: 318, mark: (mark.lat, mark.lon), wind: Wind(twd: 0, tws: 12),
                            polar: polar, current: near, t: 0)
        XCTAssertEqual(v.source, "tide")
    }
}
