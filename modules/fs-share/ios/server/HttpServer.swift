import Foundation

private let mostAtOnce = 24
private let headMs: Int64 = 15_000
private let stalledMs: Int64 = 60_000
private let lingerMs: Int64 = 3_000

/// Milliseconds that only go forward.
func uptime() -> Int64 { Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000) }

/// The connection of one computer. Only its own thread reads, writes and closes; others may `cut` it, under
/// the lock.
final class Connection: ByteStream, @unchecked Sendable {
  let from: String
  private let fd: Int32
  private let lock = NSLock()
  private let since = uptime()
  private var moved = uptime()
  private var asked = false
  private var closed = false

  init(_ fd: Int32, from: String) {
    self.fd = fd
    self.from = from
    var on: Int32 = 1
    let size = socklen_t(MemoryLayout<Int32>.size)
    // Writing to a computer that has gone must be an error, not the end of the app.
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, size)
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, size)
  }

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  /// How long one read may take.
  func patience(_ ms: Int64) {
    var t = timeval(tv_sec: Int(ms / 1000), tv_usec: Int32(ms % 1000) * 1000)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &t, socklen_t(MemoryLayout<timeval>.size))
  }

  func read(_ into: UnsafeMutableRawBufferPointer) throws -> Int {
    while true {
      let n = recv(fd, into.baseAddress, into.count, 0)
      if n >= 0 {
        locked { moved = uptime() }
        return n
      }
      if errno != EINTR { throw Trouble() }
    }
  }

  func write(_ bytes: UnsafeRawBufferPointer) throws {
    // In pieces, so that a slow computer isn't taken for one that has gone.
    var at = 0
    while at < bytes.count {
      let n = Darwin.send(fd, bytes.baseAddress! + at, min(64 * 1024, bytes.count - at), 0)
      if n < 0 {
        if errno == EINTR { continue }
        throw Trouble()
      }
      at += n
      locked { moved = uptime() }
    }
  }

  func wasAsked() { locked { asked = true } }
  func stale(_ now: Int64) -> Bool { locked { now - moved > stalledMs || (!asked && now - since > headMs) } }

  /// Closing while the computer is still sending would throw the answer away with it.
  func linger() {
    shutdown(fd, SHUT_WR)
    patience(1000)
    let end = uptime() + lingerMs
    let rest = UnsafeMutableRawBufferPointer.allocate(byteCount: 16 * 1024, alignment: 16)
    defer { rest.deallocate() }
    while uptime() < end, let n = try? read(rest), n > 0 {}
  }

  /// From another thread: whoever waits here wakes up with an error.
  func cut() { locked { if !closed { shutdown(fd, SHUT_RDWR) } } }

  func close() {
    locked {
      if !closed { Darwin.close(fd) }
      closed = true
    }
  }
}

/// Sockets and threads. What a request means is the business of `handle`, which has to be ready for several
/// at a time. What changes here changes under the lock.
final class HttpServer: @unchecked Sendable {
  let port: Int
  private let listener: Int32
  private let handle: (Request) throws -> Response
  /// By the address of this phone that a connection came in through.
  private let accepts: (String) -> Bool
  private let lock = NSLock()
  private var open: [ObjectIdentifier: Connection] = [:]
  private var closed = false
  private let ended = DispatchSemaphore(value: 0)

  init(handle: @escaping (Request) throws -> Response, accepts: @escaping (String) -> Bool) throws {
    self.handle = handle
    self.accepts = accepts
    (listener, port) = try HttpServer.bind()
    start("fs-share-listen") { [self] in listen() }
  }

