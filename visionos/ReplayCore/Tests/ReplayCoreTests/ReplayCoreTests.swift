import Foundation
import XCTest
@testable import ReplayCore

final class ReplayCoreTests: XCTestCase {
    struct Expected: Decodable {
        let boat: Int; let t, lat, lon, hdg, heel, boom, jib: Double; let spin: Double?
    }
    struct Fixture: Decodable { let race: RaceFile; let expected: [Expected] }

    func fixture(_ name: String) throws -> Fixture {
        let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    // The app's boats against the 3D page's own stateAt between the exported frames (make_fixture.mjs): the
    // frames are 2 s apart for Typon and 5 s for rivals, so a little error is expected; a big one means the
    // export or the interpolation drifted (P20). An angle can still be far off now and then: where the page's
    // track steps (a nearly stopped boat swinging round between two fixes), the frames ease through it; at
    // most 1% of the samples may. The worst case is printed for the record.
    func parity(_ name: String, metres: Double, degrees: Double) throws {
        let fx = try fixture(name), r = fx.race.replay
        var worstM = 0.0, worstDeg = 0.0, spinMismatch = 0, missing = 0, offAngle = 0
        for e in fx.expected {
            guard let s = r.boats[e.boat].state(at: e.t, t0: r.t0) else { missing += 1; continue }
            let m = hypot((s.lat - e.lat) * 111_320, (s.lon - e.lon) * 111_320 * cos(e.lat * .pi / 180))
            worstM = max(worstM, m)
            let deg = max(abs(wrap180(s.hdg - e.hdg)), abs(s.heel - e.heel), abs(s.boom - e.boom), abs(s.jib - e.jib))
            worstDeg = max(worstDeg, deg)
            if deg >= degrees { offAngle += 1 }
            if (s.spin == nil) != (e.spin == nil) { spinMismatch += 1 }
        }
        print("\(name): \(fx.expected.count) samples, worst \(String(format: "%.1f", worstM)) m and \(String(format: "%.1f", worstDeg))° (\(offAngle) past \(Int(degrees))°), kite up/down differs \(spinMismatch), missing \(missing)")
        XCTAssertGreaterThan(fx.expected.count, 50)
        XCTAssertLessThan(worstM, metres)
        XCTAssertLessThanOrEqual(offAngle, fx.expected.count / 100)
        XCTAssertLessThanOrEqual(spinMismatch, fx.expected.count / 50)
        XCTAssertLessThanOrEqual(missing, fx.expected.count / 50)
    }

    func testParityLoggedRace() throws { try parity("bbs-r5", metres: 3, degrees: 6) }
    func testParityTrackerRace() throws { try parity("lightship", metres: 8, degrees: 6) }

    func testAngles() {
        XCTAssertEqual(wrap180(190), -170, accuracy: 1e-9)
        XCTAssertEqual(wrap180(-190), 170, accuracy: 1e-9)
        XCTAssertEqual(angLerp(350, 10, 0.5), 0, accuracy: 1e-9)        // through north, not round by south
        XCTAssertEqual(angLerp(10, 350, 0.25), 5, accuracy: 1e-9)
    }

    func testMissingFrames() {
        let a = Frame(lat: 37.8, lon: -122.4, hdg: 0, heel: 0, boom: 10, jib: 10, spin: nil)
        let tr = Track(dt: 10, frames: [a, nil, a])
        XCTAssertNotNil(tr.state(at: 104, t0: 100))                       // nearer the frame it has
        XCTAssertNil(tr.state(at: 106, t0: 100))                          // past half way into the gap
        XCTAssertNil(tr.state(at: 99, t0: 100))                           // before the track
        XCTAssertNil(tr.state(at: 121, t0: 100))                          // after it
        XCTAssertEqual(tr.state(at: 120, t0: 100), a)                     // its last frame exactly
    }

    func testKiteOnlyEasedOnOneSide() {
        let a = Frame(lat: 0, lon: 0, hdg: 0, heel: 0, boom: 0, jib: 0, spin: 30)
        var b = a; b.spin = -30
        XCTAssertEqual(a.interpolated(to: b, 0.4).spin, 30)              // a gybe: no kite through the middle
        XCTAssertEqual(a.interpolated(to: b, 0.6).spin, -30)
        var c = a; c.spin = 50
        XCTAssertEqual(a.interpolated(to: c, 0.5).spin!, 40, accuracy: 1e-9)
    }

    func testBoardAndPose() throws {
        let fx = try fixture("lightship"), board = fx.race.board
        // the board's centre is (cx, cy) in Mercator
        let mid = board.point(lat: 37.8, lon: -122.5)
        XCTAssertLessThan(abs(mid.x), board.half[0] * 2)
        // north is -z, east is +x
        XCTAssertLessThan(board.point(lat: 37.9, lon: -122.5).z, mid.z)
        XCTAssertGreaterThan(board.point(lat: 37.8, lon: -122.4).x, mid.x)
        let model = BoatModel(pivots: [:], jibAxis: [0, 1, 0], boomMirror: true, asymKite: true, loa: 10.5, sheet: nil, mainsheet: nil, spinSheet: nil, axes: nil, wet: nil)
        var f = Frame(lat: 37.8, lon: -122.5, hdg: 90, heel: 15, boom: -20, jib: -12, spin: nil)
        var p = BoatPose(frame: f, model: model, board: board)
        XCTAssertEqual(p.yaw, -.pi / 2, accuracy: 1e-9)
        XCTAssertTrue(p.boomMirror && p.jibMirror && p.jibVisible && !p.spinVisible && p.crewMirror && !p.name0Visible)
        f.spin = 60; f.boom = 30
        p = BoatPose(frame: f, model: model, board: board)
        XCTAssertEqual(p.spin, 20 * .pi / 180, accuracy: 1e-9)          // (60 - 20) / 2 on the J/105's sprit
        XCTAssertTrue(p.spinVisible && !p.jibVisible && !p.crewMirror && p.name0Visible)
    }

    func testRopeColour() throws {                                   // the export's "#rrggbb", read
        let r = try JSONDecoder().decode(BoatModel.Rope.self, from: Data(##"{"r":0.008,"color":"#e4e2dc"}"##.utf8))
        XCTAssertEqual(r.rgb?[0] ?? 0, 0xe4 / 255.0, accuracy: 1e-9); XCTAssertEqual(r.rgb?[2] ?? 0, 0xdc / 255.0, accuracy: 1e-9)
        XCTAssertNil(BoatModel.Rope(r: 0.008, color: "white").rgb)
    }

    func testFirstFixZoomSunFollow() throws {
        let fx = try fixture("lightship"), r = fx.race.replay, board = fx.race.board
        let first = try XCTUnwrap(r.firstFix)
        XCTAssertGreaterThanOrEqual(first, r.t0)
        XCTAssertNotNil(r.boats.compactMap { $0.state(at: first, t0: r.t0) }.first)   // someone is on the water
        XCTAssertNil(r.boats.compactMap { $0.state(at: first - 3, t0: r.t0) }.first)  // and nobody a moment before
        // the boats shrink toward true size as the board zooms in, and never below it
        XCTAssertEqual(BoatPose.boatScale(board, zoom: 1), board.boatScale)
        XCTAssertLessThan(BoatPose.boatScale(board, zoom: 16), board.boatScale)
        XCTAssertEqual(BoatPose.boatScale(board, zoom: 1e6), board.metres)
        // the sun at noon in the south, at sunset in the west
        let noon = toSun(azimuth: 180, elevation: 50), west = toSun(azimuth: 270, elevation: 0)
        XCTAssertGreaterThan(noon.z, 0); XCTAssertGreaterThan(noon.y, 0)
        XCTAssertEqual(west.x, -1, accuracy: 1e-9)
        var f = Follow()
        f.move(toward: 1, 0, seconds: 0.5, snapBeyond: 10); XCTAssertGreaterThan(f.x, 0.9); XCTAssertLessThan(f.x, 1)
        f.move(toward: 50, 0, seconds: 0.01, snapBeyond: 10); XCTAssertEqual(f.x, 50)
    }

    func testRibbon() {
        let r = ribbon([(0, 0), (1, 0), (1, 1)], width: 0.2)
        XCTAssertEqual(r.points.count, 6); XCTAssertEqual(r.triangles.count, 12)
        // along +x the left side (seen from above, x east, z south) is +z... the two sides are width apart
        XCTAssertEqual(hypot(r.points[0][0] - r.points[1][0], r.points[0][1] - r.points[1][1]), 0.2, accuracy: 1e-9)
        XCTAssertEqual(r.points[0][0], 0, accuracy: 1e-9)
        // every triangle faces up (+y): counter-clockwise seen from above is clockwise in x-z with z south
        for t in stride(from: 0, to: r.triangles.count, by: 3) {
            let a = r.points[Int(r.triangles[t])], b = r.points[Int(r.triangles[t + 1])], c = r.points[Int(r.triangles[t + 2])]
            let crossY = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1])   // (b-a) x (c-a), its y
            XCTAssertGreaterThan(crossY, 0, "triangle \(t / 3) faces down")
        }
        XCTAssertTrue(ribbon([(0, 0)], width: 1).points.isEmpty)
    }

    func testViews() throws {
        XCTAssertEqual(try XCTUnwrap(circularMean([350, 10])), 0, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(circularMean([80, 100])), 90, accuracy: 1e-9)
        XCTAssertNil(circularMean([]))
        // a boat on heading c, turned by turnToAway(c), points away from you (-z)
        for c in [0.0, 45, 90, 200, 315] {
            let yaw = -c * .pi / 180, a = turnToAway(c) * .pi / 180
            let bow = (x: -sin(yaw), z: -cos(yaw))                           // (0,0,-1) turned by yaw about +y
            let x = bow.x * cos(a) + bow.z * sin(a), z = -bow.x * sin(a) + bow.z * cos(a)
            XCTAssertEqual(x, 0, accuracy: 1e-9); XCTAssertEqual(z, -1, accuracy: 1e-9)
        }
        // the focus lands on the anchor, whatever the turn and zoom
        let p = boardPlacement(focus: (0.1, -0.2), zoom: 50, turn: 37, anchor: (0, -2.5, -4))
        let a = 37 * Double.pi / 180, fx = 0.1 * 50, fz = -0.2 * 50
        XCTAssertEqual(p.x + fx * cos(a) + fz * sin(a), 0, accuracy: 1e-9)
        XCTAssertEqual(p.z - fx * sin(a) + fz * cos(a), -4, accuracy: 1e-9)
        XCTAssertEqual(p.y, -2.5)
        // the filter goes the short way round and gets most of the way in its time
        var f = AngleFilter(seconds: 2)
        f.move(toward: 350, by: 0.1); XCTAssertEqual(f.value, 350)
        f.move(toward: 20, by: 2)
        let v = try XCTUnwrap(f.value)
        XCTAssertTrue(v > 15 && v < 20, "\(v)")
        // the arrow's triangles face up
        let ar = arrowShape()
        for t in stride(from: 0, to: ar.triangles.count, by: 3) {
            let a = ar.points[Int(ar.triangles[t])], b = ar.points[Int(ar.triangles[t + 1])], c = ar.points[Int(ar.triangles[t + 2])]
            XCTAssertGreaterThan((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]), 0)
        }
        // Typon's speed and the race's mean wind from the fixture
        let fx2 = try fixture("bbs-r5"), r = fx2.race.replay
        let own = try XCTUnwrap(fx2.race.boats.firstIndex { $0.own })
        let wind = try XCTUnwrap(r.boats[own].meanWind)
        XCTAssertTrue(wind > 180 && wind < 300, "\(wind)")                  // the Bay's westerly
        let kn = try XCTUnwrap(r.boats[own].knots(at: (r.t0 + r.t1) / 2, t0: r.t0))
        XCTAssertTrue(kn > 2 && kn < 14, "\(kn)")
    }

