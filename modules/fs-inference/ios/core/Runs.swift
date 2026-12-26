import Foundation

/// One call of `runModel`.
struct RunSpec {
  var inputs: [RunInput]
  var outputs: [RunOutput]
  var tiles: TileSpec?
}

enum RunInput {
  case raw(name: String, Tensor)
  case image(ImageInput)

  var name: String {
    switch self {
    case .raw(let name, _): return name
    case .image(let image): return image.name
    }
  }

  fileprivate var image: ImageInput? { if case .image(let image) = self { return image } else { return nil } }
}

struct ImageInput {
  /// Size of the network's input.
  enum Size {
    case fixed(width: Int, height: Int)
    /// Longest side at most `side`, both sides multiples of `multiple`.
    case limit(side: Int, multiple: Int)
  }

  var name: String
  var picture: Picture
  /// Part of the picture, in its pixels; nil = all of it.
  var area: Area?
  /// nil: like the first picture, whose mask this one is.
  var size: Size?
  var channels = Channels.rgb
  /// nil: as the network declares it.
  var type: TensorType?
  var nhwc = false
  var values: [[Float]]
  /// Keep the proportions; the rest at the right or bottom gets the byte value `pad`.
  var contain = false
  var pad = 0
}

struct RunOutput {
  enum Kind {
    case raw(toFile: Bool)
    case map(ValueView, width: Int?, height: Int?, toFile: Bool)
    case image(ValueView, bgr: Bool, width: Int?, height: Int?, png: Bool, quality: Int, paste: Paste?)
  }

  /// How values become brightness.
  struct ValueView {
    var nhwc: Bool?
    var low: Float?
    var high: Float?
    var sigmoid = false
    var stretch = false
  }

  /// Put the result back into the picture it was cut from; with a mask only where it is set.
  struct Paste {
    var mask: Picture?
    var channels = Channels.gray
    var feather = 0
  }

  var name: String
  var kind: Kind

  fileprivate var pastes: Bool { if case .image(_, _, _, _, _, _, .some) = kind { return true } else { return false } }
  fileprivate var isRaw: Bool { if case .raw = kind { return true } else { return false } }
}

/// Work through the picture in pieces of the input's size.
struct TileSpec {
  var overlap: Int
  /// Network pixels per picture pixel.
  var zoom: Double
}

/// One run of the network: a piece of the picture, and what it shares with the pieces to the left,
/// above and to the right.
private struct Piece {
  var x = 0
  var y = 0
  var left = 0
  var above = 0
  var right = 0
}

/// Runs any network on tensors and pictures, whole or in tiles.
final class Runs {
  /// Where the network looked: picture x = `x` + input x × `scaleX`.
  struct View {
    let name: String
    let width: Int
    let height: Int
    let x: Double
    let y: Double
    let scaleX: Double
    let scaleY: Double
  }

  enum Content {
    case data(Data)
    case file(URL)
  }

  enum Result {
    case raw(TensorType, dims: [Int], Content)
    case map(width: Int, height: Int, Content)
    case image(width: Int, height: Int, URL)
  }

  struct Results {
    let outputs: [Result]
    let views: [View]
  }

  fileprivate let workers: Workers
  fileprivate let files: ResultFiles

  init(_ workers: Workers, _ files: ResultFiles) {
    self.workers = workers
    self.files = files
  }

