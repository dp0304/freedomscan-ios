import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import QuartzCore

/// Pictures that are files already: codes in them, and the live finder on them (for the dev screen).
enum Pictures {
  /// Longest side of the frames that the finder is measured with, as on Android.
  private static let frame = 640

  /// A local file from JavaScript: a file:// URI or a path. Not `URL(string:)`: up to iOS 16 it gives up at a
  /// space or a Chinese character.
  static func file(_ uri: String) throws -> URL {
    let path = uri.lowercased().hasPrefix("file://") ? uri.dropFirst(7).drop { $0 != "/" } : uri[...]
    guard path.hasPrefix("/") else { throw PhotoError("Only files can be read, not \"\(uri.prefix(40))\"") }
    return URL(fileURLWithPath: path.count == uri.count ? uri : path.removingPercentEncoding ?? String(path))
  }

  /// Upright, its longest side at most `side`.
  static func load(_ uri: String, side: Int) throws -> CGImage {
    let url = try file(uri)
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: side
    ]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw PhotoError("Not a picture: \(url.lastPathComponent)") }
    return picture
  }

  /// Codes in a picture, corners as fractions of it when upright. `side`: how large to look at it at most;
  /// small shows whether a code can be read from far away.
  static func codes(_ uri: String, _ kinds: [String], side: Double) throws -> [[String: Any]] {
    let picture = try load(uri, side: side.isFinite ? Int(min(max(side, 80), 4096)) : 3000)
    return CodeReader(kinds).readThoroughly(picture).map { code in
      ["type": code.type, "text": code.text, "corners": flat(code.corners)]
    }
  }

  /// The finder on one picture, `times` times.
  static func analyze(_ uri: String, _ detect: Detect, guide: Double, times: Double) throws -> [String: Any] {
    let picture = try load(uri, side: 4 * frame)
    let scale = Double(frame) / Double(max(picture.width, picture.height))
    let (width, height) = (max(1, Int((Double(picture.width) * scale).rounded())), max(1, Int((Double(picture.height) * scale).rounded())))
    guard let buffer = cameraFrame(picture, width, height) else { throw PhotoError("The picture could not be read") }
    let aspect = guide > 0 && guide.isFinite ? Float(max(guide, 1 / guide)) : 0
    var options = fs_options(detect: detect == .card ? 1 : 0, aspect: aspect, focal: 0)
    let count = times.isFinite ? Int(min(max(times, 1), 1000)) : 1
    let finder = fs_finder_create()
    defer { fs_finder_destroy(finder) }
    var quad = fs_quad()
    var found: Int32 = 0
    let start = CACurrentMediaTime()
    let ran: Void? = withPlanes(buffer) { image in
      for _ in 0..<count { found = fs_finder_find(finder, &image, &options, nil, &quad) }
    }
    if ran == nil { throw PhotoError("The picture is too small") }
    let spent = CACurrentMediaTime() - start

    // Brightness and focus as the camera session sees them.
    let live = LiveFinder()
    live.setOptions(detect, guide: guide, autoCapture: false)
    var seen: Detection?
    for i in 0..<3 { seen = live.process(buffer, rotation: 0, time: Double(i) / 30, signals: Signals(), torch: false) }
    let result: [String: Any] = [
      "image": found == 0 ? NSNull() : flat(points(quad).map { CGPoint(x: $0.x / CGFloat(width), y: $0.y / CGFloat(height)) }),
      "confidence": Double(quad.confidence),
      "support": [quad.support.0, quad.support.1, quad.support.2, quad.support.3].map(Double.init),
      "luma": seen?.luma ?? 0,
      "sharpness": seen?.sharpness ?? 0,
      "ms": spent * 1000 / Double(count),
      "width": width,
      "height": height
    ]
    return result
  }

  /// A picture as the camera would deliver it: brightness and colour apart (BT.601, full range).
  static func cameraFrame(_ picture: CGImage, _ width: Int, _ height: Int) -> CVPixelBuffer? {
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    let drawn = pixels.withUnsafeMutableBytes { bytes -> Bool in
      guard let space = CGColorSpace(name: CGColorSpace.sRGB),
        let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
      else { return false }
      // (the highest one sharpens edges, which no camera frame shows)
      context.interpolationQuality = .medium
      context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    var made: CVPixelBuffer?
    let options = [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary
    guard drawn, CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange, options, &made) == kCVReturnSuccess, let frame = made else { return nil }
    CVPixelBufferLockBaseAddress(frame, [])
    defer { CVPixelBufferUnlockBaseAddress(frame, []) }
    guard let luma = CVPixelBufferGetBaseAddressOfPlane(frame, 0)?.assumingMemoryBound(to: UInt8.self), let chroma = CVPixelBufferGetBaseAddressOfPlane(frame, 1)?.assumingMemoryBound(to: UInt8.self) else { return nil }
    let (lumaStep, chromaStep) = (CVPixelBufferGetBytesPerRowOfPlane(frame, 0), CVPixelBufferGetBytesPerRowOfPlane(frame, 1))
    pixels.withUnsafeBufferPointer { p in
      for y in 0..<height {
        for x in 0..<width {
          let i = 4 * (y * width + x)
          let (r, g, b) = (Int(p[i]), Int(p[i + 1]), Int(p[i + 2]))
          luma[y * lumaStep + x] = UInt8((77 * r + 150 * g + 29 * b + 128) >> 8)
        }
      }
      for y in 0..<(height + 1) / 2 {
        for x in 0..<(width + 1) / 2 {
          var (r, g, b): (Float, Float, Float) = (0, 0, 0)
          for k in 0..<4 {
            let i = 4 * (min(height - 1, 2 * y + k / 2) * width + min(width - 1, 2 * x + k % 2))
            r += Float(p[i])
            g += Float(p[i + 1])
            b += Float(p[i + 2])
          }
          func byte(_ v: Float) -> UInt8 { UInt8(min(max(128.5 + v / 4, 0), 255)) }
          chroma[y * chromaStep + 2 * x] = byte(-0.1687 * r - 0.3313 * g + 0.5 * b)
          chroma[y * chromaStep + 2 * x + 1] = byte(0.5 * r - 0.4187 * g - 0.0813 * b)
        }
      }
    }
    return frame
  }
}

/// x0,y0 … x3,y3, as JavaScript gets corners.
func flat(_ corners: [CGPoint]) -> [Double] { corners.flatMap { [Double($0.x), Double($0.y)] } }
