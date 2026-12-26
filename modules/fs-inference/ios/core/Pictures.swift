import Accelerate
import CoreGraphics
import Foundation
import ImageIO

/// Pixels with an opacity in their highest byte, on white paper.
private final class OnPaper: Pixels {
  private let drawing: Bitmap
  var width: Int { drawing.width }
  var height: Int { drawing.height }

  init(_ drawing: Bitmap) { self.drawing = drawing }

  func read(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ out: UnsafeMutablePointer<UInt32>, _ stride: Int) {
    drawing.read(x, y, w, h, out, stride)
    for r in 0..<h {
      let row = out + r * stride
      for i in 0..<w where row[i] < opaque { row[i] = mix(0xffff_ffff, row[i], Float(row[i] >> 24) / 255) }
    }
  }
}

/// The opacity as grey: a mask drawn on a transparent canvas.
private final class Opacity: Pixels {
  private let drawing: Bitmap
  var width: Int { drawing.width }
  var height: Int { drawing.height }

  init(_ drawing: Bitmap) { self.drawing = drawing }

  func read(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ out: UnsafeMutablePointer<UInt32>, _ stride: Int) {
    drawing.read(x, y, w, h, out, stride)
    for r in 0..<h {
      let row = out + r * stride
      for i in 0..<w { row[i] = (row[i] &>> 24) &* 0x010101 }
    }
  }
}

/// A decoded picture. Positions from JavaScript refer to the upright file (`width` × `height`); very
/// large files are decoded smaller, so `pixels` can have fewer.
final class Picture {
  let pixels: Pixels
  private let opacity: Pixels?
  let width: Int
  let height: Int
  private var smaller: Pyramid?

  /// `transparent`: the highest byte of the pixels is their opacity.
  init(_ bitmap: Bitmap, transparent: Bool, _ width: Int, _ height: Int) {
    pixels = transparent ? OnPaper(bitmap) : bitmap
    opacity = transparent ? Opacity(bitmap) : nil
    self.width = width
    self.height = height
  }

  var scaleX: Double { Double(pixels.width) / Double(width) }
  var scaleY: Double { Double(pixels.height) / Double(height) }

  func view(_ channels: Channels) throws -> Pixels {
    if channels != .alpha { return pixels }
    guard let opacity else { throw InferenceError(.input, "This picture has no transparency to use as a mask") }
    return opacity
  }

  /// Smaller copies are kept with the picture: a page is read in several calls.
  func pyramid(_ workers: Workers) -> Pyramid {
    if let smaller { return smaller }
    let made = Pyramid(pixels, workers)
    smaller = made
    return made
  }
}

/// Decodes pictures and keeps the last two for the calls that follow: a page is read in several
/// steps. What the running job uses is never taken away from it, see `settle`.
final class Pictures {
  /// A page and its mask.
  private static let keep = 2
  /// 60 megapixels: 240 MB while it is being written.
  private static let maxResult = 60_000_000

  private struct Entry {
    let key: String
    let picture: Picture
    var lastUsed: Double
    var busy = true
  }

  private let maxPixels: Int
  private let now: () -> Double
  /// Oldest first.
  private var recent: [Entry] = []
  var count: Int { recent.count }

  init(maxPixels: Int, now: @escaping () -> Double = uptime) {
    self.maxPixels = maxPixels
    self.now = now
  }

