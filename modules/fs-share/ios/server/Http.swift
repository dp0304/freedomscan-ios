import Foundation

// Just enough HTTP/1.1 for a browser in the same network: one request per connection, bodies with a
// known length. Everything that is not understood is refused, nothing is guessed. Same as `Http.kt`.

/// What is wrong with a request, as the status to answer with.
struct HttpProblem: Error {
  let status: Int
}

protocol ByteStream: AnyObject {
  /// 0: the other side has said everything.
  func read(_ into: UnsafeMutableRawBufferPointer) throws -> Int
  func write(_ bytes: UnsafeRawBufferPointer) throws
}

/// Small reads come from a buffer.
final class Reader {
  private let from: ByteStream
  private let buffer = UnsafeMutableRawBufferPointer.allocate(byteCount: 64 * 1024, alignment: 16)
  private var at = 0
  private var end = 0

  init(_ from: ByteStream) { self.from = from }
  deinit { buffer.deallocate() }

  private func fill() throws -> Bool {
    if at < end { return true }
    at = 0
    end = try from.read(buffer)
    return end > 0
  }

  /// Nil at the end.
  func next() throws -> UInt8? {
    guard try fill() else { return nil }
    at += 1
    return buffer[at - 1]
  }

  /// At most `most` bytes, valid until the next read; empty at the end.
  func some(_ most: Int64) throws -> UnsafeRawBufferPointer {
    guard try fill() else { return UnsafeRawBufferPointer(start: nil, count: 0) }
    let n = Int(min(Int64(end - at), most))
    at += n
    return UnsafeRawBufferPointer(rebasing: buffer[(at - n)..<at])
  }
}

/// The announced bytes and no more. Tells the computer to go on when it waits for that.
final class Body {
  private let input: Reader
  private let length: Int64
  private var goOn: (() throws -> Void)?

  init(_ input: Reader, _ length: Int64, goOn: (() throws -> Void)?) {
    self.input = input
    self.length = max(0, length)
    self.goOn = goOn
  }

  /// All of it, in pieces. To be called once.
  func each(_ use: (UnsafeRawBufferPointer) throws -> Void) throws {
    var left = length
    if left > 0 {
      try goOn?()
      goOn = nil
    }
    while left > 0 {
      let bytes = try input.some(left)
      if bytes.isEmpty { throw BrokenOff() }
      left -= Int64(bytes.count)
      try use(bytes)
    }
  }
}

final class Request {
  let method: String
  /// Decoded, without the query.
  let path: String
  let query: [String: String]
  private let headers: [String: String]
  /// Announced size of the body; -1 when the request does not say.
  let length: Int64
  let body: Body
  /// Address of the computer.
  let from: String

  init(method: String, path: String, query: [String: String], headers: [String: String], length: Int64, body: Body, from: String) {
    self.method = method
    self.path = path
    self.query = query
    self.headers = headers
    self.length = length
    self.body = body
    self.from = from
  }

  func header(_ name: String) -> String? { headers[name] }

  func cookie(_ name: String) -> String? {
    for part in (headers["cookie"] ?? "").components(separatedBy: ";") {
      let one = part.trimmingCharacters(in: .whitespaces)
      if one.hasPrefix("\(name)=") { return String(one.dropFirst(name.count + 1)) }
    }
    return nil
  }
}

struct Response {
  let status: Int
  var headers: [(String, String)] = []
  var length: Int64 = 0
  /// Writes exactly `length` bytes.
  var write: (ByteStream) throws -> Void = { _ in }
}

private let maxHead = 16 * 1024
private let cr: UInt8 = 13
private let lf: UInt8 = 10

/// Headers are bytes; every byte is one character.
private func latin(_ bytes: ArraySlice<UInt8>) -> String {
  var out = String.UnicodeScalarView()
  for b in bytes { out.append(Unicode.Scalar(b)) }
  return String(out)
}

/// Nil when the connection was closed without a request (browsers open spare ones).
func readRequest(_ input: Reader, from: String, goOn: @escaping () throws -> Void) throws -> Request? {
  guard let head = try readHead(input) else { return nil }
  let lines = head.split(separator: lf, omittingEmptySubsequences: false).map { $0.last == cr ? $0.dropLast() : $0 }
  let first = (lines.first ?? []).split(separator: 32, omittingEmptySubsequences: false)
  guard first.count == 3, !first[0].isEmpty, first[0].allSatisfy({ (65...90).contains($0) }), latin(first[2]).hasPrefix("HTTP/1.") else { throw HttpProblem(status: 400) }
  // Only "/path?query": no other host, no proxying.
  guard first[1].first == 47 else { throw HttpProblem(status: 400) }

  var headers: [String: String] = [:]
  for line in lines.dropFirst() {
    guard let colon = line.firstIndex(of: 58), colon > line.startIndex, line.first != 32, line.first != 9, line[colon - 1] != 32 else { throw HttpProblem(status: 400) }
    let name = latin(line[line.startIndex..<colon]).lowercased()
    let value = latin(line[(colon + 1)...]).trimmingCharacters(in: .whitespaces)
    // Two answers to "how long" or "for whom" are how requests get smuggled.
    if let known = headers[name], known != value, name == "content-length" || name == "host" { throw HttpProblem(status: 400) }
    headers[name] = value
  }
  if headers["transfer-encoding"] != nil { throw HttpProblem(status: 411) }
  var length: Int64 = -1
  if let text = headers["content-length"] {
    guard !text.isEmpty, text.count <= 18, text.utf8.allSatisfy({ (48...57).contains($0) }), let n = Int64(text) else { throw HttpProblem(status: 400) }
    length = n
  }

  let target = first[1]
  let mark = target.firstIndex(of: 63) ?? target.endIndex
  let path = try decode(target[target.startIndex..<mark], form: false)
  var query: [String: String] = [:]
  if mark < target.endIndex {
    for part in target[(mark + 1)...].split(separator: 38) {
      let eq = part.firstIndex(of: 61) ?? part.endIndex
      let name = try decode(part[part.startIndex..<eq], form: true)
      query[name] = eq < part.endIndex ? try decode(part[(eq + 1)...], form: true) : ""
    }
  }
  let waits = headers["expect"]?.lowercased() == "100-continue"
  return Request(method: latin(first[0]), path: path, query: query, headers: headers, length: length, body: Body(input, length, goOn: waits ? goOn : nil), from: from)
}

