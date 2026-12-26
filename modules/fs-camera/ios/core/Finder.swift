import CoreGraphics
import CoreVideo
import Foundation

/// What to look for; the numbers are those of fs_scan.h.
enum Detect: Int32, Sendable {
  case page, card, none
}

/// The one thing to tell the user, in the order of fs_scan.h. The names go to JavaScript.
enum Hint: String, CaseIterable, Sendable {
  case searching = "searching"
  case tooDark = "too_dark"
  case moveBack = "move_back"
  case moveCloser = "move_closer"
  case tilt = "tilt"
  case holdStill = "hold_still"
  case ready = "ready"
}

/// What the camera itself knows about a frame.
struct Signals: Sendable, Equatable {
  /// Autofocus has settled.
  var focused = true
  /// There is not enough light.
  var lowLight = false
}

/// What the finder says about one camera frame.
struct Detection: Sendable {
  /// Exposure time in seconds.
  var time: Double
  var visible: Bool
  /// Fractions of the upright picture, clockwise from the top left.
  var corners: [CGPoint]
  var confidence: Double
  var stability: Double
  var progress: Double
  var hint: Hint
  /// The moment for the automatic shot.
  var fire: Bool
  var luma: Double
  var sharpness: Double
  /// How far the frame was turned to be upright.
  var rotation: Int
}

/// A camera session of the finder in C++. `process` belongs to the queue of the frames; everything else
/// may be called from any thread.
final class LiveFinder: @unchecked Sendable {
  private let live = fs_live_create()

  deinit { fs_live_destroy(live) }

  func setOptions(_ detect: Detect, guide: Double, autoCapture: Bool) {
    // The finder wants long side : short side.
    let aspect = guide > 0 && guide.isFinite ? Float(max(guide, 1 / guide)) : 0
    var options = fs_live_options(find: fs_options(detect: detect == .card ? 1 : 0, aspect: aspect, focal: 0), auto_capture: autoCapture && detect != .none ? 1 : 0, hold_seconds: 0)
    fs_live_set_options(live, &options)
  }

  func reset() { fs_live_reset(live) }

  func shotTaken() { fs_live_shot_taken(live) }

  /// The outline in the picture taken at `time`: corners as upright fractions, and how opaque it is.
  func outline(at time: Double) -> (corners: [CGPoint], opacity: Double)? {
    var c = [Float](repeating: 0, count: 8)
    let opacity = fs_live_outline(live, time, &c)
    return opacity > 0 ? (points(c), Double(opacity)) : nil
  }

  func process(_ frame: CVPixelBuffer, rotation: Int, time: Double, signals: Signals, torch: Bool) -> Detection? {
    var r = fs_live_result()
    let seen: Void? = withPlanes(frame) { image in
      var camera = fs_camera_state(focused: signals.focused ? 1 : 0, low_light: signals.lowLight ? 1 : 0, torch: torch ? 1 : 0)
      fs_live_process(live, &image, Int32(rotation), time, &camera, &r)
    }
    if seen == nil { return nil }
    let hint = Int(r.hint.rawValue)
    return Detection(
      time: time, visible: r.visible != 0, corners: points(r.quad), confidence: Double(r.quad.confidence), stability: Double(r.stability), progress: Double(r.progress),
      hint: Hint.allCases.indices ~= hint ? Hint.allCases[hint] : .searching, fire: r.fire != 0, luma: Double(r.luma), sharpness: Double(r.sharpness), rotation: rotation)
  }
}

private func points(_ c: [Float]) -> [CGPoint] { (0..<4).map { CGPoint(x: CGFloat(c[2 * $0]), y: CGFloat(c[2 * $0 + 1])) } }

func points(_ q: fs_quad) -> [CGPoint] {
  [CGPoint(x: CGFloat(q.x.0), y: CGFloat(q.y.0)), CGPoint(x: CGFloat(q.x.1), y: CGFloat(q.y.1)), CGPoint(x: CGFloat(q.x.2), y: CGFloat(q.y.2)), CGPoint(x: CGFloat(q.x.3), y: CGFloat(q.y.3))]
}

/// Gives `work` the brightness and colour planes of a camera frame where they lie; nil when it is no frame
/// that the finder knows.
func withPlanes<T>(_ frame: CVPixelBuffer, _ work: (inout fs_image) -> T) -> T? {
  let type = CVPixelBufferGetPixelFormatType(frame)
  guard type == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange || type == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange else { return nil }
  guard CVPixelBufferLockBaseAddress(frame, .readOnly) == kCVReturnSuccess else { return nil }
  defer { CVPixelBufferUnlockBaseAddress(frame, .readOnly) }
  let (width, height) = (CVPixelBufferGetWidth(frame), CVPixelBufferGetHeight(frame))
  guard width >= 64, height >= 64, let y = CVPixelBufferGetBaseAddressOfPlane(frame, 0), let uv = CVPixelBufferGetBaseAddressOfPlane(frame, 1) else { return nil }
  let (luma, chroma) = (y.assumingMemoryBound(to: UInt8.self), uv.assumingMemoryBound(to: UInt8.self))
  var image = fs_image(
    y: luma, u: chroma, v: chroma + 1, width: Int32(width), height: Int32(height),
    y_stride: Int32(CVPixelBufferGetBytesPerRowOfPlane(frame, 0)), uv_stride: Int32(CVPixelBufferGetBytesPerRowOfPlane(frame, 1)), uv_step: 2)
  return work(&image)
}
