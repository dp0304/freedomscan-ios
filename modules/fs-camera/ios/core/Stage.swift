@preconcurrency import AVFoundation
import QuartzCore
import UIKit

/// What the view tells JavaScript. The payloads are explained in scan-camera.tsx.
enum CameraEvent: String, CaseIterable {
  case onCameraReady, onMountError, onQuad, onAutoCapture, onBarcodes, onZoom, onPreviewLayout
}

/// The props of the view.
struct CameraProps {
  var active = true
  var front = false
  var wide = false
  var best = false
  var detect = Detect.page
  var autoCapture = false
  /// Expected width ÷ height of the paper, 0 = unknown.
  var guide = 0.0
  var flash = "off"
  /// 0…1. A new value moves the camera.
  var zoom = 0.0
  var pinchToZoom = true
  var tapToFocus = true
  var animateShutter = true
  var barcodes: [String] = []
  var accent: UIColor?
}

/// Everything on the screen of the camera but the view itself. From back to front: the live picture, a
/// still (while a photo is taken or the camera is off), the outline.
///
/// It decides when the camera runs (`active`, on the screen, app in front, permission), carries the
/// finder's results to the drawing and to JavaScript, and takes the photos. All of it on the main thread;
/// the camera, the finder and the codes work on queues of their own.
@MainActor final class CameraStage {
  /// JavaScript hears of the outline at most this often, in seconds.
  private static let quadsEvery = 0.1
  private static let zoomsEvery = 0.033
  /// A `zoom` prop equal to a position told within this time is its echo.
  private static let echo = 0.6
  /// How long the still stays at least.
  private static let freeze = 0.22

  let layer = CALayer()
  var props = CameraProps()
  var send: (CameraEvent, [String: Any]) -> Void = { _, _ in }

  let analyzer: FrameAnalyzer
  private let finder = LiveFinder()
  private let clock = PictureClock()
  private let codes: CodeWatcher
  private let live: any LivePicture
  private var session: CameraSession!
  private let still = Still()
  private let outline = Outline()
  private var history = QuadHistory()
  private var link: CADisplayLink?

  // State
  private var onScreen = false
  private var inFront = true
  private var running = false
  private var open = false
  private var ready = false
  private var setup: CameraSetup?
  private var facts = CameraFacts()
  private var photosUnderway = 0
  private var stopping = false
  private var forbidden: CameraProblem.Code?
  /// Fractions of the camera's picture → points of the view.
  private var place: CGAffineTransform?
  private var toldArea = CGRect.zero
  private var toldQuad: Told?
  private var toldAt = 0.0
  private var appliedFinder: (detect: Detect, guide: Double, autoCapture: Bool)?
  private var hadCodes = false
  private var appliedZoom = 0.0
  /// Where the zoom is, 0…1: the prop, or what pinching made of it. Kept when the camera restarts.
  private var zoomed = 0.0
  /// Positions told to JavaScript a moment ago, and when.
  private var toldZooms: [(zoom: Double, at: Double)] = []

  /// `camera` gives the hardware and its picture on the screen.
  init(patience: Double = 0.4, _ camera: (FrameAnalyzer) -> (any CameraHardware, any LivePicture)) {
    let box = Box()
    codes = CodeWatcher { seen in DispatchQueue.main.async { box.stage?.tellCodes(seen) } }
    analyzer = FrameAnalyzer(finder: finder, codes: codes, clock: clock)
    let hardware: any CameraHardware
    (hardware, live) = camera(analyzer)
    let results = Mailbox<Detection> { all in all.forEach { box.stage?.look($0) } }
    analyzer.onDetection = { results.post($0) }
    session = CameraSession(
      hardware, patience: patience,
      onOpen: { setup, facts in DispatchQueue.main.async { box.stage?.opened(setup, facts) } },
      onProblem: { problem in DispatchQueue.main.async { box.stage?.failed(problem) } })
    box.stage = self
    layer.backgroundColor = UIColor.black.cgColor
    layer.masksToBounds = true
    for part in [live.layer, still.layer, outline.layer] { layer.addSublayer(part) }
    live.onTurn = { [weak self] in self?.updatePlace() }
  }

  deinit { session?.run(nil) }

  /// The way back from the closures that are made before the stage is.
  private final class Box: @unchecked Sendable {
    @MainActor weak var stage: CameraStage?
  }

  // Running and stopping --------------------------------------------------------------------------

