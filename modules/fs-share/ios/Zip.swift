import Foundation

struct ZipItem {
  let file: String
  /// In the archive.
  let path: String
}

private let max32: Int64 = 0xFFFF_FFFF

/// A ZIP that is written file by file, so a library of many gigabytes needs no memory. Nothing is
/// compressed: PDFs and photos don't get smaller, and this way the length is known before the first
/// byte is sent. Archives and files over 4 GB get the "zip64" fields. The same as `Zip.kt`.
final class ZipPlan {
  private struct Entry {
    let file: String
    let name: [UInt8]
    let size: Int64
    let time: Int64
    let offset: Int64
    var crc: UInt32 = 0
    var big: Bool { size >= max32 }
    var far: Bool { offset >= max32 }
    var extra: Int { (big ? 16 : 0) + (far ? 8 : 0) }
    var headSize: Int64 { Int64(30 + name.count + (big ? 20 : 0)) }
    var directorySize: Int64 { Int64(46 + name.count + (extra > 0 ? 4 + extra : 0)) }
  }

  private var entries: [Entry] = []
  private let directoryAt: Int64
  private let directorySize: Int64
  private let big: Bool

  /// Of the whole archive, to the byte.
  let length: Int64
  /// Of the files alone.
  let content: Int64

  init(_ items: [ZipItem]) throws {
    var at: Int64 = 0
    for item in items {
      guard let facts = FileFacts(item.file) else { throw Trouble(ENOENT) }
      let e = Entry(file: item.file, name: Array(item.path.utf8), size: facts.size, time: dosTime(facts.changed), offset: at)
      entries.append(e)
      at += e.headSize + e.size
    }
    directoryAt = at
    directorySize = entries.reduce(0) { $0 + $1.directorySize }
    big = entries.count >= 0xFFFF || directoryAt >= max32 || directorySize >= max32
    length = directoryAt + directorySize + (big ? 98 : 22)
    content = entries.reduce(0) { $0 + $1.size }
  }

  /// To the network: every file is read twice, its checksum comes before it.
  func send(_ out: (UnsafeRawBufferPointer) throws -> Void, onBytes: (Int) throws -> Void) throws {
    for i in entries.indices {
      var crc = Crc32()
      let input = try InFile(entries[i].file)
      try input.each(entries[i].size) { crc.add($0) }
      entries[i].crc = crc.value
      try head(entries[i]).withUnsafeBytes(out)
      try input.seek(0)
      try input.each(entries[i].size) { bytes in
        try out(bytes)
        try onBytes(bytes.count)
      }
    }
    try directory().withUnsafeBytes(out)
  }

  /// To a file: every file is read once, its checksum is filled in behind it.
  func save(_ path: String, onBytes: (Int) throws -> Void) throws {
    let out = try OutFile(path)
    for i in entries.indices {
      try out.write(head(entries[i]))
      var crc = Crc32()
      try InFile(entries[i].file).each(entries[i].size) { bytes in
        crc.add(bytes)
        try out.write(bytes)
        try onBytes(bytes.count)
      }
      entries[i].crc = crc.value
      try out.patch(Fields().u32(Int64(crc.value)).bytes, at: entries[i].offset + 14)
    }
    try out.write(directory())
    out.sync()
  }

  private static let utf8Names: Int64 = 0x0800

  private func head(_ e: Entry) -> [UInt8] {
    let f = Fields()
    f.u32(0x0403_4b50).u16(e.big ? 45 : 20).u16(ZipPlan.utf8Names).u16(0).u32(e.time).u32(Int64(e.crc))
    f.u32(min(e.size, max32)).u32(min(e.size, max32)).u16(Int64(e.name.count)).u16(e.big ? 20 : 0).raw(e.name)
    if e.big { f.u16(1).u16(16).u64(e.size).u64(e.size) }
    return f.bytes
  }

