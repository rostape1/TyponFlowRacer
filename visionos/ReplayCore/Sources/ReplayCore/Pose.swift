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

    public init(frame f: Frame, model: BoatModel, board: Board) {
        let deg = Double.pi / 180, p = board.point(lat: f.lat, lon: f.lon)
        x = p.x; z = p.z
        yaw = -f.hdg * deg
        roll = -f.heel * deg
        scale = board.boatScale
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

/// Play, pause, speed and seek over a race. The app calls advance(by:) each frame with the real seconds gone.
public struct ReplayClock: Sendable, Equatable {
    public let start: Double
    public let end: Double
    public private(set) var t: Double
    /// race seconds per real second
    public var speed: Double
    public private(set) var playing = false

    public init(start: Double, end: Double, speed: Double = 30) {
        self.start = start; self.end = end; self.t = start; self.speed = speed
    }

    public mutating func play() { if t >= end { t = start }; playing = true }
    public mutating func pause() { playing = false }
    public mutating func seek(to time: Double) { t = min(max(time, start), end) }

    /// Moves the clock on by real seconds; stops at the end.
    public mutating func advance(by seconds: Double) {
        guard playing, seconds > 0 else { return }
        t = min(end, t + seconds * speed)
        if t >= end { playing = false }
    }

    /// How far through the race, 0...1
    public var fraction: Double { end > start ? (t - start) / (end - start) : 0 }
}
