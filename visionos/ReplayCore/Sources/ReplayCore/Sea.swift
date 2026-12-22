import Foundation

// The sea the boats ride, as the 3D page's (static/js/sea3d.js and replay3d.html windTick): the same wave
// trains, sized from Typon's wind over the last 10 minutes, and the water moving past her at the replay speed,
// at most seaPace times her real speed. A copy of the page's numbers, so a test holds the two together (P20):
// SeaTests against the page's own seaHeight (Fixtures/sea.json, make_sea_fixture.mjs).

/// The wave trains: [heading off the wind (rad), length and height as fractions of the dominant wave's, phase].
public let seaWaves: [[Double]] = [[0, 1, 1, 0], [0.45, 0.73, 0.7, 1.7], [-0.5, 0.61, 0.6, 4.1], [0.2, 0.37, 0.35, 2.3],
                                   [-0.25, 0.29, 0.3, 5.2], [0.7, 0.21, 0.2, 0.9], [-0.8, 0.17, 0.18, 3.8]]

/// The water moves past Typon at most this many times her real speed (replay3d.html SEA_PACE).
public let seaPace = 6.0

/// The dominant wave from the true wind (knots): length L and height A (crest to mean), metres.
public func seaState(_ tws: Double?) -> (L: Double, A: Double) {
    let f = min(1.2, max(0.15, (tws ?? 8) / 20))
    return (3 + 9 * f, 0.05 + 0.13 * f)
}

/// How far the page raises its sea over the map's water so the deepest trough stays above it, metres.
public func seaLift(_ tws: Double?, amp: Double = 1) -> Double {
    seaState(tws).A * seaWaves.reduce(0) { $0 + $1[2] } * amp
}

/// The sea's height, metres, at x east and z south (metres in the sea's own frame), real time t (s), the waves
/// running downwind (twd, degrees from). Includes seaLift, as the page's.
public func seaHeight(x: Double, z: Double, t: Double, twd: Double?, tws: Double?, amp: Double = 1) -> Double {
    let (L, A) = seaState(tws), dir = ((twd ?? 240) + 180) * .pi / 180
    var h = 0.0
    for w in seaWaves {
        let k = 2 * .pi / (L * w[1]), a = dir + w[0]
        h += A * w[2] * sin(k * (sin(a) * x - cos(a) * z) - (9.81 * k).squareRoot() * t + w[3])
    }
    return h * amp + seaLift(tws, amp: amp)
}

extension Track {
    /// The wind the sea is made of: the mean of the track's true wind over the 10 minutes of race time up to t
    /// (a sea builds and eases slowly; a gust does not raise it). nil where the track carries no wind.
    public func seaWind(at t: Double, t0: Double) -> Wind? {
        guard let wind, !wind.isEmpty else { return nil }
        let i1 = min(wind.count - 1, Int(((t - t0) / dt).rounded(.down)))
        let i0 = max(0, Int(((t - 600 - t0) / dt).rounded(.up)))
        guard i1 >= 0, i0 <= i1 else { return nil }
        var n = 0.0, sum = 0.0, ex = 0.0, ey = 0.0
        for w in wind[i0...i1] {
            guard let w else { continue }
            n += 1; sum += w.tws; ex += sin(w.twd * .pi / 180); ey += cos(w.twd * .pi / 180)
        }
        guard n > 0 else { return nil }
        return Wind(twd: (atan2(ex, ey) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360), tws: sum / n)
    }

    /// The boat's velocity over the ground at t, metres a second (east, south), from 2 s either side.
    public func velocity(at t: Double, t0: Double) -> (east: Double, south: Double)? {
        guard let a = state(at: t - 2, t0: t0), let b = state(at: t + 2, t0: t0) else { return nil }
        let la = (a.lat + b.lat) / 2 * .pi / 180
        return ((b.lon - a.lon) * 111_320 * cos(la) / 4, -(b.lat - a.lat) * 111_320 / 4)
    }
}

/// Where the wave pattern is under Typon, and each boat's eased heave (replay3d.html windTick).
public struct SeaDrift: Sendable {
    /// metres east and south: the point of the sea under Typon
    public private(set) var at: (x: Double, z: Double) = (0, 0)
    private var heave: [Int: Double] = [:]
    public init() {}

    /// How many times her real speed the water moves past her: the replay's rate, at most seaPace; 0 paused.
    public static func pace(rate: Double) -> Double { min(seaPace, max(0, rate)) }

    /// Moves the pattern on by `seconds` of real time with Typon's velocity (m/s) at `pace`.
    public mutating func advance(velocity v: (east: Double, south: Double)?, seconds: Double, pace: Double) {
        guard let v else { return }
        at.x += v.east * seconds * pace; at.z += v.south * seconds * pace
    }

