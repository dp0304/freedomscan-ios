import Foundation

/// The page for the computer, from the moment the screen opens until it closes. Same as `Server.kt`. Every
/// connection has a thread of its own: what changes here and in its parts changes under their locks.
final class Server: @unchecked Sendable {
  private let desk: Desk
  private let http: HttpServer
  private let addressesNow: () -> [Address]
  private let idleMs: Int64
  private let emit: Desk.Emit
  private let lock: NSLock
  private var stopped = false
  private let known: Known

  /// The addresses are looked at by the thread that takes connections, too.
  private final class Known {
    private let lock = NSLock()
    private var list: [Address]
    init(_ list: [Address]) { self.list = list }
    var now: [Address] {
      get {
        lock.lock()
        defer { lock.unlock() }
        return list
      }
      set {
        lock.lock()
        list = newValue
        lock.unlock()
      }
    }
  }

  init(page: String, inbox: String, phone: String, addressesNow: @escaping () -> [Address] = Lan.addresses, idleMs: Int64 = 15 * 60_000, tickSeconds: Double = 2, emit: @escaping Desk.Emit) throws {
    self.addressesNow = addressesNow
    self.idleMs = idleMs
    self.emit = emit
    lock = NSLock()
    let known = Known(addressesNow())
    self.known = known
    let desk = Desk(page: page, inbox: inbox, phone: phone, emit: emit)
    self.desk = desk
    http = try HttpServer(handle: desk.handle) { at in at.hasPrefix("127.") || known.now.contains { $0.host == at } }
    let t = Thread { [weak self] in
      while true {
        Thread.sleep(forTimeInterval: tickSeconds)
        guard let self, self.tick() else { return }
      }
    }
    t.name = "fs-share-tick"
    t.start()
  }

  var port: Int { http.port }
  var code: String { desk.gate.code }
  var addresses: [Address] { known.now }

  func offer(_ files: [Offer]) { desk.offer(files) }
  func touch() { desk.touch() }

  /// False when there is nothing left to watch.
  private func tick() -> Bool {
    if isStopped { return false }
    http.sweep()
    let now = addressesNow()
    if now != known.now {
      // Another Wi-Fi: the old address leads nowhere.
      known.now = now
      emit("addresses", ["addresses": now.map(\.asMap)])
    }
    if uptime() - desk.used > idleMs { stop("idle") }
    return !isStopped
  }

  private var isStopped: Bool {
    lock.lock()
    defer { lock.unlock() }
    return stopped
  }

  /// `idle`: nobody used it, or the system put the app to sleep. `closed`: the screen closed.
  func stop(_ reason: String = "closed") {
    lock.lock()
    let first = !stopped
    stopped = true
    lock.unlock()
    guard first else { return }
    http.close()
    emit("stopped", ["reason": reason])
  }
}
