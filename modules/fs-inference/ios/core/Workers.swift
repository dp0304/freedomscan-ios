import Dispatch
import os

/// Loops over lines or rows on several threads. The caller works along, so `size` is the number of
/// threads that are busy.
struct Workers: Sendable {
  let size: Int

  init(_ size: Int) {
    self.size = max(1, size)
  }

  private struct State {
    var next = 0
    var failure: Error?
  }

  /// Runs `body(item, worker)` for every item below `count`, in order of start but not of end.
  /// `worker` is below `size`; one worker never runs two items at once (it can own scratch buffers).
  /// `check` is asked before each item and throws to stop. Returns when all threads have stopped; the
  /// first error is thrown here.
  func each(_ count: Int, limit: Int = .max, check: @Sendable () throws -> Void = {}, _ body: @Sendable (_ item: Int, _ worker: Int) throws -> Void) throws {
    let state = OSAllocatedUnfairLock(uncheckedState: State())
    @Sendable func work(_ worker: Int) {
      while let item = state.withLockUnchecked({ s -> Int? in
        if s.failure != nil || s.next >= count { return nil }
        s.next += 1
        return s.next - 1
      }) {
        do {
          try check()
          try body(item, worker)
        } catch {
          state.withLockUnchecked { if $0.failure == nil { $0.failure = error } }
        }
      }
    }
    let threads = min(limit, size, count)
    if threads <= 1 { work(0) } else { DispatchQueue.concurrentPerform(iterations: threads, execute: work) }
    if let failure = state.withLockUnchecked({ $0.failure }) { throw failure }
  }

  /// Splits `rows` into bands of similar size, one per thread.
  func bands(_ rows: Int, minRows: Int = 32, _ body: @Sendable (Range<Int>) -> Void) {
    let n = max(1, min(size, (rows + minRows - 1) / minRows))
    if n == 1 { return body(0..<rows) }
    DispatchQueue.concurrentPerform(iterations: n) { i in body(rows * i / n..<rows * (i + 1) / n) }
  }
}
