// The person's outline in a picture, from Apple Vision (as Preview's Remove Background): a white-on-black mask.
// Used by crew_texture.py; run alone with:
//   swift tools/asset-gen/crew_person_mask.swift picture.png mask.png
import AppKit
import CoreImage
import Vision

let args = CommandLine.arguments
guard args.count == 3 else {
    print("usage: swift crew_person_mask.swift picture.png mask.png")
    exit(2)
}
let input = URL(fileURLWithPath: args[1]), output = URL(fileURLWithPath: args[2])
guard let image = CIImage(contentsOf: input) else {
    print("crew_person_mask: cannot read \(input.path)")
    exit(1)
}
let handler = VNImageRequestHandler(ciImage: image)
let request = VNGenerateForegroundInstanceMaskRequest()
try handler.perform([request])
guard let result = request.results?.first, !result.allInstances.isEmpty else {
    print("crew_person_mask: no person or object found in \(input.path)")
    exit(1)
}
let buffer = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler)
let mask = CIImage(cvPixelBuffer: buffer)
guard let cg = CIContext().createCGImage(mask, from: mask.extent),
      let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]) else {
    print("crew_person_mask: cannot render the mask")
    exit(1)
}
try png.write(to: output)
print("crew_person_mask: \(result.allInstances.count) found, mask \(cg.width) x \(cg.height): \(output.path)")
