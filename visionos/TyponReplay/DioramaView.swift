import SwiftUI
import RealityKit
import ReplayCore

/// A race as a diorama in a volume: the board and the boats, a drag turns it, the controls underneath.
struct DioramaView: View {
    let raceID: String?
    @Environment(ReplayStore.self) private var store
    @State private var scene: RaceScene?
    @State private var error: String?
    @State private var ticker = Ticker()
    @State private var shown = ReplayClock(start: 0, end: 1)          // the clock as the controls show it
    @State private var turn: Float = 0                // how far the board is turned, radians
    @State private var turnAtStart: Float = 0         // where the drag began

    var body: some View {
        RealityView { content in
            // the volume's centre is its origin: the board sits a little below it
            let holder = Entity()
            holder.name = "holder"
            holder.position = [0, -0.22, 0]
            content.add(holder)
            ticker.subscription = content.subscribe(to: SceneEvents.Update.self) { event in
                guard let scene = ticker.scene else { return }
                scene.tick(event.deltaTime)
                ticker.sinceShown += event.deltaTime
                if scene.clock.playing && ticker.sinceShown > 0.1 { ticker.sinceShown = 0; shown = scene.clock }
                else if !scene.clock.playing && shown.playing { shown = scene.clock }   // it stopped at the end
            }
        } update: { content in
            guard let holder = content.entities.first(where: { $0.name == "holder" }) else { return }
            if let scene, scene.root.parent == nil { holder.addChild(scene.root) }
            holder.orientation = simd_quatf(angle: turn, axis: [0, 1, 0])
        }
        .gesture(DragGesture(minimumDistance: 4).targetedToAnyEntity()     // the board is the input target
            .onChanged { v in turn = turnAtStart + Float(v.translation.width) / 300 }
            .onEnded { _ in turnAtStart = turn })
        .overlay {
            if let error {
                Text(error).padding().glassBackgroundEffect()
            } else if scene == nil {
                ProgressView("Loading the race…").padding().glassBackgroundEffect()
            }
        }
        .ornament(attachmentAnchor: .scene(.bottomFront)) {
            if let scene { ControlsView(scene: scene, clock: $shown).padding().glassBackgroundEffect() }
        }
        .task(id: raceID) { await load() }
    }

    private func load() async {
        guard let raceID else { return }
        if store.races.isEmpty { await store.loadIndex() }
        guard let entry = store.races.first(where: { $0.id == raceID }) else { error = store.error ?? "No such race: \(raceID)"; return }
        do {
            let s = try await RaceScene.load(entry, store: store)
            scene = s; ticker.scene = s; shown = s.clock
        } catch {
            self.error = "Could not load \(entry.label): \(error.localizedDescription)"
        }
    }
}

/// Play and pause, where in the race, and how fast.
struct ControlsView: View {
    let scene: RaceScene
    @Binding var clock: ReplayClock
    @State private var zoom: Double = 1          // the view the buttons show as chosen
    private static let speeds: [Double] = [10, 30, 60, 120, 300]
    /// the whole board, or Follow Typon at a zoom
    private static let zooms: [Double] = [1, 4, 16, 64]
    private static let time: DateFormatter = {
        let f = DateFormatter()
        f.timeZone = TimeZone(identifier: "America/Los_Angeles")      // the race's local time, as the page
        f.dateFormat = "h:mm:ss a"
        return f
    }()

    var body: some View {
        VStack(spacing: 8) {
            Text(scene.race.label).font(.headline)
            HStack(spacing: 16) {
                Button {
                    clock.playing ? scene.pause() : scene.play(); clock = scene.clock
                } label: {
                    Label(clock.playing ? "Pause" : "Play", systemImage: clock.playing ? "pause.fill" : "play.fill")
                }
                Text(Self.time.string(from: Date(timeIntervalSince1970: clock.t))).monospacedDigit().frame(width: 120)
                Slider(value: Binding(get: { clock.fraction }, set: { scene.seek(fraction: $0); clock = scene.clock }))
                    .frame(width: 360)
                Picker("Speed", selection: Binding(get: { clock.speed }, set: { scene.setSpeed($0); clock = scene.clock })) {
                    ForEach(Self.speeds, id: \.self) { Text("\(Int($0))×").tag($0) }
                }
                .pickerStyle(.menu)
            }
            // the whole board, or Follow Typon: buttons, as a menu's choice did not reach the scene
            HStack(spacing: 10) {
                ForEach(Self.zooms, id: \.self) { z in
                    Button(z == 1 ? "Whole race" : "Follow Typon \(Int(z))×") {
                        scene.setZoom(z)
                        zoom = z
                    }
                    .buttonStyle(.bordered)
                    .tint(zoom == z ? Color.accentColor : nil)
                }
            }
        }
    }
}

/// Holds the per-frame subscription and the scene it drives, outside SwiftUI's state.
@MainActor
final class Ticker {
    var subscription: EventSubscription?
    var scene: RaceScene?
    var sinceShown: Double = 0
}
