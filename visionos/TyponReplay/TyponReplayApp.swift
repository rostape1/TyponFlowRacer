import SwiftUI

// The race replay on Vision Pro: pick a race in the window, and it opens as a diorama in a volume, the boats
// sailing over the chart with the page's own trim and heel (docs/visionos.md).
@main
struct TyponReplayApp: App {
    @State private var store = ReplayStore()

    var body: some Scene {
        WindowGroup(id: "races") {
            RaceListView()
                .environment(store)
        }
        .defaultSize(width: 560, height: 640)

        WindowGroup(id: "diorama", for: String.self) { $raceID in
            DioramaView(raceID: raceID)
                .environment(store)
        }
        .windowStyle(.volumetric)
        .defaultSize(width: 1.0, height: 0.6, depth: 1.0, in: .meters)
    }
}
