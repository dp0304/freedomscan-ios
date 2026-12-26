import CoreVideo
import QuartzCore
import UIKit
import VideoToolbox

/// The last camera picture as a still, over the live one: at once when a photo is taken, and while the
/// camera is off. It fades away when the live picture is back.
@MainActor final class Still {
  /// Seconds to fade into the live picture.
  private static let fade = 0.12

  let layer = CALayer()
  private let picture = CALayer()
  private let shutter = CALayer()
  private var shown = 0.0, blink = 0.0, last = 0.0
  private var leaving = false

  init() {
    // One point in size and scaled by the matrix that places the camera's picture.
    picture.bounds = CGRect(x: 0, y: 0, width: 1, height: 1)
    picture.anchorPoint = .zero
    picture.contentsGravity = .resize
    shutter.backgroundColor = UIColor.black.cgColor
    layer.addSublayer(picture)
    layer.addSublayer(shutter)
    layer.isHidden = true
  }

  var visible: Bool { shown > 0 }
  var busy: Bool { leaving || blink > 0.01 }

  func layout(_ bounds: CGRect) { shutter.frame = bounds }

  /// Shows this frame. False when there is none.
  func take(_ frame: CVPixelBuffer?, _ place: CGAffineTransform?, blinking: Bool) -> Bool {
    guard let frame, let place else { return false }
    var image: CGImage?
    guard VTCreateCGImageFromCVPixelBuffer(frame, options: nil, imageOut: &image) == noErr, let image else { return false }
    picture.contents = image
    picture.setAffineTransform(place)
    shown = 1
    leaving = false
    blink = blinking ? 1 : 0
    last = 0
    show()
    return true
  }

  func move(_ place: CGAffineTransform) { picture.setAffineTransform(place) }

  /// Give way to the live picture.
  func leave() {
    if !visible || leaving { return }
    leaving = true
    last = 0
  }

  func draw(at now: Double) {
    if !visible { return }
    let dt = last == 0 ? 0 : min(max(now - last, 0), 0.1)
    last = now
    if leaving { shown = max(shown - dt / Still.fade, 0) }
    blink = blink > 0.01 && shown > 0 ? blink * exp(-dt / 0.055) : 0
    if shown == 0 {
      leaving = false
      picture.contents = nil
    }
    show()
  }

  private func show() {
    layer.isHidden = shown == 0
    layer.opacity = Float(shown)
    shutter.opacity = Float(0.55 * blink)
  }
}