    func testPitchMatchesThePage() throws {
        // the page's pitchAt on the same rows (node, replay3d.html's formula): P20
        let rows: [[Double]] = [[1000, 0.6, 2.8], [1030, 0.9, 3.1]]
        XCTAssertEqual(try XCTUnwrap(pitch(at: 1010, sec: 12.3, rows: rows)), 0.005988143790803732, accuracy: 1e-12)
        XCTAssertEqual(try XCTUnwrap(pitch(at: 1020, sec: 5.0, rows: rows)), -0.013228776123459629, accuracy: 1e-12)
        XCTAssertEqual(try XCTUnwrap(pitch(at: 2000, sec: 0, rows: rows)), 0.009861280744632727, accuracy: 1e-12)
        XCTAssertNil(pitch(at: 0, sec: 0, rows: nil))
    }

    func testClock() {
        var c = ReplayClock(start: 0, end: 100, speed: 10)
        c.advance(by: 1); XCTAssertEqual(c.t, 0)                         // paused: still
        c.play(); c.advance(by: 4); XCTAssertEqual(c.t, 40)
        c.advance(by: 10); XCTAssertEqual(c.t, 100); XCTAssertFalse(c.playing)
        c.play(); XCTAssertEqual(c.t, 0)                                   // from the start again
        c.seek(to: -5); XCTAssertEqual(c.t, 0)
    }
}

