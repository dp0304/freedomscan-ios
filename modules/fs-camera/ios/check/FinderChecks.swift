import CoreGraphics
import CoreVideo
import Foundation
import QuartzCore
import UIKit

/// Worst corner as a share of the page's diagonal, everything cut off at the edges of the picture and from
/// whichever corner on: the measure of cpp/test.
private func cornerError(_ found: [CGPoint], _ truth: [CGPoint], _ size: CGSize) -> Double {
  func inside(_ p: CGPoint) -> CGPoint { CGPoint(x: min(max(p.x, 0), 1) * size.width, y: min(max(p.y, 0), 1) * size.height) }
  let (a, b) = (found.map(inside), truth.map(inside))
  let worst = (0..<4).map { s in (0..<4).map { away(a[$0], b[($0 + s) % 4]) }.max()! }.min()!
  return worst / max(1, (away(b[0], b[2]) + away(b[1], b[3])) / 2)
}

/// Another buffer with the same picture: with room at the end of the rows, or in the range of a television.
private func copy(_ frame: CVPixelBuffer, format: OSType = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange, align: Int = 16) -> CVPixelBuffer {
  var made: CVPixelBuffer?
  let (w, h) = (CVPixelBufferGetWidth(frame), CVPixelBufferGetHeight(frame))
  CVPixelBufferCreate(nil, w, h, format, [kCVPixelBufferBytesPerRowAlignmentKey: align] as CFDictionary, &made)
  let to = made!
  CVPixelBufferLockBaseAddress(frame, .readOnly)
  CVPixelBufferLockBaseAddress(to, [])
  defer {
    CVPixelBufferUnlockBaseAddress(to, [])
    CVPixelBufferUnlockBaseAddress(frame, .readOnly)
  }
  let tight = format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  for plane in 0..<2 {
    let (a, b) = (CVPixelBufferGetBaseAddressOfPlane(frame, plane)!.assumingMemoryBound(to: UInt8.self), CVPixelBufferGetBaseAddressOfPlane(to, plane)!.assumingMemoryBound(to: UInt8.self))
    let (from, into) = (CVPixelBufferGetBytesPerRowOfPlane(frame, plane), CVPixelBufferGetBytesPerRowOfPlane(to, plane))
    for y in 0..<CVPixelBufferGetHeightOfPlane(frame, plane) {
      // (what lies behind a row is anything)
      for x in 0..<into { b[y * into + x] = UInt8.random(in: 0...255) }
      for x in 0..<CVPixelBufferGetWidthOfPlane(frame, plane) * (plane + 1) {
        let v = Double(a[y * from + x])
        b[y * into + x] = tight ? UInt8((plane == 0 ? 16 + v * 219 / 255 : 128 + (v - 128) * 224 / 255).rounded()) : UInt8(v)
      }
    }
  }
  return to
}

private final class Seen: @unchecked Sendable {
  private let lock = NSLock()
  private var list: [Detection] = []
  var all: [Detection] { lock.withLock { list } }
  func add(_ d: Detection) { lock.withLock { list.append(d) } }
}

private func quantile(_ v: [Double], _ q: Double) -> Double { v.sorted()[min(v.count - 1, Int(q * Double(v.count)))] }

