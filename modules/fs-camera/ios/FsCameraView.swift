import ExpoModulesCore
import UIKit

/// The scanning camera on the screen: carries props, touches and events between React and `CameraStage`,
/// which does the work. React's children lie above the outline.
final class FsCameraView: ExpoView, UIGestureRecognizerDelegate {
  // Events: names and payloads are those of scan-camera.tsx.
  let onCameraReady = EventDispatcher()
  let onMountError = EventDispatcher()
  let onQuad = EventDispatcher()
  let onAutoCapture = EventDispatcher()
  let onBarcodes = EventDispatcher()
  let onZoom = EventDispatcher()
  let onPreviewLayout = EventDispatcher()

  let stage: CameraStage

  required init(appContext: AppContext? = nil) {
    stage = CameraStage { analyzer in
      let hardware = CaptureHardware(analyzer)
      return (hardware, CapturePreview(hardware))
    }
    super.init(appContext: appContext)
    clipsToBounds = true
    // A layer and no view: React counts the subviews. Above its background, below its children.
    stage.layer.zPosition = -1
    layer.insertSublayer(stage.layer, at: 0)
    stage.send = { [weak self] event, body in self?.send(event, body) }

    for touch in [UITapGestureRecognizer(target: self, action: #selector(tapped)), UIPinchGestureRecognizer(target: self, action: #selector(pinched))] {
      touch.cancelsTouchesInView = false
      touch.delegate = self
      addGestureRecognizer(touch)
    }
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(wentToBack), name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(self, selector: #selector(cameToFront), name: UIApplication.willEnterForegroundNotification, object: nil)
    // (also after a question of the system: the permission may have been granted)
    center.addObserver(self, selector: #selector(cameToFront), name: UIApplication.didBecomeActiveNotification, object: nil)
  }

  private func send(_ event: CameraEvent, _ body: [String: Any]) {
    switch event {
    case .onCameraReady: onCameraReady(body)
    case .onMountError: onMountError(body)
    case .onQuad: onQuad(body)
    case .onAutoCapture: onAutoCapture(body)
    case .onBarcodes: onBarcodes(body)
    case .onZoom: onZoom(body)
    case .onPreviewLayout: onPreviewLayout(body)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    follow()
    stage.appeared(window != nil)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    follow()
    stage.layout(bounds.size)
  }

  /// An iPad turns the app as well.
  private func follow() {
    if let interface = window?.windowScene?.interfaceOrientation, interface != .unknown { stage.turned(interface) }
  }

  @objc private func wentToBack() { stage.wentToBack() }

  @objc private func cameToFront() { stage.cameToFront() }

  // Touches of React's children are theirs.
  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool { touch.view === self }

  @objc private func tapped(_ touch: UITapGestureRecognizer) { stage.tapped(touch.location(in: self)) }

  @objc private func pinched(_ touch: UIPinchGestureRecognizer) {
    guard touch.state == .changed || touch.state == .ended else { return }
    stage.pinched(touch.scale, ended: touch.state == .ended)
    touch.scale = 1
  }
}
