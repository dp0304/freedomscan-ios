import Foundation

/// What the system said when a file or a connection didn't work.
struct Trouble: Error {
  let number: Int32
  init(_ number: Int32 = errno) { self.number = number }
  var full: Bool { number == ENOSPC || number == EDQUOT }
}

/// A connection or a file ended before all of it had come.
struct BrokenOff: Error {}

struct FileFacts {
  let size: Int64
  /// Milliseconds since 1970.
  let changed: Int64

  /// Nil when there is no such file, or it is a folder.
  init?(_ path: String) {
    var s = stat()
    guard stat(path, &s) == 0, (s.st_mode & S_IFMT) == S_IFREG else { return nil }
    size = Int64(s.st_size)
    changed = Int64(s.st_mtimespec.tv_sec) * 1000 + Int64(s.st_mtimespec.tv_nsec) / 1_000_000
  }
}

/// Bytes that can still be written where `path` is.
func freeSpace(_ path: String) -> Int64 {
  var s = statfs()
  guard statfs(path, &s) == 0 else { return 0 }
  return Int64(s.f_bavail) * Int64(s.f_bsize)
}

final class InFile {
  private let fd: Int32

  init(_ path: String) throws {
    fd = open(path, O_RDONLY)
    if fd < 0 { throw Trouble() }
  }
  deinit { close(fd) }

  func seek(_ at: Int64) throws {
    if lseek(fd, off_t(at), SEEK_SET) < 0 { throw Trouble() }
  }

  /// Exactly `count` bytes from here, in pieces: the length is promised already.
  func each(_ count: Int64, _ use: (UnsafeRawBufferPointer) throws -> Void) throws {
    let buffer = UnsafeMutableRawBufferPointer.allocate(byteCount: 256 * 1024, alignment: 16)
    defer { buffer.deallocate() }
    var left = count
    while left > 0 {
      let n = read(fd, buffer.baseAddress, Int(min(left, Int64(buffer.count))))
      if n < 0 {
        if errno == EINTR { continue }
        throw Trouble()
      }
      if n == 0 { throw BrokenOff() }
      try use(UnsafeRawBufferPointer(rebasing: buffer[0..<n]))
      left -= Int64(n)
    }
  }
}

final class OutFile {
  private let fd: Int32

  init(_ path: String) throws {
    fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0o600)
    if fd < 0 { throw Trouble() }
  }
  deinit { close(fd) }

  func write(_ bytes: UnsafeRawBufferPointer) throws {
    var at = 0
    while at < bytes.count {
      let n = Darwin.write(fd, bytes.baseAddress! + at, bytes.count - at)
      if n < 0 {
        if errno == EINTR { continue }
        throw Trouble()
      }
      at += n
    }
  }
  func write(_ bytes: [UInt8]) throws { try bytes.withUnsafeBytes { try write($0) } }

  /// Over what is there already.
  func patch(_ bytes: [UInt8], at: Int64) throws {
    let n = bytes.withUnsafeBytes { pwrite(fd, $0.baseAddress, $0.count, off_t(at)) }
    if n != bytes.count { throw Trouble() }
  }
  func sync() { fsync(fd) }
}
