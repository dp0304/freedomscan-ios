import Foundation

/// Tells which camera picture is on the screen at a moment, so that the outline can be drawn for exactly
/// that picture and sticks to the page while the phone moves.
///
/// The preview layer does not say what it shows. But it gets its pictures at the same time as our frames,
/// and shows them with the next refresh of the screen.
final class PictureClock: @unchecked Sendable {
  /// A picture that arrives later than this before a refresh is shown with the one after.
  private static let margin = 0.004
  private static let usual = 1 / 30.0

  private let lock = NSLock()
  private var newest = 0.0
  /// Between two pictures, and from exposure to arrival: medians, so that single late frames don't count.
  private var steps = Median(9, start: PictureClock.usual)
  private var delays = Median(9, start: 0.06)

  func restart() {
    lock.withLock {
      newest = 0
      steps = Median(9, start: PictureClock.usual)
      delays = Median(9, start: 0.06)
    }
  }

  /// A frame exposed at `time` came in `now`. Both in seconds on the clock of the display link.
  func arrived(_ time: Double, now: Double) {
    lock.withLock {
      let step = time - newest
      if newest > 0, step > 0.004, step < 0.12 { steps.add(step) }
      if now >= time, now - time < 1 { delays.add(now - time) }
      newest = max(newest, time)
    }
  }

  /// Exposure time of the picture that the screen shows at `moment`.
  func picture(at moment: Double) -> Double {
    lock.withLock {
      if newest == 0 { return moment - delays.value }
      let later = ((moment - PictureClock.margin - newest - delays.value) / steps.value).rounded(.down)
      return newest + min(max(later, -2), 2) * steps.value
    }
  }

  private struct Median {
    private var values: [Double]
    private var at = 0
    var value: Double { values.sorted()[values.count / 2] }

    init(_ count: Int, start: Double) { values = Array(repeating: start, count: count) }

    mutating func add(_ v: Double) {
      values[at] = v
      at = (at + 1) % values.count
    }
  }
}