  /// In a window or not.
  func appeared(_ there: Bool) {
    onScreen = there
    update()
  }

  /// The app is in front. Also after a question of the system: the permission may have been granted.
  func cameToFront() {
    inFront = true
    update()
  }

  func wentToBack() {
    inFront = false
    update()
  }

  /// After React has set its props, and after everything else that says whether the camera runs.
  func update() {
    outline.accent = props.accent ?? Outline.usual
    analyzer.torch = props.flash == "torch"
    analyzer.detect = props.detect != .none
    codes.watch(props.barcodes)
    followFinder()
    followZoom()
    applyLight()

    if !(props.active && onScreen && inFront) {
      forbidden = nil
      // A photo that is being taken gets its moment.
      if running, photosUnderway > 0 {
        if stopping { return }
        stopping = true
        later(2.5) { if $0.stopping { $0.stop() } }
      } else {
        stop()
      }
      return
    }
    stopping = false
    if let problem = session.hardware.forbidden {
      stop()
      if forbidden != problem.code { failed(problem) }
      forbidden = problem.code
      return
    }
    forbidden = nil
    if !running {
      running = true
      finder.reset()
      history.clear()
      clock.restart()
      CameraStats.shared.reset()
    }
    let wanted = CameraSetup(front: props.front, wide: props.wide, best: props.best)
    if setup != wanted {
      // Another camera or format: the last picture bridges the gap.
      if ready { _ = still.take(analyzer.newest, place, blinking: false) }
      ready = false
      open = false
      setup = wanted
      session.run(wanted)
    } else if hadCodes == props.barcodes.isEmpty, open {
      // Nothing has to be set up again for codes, but whoever asked for them waits for the camera.
      ready = false
      waitForPicture()
    }
    hadCodes = !props.barcodes.isEmpty
  }

  private func followFinder() {
    let now = (props.detect, props.guide, props.autoCapture)
    if let before = appliedFinder, before == now { return }
    if appliedFinder?.detect != props.detect {
      finder.reset()
      history.clear()
      if props.detect == .none { showNothing() }
    }
    finder.setOptions(props.detect, guide: props.guide, autoCapture: props.autoCapture)
    appliedFinder = now
  }

  private func stop() {
    stopping = false
    if !running { return }
    // What was seen last stays on the screen instead of a black hole.
    if ready, !still.visible { _ = still.take(analyzer.newest, place, blinking: false) }
    running = false
    ready = false
    open = false
    setup = nil
    session.run(nil)
    live.closed()
    codes.forget()
    showNothing()
    outline.unfreeze()
  }

  /// For the first time, with another set-up, or again after an interruption.
  private func opened(_ made: CameraSetup, _ facts: CameraFacts) {
    // (what an earlier set-up could do, on its way here when another one was wanted)
    if !running || made != setup { return }
    self.facts = facts
    open = true
    ready = false
    live.opened()
    applyLight()
    let ratio = ratio(at: zoomed)
    session.use { $0.zoom(ratio) }
    updatePlace()
    waitForPicture()
  }

  private func waitForPicture() {
    let box = Box()
    box.stage = self
    analyzer.whenNextPicture { DispatchQueue.main.async { box.stage?.pictureCame() } }
  }

  private func pictureCame() {
    if !running || !open || ready { return }
    ready = true
    still.leave()
    tick()
    updatePlace()
    let photo = upright(facts.photo.cgSize, live.rotation)
    CameraStats.shared.set("photoWidth", photo.width)
    CameraStats.shared.set("photoHeight", photo.height)
    if let frame = analyzer.newest {
      CameraStats.shared.set("frameWidth", Double(CVPixelBufferGetWidth(frame)))
      CameraStats.shared.set("frameHeight", Double(CVPixelBufferGetHeight(frame)))
    }
    CameraStats.shared.set("zeroShutterLag", facts.zeroShutterLag ? 1 : 0)
    send(.onCameraReady, [
      "hasFlash": facts.hasFlash,
      "minZoom": 1.0,
      "maxZoom": facts.longest,
      "photoWidth": Double(photo.width),
      "photoHeight": Double(photo.height),
      "zeroShutterLag": facts.zeroShutterLag
    ])
  }

  private func failed(_ problem: CameraProblem) {
    if running, ready, !still.visible { _ = still.take(analyzer.newest, place, blinking: false) }
    open = false
    ready = false
    showNothing()
    send(.onMountError, ["code": problem.code.rawValue, "message": problem.message])
  }