/// `scenes`: the pictures of packages/imaging/bench with their corners, if they are there.
func finderChecks(_ scenes: URL?) {
  Checks.group("the finder: every kind of frame gives the same page") {
    let scene = Scene()
    for rotation in [0, 90, 180, 270] {
      // 644 is no size for a row of memory, so there is room at the end of each.
      let plain = Pictures.cameraFrame(scene.native(rotation, width: 1440), rotation % 180 == 0 ? 484 : 644, rotation % 180 == 0 ? 644 : 484)!
      let tight = copy(plain, format: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange), padded = copy(plain, align: 256)
      check(CVPixelBufferGetBytesPerRowOfPlane(padded, 0) > CVPixelBufferGetWidth(padded), "room behind the rows")
      for (name, frame) in [("full range", plain), ("video range", tight), ("padded rows", padded)] {
        let live = LiveFinder()
        live.setOptions(.page, guide: 0, autoCapture: true)
        var seen: [Detection] = []
        for i in 0..<45 { if let d = live.process(frame, rotation: rotation, time: 10 + Double(i) / 30, signals: Signals(), torch: false) { seen.append(d) } }
        same(seen.count, 45, "\(name) at \(rotation)°: frames")
        guard let last = seen.last, last.visible else { check(false, "\(name) at \(rotation)°: no page"); continue }
        check(zip(last.corners, scene.corners).allSatisfy { away($0, $1) < 0.008 }, "\(name) at \(rotation)°: \(text(last.corners))")
        same(seen.filter(\.fire).count, 1, "\(name) at \(rotation)°: one shot")
        same(last.rotation, rotation, "it knows how the frame lay")
        let outline = live.outline(at: 10 + 44 / 30.0)
        check(outline.map { zip($0.corners, scene.corners).allSatisfy { away($0, $1) < 0.008 } && $0.opacity > 0.9 } ?? false, "\(name) at \(rotation)°: the outline to draw")
        check(live.outline(at: 60) == nil, "no outline long after the last frame")
        live.reset()
        check(live.outline(at: 10 + 44 / 30.0) == nil, "none after a new start")
      }
    }
  }

  Checks.group("a frame reaches the finder as it lies") {
    let scene = Scene()
    for rotation in [0, 90, 180, 270] {
      let seen = Seen()
      let analyzer = FrameAnalyzer(finder: LiveFinder(), codes: CodeWatcher { _ in }, clock: PictureClock())
      analyzer.onDetection = { seen.add($0) }
      analyzer.rotation = rotation
      for i in 0..<3 { analyzer.look(at: sample(cameraFrame(scene.native(rotation, width: 1024)), at: 5 + Double(i) / 30)) }
      analyzer.detect = false
      analyzer.look(at: sample(cameraFrame(scene.native(rotation, width: 1024)), at: 6))
      same(seen.all.map(\.rotation), [rotation, rotation, rotation], "three frames, and none when nobody looks for a page")
    }
  }

  Checks.group("the finder: what it is told by the camera, and frames it does not know") {
    let scene = Scene()
    let frame = Pictures.cameraFrame(scene.picture, 480, 640)!
    func hints(_ signals: Signals, torch: Bool = false, auto: Bool = true, _ detect: Detect = .page, guide: Double = 0) -> (hints: Set<Hint>, shots: Int) {
      let live = LiveFinder()
      live.setOptions(detect, guide: guide, autoCapture: auto)
      let seen = (0..<60).compactMap { live.process(frame, rotation: 0, time: Double($0) / 30, signals: signals, torch: torch) }
      return (Set(seen.suffix(30).map(\.hint)), seen.filter(\.fire).count)
    }
    same(hints(Signals()).shots, 1, "all is well")
    same(hints(Signals(), auto: false).shots, 0, "no automatic shots")
    same(hints(Signals(focused: false)).shots, 0, "not in focus")
    same(hints(Signals(), .none).shots, 0, "no finder, no shots")
    for guide in [0, 1.414, 0.707, -3, .nan, .infinity] { same(hints(Signals(), guide: guide).shots, 1, "a guide of \(guide)") }
    let dark = Pictures.cameraFrame(drawing(480, 640) { g in
      g.setFillColor(red: 0.02, green: 0.02, blue: 0.02, alpha: 1)
      g.fill(CGRect(x: 0, y: 0, width: 480, height: 640))
    }, 480, 640)!
    let live = LiveFinder()
    var last: Detection?
    for i in 0..<60 { last = live.process(dark, rotation: 0, time: Double(i) / 30, signals: Signals(focused: true, lowLight: true), torch: false) }
    same(last?.hint, .tooDark, "darkness")
    same(last?.visible, false, "nothing to see")

    for (what, width, height, type) in [("colours in one plane", 640, 480, kCVPixelFormatType_32BGRA), ("three planes", 640, 480, kCVPixelFormatType_420YpCbCr8Planar), ("a tiny one", 32, 32, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange)] {
      var strange: CVPixelBuffer?
      CVPixelBufferCreate(nil, width, height, type, nil, &strange)
      check(LiveFinder().process(strange!, rotation: 90, time: 1, signals: Signals(), torch: false) == nil, "\(what) was taken for a frame")
    }
  }

  Checks.group("the finder on files") {
    let scene = Scene()
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("合約 50% \(UUID().uuidString).jpg")
    defer { try? FileManager.default.removeItem(at: file) }
    save(turned(scene.picture, 270), file, orientation: 6)
    let seen = try Pictures.analyze(file.absoluteString, .page, guide: .nan, times: 5)
    same(Set(seen.keys), ["image", "confidence", "support", "luma", "sharpness", "ms", "width", "height"], "what JavaScript gets")
    same([seen["width"] as? Int, seen["height"] as? Int], [480, 640], "the size of a camera frame, upright")
    let corners = quad(seen["image"]) ?? []
    check(corners.count == 4 && zip(corners, scene.corners).allSatisfy { away($0, $1) < 0.008 }, "corners: \(text(corners))")
    same((seen["support"] as? [Double])?.count, 4, "one number a side")
    check(100...255 ~= seen["luma"] as? Double ?? 0 && 0.01...60 ~= seen["ms"] as? Double ?? 0, "\(seen)")
    save(Scene(page: false).picture, file)
    check(try Pictures.analyze(file.path, .page, guide: 0, times: .infinity)["image"] is NSNull, "null when there is no page")
    save(drawing(3000, 40) { _ in }, file, png: true)
    try Data("no picture".utf8).write(to: file.appendingPathExtension("txt"))
    defer { try? FileManager.default.removeItem(at: file.appendingPathExtension("txt")) }
    for bad in [file.path, file.path + ".txt", "file:///nothing.jpg", "ph://1"] {
      do {
        _ = try Pictures.analyze(bad, .card, guide: 0, times: 1)
        check(false, "\(bad) was looked at")
      } catch { check(!error.localizedDescription.isEmpty, "no reason for \(bad)") }
    }
  }

  guard let scenes, let ids = try? FileManager.default.contentsOfDirectory(atPath: scenes.path).sorted(), !ids.isEmpty else { return }
  Checks.group("the finder on the scenes of packages/imaging") {
    struct Truth: Decodable { let quad: [CGPointed], width: Double, height: Double }
    struct CGPointed: Decodable { let x: Double, y: Double }
    var errors: [Double] = [], times: [Double] = [], good = 0, count = 0
    for id in ids {
      let folder = scenes.appendingPathComponent(id)
      // (an open passport is found as a whole, the truth is one of its pages: cpp/test knows more)
      if id.hasPrefix("passport") { continue }
      guard let json = try? Data(contentsOf: folder.appendingPathComponent("truth.json")), let truth = try? JSONDecoder().decode(Truth.self, from: json) else { continue }
      count += 1
      let seen = try Pictures.analyze(folder.appendingPathComponent("scene.jpg").absoluteString, id.hasPrefix("idcard") ? .card : .page, guide: 0, times: 3)
      times.append(seen["ms"] as! Double)
      guard let found = quad(seen["image"]) else { errors.append(1); continue }
      let error = cornerError(found, truth.quad.map { CGPoint(x: $0.x / truth.width, y: $0.y / truth.height) }, CGSize(width: truth.width, height: truth.height))
      errors.append(error)
      if error < 0.02 { good += 1 }
    }
    print(String(format: "     %d scenes: %d within 2 %%, corners off by %.2f %% (half of them), %.2f %% (nine of ten); %.1f ms (half), %.1f ms (95 of 100)", count, good, quantile(errors, 0.5) * 100, quantile(errors, 0.9) * 100, quantile(times, 0.5), quantile(times, 0.95)))
    check(count > 30, "\(count) scenes")
    // (cpp/test finds 39 of the 42, off by 0.03 %: two are close calls that depend on how the picture is shrunk)
    check(Double(good) >= 0.85 * Double(count) && quantile(errors, 0.5) < 0.0006, "worse than cpp/test on the same pictures")
  }
}

