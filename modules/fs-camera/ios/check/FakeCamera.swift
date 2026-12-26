import AVFoundation
import CoreGraphics
import Foundation
import QuartzCore
import UIKit

/// A camera that shows pictures: frames come 30 times a second on a queue of their own, a little after their
/// exposure, as `CMSampleBuffer`s through the same function that AVFoundation calls.
final class FakeCamera: CameraHardware, @unchecked Sendable {
  struct State {
    var forbidden: CameraProblem?
    var facts = CameraFacts(native: PixelSize(width: 4032, height: 3024), photo: PixelSize(width: 4032, height: 3024), hasFlash: true, longest: 8, zeroShutterLag: true)
    /// What the next set-ups answer; nothing left = they work.
    var refusals: [CameraProblem] = []
    var starts = true
    var interrupted = false
    var running = false
    var signals = Signals()
    /// The picture as the sensor delivers it.
    var frame: CVPixelBuffer?
    var photo: CGImage?
    var photoTakes = 0.12
    var photoFails = false
    var log: [String] = []
    var trouble: (@Sendable (CameraTrouble) -> Void)?
  }

  let queue = DispatchQueue(label: "fake.session")
  let analyzer: FrameAnalyzer
  private let frames = DispatchQueue(label: "fake.frames")
  private let lock = NSLock()
  private var state = State()
  private var timer: DispatchSourceTimer?
  /// Seconds from exposure to delivery.
  static let delay = 0.03

  init(_ analyzer: FrameAnalyzer) {
    self.analyzer = analyzer
    analyzer.signals = { [weak self] in self?.now.signals ?? Signals() }
    let timer = DispatchSource.makeTimerSource(flags: .strict, queue: frames)
    timer.schedule(deadline: .now(), repeating: 1 / 30.0, leeway: .milliseconds(1))
    timer.setEventHandler { [weak self] in self?.deliver() }
    timer.resume()
    self.timer = timer
  }

  deinit { timer?.cancel() }

  var now: State { lock.withLock { state } }
  func set(_ change: (inout State) -> Void) { lock.withLock { change(&state) } }
  func took(_ what: String) { set { $0.log.append(what) } }

  /// The calls since the last time this was asked.
  func log() -> [String] {
    lock.withLock {
      defer { state.log = [] }
      return state.log
    }
  }

  func show(_ picture: CGImage?) {
    let frame = picture.map(cameraFrame)
    set { $0.frame = frame }
  }

  private func deliver() {
    let now = now
    guard now.running, !now.interrupted, let frame = now.frame else { return }
    analyzer.look(at: sample(frame, at: CACurrentMediaTime() - FakeCamera.delay))
  }

  var forbidden: CameraProblem? { now.forbidden }
  var interrupted: Bool { now.interrupted }

  func open(_ setup: CameraSetup, level: Int) throws -> CameraFacts {
    took("open \(setup.front ? "front" : "back")\(setup.wide ? " wide" : "")\(setup.best ? " best" : "") \(level)")
    let refusal = lock.withLock { state.refusals.isEmpty ? nil : state.refusals.removeFirst() }
    if let refusal { throw refusal }
    set { $0.facts.mirrored = setup.front }
    return now.facts
  }

  func start() -> Bool {
    took("start")
    let works = now.starts && !now.interrupted
    set { $0.running = works }
    return works
  }

  func stop() {
    took("stop")
    set { $0.running = false }
    analyzer.forgetNewest()
  }

  func light(torch: Bool) { took("torch \(torch)") }
  func zoom(_ ratio: Double) { took(String(format: "zoom %.2f", ratio)) }
  func focus(_ point: CGPoint, done: @escaping @Sendable (Bool) -> Void) {
    took(String(format: "focus %.2f %.2f", point.x, point.y))
    queue.asyncAfter(deadline: .now() + 0.2) { done(true) }
  }

