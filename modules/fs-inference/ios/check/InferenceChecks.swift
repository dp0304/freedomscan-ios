import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The answer to a call, some time later.
final class Call<T>: @unchecked Sendable {
  private let arrived = DispatchSemaphore(value: 0)
  private var answers: [Result<T, Error>] = []

  init(_ start: (@escaping Inference.Done<T>) -> Void) {
    start { [self] answer in
      answers.append(answer)
      arrived.signal()
    }
  }

  func result() -> Result<T, Error> {
    if arrived.wait(timeout: .now() + 60) == .timedOut { fatalError("no answer") }
    arrived.signal()
    return answers[0]
  }
  func value() throws -> T { try result().get() }
  func problem() -> Problem? { problemOf { _ = try value() } }
}

/// The module as the app uses it, only without Expo: real pictures, files and threads. The networks
/// have known answers (scripts/test-models.py). The same cases as in android/src/androidTest.
final class InferenceChecks {
  let folder: URL
  let module: URL
  let models: URL
  let progress = Box<[Double]>([])
  let inference: Inference
  var lastJob = 0

  init(_ module: URL, models: URL, _ temporary: URL) throws {
    folder = temporary.appendingPathComponent("inference")
    self.module = module
    self.models = models
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    inference = InferenceChecks.open(folder, module, models, progress)
  }

  static func open(_ folder: URL, _ module: URL, _ models: URL, _ progress: Box<[Double]>, smallPhone: Bool = false) -> Inference {
    Inference(results: folder.appendingPathComponent("results"), asset: { path in
      if path.hasPrefix("models/") { return models.appendingPathComponent(String(path.dropFirst(7))) }
      return module.appendingPathComponent("android/src/androidTest/assets/\(path)")
    }, smallPhone: smallPhone) { _, done in progress.value.append(done) }
  }

  func next() -> Int {
    lastJob += 1
    return lastJob
  }

  // --- Calls ---------------------------------------------------------------------------------------

  func load(_ source: String) -> Call<Model> { Call { inference.load(source, source, threads: nil, .cpu, keepMemory: false, $0) } }

  /// Runs one of the test networks.
  func start(_ model: String, on: Inference? = nil, id: Int? = nil, progress: Bool = false, _ spec: @escaping ((ImageRef) throws -> Picture) throws -> RunSpec) -> Call<Inference.Ran> {
    let inference = on ?? inference
    inference.load(model, "asset:///test/\(model).onnx", threads: nil, .cpu, keepMemory: false) { _ in }
    return Call { inference.run(id ?? next(), model, progress: progress, { _, picture in try spec(picture) }, $0) }
  }

  func image(_ picture: Picture, _ size: ImageInput.Size? = nil, name: String = "x", _ change: (inout ImageInput) -> Void = { _ in }) -> RunInput {
    var i = ImageInput(name: name, picture: picture, size: size ?? .fixed(width: picture.width, height: picture.height), values: ImageFormat.values(3))
    change(&i)
    return .image(i)
  }

  func png(_ name: String = "y", _ view: RunOutput.ValueView = .init(), bgr: Bool = false, paste: RunOutput.Paste? = nil) -> RunOutput {
    RunOutput(name: name, kind: .image(view, bgr: bgr, width: nil, height: nil, png: true, quality: 100, paste: paste))
  }

  func raw(_ name: String = "y", toFile: Bool = false) -> RunOutput { RunOutput(name: name, kind: .raw(toFile: toFile)) }

  func picture(_ call: Call<Inference.Ran>, _ i: Int = 0) throws -> Bitmap {
    guard case .image(let w, let h, let url) = try call.value().results.outputs[i] else { throw InferenceError(.run, "not a picture") }
    let b = decoded(url)
    same([b.width, b.height], [w, h], "size of the file")
    return b
  }

  func numbers<T>(_ call: Call<Inference.Ran>, _ i: Int, _ type: T.Type) throws -> (type: TensorType, dims: [Int], values: [T]) {
    guard case .raw(let kind, let dims, let content) = try call.value().results.outputs[i] else { throw InferenceError(.run, "not numbers") }
    let data: Data
    switch content {
    case .data(let d): data = d
    case .file(let url): data = try Data(contentsOf: url)
    }
    return (kind, dims, data.withUnsafeBytes { Array($0.bindMemory(to: type)) })
  }

  // --- Pictures ------------------------------------------------------------------------------------

  /// Gradients, a checkerboard with hard edges and a thin line: every mistake in position or colour shows.
  static func scene(_ w: Int = 500, _ h: Int = 380) -> Bitmap {
    bitmap(w, h) { x, y in abs(x - y) < 3 ? 0xffffffff : rgb(x * 255 / w, y * 255 / h, (x / 16 + y / 16) % 2 == 0 ? 40 : 210) }
  }

  let scene = InferenceChecks.scene()
  lazy var file = save(scene, "scene.png")

