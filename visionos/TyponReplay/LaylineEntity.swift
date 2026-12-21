import RealityKit
import UIKit
import ReplayCore

/// Take Helm's laylines on the water (HelmSession.laylines, LegTracker.swift): two ribbons from the next mark,
/// port tack red and starboard green, see-through, just over the tracks; hidden on a reach or with no course.
/// Rebuilt at most twice a second, as the lines are recomputed.
@MainActor
final class LaylineEntity: Entity {
    private var built = -Double.infinity

    required init() { super.init(); name = "laylines" }

    /// v: the session's view (nil = hide); y: the height of the tracks over the sea, board units.
    func update(_ v: LaylineView?, board: Board, zoom: Double, immersed: Bool, y: Float, now: Double) {
        guard let v, v.mode != .reach, let port = v.port, let stbd = v.stbd else {
            for c in Array(children) { c.removeFromParent() }
            built = -.infinity; return
        }
        guard now - built >= 0.5 else { return }
        built = now
        for c in Array(children) { c.removeFromParent() }
        let wide = max((immersed ? 0.6 : 3.0) * board.metres, 0.0015 / zoom)   // metres, never under 1.5 mm in the volume
        for (line, rgb) in [(port, UIColor(red: 0.86, green: 0.16, blue: 0.2, alpha: 0.6)), (stbd, UIColor(red: 0.15, green: 0.72, blue: 0.35, alpha: 0.6))] {
            let r = ribbon(line.pts.map { board.point(lat: $0.lat, lon: $0.lon) }, width: wide)
            guard !r.triangles.isEmpty else { continue }
            var d = MeshDescriptor(name: "layline")
            d.positions = MeshBuffers.Positions(r.points.map { SIMD3<Float>(Float($0[0]), y, Float($0[1])) })
            d.primitives = .triangles(r.triangles)
            guard let mesh = try? MeshResource.generate(from: [d]) else { continue }
            var m = UnlitMaterial(color: rgb)
            m.blending = .transparent(opacity: .init(floatLiteral: 0.6))
            addChild(ModelEntity(mesh: mesh, materials: [m]))
        }
    }
}