  // Place -----------------------------------------------------------------------------------------

  func layout(_ size: CGSize) {
    if layer.bounds.size == size { return }
    quietly {
      let bounds = CGRect(origin: .zero, size: size)
      layer.frame = bounds
      for part in [live.layer, still.layer, outline.layer] { part.frame = bounds }
      still.layout(bounds)
    }
    updatePlace()
  }

  /// The app was turned (iPad).
  func turned(_ interface: UIInterfaceOrientation) { live.turned(interface) }

  /// How the camera's picture lies in the view.
  private func updatePlace() {
    analyzer.rotation = live.rotation
    let size = layer.bounds.size
    if !open || size.width < 1 || size.height < 1 { return }
    let now = live.place ?? filling(size, native: facts.native.cgSize, rotation: live.rotation, mirrored: facts.mirrored)
    place = now
    if still.visible, !still.busy { quietly { still.move(now) } }
    let area = CGRect(x: 0, y: 0, width: 1, height: 1).applying(now)
    if abs(area.minX - toldArea.minX) + abs(area.minY - toldArea.minY) + abs(area.maxX - toldArea.maxX) + abs(area.maxY - toldArea.maxY) < 0.5 { return }
    toldArea = area
    send(.onPreviewLayout, ["x": Double(area.minX), "y": Double(area.minY), "width": Double(area.width), "height": Double(area.height)])
  }

  /// Layers move at once here, not with the system's animations.
  private func quietly(_ work: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    work()
    CATransaction.commit()
  }

  // The outline -----------------------------------------------------------------------------------

