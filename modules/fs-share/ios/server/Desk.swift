import Foundation

/// A file for the computer. Without `file` it is still being made.
struct Offer {
  let key: String
  let file: String?
  let name: String
  let mime: String
  let detail: String
  let thumb: String?
}

private let cookieName = "fs"

/// So that the phone still works when somebody sends a film.
private let keepFree: Int64 = 200 * 1024 * 1024

/// What a browser shows by itself without running anything in it.
private let looks: Set<String> = ["application/pdf", "image/jpeg", "image/png", "image/webp"]

/// What the page can do. Everything else is a 404: no address is ever turned into a path.
/// Same as `Desk.kt`.
final class Desk {
  typealias Emit = (String, [String: Any]) -> Void
  private struct Held {
    let id: Int
    let offer: Offer
  }

  let gate: Gate
  private let page: String
  /// Files from the computer land here, each in a folder of its own.
  private let inbox: String
  private let phone: String
  private let emit: Emit
  private let space: () -> Int64
  private let lock = NSLock()
  private var ids: [String: Int] = [:]
  private var held: [Held] = []
  private var transfers = 0
  private var last = uptime()

  /// Events: `enter`, `out`, `in`, `code`, `guessing`; see `ServerEvent` in `src/native/fs-share.ts`.
  init(page: String, inbox: String, phone: String, space: (() -> Int64)? = nil, emit: @escaping Emit) {
    self.page = page
    self.inbox = inbox
    self.phone = phone
    self.emit = emit
    self.space = space ?? { freeSpace(inbox) }
    gate = Gate(onCode: { emit("code", ["code": $0]) })
  }

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  /// The last time somebody did something; asking for the list again and again is not doing something.
  var used: Int64 { locked { last } }
  func touch() { locked { last = uptime() } }

  func offer(_ files: [Offer]) {
    locked {
      held = files.map { f in
        let id = ids[f.key] ?? ids.count + 1
        ids[f.key] = id
        return Held(id: id, offer: f)
      }
      last = uptime()
    }
  }

  func handle(_ r: Request) throws -> Response {
    // A foreign page can give its own name the address of this phone and then ask as if it were ours.
    // It can't do that with a bare address.
    let host = r.header("host") ?? ""
    guard isAddress(host) else { return plain(421) }
    let read = r.method == "GET" || r.method == "HEAD"
    if !read && r.method != "POST" { return plain(405) }
    if r.path == "/" { return read ? front() : plain(405) }
    // Only our own page can set this header, and it says where it comes from.
    if !read && (r.header("x-fs") != "1" || (r.header("origin") ?? "http://\(host)") != "http://\(host)") { return plain(403) }
    if r.path == "/enter" { return read ? plain(405) : try enter(r) }

    guard let who = gate.session(r.cookie(cookieName), from: r.from) else { return plain(401) }
    if r.path == "/send" { return read ? plain(405) : try receive(r, who) }
    let item = itemOf(r.path)
    guard r.path == "/files" || r.path == "/all.zip" || item != nil else { return plain(404) }
    if !read { return plain(405) }
    if r.path == "/files" { return list() }
    guard let item else { return try zip(r, who) }
    guard let h = locked({ held.first { $0.id == item.id } }) else { return plain(404) }
    return item.kind == "thumb" ? thumb(h) : try file(h, r, who)
  }

  /// "192.168.1.5:8080" or "localhost:8080".
  private func isAddress(_ host: String) -> Bool {
    let parts = host.split(separator: ":", omittingEmptySubsequences: false)
    let number = { (s: Substring, most: Int) in !s.isEmpty && s.utf8.count <= most && s.utf8.allSatisfy { (48...57).contains($0) } }
    guard parts.count == 1 || (parts.count == 2 && number(parts[1], 5)) else { return false }
    if parts[0] == "localhost" { return true }
    let bytes = parts[0].split(separator: ".", omittingEmptySubsequences: false)
    return bytes.count == 4 && bytes.allSatisfy { number($0, 3) }
  }

  /// "/file/3" or "/thumb/3".
  private func itemOf(_ path: String) -> (kind: String, id: Int)? {
    for kind in ["file", "thumb"] where path.hasPrefix("/\(kind)/") {
      let id = path.dropFirst(kind.count + 2)
      if (1...9).contains(id.utf8.count), id.utf8.allSatisfy({ (48...57).contains($0) }), let n = Int(id) { return (kind, n) }
    }
    return nil
  }

  private func front() -> Response {
    let nonce = randomHex(16)
    return bytes(200, page.replacingOccurrences(of: "{{nonce}}", with: nonce), "text/html; charset=utf-8", [
      ("Content-Security-Policy", "default-src 'none'; script-src 'nonce-\(nonce)'; style-src 'nonce-\(nonce)'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"),
    ])
  }

