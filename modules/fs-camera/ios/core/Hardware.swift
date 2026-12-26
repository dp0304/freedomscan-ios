@preconcurrency import AVFoundation
import CoreGraphics
import Foundation
import QuartzCore

/// Runs one call that AVFoundation may answer with an exception. Only that call: an exception on its way
/// through Swift code skips everything that code still had to do.
private func attempt(_ call: () -> Void) throws {
  if let refused = FsCatch(call) { throw CameraProblem(code: .failed, message: refused.localizedDescription) }
}

/// iOS's camera: one device, the moving picture for the screen, frames for the finder and the codes, and
/// photos.
final class CaptureHardware: NSObject, CameraHardware, @unchecked Sendable {
  /// Beyond this a longer zoom is only a blurry enlargement.
  private static let longest = 8.0

  let queue = DispatchQueue(label: "freedomscan.camera.session", qos: .userInitiated)
  let session = AVCaptureSession()
  private let photos = AVCapturePhotoOutput()
  private let frames = AVCaptureVideoDataOutput()
  private let analyzer: FrameAnalyzer
  private let frameQueue = DispatchQueue(label: "freedomscan.camera.frames", qos: .userInteractive, autoreleaseFrequency: .workItem)
  private let lock = NSLock()
  /// Guarded by the lock.
  private var device: AVCaptureDevice?
  private var trouble: (@Sendable (CameraTrouble) -> Void)?
  private var hunting = 0.0
  /// These belong to the queue.
  private var underway: [Int64: PhotoDelegate] = [:]
  private var focusRun = 0

  init(_ analyzer: FrameAnalyzer) {
    self.analyzer = analyzer
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(wasInterrupted), name: AVCaptureSession.wasInterruptedNotification, object: session)
    center.addObserver(self, selector: #selector(interruptionEnded), name: AVCaptureSession.interruptionEndedNotification, object: session)
    center.addObserver(self, selector: #selector(stumbled), name: AVCaptureSession.runtimeErrorNotification, object: session)
    let session = session
    analyzer.seconds = { CaptureHardware.seconds($0, of: session) }
    analyzer.signals = { [weak self] in self?.signals ?? Signals() }
  }

  deinit { NotificationCenter.default.removeObserver(self) }

  /// A time on the session's clock, in seconds on the clock of the screen.
  private static func seconds(_ time: CMTime, of session: AVCaptureSession) -> Double {
    guard let clock = session.synchronizationClock else { return time.seconds }
    return CMSyncConvertTime(time, from: clock, to: CMClockGetHostTimeClock()).seconds
  }

  /// The device in use.
  var camera: AVCaptureDevice? { lock.withLock { device } }

  func onTrouble(_ call: @escaping @Sendable (CameraTrouble) -> Void) { lock.withLock { trouble = call } }

  // Setting up ------------------------------------------------------------------------------------

  /// Looks only: asking is up to the app, and touching the camera before it did would ask.
  var forbidden: CameraProblem? {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: return nil
    case .restricted: return CameraProblem(code: .disabled, message: "Cameras are switched off on this device")
    default: return CameraProblem(code: .permission, message: "The camera permission is missing")
    }
  }

  func open(_ setup: CameraSetup, level: Int) throws -> CameraFacts {
    if let forbidden { throw forbidden }
    guard let camera = CaptureHardware.find(front: setup.front) else { throw CameraProblem(code: .noCamera, message: "This device has no camera") }
    session.beginConfiguration()
    let built = Result { try build(camera, setup, simple: level > 0) }
    try attempt { session.commitConfiguration() }
    let facts = try built.get()
    lock.withLock {
      device = camera
      hunting = 0
    }
    return facts
  }

