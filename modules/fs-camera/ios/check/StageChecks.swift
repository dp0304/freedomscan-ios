import CoreGraphics
import Foundation
import ImageIO
import QuartzCore
import UIKit

private let shapes: [CameraEvent: Set<String>] = [
  .onCameraReady: ["hasFlash", "minZoom", "maxZoom", "photoWidth", "photoHeight", "zeroShutterLag"],
  .onQuad: ["view", "image", "confidence", "stability", "progress", "hint"]
]

@MainActor private func stage(_ name: String, _ work: @MainActor () throws -> Void) {
  Checks.group(name) { try MainActor.assumeIsolated { try work() } }
}

@MainActor func stageChecks(_ out: URL) {
  stage("a page in view: ready, outline, countdown, photo") {
    let rig = Rig()
    let scene = Scene()
    rig.show(scene)
    rig.stage.props.autoCapture = true
    rig.stage.props.accent = UIColor(red: 0.2, green: 0.9, blue: 0.5, alpha: 1)
    rig.stage.update()
    rig.pass(0.1)
    same(rig.camera.log(), [], "nothing runs before the view is on the screen")
    let start = CACurrentMediaTime()
    rig.stage.appeared(true)
    rig.ready()
    same(rig.camera.log().prefix(2), ["open back 0", "start"], "set up once and started")
    let facts = rig.last(.onCameraReady)!
    same(Set(facts.keys), shapes[.onCameraReady]!, "what JavaScript hears about the camera")
    same([facts["photoWidth"], facts["photoHeight"], facts["maxZoom"], facts["minZoom"]].map { $0 as? Double }, [3024, 4032, 8, 1], "the photo is upright")
    let area = rig.last(.onPreviewLayout)!.mapValues { $0 as! Double }
    same(area, ["x": 0, "y": 0, "width": 360, "height": 480], "the picture fills the view")

    rig.wait(5, "the automatic shot") { rig.count(.onAutoCapture) > 0 }
    let fired = CACurrentMediaTime() - start
    check(0.5...4 ~= fired, "the shot came after \(fired) s")
    let quads = rig.events.filter { $0.event == .onQuad }
    check(zip(quads, quads.dropFirst()).allSatisfy { $1.at - $0.at > 0.095 }, "at most ten a second")
    check(quads.contains { ($0.body["hint"] as? String) == "ready" }, "the page is well framed")
    let progress = quads.compactMap { $0.body["progress"] as? Double }.filter { $0 > 0 }
    check(progress.count > 2 && progress == progress.sorted(), "the countdown grows: \(progress)")
    let shot = rig.last(.onAutoCapture)!
    same(Set(shot.keys), shapes[.onQuad]!, "what JavaScript hears about the outline")
    same(shot["progress"] as? Double, 1, "the countdown is done")
    for (name, points) in [("view", quad(shot["view"])), ("image", quad(shot["image"]))] {
      guard let points else { check(false, "no corners in \(name)"); continue }
      check(zip(points, scene.corners).allSatisfy { away($0, $1) < 0.012 }, "\(name): \(text(points)) instead of \(text(scene.corners))")
    }

    let result = rig.photo(quality: 0.92)
    guard case .success(let photo)? = result else { return check(false, "\(String(describing: result))") }
    same(Set(photo.keys), ["uri", "width", "height", "quad", "confidence"], "what JavaScript gets for a photo")
    same([photo["width"] as? Int, photo["height"] as? Int], [1512, 2016], "the photo is upright")
    check((photo["confidence"] as? Double ?? 0) > 0.5, "confidence \(photo["confidence"] ?? "none")")
    let corners = quad(photo["quad"])!
    check(zip(corners, scene.corners).allSatisfy { away(CGPoint(x: $0.x / 1512, y: $0.y / 2016), $1) < 0.012 }, "corners in the photo: \(text(corners))")
    let uri = photo["uri"] as! String
    check(uri.hasPrefix("file:///") && uri.contains("/scan-camera/") && uri.hasSuffix(".jpg"), uri)
    try? FileManager.default.removeItem(at: URL(string: uri)!)
    check(rig.camera.log().contains("photo 90° off"), "the order for the photo")

    // Once per page.
    rig.forget()
    rig.pass(1.5)
    same(rig.count(.onAutoCapture), 0, "shots of the same page")
    rig.stage.appeared(false)
    rig.wait(2, "the end") { !rig.camera.now.running }
  }

  stage("the outline is drawn where the page is, and the still hides the shutter") {
    let rig = Rig(CGSize(width: 390, height: 640))
    let scene = Scene()
    rig.show(scene)
    rig.preview.layer.contents = scene.picture
    rig.preview.layer.contentsGravity = .resizeAspectFill
    rig.preview.layer.masksToBounds = true
    rig.stage.appeared(true)
    rig.ready()
    rig.wait(5, "a steady page") { (rig.last(.onQuad)?["hint"] as? String) == "ready" }
    let (screen, live) = (rig.stage.layer, rig.preview.layer)
    func picture(_ name: String) -> Pixels {
      let image = drawing(780, 1280) { g in
        g.scaleBy(x: 2, y: 2)
        screen.render(in: g)
      }
      save(image, out.appendingPathComponent("outline-\(name).png"), png: true)
      return Pixels(image)
    }
    // (the display link of a program without a window may sleep)
    var moment = CACurrentMediaTime() + 0.02
    @MainActor func frames(_ count: Int) {
      for _ in 0..<count {
        rig.stage.draw(moment)
        moment += 1 / 60.0
      }
    }
    frames(40)
    let steady = picture("steady")
    let plain = Pixels(drawing(780, 1280) { g in
      g.scaleBy(x: 2, y: 2)
      live.render(in: g)
    })
    /// How far the colour of a point moved.
    func change(_ p: CGPoint, _ seen: Pixels) -> Double {
      let (x, y) = (Int(p.x), Int(p.y))
      let (a, b) = (seen[x, y], plain[x, y])
      return [UInt32(0), 8, 16].map { abs(Double(a >> $0 & 255) - Double(b >> $0 & 255)) }.max()!
    }
    let view = quad(rig.last(.onQuad)!["view"])!.map { CGPoint(x: $0.x * 780, y: $0.y * 1280) }
    let inside = CGPoint(x: view.reduce(0) { $0 + $1.x } / 4, y: view.reduce(0) { $0 + $1.y } / 4)
    for (i, corner) in view.enumerated() {
      let next = view[(i + 1) % 4]
      let (near, middle) = (CGPoint(x: corner.x + (next.x - corner.x) * 0.1, y: corner.y + (next.y - corner.y) * 0.1), CGPoint(x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2))
      check(change(near, steady) > 60, "no mark at corner \(i)")
      check(change(middle, steady) > 30, "no line along side \(i)")
    }
    check(1...60 ~= change(inside, steady), "a soft fill: \(change(inside, steady))")
    check(change(CGPoint(x: 20, y: 1200), steady) == 0, "nothing beside the page")

    rig.stage.focus(x: 0.5, y: 0.5)
    frames(16)
    let ring = picture("focus")
    /// The ring is 34 points away from its middle.
    func ringed(_ seen: Pixels) -> Double { (-6...6).map { abs(change(CGPoint(x: 390 + 68 + $0, y: 640), seen) - change(CGPoint(x: 390 + 68 + $0, y: 640), steady)) }.max()! }
    check(ringed(ring) > 40, "no ring where the user tapped: \(ringed(ring))")
    rig.wait(2, "the focus") { rig.camera.log().contains { $0.hasPrefix("focus 0.50 0.50") } }
    rig.pass(0.4)
    frames(80)
    let after = ringed(picture("after"))
    check(after < 5, "the ring went away: \(after)")

    // A photo: at once the frame stands still under a short dark blink, and the live picture may change.
    rig.preview.layer.contents = Scene(page: false).picture
    var answered = false
    let box = Flag()
    rig.stage.takePicture(quality: 1, shutterSound: true) { _ in box.up = true }
    let blink = picture("blink")
    check(brightness(blink, inside) < 0.75 * brightness(plain, inside), "the blink is dark: \(brightness(blink, inside)) of \(brightness(plain, inside))")
    moment = CACurrentMediaTime()
    frames(16)
    let still = picture("still")
    check(brightness(still, inside) > 0.9 * brightness(plain, inside), "the still is as bright as the picture was")
    rig.wait(3, "the photo") {
      answered = box.up
      return answered
    }
    rig.pass(0.35)
    moment = CACurrentMediaTime()
    frames(30)
    check(brightness(picture("live"), CGPoint(x: 390, y: 640)) < 0.7 * brightness(plain, inside), "the live picture is back")

    // The camera goes off: what was seen last stays.
    rig.preview.layer.contents = scene.picture
    rig.stage.props.active = false
    rig.stage.update()
    rig.preview.layer.contents = nil
    frames(30)
    let off = picture("off")
    check(brightness(off, inside) > 0.9 * brightness(plain, inside), "the last picture stays while the camera is off")
    same(view.map { off.mark(near: $0) }, Scene.marks.map(\.name), "and it lies as the live one did")
    same(rig.preview.log.last, "closed", "the preview knows")
  }

  stage("the outline grows with the countdown and lights up for the shot") {
    let page = [CGPoint(x: 40, y: 40), CGPoint(x: 260, y: 40), CGPoint(x: 260, y: 360), CGPoint(x: 40, y: 360)]
    @MainActor func picture(_ name: String, _ outline: Outline) -> Pixels {
      let layer = outline.layer
      let image = drawing(300, 400) { g in
        g.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
        g.fill(CGRect(x: 0, y: 0, width: 300, height: 400))
        layer.render(in: g)
      }
      save(image, out.appendingPathComponent("outline-\(name).png"), png: true)
      return Pixels(image)
    }
    @MainActor func drawn(_ ready: Bool, _ progress: Double, opacity: Double = 1, freeze: Bool = false) -> Pixels {
      let outline = Outline()
      outline.layer.frame = CGRect(x: 0, y: 0, width: 300, height: 400)
      outline.ready = ready
      outline.progress = progress
      for i in 0..<60 { outline.draw((page, opacity), at: 10 + Double(i) / 60) }
      if freeze {
        outline.freeze()
        outline.draw(nil, at: 11)
        outline.draw(nil, at: 11.01)
      }
      return picture("\(ready ? "ready" : "unsure")-\(Int(progress * 100))-\(Int(opacity * 100))\(freeze ? "-frozen" : "")", outline)
    }
    /// The blue has 100 of 255 parts of red, the white paper all.
    func colour(_ p: Pixels, _ x: Int, _ y: Int) -> Int { 255 - Int(p[x, y] & 255) }
    /// How much of the way across a line is covered.
    func thick(_ p: Pixels, _ x: Int) -> Int { (30...50).reduce(0) { $0 + (colour(p, x, $1) > 120 ? 1 : 0) } }
    let (unsure, ready, half, full, faint, frozen) = (drawn(false, 0), drawn(true, 0), drawn(true, 0.5), drawn(true, 0.98), drawn(true, 0, opacity: 0.3), drawn(true, 0, freeze: true))
    check(thick(ready, 55) >= 4 && thick(ready, 150) <= 2, "marks at the corners only: \(thick(ready, 55)) and \(thick(ready, 150))")
    check(thick(half, 90) >= 4 && thick(half, 150) <= 2, "half way: \(thick(half, 90)) and \(thick(half, 150))")
    check(thick(full, 147) >= 4, "up to the middle: \(thick(full, 147))")
    check(colour(ready, 150, 200) > colour(unsure, 150, 200) && colour(unsure, 150, 200) > 8, "the fill: \(colour(ready, 150, 200)) and \(colour(unsure, 150, 200))")
    check(colour(faint, 150, 200) < colour(ready, 150, 200) / 2, "fading out")
    check(colour(frozen, 150, 200) > colour(ready, 150, 200) + 25, "lit up for the shot: \(colour(frozen, 150, 200))")
    let outline = Outline()
    outline.draw(nil, at: 1)
    check(!outline.busy, "nothing to draw")
    outline.freeze()
    outline.draw((page, 1), at: 1.1)
    check(!outline.busy, "nothing is kept that was not there")
  }

  stage("every way to hold and to turn the phone") {
    for (rotation, photoRotation, mirrored) in [(90, 90, false), (90, 0, false), (90, 180, false), (90, 270, false), (0, 0, false), (180, 180, false), (270, 270, false), (90, 90, true), (90, 0, true)] {
      let wide = rotation % 180 == 0
      let rig = Rig(wide ? CGSize(width: 480, height: 330) : CGSize(width: 360, height: 520))
      rig.preview.rotation = rotation
      // The app shows the scene upright; the photo is turned as the phone is held.
      let corners = wide ? [CGPoint(x: 0.12, y: 0.14), CGPoint(x: 0.86, y: 0.17), CGPoint(x: 0.88, y: 0.85), CGPoint(x: 0.1, y: 0.82)] : Scene().corners
      let scene = wide ? Scene(corners, width: 1440, height: 1080) : Scene()
      rig.show(scene)
      rig.stage.props.front = mirrored
      rig.stage.appeared(true)
      rig.ready()
      let name = "app at \(rotation)°, phone at \(photoRotation)°\(mirrored ? ", front camera" : "")"
      rig.wait(5, "a page (\(name))") { quad(rig.last(.onQuad)?["view"]) != nil && (rig.last(.onQuad)?["stability"] as? Double ?? 0) > 0.6 }
      guard let view = quad(rig.last(.onQuad)?["view"]) else { continue }
      // What the view shows: the upright scene, mirrored by the front camera, cut to the shape of the view.
      let size = rig.stage.layer.bounds.size
      let scale = max(size.width / CGFloat(scene.picture.width), size.height / CGFloat(scene.picture.height))
      let shown = scene.corners.map { c -> CGPoint in
        let x = ((mirrored ? 1 - c.x : c.x) - 0.5) * CGFloat(scene.picture.width) * scale + size.width / 2
        return CGPoint(x: x / size.width, y: ((c.y - 0.5) * CGFloat(scene.picture.height) * scale + size.height / 2) / size.height)
      }
      let wanted = mirrored ? [shown[1], shown[0], shown[3], shown[2]] : shown
      check(zip(view, wanted).allSatisfy { away($0, $1) < 0.02 }, "\(name): \(text(view)) in the view instead of \(text(wanted))")

      rig.preview.photoRotation = photoRotation
      guard case .success(let photo)? = rig.photo(), let uri = photo["uri"] as? String, let inPhoto = quad(photo["quad"]) else { check(false, "\(name): no photo or no corners"); continue }
      // The file as any other app opens it.
      let upright = Pixels(try Pictures.load(uri, side: 4096))
      same([photo["width"] as? Int, photo["height"] as? Int], [upright.width, upright.height], "\(name): size of the photo")
      let marks = inPhoto.map { upright.mark(near: $0) }
      same(Set(marks.compactMap { $0 }).count, 4, "\(name): the corners lie at the marks of the page: \(marks)")
      let first = inPhoto.indices.min { inPhoto[$0].x + inPhoto[$0].y < inPhoto[$1].x + inPhoto[$1].y }
      same(first, 0, "\(name): the first corner is the top left one of the photo")
      try? FileManager.default.removeItem(at: URL(string: uri)!)
      rig.stage.appeared(false)
      rig.pass(0.05)
    }
  }

  stage("a photo by hand: no automatic one of the same page follows") {
    let rig = Rig()
    rig.show(Scene())
    rig.stage.props.autoCapture = true
    rig.stage.appeared(true)
    rig.ready()
    rig.wait(5, "a page") { quad(rig.last(.onQuad)?["view"]) != nil }
    guard case .success(let photo)? = rig.photo() else { return check(false, "no photo") }
    try FileManager.default.removeItem(at: URL(string: photo["uri"] as! String)!)
    rig.forget()
    rig.pass(3)
    same(rig.count(.onAutoCapture), 0, "shots of the page that is taken")
    // Nor when it is only covered for a moment; but another page is another page.
    rig.show(Scene(page: false))
    rig.pass(0.5)
    rig.show(Scene())
    rig.pass(2.5)
    same(rig.count(.onAutoCapture), 0, "shots of the same page that came back")
    let other = drawing(1080, 1440) { g in
      g.translateBy(x: 0, y: 1440)
      g.scaleBy(x: 1, y: -1)
      g.draw(Scene().picture, in: CGRect(x: 0, y: 0, width: 1080, height: 1440))
      g.setFillColor(red: 0.15, green: 0.2, blue: 0.3, alpha: 1)
      g.fill(CGRect(x: 330, y: 380, width: 420, height: 330))
    }
    rig.camera.show(turned(other, -90, longest: 1024))
    rig.wait(6, "the shot of another page") { rig.count(.onAutoCapture) > 0 }
  }

  stage("codes in the live picture") {
    for rotation in [90, 0, 270] {
      let wide = rotation % 180 == 0
      let (w, h) = wide ? (1440, 1080) : (1080, 1440)
      let picture = drawing(w, h) { g in
        g.setFillColor(red: 0.95, green: 0.95, blue: 0.93, alpha: 1)
        g.fill(CGRect(x: 0, y: 0, width: w, height: h))
        g.translateBy(x: 540, y: 600)
        g.scaleBy(x: 1, y: -1)
        g.interpolationQuality = .none
        g.draw(Symbols.qr(Data("https://example.com/live".utf8), scale: 10), in: CGRect(x: 0, y: 0, width: 400, height: 400))
      }
      let rig = Rig(CGSize(width: w / 3, height: h / 3))
      rig.preview.rotation = rotation
      rig.camera.show(turned(picture, -rotation, longest: 1440))
      rig.stage.props.detect = .none
      rig.stage.props.barcodes = ["qr"]
      rig.stage.appeared(true)
      rig.ready()
      rig.wait(12, "a code at \(rotation)°") { (rig.last(.onBarcodes)?["codes"] as? [Any])?.isEmpty == false }
      guard let code = (rig.last(.onBarcodes)?["codes"] as? [[String: Any]])?.first, let c = quad(code["view"]) else { check(false, "nothing at \(rotation)°"); continue }
      same([code["type"] as? String, code["text"] as? String], ["qr", "https://example.com/live"], "what it says")
      let middle = CGPoint(x: c.reduce(0) { $0 + $1.x } / 4, y: c.reduce(0) { $0 + $1.y } / 4)
      check(away(middle, CGPoint(x: 740.0 / Double(w), y: 400.0 / Double(h))) < 0.01, "at \(rotation)° its middle is at \(text([middle]))")
      check(c[0].x < middle.x && c[0].y < middle.y && c[2].x > middle.x && c[2].y > middle.y, "at \(rotation)° from the top left on: \(text(c))")
      rig.stage.appeared(false)
      rig.wait(2, "the end") { !rig.camera.now.running }
    }
  }

  stage("permission, interruptions, a camera that stumbles") {
    let rig = Rig()
    rig.show(Scene())
    let missing = CameraProblem(code: .permission, message: "missing")
    rig.camera.set { $0.forbidden = missing }
    rig.stage.appeared(true)
    rig.stage.update()
    rig.pass(0.1)
    same(rig.bodies(.onMountError).map { $0["code"] as? String }, ["permission"], "told once")
    same(rig.camera.log(), [], "the camera is not touched without permission")
    // The system's question was answered: the app becomes active again.
    rig.camera.set { $0.forbidden = nil }
    rig.stage.cameToFront()
    rig.ready()

    rig.wait(5, "a page") { quad(rig.last(.onQuad)?["view"]) != nil }
    rig.forget()
    rig.camera.set { $0.interrupted = true }
    rig.camera.happens(.interrupted(CameraProblem(code: .inUse, message: "a call")))
    rig.wait(2, "the interruption") { rig.count(.onMountError) == 1 }
    same(rig.last(.onMountError)?["code"] as? String, "in_use", "another app has the camera")
    check(rig.last(.onQuad)?["view"] is NSNull && rig.last(.onQuad)?["hint"] as? String == "searching", "the outline is gone")
    if case .failure(let e)? = rig.photo() { same(e.code, "ERR_CAMERA_NOT_READY", "no photo now") } else { check(false, "a photo of nothing") }
    // Frames that were on their way when the camera was taken from us.
    for _ in 0..<8 {
      rig.camera.analyzer.look(at: sample(rig.camera.now.frame!, at: CACurrentMediaTime()))
      rig.pass(0.033)
    }
    rig.pass(0.1)
    check(rig.last(.onQuad)?["view"] is NSNull, "late frames bring no outline back")
    rig.forget()
    rig.camera.set { $0.interrupted = false }
    rig.camera.happens(.interruptionEnded)
    rig.ready()
    rig.wait(5, "the page again") { quad(rig.last(.onQuad)?["view"]) != nil }

    // The camera service restarts: set up anew, at once.
    rig.forget()
    _ = rig.camera.log()
    rig.camera.happens(.stumbled("reset", lost: true))
    rig.ready()
    same(Array(rig.camera.log().prefix(3)), ["stop", "open back 0", "start"], "set up anew")
    same(rig.count(.onMountError), 0, "nobody has to know")

    // It stumbles once and comes back.
    rig.forget()
    rig.camera.happens(.stumbled("once", lost: false))
    rig.ready()
    same(rig.count(.onMountError), 0, "nor about a short stumble")

    // It never comes back: four more attempts, then the error, once.
    rig.forget()
    _ = rig.camera.log()
    rig.camera.set { $0.starts = false }
    rig.camera.happens(.stumbled("broken", lost: false))
    rig.wait(3, "the error") { rig.count(.onMountError) > 0 }
    rig.pass(0.4)
    same(rig.bodies(.onMountError).map { $0["code"] as? String }, ["failed"], "told once")
    // (one of the five attempts was used up by the stumble before)
    check(2...5 ~= rig.camera.log().filter { $0 == "start" }.count, "a few attempts")
    // The app goes to the back and comes again: a new chance.
    rig.camera.set { $0.starts = true }
    rig.forget()
    rig.stage.wentToBack()
    rig.wait(2, "the end") { rig.camera.log().contains("stop") }
    rig.stage.cameToFront()
    rig.ready()

    // Only the simple set-up works, or none.
    let refused = CameraProblem(code: .failed, message: "no")
    rig.forget()
    rig.camera.set { $0.refusals = [refused] }
    rig.stage.props.wide = true
    rig.stage.update()
    rig.ready()
    check(rig.camera.log().contains("open back wide 1"), "a simpler set-up")
    rig.camera.set { $0.refusals = [refused, refused] }
    rig.stage.props.best = true
    rig.stage.update()
    rig.wait(2, "the error") { rig.last(.onMountError)?["code"] as? String == "failed" }
    rig.camera.set { $0.refusals = [CameraProblem(code: .noCamera, message: "none")] }
    rig.stage.props.front = true
    rig.stage.update()
    rig.wait(2, "the error") { rig.last(.onMountError)?["code"] as? String == "no_camera" }
    // Background: nobody hears about it.
    rig.forget()
    rig.stage.props = CameraProps()
    rig.stage.update()
    rig.ready()
    rig.forget()
    rig.camera.happens(.interrupted(nil))
    rig.pass(0.1)
    same(rig.count(.onMountError), 0, "an interruption by the app's own background")
  }

  stage("props: another camera, codes, no finder, light, zoom") {
    let rig = Rig()
    rig.show(Scene())
    rig.stage.props.flash = "torch"
    rig.stage.props.zoom = 0.5
    rig.stage.appeared(true)
    rig.ready()
    let log = rig.camera.log()
    check(log.contains("torch true"), "the light")
    check(log.contains("zoom 1.78"), "half of the way is 1 / (1 - 0.5 × 7/8): \(log)")
    rig.forget()
    rig.stage.props.front = true
    rig.stage.update()
    rig.ready()
    same(rig.camera.log().filter { $0.hasPrefix("open") || $0.hasPrefix("sto") }, ["open front 0"], "the other camera, without a stop")
    // Codes: the same set-up, but the screen that asked waits for the camera.
    rig.forget()
    rig.stage.props.barcodes = ["qr"]
    rig.stage.update()
    rig.ready()
    same(rig.camera.log().filter { $0.hasPrefix("open") }, [], "no new set-up for codes")
    rig.forget()
    rig.stage.props.barcodes = ["qr", "ean13"]
    rig.stage.update()
    rig.pass(0.2)
    same(rig.count(.onCameraReady), 0, "other kinds of codes change nothing")

    rig.wait(5, "a page") { quad(rig.last(.onQuad)?["view"]) != nil }
    rig.forget()
    rig.stage.props.detect = .none
    rig.stage.update()
    rig.pass(0.3)
    same(rig.bodies(.onQuad).map { $0["hint"] as? String }, ["searching"], "the finder is off, told once")

    // Zoom: the prop, fingers, and the echo of a screen that follows.
    _ = rig.camera.log()
    rig.stage.props.zoom = 1
    rig.stage.update()
    rig.wait(2, "the zoom") { rig.camera.log().contains("zoom 8.00") }
    rig.stage.props.zoom = 0
    rig.stage.update()
    rig.pass(0.05)
    _ = rig.camera.log()
    rig.forget()
    for _ in 0..<10 {
      rig.stage.pinched(1.1, ended: false)
      rig.pass(0.04)
    }
    rig.stage.pinched(1, ended: true)
    let told = rig.last(.onZoom)!
    check(abs((told["ratio"] as! Double) - 2.594) < 0.01, "ten times 1.1 is \(told["ratio"]!)")
    check(abs((told["zoom"] as! Double) - (1 - 1 / 2.594) / (1 - 1 / 8.0)) < 0.002, "its place is \(told["zoom"]!)")
    rig.pass(0.05)
    _ = rig.camera.log()
    rig.stage.props.zoom = rig.bodies(.onZoom)[3]["zoom"] as! Double
    rig.stage.update()
    rig.pass(0.05)
    same(rig.camera.log().filter { $0.hasPrefix("zoom") }, [], "an echo moves nothing")
    rig.stage.props.zoom = 0.25
    rig.stage.update()
    rig.wait(2, "a new value") { rig.camera.log().contains("zoom 1.28") }
    rig.stage.pinched(100, ended: true)
    same(rig.last(.onZoom)?["ratio"] as? Double, 8, "not beyond the end")
    rig.stage.pinched(.nan, ended: true)
    rig.stage.props.pinchToZoom = false
    rig.forget()
    rig.stage.pinched(0.5, ended: true)
    same(rig.count(.onZoom), 0, "switched off")

    // Flash: "auto" only when it is dark, the sound as asked for.
    rig.pass(0.05)
    _ = rig.camera.log()
    rig.stage.props.best = true
    for (flash, dark, wanted) in [("auto", false, "off"), ("auto", true, "auto"), ("on", false, "on"), ("torch", true, "off")] {
      rig.forget()
      rig.stage.props.flash = flash
      rig.camera.set { $0.signals.lowLight = dark }
      rig.stage.update()
      if rig.count(.onCameraReady) == 0, flash == "auto", !dark { rig.ready() }
      if case .success(let p)? = rig.photo(sound: false) { try? FileManager.default.removeItem(at: URL(string: p["uri"] as! String)!) }
      check(rig.camera.log().contains("photo 90° best \(wanted) silent"), "flash \(flash), dark: \(dark)")
    }
  }

  stage("a photo and the end of the camera") {
    let rig = Rig()
    rig.show(Scene())
    rig.camera.set { $0.photoTakes = 0.4 }
    rig.stage.appeared(true)
    rig.ready()
    let box = Flag()
    rig.stage.takePicture(quality: 1, shutterSound: true) { if case .success = $0 { box.up = true } }
    // The screen goes away while the photo is being taken: it gets its moment.
    rig.stage.appeared(false)
    rig.pass(0.1)
    check(rig.camera.now.running, "the camera waits for the photo")
    rig.wait(3, "the photo") { box.up }
    rig.wait(1, "the end") { !rig.camera.now.running }

    // Not for ever.
    rig.camera.set { $0.photoTakes = 30 }
    rig.forget()
    rig.stage.appeared(true)
    rig.ready()
    rig.stage.takePicture(quality: 1, shutterSound: true) { _ in }
    rig.stage.appeared(false)
    rig.pass(2)
    check(rig.camera.now.running, "still waiting")
    rig.wait(1.5, "the end") { !rig.camera.now.running }

    // One that fails says so and leaves no file.
    rig.camera.set {
      $0.photoTakes = 0.05
      $0.photoFails = true
    }
    let folder = PhotoFile.fresh().deletingLastPathComponent()
    let before = (try? FileManager.default.contentsOfDirectory(atPath: folder.path))?.count ?? 0
    rig.forget()
    rig.stage.appeared(true)
    rig.ready()
    if case .failure(let e)? = rig.photo() { same([e.code, e.message], ["ERR_CAPTURE_FAILED", "The lens is broken"], "the reason") } else { check(false, "a broken lens took a photo") }
    same((try? FileManager.default.contentsOfDirectory(atPath: folder.path))?.count ?? 0, before, "files")
  }

  stage("a stage that is thrown away lets go of the camera") {
    var rig: Rig? = Rig()
    let camera = rig!.camera
    rig!.show(Scene())
    rig!.stage.appeared(true)
    rig!.ready()
    rig!.wait(5, "a page") { quad(rig!.last(.onQuad)?["view"]) != nil }
    weak let stage = rig!.stage
    let folder = PhotoFile.fresh().deletingLastPathComponent().path
    func photos() -> Int { (try? FileManager.default.contentsOfDirectory(atPath: folder))?.count ?? 0 }
    let before = photos()
    let told = Flag()
    rig!.stage.takePicture(quality: 1, shutterSound: true) { if case .failure = $0 { told.up = true } }
    rig = nil
    let end = CACurrentMediaTime() + 3
    while stage != nil || camera.now.running || !told.up, CACurrentMediaTime() < end { RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.01)) }
    check(stage == nil, "the stage is still there")
    check(!camera.now.running, "the camera still runs")
    check(told.up, "no answer for the photo that was on its way")
    same(photos(), before, "photos that nobody will ever delete")
  }
}

private final class Flag: @unchecked Sendable { var up = false }

private func brightness(_ p: Pixels, _ at: CGPoint) -> Double {
  var sum = 0.0
  for dy in -6...6 {
    for dx in -6...6 {
      let v = p[min(max(Int(at.x) + dx, 0), p.width - 1), min(max(Int(at.y) + dy, 0), p.height - 1)]
      sum += Double(v & 255) + Double(v >> 8 & 255) + Double(v >> 16 & 255)
    }
  }
  return sum / (169 * 3 * 255)
}