  func get(_ uri: String) throws -> Picture {
    let file = try fileOf(uri)
    var info = stat()
    guard stat(file.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { throw InferenceError(.image, "The picture does not exist: \(file.lastPathComponent)") }
    let key = "\(file.path)|\(info.st_size)|\(info.st_mtimespec.tv_sec).\(info.st_mtimespec.tv_nsec)"
    if let i = recent.firstIndex(where: { $0.key == key }) {
      var known = recent.remove(at: i)
      known.busy = true
      known.lastUsed = now()
      recent.append(known)
      return known.picture
    }
    makeRoom(Pictures.keep - 1) // before decoding: photos are large
    let picture = try autoreleasepool { try decode(file) }
    recent.append(Entry(key: key, picture: picture, lastUsed: now()))
    return picture
  }

  /// The job is done with its pictures.
  func settle() {
    for i in recent.indices where recent[i].busy {
      recent[i].lastUsed = now()
      recent[i].busy = false
    }
    makeRoom(Pictures.keep)
  }

  /// Lets go of pictures that were not used for `ms`.
  func releaseIdle(_ ms: Double) {
    let limit = now() - ms
    recent.removeAll { !$0.busy && $0.lastUsed <= limit }
  }

  func releaseAll() { recent = [] }

  private func makeRoom(_ keep: Int) {
    var over = recent.count - keep
    recent.removeAll { e in
      if e.busy || over <= 0 { return false }
      over -= 1
      return true
    }
  }

  private func decode(_ file: URL) throws -> Picture {
    let name = file.lastPathComponent
    let plain = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(file as CFURL, plain) else { throw InferenceError(.image, "The picture cannot be read: \(name)") }
    let index = CGImageSourceGetPrimaryImageIndex(source)
    guard let facts = CGImageSourceCopyPropertiesAtIndex(source, index, plain) as? [CFString: Any],
      let width = facts[kCGImagePropertyPixelWidth] as? Int, let height = facts[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
    else { throw InferenceError(.image, "This is not a picture: \(name)") }

    // Very large ones are read at half the size, a quarter …
    var part = 1
    while width / part * (height / part) > maxPixels { part *= 2 }
    var image: CGImage?
    if part <= 8 { image = CGImageSourceCreateImageAtIndex(source, index, [kCGImageSourceShouldCache: false, kCGImageSourceSubsampleFactor: part] as CFDictionary) }
    if part > 1, image.map({ $0.width / 2 * ($0.height / 2) > maxPixels / 2 }) ?? true {
      // Not every format can do that.
      image = CGImageSourceCreateThumbnailAtIndex(source, index, [
        kCGImageSourceShouldCache: false, kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: false,
        kCGImageSourceThumbnailMaxPixelSize: max(width, height) / part,
      ] as CFDictionary)
    }
    guard let image else { throw InferenceError(.image, "The picture is damaged: \(name)") }

    let transparent = ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let stored = try transparent ? Pictures.colours(image, name) : Pictures.drawn(image, name)
    let turn = CGImagePropertyOrientation(rawValue: (facts[kCGImagePropertyOrientation] as? NSNumber)?.uint32Value ?? 1) ?? .up
    let upright = try stored.upright(turn)
    let onItsSide = [.left, .leftMirrored, .right, .rightMirrored].contains(turn)
    return Picture(upright, transparent: transparent, onItsSide ? height : width, onItsSide ? width : height)
  }

  /// Opaque pictures.
  private static func drawn(_ image: CGImage, _ name: String) throws -> Bitmap {
    let out = try Bitmap(image.width, image.height)
    let layout = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
    guard let context = CGContext(data: out.data, width: out.width, height: out.height, bitsPerComponent: 8, bytesPerRow: out.width * 4, space: sRGB, bitmapInfo: layout) else {
      throw InferenceError(.memory, "No memory for \(name)")
    }
    context.interpolationQuality = .none
    context.setBlendMode(.copy)
    context.draw(image, in: CGRect(x: 0, y: 0, width: out.width, height: out.height))
    return out
  }

  /// Pictures with an opacity. A context would multiply the colours by it.
  private static func colours(_ image: CGImage, _ name: String) throws -> Bitmap {
    let layout = CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.first.rawValue)
    var format = vImage_CGImageFormat(bitsPerComponent: 8, bitsPerPixel: 32, colorSpace: Unmanaged.passUnretained(sRGB), bitmapInfo: layout, version: 0, decode: nil, renderingIntent: .defaultIntent)
    let out = try Bitmap(image.width, image.height)
    var buffer = out.buffer
    let problem = vImageBuffer_InitWithCGImage(&buffer, &format, nil, image, vImage_Flags(kvImageNoAllocate))
    if problem != kvImageNoError { throw InferenceError(problem == kvImageMemoryAllocationError ? .memory : .image, "The picture cannot be decoded: \(name)") }
    return out
  }

  /// Pixels from JavaScript: four bytes each (RGBA) or one (grey: masks and maps).
  static func from(_ bytes: Data, _ width: Int, _ height: Int) throws -> Picture {
    let sensible = 1...1 << 20
    try require(sensible ~= width && sensible ~= height && (bytes.count == width * height * 4 || bytes.count == width * height), "\(bytes.count) bytes are not \(width) × \(height) pixels")
    let out = try blank(width, height)
    let transparent = bytes.count == width * height * 4
    bytes.withUnsafeBytes { b in
      if transparent {
        for i in 0..<width * height { out.data[i] = UInt32(b[i &* 4 &+ 3]) << 24 | UInt32(b[i &* 4]) << 16 | UInt32(b[i &* 4 &+ 1]) << 8 | UInt32(b[i &* 4 &+ 2]) }
      } else {
        for i in 0..<width * height { out.data[i] = opaque | UInt32(b[i]) * 0x010101 }
      }
    }
    return Picture(out, transparent: transparent, width, height)
  }

  /// A picture to write to.
  static func blank(_ width: Int, _ height: Int) throws -> Bitmap {
    try require(width > 0 && height > 0 && width <= maxResult && height <= maxResult && width * height <= maxResult, "A result of \(width) × \(height) pixels is too large")
    return try Bitmap(width, height)
  }
}

extension Bitmap {
  fileprivate var buffer: vImage_Buffer { vImage_Buffer(data: data, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 4) }

  /// What a camera stored turned or mirrored, upright. Not a third picture in memory: photos are large.
  fileprivate func upright(_ orientation: CGImagePropertyOrientation) throws -> Bitmap {
    switch orientation {
    case .up: return self
    case .upMirrored: return mirrored()
    case .down: return try turned(kRotate180DegreesClockwise)
    case .downMirrored: return flipped()
    case .leftMirrored: return try turned(kRotate90DegreesClockwise).mirrored()
    case .right: return try turned(kRotate90DegreesClockwise)
    case .rightMirrored: return try turned(kRotate90DegreesClockwise).flipped()
    case .left: return try turned(kRotate270DegreesClockwise)
    }
  }

  private func turned(_ quarters: Int) throws -> Bitmap {
    let onItsSide = quarters != kRotate180DegreesClockwise
    let out = try Bitmap(onItsSide ? height : width, onItsSide ? width : height)
    var from = buffer
    var to = out.buffer
    _ = [UInt8](repeating: 0, count: 4).withUnsafeBufferPointer { vImageRotate90_ARGB8888(&from, &to, UInt8(quarters), $0.baseAddress!, vImage_Flags(kvImageNoFlags)) }
    return out
  }

  /// Left to right, in place.
  private func mirrored() -> Bitmap {
    for y in 0..<height {
      let row = data + y * width
      for x in 0..<width / 2 { swap(&row[x], &row[width - 1 - x]) }
    }
    return self
  }

  /// Top to bottom, in place.
  private func flipped() -> Bitmap {
    for y in 0..<height / 2 {
      let a = data + y * width
      let b = data + (height - 1 - y) * width
      for x in 0..<width { swap(&a[x], &b[x]) }
    }
    return self
  }
}
