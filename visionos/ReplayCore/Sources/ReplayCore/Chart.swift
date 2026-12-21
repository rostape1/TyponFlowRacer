import Foundation

// The chart panel's pure parts (docs/superpowers/specs/2026-12-21-minimap-design.md): NOAA's nautical chart tiles,
// the region that keeps Typon and the next mark in view, the boats at a moment, her recent track. The app draws
// them with MapKit (TyponReplay/ChartView.swift).

/// NOAA's chart tiles, as the web app's default layer (static/js/app.js): ArcGIS tile order {lod}/{y}/{x} with
/// lod = zoom - 2, cached for zooms 2 to 16 only; nil outside them (Apple's map shows there).
public func noaaTileURL(z: Int, x: Int, y: Int) -> URL? {
    guard z >= 2, z <= 16 else { return nil }
    return URL(string: "https://gis.charttools.noaa.gov/arcgis/rest/services/MarineChart_Services/NOAACharts/MapServer/tile/\(z - 2)/\(y)/\(x)")
}

/// A boat on the chart: where she is at that moment and which way she heads.
public struct ChartBoat: Sendable, Equatable {
    public let name: String
    public let lat, lon, hdg: Double
    public let own: Bool
    public init(name: String, lat: Double, lon: Double, hdg: Double, own: Bool) {
        self.name = name; self.lat = lat; self.lon = lon; self.hdg = hdg; self.own = own
    }
}

/// Every boat with a position at race time t; a boat not on the water then (an AIS gap, before her track) is left off.
public func chartBoats(looks: [BoatLook], tracks: [Track], t0: Double, t: Double) -> [ChartBoat] {
    zip(looks, tracks).compactMap { look, tr in
        tr.state(at: t, t0: t0).map { ChartBoat(name: look.name, lat: $0.lat, lon: $0.lon, hdg: $0.hdg, own: look.own) }
    }
}

/// The part of the chart to show: centre and spans, degrees.
public struct ChartRegion: Sendable, Equatable {
    public let lat, lon, latSpan, lonSpan: Double
}

/// The region that fits these points with a margin, never smaller than minSpan degrees of latitude (and as many
/// metres across); nil for none.
public func chartRegion(fit points: [(lat: Double, lon: Double)], margin: Double = 1.4, minSpan: Double = 0.01) -> ChartRegion? {
    guard let la0 = points.map(\.lat).min(), let la1 = points.map(\.lat).max(),
          let lo0 = points.map(\.lon).min(), let lo1 = points.map(\.lon).max() else { return nil }
    let lat = (la0 + la1) / 2, lon = (lo0 + lo1) / 2, c = cos(lat * .pi / 180)
    let latSpan = max((la1 - la0) * margin, minSpan), lonSpan = max((lo1 - lo0) * margin, minSpan / c)
    return ChartRegion(lat: lat, lon: lon, latSpan: latSpan, lonSpan: lonSpan)
}

/// Her track over the last `seconds` up to t, a point every `every` seconds (where she was on the water).
public func chartTrail(_ track: Track, t0: Double, until t: Double, seconds: Double = 600, every: Double = 10) -> [(lat: Double, lon: Double)] {
    stride(from: t - seconds, through: t + 1e-9, by: every).compactMap { tt in track.state(at: tt, t0: t0).map { ($0.lat, $0.lon) } }
}

/// Her track as the chart draws it: a point only when she has moved 2 m or more, the last 10 minutes of race
/// time, started again after a seek back or a jump (over 300 m, faster than 10 m/s: a seek forward; at 120x a second
/// of replay covers more than 300 m honestly). The chart is refreshed
/// every wall-clock second, paused or not; a point per refresh made a paused track all one spot.
public struct ChartTrail: Sendable {
    public private(set) var points: [(lat: Double, lon: Double)] = []
    private var times: [Double] = []
    public init() {}
    public mutating func add(lat: Double, lon: Double, t: Double, seconds: Double = 600) {
        if let p = points.last, let pt = times.last {
            let d = hypot((lon - p.lon) * 111_320 * cos(lat * .pi / 180), (lat - p.lat) * 111_320)
            if t < pt || (d > 300 && d > 10 * (t - pt)) { points = []; times = [] }   // a seek: faster than ~20 kn
            else if d < 2 { return }
        }
        points.append((lat, lon)); times.append(t)
        while let first = times.first, first < t - seconds - 1e-9 { times.removeFirst(); points.removeFirst() }
    }
}
