import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A local file from JavaScript: a file:// URI or a path.
func fileOf(_ uri: String) throws -> URL {
  if uri.hasPrefix("/") { return URL(fileURLWithPath: uri) }
  guard uri.lowercased().hasPrefix("file://") else { throw InferenceError(.input, "Only file:// URIs can be read, not \"\(uri.prefix(40))\"") }
  let rest = uri.dropFirst(7)
  guard let slash = rest.firstIndex(of: "/") else { throw InferenceError(.input, "The URI has no path") }
  let path = String(rest[slash...])
  // Not `URL(string:)`: up to iOS 16 it gives up at a space or a Chinese character.
  return URL(fileURLWithPath: path.removingPercentEncoding ?? path)
}

/// Files made for JavaScript, in the cache folder. Callers move what they want to keep: pictures stay
/// for a day, and of the number files (one map per page of text) only the newest `keepNumbers`.
final class ResultFiles {
  static let keepNumbers = 16

  private let folder: URL
  private var numbers: [URL] = []
  private var cleaned = false

  init(_ folder: URL) {
    self.folder = folder
  }

  func save(_ picture: Bitmap, png: Bool, quality: Int) throws -> URL {
    try create(png ? "png" : "jpg") { url in
      let options = [kCGImageDestinationLossyCompressionQuality: Double(quality) / 100] as CFDictionary
      guard let image = picture.image,
        let out = CGImageDestinationCreateWithURL(url as CFURL, (png ? UTType.png : .jpeg).identifier as CFString, 1, nil)
      else { throw InferenceError(.write, "the encoder does not start") }
      CGImageDestinationAddImage(out, image, options)
      if !CGImageDestinationFinalize(out) { throw InferenceError(.write, "the encoder failed") }
    }
  }

  func save(_ bytes: Data) throws -> URL {
    let file = try create("bin") { try bytes.write(to: $0) }
    numbers.append(file)
    while numbers.count > ResultFiles.keepNumbers { try? FileManager.default.removeItem(at: numbers.removeFirst()) }
    return file
  }

  private func create(_ type: String, _ write: (URL) throws -> Void) throws -> URL {
    let file = folder.appendingPathComponent("\(UUID().uuidString.lowercased()).\(type)")
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      if !cleaned { clean() }
      try autoreleasepool { try write(file) }
      return file
    } catch {
      try? FileManager.default.removeItem(at: file) // no half files
      throw InferenceError(.write, "The result cannot be saved: \((error as? InferenceError)?.message ?? error.localizedDescription)")
    }
  }

  /// What is left of earlier starts of the app.
  private func clean() {
    cleaned = true
    let limit = Date(timeIntervalSinceNow: -24 * 3600)
    for file in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] {
      let changed = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
      if file.pathExtension == "bin" || changed.map({ $0 < limit }) ?? false { try? FileManager.default.removeItem(at: file) }
    }
  }
}

/// The colour space of all pictures here, as on Android.
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

extension Bitmap {
  /// The same pixels for the encoders, not copied; the highest byte does not count.
  var image: CGImage? {
    let hold = Unmanaged.passRetained(self)
    guard let provider = CGDataProvider(dataInfo: hold.toOpaque(), data: data, size: count * 4, releaseData: { hold, _, _ in Unmanaged<Bitmap>.fromOpaque(hold!).release() }) else {
      hold.release()
      return nil
    }
    let layout = CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue)
    return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: sRGB, bitmapInfo: layout, provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
  }
}