    /// Boat `k`'s heave, eased toward the sea's height `h` (metres): the faster the water goes past, the more
    /// (0.15 s at 1x, 0.9 s at 6x), so crossing the waves faster than life she rides through the chop. A first
    /// call, or seconds <= 0 (a seek), snaps to it.
    public mutating func heave(_ k: Int, toward h: Double, seconds: Double, pace: Double) -> Double {
        let v: Double
        if let p = heave[k], seconds > 0 { v = p + (h - p) * (1 - exp(-seconds / (0.15 * max(1, pace)))) } else { v = h }
        heave[k] = v
        return v
    }
}

// ---- the moving surface (sea3d.js makeSea's vertex shader, on the CPU: the app rewrites a mesh each frame) ----

/// One point of the sea's surface: how far the Gerstner waves move it (dx east, dz south) and lift it (h, with
/// no seaLift: the surface's mean is 0), and the slope of the height there (for the normal), metres.
public struct SeaPoint: Sendable, Equatable {
    public var dx, h, dz, slopeX, slopeZ: Double
    /// the surface's fold (the vertex shader's jac): 1 flat, under 1 where it bunches at a crest
    public var jac: Double = 1
}

/// The surface at x east, z south (metres in the sea's frame), as the page's vertex shader moves it: sharp
/// crests and broad troughs, each point running a little toward the crests. amp 0...1 (the page's uAmp times
/// its fade toward the disc's edge). h is seaHeight's, less seaLift. spacing: how far apart the mesh's points
/// are there (metres); a wave shorter than about three spacings fades out (gone under 1.5), as the page fades one shorter than a
/// few pixels, or it would draw as facets.
public func seaSurface(x: Double, z: Double, t: Double, twd: Double?, tws: Double?, amp: Double = 1, spacing: Double = 0) -> SeaPoint {
    let (L, A) = seaState(tws), dir = ((twd ?? 240) + 180) * .pi / 180, n = Double(seaWaves.count)
    var p = SeaPoint(dx: 0, h: 0, dz: 0, slopeX: 0, slopeZ: 0)
    guard amp > 0 else { return p }
    for w in seaWaves {
        let dx = sin(dir + w[0]), dz = -cos(dir + w[0])
        let len = L * w[1]
        let k = 2 * .pi / len, a = A * w[2] * amp * (spacing > 0 ? smoothstep(1.5 * spacing, 3 * spacing, len) : 1)
        if a == 0 { continue }
        let ph = k * (dx * x + dz * z) - (9.81 * k).squareRoot() * t + w[3]
        let q = min(0.6 / (k * A * w[2] * n), 1.5) * a, c = cos(ph)
        p.dx += q * dx * c; p.dz += q * dz * c; p.h += a * sin(ph)
        p.slopeX += a * k * c * dx; p.slopeZ += a * k * c * dz
        p.jac -= q * k * sin(ph)
    }
    return p
}

/// The fold at a point (sea3d.js seaFold).
public func seaFold(x: Double, z: Double, t: Double, twd: Double?, tws: Double?, amp: Double = 1) -> Double {
    seaSurface(x: x, z: z, t: t, twd: twd, tws: tws, amp: amp).jac
}

/// White water (sea3d.js FOAM and seaFoam): where the surface folds at a crest from 12 knots, in streaks, and
/// white caps on the highest crests from 13. jac: the fold there; h: the waves' height at full size, less seaLift.
public enum Foam {
    public static let j0 = 0.82, j1 = 0.55, tws = 12.0, span = 10.0, most = 0.85, streak = 0.45
    public static let cap0 = 0.75, cap1 = 1.0, capH = 2.2, capTws = 13.0, capSpan = 9.0, capMost = 0.8
    /// the foam's colour, as the page mixes toward it
    public static let white = 0.95
}

public func seaFoam(jac: Double, h: Double, x: Double, z: Double, tws: Double?) -> Double {
    let A = seaState(tws).A, w = tws ?? 8
    let streak = 0.5 + (sin((x * 1.7 + z * 2.3) * 1.3 + h * 9) + sin((-x * 2.1 + z * 1.1) * 0.9) + sin((x * 0.6 - z * 2.4) * 1.1)) / 6
    let foam = smoothstep(Foam.j0, Foam.j1, jac) * min(max((w - Foam.tws) / Foam.span, 0), Foam.most) * (1 - Foam.streak + Foam.streak * streak)
    return max(foam, smoothstep(Foam.cap0, Foam.cap1, h / (A * Foam.capH)) * min(max((w - Foam.capTws) / Foam.capSpan, 0), Foam.capMost))
}

