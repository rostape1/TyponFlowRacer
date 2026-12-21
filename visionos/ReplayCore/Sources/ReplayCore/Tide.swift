import Foundation

// The tide under a past race (static/races/tide/<race id>.json, tools/race_tide.py): NOAA's SF Bay current model
// for each hour of the race, scaled by fit.k to the current Typon measured. A copy of static/js/tide.js tideAt,
// held to it by TideTests (fixture from make_tide_fixture.mjs, P20). u/v [hour][row-major from the south-west
// corner] in knots x 100; 0/0 is land.

public struct RaceTide: Decodable, Sendable {
    public struct Bounds: Decodable, Sendable { public let south, north, west, east: Double }
    public struct Fit: Decodable, Sendable { public let k: Double? }
    public let bounds: Bounds
    public let step: Double
    public let nx, ny: Int
    public let hours: [Double]
    public let u, v: [[Double]]
    public let fit: Fit?
}

/// The current (knots east, north) at a place and time, or nil on land, off the map or outside its hours.
public func tideAt(_ tide: RaceTide, t: Double, lat: Double, lon: Double) -> (e: Double, n: Double)? {
    let h = tide.hours
    guard h.count >= 2 else { return nil }
    let x = (t - h[0]) / 3600
    if !(x >= 0 && x <= Double(h.count - 1)) { return nil }
    let j = min(Int(x.rounded(.down)), h.count - 2), f = x - Double(j)
    guard let a = tideCell(tide, j, lat, lon), let b = tideCell(tide, j + 1, lat, lon) else { return nil }
    let k = tide.fit?.k ?? 1
    return (k * (a.e + f * (b.e - a.e)), k * (a.n + f * (b.n - a.n)))
}

private func tideCell(_ tide: RaceTide, _ j: Int, _ lat: Double, _ lon: Double) -> (e: Double, n: Double)? {
    let B = tide.bounds, nx = tide.nx, ny = tide.ny
    let fy = (lat - B.south) / tide.step, fx = (lon - B.west) / tide.step
    if !(fy >= 0 && fy < Double(ny - 1) && fx >= 0 && fx < Double(nx - 1)) { return nil }
    let y = Int(fy.rounded(.down)), x = Int(fx.rounded(.down)), a = fy - Double(y), b = fx - Double(x)
    let U = tide.u[j], V = tide.v[j], c = [y * nx + x, y * nx + x + 1, (y + 1) * nx + x, (y + 1) * nx + x + 1]
    if c.contains(where: { U[$0] == 0 && V[$0] == 0 }) { return nil }      // a corner on land
    let w = [(1 - a) * (1 - b), (1 - a) * b, a * (1 - b), a * b]
    var e = 0.0, n = 0.0
    for (q, i) in c.enumerated() { e += w[q] * U[i]; n += w[q] * V[i] }
    return (e / 100, n / 100)
}
