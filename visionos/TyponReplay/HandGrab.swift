import ARKit
import RealityKit
import ReplayCore

/// Take Helm with your hands (the headset; the Simulator has no hand tracking, and the pinch on the wheel still
/// steers there): ARKit's hand tracking while the immersive view is open. A closed hand (RimGrab.closed) is a
/// fist; RaceScene asks for the fists each frame and holds the wheel with those on its rim (RimGrip).
@MainActor
final class HandGrab {
    private let session = ARKitSession()
    private let provider = HandTrackingProvider()
    private var latest: [HandAnchor.Chirality: HandAnchor] = [:]
    /// why the hands are not tracked, if they are not (no support, or the wearer said no)
    private(set) var unavailable: String?

    /// Track the hands until the task is cancelled (the immersive view goes). The first run asks the wearer
    /// (NSHandsTrackingUsageDescription in Info.plist).
    func run() async {
        guard HandTrackingProvider.isSupported else { unavailable = "no hand tracking here"; return }
        do { try await session.run([provider]) } catch { unavailable = error.localizedDescription; return }
        for await update in provider.anchorUpdates {
            let a = update.anchor
            latest[a.chirality] = update.event == .removed || !a.isTracked ? nil : a
        }
    }

    func stop() { session.stop(); latest = [:] }

    /// Each closed hand: 0 left, 1 right, and where it grips (its middle knuckle), in world space.
    func fists() -> [Int: SIMD3<Float>] {
        var out: [Int: SIMD3<Float>] = [:]
        for (side, a) in latest {
            guard let sk = a.handSkeleton else { continue }
            func at(_ j: HandSkeleton.JointName) -> SIMD3<Float> {
                let m = a.originFromAnchorTransform * sk.joint(j).anchorFromJointTransform
                return SIMD3(m.columns.3.x, m.columns.3.y, m.columns.3.z)
            }
            let palm = (at(.middleFingerKnuckle) + at(.wrist)) / 2
            let tips = [at(.indexFingerTip), at(.middleFingerTip), at(.ringFingerTip)]
            let d = { (v: SIMD3<Float>) in SIMD3<Double>(Double(v.x), Double(v.y), Double(v.z)) }
            guard RimGrab.closed(tips: tips.map(d), palm: d(palm)) else { continue }
            out[side == .left ? 0 : 1] = at(.middleFingerKnuckle)
        }
        return out
    }
}
