@preconcurrency import AVFoundation
@preconcurrency import CoreMotion
import UIKit

/// The live picture on the screen. Main thread only.
@MainActor protocol LivePicture: AnyObject {
  var layer: CALayer { get }
  /// How far the camera's picture has to be turned clockwise to be upright: as the app is turned.
  var rotation: Int { get }
  /// The same for a photo, as the phone is held; the app may stay upright then.
  var photoRotation: Int { get }
  /// The camera runs, maybe another one than before.
  func opened()
  func closed()
  /// The app was turned.
  func turned(_ interface: UIInterfaceOrientation)
  /// Fractions of the camera's picture → points of `layer`, nil when the system does not say.
  var place: CGAffineTransform? { get }
  /// `rotation` has changed.
  var onTurn: () -> Void { get set }
}

/// AVFoundation's preview, and which way is up.
@MainActor final class CapturePreview: LivePicture {
  var onTurn: () -> Void = {}
  private(set) var rotation = 90
  private let preview: AVCaptureVideoPreviewLayer
  private let hardware: CaptureHardware
  private var interface = UIInterfaceOrientation.portrait
  /// iOS 17 and later: an `AVCaptureDevice.RotationCoordinator` and what watches it.
  private var coordinator: AnyObject?
  private var watching: NSKeyValueObservation?
  /// iOS 16.
  private var motion: CMMotionManager?
  private var heldRotation = 90

  init(_ hardware: CaptureHardware) {
    self.hardware = hardware
    preview = AVCaptureVideoPreviewLayer(session: hardware.session)
    preview.videoGravity = .resizeAspectFill
  }

  var layer: CALayer { preview }

  var photoRotation: Int {
    if #available(iOS 17.0, *), let coordinator = coordinator as? AVCaptureDevice.RotationCoordinator { return Int(coordinator.videoRotationAngleForHorizonLevelCapture) }
    return heldRotation
  }

  func opened() {
    guard let camera = hardware.camera else { return }
    let front = camera.position == .front
    if #available(iOS 17.0, *) {
      if (coordinator as? AVCaptureDevice.RotationCoordinator)?.device !== camera {
        let made = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: preview)
        coordinator = made
        watching = made.observe(\.videoRotationAngleForHorizonLevelPreview) { [weak self] _, _ in
          guard let self else { return }
          DispatchQueue.main.async { self.turn() }
        }
      }
    } else {
      if motion == nil {
        motion = CMMotionManager()
        motion?.accelerometerUpdateInterval = 0.2
      }
      motion?.startAccelerometerUpdates(to: .main) { [weak self] data, _ in
        guard let g = data?.acceleration, let held = Posture.rotation(x: g.x, y: g.y, front: front) else { return }
        MainActor.assumeIsolated { self?.heldRotation = held }
      }
    }
    turn()
  }

  func closed() { motion?.stopAccelerometerUpdates() }

  func turned(_ interface: UIInterfaceOrientation) {
    self.interface = interface
    turn()
  }

  private func turn() {
    guard let camera = hardware.camera else { return }
    let before = rotation
    if #available(iOS 17.0, *), let coordinator = coordinator as? AVCaptureDevice.RotationCoordinator {
      rotation = Int(coordinator.videoRotationAngleForHorizonLevelPreview)
    } else {
      rotation = Posture.rotation(interface, front: camera.position == .front)
    }
    if let connection = preview.connection { CaptureHardware.turn(connection, rotation) }
    if rotation != before { onTurn() }
  }

  var place: CGAffineTransform? {
    guard let connection = preview.connection, connection.isActive else { return nil }
    return matrix(preview.layerPointConverted(fromCaptureDevicePoint:))
  }
}