  func run(_ model: Model, _ spec: RunSpec, _ job: Job) throws -> Results {
    let images = spec.inputs.compactMap(\.image)
    let first = spec.inputs.firstIndex { $0.image != nil }
    let pasting = spec.outputs.contains(where: \.pastes)
    if images.isEmpty {
      try require(spec.tiles == nil, "Tiles need a picture as input")
      try require(!pasting, "Only a result made from a picture can be pasted back")
    }
    try require(spec.tiles == nil || !spec.outputs.contains(where: \.isRaw), "Raw outputs of tiles cannot be put together")
    for i in spec.inputs { _ = try model.input(i.name) }
    for o in spec.outputs { _ = try model.output(o.name) }

    // The part of the picture that is worked on, and the network's input size.
    let main = try images.first.map { image in
      let area = try self.area(image, whole: pasting)
      return Main(picture: image.picture, area: area, size: try size(image, area, nil), contain: image.contain)
    }
    let zoom = spec.tiles?.zoom ?? 1
    var pieces = [Piece()]
    // How much of the input is picture and not padding.
    var filled = main?.size ?? (0, 0)
    if let main, let tiles = spec.tiles {
      filled = (max(1, rounded(main.area.width * zoom)), max(1, rounded(main.area.height * zoom)))
      pieces = try self.pieces(filled, main.size, tiles.overlap)
    } else if let main, main.contain {
      filled = contained(main.area, main.size.width, main.size.height)
    }

    let finishers = try spec.outputs.map { try finisher($0, main, filled) }
    var names: [String] = []
    for o in spec.outputs where !names.contains(o.name) { names.append(o.name) }
    for (index, piece) in pieces.enumerated() {
      try job.check()
      // Tiles without anything to repair keep the picture as it is.
      if spec.tiles == nil || finishers.contains(where: { $0.wants(piece.x, piece.y, main!.size) }) {
        let given = try spec.inputs.enumerated().map { i, input -> (name: String, tensor: Tensor) in
          switch input {
          case .raw(let name, let tensor): return (name, tensor)
          case .image(let image):
            let main = main!
            if spec.tiles != nil {
              let tile = Area(x: main.area.x + Double(piece.x) / zoom, y: main.area.y + Double(piece.y) / zoom, width: Double(main.size.width) / zoom, height: Double(main.size.height) / zoom)
              return (image.name, try tensor(model, image, on(tile, main.picture, image.picture), main.size))
            }
            let part = i == first ? main.area : try area(image, whole: false)
            return (image.name, try tensor(model, image, part, try size(image, part, main.size)))
          }
        }
        try job.check()
        let results = try model.session.run(given, names, try job.switchOff())
        for (o, finisher) in zip(spec.outputs, finishers) {
          let tensor = results[names.firstIndex(of: o.name)!]
          guard tensor.type != .unknown else { throw InferenceError(.input, "The output \"\(o.name)\" is not a tensor") }
          try finisher.take(tensor, piece)
        }
      }
      job.progress(index + 1, of: pieces.count)
    }
    try job.check()
    return Results(outputs: try finishers.map { try $0.finish() }, views: try images.enumerated().map { i, image in
      try view(image, i == 0 ? main!.area : try area(image, whole: false), main!.size, spec.tiles)
    })
  }

  fileprivate struct Main {
    let picture: Picture
    let area: Area
    let size: (width: Int, height: Int)
    let contain: Bool
  }

  private func pieces(_ all: (width: Int, height: Int), _ tile: (width: Int, height: Int), _ overlap: Int) throws -> [Piece] {
    try require(overlap >= 0 && overlap < min(tile.width, tile.height), "Tiles of \(tile.width) × \(tile.height) cannot overlap by \(overlap)")
    try require(isNear(Double(all.width), Double(all.height)), "\(all.width) × \(all.height) pixels are too many for tiles")
    let xs = Tiles.starts(all.width, tile.width, overlap)
    let ys = Tiles.starts(all.height, tile.height, overlap)
    try require(xs.count * ys.count <= 100_000, "\(xs.count * ys.count) tiles are too many")
    return ys.enumerated().flatMap { j, y in
      xs.enumerated().map { i, x in
        Piece(x: x, y: y, left: i == 0 ? 0 : xs[i - 1] + tile.width - x, above: j == 0 ? 0 : ys[j - 1] + tile.height - y, right: i == xs.count - 1 ? 0 : x + tile.width - xs[i + 1])
      }
    }
  }

  private func area(_ image: ImageInput, whole: Bool) throws -> Area {
    let p = image.picture
    guard let a = image.area else { return Area(x: 0, y: 0, width: Double(p.width), height: Double(p.height)) }
    try require(isNear(a.x, a.y, a.width, a.height), "A crop at \(a.x), \(a.y) of \(a.width) × \(a.height) does not work")
    try require(a.width > 0 && a.height > 0 && a.x < Double(p.width) && a.y < Double(p.height) && a.x + a.width > 0 && a.y + a.height > 0, "The crop lies outside the picture (\(p.width) × \(p.height))")
    if !whole { return a }
    // Results are pasted on whole pixels, inside the picture.
    let x0 = max(0, rounded(a.x))
    let y0 = max(0, rounded(a.y))
    let x1 = min(p.width, rounded(a.x + a.width))
    let y1 = min(p.height, rounded(a.y + a.height))
    try require(x1 > x0 && y1 > y0, "The crop is empty")
    return Area(x: Double(x0), y: Double(y0), width: Double(x1 - x0), height: Double(y1 - y0))
  }

