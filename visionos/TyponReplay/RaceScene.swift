import Foundation
import RealityKit
import UIKit
import ReplayCore

/// One race in RealityKit: the board (chart on the land's relief, the bridge), and every boat from its model,
/// painted in its own colours, with a rival's crew and the name on its main from the race's extras file. Each
/// frame the clock moves on and every boat and its parts are set from ReplayCore's BoatPose, as make_ar.py
/// keys them in the AR dioramas.
@MainActor
final class RaceScene {
    let root = Entity()
    let race: RaceFile
    private(set) var clock: ReplayClock
    private var rigs: [Rig] = []

    private struct Rig {
        let boat: Entity
        let model: BoatModel
        let track: Track
        let boom: Entity?, jib: Entity?, spin: Entity?, crew: Entity?
        let names: [Entity]
    }

    private init(race: RaceFile) {
        self.race = race
        clock = ReplayClock(start: race.replay.t0, end: race.replay.t1, speed: 30)
    }

    static func load(_ entry: RaceIndex.Entry, store: ReplayStore) async throws -> RaceScene {
        guard let models = store.models else { throw URLError(.cannotLoadFromNetwork) }
        let race = try await store.race(entry.id)
        let scene = RaceScene(race: race)
        let board = try await Entity(contentsOf: store.file(entry.id + ".board.usdz", key: entry.boardKey))
        // a box over the board for the drag that turns it (a volume's gestures need an input target)
        let b = race.board, depth = Float(b.half[1] + b.south)
        let target = Entity()
        target.components.set(CollisionComponent(shapes: [ShapeResource.generateBox(size: [Float(2 * b.half[0]), 0.04, depth])
            .offsetBy(translation: [0, 0.02, Float(b.south - b.half[1]) / 2])]))
        target.components.set(InputTargetComponent())
        scene.root.addChild(board)
        scene.root.addChild(target)
        let extras = try await Entity(contentsOf: store.file(entry.id + ".extras.usdz", key: entry.extrasKey))
        var protos: [String: Entity] = [:]
        for (i, look) in race.boats.enumerated() {
            guard i < race.replay.boats.count, let model = models.models[look.model] else { continue }
            if protos[look.model] == nil {
                protos[look.model] = try await Entity(contentsOf: store.file("models/\(look.model).usdz", key: models.key))
            }
            let boat = protos[look.model]!.clone(recursive: true)
            boat.name = look.name
            paint(boat, look)
            let boom = boat.findEntity(named: "boom")
            if let extra = extras.findEntity(named: "R\(i)") {         // a rival's crew, and its name on the main
                if let crew = extra.findEntity(named: "crew") { boat.addChild(crew) }
                for j in 0..<2 { if let n = extra.findEntity(named: "name\(j)") { boom?.addChild(n) } }
            }
            let names = (0..<2).compactMap { boom?.findEntity(named: "name\($0)") }
            shadows(boat)
            scene.root.addChild(boat)
            scene.rigs.append(Rig(boat: boat, model: model, track: race.replay.boats[i], boom: boom, jib: boat.findEntity(named: "jib"),
                                  spin: boat.findEntity(named: "spin"), crew: boat.findEntity(named: "crew"), names: names))
        }
        scene.apply()
        return scene
    }

    // ---- the clock ----
    func tick(_ seconds: Double) { guard clock.playing else { return }; clock.advance(by: seconds); apply() }
    func play() { clock.play() }
    func pause() { clock.pause() }
    func seek(fraction: Double) { clock.seek(to: clock.start + fraction * (clock.end - clock.start)); apply() }
    func setSpeed(_ s: Double) { clock.speed = s }