/// Up to the empty line, without it.
private func readHead(_ input: Reader) throws -> [UInt8]? {
  var out: [UInt8] = []
  var line = 0
  var seen = 0
  while true {
    guard let b = try input.next() else {
      if out.isEmpty { return nil }
      throw BrokenOff()
    }
    seen += 1
    if seen > maxHead { throw HttpProblem(status: 431) }
    // A browser that tries https first gets its answer at once instead of after a timeout.
    if out.isEmpty, b != cr, b != lf, !(65...90).contains(b) { throw HttpProblem(status: 400) }
    if b == lf {
      if line == 0 {
        // Empty lines before the request line are allowed.
        if out.isEmpty { continue }
        while out.last == cr || out.last == lf { out.removeLast() }
        return out
      }
      line = 0
    } else if b != cr {
      line += 1
    }
    if !out.isEmpty || b != cr { out.append(b) }
  }
}

/// Percent-decoding as UTF-8.
func decode(_ text: ArraySlice<UInt8>, form: Bool) throws -> String {
  func digit(_ b: UInt8) -> UInt8? {
    switch b {
    case 48...57: return b - 48
    case 65...70: return b - 55
    case 97...102: return b - 87
    default: return nil
    }
  }
  var out: [UInt8] = []
  var i = text.startIndex
  while i < text.endIndex {
    let b = text[i]
    if b == 37 {
      guard i + 2 < text.endIndex, let hi = digit(text[i + 1]), let lo = digit(text[i + 2]) else { throw HttpProblem(status: 400) }
      out.append(hi << 4 | lo)
      i += 2
    } else {
      out.append(b == 43 && form ? 32 : b)
    }
    i += 1
  }
  guard let decoded = String(bytes: out, encoding: .utf8) else { throw HttpProblem(status: 400) }
  return decoded
}

private let reasons: [Int: String] = [
  200: "OK", 204: "No Content", 206: "Partial Content", 304: "Not Modified",
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 411: "Length Required",
  416: "Range Not Satisfiable", 421: "Misdirected Request", 429: "Too Many Requests", 431: "Request Header Fields Too Large",
  500: "Internal Server Error", 503: "Service Unavailable", 507: "Insufficient Storage",
]

func writeResponse(_ r: Response, head: Bool, to out: ByteStream) throws {
  var text = "HTTP/1.1 \(r.status) \(reasons[r.status] ?? "Status")\r\n"
  for (name, value) in r.headers {
    // A name from outside must never start a header of its own.
    if value.utf8.contains(where: { $0 == cr || $0 == lf }) { throw HttpProblem(status: 500) }
    text += "\(name): \(value)\r\n"
  }
  if r.status != 204 && r.status != 304 { text += "Content-Length: \(r.length)\r\n" }
  text += "Connection: close\r\n\r\n"
  try Array(text.utf8).withUnsafeBytes { try out.write($0) }
  if !head && r.length > 0 { try r.write(out) }
}

/// The part of a file a browser asks for to go on with a download that broke off. Nil: all of it,
/// also for several parts at once, which nobody needs here.
func rangeOf(_ header: String?, size: Int64) throws -> ClosedRange<Int64>? {
  guard let text = header?.trimmingCharacters(in: .whitespaces), text.hasPrefix("bytes=") else { return nil }
  let ends = text.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
  guard ends.count == 2, ends.allSatisfy({ $0.utf8.allSatisfy { (48...57).contains($0) } }), !(ends[0].isEmpty && ends[1].isEmpty) else { return nil }
  guard ends[0].count <= 18, ends[1].count <= 18 else { throw HttpProblem(status: 416) }
  let from: Int64
  let to: Int64
  if ends[0].isEmpty {
    from = max(0, size - (Int64(ends[1]) ?? 0))
    to = size - 1
  } else {
    from = Int64(ends[0]) ?? 0
    to = min(size - 1, ends[1].isEmpty ? size - 1 : (Int64(ends[1]) ?? 0))
  }
  guard from <= to, from < size else { throw HttpProblem(status: 416) }
  return from...to
}
