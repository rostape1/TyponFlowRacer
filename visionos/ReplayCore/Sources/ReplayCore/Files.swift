import Foundation

// The files tools/make_vision.py writes to static/races/vision/ on the website: index.json, models.json and,
// per race, <race>.json. Field names as in that script; its docstring says what each holds.

/// The layout version these types read (make_vision.py VERSION).
public let filesVersion = 1

public struct RaceIndex: Codable, Sendable {
    public let version: Int
    public let races: [Entry]

    public struct Entry: Codable, Sendable, Identifiable, Hashable {
        public let id: String
        public let label: String
        public let day: String
        /// the gun, Unix seconds
        public let start: Double
        public let boats: Int
        /// change when the race's board or extras file changes: the app's cached copies are checked against them
        public let boardKey: String
        public let extrasKey: String
        /// the race's own sky (<id>.sky.usdz); nil: none made yet, the app's plain gradient
        public let skyKey: String?

        enum CodingKeys: String, CodingKey {
            case id, label, day, start, boats
            case boardKey = "board_key", extrasKey = "extras_key", skyKey = "sky_key"
        }
    }
}

public struct ModelsFile: Codable, Sendable {
    public let version: Int
    /// changes when any model changes: the app's cached copies are checked against it
    public let key: String
    public let models: [String: BoatModel]
}

public struct Display: Codable, Sendable {
    public struct Row: Codable, Sendable { public let k: String; public let unit: String; public let dp: Int }
    public let rows: [Row]
    public let lcd: String
    public let ink: String
    /// the black band between rows, a fraction of the screen's height
    public let band: Double
    /// text heights, fractions of a window's height (the numbers bold)
    public let label: Double
    public let num: Double
    /// the numbers' outline width, thickening them
    public let stroke: Double
    public let sw: Double
    public let sh: Double
    public let d: Double
}

/// The display's numbers (sailboat3d.js displayValues): knots and % of ORC; AWS from the true wind and the boat's speed
public func displayValues(spd: Double?, tws: Double?, twa: Double?, pct: Double?) -> [String: Double] {
    var v: [String: Double] = [:]
    if let spd { v["BSP"] = spd }
    if let pct { v["POLAR"] = pct }
    if let spd, let tws, let twa { v["AWS"] = (tws * tws + spd * spd + 2 * tws * spd * cos(twa * .pi / 180)).squareRoot() }
    return v
}

/// One boat model (models/<key>.usdz): where its parts turn, and how its main and kite move.
public struct BoatModel: Codable, Sendable {
    /// part name (hull, boom, jib, spin, crew) -> its pivot in the boat's frame, metres: x starboard, y up, bow -z
    public let pivots: [String: [Double]]
    /// the jib's hinge (its luff), a unit vector in the boat's frame
    public let jibAxis: [Double]
    /// the main is mirrored to leeward (the rivals' models)
    public let boomMirror: Bool
    /// the J/105's asymmetric kite: turns half its lead past 20 degrees on the sprit
    public let asymKite: Bool
    /// overall length, metres
    public let loa: Double
    /// Typon's genoa sheet: the clew in the jib's frame, then its lead to starboard (car, turning block,
    /// primary winch) in the boat's frame; mirrored to port. Nil for the rivals.
    public let sheet: Sheet?
    /// Typon's mainsheet: the block under the boom (in the boom's frame), the traveller car's block [y, z] in
    /// the boat's frame, its x following the boom within ±trx
    public let mainsheet: Mainsheet?
    /// Typon's kite sheet: the clew in the kite's frame, then turning block and winch to starboard
    public let spinSheet: Sheet?
    /// the axis each of the trimmers' arms swings about (across the shoulders), by part name
    public let axes: [String: [Double]]?
    /// where the spray wets her and how (static/js/spray.js WET_ZONE: DARK, GLOSS...); Typon only. Her wet shell
    /// (prims wetPort and wetStbd in her hull) carries how wet each point gets as its u.
    public let wet: [String: Double]?
    /// Typon's B&G display (sailboat3d.js DISPLAY): the part "display", its screen sw x sh in front of its face
    /// (d deep), each row [label, unit], LCD and ink colours; nil for the rivals and older files
    public var display: Display? = nil
    /// the ropes (static/js/sailboat3d.js ROPE): radius in metres, colour "#rrggbb"; Typon only
    public var rope: Rope? = nil
    /// Typon's crew in pieces, bent as they work (CrewWork.swift); nil for the rivals and older files
    public var crewRig: CrewRig? = nil

