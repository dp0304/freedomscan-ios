import Foundation

/// Tiles of one axis.
enum Tiles {
  /// Where tiles of `size` start so that they cover `total` with at least `overlap` in common. They
  /// are spread evenly, so no tile sticks out and the last one has as much context as the others.
  /// A picture smaller than one tile gets one tile that sticks out.
  static func starts(_ total: Int, _ size: Int, _ overlap: Int) -> [Int] {
    if total <= size { return [0] }
    let step = size - overlap
    let n = (total - overlap + step - 1) / step
    return (0..<n).map { rounded(Double($0) * Double(total - size) / Double(n - 1)) }
  }

  /// Weight of a tile along one axis against the tile before it, per output pixel: 0 where the
  /// earlier one is kept, 1 where this one is, and a ramp over the middle half of what they share.
  /// The outer quarters are not used: close to its edge a network has seen only half of the
  /// surroundings.
  static func ramp(_ size: Int, _ shared: Int) -> [Float]? {
    if shared <= 0 { return nil }
    let from = Double(shared) / 4
    let length = max(1, Double(shared) / 2)
    return (0..<size).map { Float(min(max((Double($0) + 0.5 - from) / length, 0), 1)) }
  }

  /// Lays `tile` over what is already on `canvas` at (`x`, `y`); parts outside the canvas are cut
  /// off. Tiles have to come row by row, left to right. `across` and `down` are the ramps against
  /// the tiles to the left and above, `next` is the ramp of the tile to the right.
  ///
  /// Where four tiles meet, with ramps a (across) and b (down), they have to end up with the weights
  /// (1−a)(1−b), a(1−b), (1−a)b and ab. As they are laid over each other, the lower left one needs
  /// b(1−a)/(1−ab) for that. Plain b would let its right edge shine through.
  static func blend(_ canvas: Canvas, _ tile: Bitmap, _ x: Int, _ y: Int, _ across: [Float]?, _ down: [Float]?, _ next: [Float]?) {
    let w = min(tile.width, canvas.width - x)
    let h = min(tile.height, canvas.height - y)
    if w <= 0 || h <= 0 { return }
    if across == nil && down == nil { return canvas.write(x, y, w, h, tile.data, tile.width) }
    // How much of each column the tile to the right takes over: the start of its ramp at the end of this one.
    var taken = [Float](repeating: 0, count: w)
    if let next {
      for (i, a) in next.enumerated() where taken.indices.contains(tile.width - next.count + i) { taken[tile.width - next.count + i] = a }
    }
    withRoom(UInt32.self, w) { row in
      for r in 0..<h {
        canvas.read(x, y + r, w, 1, row, w)
        let b = down?[r] ?? 1
        let line = tile.data + r * tile.width
        for c in 0..<w {
          let a = taken[c]
          let weight = b >= 1 || a <= 0 ? b : b * (1 - a) / (1 - a * b)
          row[c] = mix(row[c], line[c], weight * (across?[c] ?? 1))
        }
        canvas.write(x, y + r, w, 1, row, w)
      }
    }
  }
}

/// `a` of colour `over` on colour `under`.
@inline(__always) func mix(_ under: UInt32, _ over: UInt32, _ a: Float) -> UInt32 {
  if a >= 1 { return over }
  if !(a > 0) { return under }
  let b = 1 - a
  let r = Float(red(under)) * b + Float(red(over)) * a
  let g = Float(green(under)) * b + Float(green(over)) * a
  let l = Float(blue(under)) * b + Float(blue(over)) * a
  return opaque | UInt32(r + 0.5) << 16 | UInt32(g + 0.5) << 8 | UInt32(l + 0.5)
}

/// One byte per pixel, 0 = keep the picture, 255 = use the network's result.
struct Mask: Sendable {
  let width: Int
  let height: Int
  let data: [UInt8]

  init(_ width: Int, _ height: Int, _ data: [UInt8]) {
    self.width = width
    self.height = height
    self.data = data
  }

  var isEmpty: Bool { !data.contains { $0 != 0 } }

  /// A soft border of about 2 × `radius` px around the masked area. The area itself stays fully
  /// masked: what the user marked has to disappear completely, so the mask first grows by the radius.
  func feathered(_ radius: Int) -> Mask {
    if radius <= 0 || isEmpty { return self }
    var a = data
    var b = a
    rows(a, &b, width, height) { slidingMax($0, $1, $2, radius) }
    transpose(b, &a, width, height)
    rows(a, &b, height, width) { slidingMax($0, $1, $2, radius) }
    rows(b, &a, height, width) { slidingMean($0, $1, $2, radius) }
    transpose(a, &b, height, width)
    rows(b, &a, width, height) { slidingMean($0, $1, $2, radius) }
    return Mask(width, height, a)
  }

  /// Whether anything is masked in a part of the picture.
  func touches(_ x: Int, _ y: Int, _ w: Int, _ h: Int) -> Bool {
    let left = min(max(0, x), width)
    let right = max(left, min(width, x + w))
    let top = min(max(0, y), height)
    let bottom = max(top, min(height, y + h))
    return (top..<bottom).contains { r in data[r * width + left..<r * width + right].contains { $0 != 0 } }
  }

  private typealias Line = UnsafePointer<UInt8>
  private typealias Room = UnsafeMutablePointer<UInt8>

  private func rows(_ from: [UInt8], _ to: inout [UInt8], _ w: Int, _ h: Int, _ filter: (Line, Room, Int) -> Void) {
    from.withUnsafeBufferPointer { from in
      to.withUnsafeMutableBufferPointer { to in
        for y in 0..<h { filter(from.baseAddress! + y * w, to.baseAddress! + y * w, w) }
      }
    }
  }

  private func transpose(_ from: [UInt8], _ to: inout [UInt8], _ w: Int, _ h: Int) {
    from.withUnsafeBufferPointer { from in
      to.withUnsafeMutableBufferPointer { to in
        for y in 0..<h { for x in 0..<w { to[x * h + y] = from[y * w + x] } }
      }
    }
  }
}

/// Maximum over ±r in constant time per pixel (a queue of candidates with falling values).
private func slidingMax(_ from: UnsafePointer<UInt8>, _ to: UnsafeMutablePointer<UInt8>, _ n: Int, _ r: Int) {
  withRoom(Int.self, n) { queue in
    var head = 0
    var tail = 0
    for i in 0..<n + r {
      if i < n {
        while tail > head && from[queue[tail - 1]] <= from[i] { tail -= 1 }
        queue[tail] = i
        tail += 1
      }
      let x = i - r
      if x < 0 { continue }
      while queue[head] < x - r { head += 1 }
      to[x] = from[queue[head]]
    }
  }
}

/// Mean over ±r, edges repeated.
private func slidingMean(_ from: UnsafePointer<UInt8>, _ to: UnsafeMutablePointer<UInt8>, _ n: Int, _ r: Int) {
  func at(_ i: Int) -> Int { Int(from[min(max(i, 0), n - 1)]) }
  var sum = 0
  for i in -r...r { sum += at(i) }
  let size = 2 * r + 1
  for x in 0..<n {
    to[x] = UInt8((sum + r) / size)
    sum += at(x + r + 1) - at(x - r)
  }
}
