import Foundation

// The sound of sailing her (the Vision app; the 3D page has none): the wind in the rig, the water past the
// hull, a splash when the bow slams, the winch's ratchet while the genoa is ground in, the genoa flogging as
// it crosses. SoundMix turns the moment into levels; SoundSynth makes them from noise, so there are no audio
// files to ship. Foundation only, so both are tested on Linux (SoundTests); the app plays SoundSynth through
// AVAudioEngine (SoundEngine.swift).

/// The moment, as the sound needs it.
public struct SoundMoment: Sendable, Equatable {
    /// the apparent wind and her speed through the water, knots
    public var aws: Double
    public var stw: Double
    /// the bow's slam this frame (Spray.slam: the water's rise at the bow, in its usual spread)
    public var slam: Double
    /// the genoa being ground in (the winch handle turning)
    public var grinding: Bool
    /// how hard the genoa shakes, 0...1
    public var flog: Double
    /// 1 immersed, less in the diorama (a model on the table, heard from across the room)
    public var near: Double
    public init(aws: Double, stw: Double, slam: Double = 0, grinding: Bool = false, flog: Double = 0, near: Double = 1) {
        self.aws = aws; self.stw = stw; self.slam = slam; self.grinding = grinding; self.flog = flog; self.near = near
    }
    /// the apparent wind from the true wind's speed (knots) and angle off the bow (degrees) and her speed
    public static func apparent(tws: Double, twa: Double, stw: Double) -> Double {
        let a = twa * .pi / 180
        return (tws * tws + stw * stw + 2 * tws * stw * cos(a)).squareRoot()
    }
}

/// How loud each sound is (0...1) and how it is coloured. splash is a one-shot: SoundSynth starts a splash of
/// that size when it is over zero.
public struct SoundLevels: Sendable, Equatable {
    public var wind = 0.0, windHz = 400.0
    public var water = 0.0, waterHz = 600.0
    public var splash = 0.0
    /// the ratchet: clicks a second, and how loud
    public var clicks = 0.0, click = 0.0
    public var flog = 0.0
    public init() {}
}

public enum SoundMix {
    /// slams under this (in the bow's usual spread) make no splash
    public static let slamFrom = 2.0
    public static func levels(_ m: SoundMoment) -> SoundLevels {
        var l = SoundLevels()
        let near = min(max(m.near, 0), 1), aws = max(m.aws, 0), stw = max(m.stw, 0)
        l.wind = near * 0.5 * pow(min(aws / 25, 1), 1.5)                 // a whisper at 5 kn, a roar at 25
        l.windHz = min(300 + 60 * aws, 2_500)                               // brighter as it blows harder
        l.water = near * 0.45 * pow(min(stw / 9, 1), 1.2)
        l.waterHz = min(400 + 120 * stw, 2_000)
        if m.slam > slamFrom { l.splash = near * 0.8 * min((m.slam - slamFrom) / 3, 1) * min(stw / 4, 1) }
        if m.grinding { l.clicks = 14; l.click = near * 0.3 }
        l.flog = near * 0.4 * min(max(m.flog, 0), 1) * min(aws / 12, 1)
        return l
    }
}

/// The sounds, made from noise. set() from the main thread each frame, render() on the audio thread: the levels
/// are eased per sample (about 0.15 s) so a frame's step never clicks. The two threads share plain numbers; a
/// read of a level half-way through its update only colours one buffer.
public final class SoundSynth: @unchecked Sendable {
    public let rate: Double
    private var target = SoundLevels(), now = SoundLevels()
    private var pendingSplash = 0.0
    private var seed: UInt32
    private var windA = 0.0, windB = 0.0, gust = 0.0, gustTo = 1.0, gustLeft = 0
    private var waterLo = 0.0, waterHi = 0.0, swish = 0.0
    private var splashEnv = 0.0, splashA = 0.0
    private var clickWait = 0.0, clickEnv = 0.0, clickLo = 0.0
    private var flogA = 0.0, flogPhase = 0.0
    /// how many ratchet clicks so far (for the tests)
    public private(set) var clickCount = 0

