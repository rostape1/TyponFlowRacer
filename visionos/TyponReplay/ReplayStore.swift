import Foundation
import Observation
import ReplayCore

/// The race files on the website (static/races/vision/, written by tools/make_vision.py on GitHub), downloaded
/// into the app's caches. JSON is read fresh each time; a 3D file is kept until its race's board_key changes.
@MainActor @Observable
final class ReplayStore {
    static let base = URL(string: "https://rostape1.github.io/TyponFlowRacer/races/vision/")!

    var races: [RaceIndex.Entry] = []
    var models: ModelsFile?
    var error: String?
    var loading = false
    /// the race showing, its clock (shared by the diorama and the immersive view), and where you stand immersed
    var currentRaceID: String?
    var playback: Playback?
    var stance: Stance = .onboard
    var immersiveOpen = false
    /// the chart panel (ChartView.swift): open until its ✕, reopened by the controls' Map button
    var chartOpen = true
    /// the race the chart window shows (the diorama's scene; it shares the clock and the helm with the immersive view)
    var chartScene: RaceScene?
    /// the boat's sound, one for the app (SoundEngine)
    let sound = SoundEngine()

    private let cache: URL = {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("vision", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir.appendingPathComponent("models"), withIntermediateDirectories: true)
        return dir
    }()

    func loadIndex() async {
        loading = true
        defer { loading = false }
        do {
            let index: RaceIndex = try await json("index.json")
            guard index.version == filesVersion else {
                error = "The race files are a newer layout (\(index.version)) than this app reads (\(filesVersion)): update the app."
                return
            }
            races = index.races
            models = try await json("models.json")
            error = nil
        } catch {
            self.error = "Could not load the races: \(error.localizedDescription)"
        }
    }

    func race(_ id: String) async throws -> RaceFile {
        try await json(id + ".json")
    }

    /// The tide under the race (static/races/tide/<id>.json, beside this folder on the website), for the laylines
    /// and for Take Helm. Nil when there is none (tracker races) or it cannot be fetched: the laylines then say
    /// "no tide", never an error.
    func tide(raceId id: String) async -> RaceTide? {
        var req = URLRequest(url: Self.base.deletingLastPathComponent().appendingPathComponent("tide/\(id).json"))
        req.cachePolicy = .returnCacheDataElseLoad
        guard let (data, response) = try? await URLSession.shared.data(for: req),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(RaceTide.self, from: data)
    }

    /// The land (static/races/bay_shore.json), for Take Helm's shore warnings; nil if it cannot be fetched, and the panel says so
    func shore() async -> Shore? {
        if let s = shoreKept { return s }
        var req = URLRequest(url: Self.base.deletingLastPathComponent().appendingPathComponent("bay_shore.json"))
        req.cachePolicy = .returnCacheDataElseLoad
        guard let (data, response) = try? await URLSession.shared.data(for: req),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        shoreKept = Shore(json: data)
        return shoreKept
    }
    private var shoreKept: Shore?

    /// A 3D file on disk, downloaded unless the copy there is for the same key (e.g. the race's board_key).
    func file(_ name: String, key: String) async throws -> URL {
        let local = cache.appendingPathComponent(name), stamp = local.appendingPathExtension("key")
        if FileManager.default.fileExists(atPath: local.path), (try? String(contentsOf: stamp, encoding: .utf8)) == key {
            return local
        }
        let (tmp, response) = try await URLSession.shared.download(from: Self.base.appendingPathComponent(name))
        try check(response, name)
        try? FileManager.default.removeItem(at: local)
        try FileManager.default.moveItem(at: tmp, to: local)
        try key.write(to: stamp, atomically: true, encoding: .utf8)
        return local
    }

    private func json<T: Decodable>(_ name: String) async throws -> T {
        var req = URLRequest(url: Self.base.appendingPathComponent(name))
        req.cachePolicy = .reloadRevalidatingCacheData
        let (data, response) = try await URLSession.shared.data(for: req)
        try check(response, name)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func check(_ response: URLResponse, _ name: String) throws {
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
            throw URLError(.badServerResponse, userInfo: [NSLocalizedDescriptionKey: "\(name): HTTP \(http.statusCode)"])
        }
    }
}
