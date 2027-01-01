import SwiftUI
import RealityKit
import ReplayCore

/// A race as a diorama in a volume: the board and the boats, a drag turns it, the controls underneath.
struct DioramaView: View {
    let raceID: String?
    @Environment(ReplayStore.self) private var store
    @State private var scene: RaceScene?
    @Environment(\.openWindow) private var openWindow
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
            holder.isEnabled = !store.immersiveOpen             // immersed, only its controls stay: the board would float in the sea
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
        .ornament(attachmentAnchor: .scene(.trailing)) {
            if let scene {
                InstrumentsView(scene: scene, clock: shown, seek: { t in scene.seek(to: t); shown = scene.clock },
                                restart: { try? scene.takeHelm(again: true); shown = scene.clock })
                    .padding().glassBackgroundEffect()
            }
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
            store.currentRaceID = raceID; store.playback = s.playback     // the immersive view joins this clock
            store.chartScene = s
            #if DEBUG
            if UserDefaults.standard.object(forKey: "demoChart") != nil { store.chartOpen = UserDefaults.standard.bool(forKey: "demoChart") }   // -demoChart NO
            #endif
            if store.chartOpen { openWindow(id: "chart") }                  // the chart, in its own window
            #if DEBUG
            // -demoZoom 64 -demoAt 0.3 -demoSpeed 10: Follow Typon at that zoom, at that fraction of the race, playing
            let d = UserDefaults.standard
            if d.string(forKey: "demoRace") == raceID {
                if d.double(forKey: "demoZoom") > 0 { s.setZoom(d.double(forKey: "demoZoom")) }
                if d.object(forKey: "demoAt") != nil { s.seek(fraction: d.double(forKey: "demoAt")) }
                if d.double(forKey: "demoSpeed") > 0 { s.setSpeed(d.double(forKey: "demoSpeed")); s.play() }
                shown = s.clock
            }
            #endif
        } catch {
            self.error = "Could not load \(entry.label): \(error.localizedDescription)"
        }
    }
}

