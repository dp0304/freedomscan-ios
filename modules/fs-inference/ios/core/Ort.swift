import Foundation

// ONNX Runtime as Swift likes it. The C side is `ort/FsOrt.h`, which is part of this pod's module.

/// Element types, numbered as in onnx.proto. The names are those of JavaScript.
enum TensorType: Int32, Sendable {
  /// Not a tensor, or of a type that nobody can read.
  case unknown = 0
  case float32 = 1, uint8 = 2, int8 = 3, uint16 = 4, int16 = 5, int32 = 6, int64 = 7, bool = 9
  case float16 = 10, float64 = 11, uint32 = 12, uint64 = 13, bfloat16 = 16

  var name: String { "\(self)" }

  /// Bytes per number.
  var size: Int {
    switch self {
    case .unknown: return 0
    case .uint8, .int8, .bool: return 1
    case .uint16, .int16, .float16, .bfloat16: return 2
    case .float32, .int32, .uint32: return 4
    case .int64, .uint64, .float64: return 8
    }
  }

  /// What JavaScript may send.
  static func named(_ name: String) throws -> TensorType {
    let known: [TensorType] = [.float32, .float16, .float64, .int64, .int32, .int16, .int8, .uint8, .bool]
    guard let type = known.first(where: { $0.name == name }) else { throw InferenceError(.input, "Unknown tensor type \"\(name)\"") }
    return type
  }
}

/// Numbers on their way into a network or out of it.
struct Tensor: @unchecked Sendable {
  let type: TensorType
  let dims: [Int]
  let bytes: Int
  fileprivate let start: UnsafeMutableRawPointer?
  /// The memory belongs to it.
  private let owner: AnyObject

  init(_ type: TensorType, _ dims: [Int], _ memory: Memory) {
    self.init(type, dims, memory.start, memory.bytes, memory)
  }

  fileprivate init(_ type: TensorType, _ dims: [Int], _ start: UnsafeMutableRawPointer?, _ bytes: Int, _ owner: AnyObject) {
    self.type = type
    self.dims = dims
    self.start = start
    self.bytes = bytes
    self.owner = owner
  }

  func read<T, R>(_ element: T.Type, _ use: (UnsafeBufferPointer<T>) throws -> R) rethrows -> R {
    try withExtendedLifetime(owner) {
      try use(UnsafeBufferPointer(start: start?.assumingMemoryBound(to: element), count: bytes / MemoryLayout<T>.stride))
    }
  }
}

/// What runs the layers. Anything but the CPU is a request: layers it does not know run on the CPU.
enum Provider: String, Sendable {
  case cpu
  case coreml
}

struct ModelOptions: Equatable, Sendable {
  /// Threads that share the layers of one run.
  var threads: Int
  var provider = Provider.cpu
  /// Keep working memory between runs. Off by default: after the text detector has read a page, the
  /// app then holds much less, for a little more time. Worth it for small networks that run many
  /// times in a row (decoders).
  var keepMemory = false
}

/// A loaded network. It is freed when nobody uses it any more, so a running job keeps it.
final class Session: @unchecked Sendable {
  /// An input or output. Sizes that can vary are negative in `shape`.
  struct Port: Sendable {
    let name: String
    let type: TensorType
    let shape: [Int]
    /// Whether a picture lies as rows of pixels and not as planes.
    var nhwc: Bool { shape.count == 4 && 1...4 ~= shape[3] && !(1...4 ~= shape[1]) }

    fileprivate init(_ port: FsOrtPort) {
      name = String(cString: port.name)
      type = TensorType(rawValue: port.type) ?? .unknown
      shape = (0..<Int(port.rank)).map { Int(port.dims[$0]) }
    }
  }

  let inputs: [Port]
  let outputs: [Port]
  private let handle: OpaquePointer

  init(_ path: String, _ options: ModelOptions) throws {
    var made: OpaquePointer?
    let settings = FsOrtOptions(threads: Int32(options.threads), keep_memory: options.keepMemory, core_ml: options.provider == .coreml)
    try attempt(.model) { fs_ort_open(path, settings, &made) }
    let handle = made!
    self.handle = handle
    inputs = (0..<fs_ort_input_count(handle)).map { Port(fs_ort_input(handle, $0)) }
    outputs = (0..<fs_ort_output_count(handle)).map { Port(fs_ort_output(handle, $0)) }
  }

  deinit { fs_ort_close(handle) }

  /// Several threads can do this at the same time.
  func run(_ given: [(name: String, tensor: Tensor)], _ wanted: [String], _ stop: Stop) throws -> [Tensor] {
    var made: OpaquePointer?
    let sizes: [Int64] = given.flatMap { g in g.tensor.dims.map(Int64.init) } + [0]
    try withExtendedLifetime(given) {
      try withStrings(given.map(\.name)) { givenNames in
        try withStrings(wanted) { wantedNames in
          try sizes.withUnsafeBufferPointer { sizes in
            var at = sizes.baseAddress!
            let tensors = given.map { _, t -> FsOrtTensor in
              defer { at += t.dims.count }
              return FsOrtTensor(type: t.type.rawValue, rank: Int32(t.dims.count), dims: at, data: t.start, bytes: t.bytes)
            }
            try attempt(.run) { fs_ort_run(handle, stop.handle, Int32(given.count), givenNames, tensors + [FsOrtTensor()], Int32(wanted.count), wantedNames, &made) }
          }
        }
      }
    }
    let results = Results(made!)
    return (0..<Int32(wanted.count)).map { i in
      let v = fs_ort_value(results.handle, i)
      return Tensor(TensorType(rawValue: v.type) ?? .unknown, (0..<Int(v.rank)).map { Int(v.dims![$0]) }, v.data, v.bytes, results)
    }
  }

  private final class Results {
    let handle: OpaquePointer
    init(_ handle: OpaquePointer) { self.handle = handle }
    deinit { fs_ort_values_free(handle) }
  }

  /// Stands for all runs of one job and can stop them between two layers, from any thread.
  final class Stop: @unchecked Sendable {
    fileprivate let handle: OpaquePointer

    init() throws {
      var made: OpaquePointer?
      try attempt(.unavailable) { fs_ort_job(&made) }
      handle = made!
    }

    deinit { fs_ort_job_free(handle) }
    func callAsFunction() { fs_ort_job_stop(handle) }
  }

  /// Version of ONNX Runtime in this app.
  static var version: String { String(cString: fs_ort_version()) }
}

/// Turns a message of the C side into an error.
private func attempt(_ kind: Problem, _ call: () -> UnsafeMutablePointer<CChar>?) throws {
  guard let text = call() else { return }
  defer { free(text) }
  let message = String(cString: text)
  let noMemory = ["bad_alloc", "bad allocation", "Failed to allocate memory"].contains(where: message.contains)
  throw InferenceError(noMemory ? .memory : kind, message)
}

private func withStrings<R>(_ list: [String], _ use: (UnsafePointer<UnsafePointer<CChar>?>) throws -> R) rethrows -> R {
  let copies = list.map { strdup($0) }
  defer { copies.forEach { free($0) } }
  return try (copies.map { UnsafePointer($0) } + [nil]).withUnsafeBufferPointer { try use($0.baseAddress!) }
}
