import SwiftUI

// The race replay on Vision Pro: pick a race in the window, and it opens as a diorama in a volume, the boats
// sailing over the chart with the page's own trim and heel (docs/visionos.md).
@main
struct TyponReplayApp: App {
    @State private var store = ReplayStore()
    @State private var immersion: any ImmersionStyle = FullImmersionStyle.full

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

        // the chart (ChartView.swift): its own window, so you can move it out of the way and resize it
        WindowGroup(id: "chart") {
            ChartWindow()
                .environment(store)
        }
        .defaultSize(width: 520, height: 520)

        // the race at true size round you, at Typon's helm or behind her (ImmersiveView)
        ImmersiveSpace(id: "aboard") {
            ImmersiveView()
                .environment(store)
        }
        .immersionStyle(selection: $immersion, in: FullImmersionStyle.full, ProgressiveImmersionStyle.progressive)
    }
}
