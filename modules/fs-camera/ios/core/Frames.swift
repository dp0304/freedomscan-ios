import AVFoundation
import QuartzCore

/// Looks at every camera frame that finds it idle: page, codes, and which picture is the newest.
final class FrameAnalyzer: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
  /// Everything that comes from other threads, guarded by the lock.
  private struct State {
    var detect = true
    var torch = false
    var rotation = 90
    var firstPicture: (@Sendable () -> Void)?
    var newest: CVPixelBuffer?
  }

  /// Set these before the first frame.
  var signals: @Sendable () -> Signals = { Signals() }
  /// A frame's time in seconds on the clock of the screen.
  var seconds: @Sendable (CMTime) -> Double = { $0.seconds }
  var onDetection: @Sendable (Detection) -> Void = { _ in }

  private let finder: LiveFinder
  private let codes: CodeWatcher
  private let clock: PictureClock
  private let lock = NSLock()
  private var state = State()

  init(finder: LiveFinder, codes: CodeWatcher, clock: PictureClock) {
    self.finder = finder
    self.codes = codes
    self.clock = clock
  }

  /// Look for a page at all.
  var detect: Bool {
    get { lock.withLock { state.detect } }
    set { lock.withLock { state.detect = newValue } }
  }

  var torch: Bool {
    get { lock.withLock { state.torch } }
    set { lock.withLock { state.torch = newValue } }
  }

  /// How far frames have to be turned clockwise to be upright as the app is.
  var rotation: Int {
    get { lock.withLock { state.rotation } }
    set { lock.withLock { state.rotation = newValue } }
  }

  /// The newest frame, for a still picture of it. Only one is held: the camera has few of them.
  var newest: CVPixelBuffer? { lock.withLock { state.newest } }

  func forgetNewest() { lock.withLock { state.newest = nil } }

  /// Calls back once, with the next frame that comes.
  func whenNextPicture(_ call: @escaping @Sendable () -> Void) { lock.withLock { state.firstPicture = call } }

  func forgetNextPicture() { lock.withLock { state.firstPicture = nil } }

  func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) { look(at: sample) }

  func look(at sample: CMSampleBuffer) {
    guard let frame = CMSampleBufferGetImageBuffer(sample) else { return }
    let time = seconds(CMSampleBufferGetPresentationTimeStamp(sample))
    let start = CACurrentMediaTime()
    clock.arrived(time, now: start)
    let (now, first) = lock.withLock { () -> (State, (@Sendable () -> Void)?) in
      state.newest = frame
      let first = state.firstPicture
      state.firstPicture = nil
      return (state, first)
    }
    first?()
    codes.offer(frame, rotation: now.rotation)
    guard now.detect, let seen = finder.process(frame, rotation: now.rotation, time: time, signals: signals(), torch: now.torch) else { return }
    let end = CACurrentMediaTime()
    CameraStats.shared.frame(ms: (end - start) * 1000, latencyMs: (end - time) * 1000, visible: seen.visible)
    onDetection(seen)
  }
}

/// Results on their way to the main thread. When that is busy they wait together instead of each asking for
/// a turn of its own; none is lost, because one of them may say "now".
final class Mailbox<Item: Sendable>: @unchecked Sendable {
  private let lock = NSLock()
  private var items: [Item] = []
  private let deliver: @MainActor @Sendable ([Item]) -> Void

  init(_ deliver: @escaping @MainActor @Sendable ([Item]) -> Void) { self.deliver = deliver }

  func post(_ item: Item) {
    let first = lock.withLock {
      items.append(item)
      return items.count == 1
    }
    guard first else { return }
    DispatchQueue.main.async {
      let all = self.lock.withLock {
        let all = self.items
        self.items = []
        return all
      }
      MainActor.assumeIsolated { self.deliver(all) }
    }
  }
}