    public struct Rope: Codable, Sendable {
        public let r: Double
        public let color: String
        /// the colour as sRGB 0...1, nil if not "#rrggbb"
        public var rgb: [Double]? {
            guard color.count == 7, color.first == "#", let v = Int(color.dropFirst(), radix: 16) else { return nil }
            return [Double((v >> 16) & 255) / 255, Double((v >> 8) & 255) / 255, Double(v & 255) / 255]
        }
    }

    public struct Sheet: Codable, Sendable {
        public let clew: [Double]
        public let lead: [[Double]]
        /// the lead through the inner track's car, used with the genoa in to innerMax degrees or less (the page's
        /// JIB_INNER_MAX: inside the lifelines under 50° apparent); nil in a models.json from before
        public let leadInner: [[Double]]?
        public let innerMax: Double?
        /// the kite's: its pole's end, where the guy leaves it, in the kite's frame; nil in a models.json from before
        public var tack: [Double]? = nil
        /// the lead for this genoa angle
        public func lead(jib: Double) -> [[Double]] {
            if let inner = leadInner, let m = innerMax, abs(jib) <= m { return inner }
            return lead
        }
    }
    public struct Mainsheet: Codable, Sendable {
        public let high: [Double]
        public let low: [Double]
        public let trx: Double
    }
}

public struct RaceFile: Codable, Sendable {
    public let version: Int
    public let id: String
    public let label: String
    public let day: String
    public let span: String
    public let board: Board
    public let boats: [BoatLook]
    public let replay: Replay
    /// the sun at the middle of the race, [azimuth clockwise from north, elevation], degrees (make_vision.py sun)
    public let sun: [Double]?
    /// the sky the boats reflect aboard (sky3d.js visionSky, the page's sky): nil in older files
    public let sky: Sky?
    /// the tracks, coloured by % of ORC (as painted on the chart), for the ribbons drawn when zoomed in
    public let segments: [Segment]?
    /// the start, each bear-away and round-up, the finish
    public let highlights: [Highlight]?
    /// Typon's logged pitching, [t, spread degrees, encounter period s] every 30 s; nil where not logged
    public let pitch: [[Double]]?
    /// the marks Typon rounded, the estimated start and finish lines and the finish card (static/js/course.js)
    public let course: Course?
}

/// The course as the 3D page draws it. Positions are [lon, lat].
public struct Course: Codable, Sendable {
    public let marks: [Mark]
    /// the marks in the order Typon rounded them, one per rounding (course.js courseLegs), for the laylines;
    /// nil in files written before them
    public let legs: [Leg]?
    /// [pin, committee boat], nil when the wind at the gun is unknown
    public let start: [[Double]]?
    public let finish: [[Double]]
    public let card: FinishCard
    /// what Take Helm sails by (SailItYourself.swift); nil in files from before
    public var sail: SailPlan? = nil

    /// Every buoy the page draws: the marks, then the start's and finish's ends, orange and labelled as estimates.
    public var buoys: [Mark] {
        marks + (start.map { s in [Mark(at: s[0], color: "O", label: "start pin (est.)"), Mark(at: s[1], color: "O", label: "committee boat (est.)")] } ?? [])
            + finish.map { Mark(at: $0, color: "O", label: "finish (est.)") }
    }
}

/// One rounding: the mark (or where she rounded, labelled "mark (est.)"), [lon, lat], and when Typon rounded it.
public struct Leg: Codable, Sendable, Equatable {
    public let at: [Double]
    public let label: String
    public let t: Double
    public init(at: [Double], label: String, t: Double) { self.at = at; self.label = label; self.t = t }
}

/// A buoy: where, its colours (Y yellow, O orange, R red, G green; two letters = banded, top first), its name.
public struct Mark: Codable, Sendable, Equatable {
    public let at: [Double]
    public let color: String
    public let label: String
    public init(at: [Double], color: String, label: String) { self.at = at; self.color = color; self.label = label }
    /// the buoy's colours as sRGB, top first (the page's BUOY), yellow for a letter it does not know
    public var rgb: [[Double]] {
        let k: [Character: [Double]] = ["Y": [0.96, 0.77, 0], "O": [1, 0.48, 0], "R": [0.78, 0.06, 0.18], "G": [0.12, 0.54, 0.24]]
        return color.map { k[$0] ?? k["Y"]! }
    }
}

