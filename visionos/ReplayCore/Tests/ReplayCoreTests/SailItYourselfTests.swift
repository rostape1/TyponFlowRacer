import Foundation
import XCTest
@testable import ReplayCore

/// "Sail it yourself" (SailItYourself.swift) against the page's sail.js, and the app's own parts of it.
final class SailItYourselfTests: XCTestCase {
    private struct Fix: Decodable {
        struct Gun: Decodable { let t: Double, line: [[Double]], twd: Double }
        struct Fin: Decodable { let at: [Double], crs: Double }
        struct Step: Decodable { let i: Int, n: [Double], index: Int, key, text, line: String, act: String?, slow: Bool }
        struct Event: Decodable { let i: Int, e: String }
        let T0, DT, dt: Double, winds: [[Double]], legs: [Leg], gun: Gun, fin: Fin, start: [Double], steps: [Step], events: [Event]
    }
    private func fixture(_ name: String) throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")))
    }
    private func boat(_ f: Fix, _ plan: SailPlan) throws -> Sailing {
        // her log: three readings, for the heel
        let rows = [(45.0, 18.0), (90, 12), (150, 4)]
        let frames: [Frame?] = rows.map { Frame(lat: f.start[1], lon: f.start[0], hdg: $0.0, heel: $0.1, boom: 10, jib: 10, spin: nil) }
        var b = try Sailing(polar: Polar.bundled(), own: Track(dt: 1, frames: frames, wind: frames.map { _ in Wind(twd: 0, tws: 13) }), t0: 0, at: 0, lat0: f.start[1], lon0: f.start[0])
        b.start(hdg: 290, stw: 5, heel: 10, wind: plan.wind(at: f.T0))
        b.windAt = { plan.wind(at: $0) }
        let lat0 = 37.82
        b.current = { la, _, t in (e: 1.1 * sin(t / 1500), n: 0.4 + (la - lat0) * 20) }
        return b
    }

    /// The same course, the same robot: the same places, the same words, the same roundings, to the finish.
    func testSailsLikeThePage() throws {
        let f = try JSONDecoder().decode(Fix.self, from: fixture("sail"))
        let plan = SailPlan(gun: f.gun.t, legs: f.legs, at: f.fin.at, crs: f.fin.crs, t0: f.T0, dt: f.DT, wind: f.winds)
        var b = try boat(f, plan), h = Helmsman(), g = SailGuide(), events = [String]()
        let gun = StartGun(t: f.gun.t, line: f.gun.line, twd: f.gun.twd)
        var c = SailCourse(legs: f.legs, from: f.start, after: f.gun.t, at: f.fin.at, crs: f.fin.crs, gun: gun)
        let want = Dictionary(uniqueKeysWithValues: f.steps.map { ($0.i, $0) })
        var act = -99.0, t = f.T0, seen = 0
        for i in 0..<12_000 where c.done == nil {
            let auto = !(t >= 1300 && t < 1360), y = b.frame()
            let a = try XCTUnwrap(g.update(b, t: t, now: t, at: c.target, shore: t >= 1420 && t < 1421, turning: h.turning?.kind, gun: gun, early: c.early, auto: auto))
            if let w = want[i] {
                seen += 1
                for (k, v) in [y.lat, y.lon, b.s.hdg, b.s.stw, b.s.heel, b.s.boom, b.s.jib, h.wheel].enumerated() {
                    XCTAssertEqual(v, w.n[k], accuracy: k < 2 ? 1e-7 : 1e-3, "step \(i), number \(k)")
                }
                XCTAssertEqual(a.key, w.key, "step \(i)"); XCTAssertEqual(a.banner, w.text, "step \(i)"); XCTAssertEqual(a.line, w.line, "step \(i)")
                XCTAssertEqual(a.act, w.act, "step \(i)"); XCTAssertEqual(a.slow, w.slow, "step \(i)"); XCTAssertEqual(c.index, w.index, "step \(i)")
            }
            let back = c.early || a.key == "over", w = b.wind!, p = b.polar
            if let what = a.act, h.turning == nil, t - act > 20 {
                h.turn(twa: b.twa, beat: (p.targets(tws: w.tws, up: true).twa, p.targets(tws: w.tws, up: false).twa), act: what); act = t
            }
            if auto { b.autoTrim(f.dt) } else if t == 1300 { b.trim(jib: 9, main: 0) } else if t == 1330 { b.trim(jib: -20, main: -20) }
            let keys = back ? 1 : h.turning != nil ? 0 : t >= 1700 && t < 1704 ? 1 : Double(a.dir) * 0.12
            b.step(seconds: f.dt, t: t, wheel: h.step(f.dt, twa: b.twa, keys: keys))
            let now = b.frame()
            if let e = c.update(t: t, lat: now.lat, lon: now.lon) { events.append("\(i) \(e)") }
            t += f.dt
            if testRun?.failureCount ?? 0 > 8 { return }                    // the first differences say it all
        }
        XCTAssertEqual(events, f.events.map { "\($0.i) \($0.e)" }); XCTAssertEqual(seen, f.steps.count); XCTAssertNotNil(c.done)
    }

    func testHandsOnAndNudge() {
        var h = Helmsman(); h.turn(twa: 45, beat: (40, 150)); XCTAssertEqual(h.turning?.kind, "Tacking")
        h.handsOn(0.6); XCTAssertNil(h.turning); XCTAssertEqual(h.wheel, 0.6)
        for _ in 0..<20 { _ = h.step(0.1, twa: 50) }                       // let go: the wheel comes back and he holds her there
        XCTAssertEqual(h.hold, 50); XCTAssertEqual(h.wheel, 0, accuracy: 1e-9)
        h.nudge(5, twa: 50); XCTAssertEqual(h.hold, 55); XCTAssertGreaterThan(h.step(0.1, twa: 50), 0)
    }

    func testShore() throws {
        // 2 rows of 8 cells: the top row's third cell is land
        let json = #"{"grid":{"south":37,"north":37.2,"west":-122,"east":-121.2,"resolution":0.1,"rows":2,"cols":8,"data":"AAQ="}}"#
        let s = try XCTUnwrap(Shore(json: Data(json.utf8)))
        XCTAssertTrue(s.land(lat: 37.15, lon: -121.75)); XCTAssertFalse(s.land(lat: 37.05, lon: -121.75)); XCTAssertFalse(s.land(lat: 37.15, lon: -121.65)); XCTAssertFalse(s.land(lat: 50, lon: 0))
        XCTAssertTrue(s.ahead(lat: 37.0995, lon: -121.75, east: 0, north: 6)); XCTAssertFalse(s.ahead(lat: 37.0995, lon: -121.75, east: 0, north: -6))
        XCTAssertNil(Shore(json: Data("{}".utf8)))
    }

    func testRateEases() {
        var r = SailRate(); for _ in 0..<10 { _ = r.step(0.1, want: 10, ease: false) }
        XCTAssertEqual(r.now, 7, accuracy: 1e-9); XCTAssertEqual(r.step(0.1, want: 10, ease: true), 2); XCTAssertEqual(r.step(0.1, want: 1, ease: true), 1)
    }

    func testResults() {
        let card = FinishCard(t: 200, headline: nil, rows: [.init(name: "X", seconds: 50, metres: nil), .init(name: "Z", seconds: -20, metres: nil)])
        XCTAssertEqual(sailResults(mine: 230, card: card).map(\.name), ["Z", "The real Typon", "You", "X"])
    }

    func testClockRunsOnWhileYouSail() {
        var c = ReplayClock(start: 0, end: 10, speed: 1); c.open = true; c.seek(to: 9); c.play(); c.advance(by: 5)
        XCTAssertEqual(c.t, 14); XCTAssertTrue(c.playing); XCTAssertEqual(c.fraction, 1)
        c.open = false; c.seek(to: c.t); XCTAssertEqual(c.t, 10)
    }

    func testCallerSaysWhatMattersAndNoMore() {
        let none = LaylineView(mode: .up, port: nil, stbd: nil, countdown: Countdown(state: "none", s: nil, m: nil, text: ""), source: "")
        func a(_ key: String, _ text: String, act: String? = nil, dir: Int = 0) -> SailAdvice { SailAdvice(key: key, text: text, dir: dir, act: act, line: "", slow: false, laylines: none) }
        var c = SailCaller()
        XCTAssertEqual(c.next(a("start", "100 m to the line"), event: nil, toGun: 59.8, now: 0), "60 seconds")
        XCTAssertNil(c.next(a("start", "90 m to the line"), event: nil, toGun: 58, now: 2))
        XCTAssertEqual(c.next(a("start", ""), event: nil, toGun: -0.1, now: 60), "Gun!")
        XCTAssertNil(c.next(a("higher", "POINT HIGHER", dir: -1), event: nil, toGun: -5, now: 65))                 // too soon to nag
        XCTAssertEqual(c.next(a("higher", "POINT HIGHER", dir: -1), event: nil, toGun: -15, now: 75), "Point higher, to port")
        XCTAssertEqual(c.next(a("layline", "TACK NOW", act: "tack"), event: nil, toGun: -16, now: 76), "Tack now")
        XCTAssertNil(c.next(a("layline", "TACK NOW", act: "tack"), event: nil, toGun: -17, now: 77))
        XCTAssertEqual(c.next(a("turning", "Tacking…"), event: "Top mark rounded", toGun: -18, now: 78), "Top mark rounded")
    }

    /// Every race on the website, sailed by a robot that presses Tack when told and nudges her as the arrows say, at 10x,
    /// off the land, in its tide: it finishes them all. (Files from before the sailing plan are refused, and skipped here.)
    func testEveryRaceCanBeSailed() throws {
        let races = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../static/races").standardized
        let dir = ProcessInfo.processInfo.environment["VISION_RACES"].map { URL(fileURLWithPath: $0) } ?? races.appendingPathComponent("vision")
        let shore = try XCTUnwrap(Shore(json: Data(contentsOf: races.appendingPathComponent("bay_shore.json"))))
        // all eleven take minutes unoptimised: the two shortest here, all of them with VISION_RACES=<folder> swift test -c release -Xswiftc -enable-testing
        let all = ProcessInfo.processInfo.environment["VISION_RACES"] != nil
        var sailed = 0
        for file in try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil).sorted(by: { $0.path < $1.path })
        where file.pathExtension == "json" && !["index", "models"].contains(file.deletingPathExtension().lastPathComponent)
            && (all || ["BBS2026-R2", "BBS2026-R4"].contains(file.deletingPathExtension().lastPathComponent)) {
            let race = try JSONDecoder().decode(RaceFile.self, from: Data(contentsOf: file)), own = race.replay.boats[try XCTUnwrap(race.boats.firstIndex { $0.own })]
            guard let plan = race.course?.sail else {
                XCTAssertThrowsError(try SailSession(race: race, own: own, t: race.replay.t0)) { XCTAssertEqual($0 as? HelmError, .noCourse) }; continue
            }
            let tide = (try? Data(contentsOf: races.appendingPathComponent("tide/\(race.id).json"))).flatMap { try? JSONDecoder().decode(RaceTide.self, from: $0) }
            let s = try SailSession(race: race, own: own, t: race.replay.t0, tide: tide, shore: shore)
            XCTAssertTrue(s.fresh); XCTAssertNotNil(s.advice)
            s.want = 10
            var t = s.t0, acted = -99.0, nudged = 0.0, ground = 0.0, real = 0.0; let dt = 0.1, limit = plan.gun + 3 * (race.course!.card.t - plan.gun)
            while s.results == nil, t < limit {
                let h = dt * s.pace(dt, t: t); s.step(seconds: dt, from: t, by: h); t += h; real += dt
                guard let a = s.advice else { continue }
                if s.aground { ground += h }
                if a.key == "over" || a.key == "early" { let off = wrap180(s.sailing.wind!.twd + 180 - s.sailing.s.hdg); if real - nudged > 1, abs(off) > 6 { s.nudge(off > 0 ? 3 : -3); nudged = real } }
                else if a.act != nil { if s.helmsman.turning == nil, t - acted > 20 { s.goAbout(); acted = t } }
                else if a.key != "aground", a.dir != 0, s.helmsman.turning == nil, real - nudged > 1 { s.nudge(a.dir); nudged = real }
            }
            XCTAssertNotNil(s.results, "\(race.id): did not finish, mark \(s.course.index + 1) of \(plan.legs.count), \(s.advice?.banner ?? "")")
            if all {
                print("sailed", race.id, Int((t - plan.gun) / 60), "min, Typon", Int((race.course!.card.t - plan.gun) / 60), "aground", Int(ground), "s, real", Int(real / 60), "min, land at a mark", plan.legs.filter { shore.land(lat: $0.at[1], lon: $0.at[0]) }.count)
            }
            sailed += 1
        }
        print("sailed \(sailed) races")
    }

    /// The buttons: a tap turns her 3°, the sheets stop the crew, hands on the wheel steer, and let go he holds her there.
    func testTheButtons() throws {
        let f = try JSONDecoder().decode(Fix.self, from: fixture("sail")), deg = 1 / 111_320.0
        let frames: [Frame?] = (0..<400).map { Frame(lat: 37.82 + 3 * deg * Double($0), lon: -122.42, hdg: 0, heel: 15, boom: 10, jib: 13, spin: nil) }
        let track = Track(dt: 1, frames: frames, wind: frames.map { _ in Wind(twd: 315, tws: 13) })
        let plan = SailPlan(gun: 60, legs: f.legs, at: f.fin.at, crs: 80, t0: 0, dt: 10, wind: [[315, 13], [315, 13]])
        func race(_ p: SailPlan?) -> RaceFile {
            RaceFile(version: 1, id: "X", label: "", day: "", span: "", board: Board(cx: 0, cy: 0, scale: 1, half: [1, 1], south: 1, boatScale: 1, metres: 1, bridgeVex: 1), boats: [],
                     replay: Replay(t0: 0, t1: 399, boats: [track]), sun: nil, sky: nil, segments: nil, highlights: nil, pitch: nil,
                     course: Course(marks: [], legs: nil, start: [[-122.43, 37.9], [-122.41, 37.9]], finish: [], card: FinishCard(t: 390, headline: nil, rows: []), sail: p))
        }
        XCTAssertThrowsError(try SailSession(race: race(nil), own: track, t: 0))
        let s = try SailSession(race: race(plan), own: track, t: 200)
        XCTAssertFalse(s.fresh); XCTAssertEqual(s.t0, 200)
        var t = s.t0
        func run(_ secs: Double) { let end = t + secs; while t < end { s.step(seconds: 0.05, from: t, by: 0.05); t += 0.05 } }
        run(10); let was = s.sailing.s.hdg; XCTAssertEqual(abs(wrap180(was)), 0, accuracy: 1)
        s.nudge(1); run(10); XCTAssertEqual(wrap180(s.sailing.s.hdg - was), 3, accuracy: 0.6)
        s.trim(jib: 2, main: 0); XCTAssertFalse(s.autoTrim); XCTAssertTrue(s.news.contains("AUTO TRIM OFF")); s.setAutoTrim(true)
        s.rimHeld = true; s.grip(0.5); run(2); XCTAssertEqual(s.wheel, 0.5); s.rimHeld = false; run(6); XCTAssertEqual(s.wheel, 0, accuracy: 0.05)
        XCTAssertEqual(s.about, "tack"); let side = s.sailing.s.side; s.goAbout(); run(30); XCTAssertEqual(s.sailing.s.side, -side)
        XCTAssertEqual(s.frame().jib, Double(-side) * s.sailing.s.jib, accuracy: 0.5)
        s.holds = false; s.centre(); s.nudge(1); run(5); XCTAssertEqual(s.wheel, 1 / 6.0, accuracy: 1e-9)          // the wheel stays where you leave it
    }
}
