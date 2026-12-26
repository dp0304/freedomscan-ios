import ExpoModulesCore
import Foundation

// What `src/native/inference.ts` sends; the options are explained there. Typed arrays cannot be
// part of a record, so they come in a list of their own and the records hold their index.
//
// Whole numbers arrive as `Double` too: for one that is not a number, Expo's conversion to `Int`
// would end the app. `rounded` takes everything, and the checks behind it say what does not work.

struct ImageRecord: Record {
  @Field var uri: String?
  @Field var pixels: Double?
  @Field var width: Double = 0
  @Field var height: Double = 0

  func ref(_ buffers: [Data]) throws -> ImageRef {
    if let pixels { return .pixels(try buffer(pixels, buffers), width: rounded(width), height: rounded(height)) }
    guard let uri else { throw InferenceError(.input, "A picture is a file or pixels") }
    return .file(uri)
  }
}

struct AreaRecord: Record {
  @Field var x: Double = 0
  @Field var y: Double = 0
  @Field var width: Double = 0
  @Field var height: Double = 0
}

struct InputRecord: Record {
  @Field var name: String = ""

  // A tensor
  @Field var data: Double?
  @Field var uri: String?
  @Field var dims: [Double] = []

  // or a picture
  @Field var image: ImageRecord?
  @Field var crop: AreaRecord?
  @Field var width: Double?
  @Field var height: Double?
  @Field var side: Double?
  @Field var multiple: Double?
  @Field var contain: Bool = false
  @Field var pad: Double = 0
  @Field var order: String?
  @Field var layout: String?
  @Field var scale: Double?
  @Field var mean: [Double] = []
  @Field var std: [Double] = []
  @Field var threshold: Double?

  @Field var dtype: String?

  private static let sides = 1...8192

  func input(_ model: Model, _ buffers: [Data], _ picture: (ImageRef) throws -> Picture) throws -> RunInput {
    let port = try model.input(name)
    let type = try dtype.map(TensorType.named) ?? port.type
    guard let image else { return .raw(name: name, try Tensors.create(try values(buffers), type, dims.map(rounded))) }
    let nhwc = layout.map { $0 == "nhwc" } ?? port.nhwc
    let channels = try channels(order ?? "rgb")
    // Bytes stay as they are for networks that take bytes; the others usually want 0..1.
    let scale = scale ?? (type == .uint8 ? 1 : 1 / 255.0)
    try require(!std.contains(0), "std cannot be 0")
    return .image(ImageInput(
      name: name,
      picture: try picture(try image.ref(buffers)),
      area: crop.map { Area(x: $0.x, y: $0.y, width: $0.width, height: $0.height) },
      size: try size(port, nhwc),
      channels: channels,
      type: type,
      nhwc: nhwc,
      values: ImageFormat.values(channels.planes, scale: scale, mean: mean, std: std, threshold: threshold.map(rounded)),
      contain: contain,
      pad: min(max(rounded(pad), 0), 255)))
  }

  /// As asked for, else as the model declares it, else nil.
  private func size(_ port: Session.Port, _ nhwc: Bool) throws -> ImageInput.Size? {
    if let width, let height {
      let (w, h) = (rounded(width), rounded(height))
      try require(InputRecord.sides ~= w && InputRecord.sides ~= h, "An input of \(w) × \(h) does not work")
      return .fixed(width: w, height: h)
    }
    if let side {
      let (side, multiple) = (rounded(side), rounded(multiple ?? 32))
      try require(InputRecord.sides ~= side && 1...1024 ~= multiple, "An input with a side of \(side) in steps of \(multiple) does not work")
      return .limit(side: side, multiple: multiple)
    }
    guard port.shape.count == 4 else { return nil }
    let (h, w) = (port.shape[nhwc ? 1 : 2], port.shape[nhwc ? 2 : 3])
    return w > 0 && h > 0 ? .fixed(width: w, height: h) : nil
  }

  /// Large tensors come as files; mapped, they are not copied.
  private func values(_ buffers: [Data]) throws -> Memory {
    if let data { return try Memory(try buffer(data, buffers)) }
    guard let uri else { throw InferenceError(.input, "The input \"\(name)\" has no data") }
    let file = try fileOf(uri)
    guard let memory = Memory(mapping: file.path) else { throw InferenceError(.input, "The file for the input \"\(name)\" does not exist: \(file.lastPathComponent)") }
    return memory
  }
}