/// Play and pause, where in the race, how fast; how the board is shown; the race's moments; immersed.
struct ControlsView: View {
    let scene: RaceScene
    @Binding var clock: ReplayClock
    @Environment(ReplayStore.self) private var store
    @Environment(\.openImmersiveSpace) private var openImmersiveSpace
    @Environment(\.dismissImmersiveSpace) private var dismissImmersiveSpace
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismissWindow) private var dismissWindow
    @State private var zoom: Double = 1               // the view the buttons show as chosen
    @State private var heading: Heading = .windUp
    @State private var helmWhy: String?               // why Sail her could not start here
    @State private var soundOn = true                 // the Sound button (it lived in DioramaView, out of this view's scope; P52)
    @State private var windOn = true                  // the Wind button (Playback.windOn)
    private static let speeds: [Double] = [1, 10, 30, 60, 120, 300]   // 1x: as sailed, the water past her at her real speed
    /// the whole board, or Follow Typon at a zoom
    private static let zooms: [Double] = [1, 4, 16, 64]
    private static let time: DateFormatter = {
        let f = DateFormatter()
        f.timeZone = TimeZone(identifier: "America/Los_Angeles")      // the race's local time, as the page
        f.dateFormat = "h:mm:ss a"
        return f
    }()

    var body: some View {
        VStack(spacing: 10) {
            // "Wowla tacked": each rival's tack or gybe for about 6 s of real time at any replay speed (Turns.swift)
            let recent = scene.turns.filter { $0.t <= clock.t && $0.t > clock.t - 6 * max(clock.speed, 1) }
            if !recent.isEmpty {
                Text(recent.map { "\($0.name) \($0.kind)" }.joined(separator: " · "))
                    .font(.subheadline.bold()).padding(.horizontal, 12).padding(.vertical, 4)
                    .background(.orange.opacity(0.85), in: Capsule()).foregroundStyle(.black)
                    .transition(.opacity)
            }
            Text(scene.race.label).font(.headline)
            HStack(spacing: 16) {
                Button {
                    clock.playing ? scene.pause() : scene.play(); clock = scene.clock            // at the helm too: a pause
                } label: {
                    Label(clock.playing ? "Pause" : "Play", systemImage: clock.playing ? "pause.fill" : "play.fill")
                }
                Text(Self.time.string(from: Date(timeIntervalSince1970: clock.t))).monospacedDigit().frame(width: 120)
                Slider(value: Binding(get: { clock.fraction }, set: { scene.seek(fraction: $0); clock = scene.clock }))
                    .frame(width: 360)
                    .disabled(scene.helm != nil)                // at the helm the race runs on in real time
                Picker("Speed", selection: Binding(get: { clock.speed }, set: { scene.setSpeed($0); clock = scene.clock })) {
                    ForEach(Self.speeds, id: \.self) { Text("\(Int($0))×").tag($0) }
                }
                .pickerStyle(.menu)
                .disabled(scene.helm != nil)
            }
            // menus' choices did not reach the scene in the simulator: buttons throughout
            HStack(spacing: 8) {
                ForEach(Self.zooms, id: \.self) { z in
                    choice(z == 1 ? "Whole race" : "Follow \(Int(z))×", on: zoom == z) {
                        scene.setZoom(z); zoom = z
                        if z == 1 && heading == .chase { heading = .windUp; scene.setHeading(.windUp) }
                    }
                }
                Divider().frame(height: 28)
                choice("North up", on: heading == .north) { scene.setHeading(.north); heading = .north }
                choice("Wind up", on: heading == .windUp) { scene.setHeading(.windUp); heading = .windUp }
                choice("Chase", on: heading == .chase) {
                    scene.setHeading(.chase); heading = .chase
                    if zoom == 1 { zoom = 16 }                          // chase follows her
                }
                Divider().frame(height: 28)
                choice(soundOn ? "Sound on" : "Sound off", on: soundOn) { soundOn.toggle(); store.sound.on = soundOn }   // the wind, water, winches
                choice(windOn ? "Wind on" : "Wind off", on: windOn) { windOn.toggle(); scene.playback.windOn = windOn }     // the arrows round her
                choice("Map", on: store.chartOpen) {                                       // the chart window
                    if store.chartOpen { dismissWindow(id: "chart") } else { openWindow(id: "chart") }
                }
            }
            HStack(spacing: 8) {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(scene.race.highlights ?? [], id: \.self) { h in
                            Button(h.label) { scene.seek(to: h.t - 30); clock = scene.clock }     // a little before it
                                .buttonStyle(.bordered)
                        }
                    }
                }
                .frame(maxWidth: 520)
                .disabled(scene.helm != nil)
                Divider().frame(height: 28)
                choice("Onboard", on: store.immersiveOpen && store.stance == .onboard) { Task { await immerse(.onboard) } }
                choice("Behind", on: store.immersiveOpen && store.stance == .behind) { Task { await immerse(.behind) } }
                if store.immersiveOpen {
                    Button("Leave") { Task { await dismissImmersiveSpace() } }.buttonStyle(.bordered)
                }
                // Take Helm: sail her yourself, from a minute before the gun or from here; at her wheel, or from behind
                if scene.helm != nil {
                    Button("Leave helm") { scene.leaveHelm(); clock = scene.clock }.buttonStyle(.borderedProminent)
                } else if store.immersiveOpen {
                    Button("Take Helm") { takeHelm() }.buttonStyle(.borderedProminent)
                }
            }
            if let helmWhy, scene.helm == nil {
                Text("Take Helm: \(helmWhy)").font(.callout).foregroundStyle(.orange)
            }
        }
        .task { await demoHelm() }
    }

    /// for checking without clicks: `-demoHelm` (with -demoRace) goes aboard and takes the helm
    private func demoHelm() async {
        #if DEBUG
        guard UserDefaults.standard.bool(forKey: "demoHelm") else { return }
        await immerse(.onboard)
        try? await Task.sleep(for: .seconds(4))                   // the immersive scene loads
        takeHelm()
        #endif
    }

    private func choice(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.bordered)
            .tint(on ? Color.accentColor : nil)
    }

    private func takeHelm() {
        do { try scene.takeHelm(); helmWhy = nil } catch { helmWhy = SailSession.reason(error) }
        clock = scene.clock
    }

    /// Into the immersive view, or, already in it, to the other stance.
    private func immerse(_ s: Stance) async {
        store.stance = s
        if !store.immersiveOpen, case .opened = await openImmersiveSpace(id: "aboard") {
            dismissWindow(id: "races")                         // the race list out of the way; Leave brings it back
        }
    }
}

/// Holds the per-frame subscription and the scene it drives, outside SwiftUI's state.
@MainActor
final class Ticker {
    var subscription: EventSubscription?
    var scene: RaceScene?
    var sinceShown: Double = 0
    var sky: Entity?                                       // immersed: the sky round you
}
