import Foundation

func randomHex(_ bytes: Int) -> String {
  var random = SystemRandomNumberGenerator()
  let digits = Array("0123456789abcdef")
  return String((0..<bytes * 2).map { _ in digits[Int.random(in: 0..<16, using: &random)] })
}

/// Who may look at the page. A computer gives the six digits once and gets a cookie; whoever guesses
/// has to wait longer and longer, and after some wrong tries the digits change. Same as `Gate.kt`.
final class Gate {
  struct Session {
    let from: String
    let computer: String
  }
  enum Answer {
    case open(token: String, session: Session)
    /// Tries left before this computer has to wait.
    case wrong(left: Int)
    case wait(seconds: Int64)
  }

  static let freeTries = 5
  static let firstWait: Int64 = 30_000
  static let longestWait: Int64 = 15 * 60_000
  /// All computers together: then the digits change.
  static let perCode = 25
  static let maxWrong = 100
  static let maxSessions = 20

  private let now: () -> Int64
  private let onCode: (String) -> Void
  private let lock = NSLock()
  private var tries: [String: (wrong: Int, until: Int64)] = [:]
  private var sessions: [String: Session] = [:]
  private var oldest: [String] = []
  private var wrong = 0
  private var digits = Gate.newCode()

  /// `onCode`: the digits have changed, the phone shows the new ones.
  init(now: @escaping () -> Int64 = uptime, onCode: @escaping (String) -> Void = { _ in }) {
    self.now = now
    self.onCode = onCode
  }

  var code: String {
    lock.lock()
    defer { lock.unlock() }
    return digits
  }

  /// Nobody new comes in: somebody has tried far too often.
  var closed: Bool {
    lock.lock()
    defer { lock.unlock() }
    return wrong >= Gate.maxWrong
  }

  func enter(from: String, given: String, computer: String) -> Answer {
    lock.lock()
    let before = digits
    let answer = decide(from, given, computer)
    let after = digits
    lock.unlock()
    if after != before { onCode(after) }
    return answer
  }

  private func decide(_ from: String, _ given: String, _ computer: String) -> Answer {
    var mine = tries[from] ?? (0, 0)
    if wrong >= Gate.maxWrong { return .wait(seconds: Gate.longestWait / 1000) }
    let left = mine.until - now()
    if left > 0 { return .wait(seconds: (left + 999) / 1000) }
    if same(given, digits) {
      tries[from] = nil
      if sessions.count >= Gate.maxSessions { sessions[oldest.removeFirst()] = nil }
      let session = Session(from: from, computer: computer)
      let token = randomHex(24)
      sessions[token] = session
      oldest.append(token)
      return .open(token: token, session: session)
    }
    mine.wrong += 1
    wrong += 1
    if wrong % Gate.perCode == 0 { digits = Gate.newCode() }
    if mine.wrong < Gate.freeTries {
      tries[from] = mine
      return .wrong(left: Gate.freeTries - mine.wrong)
    }
    let pause = min(Gate.longestWait, Gate.firstWait << Int64(min(10, mine.wrong - Gate.freeTries)))
    mine.until = now() + pause
    tries[from] = mine
    return .wait(seconds: pause / 1000)
  }

  /// The cookie only works for the computer that got it.
  func session(_ token: String?, from: String) -> Session? {
    lock.lock()
    defer { lock.unlock() }
    guard let token, let s = sessions[token], s.from == from else { return nil }
    return s
  }

  /// Takes as long for a wrong first digit as for a wrong last one.
  private func same(_ a: String, _ b: String) -> Bool {
    let x = Array(a.utf8)
    let y = Array(b.utf8)
    guard x.count == y.count else { return false }
    var different: UInt8 = 0
    for i in x.indices { different |= x[i] ^ y[i] }
    return different == 0
  }

  private static func newCode() -> String {
    var random = SystemRandomNumberGenerator()
    let digits = String(Int.random(in: 0..<1_000_000, using: &random))
    return String(repeating: "0", count: 6 - digits.count) + digits
  }
}
