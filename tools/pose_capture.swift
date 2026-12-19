// Crew motion from a video, on a Mac: Apple's Vision framework finds the person's 3D body pose in every frame
// (VNDetectHumanBodyPose3DRequest, macOS 14+, on the Mac itself: nothing is uploaded) and this writes it as JSON,
// for fitting to the replay's crew figures. How to film, and what happens next: docs/logging-and-playback.md
// ("Crew motion from video").
//
//   swift tools/pose_capture.swift grinding.mov                 -> grinding.pose.json beside the clip
//   swift tools/pose_capture.swift grinding.mov out.json --every 2
//
// The JSON: { source, fps, width, height, joints: [17 names], frames: [ { t, conf, height, cam, p, uv } ] }
//   t       seconds from the clip's start
//   p       each joint's position in metres, relative to the root (between the hips), in Vision's frame (y up)
//   cam     Vision's cameraOriginMatrix translation: the camera and the root relative to each other, so travel
//           across the frame shows (which way round is checked against uv on the first real clip)
//   uv      each joint where it is in the picture, 0..1 from the top left: for checking the fit against the video
//   height  the body height Vision assumed or measured; conf its confidence in the whole pose
// A frame with nobody found has t alone. Vision gives no per-joint confidence, only conf for the pose.
import AVFoundation
import CoreMedia
import Foundation
import Vision
import simd

struct Frame: Encodable {
    let t: Double
    var conf: Double? = nil, height: Double? = nil
    var cam: [Double]? = nil
    var p: [String: [Double]]? = nil
    var uv: [String: [Double]]? = nil
}
struct Capture: Encodable {
    let source: String, fps: Double, width: Int, height: Int
    let joints: [String]
    let frames: [Frame]
}

func fail(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }
let mm = { (x: Float) in (Double(x) * 1000).rounded() / 1000 }            // to the millimetre
let xyz = { (m: simd_float4x4) in [mm(m.columns.3.x), mm(m.columns.3.y), mm(m.columns.3.z)] }

// how the phone held the camera: the track's transform, as Vision's orientation (a portrait iPhone clip is .right)
func orientation(_ t: CGAffineTransform) -> CGImagePropertyOrientation {
    switch (t.a.rounded(), t.b.rounded(), t.c.rounded(), t.d.rounded()) {
    case (0, 1, -1, 0): return .right
    case (0, -1, 1, 0): return .left
    case (-1, 0, 0, -1): return .down
    default: return .up
    }
}

var args = Array(CommandLine.arguments.dropFirst()), every = 1
if let i = args.firstIndex(of: "--every") {
    guard i + 1 < args.count, let n = Int(args[i + 1]), n >= 1 else { fail("--every needs a whole number, 1 or more") }
    every = n; args.removeSubrange(i...(i + 1))
}
guard args.count == 1 || args.count == 2 else { fail("usage: swift tools/pose_capture.swift clip.mov [out.json] [--every N]") }
guard #available(macOS 14.0, *) else { fail("needs macOS 14 or later: the 3D body pose is new in it") }
try await capture(args, every: every)

@available(macOS 14.0, *)
func capture(_ args: [String], every: Int) async throws {
    let JOINTS: [(VNHumanBodyPose3DObservation.JointName, String)] = [
        (.root, "root"), (.spine, "spine"), (.centerShoulder, "center_shoulder"),
        (.centerHead, "center_head"), (.topHead, "top_head"),
        (.leftShoulder, "left_shoulder"), (.leftElbow, "left_elbow"), (.leftWrist, "left_wrist"),
        (.rightShoulder, "right_shoulder"), (.rightElbow, "right_elbow"), (.rightWrist, "right_wrist"),
        (.leftHip, "left_hip"), (.leftKnee, "left_knee"), (.leftAnkle, "left_ankle"),
        (.rightHip, "right_hip"), (.rightKnee, "right_knee"), (.rightAnkle, "right_ankle"),
    ]
    let input = URL(fileURLWithPath: args[0])
    let output = args.count == 2 ? URL(fileURLWithPath: args[1])
        : input.deletingPathExtension().appendingPathExtension("pose.json")

    let asset = AVURLAsset(url: input)
    guard let track = try await asset.loadTracks(withMediaType: .video).first else { fail("\(input.path): no video in it") }
    let (fps, transform, size) = try await track.load(.nominalFrameRate, .preferredTransform, .naturalSize)
    let turn = orientation(transform), upright = size.applying(transform)
    let reader = try AVAssetReader(asset: asset)
    let out = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    reader.add(out)
    guard reader.startReading() else { fail("\(input.path): cannot read it (\(reader.error?.localizedDescription ?? "unknown"))") }

    var frames: [Frame] = [], n = 0, found = 0
    while let sample = out.copyNextSampleBuffer() {
        defer { n += 1 }
        guard n % every == 0, let pixels = CMSampleBufferGetImageBuffer(sample) else { continue }
        var f = Frame(t: (CMSampleBufferGetPresentationTimeStamp(sample).seconds * 1000).rounded() / 1000)
        let request = VNDetectHumanBodyPose3DRequest()
        try VNImageRequestHandler(cvPixelBuffer: pixels, orientation: turn).perform([request])
        if let body = request.results?.first {                                // the most prominent person
            var p: [String: [Double]] = [:], uv: [String: [Double]] = [:]
            for (joint, name) in JOINTS {
                guard let q = try? body.recognizedPoint(joint) else { continue }
                p[name] = xyz(q.position)
                if let s = try? body.pointInImage(joint) { uv[name] = [mm(Float(s.location.x)), mm(Float(1 - s.location.y))] }
            }
            if p.count == JOINTS.count {
                f.conf = mm(body.confidence); f.height = mm(body.bodyHeight)
                f.cam = xyz(body.cameraOriginMatrix)
                f.p = p; f.uv = uv; found += 1
            }
        }
        frames.append(f)
        if frames.count % 30 == 0 { FileHandle.standardError.write("\(frames.count) frames, a body in \(found)\r".data(using: .utf8)!) }
    }
    guard reader.status == .completed else { fail("\(input.path): stopped reading at frame \(n) (\(reader.error?.localizedDescription ?? "unknown"))") }
    guard found > 0 else { fail("\(input.path): no body found in any of its \(frames.count) frames: is the whole person in shot?") }

    let result = Capture(source: input.lastPathComponent, fps: Double(fps) / Double(every),
                          width: Int(abs(upright.width)), height: Int(abs(upright.height)),
                          joints: JOINTS.map { $0.1 }, frames: frames)
    let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
    try enc.encode(result).write(to: output)
    print("\(output.path): \(frames.count) frames, a body in \(found) (\(Int(100 * Double(found) / Double(frames.count)))%)")
}
