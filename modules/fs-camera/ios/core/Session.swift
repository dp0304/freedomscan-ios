import AVFoundation
import Foundation

/// What the camera is set up for. Any change means a new set-up, a short interruption.
struct CameraSetup: Equatable, Sendable {
  var front = false
  /// 16:9 instead of 4:3.
  var wide = false
  /// The largest and best photo, also when that takes longer.
  var best = false
}

/// What the camera can do in the set-up it is in.
struct CameraFacts: Equatable, Sendable {
  /// The picture as the sensor delivers it, before it is turned upright. Only its shape matters.
  var native = PixelSize(width: 4, height: 3)
  var photo = PixelSize(width: 0, height: 0)
  var hasFlash = false
  /// The longest zoom, 1 = none.
  var longest = 1.0
  var zeroShutterLag = false
  /// The preview is a mirror (front camera).
  var mirrored = false
}

/// Why there is no picture. The codes are those of `CameraErrorCode` in scan-camera.tsx.
struct CameraProblem: Error, Equatable, Sendable {
  enum Code: String, CaseIterable, Sendable {
    case permission = "permission"
    case noCamera = "no_camera"
    case inUse = "in_use"
    case disabled = "disabled"
    case failed = "failed"
  }

  var code: Code
  var message: String
}

/// What happens to a running camera from outside.
enum CameraTrouble: Sendable, Equatable {
  /// Nil: the app went to the back, nobody has to know.
  case interrupted(CameraProblem?)
  case interruptionEnded
  /// `lost`: the system's camera service started anew, everything has to be set up again.
  case stumbled(String, lost: Bool)
}

/// How a photo is wanted.
struct PhotoOrder: Sendable {
  var file: URL
  var quality = 1.0
  var best = false
  var flash = AVCaptureDevice.FlashMode.off
  var silent = false
  /// How far the picture has to be turned clockwise to be upright as the phone is held.
  var rotation = 90
}

/// A photo in its file.
struct PhotoTaken: Sendable {
  /// Of the upright picture.
  var size: PixelSize
  /// Exposure on the clock of the screen, nil when unknown.
  var exposed: Double?
}

/// The camera itself, so that everything around it can be tried without one. `open`, `start`, `stop`,
/// `light`, `zoom`, `focus` and `take` are called on its queue.
protocol CameraHardware: AnyObject, Sendable {
  /// Where everything about the camera happens: it can take its time.
  var queue: DispatchQueue { get }
  /// Nil when the app may use the camera. Never asks for it.
  var forbidden: CameraProblem? { get }
  /// Sets everything up, `level` 0 as wanted, 1 as simple as possible. Throws `CameraProblem`.
  func open(_ setup: CameraSetup, level: Int) throws -> CameraFacts
  /// Whether it runs now.
  func start() -> Bool
  func stop()
  /// Something else has the camera. It comes back by itself, with `interruptionEnded`.
  var interrupted: Bool { get }
  func light(torch: Bool)
  func zoom(_ ratio: Double)
  /// `point` as a fraction of the native picture.
  func focus(_ point: CGPoint, done: @escaping @Sendable (Bool) -> Void)
  func take(_ order: PhotoOrder, started: @escaping @Sendable () -> Void, done: @escaping @Sendable (Result<PhotoTaken, Error>) -> Void)
  func onTrouble(_ call: @escaping @Sendable (CameraTrouble) -> Void)
}

/// Runs the camera while it has a set-up and lets go of it without. It gets over trouble by itself: another
/// app takes the camera, the device cannot do a set-up, the system's camera service restarts.
final class CameraSession: @unchecked Sendable {
  private static let lastLevel = 1
  private static let mostRetries = 4

  let hardware: any CameraHardware
  private let queue: DispatchQueue
  private let patience: Double
  private let onOpen: @Sendable (CameraSetup, CameraFacts) -> Void
  private let onProblem: @Sendable (CameraProblem) -> Void

  // These belong to the queue.
  private var wanted: CameraSetup?
  private var made: (setup: CameraSetup, level: Int, facts: CameraFacts)?
  private var open = false
  private var level = 0
  private var told: CameraProblem.Code?
  private var retries = 0
  private var retrying = false

  /// `patience`: seconds until the first new attempt after the camera stumbled.
  init(_ hardware: any CameraHardware, patience: Double = 0.4, onOpen: @escaping @Sendable (CameraSetup, CameraFacts) -> Void, onProblem: @escaping @Sendable (CameraProblem) -> Void) {
    self.hardware = hardware
    queue = hardware.queue
    self.patience = patience
    self.onOpen = onOpen
    self.onProblem = onProblem
    hardware.onTrouble { [weak self] trouble in
      guard let self else { return }
      self.queue.async { self.happened(trouble) }
    }
  }

  /// With this set-up, or not at all.
  func run(_ setup: CameraSetup?) {
    queue.async {
      if setup != self.wanted {
        self.wanted = setup
        self.level = 0
        self.retries = 0
        self.told = nil
      }
      self.sync()
    }
  }

  /// `work` with the camera if it runs, else `otherwise`.
  func use(_ work: @escaping @Sendable (any CameraHardware) -> Void, otherwise: @escaping @Sendable () -> Void = {}) {
    queue.async { self.open ? work(self.hardware) : otherwise() }
  }

  private func sync() {
    guard let setup = wanted else {
      if made != nil { hardware.stop() }
      open = false
      return
    }
    if open, made?.setup == setup { return }
    // (it comes back by itself or not at all)
    if retrying || told != nil { return }
    while made?.setup != setup || made?.level != level {
      open = false
      do {
        made = (setup, level, try hardware.open(setup, level: level))
      } catch {
        made = nil
        let problem = error as? CameraProblem ?? CameraProblem(code: .failed, message: error.localizedDescription)
        if problem.code != .failed || level == CameraSession.lastLevel { return tell(problem) }
        level += 1
      }
    }
    start()
  }

  private func start() {
    guard let made else { return }
    if hardware.start() {
      open = true
      told = nil
      onOpen(made.setup, made.facts)
    } else if !hardware.interrupted {
      retry("The camera does not start")
    }
  }

  private func happened(_ trouble: CameraTrouble) {
    if wanted == nil { return }
    switch trouble {
    case .interrupted(let problem):
      open = false
      if let problem { tell(problem) }
    case .interruptionEnded:
      // (the system starts the camera again by itself; `start` only makes sure)
      if open { return }
      told = nil
      sync()
    case .stumbled(let message, let lost):
      open = false
      lost ? restart() : retry(message)
    }
  }

  /// Again a few times before giving up.
  private func retry(_ message: String) {
    if retrying { return }
    retries += 1
    if retries > CameraSession.mostRetries { return tell(CameraProblem(code: .failed, message: message)) }
    retrying = true
    queue.asyncAfter(deadline: .now() + patience * Double(retries)) {
      self.retrying = false
      if !self.open, !self.hardware.interrupted { self.restart() }
    }
  }

  private func restart() {
    if wanted == nil { return }
    hardware.stop()
    made = nil
    sync()
  }

  private func tell(_ problem: CameraProblem) {
    if told == problem.code { return }
    told = problem.code
    onProblem(problem)
  }
}