  func take(_ order: PhotoOrder, started: @escaping @Sendable () -> Void, done: @escaping @Sendable (Result<PhotoTaken, Error>) -> Void) {
    took("photo \(order.rotation)°\(order.best ? " best" : "") \(["off", "on", "auto"][order.flash.rawValue])\(order.silent ? " silent" : "")")
    let exposed = CACurrentMediaTime() - 0.02
    started()
    frames.asyncAfter(deadline: .now() + now.photoTakes) {
      let now = self.now
      if now.photoFails { return done(.failure(PhotoError("The lens is broken"))) }
      done(Result {
        // The pixels lie as on the sensor, and EXIF says which way is up.
        let file = order.file.deletingPathExtension().appendingPathExtension("tmp.jpg")
        save(now.photo!, file, orientation: [0: 1, 90: 6, 180: 3, 270: 8][order.rotation]!)
        defer { try? FileManager.default.removeItem(at: file) }
        return PhotoTaken(size: try PhotoFile.write(try Data(contentsOf: file), order.file), exposed: exposed)
      })
    }
  }

  func onTrouble(_ call: @escaping @Sendable (CameraTrouble) -> Void) { set { $0.trouble = call } }
  func happens(_ trouble: CameraTrouble) { now.trouble?(trouble) }
}

/// The fake camera's picture on the screen.
@MainActor final class FakePreview: LivePicture {
  let layer = CALayer()
  var rotation = 90 { didSet { onTurn() } }
  var photoRotation = 90
  var place: CGAffineTransform?
  var onTurn: () -> Void = {}
  var log: [String] = []
  func opened() { log.append("opened") }
  func closed() { log.append("closed") }
  func turned(_ interface: UIInterfaceOrientation) {}
}

/// A stage with the fake camera, and what it told JavaScript.
@MainActor final class Rig {
  let stage: CameraStage
  let camera: FakeCamera
  let preview = FakePreview()
  private(set) var events: [(event: CameraEvent, body: [String: Any], at: Double)] = []

  init(_ size: CGSize = CGSize(width: 360, height: 480)) {
    var made: FakeCamera!
    let preview = preview
    stage = CameraStage(patience: 0.03) { analyzer in
      made = FakeCamera(analyzer)
      return (made, preview)
    }
    camera = made
    stage.send = { [weak self] event, body in self?.events.append((event, body, CACurrentMediaTime())) }
    stage.layout(size)
  }

  /// The scene as this sensor sees it.
  func show(_ scene: Scene) {
    let native = scene.native(preview.rotation, width: 1024)
    camera.show(native)
    camera.set { $0.photo = scene.native(self.preview.rotation, width: 2016) }
  }

  func bodies(_ event: CameraEvent) -> [[String: Any]] { events.filter { $0.event == event }.map(\.body) }
  func last(_ event: CameraEvent) -> [String: Any]? { bodies(event).last }
  func count(_ event: CameraEvent) -> Int { bodies(event).count }
  func forget() { events = [] }

  /// Lets the main thread work until something is true.
  @discardableResult func wait(_ seconds: Double = 5, _ what: String = "", until: @MainActor () -> Bool) -> Bool {
    let end = CACurrentMediaTime() + seconds
    while !until() {
      if CACurrentMediaTime() > end {
        if !what.isEmpty { Checks.fail("waited in vain for \(what)") }
        return false
      }
      RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.01))
    }
    return true
  }

  func pass(_ seconds: Double) { wait(seconds) { false } }

  func ready() { wait(5, "the camera to be ready") { count(.onCameraReady) > 0 } }

  func photo(quality: Double = 1, sound: Bool = true) -> Result<[String: Any], PhotoFailure>? {
    var answer: Result<[String: Any], PhotoFailure>?
    let box = Answer()
    stage.takePicture(quality: quality, shutterSound: sound) { box.value = $0 }
    wait(5, "a photo") {
      answer = box.value
      return answer != nil
    }
    return answer
  }

  private final class Answer: @unchecked Sendable { var value: Result<[String: Any], PhotoFailure>? }
}

func quad(_ value: Any?) -> [CGPoint]? {
  guard let n = value as? [Double], n.count == 8 else { return nil }
  return (0..<4).map { CGPoint(x: n[2 * $0], y: n[2 * $0 + 1]) }
}