@MainActor func wifiChecks() {
  Checks.group("networks out of codes") {
    let home = Wifi.network("家裡的網路", "correct horse", "WPA", hidden: true)
    same([home?.ssid, home.map { "\($0.hidden)" }], ["家裡的網路", "true"], "a hidden one")
    check(Wifi.network("Cafe", "", "nopass", hidden: false)?.hidden == false, "an open one")
    check(Wifi.network("New", "12345678", "SAE", hidden: false) != nil, "WPA3")
    check(Wifi.network("Key", String(repeating: "0aF", count: 21) + "0", "WPA", hidden: false) != nil, "64 digits are a key")
    let impossible: [(String, String, String)] = [
      ("", "12345678", "WPA"), (String(repeating: "網", count: 11), "12345678", "WPA"), ("a", "1234567", "WPA"), ("a", String(repeating: "x", count: 64), "WPA"),
      ("a", String(repeating: "密", count: 22), "WPA"), ("a", "12345", "WEP"), ("a", "12345678", "WPA2-EAP"), ("a", "", "WPA"), ("a", "12345678", "")
    ]
    for (ssid, password, security) in impossible { check(Wifi.network(ssid, password, security, hidden: false) == nil, "\(ssid.count) letters, \(password.count) letters, \(security)") }
    func said(_ code: Int, _ domain: String = "NEHotspotConfigurationErrorDomain") -> String { Wifi.answer(NSError(domain: domain, code: code)) }
    same(Wifi.answer(nil), "saved", "joined")
    same([said(13), said(7), said(8), said(0), said(1), said(7, "NSCocoaErrorDomain")], ["saved", "no", "unavailable", "unavailable", "unavailable", "unavailable"], "what the system answers")
  }
}