/// Drifting foam (sea3d.js DRIFT_FOAM and seaDrift): the streaks old white water leaves, lying along the wind and
/// staying with the water (drifting downwind at `drift` of the wind's speed), so the boat sails past them at her own
/// speed: what makes her look under way at 1x. From `tws` knots, more over `span`, at most `most` white.
public enum DriftFoam {
    public static let tws = 6.0, span = 14.0, most = 0.75, drift = 0.03
    public static let s0 = 0.55, s1 = 0.75, p0 = 0.3, p1 = 0.6, l0 = 0.35, l1 = 0.6, evolve = 0.01
}

public func seaDrift(x: Double, z: Double, t: Double, twd: Double?, tws: Double?) -> Double {
    let F = DriftFoam.self, w = tws ?? 8, dir = ((twd ?? 240) + 180) * Double.pi / 180, dx = sin(dir), dz = -cos(dir)
    let amt = min(max((w - F.tws) / F.span, 0), 1) * F.most
    if !(amt > 0) { return 0 }
    let v = F.drift * w * 0.5144 * t, al = (x * dx + z * dz) - v, ac = -x * dz + z * dx
    let st = 0.5 + (sin(ac * 0.93 + al * 0.11) + sin(ac * 1.71 - al * 0.07 + 2.1) + sin(ac * 0.47 + al * 0.05 + 4.3)) / 6
    let ev = F.evolve * t
    let pa = 0.5 + (sin(al * 0.061 + ac * 0.037 + ev) + sin(-al * 0.043 + ac * 0.071 + 1.3 - ev) + sin(al * 0.029 - ac * 0.053 + 3.7 + 0.7 * ev)) / 6
    let la = 0.5 + (sin(al * 0.83 + ac * 2.9) + sin(-al * 1.37 + ac * 1.9 + 1.1) + sin(al * 0.51 - ac * 3.7 + 2.3)) / 6
    return amt * smoothstep(F.s0, F.s1, st) * smoothstep(F.p0, F.p1, pa) * smoothstep(F.l0, F.l1, la)
}

/// The waves fade out toward the disc's edge (r: distance from its centre / its radius), as the page's.
public func seaEdgeFade(_ r: Double) -> Double { 1 - smoothstep(0.35, 0.8, r) }

/// How much of the waves' height to draw when the dominant wave is `metres` long in the view: none under a
/// centimetre (fine noise, as the page fades them zoomed out), all from 3 cm.
public func seaViewAmp(waveInView metres: Double) -> Double { smoothstep(0.01, 0.03, metres) }

func smoothstep(_ a: Double, _ b: Double, _ x: Double) -> Double {
    let u = min(1, max(0, (x - a) / (b - a)))
    return u * u * (3 - 2 * u)
}

/// A disc of rings, close together at the centre and spreading out to the edge (r = radius (i/rings)^1.8, the
/// page's discGeometry), so the waves are smooth near Typon: [x, z] points (the centre first) and triangles,
/// counter-clockwise seen from above (+y up, z south).
public func seaDisc(radius: Double, rings: Int, segments: Int) -> (points: [[Double]], triangles: [UInt32], spacing: [Double]) {
    var pts: [[Double]] = [[0, 0]], tri: [UInt32] = []
    let ring = { (i: Int) in radius * pow(Double(i) / Double(rings), 1.8) }
    // how far apart the points are: the larger of the gap to the next ring out and along the ring
    var gap = [ring(1)]
    for i in 1...rings {
        let r = ring(i)
        for j in 0..<segments { let a = 2 * .pi * Double(j) / Double(segments); pts.append([r * cos(a), r * sin(a)]) }
        let g = max(ring(min(i + 1, rings)) - ring(i - 1), 0) / 2
        gap += Array(repeating: max(g, 2 * .pi * r / Double(segments)), count: segments)
    }
    let s = UInt32(segments)
    for j in 0..<s { tri += [0, 1 + (j + 1) % s, 1 + j] }
    for i in 1..<UInt32(rings) {
        for j in 0..<s {
            let a = 1 + (i - 1) * s + j, b = 1 + (i - 1) * s + (j + 1) % s, c = a + s, d = b + s
            tri += [a, b, c, b, d, c]
        }
    }
    return (pts, tri, gap)
}

// ---- the water's fine look (tools/make_water.py's shader graph draws it) ----

