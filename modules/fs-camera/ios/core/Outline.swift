import QuartzCore
import UIKit

/// Drawn over the live picture: the page's outline (corner marks, thin edges, a soft fill; the marks grow
/// along the edges while the automatic shot counts down) and the ring where the user tapped. The look is
/// that of `OutlineView.kt`.
@MainActor final class Outline {
  /// The locked frame's colour in the design tokens (`camera.frameLocked`).
  static let usual = UIColor(red: 0xB2 / 255, green: 0xEE / 255, blue: 0x57 / 255, alpha: 1)

  let layer = CALayer()
  var accent = Outline.usual
  /// Well framed and steady: full colour.
  var ready = false
  /// Countdown to the shot, 0…1.
  var progress = 0.0
  /// Kept where it is, for a shot.
  private(set) var frozen = false

  private let fill = CAShapeLayer(), rim = CAShapeLayer(), line = CAShapeLayer(), marksRim = CAShapeLayer(), marks = CAShapeLayer()
  private let ring = FocusRing()
  private var points: [CGPoint] = []
  private var drawn = false
  private var strength = 0.0, grown = 0.0, flash = 0.0, last = 0.0

  init() {
    for (shape, filled) in [(fill, true), (rim, false), (line, false), (marksRim, false), (marks, false)] {
      if !filled { shape.fillColor = nil }
      shape.lineCap = .round
      shape.lineJoin = .round
      shape.isHidden = true
      layer.addSublayer(shape)
    }
    layer.addSublayer(ring.layer)
  }

  /// Something is on the screen or about to be: keep drawing.
  var busy: Bool { drawn || ring.active || flash > 0.01 }

  /// Keep the outline where it is now, lit up for a moment.
  func freeze() {
    if frozen { return }
    frozen = true
    if drawn { flash = 1 }
  }

  func unfreeze() { frozen = false }

  func focus(at point: CGPoint) { ring.start(point) }

  func focused(_ success: Bool) { ring.settle(success) }

  /// `seen`: the outline in points of the layer and how opaque it is; ignored while frozen.
  func draw(_ seen: (points: [CGPoint], opacity: Double)?, at now: Double) {
    let dt = last == 0 ? 0 : min(max(now - last, 0), 0.1)
    last = now
    ring.draw(at: now, accent)
    let opacity = frozen ? (drawn ? 1 : 0) : seen?.opacity ?? 0
    drawn = opacity > 0
    for shape in [fill, rim, line, marksRim, marks] { shape.isHidden = !drawn }
    if !drawn {
      (strength, grown, flash) = (0, 0, 0)
      return
    }
    if !frozen, let seen { points = seen.points }
    strength = ease(strength, ready || frozen ? 1 : 0, dt, 0.08)
    grown = ease(grown, frozen ? 1 : progress, dt, 0.045)
    flash = ease(flash, 0, dt, 0.11)
    paint(opacity)
  }

  private func paint(_ opacity: Double) {
    // Unsure or moving: paler and thinner. Ready: the full colour.
    let colour = accent.whiter(0.28 * (1 - strength))
    let sides = CGMutablePath()
    sides.addLines(between: points)
    sides.closeSubpath()
    let corners = CGMutablePath()
    for i in 0..<4 { mark(i, corners) }

    fill.path = sides
    fill.fillColor = colour.faded(opacity * (0.08 + 0.06 * strength + 0.3 * flash))
    // A dark rim under the lines keeps them visible on white paper and white desks.
    rim.stroke(sides, UIColor.black.faded(0.14 * opacity), 3.2)
    line.stroke(sides, colour.faded(opacity * (0.72 + 0.2 * strength)), 1.4 + 0.4 * strength)
    marksRim.stroke(corners, UIColor.black.faded(0.2 * opacity), 5.6 + 0.6 * strength)
    marks.stroke(corners, colour.whiter(0.55 * flash).faded(opacity), 3.6 + 0.6 * strength)
  }

