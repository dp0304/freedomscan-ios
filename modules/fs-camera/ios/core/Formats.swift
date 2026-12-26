import CoreGraphics

/// Width and height in pixels, as the sensor lies (wider than high).
struct PixelSize: Equatable, Sendable {
  var width: Int
  var height: Int
  var count: Int { width * height }
  var cgSize: CGSize { CGSize(width: width, height: height) }
}

/// What matters of an `AVCaptureDevice.Format`.
struct FormatFacts: Sendable {
  /// Size of the moving picture.
  var video: PixelSize
  /// Sizes that photos can have.
  var photos: [PixelSize]
  /// Pictures a second at most.
  var rate: Double
  /// Made for photos: noise reduction, several exposures in one.
  var forPhotos: Bool
}

/// Which of the camera's formats to use.
enum FormatChoice {
  /// 12 megapixels: all the detail that a page at arm's length has, taken and stored in no time.
  private static let enough = 4000

  /// For 4:3 the system's own photo preset is right (nil). For 16:9 there is none, so one is chosen here.
  static func format(_ all: [FormatFacts], wide: Bool) -> Int? {
    if !wide { return nil }
    let fitting = all.indices.filter { i in
      let f = all[i]
      return isWide(f.video) && f.rate >= 24 && f.video.width >= 1280 && f.photos.contains(where: isWide)
    }
    // From the most to the least important.
    func rank(_ f: FormatFacts) -> [Int] {
      let photo = f.photos.filter(isWide).map(\.width).max() ?? 0
      return [
        min(photo, enough), // enough detail in the photo
        f.forPhotos ? 1 : 0,
        f.video.width >= 1920 ? 1 : 0, // a sharp preview
        -f.video.width, // but no larger than needed: every frame is looked at
        -Int(abs(f.rate - 30)) // (the formats for slow motion join sensor pixels)
      ]
    }
    return fitting.max { rank(all[$0]).lexicographicallyPrecedes(rank(all[$1])) }
  }

  /// `best`: the largest. Otherwise the smallest that is enough.
  static func photo(_ sizes: [PixelSize], wide: Bool, best: Bool) -> PixelSize? {
    let shaped = sizes.filter { wide == isWide($0) }
    let sorted = (shaped.isEmpty ? sizes : shaped).sorted { $0.count < $1.count }
    return best ? sorted.last : sorted.first { $0.width >= enough } ?? sorted.last
  }

  private static func isWide(_ s: PixelSize) -> Bool { s.height > 0 && abs(Double(s.width) / Double(s.height) - 16 / 9.0) < 0.03 }
}
