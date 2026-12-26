import Foundation

/// Text lines as input for the recogniser: `lineWidth`, `Pyramid` and `lineBatch` of
/// `packages/ocr/src/recognize.ts`, with the same numbers.
enum Lines {
  static let height = 48
  /// Network pixels per output step.
  static let step = 8
  /// Longer lines are squeezed.
  static let maxWidth = 3200
  /// Lines are read from the picture in pieces, so a long skewed line does not need its whole
  /// bounding box in memory.
  private static let piece = 256

  /// (v/255 − 0.5) / 0.5
  private static let norm: [Float] = (0..<256).map { Float(Double($0) / 127.5 - 1) }

  /// The four corners of a line in page pixels; the first edge is the reading direction.
  struct Quad: Sendable {
    var x0, y0, x1, y1, x2, y2, x3, y3: Double

    /// `n` is the first of eight numbers.
    init(_ numbers: [Double], at n: Int, scaleX: Double = 1, scaleY: Double = 1) {
      (x0, y0, x1, y1) = (numbers[n] * scaleX, numbers[n + 1] * scaleY, numbers[n + 2] * scaleX, numbers[n + 3] * scaleY)
      (x2, y2, x3, y3) = (numbers[n + 4] * scaleX, numbers[n + 5] * scaleY, numbers[n + 6] * scaleX, numbers[n + 7] * scaleY)
    }

    var thickness: Double { hypot(x3 - x0, y3 - y0) }

    /// Width at 48 px height.
    var width: Int {
      let length = hypot(x1 - x0, y1 - y0)
      return Int(max(Double(step), min(Double(maxWidth), (Double(height) * length / max(thickness, 1)).rounded(.up))))
    }
  }

  /// Tensor width: whole steps.
  static func paddedWidth(_ width: Int) -> Int { (width + step - 1) / step * step }

  /// One line as [3, 48, padded] planes in B, G, R order; the columns after `width` are mid grey (0).
  /// Bilinear, from a page that is small enough not to alias.
  static func sample(_ page: Pyramid, _ q: Quad, _ width: Int, _ padded: Int, _ out: UnsafeMutablePointer<Float>) throws {
    let plane = height * padded
    if padded > width { out.update(repeating: 0, count: 3 * plane) }
    let level = try page.level(q.thickness / Double(height))
    let scale = level.scale
    let w = level.image.width
    let h = level.image.height
    let maxX = Double(w - 1)
    let maxY = Double(h - 1)
    let ox = q.x0 * scale - 0.5
    let oy = q.y0 * scale - 0.5
    let ux = (q.x1 - q.x0) * scale / Double(width)
    let uy = (q.y1 - q.y0) * scale / Double(width)
    let vx = (q.x3 - q.x0) * scale / Double(height)
    let vy = (q.y3 - q.y0) * scale / Double(height)
    func clamp(_ v: Double, _ slack: Int, _ size: Int) -> Int { min(max(Int(v.rounded(.down)) + slack, 0), size - 1) }

    for start in stride(from: 0, to: width, by: piece) {
      let end = min(width, start + piece)
      // The positions are linear in x and y, so the piece's corners bound it.
      let ax = ox + vx * 0.5 + ux * (Double(start) + 0.5)
      let bx = ox + vx * 0.5 + ux * (Double(end) - 0.5)
      let ay = oy + vy * 0.5 + uy * (Double(start) + 0.5)
      let by = oy + vy * 0.5 + uy * (Double(end) - 0.5)
      let dx = vx * Double(height - 1)
      let dy = vy * Double(height - 1)
      // One pixel of slack: the loop below adds the same terms in another order.
      let left = clamp(min(ax, bx, ax + dx, bx + dx), -1, w)
      let top = clamp(min(ay, by, ay + dy, by + dy), -1, h)
      let right = clamp(max(ax, bx, ax + dx, bx + dx), 2, w)
      let bottom = clamp(max(ay, by, ay + dy, by + dy), 2, h)
      let stride = right - left + 1
      let rows = bottom - top + 1
      withRoom(UInt32.self, stride * rows) { d in
        level.image.read(left, top, stride, rows, d, stride)
        norm.withUnsafeBufferPointer { norm in
          for y in 0..<height {
            let rx = ox + vx * (Double(y) + 0.5) + ux * 0.5
            let ry = oy + vy * (Double(y) + 0.5) + uy * 0.5
            let blues = out + y * padded
            let greens = blues + plane
            let reds = greens + plane
            for x in start..<end {
              let fx = min(max(rx + ux * Double(x), 0), maxX)
              let fy = min(max(ry + uy * Double(x), 0), maxY)
              let xi = Int(fx)
              let yi = Int(fy)
              let tx = fx - Double(xi)
              let ty = fy - Double(yi)
              let p = (yi - top) * stride + xi - left
              let px = xi + 1 < w ? p + 1 : p
              let below = yi + 1 < h ? stride : 0
              let c00 = d[p]
              let c01 = d[px]
              let c10 = d[p + below]
              let c11 = d[px + below]
              let w00 = (1 - tx) * (1 - ty)
              let w01 = tx * (1 - ty)
              let w10 = (1 - tx) * ty
              let w11 = tx * ty
              let r = Double(red(c00)) * w00 + Double(red(c01)) * w01 + Double(red(c10)) * w10 + Double(red(c11)) * w11
              let g = Double(green(c00)) * w00 + Double(green(c01)) * w01 + Double(green(c10)) * w10 + Double(green(c11)) * w11
              let b = Double(blue(c00)) * w00 + Double(blue(c01)) * w01 + Double(blue(c10)) * w10 + Double(blue(c11)) * w11
              blues[x] = norm[Int(b + 0.5)]
              greens[x] = norm[Int(g + 0.5)]
              reds[x] = norm[Int(r + 0.5)]
            }
          }
        }
      }
    }
  }
}

/// The page and its half, quarter … sizes: large print is sampled from a smaller one.
final class Pyramid: @unchecked Sendable {
  struct Level {
    let image: Pixels
    let scale: Double
  }

  private let workers: Workers
  private let lock = NSLock()
  private var levels: [Level]

  init(_ page: Pixels, _ workers: Workers) {
    self.workers = workers
    levels = [Level(image: page, scale: 1)]
  }

  /// The page at a size where neighbouring samples are at most 1.6 px apart; `step` is their distance
  /// on the page. Ask once for every line before lines are sampled on several threads, or they wait.
  func level(_ step: Double) throws -> Level {
    lock.lock()
    defer { lock.unlock() }
    var k = 0
    while step / Double(1 << k) > 1.6 && k < 5 { k += 1 }
    while levels.count <= k {
      let previous = levels[levels.count - 1].image
      if previous.width < 64 || previous.height < 64 { return levels[levels.count - 1] }
      let half = try previous.resized(max(1, previous.width >> 1), max(1, previous.height >> 1), workers)
      levels.append(Level(image: half, scale: Double(half.width) / Double(levels[0].image.width)))
    }
    return levels[k]
  }
}