  private func directory() -> [UInt8] {
    let f = Fields()
    for e in entries {
      f.u32(0x0201_4b50).u16(0x0300 | 45).u16(e.extra > 0 ? 45 : 20).u16(ZipPlan.utf8Names).u16(0).u32(e.time).u32(Int64(e.crc))
      f.u32(min(e.size, max32)).u32(min(e.size, max32)).u16(Int64(e.name.count)).u16(e.extra > 0 ? Int64(4 + e.extra) : 0)
      // No comment, first disk, no text flag, permissions rw-r--r-- of a plain file.
      f.u16(0).u16(0).u16(0).u32(0x81A4_0000).u32(min(e.offset, max32)).raw(e.name)
      if e.extra > 0 { f.u16(1).u16(Int64(e.extra)) }
      if e.big { f.u64(e.size).u64(e.size) }
      if e.far { f.u64(e.offset) }
    }
    let count = Int64(entries.count)
    if big {
      f.u32(0x0606_4b50).u64(44).u16(0x0300 | 45).u16(45).u32(0).u32(0).u64(count).u64(count).u64(directorySize).u64(directoryAt)
      f.u32(0x0706_4b50).u32(0).u64(directoryAt + directorySize).u32(1)
    }
    f.u32(0x0605_4b50).u16(0).u16(0).u16(min(count, 0xFFFF)).u16(min(count, 0xFFFF))
    f.u32(min(directorySize, max32)).u32(min(directoryAt, max32)).u16(0)
    return f.bytes
  }
}

/// Little-endian numbers, as ZIP wants them.
private final class Fields {
  private(set) var bytes: [UInt8] = []

  private func put(_ v: Int64, _ n: Int) -> Fields {
    for i in 0..<n { bytes.append(UInt8(truncatingIfNeeded: v >> (8 * Int64(i)))) }
    return self
  }
  @discardableResult func u16(_ v: Int64) -> Fields { put(v, 2) }
  @discardableResult func u32(_ v: Int64) -> Fields { put(v, 4) }
  @discardableResult func u64(_ v: Int64) -> Fields { put(v, 8) }
  @discardableResult func raw(_ b: [UInt8]) -> Fields {
    bytes.append(contentsOf: b)
    return self
  }
}

/// Date and time as the two 16 bit numbers of MS-DOS, in local time.
private func dosTime(_ ms: Int64) -> Int64 {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .current
  let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(timeIntervalSince1970: Double(ms) / 1000))
  let year = c.year ?? 1980
  if year < 1980 { return (1 << 21) | (1 << 16) }
  let date = (min(year - 1980, 127) << 9) | ((c.month ?? 1) << 5) | (c.day ?? 1)
  let time = ((c.hour ?? 0) << 11) | ((c.minute ?? 0) << 5) | ((c.second ?? 0) / 2)
  return Int64(date) << 16 | Int64(time)
}

/// The checksum of ZIP, four bytes at a time.
struct Crc32 {
  private static let tables: [[UInt32]] = {
    var t = [[UInt32]](repeating: [UInt32](repeating: 0, count: 256), count: 4)
    for i in 0..<256 {
      var c = UInt32(i)
      for _ in 0..<8 { c = c & 1 == 1 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 }
      t[0][i] = c
    }
    for k in 1..<4 { for i in 0..<256 { t[k][i] = t[0][Int(t[k - 1][i] & 0xFF)] ^ (t[k - 1][i] >> 8) } }
    return t
  }()
  private var c: UInt32 = 0xFFFF_FFFF
  var value: UInt32 { ~c }

  mutating func add(_ bytes: UnsafeRawBufferPointer) {
    var crc = c
    Crc32.tables[0].withUnsafeBufferPointer { t0 in
      Crc32.tables[1].withUnsafeBufferPointer { t1 in
        Crc32.tables[2].withUnsafeBufferPointer { t2 in
          Crc32.tables[3].withUnsafeBufferPointer { t3 in
            var i = 0
            let whole = bytes.count & ~3
            while i < whole {
              crc ^= UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: i, as: UInt32.self))
              crc = t3[Int(crc & 0xFF)] ^ t2[Int((crc >> 8) & 0xFF)] ^ t1[Int((crc >> 16) & 0xFF)] ^ t0[Int(crc >> 24)]
              i += 4
            }
            while i < bytes.count {
              crc = t0[Int((crc ^ UInt32(bytes[i])) & 0xFF)] ^ (crc >> 8)
              i += 1
            }
          }
        }
      }
    }
    c = crc
  }
}