/// The card shown at the finish: the review's headline and each rival's gap, earliest finisher first.
public struct FinishCard: Codable, Sendable {
    /// our finish, Unix seconds
    public let t: Double
    public let headline: String?
    public let rows: [Row]

    /// A rival at the finish: seconds (- ahead of us), and metres apart when one crossed (rivals with AIS only).
    public struct Row: Codable, Sendable, Equatable {
        public let name: String
        public let seconds: Double
        public let metres: Double?
        public init(name: String, seconds: Double, metres: Double?) { self.name = name; self.seconds = seconds; self.metres = metres }
        public init(from decoder: Decoder) throws {           // [name, seconds, metres | null]
            var c = try decoder.unkeyedContainer()
            name = try c.decode(String.self); seconds = try c.decode(Double.self); metres = try c.decodeIfPresent(Double.self)
        }
        public func encode(to encoder: Encoder) throws {
            var c = encoder.unkeyedContainer()
            try c.encode(name); try c.encode(seconds); try c.encode(metres)
        }
        /// "ahead 14:55", as the page writes it
        public var gap: String {
            let s = Int(abs(seconds))
            return (seconds < 0 ? "ahead " : "behind ") + "\(s / 60):" + String(format: "%02d", s % 60)
        }
    }
}

/// A moment worth jumping to.
/// An equirectangular sky, w x h, linear RGB row by row from the top; the sun's azimuth in the middle column
public struct Sky: Codable, Sendable {
    public let cover: Double
    public let w: Int
    public let h: Int
    public let rgb: [Float]
    public var valid: Bool { w > 0 && h > 0 && rgb.count == w * h * 3 }
}

public struct Highlight: Codable, Sendable, Hashable {
    public let label: String
    /// Unix seconds
    public let t: Double
}

/// A stretch of one boat's track in one colour.
public struct Segment: Codable, Sendable {
    public let rgb: [Int]
    public let own: Bool
    /// [lat, lon] pairs
    public let pts: [[Double]]
}

/// A boat's model and colours (CSS hex), as the 3D page draws it.
public struct BoatLook: Codable, Sendable, Hashable {
    public let name: String
    public let own: Bool
    public let model: String
    public let hull: String
    public let stripe: String
    public let kite: [String]
    /// Typon's sail marks; nil for the rivals
    public let marks: String?
}

/// How latitude and longitude map onto the race's board (make_ar.build): x east and z south of its centre, metres.
public struct Board: Codable, Sendable {
    public let cx: Double
    public let cy: Double
    public let scale: Double
    /// half its width (east-west) and depth (north-south), metres
    public let half: [Double]
    /// its south edge, past the title strip
    public let south: Double
    /// the boats' scale on the board (every boat at true relative size)
    public let boatScale: Double
    /// board metres per real metre
    public let metres: Double
    /// how many times taller the bridge is drawn
    public let bridgeVex: Double

    enum CodingKeys: String, CodingKey {
        case cx, cy, scale, half, south, metres
        case boatScale = "boat_scale", bridgeVex = "bridge_vex"
    }
}

/// Every boat on an even clock, from a minute before the gun to half a minute after the finish
/// (tools/export_ar.mjs replayOf).
public struct Replay: Codable, Sendable {
    public let t0: Double
    public let t1: Double
    public let boats: [Track]

    /// The first moment any boat is on the water (the replay starts a minute before the gun, often before
    /// the first fix): where the app opens the race, so it does not open on an empty board.
    public var firstFix: Double? { boats.compactMap { $0.firstFix(t0: t0) }.min() }
}

/// One boat's frames, every dt seconds from the replay's t0; nil where it is not on the water.
public struct Track: Codable, Sendable {
    public let dt: Double
    public let frames: [Frame?]
    /// the true wind at the boat (Typon only)
    public let wind: [Wind?]?
    /// who's ahead of her, as the 3D page shows it (static/js/ahead.js; Typon only); nil when it shows nothing
    public let ahead: [[Ahead]?]?

    enum CodingKeys: String, CodingKey { case dt, frames, wind, ahead }

