import Darwin
import Foundation

/// Memory outside of Swift's arrays: ONNX Runtime uses it where it lies, and several threads can
/// write to different parts of it.
final class Memory: @unchecked Sendable {
  let start: UnsafeMutableRawPointer
  let bytes: Int
  private let mapped: Bool

  /// Filled with zeros.
  init(bytes: Int) throws {
    guard bytes >= 0, let start = calloc(1, max(bytes, 1)) else { throw InferenceError(.memory, "No memory for \(bytes) bytes") }
    self.start = start
    self.bytes = bytes
    mapped = false
  }

  convenience init(_ data: Data) throws {
    try self.init(bytes: data.count)
    if !data.isEmpty { data.copyBytes(to: start.assumingMemoryBound(to: UInt8.self), count: data.count) }
  }

  /// The contents of a file without a copy; nil if it cannot be read. Nobody may write to it.
  init?(mapping path: String) {
    let file = open(path, O_RDONLY | O_CLOEXEC)
    if file < 0 { return nil }
    defer { close(file) }
    var info = stat()
    guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { return nil }
    bytes = Int(info.st_size)
    // An empty file cannot be mapped.
    let size = max(bytes, 1)
    guard let start = mmap(nil, size, PROT_READ, bytes > 0 ? MAP_PRIVATE : MAP_PRIVATE | MAP_ANON, bytes > 0 ? file : -1, 0), start != MAP_FAILED else { return nil }
    self.start = start
    mapped = true
  }

  deinit {
    if mapped { munmap(start, max(bytes, 1)) } else { free(start) }
  }

  func pointer<T>(_ type: T.Type) -> UnsafeMutablePointer<T> { start.assumingMemoryBound(to: type) }
}

/// Room for numbers that is only needed inside `work`.
func withRoom<T, R>(_ type: T.Type, _ count: Int, _ work: (UnsafeMutablePointer<T>) throws -> R) rethrows -> R {
  let p = UnsafeMutablePointer<T>.allocate(capacity: max(count, 1))
  defer { p.deallocate() }
  return try work(p)
}