final class CrewTests: XCTestCase {
    func testTacking() {
        let fr: [Frame?] = [(350.0, 3.0), (350, 3), (10, -3), (30, -3), (30, -3)].map { Frame(lat: 0, lon: 0, hdg: $0.0, heel: 0, boom: $0.1, jib: $0.1, spin: nil) }
        let tr = Track(dt: 2, frames: fr, wind: nil)
        XCTAssertEqual(tr.smoothState(at: 104, t0: 100)!.hdg, 10, accuracy: 1e-9)       // through each frame
        let mid = tr.smoothState(at: 103, t0: 100)!.hdg
        XCTAssert(mid > 355 || mid < 5, "\(mid)")                                       // across north, not round the long way
        let c = tr.boomCross(near: 104, t0: 100)!
        XCTAssertEqual(c.t, 103, accuracy: 1e-9); XCTAssertEqual(c.side, -1)
        XCTAssertEqual(crewCrossing(at: 90, boom: 3, cross: c, delay: 0).side, 1)          // still on the old side
        XCTAssertEqual(crewCrossing(at: 103, boom: 0, cross: c, delay: 0).lift, 1, accuracy: 1e-9)
        XCTAssertEqual(crewCrossing(at: 110, boom: -3, cross: c, delay: 0).side, -1)
        XCTAssertTrue(sheeting(jib: 5, rate: 3).grinding); XCTAssertEqual(sheeting(jib: 20, rate: 0).sag, 0)
    }
}

