import SwiftUI
import RealityKit
import ReplayCore

/// The race at true size all round you: at Typon's helm, or following her from 30 m behind and 8 m up, the
/// world turned after her heading (eased, so a tack turns it over a couple of seconds). The diorama's controls
/// drive it: the two views share one clock (Playback).
struct ImmersiveView: View {
    @Environment(ReplayStore.self) private var store
    @Environment(\.openWindow) private var openWindow
    @State private var scene: RaceScene?
    @State private var ticker = Ticker()
    @State private var error: String?

    var body: some View {
        RealityView { content in
            let world = Entity()
            world.name = "world"
            content.add(world)
            content.add(Self.sky())
            ticker.subscription = content.subscribe(to: SceneEvents.Update.self) { event in
                ticker.scene?.tick(event.deltaTime)
            }
        } update: { content in
            guard let world = content.entities.first(where: { $0.name == "world" }) else { return }
            if let scene, scene.root.parent == nil {
                for c in Array(world.children) { c.removeFromParent() }
                world.addChild(scene.root)
            }
        }
        .task(id: store.currentRaceID) { await load() }
        .onChange(of: store.stance) { _, s in scene?.setStance(s) }
        .onAppear { store.immersiveOpen = true }
        .onDisappear { store.immersiveOpen = false; openWindow(id: "races") }   // the race list back (closed on the way in)
    }

    private func load() async {
        guard let id = store.currentRaceID, let entry = store.races.first(where: { $0.id == id }) else { return }
        do {
            let s = try await RaceScene.load(entry, store: store, playback: store.playback, stance: store.stance)
            scene = s; ticker.scene = s
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A sphere round you, seen from inside: deep blue overhead, paling to haze at the horizon. Far beyond the
    /// race's water, so the land and the bridge stand against it.
    private static func sky() -> Entity {
        var m = UnlitMaterial(color: UIColor(red: 0.62, green: 0.76, blue: 0.9, alpha: 1))
        if let img = skyImage(), let tex = try? TextureResource.generate(from: img, options: .init(semantic: .color)) {
            m.color = .init(tint: .white, texture: .init(tex))
        }
        let e = ModelEntity(mesh: .generateSphere(radius: 20_000), materials: [m])
        e.scale = [-1, 1, 1]                                   // turned inside out: drawn from within
        return e
    }

    /// The sky from top to bottom, the same both ways from the horizon in the middle, so it reads the same
    /// whichever way the sphere's texture runs.
    private static func skyImage() -> CGImage? {
        let h = 256
        var px = [UInt8](repeating: 255, count: h * 4)
        for y in 0..<h {
            let d = abs(Double(y) / Double(h - 1) - 0.5) * 2     // 0 at the horizon, 1 at the poles
            let k = pow(d, 0.45)
            let top: (Double, Double, Double) = (0.25, 0.48, 0.80), haze: (Double, Double, Double) = (0.85, 0.89, 0.93)
            px[y * 4] = UInt8((haze.0 + (top.0 - haze.0) * k) * 255)
            px[y * 4 + 1] = UInt8((haze.1 + (top.1 - haze.1) * k) * 255)
            px[y * 4 + 2] = UInt8((haze.2 + (top.2 - haze.2) * k) * 255)
        }
        guard let provider = CGDataProvider(data: Data(px) as CFData) else { return nil }
        return CGImage(width: 1, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: 4,
                       space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}
