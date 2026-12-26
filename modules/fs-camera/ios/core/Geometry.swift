import CoreGraphics

/*
 * Frames, preview and photo show the same picture, turned and cut differently. Corners travel through
 * the picture as the camera delivers it ("native"), as fractions 0…1 of it. AVFoundation calls such a
 * point a "device point".
 *
 *   upright fraction of a frame → native → view   (the outline)
 *                                        ↘ photo  (the hint for the crop)
 */

/// Upright fractions → fractions of the native picture, which has to be turned `rotation` degrees
/// clockwise to be upright.
func uprightToNative(_ rotation: Int) -> CGAffineTransform {
  switch ((rotation % 360) + 360) % 360 {
  case 90: return CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: 1)
  case 180: return CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: 1, ty: 1)
  case 270: return CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 1, ty: 0)
  default: return .identity
  }
}

/// Size of a native picture once it is upright.
func upright(_ native: CGSize, _ rotation: Int) -> CGSize { rotation % 180 == 0 ? native : CGSize(width: native.height, height: native.width) }

/// Native fractions → points of `target`, which the upright picture fills: in the middle, what sticks
/// out is cut off. That is how the preview lies in its view, and how a photo with another shape is cut
/// out of the picture.
func filling(_ target: CGSize, native: CGSize, rotation: Int, mirrored: Bool = false) -> CGAffineTransform {
  let size = upright(native, rotation)
  guard size.width > 0, size.height > 0 else { return .identity }
  let scale = max(target.width / size.width, target.height / size.height)
  let (w, h) = (size.width * scale, size.height * scale)
  return uprightToNative(rotation).inverted()
    .concatenating(mirrored ? CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: 1, ty: 0) : .identity)
    .concatenating(CGAffineTransform(a: w, b: 0, c: 0, d: h, tx: (target.width - w) / 2, ty: (target.height - h) / 2))
}

/// The matrix that does to all points what `map` does to three of them; nil when that is no picture.
func matrix(_ map: (CGPoint) -> CGPoint) -> CGAffineTransform? {
  let (o, x, y) = (map(.zero), map(CGPoint(x: 1, y: 0)), map(CGPoint(x: 0, y: 1)))
  let m = CGAffineTransform(a: x.x - o.x, b: x.y - o.y, c: y.x - o.x, d: y.y - o.y, tx: o.x, ty: o.y)
  let size = m.a * m.d - m.b * m.c
  return size.isFinite && abs(size) > 1 && o.x.isFinite && o.y.isFinite ? m : nil
}

private let frameCorners = [CGPoint(x: 0, y: 0), CGPoint(x: 1, y: 0), CGPoint(x: 1, y: 1), CGPoint(x: 0, y: 1)]

/// An outline in a picture that may be turned or mirrored against the frame it was found in (the phone is
/// held sideways, the app stays upright; the front camera): again clockwise from the top left as seen there.
func outline(_ corners: [CGPoint], through m: CGAffineTransform) -> [CGPoint] {
  let order = m.a * m.d - m.b * m.c < 0 ? [1, 0, 3, 2] : [0, 1, 2, 3]
  let frame = order.map { frameCorners[$0].applying(m) }
  let first = (0..<4).min { frame[$0].x + frame[$0].y < frame[$1].x + frame[$1].y }!
  return (0..<4).map { corners[order[(first + $0) % 4]].applying(m) }
}

/// The last seconds of outlines: a photo is matched with the outline at the moment of its exposure.
struct QuadHistory {
  private static let size = 90
  private var entries: [Detection] = []

  mutating func add(_ detection: Detection) {
    entries.append(detection)
    if entries.count > QuadHistory.size { entries.removeFirst(entries.count - QuadHistory.size) }
  }

  mutating func clear() { entries.removeAll(keepingCapacity: true) }

  /// The outline at `time`, between the two frames around it; nil when there was none.
  func at(_ time: Double) -> Detection? {
    let before = entries.last { $0.time <= time }
    let after = entries.first { $0.time > time }
    guard let a = before ?? after else { return nil }
    let b = after ?? a
    let nearest = abs(a.time - time) <= abs(b.time - time) ? a : b
    // Too far from any frame: the page may be elsewhere by now.
    if abs(nearest.time - time) > 0.5 || !nearest.visible { return nil }
    let span = b.time - a.time
    if span <= 0 || span > 0.5 || !a.visible || !b.visible { return nearest }
    // Another outline, or its corners were renamed because the page lies askew: nothing to blend.
    if zip(a.corners, b.corners).contains(where: { abs($0.x - $1.x) > 0.12 || abs($0.y - $1.y) > 0.12 }) { return nearest }
    let t = min(max((time - a.time) / span, 0), 1)
    var made = nearest
    made.time = time
    made.corners = zip(a.corners, b.corners).map { CGPoint(x: $0.x + ($1.x - $0.x) * t, y: $0.y + ($1.y - $0.y) * t) }
    return made
  }
}
