import Foundation

/// Which values a picture gives the network, plane by plane.
enum Channels: String, Sendable {
  case rgb
  case bgr
  /// Brightness.
  case gray
  /// Opacity: masks drawn on a transparent canvas. The picture then holds it as grey, see `Picture.view`.
  case alpha

  var planes: Int { self == .rgb || self == .bgr ? 3 : 1 }
}

/// Brightness as in `@freedomscan/imaging`: 0.299 R + 0.587 G + 0.114 B.
@inline(__always) func luma(_ p: UInt32) -> UInt32 {
  let r = 0.299 * Double(red(p))
  let g = 0.587 * Double(green(p))
  let b = 0.114 * Double(blue(p))
  return UInt32(r + g + b + 0.5)
}

/// How a picture becomes a tensor.
struct ImageFormat: Sendable {
  let channels: Channels
  let nhwc: Bool
  let type: TensorType
  /// Network value of each byte value, per plane.
  private let values: [[Float]]

  init(_ channels: Channels, nhwc: Bool, _ type: TensorType, _ values: [[Float]]) throws {
    try require([.float32, .float16, .uint8].contains(type), "A picture cannot be given as \(type.name)")
    self.channels = channels
    self.nhwc = nhwc
    self.type = type
    self.values = values
  }

  /// Network value = (byte × `scale` − `mean`) / `std`, per plane. With a `threshold`, bytes below it
  /// count as 0 and all others as 255 (masks that must be hard).
  static func values(_ planes: Int, scale: Double = 1 / 255.0, mean: [Double] = [], std: [Double] = [], threshold: Int? = nil) -> [[Float]] {
    (0..<planes).map { c in
      let m = c < mean.count ? mean[c] : mean.last ?? 0
      let s = c < std.count ? std[c] : std.last ?? 1
      return (0..<256).map { v in
        let byte = threshold.map { v >= $0 ? 255 : 0 } ?? v
        return Float((Double(byte) * scale - m) / s)
      }
    }
  }

  func dims(_ width: Int, _ height: Int) -> [Int] { nhwc ? [1, height, width, channels.planes] : [1, channels.planes, height, width] }

  /// `image`, already at the network's size, as numbers.
  func tensor(_ image: Bitmap, _ workers: Workers) throws -> Tensor {
    let out = try Memory(bytes: image.count * channels.planes * type.size)
    switch type {
    case .float32: fill(image, out.pointer(Float.self), values, workers)
    case .float16: fill(image, out.pointer(Float16.self), values.map { $0.map(Float16.init) }, workers)
    default: fill(image, out.pointer(UInt8.self), values.map { $0.map { UInt8(min(max(rounded(Double($0)), 0), 255)) } }, workers)
    }
    return Tensor(type, dims(image.width, image.height), out)
  }

  private struct Target<T>: @unchecked Sendable { let start: UnsafeMutablePointer<T> }

  /// `tables` has the numbers for all 256 byte values, per plane.
  private func fill<T: Sendable>(_ image: Bitmap, _ out: UnsafeMutablePointer<T>, _ tables: [[T]], _ workers: Workers) {
    let w = image.width
    let planes = channels.planes
    let target = Target(start: out)
    workers.bands(image.height) { rows in
      for (c, table) in tables.enumerated() {
        table.withUnsafeBufferPointer { table in
          for y in rows {
            let from = image.data + y * w
            let to = nhwc ? target.start + y * w * planes + c : target.start + (c * image.height + y) * w
            let step = nhwc ? planes : 1
            switch channels {
            case .gray:
              for x in 0..<w { to[x &* step] = table[Int(luma(from[x]))] }
            case .rgb, .bgr, .alpha:
              let shift = UInt32(channels == .rgb ? 16 - 8 * c : 8 * c)
              for x in 0..<w { to[x &* step] = table[Int(from[x] &>> shift & 255)] }
            }
          }
        }
      }
    }
  }
}

/// An output tensor that is a picture or a map: [1, C, H, W], [1, H, W, C], [C, H, W], [1, H, W] or
/// [H, W]. Values from `low` (black) to `high` (white).
struct Raster: Sendable {
  let width: Int
  let height: Int
  let planes: Int
  private let interleaved: Bool
  private let values: Tensor
  private let sigmoid: Bool
  private var low: Float
  private var factor: Float

  init(_ tensor: Tensor, nhwc: Bool? = nil, low: Float? = nil, high: Float? = nil, sigmoid: Bool = false, stretch: Bool = false) throws {
    let s = tensor.dims
    guard 2...4 ~= s.count, s.count < 4 || s[0] == 1 else { throw InferenceError(.input, "An output of shape \(s.map(String.init).joined(separator: " × ")) is not one picture") }
    let shape = s.count == 4 ? Array(s[1...]) : s
    // Few planes, many rows: the small axis tells the layout when the caller does not.
    interleaved = shape.count == 3 && (nhwc ?? (shape[2] <= 4 && shape[0] > 4))
    planes = shape.count == 2 ? 1 : interleaved ? shape[2] : shape[0]
    height = shape.count == 2 || interleaved ? shape[0] : shape[1]
    width = shape.count == 2 || interleaved ? shape[1] : shape[2]
    guard width > 0, height > 0, planes > 0 else { throw InferenceError(.input, "An output of shape \(s.map(String.init).joined(separator: " × ")) is empty") }
    values = try Tensors.floats(tensor)
    self.sigmoid = sigmoid
    self.low = low ?? 0
    factor = Raster.factor(self.low, high ?? (tensor.type == .uint8 ? 255 : 1))
    if stretch { stretchToRange() }
  }