    /// Every boat and its parts at the clock's time.
    func apply() {
        let t = clock.t
        for r in rigs {
            guard let f = r.track.state(at: t, t0: race.replay.t0) else { r.boat.isEnabled = false; continue }
            r.boat.isEnabled = true
            let p = BoatPose(frame: f, model: r.model, board: race.board)
            r.boat.transform = Transform(scale: SIMD3(repeating: Float(p.scale)),
                                         rotation: simd_quatf(angle: Float(p.yaw), axis: [0, 1, 0]) * simd_quatf(angle: Float(p.roll), axis: [0, 0, 1]),
                                         translation: [Float(p.x), 0, Float(p.z)])
            place(r.boom, at: r.model.pivots["boom"], turn: simd_quatf(angle: Float(p.boom), axis: [0, 1, 0]), mirror: p.boomMirror)
            let axis = r.model.jibAxis.count == 3 ? normalize(SIMD3<Float>(Float(r.model.jibAxis[0]), Float(r.model.jibAxis[1]), Float(r.model.jibAxis[2]))) : SIMD3<Float>(0, 1, 0)
            place(r.jib, at: r.model.pivots["jib"], turn: simd_quatf(angle: Float(p.jib), axis: axis), mirror: p.jibMirror)
            r.jib?.isEnabled = p.jibVisible
            place(r.spin, at: r.model.pivots["spin"], turn: simd_quatf(angle: Float(p.spin), axis: [0, 1, 0]), mirror: p.spinSide < 0)
            r.spin?.isEnabled = p.spinVisible
            r.crew?.scale = [p.crewMirror ? -1 : 1, 1, 1]
            if r.names.count == 2 { r.names[0].isEnabled = p.name0Visible; r.names[1].isEnabled = !p.name0Visible }
        }
    }

    /// A part at its pivot, turned, and mirrored left-right (scale x -1) when asked.
    private func place(_ e: Entity?, at pivot: [Double]?, turn: simd_quatf, mirror: Bool) {
        guard let e else { return }
        let at = pivot.map { SIMD3<Float>(Float($0[0]), Float($0[1]), Float($0[2])) } ?? e.position
        e.transform = Transform(scale: [mirror ? -1 : 1, 1, 1], rotation: turn, translation: at)
    }

    // ---- looks ----
    /// The meshes make_vision.py names for their role take the boat's colours: hull_*, stripe_*, kite0_*,
    /// kite1_*; Typon's sail marks (marks_*) and her kite's number and eagle (own_*) are hers alone.
    private static func paint(_ e: Entity, _ look: BoatLook) {
        if var mc = e.components[ModelComponent.self] {
            let role = e.name.split(separator: "_").first.map(String.init) ?? ""
            var colour: String?, finish = Finish.satin
            switch role {
            case "hull": colour = look.hull; finish = .gloss
            case "stripe": colour = look.stripe; finish = .stripe
            case "kite0": colour = look.kite.first; finish = .cloth
            case "kite1": colour = look.kite.count > 1 ? look.kite[1] : look.kite.first; finish = .cloth
            case "marks": if let m = look.marks { colour = m; finish = .stripe } else { e.isEnabled = false }
            case "own": if !look.own { e.isEnabled = false }
            default: break
            }
            if let colour {
                mc.materials = mc.materials.map { _ in material(colour, finish) }
                e.components.set(mc)
            }
        }
        for c in e.children { paint(c, look) }
    }

    private static func shadows(_ e: Entity) {
        if e.components.has(ModelComponent.self) { e.components.set(GroundingShadowComponent(castsShadow: true)) }
        for c in e.children { shadows(c) }
    }

    /// make_ar.py's FINISH table, in RealityKit's physically based material
    enum Finish { case gloss, stripe, cloth, satin }

    private static func material(_ hex: String, _ finish: Finish) -> PhysicallyBasedMaterial {
        var m = PhysicallyBasedMaterial()
        m.baseColor = .init(tint: UIColor(hex: hex))
        m.metallic = 0.0
        switch finish {
        case .gloss: m.roughness = 0.25; m.clearcoat = 1.0; m.clearcoatRoughness = 0.08
        case .stripe: m.roughness = 0.6
        case .cloth: m.roughness = 0.9
        case .satin: m.roughness = 0.5
        }
        m.faceCulling = .none                                       // a sail is one sheet
        return m
    }
}

extension UIColor {
    /// "#rrggbb"
    convenience init(hex: String) {
        let v = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x808080
        self.init(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
    }
}
