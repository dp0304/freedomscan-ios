import Foundation

/// One call from JavaScript. Can be cancelled at any time, also while a network is running.
final class Job: @unchecked Sendable {
  private let lock = NSLock()
  private let report: (@Sendable (Double) -> Void)?
  private var stopped = false
  private var stop: Session.Stop?
  private var reported: UInt64 = 0

  init(_ report: (@Sendable (Double) -> Void)? = nil) {
    self.report = report
  }

  var isCancelled: Bool { lock.withLock { stopped } }

  @Sendable func check() throws {
    if isCancelled { throw InferenceError.cancelled }
  }

  func cancel() {
    lock.withLock {
      stopped = true
      stop?()
    }
  }

  /// Pass this to every run of the job: `cancel` then stops the network between two layers.
  func switchOff() throws -> Session.Stop {
    try lock.withLock {
      if let stop { return stop }
      let made = try Session.Stop()
      if stopped { made() }
      stop = made
      return made
    }
  }

  /// Progress 0..1, passed on at most every 50 ms.
  func progress(_ done: Int, of total: Int) {
    guard let report else { return }
    let due = lock.withLock { () -> Bool in
      let now = DispatchTime.now().uptimeNanoseconds
      if done < total && now - reported < 50_000_000 { return false }
      reported = now
      return true
    }
    if due { report(Double(done) / Double(total)) }
  }
}
