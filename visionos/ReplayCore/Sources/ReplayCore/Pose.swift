import Foundation

/// How a boat and its parts stand at one moment, as make_ar.py add_boat keys them in the AR dioramas, in
/// numbers the app turns into RealityKit transforms. Angles in radians, right-handed about the named axis.
public struct BoatPose: Sendable, Equatable {
    /// on the board, metres: x east, z south
    public var x, z: Double
    /// the boat's turn about +y (its heading, the bow toward -z at 0), then its heel about +z
    public var yaw, roll: Double
    public var scale: Double
    /// the boom (and main) about +y at its pivot; mirrored left-right when boomMirror
    public var boom: Double
    public var boomMirror: Bool
    /// the jib about the model's jib axis at its pivot; mirrored left-right (belly to leeward); hidden under the kite
    public var jib: Double
    public var jibMirror: Bool
    public var jibVisible: Bool
    /// the kite about +y at its pivot, mirrored when spinSide is -1; hidden when not up
    public var spin: Double
    public var spinSide: Double
    public var spinVisible: Bool
    /// the crew mirrored to the other side, to windward
    public var crewMirror: Bool
    /// the name on a rival's main: name0 reads right with the boom to starboard, name1 to port
    public var name0Visible: Bool

    /// zoom: how many times the board is drawn larger (Follow Typon). The boats are drawn bigger than life on the
    /// whole board (boatScale) so they show at all; zoomed in, that shrinks with the square root of the zoom, never
    /// below true size, so a close-up keeps them in proportion to the water around them.
    public init(frame f: Frame, model: BoatModel, board: Board, zoom: Double = 1) {
        let deg = Double.pi / 180, p = board.point(lat: f.lat, lon: f.lon)
        x = p.x; z = p.z
        yaw = -f.hdg * deg
        roll = -f.heel * deg
        scale = Self.boatScale(board, zoom: zoom)
        boom = f.boom * deg
        boomMirror = model.boomMirror && f.boom < 0
        jib = f.jib * deg
        jibMirror = f.jib < 0
        jibVisible = f.spin == nil
        if let s = f.spin {
            let side: Double = s > 0 ? 1 : -1
            spin = (model.asymKite ? side * (abs(s) - 20) * 0.5 : s) * deg
            spinSide = side
            spinVisible = true
        } else {
            spin = 0; spinSide = 1; spinVisible = false
        }
        crewMirror = f.boom < 0
        name0Visible = f.boom >= 0
    }
}

extension BoatPose {
    /// The boats' scale on the board at a zoom: board metres per model metre.
    public static func boatScale(_ board: Board, zoom: Double) -> Double {
        max(board.metres, board.boatScale / max(1, zoom).squareRoot())
    }
}

/// Which way the sun shines on the board: a unit vector toward the sun, x east, y up, z south.
public func toSun(azimuth: Double, elevation: Double) -> (x: Double, y: Double, z: Double) {
    let a = azimuth * .pi / 180, e = elevation * .pi / 180
    return (sin(a) * cos(e), sin(e), -cos(a) * cos(e))
}

/// Follow Typon: the point of the board kept at the volume's centre, eased toward the boat so a jump in the
/// track (or a seek) glides rather than snaps.
public struct Follow: Sendable, Equatable {
    public var x = 0.0, z = 0.0
    public init() {}
    /// Eases toward (tx, tz) over real seconds: most of the way in about half a second; snaps on a long jump.
    public mutating func move(toward tx: Double, _ tz: Double, seconds: Double, snapBeyond: Double) {
        if hypot(tx - x, tz - z) > snapBeyond { x = tx; z = tz; return }
        let k = 1 - exp(-seconds * 6)
        x += (tx - x) * k; z += (tz - z) * k
    }
}

/// Play, pause, speed and seek over a race. The app calls advance(by:) each frame with the real seconds gone.
public struct ReplayClock: Sendable, Equatable {
    public let start: Double
    public let end: Double
    public private(set) var t: Double
    /// race seconds per real second
    public var speed: Double
    public private(set) var playing = false
    /// you sail her (Take Helm): the clock runs on past the race's end until you finish
    public var open = false

    public init(start: Double, end: Double, speed: Double = 30) {
        self.start = start; self.end = end; self.t = start; self.speed = speed
    }

    public mutating func play() { if t >= end && !open { t = start }; playing = true }
    public mutating func pause() { playing = false }
    public mutating func seek(to time: Double) { t = min(max(time, start), end) }

    /// Moves the clock on by real seconds; stops at the end.
    public mutating func advance(by seconds: Double) {
        guard playing, seconds > 0 else { return }
        t = open ? t + seconds * speed : min(end, t + seconds * speed)
        if t >= end && !open { playing = false }
    }

    /// How far through the race, 0...1
    public var fraction: Double { end > start ? min(1, (t - start) / (end - start)) : 0 }
}
