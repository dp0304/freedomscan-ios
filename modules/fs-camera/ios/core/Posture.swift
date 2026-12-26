import AVFoundation
import UIKit

/// How the phone is held or the app is turned, as the angle by which the camera's picture has to be turned
/// clockwise. For iOS 16; later the system says it (`AVCaptureDevice.RotationCoordinator`), and also knows
/// the iPads that have their front camera on the long side.
enum Posture {
  /// From gravity in the phone's own axes (x to the right, y up). Only near the four upright positions, so
  /// it does not flip on a diagonal. Lying flat over a page it says nothing: the last answer stays.
  static func rotation(x: Double, y: Double, front: Bool) -> Int? {
    if hypot(x, y) < 0.5 { return nil }
    let degrees = atan2(x, -y) * 180 / .pi // 0 = upright, 90 = lying on its right side
    let quarter = (degrees / 90).rounded()
    if abs(degrees - quarter * 90) > 30 { return nil }
    switch (Int(quarter) + 4) % 4 {
    case 0: return 90
    case 1: return front ? 0 : 180
    case 2: return 270
    default: return front ? 180 : 0
    }
  }

  static func rotation(_ interface: UIInterfaceOrientation, front: Bool) -> Int {
    switch interface {
    case .portraitUpsideDown: return 270
    case .landscapeRight: return front ? 180 : 0
    case .landscapeLeft: return front ? 0 : 180
    default: return 90
    }
  }

  /// The angle as a connection takes it.
  static func orientation(_ rotation: Int, front: Bool) -> AVCaptureVideoOrientation {
    switch rotation {
    case 90: return .portrait
    case 270: return .portraitUpsideDown
    case 180: return front ? .landscapeRight : .landscapeLeft
    default: return front ? .landscapeLeft : .landscapeRight
    }
  }
}
