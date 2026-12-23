import RealityKit
import ReplayCore
import UIKit

/// Typon's helm, two trimmers and the two for the kite, bent at the elbows and knees as they work: the page's setCrew (sailboat3d.js) on
/// the pieces its model exports (models.json crewRig), posed by ReplayCore's CrewWork. In the boat's frame.
@MainActor
final class CrewEntity {
    @MainActor private struct Person {
        let root = Entity(), upper: Entity, head: Entity
        /// [upper half, lower half, the joint between], left first
        let arms: [[Entity]], legs: [[Entity]], shoulders: [Entity], gloves: [Entity], boots: [Entity]
    }
    let root = Entity()
    private let people: [Person]
    private let points: [String: V3]
    /// the poses last drawn, and those being left behind when a second tack cuts the first short
    private(set) var shown: [CrewPose] = []
    private var leaving: (poses: [CrewPose], at: Double)?
    private var lastTack: Double?
    /// the winch handle (CrewWork.handle): which winch it is in and the way it points; nil out of them; and whether they wind it
    private(set) var handle: (side: Double, angle: Double)?
    private(set) var winding = false

    init?(_ rig: CrewRig, material: (CrewRig.Mesh) -> any Material) {
        guard let points = rig.points else { return nil }
        self.points = points
        func part(_ meshes: [CrewRig.Mesh]) -> Entity {
            var ds: [MeshDescriptor] = []
            for (i, m) in meshes.enumerated() {
                func v(_ a: [Float]) -> [SIMD3<Float>] { stride(from: 0, to: a.count - 2, by: 3).map { SIMD3(a[$0], a[$0 + 1], a[$0 + 2]) } }
                var d = MeshDescriptor(name: "crew\(i)")
                d.positions = MeshBuffers.Positions(v(m.pos)); d.normals = MeshBuffers.Normals(v(m.nrm))
                d.primitives = .triangles(m.idx); d.materials = .allFaces(UInt32(i))
                ds.append(d)
            }
            guard let mesh = try? MeshResource.generate(from: ds) else { return Entity() }
            let e = ModelEntity(mesh: mesh, materials: meshes.map(material))
            e.components.set(GroundingShadowComponent(castsShadow: true))
            return e
        }
        let kinds = (arm: part(rig.arm), forearm: part(rig.forearm), elbow: part(rig.elbow), thigh: part(rig.thigh), shin: part(rig.shin), knee: part(rig.knee),
                     shoulder: part(rig.shoulder), glove: part(rig.glove), boot: part(rig.boot), head: part(rig.head))
        func two(_ e: Entity) -> [Entity] { [e.clone(recursive: true), e.clone(recursive: true)] }
        /// a limb each side: [upper half, lower half, joint]
        func limbs(_ upper: Entity, _ lower: Entity, _ joint: Entity) -> [[Entity]] {
            let a = two(upper), b = two(lower), c = two(joint)
            return [[a[0], b[0], c[0]], [a[1], b[1], c[1]]]
        }
        var made: [Person] = []
        // the kite's two wear the forward trimmer's clothes; with a models.json from before them, there are three
        let kitePair = CrewWork.kiteAnchors.allSatisfy { points[$0] != nil } ? [rig.torsos[1], rig.torsos[1]] : []
        for torso in rig.torsos + kitePair {
            let p = Person(upper: part(torso), head: kinds.head.clone(recursive: true), arms: limbs(kinds.arm, kinds.forearm, kinds.elbow), legs: limbs(kinds.thigh, kinds.shin, kinds.knee),
                           shoulders: two(kinds.shoulder), gloves: two(kinds.glove), boots: two(kinds.boot))
            p.root.addChild(p.upper)
            for limb in p.arms + p.legs { for e in limb { p.root.addChild(e) } }
            for e in p.shoulders + p.gloves + p.boots { p.root.addChild(e) }
            p.head.position = [0, Float(rig.headY), 0]
            p.upper.addChild(p.head)
            made.append(p)
        }
        people = made
        for p in people { root.addChild(p.root) }
    }

    /// x: seconds from the boom's crossing (nil: none near); clock: real seconds; tackedAt: which tack this is, when
    /// you sail her yourself (nil in the replay); helmShown: false when you are the helm;
    /// up: how far the kite's two are to their work (KiteLog).
    func update(x: Double?, side: Double, kite: Bool, up: Double, clock: Double, wheel: Double, heel: Double, tackedAt: Double?, helmShown: Bool) {
        var poses = CrewWork.crew(x: x, side: side, kite: kite, clock: clock, wheel: wheel, up: up, anchors: points)
        // your next tack can come while they still work the last: they turn to it over a second, not in a jump
        if let now = tackedAt, let was = lastTack, now != was, !shown.isEmpty { leaving = (shown, clock) }
        lastTack = tackedAt
        if let l = leaving {
            let u = min(max(clock - l.at, 0), 1), s = u * u * (3 - 2 * u)
            if u >= 1 { leaving = nil } else { poses = zip(l.poses, poses).map { $0.mixed($1, s) } }
        }
        shown = poses
        handle = CrewWork.handle(x: x, side: side, kite: kite, clock: clock)
        winding = CrewWork.winding(x, kite: kite)
        for (p, q) in zip(people, poses) {
            let f = CrewFigure(q, heel: heel)
            p.root.position = SIMD3<Float>(q.hip)
            p.upper.orientation = simd_quatf(simd_float3x3(columns: (SIMD3<Float>(f.right), SIMD3<Float>(f.up), SIMD3<Float>(f.back))))
            p.head.orientation = simd_quatf(angle: Float(f.look), axis: [0, 1, 0]) * simd_quatf(angle: Float(f.pitch), axis: [1, 0, 0])
            for k in 0..<2 {
                Self.bend(p.arms[k], f.arms[k]); Self.bend(p.legs[k], f.legs[k])
                p.shoulders[k].position = SIMD3<Float>(f.arms[k][0]); p.gloves[k].position = SIMD3<Float>(f.arms[k][2])
                p.boots[k].position = SIMD3<Float>(f.legs[k][2]); p.boots[k].orientation = simd_quatf(angle: Float(q.yaw), axis: [0, 1, 0])
            }
        }
        people[0].root.isEnabled = helmShown
    }

    /// Two halves 1 m long about their middles, and the joint, laid along root, joint, end.
    private static func bend(_ e: [Entity], _ at: [V3]) {
        for i in 0..<2 {
            let a = SIMD3<Float>(at[i]), b = SIMD3<Float>(at[i + 1]), l = max(length(b - a), 1e-4)
            e[i].transform = Transform(scale: [1, l, 1], rotation: simd_quatf(from: [0, 1, 0], to: (b - a) / l), translation: (a + b) / 2)
        }
        e[2].position = SIMD3<Float>(at[1])
    }
}
