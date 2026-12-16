import SwiftUI
import ReplayCore

/// The races on the website, newest first; one opens as a diorama.
struct RaceListView: View {
    @Environment(ReplayStore.self) private var store
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        NavigationStack {
            Group {
                if let error = store.error {
                    ContentUnavailableView {
                        Label("No races", systemImage: "sailboat")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Try again") { Task { await store.loadIndex() } }
                    }
                } else if store.races.isEmpty {
                    ProgressView("Loading the races…")
                } else {
                    List(store.races) { race in
                        Button {
                            openWindow(id: "diorama", value: race.id)
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(race.label).font(.headline)
                                Text("\(race.day) · \(race.boats) boats").font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Typon race replay")
        }
        .task {
            if store.races.isEmpty { await store.loadIndex() }
            #if DEBUG
            // for checking a change without the headset: `-demoRace <id>` opens that race (DioramaView demo)
            if let id = UserDefaults.standard.string(forKey: "demoRace") { openWindow(id: "diorama", value: id) }
            #endif
        }
    }
}