struct PasteRecord: Record {
  @Field var mask: ImageRecord?
  @Field var order: String?
  @Field var feather: Double = 0
}

struct OutputRecord: Record {
  @Field var name: String = ""
  /// "raw", "map" or "image"
  @Field var kind: String = "raw"
  @Field var file: Bool = false
  @Field var layout: String?
  @Field var low: Double?
  @Field var high: Double?
  @Field var sigmoid: Bool = false
  @Field var stretch: Bool = false
  @Field var width: Double?
  @Field var height: Double?
  @Field var bgr: Bool = false
  @Field var png: Bool = false
  @Field var quality: Double = 92
  @Field var paste: PasteRecord?

  func output(_ buffers: [Data], _ picture: (ImageRef) throws -> Picture) throws -> RunOutput {
    let (w, h) = (width.map(rounded), height.map(rounded))
    try require((w ?? 1) > 0 && (h ?? 1) > 0, "A result of \(w.map(String.init) ?? "?") × \(h.map(String.init) ?? "?") does not work")
    let view = RunOutput.ValueView(nhwc: layout.map { $0 == "nhwc" }, low: low.map { Float($0) }, high: high.map { Float($0) }, sigmoid: sigmoid, stretch: stretch)
    switch kind {
    case "raw": return RunOutput(name: name, kind: .raw(toFile: file))
    case "map": return RunOutput(name: name, kind: .map(view, width: w, height: h, toFile: file))
    case "image":
      let paste = try paste.map { RunOutput.Paste(mask: try $0.mask.map { try picture(try $0.ref(buffers)) }, channels: try channels($0.order ?? "gray"), feather: min(max(rounded($0.feather), 0), 200)) }
      return RunOutput(name: name, kind: .image(view, bgr: bgr, width: w, height: h, png: png, quality: min(max(rounded(quality), 1), 100), paste: paste))
    default: throw InferenceError(.input, "Unknown kind of output \"\(kind)\"")
    }
  }
}

struct TilesRecord: Record {
  @Field var overlap: Double = 32
  @Field var zoom: Double = 1
}

struct RunRecord: Record {
  @Field var inputs: [InputRecord] = []
  @Field var outputs: [OutputRecord] = []
  @Field var tiles: TilesRecord?

  func spec(_ model: Model, _ buffers: [Data], _ picture: (ImageRef) throws -> Picture) throws -> RunSpec {
    try require(!outputs.isEmpty, "No output was asked for")
    let tiles = try tiles.map { t -> TileSpec in
      try require(t.zoom.isFinite && t.zoom > 0, "A zoom of \(t.zoom) does not work")
      return TileSpec(overlap: rounded(t.overlap), zoom: t.zoom)
    }
    return RunSpec(inputs: try inputs.map { try $0.input(model, buffers, picture) }, outputs: try outputs.map { try $0.output(buffers, picture) }, tiles: tiles)
  }
}

struct LoadRecord: Record {
  @Field var threads: Double?
  @Field var provider: String?
  @Field var keepMemory: Bool = false

  func backend() throws -> Provider {
    guard let provider else { return .cpu }
    guard let known = Provider(rawValue: provider) else { throw InferenceError(.input, "Unknown provider \"\(provider)\"") }
    return known
  }
}

struct RecognizeRecord: Record {
  /// Size of the page the quads refer to.
  @Field var width: Double = 0
  @Field var height: Double = 0
  @Field var threads: Double?
  @Field var progress: Bool = false
}

private func channels(_ name: String) throws -> Channels {
  guard let channels = Channels(rawValue: name) else { throw InferenceError(.input, "Unknown channel order \"\(name)\"") }
  return channels
}

private func buffer(_ index: Double, _ buffers: [Data]) throws -> Data {
  let i = rounded(index)
  guard buffers.indices ~= i else { throw InferenceError(.input, "Pixels or numbers are missing (\(i) of \(buffers.count))") }
  return buffers[i]
}