    /// Who's ahead at t, from the frame at or before it (they are 2 s apart), as the page lists it: at most
    /// `most`, the closest in time, leaders first.
    public func ahead(t0: Double, at t: Double, most: Int = 6) -> [Ahead] {
        aheadAll(t0: t0, at: t).sorted { abs($0.seconds ?? $0.metres) < abs($1.seconds ?? $1.metres) }
            .prefix(most).sorted { $0.metres > $1.metres }
    }

    /// Every rival the page counts at t.
    public func aheadAll(t0: Double, at t: Double) -> [Ahead] {
        guard let ahead, t >= t0 else { return [] }
        let k = Int(((t - t0) / dt).rounded(.down))
        return k < ahead.count ? ahead[k] ?? [] : []
    }

    /// The time of this boat's first frame on the water.
    public func firstFix(t0: Double) -> Double? { frames.firstIndex { $0 != nil }.map { t0 + Double($0) * dt } }

    public init(dt: Double, frames: [Frame?], wind: [Wind?]? = nil, ahead: [[Ahead]?]? = nil) {
        self.dt = dt; self.frames = frames; self.wind = wind; self.ahead = ahead
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dt = try c.decode(Double.self, forKey: .dt)
        frames = try c.decode([[Double?]?].self, forKey: .frames).map { $0.flatMap(Frame.init(row:)) }
        wind = try c.decodeIfPresent([[Double]?].self, forKey: .wind)?.map { $0.flatMap(Wind.init(row:)) }
        ahead = try c.decodeIfPresent([[[Double?]]?].self, forKey: .ahead)?.map { $0?.compactMap(Ahead.init(row:)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(dt, forKey: .dt)
        try c.encode(frames.map { $0?.row }, forKey: .frames)
        try c.encodeIfPresent(wind?.map { $0.map { [$0.twd, $0.tws] } }, forKey: .wind)
        try c.encodeIfPresent(ahead?.map { $0?.map(\.row) }, forKey: .ahead)
    }
}

/// A boat at one moment: degrees throughout. heel + = to starboard; boom and jib + = to starboard;
/// spin = the kite's lead, signed like the boom, nil with no kite up.
public struct Frame: Sendable, Equatable {
    public var lat, lon, hdg, heel, boom, jib: Double
    public var spin: Double?

    public init(lat: Double, lon: Double, hdg: Double, heel: Double, boom: Double, jib: Double, spin: Double?) {
        self.lat = lat; self.lon = lon; self.hdg = hdg; self.heel = heel; self.boom = boom; self.jib = jib; self.spin = spin
    }

    init?(row r: [Double?]) {
        guard r.count >= 7, let lat = r[0], let lon = r[1] else { return nil }
        self.init(lat: lat, lon: lon, hdg: r[2] ?? 0, heel: r[3] ?? 0, boom: r[4] ?? 0, jib: r[5] ?? 0, spin: r[6])
    }

    var row: [Double?] { [lat, lon, hdg, heel, boom, jib, spin] }
}

/// The true wind: from (degrees), knots.
public struct Wind: Sendable, Equatable {
    public var twd, tws: Double
    /// Typon's % of ORC then (her display's POLAR row), where scored
    public var pct: Double? = nil
    public init(twd: Double, tws: Double, pct: Double? = nil) { self.twd = twd; self.tws = tws; self.pct = pct }
    init?(row r: [Double]) { guard r.count >= 2 else { return nil }; self.init(twd: r[0], tws: r[1], pct: r.count > 2 ? r[2] : nil) }
}

/// A rival against Typon: metres between them (+ = ahead; along the wind, or along her track from a race
/// tracker) and that in seconds of her sailing, nil when she is barely moving. boat: its index in the race.
public struct Ahead: Sendable, Equatable {
    public var boat: Int
    public var metres: Double
    public var seconds: Double?
    public init(boat: Int, metres: Double, seconds: Double?) { self.boat = boat; self.metres = metres; self.seconds = seconds }
    init?(row r: [Double?]) {
        guard r.count >= 3, let b = r[0], let m = r[1] else { return nil }
        self.init(boat: Int(b), metres: m, seconds: r[2])
    }
    var row: [Double?] { [Double(boat), metres, seconds] }
    /// "Wowla 420 m ahead · 2:35", as the page writes it
    public func line(name: String) -> String {
        let s = seconds.map { abs($0) }.map { " · \(Int($0) / 60):" + String(format: "%02d", Int($0) % 60) } ?? ""
        return "\(name) \(Int(abs(metres).rounded())) m \(metres > 0 ? "ahead" : "behind")" + s
    }
}