    public init(sampleRate: Double, seed: UInt32 = 0x5eed) { rate = sampleRate; self.seed = seed == 0 ? 1 : seed }

    public func set(_ l: SoundLevels) {
        target = l
        if l.splash > 0 { pendingSplash = max(pendingSplash, l.splash) }
    }

    private func noise() -> Double {                                       // xorshift32, -1...1
        seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5
        return Double(seed) / Double(UInt32.max) * 2 - 1
    }
    /// a one-pole low-pass's coefficient for a corner at hz
    private func pole(_ hz: Double) -> Double { 1 - exp(-2 * .pi * hz / rate) }

    public func render(_ out: UnsafeMutableBufferPointer<Float>) {
        let ease = 1 - exp(-1 / (0.15 * rate)), t = target
        if pendingSplash > 0 { splashEnv = max(splashEnv, pendingSplash); pendingSplash = 0 }
        let splashDecay = exp(-1 / (0.35 * rate)), clickDecay = exp(-1 / (0.004 * rate))
        for i in 0..<out.count {
            now.wind += (t.wind - now.wind) * ease; now.windHz += (t.windHz - now.windHz) * ease
            now.water += (t.water - now.water) * ease; now.waterHz += (t.waterHz - now.waterHz) * ease
            now.click += (t.click - now.click) * ease; now.flog += (t.flog - now.flog) * ease
            // wind: noise through two low-passes, gusting (a new gust every 1-4 s, eased toward)
            if gustLeft <= 0 { gustTo = 0.6 + 0.4 * (noise() * 0.5 + 0.5); gustLeft = Int(rate * (1 + 3 * (noise() * 0.5 + 0.5))) }
            gustLeft -= 1; gust += (gustTo - gust) * (1 / rate)
            let wp = pole(now.windHz * (0.7 + 0.5 * gust))
            windA += (noise() - windA) * wp; windB += (windA - windB) * wp
            var s = now.wind * gust * windB * 2.2 / wp.squareRoot()
            // water: a band of noise round waterHz, swelling and falling with the waves (about every 2 s)
            let n = noise()
            waterLo += (n - waterLo) * pole(now.waterHz * 2); waterHi += (n - waterHi) * pole(now.waterHz / 2)
            swish += 2 * .pi * 0.45 / rate
            if swish > 2 * .pi { swish -= 2 * .pi }
            s += now.water * (0.75 + 0.25 * sin(swish)) * (waterLo - waterHi) * 2.5
            // splash: a burst of noise, dying away over a third of a second
            if splashEnv > 1e-4 {
                splashA += (noise() - splashA) * pole(1_800)
                s += splashEnv * splashA * 2.5
                splashEnv *= splashDecay
            }
            // the ratchet: a short tick of bright noise, t.clicks a second
            if t.clicks > 0 {
                clickWait -= 1 / rate
                if clickWait <= 0 { clickEnv = 1; clickWait += 1 / t.clicks; clickCount += 1 }
            } else { clickWait = 0 }
            if clickEnv > 1e-4 {
                let c = noise(); clickLo += (c - clickLo) * pole(3_000)
                s += now.click * clickEnv * (c - clickLo)
                clickEnv *= clickDecay
            }
            // flogging: the genoa's cloth cracking about 9 times a second
            if now.flog > 1e-4 {
                flogPhase += 2 * .pi * 9 / rate
                if flogPhase > 2 * .pi { flogPhase -= 2 * .pi }
                flogA += (noise() - flogA) * pole(900)
                s += now.flog * pow(0.5 + 0.5 * sin(flogPhase), 3) * flogA * 3
            }
            out[i] = Float(tanh(s))                                        // never past full scale
        }
    }
}
