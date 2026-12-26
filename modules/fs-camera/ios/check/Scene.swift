import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// A page on a table as the phone sees it when it is held upright, with a mark of another colour in each
/// corner of the page, so that corners can be checked on the pixels themselves.
struct Scene {
  static let marks: [(name: String, rgb: [Double])] = [("red", [0.9, 0.1, 0.1]), ("green", [0.1, 0.7, 0.2]), ("blue", [0.1, 0.2, 0.9]), ("yellow", [0.95, 0.85, 0.1])]

  /// Upright, 3 : 4.
  let picture: CGImage
  /// Fractions of the upright picture, clockwise from the top left.
  let corners: [CGPoint]

  init(_ corners: [CGPoint] = [CGPoint(x: 0.2, y: 0.17), CGPoint(x: 0.83, y: 0.2), CGPoint(x: 0.8, y: 0.86), CGPoint(x: 0.16, y: 0.82)], width: Int = 1080, height: Int = 1440, page: Bool = true) {
    self.corners = corners
    let (w, h) = (CGFloat(width), CGFloat(height))
    func at(_ u: CGFloat, _ v: CGFloat) -> CGPoint {
      let (a, b, c, d) = (corners[0], corners[1], corners[2], corners[3])
      let top = CGPoint(x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u)
      let bottom = CGPoint(x: d.x + (c.x - d.x) * u, y: d.y + (c.y - d.y) * u)
      return CGPoint(x: (top.x + (bottom.x - top.x) * v) * w, y: (top.y + (bottom.y - top.y) * v) * h)
    }
    picture = drawing(width, height) { g in
      // A table with some grain.
      for i in 0..<60 {
        let shade = 0.36 + 0.05 * sin(Double(i) * 1.7) + 0.03 * sin(Double(i) * 0.31)
        g.setFillColor(red: shade, green: shade * 0.72, blue: shade * 0.5, alpha: 1)
        g.fill(CGRect(x: 0, y: h * CGFloat(i) / 60, width: w, height: h / 60 + 1))
      }
      if !page { return }
      func patch(_ u0: CGFloat, _ v0: CGFloat, _ u1: CGFloat, _ v1: CGFloat, _ rgb: [Double]) {
        g.setFillColor(red: rgb[0], green: rgb[1], blue: rgb[2], alpha: 1)
        g.addLines(between: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)])
        g.closePath()
        g.fillPath()
      }
      patch(0, 0, 1, 1, [0.95, 0.95, 0.93])
      for line in 0..<26 { patch(0.12, 0.14 + CGFloat(line) * 0.028, 0.5 + 0.38 * CGFloat((line * 7) % 10) / 10, 0.148 + CGFloat(line) * 0.028, [0.2, 0.2, 0.22]) }
      for (i, (u, v)) in [(0.0, 0.0), (1, 0), (1, 1), (0, 1)].enumerated() {
        let (u0, v0) = (CGFloat(u == 0 ? 0.015 : 0.915), CGFloat(v == 0 ? 0.01 : 0.94))
        patch(u0, v0, u0 + 0.07, v0 + 0.05, Scene.marks[i].rgb)
      }
    }
  }

  /// As a sensor delivers it that lies `rotation` degrees counter-clockwise in the phone.
  func native(_ rotation: Int, width: Int = 1440) -> CGImage { turned(picture, -rotation, longest: width) }
}

/// A picture drawn with the origin at the top left.
func drawing(_ width: Int, _ height: Int, _ draw: (CGContext) throws -> Void) rethrows -> CGImage {
  let g = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  g.translateBy(x: 0, y: CGFloat(height))
  g.scaleBy(x: 1, y: -1)
  try draw(g)
  return g.makeImage()!
}