  /// A port that is easy to type when it is free.
  private static func bind() throws -> (Int32, Int) {
    var last = Trouble(EADDRINUSE)
    for port in [8080, 8088, 8181, 0] as [UInt16] {
      let fd = socket(AF_INET, SOCK_STREAM, 0)
      if fd < 0 { throw Trouble() }
      var on: Int32 = 1
      setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
      var at = sockaddr_in()
      at.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
      at.sin_family = sa_family_t(AF_INET)
      at.sin_port = port.bigEndian
      let size = socklen_t(MemoryLayout<sockaddr_in>.size)
      let bound = withUnsafePointer(to: &at) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, size) } }
      // A computer that hangs up before it is taken must not leave the thread waiting in `accept`.
      if bound == 0, Darwin.listen(fd, 50) == 0, fcntl(fd, F_SETFL, O_NONBLOCK) == 0, let mine = address(fd, getsockname) { return (fd, mine.port) }
      last = Trouble()
      Darwin.close(fd)
    }
    throw last
  }

  private static func address(_ fd: Int32, _ ask: (Int32, UnsafeMutablePointer<sockaddr>, UnsafeMutablePointer<socklen_t>) -> Int32) -> (host: String, port: Int)? {
    var a = sockaddr_in()
    var size = socklen_t(MemoryLayout<sockaddr_in>.size)
    let got = withUnsafeMutablePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { ask(fd, $0, &size) } }
    return got == 0 ? (Lan.dotted(UInt32(bigEndian: a.sin_addr.s_addr)), Int(UInt16(bigEndian: a.sin_port))) : nil
  }

  private func start(_ name: String, _ work: @escaping @Sendable () -> Void) {
    let t = Thread(block: work)
    t.name = name
    t.qualityOfService = .userInitiated
    t.start()
  }

  private var isClosed: Bool {
    lock.lock()
    defer { lock.unlock() }
    return closed
  }

  private func listen() {
    while !isClosed {
      // Closing a socket under a thread that waits in `accept` is not safe, so nobody waits there.
      var p = pollfd(fd: listener, events: Int16(POLLIN), revents: 0)
      guard poll(&p, 1, 200) > 0, !isClosed else { continue }
      let fd = accept(listener, nil, nil)
      if fd < 0 {
        // Out of file handles, for example: not in a hot loop.
        usleep(200_000)
        continue
      }
      // It takes over that it doesn't wait; its own thread should.
      _ = fcntl(fd, F_SETFL, 0)
      guard let mine = HttpServer.address(fd, getsockname), accepts(mine.host), let other = HttpServer.address(fd, getpeername) else {
        Darwin.close(fd)
        continue
      }
      let c = Connection(fd, from: other.host)
      lock.lock()
      let full = open.count >= mostAtOnce
      let late = closed
      if !full && !late { open[ObjectIdentifier(c)] = c }
      lock.unlock()
      if full || late {
        if full { try? writeResponse(plain(503), head: false, to: c) }
        c.close()
      } else {
        start("fs-share") { [self] in serve(c) }
      }
    }
    Darwin.close(listener)
    ended.signal()
  }

  private func serve(_ c: Connection) {
    defer {
      c.close()
      lock.lock()
      open[ObjectIdentifier(c)] = nil
      lock.unlock()
    }
    do {
      c.patience(headMs)
      var head = false
      let response: Response
      do {
        let goOn = { try Array("HTTP/1.1 100 Continue\r\n\r\n".utf8).withUnsafeBytes { try c.write($0) } }
        guard let request = try readRequest(Reader(c), from: c.from, goOn: goOn) else { return }
        c.wasAsked()
        c.patience(stalledMs)
        head = request.method == "HEAD"
        response = try handle(request)
      } catch let e as HttpProblem {
        response = plain(e.status)
      }
      try writeResponse(response, head: head, to: c)
      c.linger()
    } catch {
      // The computer has gone or was sent away; whoever was in the middle of something knows already.
    }
  }

  /// Called every second or so: ends connections on which nothing happens.
  func sweep() {
    let now = uptime()
    for c in all() where c.stale(now) { c.cut() }
  }

  private func all() -> [Connection] {
    lock.lock()
    defer { lock.unlock() }
    return Array(open.values)
  }

  /// The port is free again when this returns.
  func close() {
    lock.lock()
    let first = !closed
    closed = true
    lock.unlock()
    guard first else { return }
    for c in all() { c.cut() }
    ended.wait()
  }
}
