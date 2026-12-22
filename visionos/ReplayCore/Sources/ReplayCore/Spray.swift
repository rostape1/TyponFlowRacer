import Foundation

// Bow spray, the 3D page's rules (static/js/spray.js), so the headset throws the same spray as the browser:
// when the bow slams, how much and which way, each puff's flight, and how wet it leaves her. Held to the page
// by SprayTests (fixture: make_spray_fixture.mjs; regenerate it when spray.js changes). The app draws the puffs.
// Frames: the boat's, metres, x starboard, y up, z aft (the stem at z -7); twa in degrees, + wind from starboard.
public enum Spray {
    public static let drag = 1.4, gravity = 9.0, cooldown = 0.35, dry = 25.0, steadyRate = 30.0, rmsSeconds = 8.0, ahead = 6.5

    /// The water at the bow against the hull, carried frame to frame (slamStep in spray.js).
    public struct Bow: Sendable { public var hb: Double?; public var rms: Double?; public init() {} }

    /// How fast the water at the bow rises (hb: the sea's height `ahead` m before the stem less her heave), over
    /// her own recent rises.
    public static func slam(_ st: inout Bow, hb: Double, dt: Double) -> Double {
        let rise = st.hb == nil || dt <= 0 ? 0 : (hb - st.hb!) / dt
        st.hb = hb
        if let r = st.rms { st.rms = (r * r + (rise * rise - r * r) * (1 - exp(-dt / rmsSeconds))).squareRoot() }
        else { st.rms = max(0.1, abs(rise)) }
        return rise / max(0.05, st.rms!)
    }

    public struct Drive: Sendable, Equatable {
        public let lee, to: Int                  // the leeward side, the side the spray goes (+1 starboard, 0 none)
        public let ax, az: Double                // the air past her, m/s, her frame
        public let blow, go, steady, hit: Double
    }
    public static func drive(kn: Double, wind: Double, twa: Double, slam: Double) -> Drive {
        let a = twa * .pi / 180, ms = 0.5144
        let lee = sin(a) > 0.1 ? -1 : sin(a) < -0.1 ? 1 : 0
        let to = abs(twa) < 75 ? -lee : lee
        let blow = min(1, max(0, (wind - 6) / 14)), go = min(1, max(0, (kn - 4.5) / 4)) * (0.35 + 0.65 * max(0, cos(a)))
        let hit = max(0, slam - 1.7) * go * min(1, max(0, (wind - 9) / 8))
        return Drive(lee: lee, to: to, ax: -sin(a) * wind * ms, az: cos(a) * wind * ms + kn * ms,
                     blow: blow, go: go, steady: steadyRate * go * blow, hit: hit)
    }

    /// A burst's strength (0..1) and size in puffs.
    public static func burst(hit: Double) -> (k: Double, n: Int) {
        let k = min(1, hit / 1.5)
        return (k, Int((40 + 110 * k).rounded(.toNearestOrAwayFromZero)))
    }

    public struct Puff: Sendable { public var p: SIMD3<Double>; public var v: SIMD3<Double>; public var life, size: Double; public var age = 0.0 }
    /// One puff thrown from the stem: k how hard, to the side it favours (0: either), kn her speed, rnd 0..1.
    public static func puff(k: Double, to: Int, kn: Double, rnd: () -> Double) -> Puff {
        let t = Double(to == 0 ? 1 : to)
        let side = rnd() < (to != 0 ? 0.75 : 0.5) ? t : -t, u = rnd()
        let p = SIMD3(side * (0.15 + 0.35 * u), 0.15 + 0.3 * rnd(), -7.0 + 1.6 * u)
        let up = (1.5 + 4.5 * k) * (0.6 + 0.6 * rnd())
        let vx = side * (1.2 + 3.5 * k) * (0.5 + rnd())
        let vz = kn * 0.5144 * (0.4 + 0.5 * rnd()) + 0.5 * rnd()
        let life = 0.6 + 0.8 * k * rnd() + 0.3 * rnd(), size = 0.1 + 0.14 * rnd() + 0.16 * k
        return Puff(p: p, v: SIMD3(vx, up, vz), life: life, size: size)
    }

    /// One step of a puff's flight; false once it is back in the sea.
    public static func fly(_ f: inout Puff, dt: Double, ax: Double, az: Double) -> Bool {
        let d = 1 - exp(-dt * drag)
        f.v.x += (ax - f.v.x) * d; f.v.z += (az - f.v.z) * d; f.v.y -= gravity * dt
        f.p += f.v * dt
        return f.p.y >= -0.1
    }

    /// Wet [port, stbd] 0..1: a burst soaks the side it went (0 counts as starboard), splashes the other.
    public static func wetBurst(_ wet: inout [Double], to: Int, k: Double) {
        let s = (to == 0 ? 1 : to) > 0 ? 1 : 0
        wet[s] = min(1, wet[s] + 0.35 * k); wet[1 - s] = min(1, wet[1 - s] + 0.08 * k)
    }
    public static func wetDry(_ wet: inout [Double], dt: Double) { for s in 0..<2 { wet[s] *= exp(-dt / dry) } }
}

/// The spray at one bow over time (sea3d.js makeWake's tick): steady puffs at speed in a breeze, a burst when
/// she slams (one per `cooldown`), each puff flown until it falls back or its life ends. The app draws `puffs`.
public struct SprayPool: Sendable {
    public private(set) var puffs: [Spray.Puff] = []
    public var wet: [Double] = [0, 0]
    public let capacity: Int
    private var steady = 0.0, cooldown = 0.0
    private var seed: UInt64
    public init(capacity: Int = 600, seed: UInt64 = 1) { self.capacity = capacity; self.seed = seed }

    private mutating func emit(_ n: Int, k: Double, to: Int, kn: Double) {
        var s = seed                                              // a small fixed-seed generator: the page uses Math.random
        for _ in 0..<max(0, min(n, capacity - puffs.count)) {
            puffs.append(Spray.puff(k: k, to: to, kn: kn) {
                s = s &* 6364136223846793005 &+ 1442695040888963407
                return Double(s >> 11) / Double(UInt64(1) << 53)
            })
        }
        seed = s
    }
    /// One frame: dt real seconds; emit false (the page: zoomed in) flies the puffs already out but throws no more.
    public mutating func step(dt: Double, kn: Double, wind: Double, twa: Double, slam: Double, emit on: Bool = true) {
        guard dt > 0 else { return }
        let d = Spray.drive(kn: kn, wind: wind, twa: twa, slam: slam)
        if on {
            steady += dt * d.steady
            if d.hit > 0 && cooldown <= 0 {
                let b = Spray.burst(hit: d.hit)
                emit(b.n, k: b.k, to: d.to, kn: kn); cooldown = Spray.cooldown; Spray.wetBurst(&wet, to: d.to, k: b.k)
            }
            cooldown -= dt
            let n = Int(steady); steady -= Double(n); if n > 0 { emit(n, k: 0.3 * d.blow, to: d.to, kn: kn) }
        }
        Spray.wetDry(&wet, dt: dt)
        puffs = puffs.compactMap { f in
            var f = f
            f.age += dt
            guard f.age < f.life, Spray.fly(&f, dt: dt, ax: d.ax, az: d.az) else { return nil }
            return f
        }
    }
}