  /// With a system encoder, not with ours.
  func save(_ b: Bitmap, _ name: String, orientation: Int = 1, transparent: Bool = false, space: CGColorSpace = sRGB, type: UTType? = nil) -> ImageRef {
    let url = folder.appendingPathComponent(name)
    let layout = CGBitmapInfo.byteOrder32Little.rawValue | (transparent ? CGImageAlphaInfo.first : .noneSkipFirst).rawValue
    let provider = CGDataProvider(data: Data(bytes: b.data, count: b.count * 4) as CFData)!
    let image = CGImage(width: b.width, height: b.height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: b.width * 4, space: space, bitmapInfo: CGBitmapInfo(rawValue: layout), provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    let out = CGImageDestinationCreateWithURL(url as CFURL, (type ?? UTType(filenameExtension: url.pathExtension)!).identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, image, [kCGImageDestinationLossyCompressionQuality: 1, kCGImagePropertyOrientation: orientation] as CFDictionary)
    check(CGImageDestinationFinalize(out), "cannot write \(name)")
    return .file(url.absoluteString)
  }

  /// With a system decoder, not with ours.
  func decoded(_ url: URL) -> Bitmap {
    let image = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(url as CFURL, nil)!, 0, nil)!
    let b = try! Bitmap(image.width, image.height)
    CGContext(data: b.data, width: b.width, height: b.height, bitsPerComponent: 8, bytesPerRow: b.width * 4, space: sRGB, bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)!
      .draw(image, in: CGRect(x: 0, y: 0, width: b.width, height: b.height))
    return b
  }

  func scaled(_ p: Pixels, _ w: Int, _ h: Int) -> Bitmap { try! p.resized(w, h, Workers(1)) }

  /// Largest difference of any channel, 0..255.
  func difference(_ a: Bitmap, _ b: Bitmap, _ where_: (Int, Int) -> Bool = { _, _ in true }) -> Int {
    same([a.width, a.height], [b.width, b.height], "sizes")
    if a.count != b.count { return 256 }
    var worst = 0
    for i in 0..<a.count where where_(i % a.width, i / a.width) { for part in [red, green, blue] { worst = max(worst, abs(Int(part(a.data[i])) - Int(part(b.data[i])))) } }
    return worst
  }

  func alike(_ name: String, _ want: Bitmap, _ got: Bitmap, _ tolerance: Int = 0) {
    let d = difference(want, got)
    check(d <= tolerance, "\(name): up to \(d) apart")
  }

  func brightness(_ i: Int) -> Double { Double(red(scene.data[i]) + green(scene.data[i]) + blue(scene.data[i])) / 3 }

  // --- In and out ----------------------------------------------------------------------------------