/// The sea's fine detail, one n x n tile that repeats without a seam (sea3d.js seaNoise, byte for byte; SeaTests):
/// r, g = the slope east and south of small ripples (128 = flat), b = foam lace, a = soft patches.
public func seaNoise(_ n: Int = 256) -> [UInt8] {
    var seed = 11.0
    func rnd() -> Double { seed = (seed * 16807).truncatingRemainder(dividingBy: 2147483647); return seed / 2147483647 }
    var sx = [Float](repeating: 0, count: n * n), sz = sx, soft = sx, out = [UInt8](repeating: 0, count: n * n * 4)
    let T = (0..<n).map { Double(Float(sin(2 * .pi * Double($0) / Double(n)))) }
    func wave(_ kx: Int, _ kz: Int, _ ph: Int, _ f: (Int, Double) -> Void) {
        for y in 0..<n { for x in 0..<n { let i = (kx * x + kz * y + ph) % n; f(y * n + x, T[i < 0 ? i + n : i]) } }
    }
    func js(_ v: Double) -> Int { Int((v + 0.5).rounded(.down)) }            // JavaScript's Math.round
    for q in 0..<56 {
        let k = 4 * pow(11, Double(q) / 55), an = rnd() * 2 * .pi, kx = js(k * cos(an)), kz = js(k * sin(an))
        let l = hypot(Double(kx), Double(kz)) == 0 ? 1 : hypot(Double(kx), Double(kz)), ph = Int(rnd() * Double(n))
        wave(kx, kz, ph) { i, v in sx[i] = Float(Double(sx[i]) + v * Double(kx) / l); sz[i] = Float(Double(sz[i]) + v * Double(kz) / l) }
    }
    for _ in 0..<14 {
        let kx = Int(rnd() * 9) - 4, kz = Int(rnd() * 9) - 4
        if kx != 0 || kz != 0 { let ph = Int(rnd() * Double(n)), l = hypot(Double(kx), Double(kz)); wave(kx, kz, ph) { i, v in soft[i] = Float(Double(soft[i]) + v / l) } }
    }
    func rms(_ a: [Float]) -> Double { (a.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(a.count)).squareRoot() }
    let r = max(rms(sx), rms(sz)), rs = rms(soft)
    // the lace: cells round scattered points; a pixel is on a wall where its two nearest points are as near
    func cells(_ c: Int) -> (Int, Int) -> Double {
        let p = (0..<(c * c)).map { _ in (rnd(), rnd()) }, w = Double(n) / Double(c)
        return { x, y in
            let X = Double(x) / w, Y = Double(y) / w, i = Int(X), j = Int(Y)
            var a = 9.0, b = 9.0
            for v in (j - 1)...(j + 1) { for u in (i - 1)...(i + 1) {
                let q = p[((v + c) % c) * c + (u + c) % c], d = hypot(Double(u) + q.0 - X, Double(v) + q.1 - Y)
                if d < a { b = a; a = d } else if d < b { b = d }
            } }
            return max(0, 1 - (b - a) * 2.6)
        }
    }
    let c1 = cells(9), c2 = cells(23)
    func byte(_ v: Double) -> UInt8 { UInt8(max(0, min(255, js(v * 255)))) }
    for y in 0..<n { for x in 0..<n {
        let i = y * n + x
        out[i * 4] = byte(0.5 + Double(sx[i]) / r / 6); out[i * 4 + 1] = byte(0.5 + Double(sz[i]) / r / 6)
        out[i * 4 + 2] = byte(0.6 * c1(x, y) + 0.4 * c2(x, y)); out[i * 4 + 3] = byte(0.5 + Double(soft[i]) / rs / 5)
    } }
    return out
}

/// What the water's shader graph is told each frame: how rough the wind makes it and how far each layer of ripples
/// has slid along it by time t (sea3d.js's fragment shader has the same numbers).
public struct WaterLook: Sendable, Equatable {
    public var wind, gustShift, shiftA, shiftB, shiftC, shiftFoam: SIMD2<Double>
    /// the slope (rms, one way) of the finest ripples and of the short waves; how much old foam lies about, 0...1
    public var ripple, chop, foam: Double

    public init(twd: Double?, tws: Double?, t: Double) {
        let w = tws ?? 8, ms = w * 0.5144, dir = ((twd ?? 240) + 180) * .pi / 180, d = SIMD2(sin(dir), -cos(dir)), F = DriftFoam.self
        wind = d
        gustShift = d * (ms * 0.7 * t); shiftA = d * (0.55 * t); shiftB = SIMD2(d.y, d.x) * (0.32 * t); shiftC = d * (0.2 * t)
        shiftFoam = d * (F.drift * ms * t)
        ripple = (0.0051 * ms * 0.35).squareRoot()
        chop = 0.12 * min(1.2, max(0.15, w / 20))
        foam = min(max((w - F.tws) / F.span, 0), 1) * F.most
    }
}