  private func size(_ image: ImageInput, _ area: Area, _ main: (width: Int, height: Int)?) throws -> (width: Int, height: Int) {
    switch image.size {
    case nil:
      guard let main else { throw InferenceError(.input, "The size of the input \"\(image.name)\" is missing: the model takes any") }
      return main
    case .fixed(let width, let height): return (width, height)
    case .limit(let side, let multiple):
      let k = min(1, Double(side) / max(area.width, area.height))
      func steps(_ v: Double) -> Int { max(multiple, rounded(v / Double(multiple)) * multiple) }
      return (steps(area.width * k), steps(area.height * k))
    }
  }

  /// The same place on another picture of the same scene (its mask), which can have another size.
  fileprivate func on(_ area: Area, _ from: Picture, _ to: Picture) -> Area {
    if from === to { return area }
    let kx = Double(to.width) / Double(from.width)
    let ky = Double(to.height) / Double(from.height)
    return Area(x: area.x * kx, y: area.y * ky, width: area.width * kx, height: area.height * ky)
  }

  private func tensor(_ model: Model, _ image: ImageInput, _ area: Area, _ size: (width: Int, height: Int)) throws -> Tensor {
    let p = image.picture
    let pixels = try p.view(image.channels)
    let source = p.decoded(area)
    let scaled: Bitmap
    if image.contain {
      let inner = contained(area, size.width, size.height)
      scaled = try padded(try pixels.resized(inner.width, inner.height, workers, source), size, image.pad)
    } else {
      scaled = try pixels.resized(size.width, size.height, workers, source)
    }
    return try ImageFormat(image.channels, nhwc: image.nhwc, try image.type ?? model.input(image.name).type, image.values).tensor(scaled, workers)
  }

  private func padded(_ image: Bitmap, _ size: (width: Int, height: Int), _ value: Int) throws -> Bitmap {
    if image.width == size.width && image.height == size.height { return image }
    let out = try Bitmap(size.width, size.height)
    out.data.update(repeating: opaque | UInt32(value) * 0x010101, count: out.count)
    out.write(0, 0, image.width, image.height, image.data, image.width)
    return out
  }

  private func view(_ image: ImageInput, _ area: Area, _ main: (width: Int, height: Int), _ tiles: TileSpec?) throws -> View {
    let size = try size(image, area, main)
    var scale = (x: area.width / Double(size.width), y: area.height / Double(size.height))
    if let tiles {
      scale = (1 / tiles.zoom, 1 / tiles.zoom)
    } else if image.contain {
      let inner = contained(area, size.width, size.height)
      scale = (area.width / Double(inner.width), area.height / Double(inner.height))
    }
    return View(name: image.name, width: image.picture.width, height: image.picture.height, x: area.x, y: area.y, scaleX: scale.x, scaleY: scale.y)
  }

  private func finisher(_ o: RunOutput, _ main: Main?, _ filled: (width: Int, height: Int)) throws -> Finisher {
    switch o.kind {
    case .raw(let toFile): return RawFinisher(files, toFile)
    case .map(let view, let width, let height, let toFile): return MapFinisher(Assembler(workers, view, main?.size, filled) { try $0.map($1) }, width, height, toFile, self)
    case .image(let view, let bgr, let width, let height, let png, let quality, let paste):
      let canvas = Assembler(workers, view, main?.size, filled) { try $0.picture(bgr: bgr, $1) }
      return try ImageFinisher(canvas, width, height, png, quality, paste.map { ($0, main!) }, self)
    }
  }
}

extension Picture {
  /// An area in decoded pixels.
  fileprivate func decoded(_ area: Area) -> Area { Area(x: area.x * scaleX, y: area.y * scaleY, width: area.width * scaleX, height: area.height * scaleY) }
}

// --- Outputs ---------------------------------------------------------------------------------------

