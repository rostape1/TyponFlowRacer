import XCTest
@testable import ReplayCore

final class SoundTests: XCTestCase {
    private func rms(_ l: SoundLevels, seconds: Double = 1, settle: Double = 0.6) -> (rms: Double, peak: Double, synth: SoundSynth) {
        let s = SoundSynth(sampleRate: 48_000)
        s.set(l)
        var buf = [Float](repeating: 0, count: Int(48_000 * settle))
        buf.withUnsafeMutableBufferPointer { s.render($0) }                // let the levels ease in
        buf = [Float](repeating: 0, count: Int(48_000 * seconds))
        buf.withUnsafeMutableBufferPointer { s.render($0) }
        let r = (buf.map { Double($0 * $0) }.reduce(0, +) / Double(buf.count)).squareRoot()
        return (r, Double(buf.map { abs($0) }.max() ?? 0), s)
    }

    func testCalmAndStillIsSilent() {
        let l = SoundMix.levels(SoundMoment(aws: 0, stw: 0))
        XCTAssertEqual(l.wind, 0); XCTAssertEqual(l.water, 0); XCTAssertEqual(l.splash, 0); XCTAssertEqual(l.clicks, 0)
        XCTAssertEqual(rms(l).peak, 0)
    }

    func testMoreWindAndSpeedIsLouderAndBrighter() {
        let a = SoundMix.levels(SoundMoment(aws: 8, stw: 4)), b = SoundMix.levels(SoundMoment(aws: 20, stw: 8))
        XCTAssertGreaterThan(b.wind, a.wind); XCTAssertGreaterThan(b.windHz, a.windHz)
        XCTAssertGreaterThan(b.water, a.water)
        XCTAssertLessThanOrEqual(SoundMix.levels(SoundMoment(aws: 60, stw: 20)).wind, 0.5)
        var wa = SoundLevels(); wa.wind = a.wind; wa.windHz = a.windHz
        var wb = SoundLevels(); wb.wind = b.wind; wb.windHz = b.windHz
        let ra = rms(wa).rms, rb = rms(wb).rms
        XCTAssertGreaterThan(rb, ra * 1.5, "\(ra) \(rb)")
        XCTAssertGreaterThan(ra, 0.005); XCTAssertLessThan(rb, 0.6)
    }

    func testTheDioramaIsQuieter() {
        let m = SoundMoment(aws: 15, stw: 6, slam: 4, grinding: true, flog: 1)
        var far = m; far.near = 0.3
        let a = SoundMix.levels(m), b = SoundMix.levels(far)
        XCTAssertEqual(b.wind, a.wind * 0.3, accuracy: 1e-12); XCTAssertEqual(b.splash, a.splash * 0.3, accuracy: 1e-12)
    }

    func testNeverPastFullScale() {
        var l = SoundLevels(); l.wind = 1; l.water = 1; l.splash = 1; l.clicks = 14; l.click = 1; l.flog = 1
        let r = rms(l)
        XCTAssertLessThanOrEqual(r.peak, 1); XCTAssertTrue(r.rms.isFinite)
    }

    func testASlamSplashesAndDiesAway() {
        XCTAssertEqual(SoundMix.levels(SoundMoment(aws: 15, stw: 6, slam: 1.5)).splash, 0)   // an ordinary wave: none
        let l = SoundMix.levels(SoundMoment(aws: 15, stw: 6, slam: 5))
        XCTAssertGreaterThan(l.splash, 0.5)
        var only = SoundLevels(); only.splash = l.splash
        let s = SoundSynth(sampleRate: 48_000)
        s.set(only)
        var first = [Float](repeating: 0, count: 4_800), later = first
        first.withUnsafeMutableBufferPointer { s.render($0) }
        var gap = [Float](repeating: 0, count: 48_000)
        s.set(SoundLevels())                                                  // the trigger is used once
        gap.withUnsafeMutableBufferPointer { s.render($0) }
        later.withUnsafeMutableBufferPointer { s.render($0) }
        let e = { (b: [Float]) in b.map { Double($0 * $0) }.reduce(0, +) }
        XCTAssertGreaterThan(e(first), e(later) * 100)
    }

    func testTheRatchetClicksAtItsRate() {
        let m = SoundMix.levels(SoundMoment(aws: 12, stw: 5, grinding: true))
        var l = SoundLevels(); l.clicks = m.clicks; l.click = m.click
        let s = rms(l, seconds: 1, settle: 0).synth
        XCTAssertEqual(Double(s.clickCount), m.clicks, accuracy: 1)
    }

    func testApparentWind() {
        XCTAssertEqual(SoundMoment.apparent(tws: 12, twa: 0, stw: 6), 18, accuracy: 1e-9)    // head to wind
        XCTAssertEqual(SoundMoment.apparent(tws: 12, twa: 180, stw: 6), 6, accuracy: 1e-9)   // dead downwind
    }
}

final class RimGripTests: XCTestCase {
    func testOnlyAHandOnTheRimHolds() {
        XCTAssertEqual(RimGrab.onRim([0.45, 0, 0], radius: 0.45)!, 0, accuracy: 1e-12)
        XCTAssertEqual(RimGrab.onRim([0, 0.4, 0.05], radius: 0.45)!, .pi / 2, accuracy: 1e-12)
        XCTAssertNil(RimGrab.onRim([0.2, 0, 0], radius: 0.45))                 // at the hub
        XCTAssertNil(RimGrab.onRim([0.45, 0, 0.3], radius: 0.45))              // in front of the wheel
        XCTAssertTrue(RimGrab.closed(tips: [[0.03, 0, 0], [0, 0.04, 0]], palm: [0, 0, 0]))
        XCTAssertFalse(RimGrab.closed(tips: [[0.03, 0, 0], [0, 0.12, 0]], palm: [0, 0, 0]))   // a finger out: open
    }

    func testOneHandTurnsItAsThePinchDoes() {
        var g = RimGrip(), one = WheelGrip(handAngle: 0.3, wheel: 0.2)
        XCTAssertEqual(g.update(hands: [1: 0.3], wheel: 0.2), 0.2)              // taking hold moves nothing
        for a in [0.5, 1.2, 2.0] {
            let w = g.update(hands: [1: a], wheel: 0)!
            XCTAssertEqual(w, one.wheel(handAngle: a), accuracy: 1e-12); one.follow(handAngle: a)
        }
        XCTAssertNil(g.update(hands: [:], wheel: 0))                             // let go
    }

    func testTwoHandsTurnItByTheirMeanAndChangingGripDoesNotJump() {
        var g = RimGrip()
        _ = g.update(hands: [0: .pi, 1: 0], wheel: 0)
        let w = g.update(hands: [0: .pi - 0.2, 1: -0.2], wheel: 0)!             // both down on the right: clockwise
        XCTAssertEqual(w, 0.2 / .pi, accuracy: 1e-12)
        XCTAssertEqual(g.update(hands: [0: .pi - 0.2], wheel: w), w)             // one lets go: still there
        XCTAssertEqual(g.update(hands: [0: 3.0], wheel: w)!, w - Self.short(3.0 - (.pi - 0.2)) / .pi, accuracy: 1e-12)
        // across the left's ±180°: the short way, no jump of a turn
        var h = RimGrip()
        _ = h.update(hands: [0: 3.1], wheel: 0)
        XCTAssertEqual(h.update(hands: [0: -3.1], wheel: 0)!, -(2 * .pi - 6.2) / .pi, accuracy: 1e-9)
    }
    private static func short(_ d: Double) -> Double { atan2(sin(d), cos(d)) }
}
