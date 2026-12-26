import Foundation

/// The two steps of text recognition that touch big tensors. Boxes, characters and layout are
/// TypeScript (`packages/ocr`); what goes into the networks here equals `detectionInput` and
/// `lineBatch` there, number for number.
struct Ocr: Sendable {
  let workers: Workers

  /// Probability of text per map pixel, 0..255.
  struct TextMap: Sendable {
    let width: Int
    let height: Int
    let data: Data
  }

  func detect(_ model: Model, _ page: Pixels, _ side: Int, _ job: Job) throws -> TextMap {
    let (width, height, input) = try Ocr.detectorInput(page, side, workers)
    try job.check()
    let result = try model.session.run([(model.session.inputs[0].name, input)], [model.session.outputs[0].name], try job.switchOff())[0]
    let n = width * height
    guard result.type == .float32, result.bytes == n * 4 else { throw InferenceError(.model, "This is not a text detector: \(result.dims) of \(result.type.name) for \(width) × \(height)") }
    var data = Data(count: n)
    result.read(Float.self) { probability in
      data.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in for i in 0..<n { bytes[i] = UInt8(toByte(probability[i] * 255)) } }
    }
    return TextMap(width: width, height: height, data: data)
  }

  /// The recogniser's best class per step, without the blanks.
  struct Line: Sendable {
    let steps: Int
    var ids: [Int32] = []
    var at: [Int32] = []
    var probs: [Float] = []
  }

  /// Reads the lines in `quads` (page pixels).
  ///
  /// Each line is one run on one thread, and `threads` of them go side by side. That beats batches,
  /// which also pad short lines, and the padding changes what is read (see the README).
  func recognize(_ model: Model, _ page: Pyramid, _ quads: [Lines.Quad], _ threads: Int, _ job: Job) throws -> [Line] {
    let widths = quads.map(\.width)
    for q in quads { _ = try page.level(q.thickness / Double(Lines.height)) }
    // Longest first, so that no thread starts a long line when the others are finished.
    let order = quads.indices.sorted { (-widths[$0], $0) < (-widths[$1], $1) }
    let input = model.session.inputs[0].name
    let output = model.session.outputs[0].name
    let stop = try job.switchOff()
    let lines = Collected<Line>(quads.count)
    try workers.each(quads.count, limit: threads, check: job.check) { item, _ in
      let i = order[item]
      let padded = Lines.paddedWidth(widths[i])
      let memory = try Memory(bytes: 3 * Lines.height * padded * 4)
      try Lines.sample(page, quads[i], widths[i], padded, memory.pointer(Float.self))
      let scores = try model.session.run([(input, Tensor(.float32, [1, 3, Lines.height, padded], memory))], [output], stop)[0]
      job.progress(lines.put(i, try Ocr.read(scores, padded / Lines.step)), of: quads.count)
    }
    return lines.all
  }

  /// The best class of every step in [1, steps, classes].
  static func read(_ scores: Tensor, _ steps: Int) throws -> Line {
    guard scores.type == .float32, scores.dims.count == 3, scores.dims[0] == 1, scores.dims[1] == steps, scores.dims[2] > 0 else {
      throw InferenceError(.model, "This is not the text recogniser: \(scores.dims) of \(scores.type.name) instead of \(steps) steps")
    }
    let classes = scores.dims[2]
    var line = Line(steps: steps)
    scores.read(Float.self) { values in
      for step in 0..<steps {
        let best = largest(values.baseAddress! + step * classes, classes)
        if best.index == 0 { continue }
        line.ids.append(Int32(best.index))
        line.at.append(Int32(step))
        line.probs.append(best.value)
      }
    }
    return line
  }

  /// The largest of `n` numbers and where it is first. In two passes, which both are quick because
  /// they look at many numbers at once.
  static func largest(_ values: UnsafePointer<Float>, _ n: Int) -> (index: Int, value: Float) {
    let raw = UnsafeRawPointer(values)
    var tops = SIMD16<Float>(repeating: -.infinity)
    let whole = n / 16 * 16
    for i in stride(from: 0, to: whole, by: 16) {
      let v = raw.loadUnaligned(fromByteOffset: i * 4, as: SIMD16<Float>.self)
      tops.replace(with: v, where: v .> tops)
    }
    var top = tops.max()
    for i in whole..<n where values[i] > top { top = values[i] }
    var i = 0
    while i < whole, !any(raw.loadUnaligned(fromByteOffset: i * 4, as: SIMD16<Float>.self) .== top) { i += 16 }
    while i < n, values[i] != top { i += 1 }
    return i < n ? (i, top) : (0, 0) // nothing but NaN
  }

  /// The page with its longest side at most `side`, both sides multiples of 32.
  static func detectorInput(_ page: Pixels, _ side: Int, _ workers: Workers) throws -> (width: Int, height: Int, tensor: Tensor) {
    let scale = min(1, Double(side) / Double(max(page.width, page.height)))
    func to32(_ v: Double) -> Int { max(32, rounded(v / 32) * 32) }
    let w = to32(Double(page.width) * scale)
    let h = to32(Double(page.height) * scale)
    return (w, h, try format.tensor(try page.resized(w, h, workers), workers))
  }

  /// The detector takes B, G, R planes, with ImageNet's mean and deviation in plane order.
  private static let format = try! ImageFormat(.bgr, nhwc: false, .float32, [(0.485, 0.229), (0.456, 0.224), (0.406, 0.225)].map { mean, std in
    (0..<256).map { Float((Double($0) / 255 - mean) / std) }
  })
}

/// Results that arrive in any order, from several threads.
private final class Collected<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var items: [T?]
  private var count = 0

  init(_ n: Int) { items = Array(repeating: nil, count: n) }

  /// Returns how many there are now.
  func put(_ i: Int, _ item: T) -> Int {
    lock.withLock {
      items[i] = item
      count += 1
      return count
    }
  }

  var all: [T] { items.map { $0! } }
}