/// Collects one output over all pieces and turns it into what was asked for.
private protocol Finisher {
  /// Whether the piece at this place of the input is needed at all.
  func wants(_ x: Int, _ y: Int, _ size: (width: Int, height: Int)) -> Bool
  func take(_ tensor: Tensor, _ piece: Piece) throws
  func finish() throws -> Runs.Result
}

extension Finisher {
  func wants(_ x: Int, _ y: Int, _ size: (width: Int, height: Int)) -> Bool { true }
}

private final class RawFinisher: Finisher {
  private let files: ResultFiles
  private let toFile: Bool
  private var result: Runs.Result?

  init(_ files: ResultFiles, _ toFile: Bool) {
    self.files = files
    self.toFile = toFile
  }

  func take(_ tensor: Tensor, _ piece: Piece) throws {
    let numbers = try Tensors.readable(tensor)
    result = try numbers.read(UInt8.self) { bytes in
      .raw(numbers.type, dims: tensor.dims, try files.content(Data(buffer: bytes), toFile))
    }
  }

  func finish() throws -> Runs.Result { result! }
}

/// Puts the pieces of an output together; padding is cut off.
private final class Assembler {
  private let workers: Workers
  private let view: RunOutput.ValueView
  /// Size of the network's input; nil without a picture as input.
  private let input: (width: Int, height: Int)?
  private let filled: (width: Int, height: Int)
  private let picture: (Raster, Workers) throws -> Bitmap
  /// What there is so far.
  private(set) var all: Bitmap?

  init(_ workers: Workers, _ view: RunOutput.ValueView, _ input: (width: Int, height: Int)?, _ filled: (width: Int, height: Int), _ picture: @escaping (Raster, Workers) throws -> Bitmap) {
    self.workers = workers
    self.view = view
    self.input = input
    self.filled = filled
    self.picture = picture
  }

  func take(_ tensor: Tensor, _ piece: Piece) throws {
    let raster = try Raster(tensor, nhwc: view.nhwc, low: view.low, high: view.high, sigmoid: view.sigmoid, stretch: view.stretch)
    let tile = try picture(raster, workers)
    // Output pixels per input pixel. Without a picture as input the output is simply complete.
    guard let input else { return all = tile }
    let kx = Double(raster.width) / Double(input.width)
    let ky = Double(raster.height) / Double(input.height)
    func across(_ v: Int) -> Int { rounded(Double(v) * kx) }
    func down(_ v: Int) -> Int { rounded(Double(v) * ky) }
    let width = max(1, across(filled.width))
    let height = max(1, down(filled.height))
    if all == nil && width == tile.width && height == tile.height { return all = tile }
    let canvas = try all ?? Pictures.blank(width, height)
    all = canvas
    let next = across(piece.right)
    Tiles.blend(canvas, tile, across(piece.x), down(piece.y), Tiles.ramp(tile.width, across(piece.left)), Tiles.ramp(tile.height, down(piece.above)), Tiles.ramp(next, next))
  }

  func result() throws -> Bitmap {
    guard let all else { throw InferenceError(.run, "The network gave no result") }
    return all
  }
}

private final class MapFinisher: Finisher {
  private let canvas: Assembler
  private let width: Int?
  private let height: Int?
  private let toFile: Bool
  private let runs: Runs

  init(_ canvas: Assembler, _ width: Int?, _ height: Int?, _ toFile: Bool, _ runs: Runs) {
    (self.canvas, self.width, self.height, self.toFile, self.runs) = (canvas, width, height, toFile, runs)
  }

  func take(_ tensor: Tensor, _ piece: Piece) throws { try canvas.take(tensor, piece) }

  func finish() throws -> Runs.Result {
    let all = try canvas.result()
    let grey = try all.sized(width, height, runs.workers)
    var data = Data(count: grey.count)
    data.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
      for i in 0..<grey.count { bytes[i] = UInt8(truncatingIfNeeded: grey.data[i]) }
    }
    return .map(width: grey.width, height: grey.height, try runs.files.content(data, toFile))
  }
}

private final class ImageFinisher: Finisher {
  private let canvas: Assembler
  private let width: Int?
  private let height: Int?
  private let png: Bool
  private let quality: Int
  private let paste: (how: RunOutput.Paste, onto: Runs.Main)?
  private let mask: Mask?
  private let runs: Runs