/// Turned clockwise by quarters, moving pixels and not trusting any matrix of the module.
func turned(_ picture: CGImage, _ degrees: Int, longest: Int? = nil) -> CGImage {
  let quarters = ((degrees / 90) % 4 + 4) % 4
  let from = Pixels(picture)
  let (w, h) = quarters % 2 == 0 ? (from.width, from.height) : (from.height, from.width)
  var to = Pixels(width: w, height: h)
  for y in 0..<h {
    for x in 0..<w {
      switch quarters {
      case 0: to[x, y] = from[x, y]
      case 1: to[x, y] = from[y, from.height - 1 - x]
      case 2: to[x, y] = from[from.width - 1 - x, from.height - 1 - y]
      default: to[x, y] = from[from.width - 1 - y, x]
      }
    }
  }
  let image = to.image
  guard let longest, longest != max(w, h) else { return image }
  let scale = Double(longest) / Double(max(w, h))
  let (sw, sh) = (Int((Double(w) * scale).rounded()), Int((Double(h) * scale).rounded()))
  return drawing(sw, sh) { g in
    g.interpolationQuality = .high
    g.translateBy(x: 0, y: CGFloat(sh))
    g.scaleBy(x: 1, y: -1)
    g.draw(image, in: CGRect(x: 0, y: 0, width: sw, height: sh))
  }
}

/// RGBA, the first row at the top.
struct Pixels {
  let width: Int, height: Int
  var bytes: [UInt32]

  init(width: Int, height: Int) {
    (self.width, self.height) = (width, height)
    bytes = [UInt32](repeating: 0, count: width * height)
  }

  init(_ image: CGImage) {
    self.init(width: image.width, height: image.height)
    let (w, h) = (width, height)
    bytes.withUnsafeMutableBytes {
      let g = CGContext(data: $0.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
      g.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
  }

  subscript(x: Int, y: Int) -> UInt32 {
    get { bytes[y * width + x] }
    set { bytes[y * width + x] = newValue }
  }

  var image: CGImage {
    let data = bytes.withUnsafeBytes { Data($0) }
    return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: data as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
  }

  /// The mark of the scene that is around a point (in pixels), nil when there is none.
  func mark(near p: CGPoint) -> String? {
    var votes = [Int](repeating: 0, count: 4)
    let reach = Int(0.045 * Double(max(width, height)))
    for y in max(0, Int(p.y) - reach)...min(height - 1, max(0, Int(p.y) + reach)) {
      for x in max(0, Int(p.x) - reach)...min(width - 1, max(0, Int(p.x) + reach)) {
        let v = self[x, y]
        let rgb = [Double(v & 255) / 255, Double(v >> 8 & 255) / 255, Double(v >> 16 & 255) / 255]
        for (i, m) in Scene.marks.enumerated() where zip(m.rgb, rgb).allSatisfy({ abs($0 - $1) < 0.2 }) { votes[i] += 1 }
      }
    }
    let best = votes.indices.max { votes[$0] < votes[$1] }!
    return votes[best] > 20 ? Scene.marks[best].name : nil
  }
}

func save(_ image: CGImage, _ file: URL, orientation: Int = 1, png: Bool = false) {
  try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
  let out = CGImageDestinationCreateWithURL(file as CFURL, (png ? UTType.png : .jpeg).identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(out, image, [kCGImagePropertyOrientation: orientation, kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
  if !CGImageDestinationFinalize(out) { Checks.fail("could not write \(file.lastPathComponent)") }
}

/// What AVFoundation hands over for a frame.
func sample(_ frame: CVPixelBuffer, at time: Double) -> CMSampleBuffer {
  var format: CMFormatDescription?
  CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: frame, formatDescriptionOut: &format)
  var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 30), presentationTimeStamp: CMTime(seconds: time, preferredTimescale: 1_000_000_000), decodeTimeStamp: .invalid)
  var made: CMSampleBuffer?
  CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: frame, formatDescription: format!, sampleTiming: &timing, sampleBufferOut: &made)
  return made!
}

func cameraFrame(_ picture: CGImage) -> CVPixelBuffer { Pictures.cameraFrame(picture, picture.width, picture.height)! }

func away(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }

func text(_ p: [CGPoint]) -> String { p.map { String(format: "%.3f,%.3f", $0.x, $0.y) }.joined(separator: " ") }