  /// The mark around corner `i`: along both sides, rounded at the corner.
  private func mark(_ i: Int, _ path: CGMutablePath) {
    let (at, before, after) = (points[i], points[(i + 3) % 4], points[(i + 1) % 4])
    let (back, on) = (hypot(before.x - at.x, before.y - at.y), hypot(after.x - at.x, after.y - at.y))
    if back < 1 || on < 1 { return }
    func along(_ to: CGPoint, _ side: CGFloat, _ way: CGFloat) -> CGPoint { CGPoint(x: at.x + (to.x - at.x) * way / side, y: at.y + (to.y - at.y) * way / side) }
    let round = min(7, 0.3 * min(back, on))
    path.move(to: along(before, back, reach(back)))
    path.addLine(to: along(before, back, round))
    path.addQuadCurve(to: along(after, on, round), control: at)
    path.addLine(to: along(after, on, reach(on)))
  }

  /// How far a mark goes along a side: a short piece, up to the middle at the end of the countdown.
  private func reach(_ side: CGFloat) -> CGFloat {
    let rest = min(24, 0.24 * side)
    return rest + (0.5 * side - rest) * grown
  }
}

/// Where the user tapped: a ring that closes in, brightens when the focus is found, then fades.
@MainActor private final class FocusRing {
  private static let hold = 0.5, fade = 0.25, longest = 3.5

  let layer = CALayer()
  private(set) var active = false
  private let rim = CAShapeLayer(), circle = CAShapeLayer(), ticks = CAShapeLayer()
  private var at = CGPoint.zero
  /// Set by the next picture, so that everything runs on the clock of the display.
  private var started: Double?
  private var settled: Double?
  private var answer: Bool?

  init() {
    for shape in [rim, circle, ticks] {
      shape.fillColor = nil
      layer.addSublayer(shape)
    }
    layer.isHidden = true
  }

  func start(_ point: CGPoint) {
    at = point
    active = true
    (started, settled, answer) = (nil, nil, nil)
  }

  func settle(_ success: Bool) { if active, answer == nil { answer = success } }

  func draw(at now: Double, _ accent: UIColor) {
    if !active { return }
    if started == nil { started = now }
    if answer != nil, settled == nil { settled = now }
    let age = now - started!
    let since = settled.map { now - $0 } ?? 0
    if since > FocusRing.hold + FocusRing.fade || age > FocusRing.longest { active = false }
    layer.isHidden = !active
    if !active { return }
    let come = 1 - pow(1 - min(age / 0.22, 1), 3)
    let go = max(min(max((since - FocusRing.hold) / FocusRing.fade, 0), 1), min(max((age - FocusRing.longest + FocusRing.fade) / FocusRing.fade, 0), 1))
    let opacity = come * (1 - go)
    let radius = 34 + 18 * (1 - come)
    let round = CGPath(ellipseIn: CGRect(x: at.x - radius, y: at.y - radius, width: 2 * radius, height: 2 * radius), transform: nil)
    let colour = (answer == true ? accent : .white).faded(opacity)
    // (the dark rim is what one sees of it on white paper)
    rim.stroke(round, UIColor.black.faded(0.47 * opacity), 4.2)
    circle.stroke(round, colour, answer == true ? 2.2 : 1.6)
    // Four ticks inwards, as on a viewfinder.
    let inwards = CGMutablePath()
    for (dx, dy) in [(1.0, 0.0), (0, 1), (-1, 0), (0, -1)] {
      inwards.move(to: CGPoint(x: at.x + dx * (radius - 5), y: at.y + dy * (radius - 5)))
      inwards.addLine(to: CGPoint(x: at.x + dx * radius, y: at.y + dy * radius))
    }
    ticks.stroke(inwards, colour, 1.6)
  }
}

private func ease(_ from: Double, _ to: Double, _ dt: Double, _ time: Double) -> Double { to + (from - to) * exp(-dt / time) }

private extension CAShapeLayer {
  func stroke(_ path: CGPath, _ colour: CGColor, _ width: Double) {
    self.path = path
    strokeColor = colour
    lineWidth = width
  }
}

private extension UIColor {
  /// A part of the way to white.
  func whiter(_ part: Double) -> UIColor {
    var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    if part <= 0 || !getRed(&r, green: &g, blue: &b, alpha: &a) { return self }
    return UIColor(red: r + (1 - r) * part, green: g + (1 - g) * part, blue: b + (1 - b) * part, alpha: a)
  }

  func faded(_ part: Double) -> CGColor { withAlphaComponent(cgColor.alpha * min(max(part, 0), 1)).cgColor }
}