  func run() throws {
    let (scene, file) = (scene, file)

    Checks.group("pictures pass through unchanged") {
      alike("rgb", scene, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(file))], outputs: [self.png()]) }))
      alike("bgr", scene, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(file)) { $0.channels = .bgr }], outputs: [self.png(bgr: true)]) }))
      let swapped = bitmap(500, 380) { x, y in rgb(Int(blue(scene.data[y * 500 + x])), Int(green(scene.data[y * 500 + x])), Int(red(scene.data[y * 500 + x]))) }
      alike("bgr in, rgb out", swapped, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(file)) { $0.channels = .bgr }], outputs: [self.png()]) }))
      alike("rows of bytes", scene, try picture(start("identity_nhwc_u8") { p in RunSpec(inputs: [self.image(try p(file)) { $0.nhwc = true; $0.values = ImageFormat.values(3, scale: 1) }], outputs: [self.png()]) }))
      alike("half floats", scene, try picture(start("identity_fp16") { p in RunSpec(inputs: [self.image(try p(file))], outputs: [self.png()]) }), 1)
      let bytes = Data(scene.pixels.flatMap { [UInt8(red($0)), UInt8(green($0)), UInt8(blue($0)), 255] })
      alike("pixels from JavaScript", scene, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(.pixels(bytes, width: 500, height: 380)))], outputs: [self.png()]) }))
    }

    Checks.group("values are normalised per plane") {
      let call = start("identity") { p in RunSpec(inputs: [self.image(try p(file)) { $0.values = ImageFormat.values(3, mean: [0.5, 0.4, 0.3], std: [0.5, 0.6, 0.7]) }], outputs: [self.raw()]) }
      let raw = try numbers(call, 0, Float.self)
      same(raw.dims, [1, 3, 380, 500], "dims")
      let at = 200 * 500 + 123
      let c = scene.data[at]
      for (i, want) in [(Float(red(c)) / 255 - 0.5) / 0.5, (Float(green(c)) / 255 - 0.4) / 0.6, (Float(blue(c)) / 255 - 0.3) / 0.7].enumerated() {
        check(abs(raw.values[i * 190_000 + at] - want) < 1e-6, "plane \(i)")
      }
      alike("−1..1", scene, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(file)) { $0.values = ImageFormat.values(3, mean: [0.5], std: [0.5]) }], outputs: [self.png("y", .init(low: -1, high: 1))]) }), 1)
    }

    Checks.group("crops and padding") {
      let cut = start("identity") { p in RunSpec(inputs: [self.image(try p(file), .fixed(width: 200, height: 150)) { $0.area = Area(x: 100, y: 50, width: 200, height: 150) }], outputs: [self.png()]) }
      alike("crop", bitmap(200, 150) { x, y in scene.data[(y + 50) * 500 + x + 100] }, try picture(cut))
      let v = try cut.value().results.views[0]
      same([v.x, v.y, v.scaleX, v.scaleY], [100, 50, 1, 1], "where it looked")

      let fitted = start("identity") { p in RunSpec(inputs: [self.image(try p(file), .fixed(width: 128, height: 128)) { $0.contain = true; $0.pad = 114 }], outputs: [self.png(), self.png("y")]) }
      alike("contained, without the padding", scaled(scene, 128, 97), try picture(fitted))
      let padded = start("identity") { p in RunSpec(inputs: [self.image(try p(file), .fixed(width: 128, height: 128)) { $0.contain = true; $0.pad = 114 }], outputs: [self.raw()]) }
      check(abs(try numbers(padded, 0, Float.self).values[127 * 128 + 5] - 114 / 255) < 1e-6, "padding")
      let f = try fitted.value().results.views[0]
      check(abs(f.scaleX - 500 / 128) < 1e-9 && abs(f.scaleY - 380 / 97) < 1e-9, "scale \(f)")

      let limited = start("identity") { p in RunSpec(inputs: [self.image(try p(file), .limit(side: 320, multiple: 32))], outputs: [self.raw()]) }
      same(try numbers(limited, 0, Float.self).dims, [1, 3, 256, 320], "longest side")
      let outside = start("identity") { p in RunSpec(inputs: [self.image(try p(file), .fixed(width: 100, height: 100)) { $0.area = Area(x: -50, y: -50, width: 100, height: 100) }], outputs: [self.png()]) }
      alike("over the edge, which repeats", bitmap(100, 100) { x, y in scene.data[max(0, y - 50) * 500 + max(0, x - 50)] }, try picture(outside))
    }

    photos()

    Checks.group("a JPEG at another size") {
      let call = start("identity") { p in RunSpec(inputs: [self.image(try p(file))], outputs: [RunOutput(name: "y", kind: .image(.init(), bgr: false, width: 250, height: 190, png: false, quality: 95, paste: nil))]) }
      guard case .image(_, _, let url) = try call.value().results.outputs[0] else { return Checks.fail("not a picture") }
      check(url.lastPathComponent.hasSuffix(".jpg"), url.lastPathComponent)
      same(try [UInt8](Data(contentsOf: url).prefix(2)), [0xff, 0xd8], "JPEG")
      let want = scaled(scene, 250, 190)
      let got = decoded(url)
      let off = Double((0..<want.count).reduce(0) { $0 + abs(Int(green(want.data[$1])) - Int(green(got.data[$1]))) }) / Double(want.count)
      check(off < 4, "green is \(off) apart on average")
    }

    tiles()
    masks()

    Checks.group("maps") {
      let run = start("maps") { p in
        RunSpec(inputs: [self.image(try p(file))], outputs: [
          RunOutput(name: "p", kind: .map(.init(), width: nil, height: nil, toFile: false)), RunOutput(name: "logits", kind: .map(.init(sigmoid: true), width: nil, height: nil, toFile: false)),
          RunOutput(name: "wide", kind: .map(.init(stretch: true), width: nil, height: nil, toFile: false)), RunOutput(name: "flat", kind: .map(.init(), width: 250, height: 190, toFile: true)),
        ])
      }
      func map(_ i: Int, _ name: String, _ tolerance: Double, _ want: (Int) -> Double) throws {
        guard case .map(500, 380, .data(let data)) = try run.value().results.outputs[i] else { return Checks.fail("\(name) is not a map") }
        let worst = data.enumerated().map { abs(Double($0.element) - want($0.offset)) }.max()!
        check(worst <= tolerance, "\(name): up to \(worst) apart")
      }
      try map(0, "probability", 0.51, brightness)
      try map(1, "logits", 0.76) { min(max(self.brightness($0), 0.255), 254.745) } // the network cuts off at 0.001 and 0.999
      let all = (0..<scene.count).map(brightness)
      let (low, high) = (all.min()!, all.max()!)
      try map(2, "unknown range", 0.51) { (all[$0] - low) * 255 / (high - low) }
      guard case .map(250, 190, .file(let url)) = try run.value().results.outputs[3] else { return Checks.fail("not a file") }
      same(try Data(contentsOf: url).count, 250 * 190, "as a file, without a channel axis, resized")
    }

    Checks.group("tensors of every type") {
      let names = ["twice", "single", "half", "double", "whole", "positive"]
      let call = mixed(names.map { raw($0, toFile: $0 == "twice") })
      same(try numbers(call, 0, Int64.self).values, [6, -14, 18014398509481986, 0], "int64, as a file")
      same(try numbers(call, 1, Float.self).values.prefix(2), [1.5, -3.5], "float32")
      same(try numbers(call, 2, Float.self).type, .float32, "half floats come back as floats")
      same(try numbers(call, 2, Float.self).values[1], -3.5, "half")
      same(try numbers(call, 3, Double.self).values[0], 3, "float64")
      same(try numbers(call, 4, Int32.self).values[1], -7, "int32")
      same(try numbers(call, 5, UInt8.self).values, [1, 0, 1, 0], "bool")
      let bytes = temporaryFile("ids.bin", Data([Int64(3), -7, 1, 0].flatMap { v in withUnsafeBytes(of: v, Array.init) }))
      let mapped = start("mixed") { _ in RunSpec(inputs: [.raw(name: "ids", Tensor(.int64, [1, 4], Memory(mapping: bytes.path)!)), .raw(name: "gain", try self.gain())], outputs: [self.raw("twice")]) }
      same(try numbers(mapped, 0, Int64.self).values, [6, -14, 2, 0], "from a file")
    }

    mistakes()
    jobs()
    try reading()

    Checks.group("closing ends every job") {
      let calls = (0..<3).map { _ in slow() }
      inference.close()
      check(calls.allSatisfy { $0.problem() == .cancelled }, "\(calls.map { $0.problem() as Any })")
      same(slow().problem(), .cancelled, "later calls")
    }
  }

  func temporaryFile(_ name: String, _ data: Data) -> URL {
    let url = folder.appendingPathComponent(name)
    try! data.write(to: url)
    return url
  }

  private func photos() {
    // Red and green above blue and white, stored in each of the eight ways a camera can write it.
    let (w, h) = (96, 64)
    func upright(_ x: Int, _ y: Int) -> UInt32 { y < h / 2 ? (x < w / 2 ? rgb(255, 0, 0) : rgb(0, 255, 0)) : (x < w / 2 ? rgb(0, 0, 255) : rgb(255, 255, 255)) }
    func stored(_ o: Int, _ w: Int, _ h: Int, _ pixel: (Int, Int) -> UInt32) -> Bitmap {
      bitmap(o >= 5 ? h : w, o >= 5 ? w : h) { x, y in
        switch o {
        case 1: return pixel(x, y)
        case 2: return pixel(w - 1 - x, y)
        case 3: return pixel(w - 1 - x, h - 1 - y)
        case 4: return pixel(x, h - 1 - y)
        case 5: return pixel(y, x)
        case 6: return pixel(w - 1 - y, x)
        case 7: return pixel(w - 1 - y, h - 1 - x)
        default: return pixel(y, h - 1 - x)
        }
      }
    }

    Checks.group("photos are turned upright, JPEG and HEIC") {
      for (type, name) in [(UTType.jpeg, "jpg"), (.heic, "heic")] {
        for o in 1...8 {
          let ref = save(stored(o, w, h, upright), "turned\(o).\(name)", orientation: o, type: type)
          let got = try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(ref))], outputs: [self.png()]) })
          same([got.width, got.height], [w, h], "\(name), orientation \(o)")
          for (x, y) in [(24, 16), (72, 16), (24, 48), (72, 48)] {
            let (a, b) = (got.data[y * got.width + x], upright(x, y))
            check([red, green, blue].allSatisfy { abs(Int($0(a)) - Int($0(b))) < 12 }, "\(name), orientation \(o) at \(x), \(y): \(String(a, radix: 16))")
          }
        }
      }
    }

    Checks.group("turning moves whole pixels") {
      let page = noise(131, 77) // odd sizes: half a pixel off would show
      for o in 1...8 {
        let ref = save(stored(o, 131, 77) { page.data[$1 * 131 + $0] }, "exact\(o).png", orientation: o)
        alike("orientation \(o)", page, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(ref))], outputs: [self.png()]) }))
      }
    }

    Checks.group("wide colours become sRGB") {
      let p3 = CGColorSpace(name: CGColorSpace.displayP3)!
      let ref = save(bitmap(64, 64) { _, _ in rgb(200, 100, 50) }, "wide.png", space: p3)
      let got = try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(ref))], outputs: [self.png()]) }).data[2080]
      let want = CGColor(colorSpace: p3, components: [200 / 255, 100 / 255, 50 / 255, 1])!.converted(to: sRGB, intent: .defaultIntent, options: nil)!.components!
      check(zip([red(got), green(got), blue(got)], want).allSatisfy { abs(Double($0) - $1 * 255) < 1.5 }, "\(String(got, radix: 16)), not \(want.map { $0 * 255 })")
      check(red(got) > 205, "the profile was ignored")
    }

    Checks.group("large photos are decoded smaller but keep their coordinates") {
      let phone = InferenceChecks.open(folder, module, models, progress, smallPhone: true) // 12 megapixels at most
      let photo = bitmap(4400, 3000) { x, y in 3000..<3400 ~= x && 2000..<2400 ~= y ? rgb(255, 0, 0) : rgb(255, 255, 255) }
      for (name, type) in [("large.jpg", UTType.jpeg), ("large.heic", .heic), ("large.png", .png)] {
        let ref = save(photo, name, type: type)
        let run = start("identity", on: phone) { p in RunSpec(inputs: [self.image(try p(ref), .fixed(width: 40, height: 40)) { $0.area = Area(x: 3000, y: 2000, width: 400, height: 400) }], outputs: [self.png()]) }
        let c = try picture(run)
        for i in [20 * 40 + 20, 41, 38 * 40 + 38] { check(red(c.data[i]) > 235 && green(c.data[i]) < 25, "\(name) at \(i): \(String(c.data[i], radix: 16))") }
        same(try run.value().results.views[0].width, 4400, "\(name): width")
        let whole = start("identity", on: phone) { p in RunSpec(inputs: [self.image(try p(ref), .fixed(width: 44, height: 30))], outputs: [self.png(paste: .init())]) }
        guard case .image(2200, 1500, _) = try whole.value().results.outputs[0] else { return Checks.fail("\(name): \(try whole.value().results.outputs[0])") }
      }
      phone.close()
    }

    Checks.group("transparent pictures lie on white paper") {
      let drawn = bitmap(40, 20) { x, y in y != 5 ? 0 : x == 5 ? 0xffff0000 : x == 6 ? 0x80000000 : 0 }
      let got = try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(self.save(drawn, "drawn.png", transparent: true)))], outputs: [self.png()]) })
      same([got.data[0], got.data[205], got.data[206]], [0xffffffff, 0xffff0000, 0xff7f7f7f], "paper, red, half black")
    }

    Checks.group("grey pictures and palettes") {
      let grey = CGColorSpaceCreateDeviceGray()
      let url = folder.appendingPathComponent("grey.png")
      let bytes = Data((0..<256 * 4).map { UInt8($0 % 256) })
      let image = CGImage(width: 256, height: 4, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: 256, space: grey, bitmapInfo: [], provider: CGDataProvider(data: bytes as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
      let out = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
      CGImageDestinationAddImage(out, image, nil)
      check(CGImageDestinationFinalize(out), "cannot write")
      let got = try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(.file(url.path)))], outputs: [self.png()]) })
      same(got.pixels.prefix(256).map { Int(green($0)) }, Array(0..<256), "values stay as they are")
    }
  }

  // --- Tiles ---------------------------------------------------------------------------------------

  private func tiles() {
    let (scene, file) = (scene, file)
    func cut(_ size: Int) -> ImageInput.Size { .fixed(width: size, height: size) }

    Checks.group("tiles give the same as one run") {
      let large = try picture(start("up2") { p in RunSpec(inputs: [self.image(try p(file))], outputs: [self.png()]) })
      same([large.width, large.height], [1000, 760], "size")
      progress.value = []
      let tiles = try picture(start("up2", progress: true) { p in RunSpec(inputs: [self.image(try p(file), cut(128))], outputs: [self.png()], tiles: TileSpec(overlap: 16, zoom: 1)) })
      alike("twice the size", large, tiles, 1)
      let reports = progress.value
      check(reports.last == 1 && zip(reports, reports.dropFirst()).allSatisfy { $0 < $1 }, "\(reports)")

      alike("at half the size", scaled(scene, 250, 190), try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(file), cut(128))], outputs: [self.png()], tiles: TileSpec(overlap: 16, zoom: 0.5)) }), 1)
      let small = InferenceChecks.scene(100, 80)
      alike("a picture smaller than a tile", small, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(self.save(small, "small.png")), cut(128))], outputs: [self.png()], tiles: TileSpec(overlap: 16, zoom: 1)) }))
    }

    Checks.group("tiles have no seams") {
      // The network blurs; this is the same over the whole picture, black around it.
      func box(_ p: [Double]) -> [Double] {
        p.indices.map { i in
          var sum = 0.0
          for y in max(0, i / 500 - 4)...min(379, i / 500 + 4) { for x in max(0, i % 500 - 4)...min(499, i % 500 + 4) { sum += p[y * 500 + x] } }
          return sum / 81
        }
      }
      let planes = [red, green, blue].map { part in box(box(scene.pixels.map { Double(part($0)) })) }
      let want = bitmap(500, 380) { x, y in rgb(Int(toByte(planes[0][y * 500 + x])), Int(toByte(planes[1][y * 500 + x])), Int(toByte(planes[2][y * 500 + x]))) }
      func blur(_ overlap: Int) throws -> Bitmap { try picture(start("blur") { p in RunSpec(inputs: [self.image(try p(file), cut(128))], outputs: [self.png()], tiles: TileSpec(overlap: overlap, zoom: 1)) }) }
      alike("32 px shared", want, try blur(32), 1)
      check(difference(want, try blur(0)) > 20, "without overlap there must be seams, or this test sees nothing")
    }
  }

  // --- Masks ---------------------------------------------------------------------------------------

  private func masks() {
    let (scene, file) = (scene, file)
    func fill(_ name: String, _ mask: ImageRef, _ channels: Channels = .gray, feather: Int = 4, size: (Int, Int) = (500, 380), tiles: TileSpec? = nil, area: Area? = nil) throws {
      func distance(_ x: Int, _ y: Int) -> Double { hypot(Double(x) - 260, Double(y) - 170) } // from the middle of the hole, which has a radius of 70
      let got = try picture(start("fill") { p in
        let m = try p(mask)
        let (kx, ky) = (Double(m.width) / 500, Double(m.height) / 380)
        let part = tiles == nil ? area.map { Area(x: $0.x * kx, y: $0.y * ky, width: $0.width * kx, height: $0.height * ky) } : nil
        return RunSpec(inputs: [
          self.image(try p(file), .fixed(width: size.0, height: size.1), name: "image") { $0.area = area },
          self.image(m, name: "mask") { $0.size = nil; $0.area = part; $0.channels = channels; $0.values = ImageFormat.values(1, threshold: 128) },
        ], outputs: [self.png(paste: .init(mask: m, channels: channels, feather: feather))], tiles: tiles)
      })
      same(difference(scene, got) { distance($0, $1) > 90 }, 0, "\(name): outside")
      let inside = difference(bitmap(500, 380) { _, _ in rgb(255, 128, 0) }, got) { distance($0, $1) < 64 }
      check(inside <= 1, "\(name): inside up to \(inside) apart")
    }

    Checks.group("holes are filled and nothing else changes") {
      func hole(_ x: Int, _ y: Int, _ k: Double = 1) -> Bool { hypot(Double(x) - 260 * k, Double(y) - 170 * k) < 70 * k }
      let grey = save(bitmap(500, 380) { x, y in hole(x, y) ? 0xffffffff : 0xff000000 }, "mask.png")
      let drawn = save(bitmap(250, 190) { x, y in hole(x, y, 0.5) ? 0xffff0000 : 0 }, "drawnmask.png", transparent: true)
      try fill("hard edge", grey, feather: 0)
      try fill("soft edge", grey, feather: 6)
      try fill("drawn on a transparent canvas of half the size", drawn, .alpha)
      try fill("tiles", grey, size: (128, 128), tiles: TileSpec(overlap: 32, zoom: 1))
      try fill("only the part around the hole", grey, size: (160, 160), area: Area(x: 160, y: 70, width: 200, height: 200))
      try fill("a network of half the size", grey, size: (256, 192))
      try fill("mask as bytes", .pixels(Data((0..<190_000).map { hole($0 % 500, $0 / 500) ? 255 : 0 }), width: 500, height: 380))
    }

    Checks.group("tiles that a mask does not touch are not run") {
      // The network's second input is missing, so every run of it fails.
      func filled(_ name: String, _ marked: @escaping (Int, Int) -> Bool) -> Call<Inference.Ran> {
        let mask = save(bitmap(500, 380) { x, y in marked(x, y) ? 0xffffffff : 0xff000000 }, "\(name).png")
        return start("fill") { p in
          let paste = RunOutput.Paste(mask: try p(mask))
          return RunSpec(inputs: [self.image(try p(file), .fixed(width: 64, height: 64), name: "image")], outputs: [self.png(paste: paste)], tiles: TileSpec(overlap: 8, zoom: 1))
        }
      }
      alike("nothing to repair", scene, try picture(filled("nothing") { _, _ in false }))
      same(filled("corner") { x, y in x > 490 && y > 370 }.problem(), .run, "something in the last tile")
    }
  }

  // --- Tensors and mistakes ------------------------------------------------------------------------

  func gain() throws -> Tensor { try Tensors.create(Memory(withUnsafeBytes(of: Float(0.5)) { Data($0) }), .float32, [1]) }

  func mixed(_ outputs: [RunOutput], _ dims: [Int] = [1, 4]) -> Call<Inference.Ran> {
    let ids: [Int64] = [3, -7, 9007199254740993, 0]
    return start("mixed") { _ in
      RunSpec(inputs: [.raw(name: "ids", try Tensors.create(Memory(ids.withUnsafeBytes { Data($0) }), .int64, dims)), .raw(name: "gain", try self.gain())], outputs: outputs)
    }
  }

  private func mistakes() {
    let (scene, file) = (scene, file)
    Checks.group("mistakes have a code") {
      let junk = temporaryFile("junk.jpg", Data((0..<5000).map { UInt8(truncatingIfNeeded: $0 * 7) }))
      same(load("file://\(folder.path)/none.onnx").problem(), .model, "network without a file")
      same(load("asset:///none.onnx").problem(), .model, "network that is not in the app")
      same(load(junk.absoluteString).problem(), .model, "damaged network")
      same(Call<Inference.Ran> { inference.run(next(), "nothing", { _, _ in RunSpec(inputs: [], outputs: []) }, $0) }.problem(), .model, "network nobody loaded")
      same(Call<Model> { inference.load("identity", "asset:///test/identity.onnx", threads: 0, .cpu, keepMemory: false, $0) }.problem(), .input, "no threads")

      func identity(_ outputs: [RunOutput]? = nil, tiles: TileSpec? = nil, _ input: @escaping ((ImageRef) throws -> Picture) throws -> RunInput) -> Problem? {
        start("identity") { p in RunSpec(inputs: [try input(p)], outputs: outputs ?? [self.png()], tiles: tiles) }.problem()
      }
      same(identity { p in self.image(try p(.file("file:///none.png"))) }, .image, "picture without a file")
      same(identity { p in self.image(try p(.file(junk.absoluteString))) }, .image, "damaged picture")
      same(identity { p in self.image(try p(.file("file://\(self.folder.path)"))) }, .image, "a folder")
      same(identity { p in self.image(try p(.file("https://example.org/a.png"))) }, .input, "picture from the internet")
      same(identity { p in self.image(try p(.pixels(Data(count: 10), width: 5, height: 5))) }, .input, "pixels that do not fill the picture")
      same(identity { p in self.image(try p(.pixels(Data(count: 10), width: .max, height: 5))) }, .input, "a picture without end")
      same(identity { p in self.image(try p(file), name: "z") }, .input, "unknown input")
      same(identity([png("z")]) { p in self.image(try p(file)) }, .input, "unknown output")
      same(identity { p in self.image(try p(file)) { $0.size = nil } }, .input, "no size")
      same(identity { p in self.image(try p(file)) { $0.area = Area(x: 600, y: 0, width: 10, height: 10) } }, .input, "crop outside")
      same(identity { p in self.image(try p(file)) { $0.area = Area(x: 0, y: 0, width: .infinity, height: 10) } }, .input, "crop without end")
      same(identity { p in self.image(try p(file)) { $0.area = Area(x: .nan, y: 0, width: 10, height: 10) } }, .input, "crop nowhere")
      same(identity([raw()], tiles: TileSpec(overlap: 8, zoom: 1)) { p in self.image(try p(file), .fixed(width: 64, height: 64)) }, .input, "tiles with raw output")
      same(identity(tiles: TileSpec(overlap: 64, zoom: 1)) { p in self.image(try p(file), .fixed(width: 64, height: 64)) }, .input, "tiles that share everything")
      same(identity(tiles: TileSpec(overlap: 8, zoom: 1e200)) { p in self.image(try p(file), .fixed(width: 64, height: 64)) }, .input, "tiles without end")
      same(identity { p in self.image(try p(file)) { $0.channels = .alpha; $0.values = ImageFormat.values(1) } }, .input, "opacity of an opaque picture")

      same(start("fill") { p in RunSpec(inputs: [self.image(try p(file), name: "image")], outputs: [self.png()]) }.problem(), .run, "forgotten input")
      same(start("blur") { p in RunSpec(inputs: [self.image(try p(file), .fixed(width: 100, height: 100))], outputs: [self.png()]) }.problem(), .run, "size the network does not take")
      same(mixed([raw("twice")], [1, 5]).problem(), .input, "too few bytes")
      same(mixed([png("twice")]).problem(), .input, "numbers as a picture")
      alike("and everything still works", scene, try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(file))], outputs: [self.png()]) }))
    }
  }

  // --- Jobs and memory -----------------------------------------------------------------------------

  private func slow(_ id: Int? = nil) -> Call<Inference.Ran> {
    let file = file
    return start("slow", id: id) { p in RunSpec(inputs: [self.image(try p(file))], outputs: [self.raw()]) }
  }

  private func status() throws -> String {
    let s = try Call<Inference.Status> { inference.status($0) }.value()
    return "\(s.models), \(s.pictures) pictures"
  }

  private func jobs() {
    let (scene, file) = (scene, file)
    let same_ = { (p: (ImageRef) throws -> Picture) in RunSpec(inputs: [self.image(try p(file))], outputs: [self.png()]) }

    Checks.group("jobs can be cancelled") {
      let whole = try slow().value().times.run
      let running = next()
      let call = slow(running)
      usleep(UInt32(whole * 1000 / 4))
      inference.cancel(running)
      let start = uptime()
      same(call.problem(), .cancelled, "while it runs")
      let ms = uptime() - start
      check(ms < whole / 4, "a run of \(whole) ms went on for \(ms) ms")

      let (first, second) = (next(), next())
      let calls = [slow(first), slow(second)]
      inference.cancel(second)
      inference.cancel(first)
      same(calls.map { $0.problem() }, [.cancelled, .cancelled], "while it waits")

      let early = next()
      inference.cancel(early)
      same(slow(early).problem(), .cancelled, "before it arrives")
      inference.cancel(early)
      alike("afterwards", scene, try picture(self.start("identity", same_)))
    }

    Checks.group("memory is given back") {
      try Call<Void> { inference.release(nil, $0) }.value()
      inference.trim()
      _ = try start("identity", same_).value()
      same(try status(), "[\"identity\"], 1 pictures", "after a job")
      inference.trim()
      same(try status(), "[], 0 pictures", "after a warning")
      let again = Call<Inference.Ran> { inference.run(next(), "identity", { _, p in try same_(p) }, $0) }
      alike("it comes back by itself", scene, try picture(again))
      check(try again.value().times.model > 0, "it was never gone")
      _ = try Call<Void> { inference.release("identity", $0) }.value()
      same(Call<Inference.Ran> { inference.run(next(), "identity", { _, _ in fatalError("not reached") }, $0) }.problem(), .model, "released")
    }

    Checks.group("a job keeps all its pictures") {
      // Two are kept between jobs, but a job may need more at once.
      let files = (1...4).map { save(InferenceChecks.scene(300 + $0, 200), "many\($0).png") }
      let got = try picture(start("identity") { p in
        let all = try files.map { try p($0) }
        return RunSpec(inputs: [self.image(all[0])], outputs: [self.png()])
      })
      alike("the first of four", InferenceChecks.scene(301, 200), got)
      same(try status(), "[\"identity\"], 2 pictures", "afterwards")
    }

    Checks.group("a picture that changed is read again") {
      let ref = save(InferenceChecks.scene(60, 40), "changing.png")
      _ = try start("identity") { p in RunSpec(inputs: [self.image(try p(ref))], outputs: [self.png()]) }.value()
      _ = save(noise(60, 40), "changing.png")
      alike("the new one", noise(60, 40), try picture(start("identity") { p in RunSpec(inputs: [self.image(try p(ref))], outputs: [self.png()]) }))
    }
  }

  // --- The networks of the app ---------------------------------------------------------------------

  private func reading() throws {
    Checks.group("reads text") {
      // Text, where it starts, and what the recogniser calls it: positions in packages/ocr/src/dictionary.ts.
      let lines: [(text: String, x: Int, y: Int, ids: [Int32])] = [
        ("Freedom 2026", 80, 130, [48, 86, 73, 73, 72, 83, 81, 18709, 35, 33, 35, 39]), ("自由掃描", 420, 300, [11784, 9381, 6137, 6194]),
      ]
      let page = bitmap(1000, 400) { _, _ in 0xffffffff }
      let context = CGContext(data: page.data, width: 1000, height: 400, bitsPerComponent: 8, bytesPerRow: 4000, space: sRGB, bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)!
      let boxes = lines.map { line -> CGRect in
        let text = CTLineCreateWithAttributedString(NSAttributedString(string: line.text, attributes: [.init(kCTFontAttributeName as String): CTFontCreateWithName("PingFangTC-Regular" as CFString, 72, nil)]))
        context.textPosition = CGPoint(x: line.x, y: 400 - line.y)
        let box = CTLineGetImageBounds(text, context) // y goes up there
        CTLineDraw(text, context)
        return CGRect(x: box.minX, y: 400 - box.maxY, width: box.width, height: box.height).insetBy(dx: -10, dy: -10)
      }
      let file = save(page, "text.png")

      let found = try Call<Inference.Detected> { inference.detect(next(), "ppocrv6-det", file, side: 1280, toFile: false, $0) }.value()
      same([found.map.width, found.map.height, found.width, found.height], [992, 416, 1000, 400], "size of the map")
      func probability(_ x: Int, _ y: Int) -> UInt8 { found.map.data[y * found.map.height / 400 * found.map.width + x * found.map.width / 1000] }
      for box in boxes { check(probability(Int(box.midX), Int(box.midY)) > 128, "nothing found at \(box)") }
      for (x, y) in [(20, 20), (800, 60), (100, 300), (980, 380)] { check(probability(x, y) < 10, "text at \(x), \(y)") }

      let quads = boxes.flatMap { b -> [Double] in [b.minX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.minX, b.maxY].map(Double.init) }
      progress.value = []
      let read = try Call<Inference.Recognized> { inference.recognize(next(), "ppocrv6-rec", file, quads, progress: true, $0) }.value()
      // CTC repeats a character over several steps.
      func text(_ l: Ocr.Line) -> [Int32] { l.ids.indices.filter { $0 == 0 || l.ids[$0] != l.ids[$0 - 1] || l.at[$0] != l.at[$0 - 1] + 1 }.map { l.ids[$0] } }
      same(read.lines.map(text), lines.map(\.ids), "what it says")
      check(read.lines.allSatisfy { l in l.probs.reduce(0, +) / Float(l.probs.count) > 0.9 && l.at.last! < Int32(l.steps) }, "probabilities")
      same(progress.value.last, 1, "progress")

      // The same lines on a page that JavaScript knows at twice the size.
      let scaled = try Call<Inference.Recognized> { inference.recognize(next(), "ppocrv6-rec", file, quads.map { $0 * 2 }, width: 2000, height: 800, threads: 1, $0) }.value()
      same(scaled.lines.map(\.ids), read.lines.map(\.ids), "at twice the size")

      for wrong in [[Double](repeating: 1, count: 7), [.nan, 0, 1, 0, 1, 1, 0, 1], [1e300, 0, 1, 0, 1, 1, 0, 1]] {
        same(Call<Inference.Recognized> { inference.recognize(next(), "ppocrv6-rec", file, wrong, $0) }.problem(), .input, "\(wrong)")
      }
      same(try Call<Inference.Recognized> { inference.recognize(next(), "ppocrv6-rec", file, [], $0) }.value().lines.count, 0, "no lines")
      let flat = try Call<Inference.Recognized> { inference.recognize(next(), "ppocrv6-rec", file, [Double](repeating: 5, count: 8), $0) }.value()
      same(flat.lines[0].steps, 1, "a line without a size")
      same(Call<Inference.Detected> { inference.detect(next(), "ppocrv6-det", file, side: 5000, toFile: false, $0) }.problem(), .input, "a side that is too large")
      same(Call<Inference.Detected> { inference.detect(next(), "ppocrv6-rec", file, side: 320, toFile: false, $0) }.problem().map { [.model, .run].contains($0) }, true, "the wrong network")
      guard case .some(let url) = try Call<Inference.Detected>({ inference.detect(next(), "ppocrv6-det", file, side: 1280, toFile: true, $0) }).value().file else { return Checks.fail("no file") }
      same(try Data(contentsOf: url), found.map.data, "the map as a file")
    }
  }
}

func rgb(_ r: Int, _ g: Int, _ b: Int) -> UInt32 { opaque | UInt32(r) << 16 | UInt32(g) << 8 | UInt32(b) }