  private func enter(_ r: Request) throws -> Response {
    guard (1...64).contains(r.length) else { return plain(400) }
    var body: [UInt8] = []
    try r.body.each { body.append(contentsOf: $0) }
    let given = String(decoding: body, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    let before = gate.closed
    switch gate.enter(from: r.from, given: given, computer: computerOf(r.header("user-agent") ?? "")) {
    case .open(let token, let session):
      touch()
      emit("enter", ["computer": session.computer])
      return json(200, "{}", [("Set-Cookie", "\(cookieName)=\(token); Path=/; HttpOnly; SameSite=Strict")])
    case .wrong(let left):
      return json(403, "{\"left\":\(left)}")
    case .wait(let seconds):
      if !before && gate.closed { emit("guessing", [:]) }
      return json(429, "{\"wait\":\(seconds)}", [("Retry-After", "\(seconds)")])
    }
  }

  private func list() -> Response {
    var taken = Set<String>()
    let files = locked { held }.map { h -> String in
      let o = h.offer
      let facts = o.file.flatMap(FileFacts.init)
      let name = Names.unique(Names.safe(o.name), &taken)
      let thumb = o.thumb.flatMap(FileFacts.init) != nil
      return "{\"id\":\(h.id),\"name\":\(quote(name)),\"size\":\(facts?.size ?? 0),\"detail\":\(quote(o.detail)),\"look\":\(looks.contains(o.mime)),\"thumb\":\(thumb),\"ready\":\(facts != nil)}"
    }
    return json(200, "{\"phone\":\(quote(phone)),\"free\":\(room()),\"files\":[\(files.joined(separator: ","))]}")
  }

  private func room() -> Int64 { max(0, space() - keepFree) }

  private func thumb(_ h: Held) -> Response {
    guard let path = h.offer.thumb, let facts = FileFacts(path), facts.size < 4 * 1024 * 1024, let data = FileManager.default.contents(atPath: path) else { return plain(404) }
    return bytes(200, [UInt8](data), path.hasSuffix(".png") ? "image/png" : "image/jpeg")
  }

  private func file(_ h: Held, _ r: Request, _ who: Gate.Session) throws -> Response {
    let o = h.offer
    guard let path = o.file, let facts = FileFacts(path) else { return plain(404) }
    let size = facts.size
    let name = Names.safe(o.name)
    let tag = "\"\(h.id)-\(String(size, radix: 36))-\(String(facts.changed, radix: 36))\""
    if r.header("if-none-match") == tag { return Response(status: 304, headers: [("ETag", tag)]) }
    // Goes on where a download broke off, unless the file is another one by now.
    var part: ClosedRange<Int64>?
    if size > 0, r.header("if-range") == nil || r.header("if-range") == tag {
      do {
        part = try rangeOf(r.header("range"), size: size)
      } catch let e as HttpProblem {
        return plain(e.status, [("Content-Range", "bytes */\(size)")])
      }
    }
    let from = part?.lowerBound ?? 0
    let count = part.map { $0.upperBound - $0.lowerBound + 1 } ?? size
    let look = r.query["look"] != nil && looks.contains(o.mime)
    var headers = [("Content-Type", o.mime), ("Content-Disposition", Names.disposition(name, inline: look)), ("Accept-Ranges", "bytes"), ("ETag", tag)]
    if let part { headers.append(("Content-Range", "bytes \(from)-\(part.upperBound)/\(size)")) }
    let about: [String: Any] = ["key": o.key, "name": name, "computer": who.computer, "look": look]
    return Response(status: part == nil ? 200 : 206, headers: headers + common, length: count) { [self] out in
      try tell("out", about, total: count, last: from + count == size) { moved in
        let input = try InFile(path)
        try input.seek(from)
        try input.each(count) { bytes in
          try out.write(bytes)
          moved(bytes.count)
        }
      }
    }
  }

  private func zip(_ r: Request, _ who: Gate.Session) throws -> Response {
    var taken = Set<String>()
    let items = locked { held }.compactMap { h -> ZipItem? in
      guard let path = h.offer.file, FileFacts(path) != nil else { return nil }
      return ZipItem(file: path, path: Names.unique(Names.safe(h.offer.name), &taken))
    }
    if items.isEmpty { return plain(404) }
    let plan = try ZipPlan(items)
    let wanted = Names.safe(r.query["name"] ?? "", fallback: "Freedomscan")
    let name = (wanted.hasSuffix(".zip") ? String(wanted.dropLast(4)) : wanted) + ".zip"
    let headers = [("Content-Type", "application/zip"), ("Content-Disposition", Names.disposition(name, inline: false))]
    return Response(status: 200, headers: headers + common, length: plan.length) { [self] out in
      try tell("out", ["key": "", "name": name, "computer": who.computer, "look": false], total: plan.content, last: true) { moved in
        try plan.send({ try out.write($0) }, onBytes: moved)
      }
    }
  }

  private func receive(_ r: Request, _ who: Gate.Session) throws -> Response {
    if r.length < 0 { return plain(411) }
    if r.length > room() { return plain(507) }
    let name = Names.safe(r.query["name"] ?? "")
    let folder = "\(inbox)/\(randomHex(8))"
    let files = FileManager.default
    guard (try? files.createDirectory(atPath: folder, withIntermediateDirectories: true)) != nil else { return plain(507) }
    let done = "\(folder)/\(name)"
    do {
      try tell("in", ["name": name, "computer": who.computer], total: r.length, last: true, extra: ["uri": URL(fileURLWithPath: done).absoluteString]) { moved in
        do {
          let out = try OutFile("\(folder)/.part")
          try r.body.each { bytes in
            try out.write(bytes)
            moved(bytes.count)
          }
        }
        if rename("\(folder)/.part", done) != 0 { throw Trouble() }
      }
    } catch {
      try? files.removeItem(atPath: folder)
      if (error as? Trouble)?.full == true || room() < 1024 * 1024 { return plain(507) }
      throw error
    }
    return json(200, "{}")
  }

  /// Reports a transfer from its start to its end, a few times a second.
  private func tell(_ type: String, _ about: [String: Any], total: Int64, last: Bool, extra: [String: Any] = [:], _ work: ((Int) -> Void) throws -> Void) throws {
    var base = about
    base["id"] = locked { () -> Int in
      transfers += 1
      return transfers
    }
    base["total"] = Double(total)
    var moved: Int64 = 0
    var told = uptime()
    let say = { [emit] (state: String, more: [String: Any]) in
      emit(type, base.merging(more) { $1 }.merging(["state": state, "bytes": Double(moved)]) { $1 })
    }
    touch()
    say("running", [:])
    do {
      try work { n in
        moved += Int64(n)
        if uptime() - told > 200 {
          told = uptime()
          touch()
          say("running", [:])
        }
      }
    } catch {
      say("broken", [:])
      throw error
    }
    touch()
    // Part of a file, for a reader that jumps around: finished, but not the whole file.
    say(last ? "done" : "part", extra)
  }
}

private let common = [
  // Shared computers: nothing of this stays behind.
  ("Cache-Control", "private, no-store"),
  ("X-Content-Type-Options", "nosniff"),
  ("Referrer-Policy", "no-referrer"),
  ("X-Frame-Options", "DENY"),
  ("Cross-Origin-Resource-Policy", "same-origin"),
]

private func bytes(_ status: Int, _ body: [UInt8], _ type: String, _ headers: [(String, String)] = []) -> Response {
  Response(status: status, headers: [("Content-Type", type)] + headers + common, length: Int64(body.count)) { out in try body.withUnsafeBytes { try out.write($0) } }
}
private func bytes(_ status: Int, _ body: String, _ type: String, _ headers: [(String, String)] = []) -> Response { bytes(status, Array(body.utf8), type, headers) }
private func json(_ status: Int, _ body: String, _ headers: [(String, String)] = []) -> Response { bytes(status, body, "application/json; charset=utf-8", headers) }

func plain(_ status: Int, _ headers: [(String, String)] = []) -> Response { bytes(status, "\(status)\n", "text/plain; charset=utf-8", headers) }

func quote(_ text: String) -> String {
  var out = "\""
  for s in text.unicodeScalars {
    switch s.value {
    case 0x22, 0x5C:
      out.append("\\")
      out.unicodeScalars.append(s)
    case 0..<0x20, 0x2028, 0x2029, 0x3C:
      let hex = String(s.value, radix: 16)
      out += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
    default:
      out.unicodeScalars.append(s)
    }
  }
  return out + "\""
}

/// "Windows · Chrome": enough to recognise one's own computer.
func computerOf(_ agent: String) -> String {
  let system = [("Windows", "Windows"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("CrOS", "Chromebook"), ("Mac OS X", "Mac"), ("Linux", "Linux")]
  let browser = [("Edg/", "Edge"), ("EdgA/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("FxiOS/", "Firefox"), ("Chrome/", "Chrome"), ("CriOS/", "Chrome"), ("Safari/", "Safari")]
  return [system, browser].compactMap { list in list.first { agent.contains($0.0) }?.1 }.joined(separator: " · ")
}