  /// Draws at the rate of the display, as long as there is something to draw.
  private func tick() {
    if link != nil { return }
    let link = CADisplayLink(target: Beat(self), selector: #selector(Beat.beat))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  /// A display link holds on to its target: this one lets the stage go.
  private final class Beat: NSObject {
    @MainActor private weak var stage: CameraStage?
    @MainActor init(_ stage: CameraStage) { self.stage = stage }
    @MainActor @objc func beat(_ link: CADisplayLink) { stage == nil ? link.invalidate() : stage?.draw(link.targetTimestamp) }
  }

  /// What the screen shows at `moment`.
  func draw(_ moment: Double) {
    var seen: (points: [CGPoint], opacity: Double)?
    if !outline.frozen, let place, let now = finder.outline(at: clock.picture(at: moment)) {
      let map = uprightToNative(analyzer.rotation).concatenating(place)
      seen = (now.corners.map { $0.applying(map) }, now.opacity)
    }
    quietly {
      outline.draw(seen, at: moment)
      still.draw(at: moment)
    }
    if onScreen, outline.busy || still.busy || toldQuad?.corners != nil { return }
    link?.invalidate()
    link = nil
  }

  /// One result of the finder.
  private func look(_ seen: Detection) {
    // (the last results of a camera that is gone come in behind the error)
    if !running || !open || props.detect == .none { return }
    history.add(seen)
    outline.ready = seen.hint == .ready
    outline.progress = seen.progress
    if seen.visible { tick() }
    let view = corners(seen)
    tellQuad(seen, view)
    if seen.fire { send(.onAutoCapture, quadEvent(seen, view, progress: 1)) }
  }

  /// Corners as fractions of the view.
  private func corners(_ seen: Detection) -> [Double]? {
    let size = layer.bounds.size
    guard seen.visible, let place, size.width >= 1, size.height >= 1 else { return nil }
    let map = uprightToNative(seen.rotation).concatenating(place).concatenating(CGAffineTransform(scaleX: 1 / size.width, y: 1 / size.height))
    return flat(FsCamera.outline(seen.corners, through: map))
  }

  /// What JavaScript was told last, to stay quiet while nothing changes.
  private struct Told {
    var corners: [Double]?
    var confidence, stability, progress: Double
    var hint: Hint

    func differs(_ o: Told) -> Bool {
      if hint != o.hint || (corners == nil) != (o.corners == nil) { return true }
      if abs(progress - o.progress) > 0.02 || (progress == 0) != (o.progress == 0) { return true }
      if abs(stability - o.stability) > 0.08 || abs(confidence - o.confidence) > 0.08 { return true }
      return zip(corners ?? [], o.corners ?? []).contains { abs($0 - $1) > 0.003 }
    }
  }

  private func tellQuad(_ seen: Detection, _ view: [Double]?) {
    let now = CACurrentMediaTime()
    if now - toldAt < CameraStage.quadsEvery { return } // (the next frame is here in a moment)
    let next = Told(corners: view, confidence: seen.confidence, stability: seen.stability, progress: seen.progress, hint: seen.hint)
    if let toldQuad, !toldQuad.differs(next) { return }
    toldQuad = next
    toldAt = now
    send(.onQuad, quadEvent(seen, view, progress: seen.progress))
  }

  private func quadEvent(_ seen: Detection, _ view: [Double]?, progress: Double) -> [String: Any] {
    [
      "view": view ?? NSNull(),
      "image": view == nil ? NSNull() : flat(seen.corners),
      "confidence": view == nil ? 0 : seen.confidence,
      "stability": seen.stability,
      "progress": progress,
      "hint": seen.hint.rawValue
    ]
  }

  /// The camera stopped or the finder is off: no outline, and JavaScript knows.
  private func showNothing() {
    finder.reset()
    outline.ready = false
    outline.progress = 0
    let before = toldQuad
    toldQuad = nil
    guard let before, before.corners != nil || before.hint != .searching else { return }
    send(.onQuad, ["view": NSNull(), "image": NSNull(), "confidence": 0.0, "stability": 0.0, "progress": 0.0, "hint": Hint.searching.rawValue])
  }

  private func tellCodes(_ seen: [ReadCode]) {
    let size = layer.bounds.size
    let toView = size.width >= 1 && size.height >= 1 ? place?.concatenating(CGAffineTransform(scaleX: 1 / size.width, y: 1 / size.height)) : nil
    let codes = seen.map { code -> [String: Any] in
      // (the corners start at the code's own top left, however it lies)
      let view = toView.map { m in flat(code.corners.map { $0.applying(m) }) }
      return ["type": code.type, "text": code.text, "view": view ?? NSNull()]
    }
    send(.onBarcodes, ["codes": codes])
  }

  // Light, zoom, focus ----------------------------------------------------------------------------

  private func applyLight() {
    let torch = props.flash == "torch"
    session.use { $0.light(torch: torch) }
  }

  /// "auto" is only armed while the camera reports too little light: with the flash armed it cannot give the
  /// picture that the user saw (zero shutter lag).
  private var flash: AVCaptureDevice.FlashMode {
    switch props.flash {
    case "on": return .on
    case "auto": return analyzer.signals().lowLight ? .auto : .off
    default: return .off
    }
  }

  /// Even in how much of the scene is seen (1 / ratio), like expo-camera.
  private func ratio(at zoom: Double) -> Double { 1 / (1 + (1 / facts.longest - 1) * min(max(zoom, 0), 1)) }

  private func zoom(at ratio: Double) -> Double { facts.longest > 1 ? min(max((1 - 1 / ratio) / (1 - 1 / facts.longest), 0), 1) : 0 }

  private func followZoom() {
    if props.zoom == appliedZoom || !props.zoom.isFinite { return }
    appliedZoom = props.zoom
    // A screen that follows `onZoom` sends back what it heard, a little late: during a pinch that would
    // pull the zoom back again and again.
    let now = CACurrentMediaTime()
    if toldZooms.contains(where: { abs($0.zoom - props.zoom) < 1e-4 && now - $0.at < CameraStage.echo }) { return }
    zoomed = min(max(props.zoom, 0), 1)
    let ratio = ratio(at: zoomed)
    session.use { $0.zoom(ratio) }
  }

  /// `factor`: how much further apart the fingers are since the last call. `ended`: they are gone.
  func pinched(_ factor: Double, ended: Bool) {
    if !ready || !props.pinchToZoom || !factor.isFinite { return }
    let ratio = min(max(ratio(at: zoomed) * factor, 1), facts.longest)
    zoomed = zoom(at: ratio)
    session.use { $0.zoom(ratio) }
    let now = CACurrentMediaTime()
    if !ended, now - (toldZooms.last?.at ?? 0) < CameraStage.zoomsEvery { return }
    toldZooms.append((zoomed, now))
    if toldZooms.count > 40 { toldZooms.removeFirst() }
    send(.onZoom, ["zoom": zoomed, "ratio": ratio])
  }

  func tapped(_ point: CGPoint) { if props.tapToFocus { focus(point) } }

  /// Fractions of the view, from JavaScript.
  func focus(x: Double, y: Double) {
    if x.isFinite, y.isFinite { focus(CGPoint(x: x * layer.bounds.width, y: y * layer.bounds.height)) }
  }

  private func focus(_ point: CGPoint) {
    guard ready, let place else { return }
    outline.focus(at: point)
    tick()
    let native = point.applying(place.inverted())
    let box = Box()
    box.stage = self
    session.use { camera in
      camera.focus(CGPoint(x: min(max(native.x, 0), 1), y: min(max(native.y, 0), 1))) { found in DispatchQueue.main.async { box.stage?.outline.focused(found) } }
    }
  }

  // Photos ----------------------------------------------------------------------------------------

  /// `done` gets what JavaScript gets, or an error and its code.
  func takePicture(quality: Double, shutterSound: Bool, done: @escaping @MainActor @Sendable (Result<[String: Any], PhotoFailure>) -> Void) {
    if !running || !ready { return done(.failure(PhotoFailure(code: "ERR_CAMERA_NOT_READY", message: "The camera is not running"))) }
    let pressed = CACurrentMediaTime()
    let shown = clock.picture(at: pressed)
    let (file, rotation) = (PhotoFile.fresh(), live.photoRotation)
    let order = PhotoOrder(file: file, quality: quality, best: props.best, flash: flash, silent: !shutterSound, rotation: rotation)
    photosUnderway += 1
    // The page just photographed must not start the next countdown.
    finder.shotTaken()
    let box = Box()
    box.stage = self
    let answer: @Sendable (Result<PhotoTaken, Error>) -> Void = { result in
      let saved = CACurrentMediaTime()
      DispatchQueue.main.async {
        guard let stage = box.stage else {
          // The view is gone, and with it whoever would delete the file.
          try? FileManager.default.removeItem(at: file)
          return done(.failure(PhotoFailure(code: "ERR_CAPTURE_FAILED", message: "The camera is gone")))
        }
        stage.photoCame(result.map { ($0, file) }, rotation, pressed: pressed, shown: shown, saved: saved, done)
      }
    }
    session.use({ camera in
      camera.take(order, started: { CameraStats.shared.set("shutterStartMs", (CACurrentMediaTime() - pressed) * 1000) }, done: answer)
    }, otherwise: { answer(.failure(PhotoError("The camera is not running"))) })

    // The camera is at work by now.
    if props.animateShutter, still.take(analyzer.newest, place, blinking: true) {
      outline.freeze()
      tick()
    }
    CameraStats.shared.set("shutterFreezeMs", (CACurrentMediaTime() - pressed) * 1000)
  }

  private func photoCame(_ result: Result<(PhotoTaken, URL), Error>, _ rotation: Int, pressed: Double, shown: Double, saved: Double, _ done: @MainActor (Result<[String: Any], PhotoFailure>) -> Void) {
    photosUnderway -= 1
    if outline.frozen || still.visible { later(max(0, pressed + CameraStage.freeze - CACurrentMediaTime())) { $0.thaw() } }
    let quad = (try? result.get()).flatMap { history.at($0.0.exposed ?? shown) }
    if stopping, photosUnderway == 0 { stop() }
    switch result {
    case .failure(let error): done(.failure(PhotoFailure(code: "ERR_CAPTURE_FAILED", message: error.localizedDescription)))
    case .success(let (photo, file)):
      CameraStats.shared.set("shutterFileMs", (saved - pressed) * 1000)
      if let exposed = photo.exposed { CameraStats.shared.set("shutterLagMs", (exposed - shown) * 1000) }
      let corners = quad.map { q -> [Double] in
        flat(FsCamera.outline(q.corners, through: uprightToNative(q.rotation).concatenating(filling(photo.size.cgSize, native: facts.native.cgSize, rotation: rotation))))
      }
      done(.success([
        "uri": file.absoluteString,
        "width": photo.size.width,
        "height": photo.size.height,
        "quad": corners ?? NSNull(),
        "confidence": quad?.confidence ?? 0
      ]))
    }
  }

  /// Back to the live picture after a photo.
  private func thaw() {
    if photosUnderway > 0 { return }
    outline.unfreeze()
    if ready { still.leave() }
    tick()
  }

  private func later(_ seconds: Double, _ work: @escaping @MainActor (CameraStage) -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in if let self { work(self) } }
  }
}

/// An error with the code that JavaScript gets.
struct PhotoFailure: Error {
  var code: String
  var message: String
}
