import CoreGraphics
import UIKit

func geometryChecks() {
  let rotations = [0, 90, 180, 270]

  Checks.group("places: a point of the scene is found in the frame, in the view and in the photo") {
    let scene = Scene()
    let marks = Scene.marks.map(\.name)
    for rotation in rotations {
      // The scene is upright after `rotation`; the sensor sees it turned back.
      let native = Pixels(scene.native(rotation, width: 720))
      let size = CGSize(width: native.width, height: native.height)
      let toNative = uprightToNative(rotation)
      for (i, corner) in scene.corners.enumerated() {
        let p = corner.applying(toNative)
        same(native.mark(near: CGPoint(x: p.x * size.width, y: p.y * size.height)), marks[i], "the frame at \(rotation)°, corner \(i)")
      }
      same(upright(size, rotation).width < upright(size, rotation).height, true, "the scene is upright at \(rotation)°")
      // A view (or a 16:9 photo) that shows a part of the picture, cut out of it by hand.
      for (target, mirrored) in [(CGSize(width: 390, height: 520), false), (CGSize(width: 390, height: 700), false), (CGSize(width: 700, height: 420), false), (CGSize(width: 390, height: 600), true)] {
        let upright = Pixels(turned(native.image, rotation))
        let scale = max(target.width / CGFloat(upright.width), target.height / CGFloat(upright.height))
        let (left, top) = ((target.width - CGFloat(upright.width) * scale) / 2, (target.height - CGFloat(upright.height) * scale) / 2)
        var view = Pixels(width: Int(target.width), height: Int(target.height))
        for y in 0..<view.height {
          for x in 0..<view.width {
            let sx = mirrored ? view.width - 1 - x : x
            view[x, y] = upright[min(upright.width - 1, Int((CGFloat(sx) - left) / scale)), min(upright.height - 1, Int((CGFloat(y) - top) / scale))]
          }
        }
        let place = filling(target, native: size, rotation: rotation, mirrored: mirrored)
        for (i, corner) in scene.corners.enumerated() {
          let p = corner.applying(toNative).applying(place)
          if !CGRect(origin: .zero, size: target).insetBy(dx: 12, dy: 12).contains(p) { continue }
          same(view.mark(near: p), marks[i], "a view of \(target) at \(rotation)°\(mirrored ? ", mirrored" : ""), corner \(i)")
        }
        // Three points are enough to get the same matrix back from a function of the system.
        let again = matrix { $0.applying(place) }
        check(again.map { away(CGPoint(x: 0.3, y: 0.8).applying($0), CGPoint(x: 0.3, y: 0.8).applying(place)) < 1e-6 } ?? false, "the matrix of three points at \(rotation)°")
      }
    }
    check(matrix { _ in .zero } == nil, "a preview without a picture has no matrix")
    check(matrix { _ in CGPoint(x: CGFloat.nan, y: 0) } == nil, "nor one that gives no numbers")
  }

  Checks.group("outlines start at the top left of the picture they are shown in, clockwise") {
    let page = [CGPoint(x: 0.2, y: 0.1), CGPoint(x: 0.7, y: 0.15), CGPoint(x: 0.75, y: 0.8), CGPoint(x: 0.15, y: 0.85)]
    for rotation in rotations {
      for mirrored in [false, true] {
        let m = filling(CGSize(width: 300, height: 400), native: CGSize(width: 4, height: 3), rotation: rotation, mirrored: mirrored)
        let seen = outline(page, through: uprightToNative(90).concatenating(m))
        same(Set(seen.map { "\(Int($0.x)),\(Int($0.y))" }).count, 4, "four corners")
        let first = seen.indices.min { seen[$0].x + seen[$0].y < seen[$1].x + seen[$1].y }
        same(first, 0, "the first corner at \(rotation)°\(mirrored ? ", mirrored" : "")")
        let area = (0..<4).reduce(0) { $0 + seen[$1].x * seen[($1 + 1) % 4].y - seen[($1 + 1) % 4].x * seen[$1].y }
        check(area > 0, "clockwise at \(rotation)°\(mirrored ? ", mirrored" : "")")
      }
    }
    same(outline(page, through: .identity), page, "nothing changes in the picture itself")
  }

  Checks.group("a photo gets the outline of its moment") {
    func seen(_ time: Double, _ x: Double, visible: Bool = true) -> Detection {
      Detection(time: time, visible: visible, corners: [CGPoint(x: x, y: 0.1), CGPoint(x: x + 0.5, y: 0.1), CGPoint(x: x + 0.5, y: 0.9), CGPoint(x: x, y: 0.9)], confidence: 0.9, stability: 1, progress: 0, hint: .ready, fire: false, luma: 0, sharpness: 0, rotation: 90)
    }
    var history = QuadHistory()
    check(history.at(10) == nil, "nothing seen yet")
    for i in 0..<200 { history.add(seen(10 + Double(i) / 30, 0.1 + Double(i) * 0.002)) }
    // Frame 150 is at 15.0 and x = 0.4.
    check(abs((history.at(15)?.corners[0].x ?? 0) - 0.4) < 1e-6, "at a frame")
    check(abs((history.at(15 + 0.5 / 30)?.corners[0].x ?? 0) - 0.401) < 1e-6, "between two frames")
    check(abs((history.at(20)?.time ?? 0) - 0) < 1e-6, "too long after the last one")
    check(history.at(10.1) == nil, "older than what is kept")
    history.add(seen(17, 0.1, visible: false))
    check(history.at(17.01) == nil, "the page was gone")
    history.clear()
    history.add(seen(1, 0.1))
    history.add(seen(1.033, 0.4))
    check(abs((history.at(1.01)?.corners[0].x ?? 0) - 0.1) < 1e-6, "no blend of two different outlines")
    history.add(seen(3, 0.4))
    check(abs((history.at(2.9)?.corners[0].x ?? 0) - 0.4) < 1e-6 && history.at(2) == nil, "a gap is no way from one to the other")
  }

  Checks.group("the clock knows which picture is on the screen") {
    // A camera at 30 pictures a second that takes 45 to 60 ms to deliver, a display at 60.
    var random = SystemRandomNumberGenerator()
    for (rate, usual) in [(30.0, 0.05), (24.0, 0.07), (60.0, 0.03)] {
      let clock = PictureClock()
      var arrivals: [(time: Double, at: Double)] = []
      for i in 0..<600 where i % 97 != 50 { // (now and then one is lost)
        let time = 100 + Double(i) / rate
        arrivals.append((time, time + usual + Double.random(in: 0...0.006, using: &random)))
      }
      var next = 0
      var wrong = 0, frames = 0
      var moment = 101.0
      while moment < arrivals.last!.at {
        while next < arrivals.count, arrivals[next].at <= moment - 1 / 120.0 {
          clock.arrived(arrivals[next].time, now: arrivals[next].at)
          next += 1
        }
        // The next refresh shows the newest picture that was there a moment before it.
        let shown = arrivals.last { $0.at <= moment - 0.004 }!.time
        let told = clock.picture(at: moment)
        frames += 1
        if abs(told - shown) > 0.5 / rate { wrong += 1 }
        moment += 1 / 60.0
      }
      check(Double(wrong) / Double(frames) < 0.12, "\(wrong) of \(frames) display frames got another picture at \(rate) a second")
    }
    let clock = PictureClock()
    check(abs(clock.picture(at: 50) - 49.94) < 0.001, "before the first picture")
    clock.arrived(10, now: 10.05)
    clock.restart()
    check(clock.picture(at: 50) > 49, "a new start forgets")
  }

  Checks.group("how the phone is held") {
    func angle(_ degrees: Double, _ front: Bool = false, flat: Double = 1) -> Int? {
      // `degrees`: turned clockwise as its owner sees it. Gravity then points to the other side.
      Posture.rotation(x: sin(degrees * .pi / 180) * flat, y: -cos(degrees * .pi / 180) * flat, front: front)
    }
    same([0, 90, 180, 270].map { angle($0) }, [90, 180, 270, 0], "the back camera")
    same([0, 90, 180, 270].map { angle($0, true) }, [90, 0, 270, 180], "the front camera")
    same([-25, 25, 65, 115].map { angle($0) }, [90, 90, 180, 180], "not quite straight")
    same([45, 135, 40, 220].map { angle($0) }, [nil, nil, nil, nil], "a diagonal says nothing")
    same(angle(90, flat: 0.3), nil, "lying flat says nothing")
    // One turn of the app and the same turn of the phone are one angle, and what iOS 16 calls it.
    for front in [false, true] {
      same(Posture.rotation(.landscapeRight, front: front), angle(270, front), "home button on the right")
      same(Posture.rotation(.landscapeLeft, front: front), angle(90, front), "home button on the left")
      same(Posture.rotation(.portrait, front: front), 90, "upright")
      same(Posture.rotation(.portraitUpsideDown, front: front), 270, "upside down")
      same(Posture.orientation(Posture.rotation(.landscapeRight, front: front), front: front), .landscapeRight, "landscape right stays that")
      same(Posture.orientation(Posture.rotation(.landscapeLeft, front: front), front: front), .landscapeLeft, "landscape left stays that")
      same(Posture.orientation(90, front: front), .portrait, "portrait stays that")
    }
  }

  Checks.group("formats and sizes of photos") {
    let s = { (w: Int, h: Int) in PixelSize(width: w, height: h) }
    // Like an iPhone with 48 megapixels: 4:3 and 16:9, for photos and for slow motion.
    let phone = [
      FormatFacts(video: s(1280, 720), photos: [s(1280, 720)], rate: 240, forPhotos: false),
      FormatFacts(video: s(1920, 1080), photos: [s(1920, 1080), s(4032, 2268)], rate: 60, forPhotos: true),
      FormatFacts(video: s(1920, 1080), photos: [s(1920, 1080)], rate: 240, forPhotos: false),
      FormatFacts(video: s(1920, 1440), photos: [s(1920, 1440), s(4032, 3024)], rate: 60, forPhotos: true),
      FormatFacts(video: s(3840, 2160), photos: [s(3840, 2160), s(4032, 2268)], rate: 60, forPhotos: true),
      FormatFacts(video: s(4032, 3024), photos: [s(4032, 3024), s(5712, 4284), s(8064, 6048)], rate: 30, forPhotos: true)
    ]
    same(FormatChoice.format(phone, wide: false), nil, "4:3 is the system's photo preset")
    same(FormatChoice.format(phone, wide: true), 1, "16:9 with large photos and a small moving picture")
    same(FormatChoice.format([phone[3], phone[5]], wide: true), nil, "no 16:9 at all")
    same(FormatChoice.photo(phone[5].photos, wide: false, best: false), s(4032, 3024), "12 megapixels are enough")
    same(FormatChoice.photo(phone[5].photos, wide: false, best: true), s(8064, 6048), "the best")
    same(FormatChoice.photo(phone[1].photos, wide: true, best: false), s(4032, 2268), "16:9")
    same(FormatChoice.photo([s(1920, 1080), s(3264, 2448)], wide: false, best: false), s(3264, 2448), "an older phone")
    same(FormatChoice.photo([s(1280, 960)], wide: true, best: false), s(1280, 960), "another shape rather than none")
    same(FormatChoice.photo([], wide: false, best: true), nil, "no sizes")
  }
}