  private static func factor(_ low: Float, _ high: Float) -> Float { high == low ? 0 : 255 / (high - low) }

  /// Uses the smallest value as black and the largest as white (networks without a fixed range).
  private mutating func stretchToRange() {
    var a = Float.infinity
    var b = -Float.infinity
    values.read(Float.self) { v in
      for i in 0..<width * height {
        let x = value(v, 0, i)
        if x < a { a = x }
        if x > b { b = x }
      }
    }
    low = a
    factor = Raster.factor(a, b)
  }

  @inline(__always) private func value(_ values: UnsafeBufferPointer<Float>, _ plane: Int, _ i: Int) -> Float {
    let v = values[interleaved ? i &* planes &+ plane : plane &* width &* height &+ i]
    return sigmoid ? Float(1 / (1 + exp(-Double(v)))) : v
  }

  /// The first plane, 0..255, as a grey picture.
  func map(_ workers: Workers) throws -> Bitmap { try picture(workers, 0, 0, 0) }

  func picture(bgr: Bool, _ workers: Workers) throws -> Bitmap {
    if planes == 1 { return try map(workers) }
    guard 3...4 ~= planes else { throw InferenceError(.input, "An output with \(planes) planes is not a picture") }
    return bgr ? try picture(workers, 2, 1, 0) : try picture(workers, 0, 1, 2)
  }

  private func picture(_ workers: Workers, _ r: Int, _ g: Int, _ b: Int) throws -> Bitmap {
    let out = try Bitmap(width, height)
    workers.bands(height) { rows in
      values.read(Float.self) { v in
        for i in rows.lowerBound * width..<rows.upperBound * width {
          let red = toByte((value(v, r, i) - low) * factor)
          let green = g == r ? red : toByte((value(v, g, i) - low) * factor)
          let blue = b == r ? red : toByte((value(v, b, i) - low) * factor)
          out.data[i] = opaque | red << 16 | green << 8 | blue
        }
      }
    }
    return out
  }
}

/// Raw tensors as JavaScript sends and receives them.
enum Tensors {
  static func create(_ data: Memory, _ type: TensorType, _ dims: [Int]) throws -> Tensor {
    var count = 1
    for d in dims {
      try require(d >= 0, "A dimension cannot be negative: \(dims.map(String.init).joined(separator: " × "))")
      let (product, overflow) = count.multipliedReportingOverflow(by: d)
      try require(!overflow && product < 1 << 40, "A tensor of \(dims.map(String.init).joined(separator: " × ")) is too large")
      count = product
    }
    try require(count * type.size == data.bytes, "\(data.bytes) bytes do not fill \(dims.map(String.init).joined(separator: " × ")) values of \(type.size) bytes")
    return Tensor(type, dims, data)
  }

  /// For JavaScript. Half floats become float32: its engines do not all have an array for them.
  static func readable(_ tensor: Tensor) throws -> Tensor {
    if tensor.type == .float16 || tensor.type == .bfloat16 { return try floats(tensor) }
    guard tensor.type != .unknown else { throw InferenceError(.input, "This output is not a tensor of numbers") }
    return tensor
  }

  /// The values as float32, without a copy if they are.
  static func floats(_ tensor: Tensor) throws -> Tensor {
    switch tensor.type {
    case .float32: return tensor
    case .float16: return try converted(tensor, Float16.self) { Float($0) }
    case .bfloat16: return try converted(tensor, UInt16.self) { Float(bitPattern: UInt32($0) << 16) }
    case .uint8: return try converted(tensor, UInt8.self) { Float($0) }
    default: throw InferenceError(.input, "An output of type \(tensor.type.name) is not a picture")
    }
  }

  private static func converted<T>(_ tensor: Tensor, _ type: T.Type, _ convert: (T) -> Float) throws -> Tensor {
    try tensor.read(type) { values in
      let out = try Memory(bytes: values.count * 4)
      let to = out.pointer(Float.self)
      for i in 0..<values.count { to[i] = convert(values[i]) }
      return Tensor(.float32, tensor.dims, out)
    }
  }
}

/// Size inside `width` × `height` with the proportions of `area`.
func contained(_ area: Area, _ width: Int, _ height: Int) -> (width: Int, height: Int) {
  let s = min(Double(width) / area.width, Double(height) / area.height)
  return (max(1, min(width, rounded(area.width * s))), max(1, min(height, rounded(area.height * s))))
}
