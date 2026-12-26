import Darwin

/// How many threads pay off on this phone. iPhones mix a few fast cores with slow ones.
struct Cores: Sendable {
  let count: Int
  let fast: Int

  init(count: Int, fast: Int) {
    self.count = max(1, count)
    self.fast = min(max(1, fast), self.count)
  }

  /// Threads inside one network. They split every layer in equal parts, so a slow core would hold up
  /// the fast ones.
  var threads: Int { min(max(fast, min(2, count)), 4) }

  /// Text lines read side by side, each on one thread. A slow core just reads fewer lines, so it
  /// helps, but every line in flight needs memory.
  var lines: Int { min(max(fast, count - 2, min(2, count)), 6) }

  static let ofThisPhone: Cores = {
    let count = number("hw.activecpu") ?? number("hw.ncpu") ?? 2
    // Level 0 has the fast ones. Older systems do not say.
    return Cores(count: count, fast: number("hw.perflevel0.logicalcpu") ?? count)
  }()

  private static func number(_ name: String) -> Int? {
    var value: Int32 = 0
    var size = MemoryLayout<Int32>.size
    return sysctlbyname(name, &value, &size, nil, 0) == 0 && value > 0 ? Int(value) : nil
  }
}
