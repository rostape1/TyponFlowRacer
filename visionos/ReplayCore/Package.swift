// swift-tools-version:6.0
// The replay's logic without any graphics: the race files (static/races/vision/, tools/make_vision.py), the
// boats' interpolated state, where they go on the board and how their parts move. Foundation only, so it
// builds and tests on Linux too (swift test); the app (visionos/TyponReplay) draws it with RealityKit.
import PackageDescription

let package = Package(
    name: "ReplayCore",
    platforms: [.visionOS(.v2), .macOS(.v14), .iOS(.v17)],
    products: [.library(name: "ReplayCore", targets: ["ReplayCore"])],
    targets: [
        .target(name: "ReplayCore", resources: [.process("Resources/polar.json")]),
        .testTarget(name: "ReplayCoreTests", dependencies: ["ReplayCore"], resources: [.copy("Fixtures")]),
    ],
    swiftLanguageModes: [.v6]
)