  init(_ canvas: Assembler, _ width: Int?, _ height: Int?, _ png: Bool, _ quality: Int, _ paste: (RunOutput.Paste, Runs.Main)?, _ runs: Runs) throws {
    (self.canvas, self.width, self.height, self.png, self.quality, self.paste, self.runs) = (canvas, width, height, png, quality, paste, runs)
    mask = try paste.flatMap { how, main in try how.mask.map { try ImageFinisher.mask($0, how, main, runs) } }
  }

  /// In decoded pixels of the picture, where the result is pasted.
  private static func mask(_ mask: Picture, _ how: RunOutput.Paste, _ main: Runs.Main, _ runs: Runs) throws -> Mask {
    let w = max(1, rounded(main.area.width * main.picture.scaleX))
    let h = max(1, rounded(main.area.height * main.picture.scaleY))
    let grey = try mask.view(how.channels).resized(w, h, runs.workers, mask.decoded(runs.on(main.area, main.picture, mask)))
    let bytes = (0..<w * h).map { i in how.channels == .alpha ? UInt8(blue(grey.data[i])) : UInt8(luma(grey.data[i])) }
    return Mask(w, h, bytes).feathered(how.feather)
  }

  func wants(_ x: Int, _ y: Int, _ size: (width: Int, height: Int)) -> Bool {
    guard let mask else { return true }
    let kx = Double(mask.width) / Double(canvas.filledWidth)
    let ky = Double(mask.height) / Double(canvas.filledHeight)
    return mask.touches(Int(Double(x) * kx), Int(Double(y) * ky), Int((Double(size.width) * kx).rounded(.up)) + 1, Int((Double(size.height) * ky).rounded(.up)) + 1)
  }

  func take(_ tensor: Tensor, _ piece: Piece) throws { try canvas.take(tensor, piece) }

  func finish() throws -> Runs.Result {
    let out: Bitmap
    if let (_, main) = paste {
      let pixels = main.picture.pixels
      out = try Pictures.blank(pixels.width, pixels.height)
      runs.workers.bands(out.height) { rows in pixels.read(0, rows.lowerBound, out.width, rows.count, out.data + rows.lowerBound * out.width, out.width) }
      if let result = canvas.all { try lay(result, onto: out, main) }
    } else {
      out = try canvas.result().sized(width, height, runs.workers)
    }
    return .image(width: out.width, height: out.height, try runs.files.save(out, png: png, quality: quality))
  }

  private func lay(_ result: Bitmap, onto out: Bitmap, _ main: Runs.Main) throws {
    let x = rounded(main.area.x * main.picture.scaleX)
    let y = rounded(main.area.y * main.picture.scaleY)
    let width = mask?.width ?? max(1, rounded(main.area.width * main.picture.scaleX))
    let height = mask?.height ?? max(1, rounded(main.area.height * main.picture.scaleY))
    // Rounding can put the last row or column just outside.
    let w = min(width, out.width - x)
    let h = min(height, out.height - y)
    if w <= 0 || h <= 0 { return }
    let scaled = try result.resized(width, height, runs.workers)
    guard let mask else { return out.write(x, y, w, h, scaled.data, width) }
    runs.workers.bands(h) { rows in
      for r in rows {
        let row = out.data + (y + r) * out.width + x
        let over = scaled.data + r * width
        for c in 0..<w { row[c] = mix(row[c], over[c], Float(mask.data[r * width + c]) / 255) }
      }
    }
  }
}

extension Assembler {
  fileprivate var filledWidth: Int { filled.width }
  fileprivate var filledHeight: Int { filled.height }
}

extension Bitmap {
  fileprivate func sized(_ width: Int?, _ height: Int?, _ workers: Workers) throws -> Bitmap {
    let w = width ?? self.width
    let h = height ?? self.height
    if w == self.width && h == self.height { return self }
    try require(w <= 1 << 16 && h <= 1 << 16 && w * h <= 60_000_000, "A result of \(w) × \(h) pixels is too large")
    return try resized(w, h, workers)
  }
}

extension ResultFiles {
  fileprivate func content(_ data: Data, _ toFile: Bool) throws -> Runs.Content { toFile ? .file(try save(data)) : .data(data) }
}
