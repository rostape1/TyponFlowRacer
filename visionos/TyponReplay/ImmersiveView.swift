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
    // the wheel held by a pinch (Take Helm); gesture state, so a cancelled pinch (hand tracking lost) clears it too
    @GestureState private var grip: WheelGrip?
    // your hands on the wheel's rim (Take Helm, on the headset)
    @State private var hands = HandGrab()

    var body: some View {
        RealityView { content in
            let world = Entity()
            world.name = "world"
            content.add(world)
            let sky = Self.sky()
            ticker.sky = sky
            content.add(sky)
            ticker.subscription = content.subscribe(to: SceneEvents.Update.self) { event in
                ticker.scene?.tick(event.deltaTime)
                if let s = ticker.scene { ticker.sky?.orientation = s.root.orientation }     // it turns with the world, so the sun stays put in it
            }
        } update: { content in
            guard let world = content.entities.first(where: { $0.name == "world" }) else { return }
            if let scene, scene.root.parent == nil {
                for c in Array(world.children) { c.removeFromParent() }
                world.addChild(scene.root)
            }
        }
        // Take Helm: pinch the wheel and move your hand round its hub; it follows, and stays where you let go
        .gesture(DragGesture(minimumDistance: 0).targetedToAnyEntity()
            .updating($grip) { v, grip, _ in
                guard let helm = scene?.helm, let w = scene?.wheelEntity, v.entity == w, let parent = w.parent else { return }
                let p = v.convert(v.location3D, from: .local, to: parent) - w.position
                let a = Double(atan2(p.y, p.x))                          // round the hub, counter-clockwise from the helm
                if var g = grip { helm.grip(g.wheel(handAngle: a)); g.follow(handAngle: a); grip = g }
                else { grip = WheelGrip(handAngle: a, wheel: helm.wheel) }
            })
        .onChange(of: grip == nil) { _, free in scene?.helm?.pinched = !free }              // held: the helmsman lets go
        .task(id: store.currentRaceID) { await load() }
        .task { await hands.run() }
        .onChange(of: store.stance) { _, s in scene?.setStance(s) }
        .onAppear { store.immersiveOpen = true; store.sound.immersed = true; store.playback?.slowTacks = true }      // slow through her tacks
        .onDisappear { store.immersiveOpen = false; store.sound.immersed = false; hands.stop(); store.playback?.slowTacks = false; scene?.leaveHelm();   // off the boat, off the helm
                        openWindow(id: "races") }   // the race list back (closed on the way in)
    }

    private func load() async {
        guard let id = store.currentRaceID, let entry = store.races.first(where: { $0.id == id }) else { return }
        do {
            let s = try await RaceScene.load(entry, store: store, playback: store.playback, stance: store.stance)
            await Self.lightWithSky(s.root, race: s.race)
            if let key = entry.skyKey, let sky = ticker.sky {
                do { try await Self.dress(sky, with: store.file(entry.id + ".sky.usdz", key: key)) }
                catch { print("TyponReplay: the race's sky did not load, the plain one stays: \(error)") }
            }
            s.hands = hands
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

    /// The race's own sky in the plain one's place: the page's clouds, sun and blue (tools/bake_sky.mjs, make_vision.py), on a
    /// dome whose way round is in the file. Shown as it is, no light on it.
    private static func dress(_ sky: Entity, with file: URL) async throws {
        let dome = try await Entity(contentsOf: file)
        func unlit(_ e: Entity) {
            if var m = e.components[ModelComponent.self] {
                m.materials = m.materials.map { old in
                    guard let p = old as? PhysicallyBasedMaterial, let t = p.baseColor.texture else { return old }
                    var u = UnlitMaterial(applyPostProcessToneMap: false); u.color = .init(tint: .white, texture: t)
                    return u
                }
                e.components.set(m)
            }
            for c in e.children { unlit(c) }
        }
        unlit(dome)
        dome.scale = [20_000, 20_000, 20_000]
        sky.components.remove(ModelComponent.self)
        sky.scale = [1, 1, 1]
        for c in Array(sky.children) { c.removeFromParent() }
        sky.addChild(dome)
    }

    /// Everything lit by the race's sky (the page's: sky3d.js, the sun and the race's cloud in it, from the race file)
    /// rather than the system's default room: the water and the hulls reflect it. The image has the sun's azimuth in
    /// its middle column, which RealityKit puts ahead (-z), so the light is turned to face the sun. Older files
    /// without a sky get the plain gradient. The sun stays the directional light too.
    private static func lightWithSky(_ root: Entity, race: RaceFile) async {
        var env: EnvironmentResource?
        if let sky = race.sky, sky.valid, let img = floatImage(sky) { env = try? await EnvironmentResource(equirectangular: img) }
        if env == nil, let img = skyImage(width: 64, sea: true) { env = try? await EnvironmentResource(equirectangular: img) }
        guard let env else { return }
        let light = Entity()
        light.components.set(ImageBasedLightComponent(source: .single(env), intensityExponent: 0))
        if race.sky != nil, let sun = race.sun, sun.count == 2 {
            let d = toSun(azimuth: sun[0], elevation: 0)
            light.look(at: SIMD3<Float>(Float(d.x), 0, Float(d.z)), from: .zero, relativeTo: nil)
        }
        root.addChild(light)
        func receive(_ e: Entity) {
            if e.components.has(ModelComponent.self) { e.components.set(ImageBasedLightReceiverComponent(imageBasedLight: light)) }
            for c in e.children { receive(c) }
        }
        receive(root)
    }

    /// The race file's sky as a floating-point image (it keeps the sun's full brightness)
    private static func floatImage(_ sky: Sky) -> CGImage? {
        var px = [Float](repeating: 1, count: sky.w * sky.h * 4)
        for i in 0..<(sky.w * sky.h) { for c in 0..<3 { px[i * 4 + c] = sky.rgb[i * 3 + c] } }
        let data = px.withUnsafeBufferPointer { Data(buffer: $0) }
        guard let provider = CGDataProvider(data: data as CFData),
              let space = CGColorSpace(name: CGColorSpace.extendedLinearSRGB) else { return nil }
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.floatComponents.rawValue
            | CGBitmapInfo.byteOrder32Little.rawValue)
        return CGImage(width: sky.w, height: sky.h, bitsPerComponent: 32, bitsPerPixel: 128, bytesPerRow: sky.w * 16,
                       space: space, bitmapInfo: info, provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    /// The sky from top to bottom. For the dome, the same both ways from the horizon in the middle, so it reads
    /// the same whichever way the sphere's texture runs; for the light (sea: true, equirectangular, 2:1), the
    /// sea's dark blue below the horizon.
    private static func skyImage(width w: Int = 1, sea: Bool = false) -> CGImage? {
        let h = sea ? w / 2 : 256
        var px = [UInt8](repeating: 255, count: w * h * 4)
        for y in 0..<h {
            let d = abs(Double(y) / Double(h - 1) - 0.5) * 2     // 0 at the horizon, 1 at the poles
            let k = pow(d, 0.45)
            let top: (Double, Double, Double) = (0.25, 0.48, 0.80), haze: (Double, Double, Double) = (0.85, 0.89, 0.93)
            var c = (haze.0 + (top.0 - haze.0) * k, haze.1 + (top.1 - haze.1) * k, haze.2 + (top.2 - haze.2) * k)
            if sea && Double(y) > Double(h - 1) / 2 { c = (0.06, 0.16, 0.22) }
            for x in 0..<w {
                let i = (y * w + x) * 4
                px[i] = UInt8(c.0 * 255); px[i + 1] = UInt8(c.1 * 255); px[i + 2] = UInt8(c.2 * 255)
            }
        }
        guard let provider = CGDataProvider(data: Data(px) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                       space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}