  private static func find(front: Bool) -> AVCaptureDevice? {
    let sides: [AVCaptureDevice.Position] = front ? [.front, .back] : [.back, .front]
    return sides.lazy.compactMap { AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: $0) }.first ?? AVCaptureDevice.default(for: .video)
  }

  private func build(_ camera: AVCaptureDevice, _ setup: CameraSetup, simple: Bool) throws -> CameraFacts {
    try attempt { session.inputs.forEach(session.removeInput) }
    let preset = simple ? AVCaptureSession.Preset.high : setup.wide ? .hd1920x1080 : .photo
    if session.canSetSessionPreset(preset) { try attempt { session.sessionPreset = preset } }
    let input = try AVCaptureDeviceInput(device: camera)
    guard session.canAddInput(input) else { throw CameraProblem(code: .failed, message: "The camera cannot be connected") }
    try attempt { session.addInput(input) }
    // (the outputs stay for good: a photo that is being taken belongs to one of them)
    for output in [photos, frames] as [AVCaptureOutput] where !session.outputs.contains(output) {
      guard session.canAddOutput(output) else { throw CameraProblem(code: .failed, message: "The camera gives no photos beside the moving picture") }
      try attempt { session.addOutput(output) }
    }
    #if !targetEnvironment(macCatalyst)
      // Two apps side by side on an iPad.
      if session.isMultitaskingCameraAccessSupported { try attempt { session.isMultitaskingCameraAccessEnabled = true } }
    #endif
    if !simple, let best = FormatChoice.format(camera.formats.map(CaptureHardware.facts), wide: setup.wide) {
      try camera.lockForConfiguration()
      defer { camera.unlockForConfiguration() }
      try attempt { camera.activeFormat = camera.formats[best] }
    }
    try prepareFrames()
    try preparePhotos(camera, setup, simple: simple)

    let video = CMVideoFormatDescriptionGetDimensions(camera.activeFormat.formatDescription)
    var facts = CameraFacts(native: PixelSize(video), photo: PixelSize(photos.maxPhotoDimensions), hasFlash: camera.hasFlash || camera.hasTorch, mirrored: camera.position == .front)
    facts.longest = max(1, min(CaptureHardware.longest, Double(camera.maxAvailableVideoZoomFactor)))
    if #available(iOS 17.0, *) { facts.zeroShutterLag = photos.isZeroShutterLagEnabled && !setup.best }
    return facts
  }

  /// Colours as the finder reads them, about as large as the screen, never late, and as the sensor
  /// delivers them: turning them would only cost time.
  private func prepareFrames() throws {
    let type = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
    if frames.availableVideoPixelFormatTypes.contains(type) { try attempt { frames.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: type] } }
    frames.alwaysDiscardsLateVideoFrames = true
    try attempt {
      frames.automaticallyConfiguresOutputBufferDimensions = false
      frames.deliversPreviewSizedOutputBuffers = true
    }
    frames.setSampleBufferDelegate(analyzer, queue: frameQueue)
    if let connection = frames.connection(with: .video) { try attempt { CaptureHardware.turn(connection, 0) } }
  }

  private func preparePhotos(_ camera: AVCaptureDevice, _ setup: CameraSetup, simple: Bool) throws {
    try attempt { photos.maxPhotoQualityPrioritization = .quality }
    if !simple, let size = FormatChoice.photo(camera.activeFormat.supportedMaxPhotoDimensions.map(PixelSize.init), wide: setup.wide, best: setup.best) {
      try attempt { photos.maxPhotoDimensions = CMVideoDimensions(width: Int32(size.width), height: Int32(size.height)) }
    }
    // Only with these does the camera say when a scene is too dark (`isFlashScene`).
    if photos.supportedFlashModes.contains(.auto) {
      let scene = AVCapturePhotoSettings()
      scene.flashMode = .auto
      try attempt { photos.photoSettingsForSceneMonitoring = scene }
    }
  }

  private static func facts(_ format: AVCaptureDevice.Format) -> FormatFacts {
    FormatFacts(
      video: PixelSize(CMVideoFormatDescriptionGetDimensions(format.formatDescription)), photos: format.supportedMaxPhotoDimensions.map(PixelSize.init),
      rate: format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0, forPhotos: format.isHighestPhotoQualitySupported)
  }

  static func turn(_ connection: AVCaptureConnection, _ rotation: Int) {
    if #available(iOS 17.0, *) {
      if connection.isVideoRotationAngleSupported(CGFloat(rotation)) { connection.videoRotationAngle = CGFloat(rotation) }
    } else if connection.isVideoOrientationSupported {
      connection.videoOrientation = Posture.orientation(rotation, front: connection.inputPorts.first?.sourceDevicePosition == .front)
    }
  }

  // Running ---------------------------------------------------------------------------------------

  func start() -> Bool {
    if !session.isRunning { try? attempt { session.startRunning() } }
    return session.isRunning && !session.isInterrupted
  }

  func stop() {
    try? attempt { session.stopRunning() }
    analyzer.forgetNewest()
  }

  var interrupted: Bool { session.isInterrupted }

  @objc private func wasInterrupted(_ note: Notification) {
    let reason = (note.userInfo?[AVCaptureSessionInterruptionReasonKey] as? NSNumber).flatMap { AVCaptureSession.InterruptionReason(rawValue: $0.intValue) }
    tell(.interrupted(CaptureHardware.problem(reason)))
  }

  @objc private func interruptionEnded(_ note: Notification) { tell(.interruptionEnded) }

  @objc private func stumbled(_ note: Notification) {
    let error = note.userInfo?[AVCaptureSessionErrorKey] as? NSError
    let lost = error?.domain == AVFoundationErrorDomain && error?.code == AVError.Code.mediaServicesWereReset.rawValue
    tell(.stumbled(error?.localizedDescription ?? "The camera stopped working", lost: lost))
  }

  private func tell(_ what: CameraTrouble) { lock.withLock { trouble }?(what) }

  static func problem(_ reason: AVCaptureSession.InterruptionReason?) -> CameraProblem? {
    switch reason {
    case .videoDeviceNotAvailableInBackground: return nil
    case .videoDeviceInUseByAnotherClient, .audioDeviceInUseByAnotherClient: return CameraProblem(code: .inUse, message: "Another app uses the camera")
    case .videoDeviceNotAvailableWithMultipleForegroundApps: return CameraProblem(code: .inUse, message: "The camera needs the whole screen on this device")
    case .videoDeviceNotAvailableDueToSystemPressure: return CameraProblem(code: .failed, message: "The device is too hot for the camera")
    default: return CameraProblem(code: .failed, message: "The system stopped the camera")
    }
  }

  // Light, zoom, focus ----------------------------------------------------------------------------

  /// Asked for every frame.
  private var signals: Signals {
    guard let device = camera else { return Signals() }
    return Signals(focused: focused(device), lowLight: photos.isFlashScene || device.exposureTargetOffset < -1.2)
  }

  /// A lens that finds nothing to focus on keeps hunting. After a while the picture is as good as it gets.
  private func focused(_ device: AVCaptureDevice) -> Bool {
    let at = device.isAdjustingFocus ? CACurrentMediaTime() : 0
    return lock.withLock {
      if at == 0 || hunting == 0 { hunting = at }
      return at == 0 || at - hunting > 1.2
    }
  }

  private func set(_ call: (AVCaptureDevice) -> Void) {
    guard let device = camera, (try? device.lockForConfiguration()) != nil else { return }
    try? attempt { call(device) }
    device.unlockForConfiguration()
  }

  func light(torch: Bool) {
    set { device in
      let mode = torch ? AVCaptureDevice.TorchMode.on : .off
      if device.hasTorch, device.isTorchAvailable, device.torchMode != mode, device.isTorchModeSupported(mode) { device.torchMode = mode }
    }
  }

  func zoom(_ ratio: Double) {
    set { $0.videoZoomFactor = min(max(CGFloat(ratio), $0.minAvailableVideoZoomFactor), $0.maxAvailableVideoZoomFactor) }
  }

  func focus(_ point: CGPoint, done: @escaping @Sendable (Bool) -> Void) {
    guard let device = camera, device.isFocusPointOfInterestSupported || device.isExposurePointOfInterestSupported else { return done(false) }
    focusRun += 1
    let run = focusRun
    aim(point, .autoFocus)
    watch(device, since: CACurrentMediaTime(), done)
    // Back to looking after the page by itself.
    queue.asyncAfter(deadline: .now() + 5) { [weak self] in
      guard let self, self.focusRun == run else { return }
      self.aim(CGPoint(x: 0.5, y: 0.5), .continuousAutoFocus)
    }
  }

  private func watch(_ device: AVCaptureDevice, since start: Double, _ done: @escaping @Sendable (Bool) -> Void) {
    let waited = CACurrentMediaTime() - start
    // (it takes a moment until the lens says that it is at work)
    if waited > 0.15, !device.isAdjustingFocus { return done(true) }
    if waited > 1.5 { return done(false) }
    queue.asyncAfter(deadline: .now() + 0.05) { self.watch(device, since: start, done) }
  }

  private func aim(_ point: CGPoint, _ focus: AVCaptureDevice.FocusMode) {
    set { device in
      if device.isFocusPointOfInterestSupported { device.focusPointOfInterest = point }
      if device.isFocusModeSupported(focus) { device.focusMode = focus }
      if device.isExposurePointOfInterestSupported { device.exposurePointOfInterest = point }
      if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
    }
  }

  // Photos ----------------------------------------------------------------------------------------

  func take(_ order: PhotoOrder, started: @escaping @Sendable () -> Void, done: @escaping @Sendable (Result<PhotoTaken, Error>) -> Void) {
    guard let connection = photos.connection(with: .video), connection.isActive else { return done(.failure(PhotoError("The camera is not running"))) }
    let settings = AVCapturePhotoSettings(format: PhotoFile.format(quality: order.quality))
    let session = session
    let delegate = PhotoDelegate(order, seconds: { CaptureHardware.seconds($0, of: session) }, started: started) { [weak self] id, result in
      if let self { self.queue.async { self.underway[id] = nil } }
      done(result)
    }
    do {
      try attempt { CaptureHardware.turn(connection, order.rotation) }
      try attempt { settings.maxPhotoDimensions = photos.maxPhotoDimensions }
      try attempt { settings.photoQualityPrioritization = order.best ? .quality : .balanced }
      if photos.supportedFlashModes.contains(order.flash) { settings.flashMode = order.flash }
      // Red eyes would be looked for in every photo with flash; paper has none.
      if photos.isAutoRedEyeReductionSupported { settings.isAutoRedEyeReductionEnabled = false }
      if #available(iOS 18.0, *), photos.isShutterSoundSuppressionSupported { settings.isShutterSoundSuppressionEnabled = order.silent }
      underway[settings.uniqueID] = delegate
      try attempt { photos.capturePhoto(with: settings, delegate: delegate) }
    } catch {
      underway[settings.uniqueID] = nil
      done(.failure(error))
    }
  }
}

extension PixelSize {
  init(_ d: CMVideoDimensions) { self.init(width: Int(d.width), height: Int(d.height)) }
}