final class TackTests: XCTestCase {
    func testCrossingsAndSpring() {
        let fr: [Frame?] = [3.0, 3, -3, -3, 3].map { Frame(lat: 0, lon: 0, hdg: 0, heel: 0, boom: $0, jib: $0, spin: nil) }
        XCTAssertEqual(Track(dt: 2, frames: fr, wind: nil).boomCrossings(t0: 100), [103, 107])
        var s = BoomSpring()
        XCTAssertEqual(s.follow(20, raceSeconds: 0.1), 20)           // the first call snaps
        var peak = -20.0
        for _ in 0..<100 { peak = max(peak, -s.follow(-20, raceSeconds: 0.03)) }
        XCTAssert(peak > 20.5 && peak < 26, "\(peak)")                 // over -20 a little, then back
        XCTAssertEqual(s.angle!, -20, accuracy: 0.2)
    }

    func testDisplayValues() {      // sailboat3d.js displayValues(6.1, 15.1, 42, 83): AWS 20.05298...
        let v = displayValues(spd: 6.1, tws: 15.1, twa: 42, pct: 83)
        XCTAssertEqual(v["AWS"]!, 20.05298331294986, accuracy: 1e-9)
        XCTAssertEqual(v["POLAR"], 83); XCTAssertEqual(v["BSP"], 6.1)
        XCTAssertNil(displayValues(spd: nil, tws: 15, twa: 40, pct: nil)["AWS"])
    }
}
