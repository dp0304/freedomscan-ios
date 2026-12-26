import Foundation

// The small parts, one by one. The same cases as in android/src/test.

func tilesChecks() {
  Checks.group("tiles cover everything, share enough and stay inside") {
    for total in [1, 99, 100, 101, 180, 181, 1000, 1697] {
      for overlap in [0, 1, 20, 99] {
        let starts = Tiles.starts(total, 100, overlap)
        let name = "\(total) px, overlap \(overlap): \(starts)"
        check(starts[0] == 0 && starts.last! + 100 >= total, name)
        if total >= 100 { same(starts.last! + 100, total, name) }
        for (a, b) in zip(starts, starts.dropFirst()) { check(b > a && a + 100 - b >= overlap, name) }
      }
    }
    same(Tiles.starts(180, 100, 20), [0, 80], "two tiles")
  }

  /// A picture cut into tiles and laid down again.
  func assemble(_ width: Int, _ height: Int, _ size: Int, _ overlap: Int, _ tile: (Int, Int) -> Bitmap) throws -> Bitmap {
    let canvas = try Bitmap(width, height)
    let xs = Tiles.starts(width, size, overlap)
    let ys = Tiles.starts(height, size, overlap)
    for (j, y) in ys.enumerated() {
      for (i, x) in xs.enumerated() {
        let next = i == xs.count - 1 ? 0 : x + size - xs[i + 1]
        Tiles.blend(canvas, tile(x, y), x, y, Tiles.ramp(size, i == 0 ? 0 : xs[i - 1] + size - x), Tiles.ramp(size, j == 0 ? 0 : ys[j - 1] + size - y), Tiles.ramp(next, next))
      }
    }
    return canvas
  }

  Checks.group("tiles that agree give the picture back") {
    let picture = noise(230, 170)
    let whole = try assemble(230, 170, 64, 16) { x, y in
      let tile = try! Bitmap(64, 64)
      picture.read(x, y, 64, 64, tile.data, 64)
      return tile
    }
    check(picture.pixels == whole.pixels, "not the same")
  }

  Checks.group("a wrong border never shows") {
    // Networks go wrong close to the edge of their input. Here the outer 4 px of each tile are white.
    let canvas = try assemble(230, 170, 64, 16) { _, _ in bitmap(64, 64) { x, y in grey(4...59 ~= x && 4...59 ~= y ? 100 : 255) } }
    for y in 4..<166 { for x in 4..<226 where canvas.data[y * 230 + x] != grey(100) { Checks.fail("at \(x), \(y)") } }
  }

  Checks.group("neighbours fade into each other") {
    // The left tile is black, the right one white, and they share 32 px.
    let canvas = try Bitmap(96, 64)
    Tiles.blend(canvas, bitmap(64, 64) { _, _ in grey(0) }, 0, 0, nil, nil, Tiles.ramp(32, 32))
    Tiles.blend(canvas, bitmap(64, 64) { _, _ in grey(255) }, 32, 0, Tiles.ramp(64, 32), nil, nil)
    let row = canvas.pixels.prefix(96).map { Int(blue($0)) }
    check(row[..<40].allSatisfy { $0 == 0 } && row[56...].allSatisfy { $0 == 255 }, "\(row)")
    for (a, b) in zip(row[40..<56], row[41..<56]) { check(b > a && b - a < 20, "\(row)") }
  }

  Checks.group("a soft mask covers all that was marked and ends after twice the radius") {
    func marked(_ x: Int, _ y: Int) -> Bool { 30...49 ~= x && 25...34 ~= y }
    let soft = Mask(80, 60, (0..<4800).map { marked($0 % 80, $0 / 80) ? 255 : 0 }).feathered(5)
    for (i, v) in soft.data.enumerated() {
      let (x, y) = (i % 80, i / 80)
      if marked(x, y) { check(v == 255, "at \(x), \(y): \(v)") }
      if x < 20 || x > 59 || y < 15 || y > 44 { check(v == 0, "at \(x), \(y): \(v)") }
    }
    let across = (15...30).map { soft.data[30 * 80 + $0] }
    check(zip(across, across.dropFirst()).allSatisfy { $1 >= $0 } && across.filter { 1...254 ~= $0 }.count >= 8, "\(across)")
  }

  Checks.group("masks know where they are empty") {
    var data = [UInt8](repeating: 0, count: 5000)
    data[20 * 100 + 70] = 1
    let mask = Mask(100, 50, data)
    check(!mask.isEmpty, "one pixel is set")
    check(mask.touches(60, 10, 20, 20), "around it")
    check(mask.touches(-10, -10, 200, 200), "more than all")
    check(!mask.touches(0, 0, 70, 50), "left of it")
    check(!mask.touches(0, 21, 100, 100), "below it")
    check(!mask.touches(120, 70, 10, 10), "outside")
    let nothing = Mask(10, 10, [UInt8](repeating: 0, count: 100))
    check(nothing.isEmpty && nothing.feathered(8).data == nothing.data, "nothing stays nothing")
  }
}

func tensorsChecks() {
  let workers = Workers(1)
  /// Two pixels, one above the other.
  let picture = bitmap(1, 2) { _, y in y == 0 ? 0xff102030 : 0xff405060 }

  Checks.group("planes and rows, in the order the network wants") {
    func floats(_ channels: Channels, nhwc: Bool) throws -> [Int] {
      try ImageFormat(channels, nhwc: nhwc, .float32, ImageFormat.values(channels.planes, scale: 1)).tensor(picture, workers).read(Float.self) { $0.map { Int($0) } }
    }
    same(try floats(.rgb, nhwc: false), [0x10, 0x40, 0x20, 0x50, 0x30, 0x60], "rgb planes")
    same(try floats(.bgr, nhwc: false), [0x30, 0x60, 0x20, 0x50, 0x10, 0x40], "bgr planes")
    same(try floats(.rgb, nhwc: true), [0x10, 0x20, 0x30, 0x40, 0x50, 0x60], "rgb rows")
    same(try floats(.gray, nhwc: false), [Int(luma(picture.data[0])), Int(luma(picture.data[1]))], "grey")
    same(try ImageFormat(.rgb, nhwc: false, .float32, []).dims(1, 2), [1, 3, 2, 1], "dims of planes")
    same(try ImageFormat(.rgb, nhwc: true, .float32, []).dims(1, 2), [1, 2, 1, 3], "dims of rows")
  }

  Checks.group("bytes stay bytes, half floats are halved") {
    let bytes = try ImageFormat(.rgb, nhwc: true, .uint8, ImageFormat.values(3, scale: 1)).tensor(picture, workers)
    same(bytes.read(UInt8.self, Array.init), [0x10, 0x20, 0x30, 0x40, 0x50, 0x60], "bytes")
    let halves = try ImageFormat(.rgb, nhwc: true, .float16, ImageFormat.values(3)).tensor(picture, workers)
    same(halves.read(Float16.self) { Float($0[5]) }, Float(Float16(Float(0x60) / 255)), "half")
    same(halves.bytes, 12, "size of the halves")
    same(problemOf { _ = try ImageFormat(.rgb, nhwc: true, .int64, []) }, .input, "whole numbers")
  }

  Checks.group("network values follow scale, mean, std and threshold") {
    func near(_ got: [Float], _ want: [Float], _ what: String) { check(zip(got, want).allSatisfy { abs($0 - $1) < 1e-6 }, "\(what): \(got)") }
    let v = ImageFormat.values(3, mean: [0.5, 0.25, 0], std: [0.5, 1, 2])
    near(v.map { $0[0] }, [-1, -0.25, 0], "black")
    near(v.map { $0[255] }, [1, 0.75, 0.5], "white")
    near(ImageFormat.values(3, mean: [0], std: [0.5]).map { $0[255] }, [2, 2, 2], "one number counts for all planes")
    let hard = ImageFormat.values(1, threshold: 128)[0]
    near([hard[0], hard[127], hard[128], hard[255]], [0, 0, 1, 1], "threshold")
  }

  func tensor(_ values: [Float], _ dims: [Int]) throws -> Tensor { try Tensors.create(Memory(values.withUnsafeBytes { Data($0) }), .float32, dims) }

  Checks.group("outputs become pictures whatever their layout") {
    let planes: [Float] = [0, 0.2, 0.4, 0.6, 0.8, 1] // R R G G B B
    let pixels: [UInt32] = [0xff0066cc, 0xff3399ff]
    same(try Raster(tensor(planes, [1, 3, 1, 2])).picture(bgr: false, workers).pixels, pixels, "[1, C, H, W]")
    same(try Raster(tensor(planes, [3, 1, 2])).picture(bgr: false, workers).pixels, pixels, "[C, H, W]")
    same(try Raster(tensor([0, 0.4, 0.8, 0.2, 0.6, 1], [1, 1, 2, 3]), nhwc: true).picture(bgr: false, workers).pixels, pixels, "[1, H, W, C]")
    same(try Raster(tensor(planes, [1, 3, 1, 2])).picture(bgr: true, workers).pixels, [0xffcc6600, 0xffff9933], "bgr")
    same(try Raster(tensor([-1, 0.004, 3], [1, 1, 1, 3]), low: -1, high: 1).picture(bgr: false, workers).pixels, [grey(0), grey(128), grey(255)], "−1..1, and too large values are cut off")
    same(try Raster(tensor([.nan, .infinity, -.infinity], [1, 3])).map(workers).pixels, [grey(0), grey(255), grey(0)], "numbers that are none")
  }

  Checks.group("maps can be logits or have any range") {
    same(try Raster(tensor([-20, 0.01, 20], [1, 3]), sigmoid: true).map(workers).pixels, [grey(0), grey(128), grey(255)], "logits")
    same(try Raster(tensor([5, 6, 10], [1, 1, 1, 3]), stretch: true).map(workers).pixels, [grey(0), grey(51), grey(255)], "any range")
    same(try Raster(tensor([5, 5], [1, 1, 1, 2]), stretch: true).map(workers).pixels, [grey(0), grey(0)], "one value everywhere: black, not a division by zero")
  }

  Checks.group("what is not a picture is refused") {
    let eight = [Float](repeating: 0, count: 8)
    same(problemOf { _ = try Raster(tensor(eight, [2, 1, 2, 2])) }, .input, "two pictures")
    same(problemOf { _ = try Raster(tensor(eight, [8])) }, .input, "a list")
    same(problemOf { _ = try Raster(tensor([], [1, 0, 0])) }, .input, "nothing")
    same(problemOf { _ = try Raster(tensor(eight, [1, 2, 2, 2])).picture(bgr: false, workers) }, .input, "two planes")
  }

  Checks.group("tensors need the right number of bytes") {
    let bytes = try Memory(bytes: 24)
    same(try Tensors.create(bytes, .float32, [2, 3]).dims, [2, 3], "dims")
    for dims in [[2, 2], [-2, -3], [7], [Int.max, 2], [1 << 40, 1 << 40]] { same(problemOf { _ = try Tensors.create(bytes, .float32, dims) }, .input, "\(dims)") }
  }

  Checks.group("the best class of every step, the first one if several are equal") {
    let steps = 7
    let classes = 18710
    let want = [0, 5, 18709, 18000, 1, 2, 3]
    var scores = (0..<steps * classes).map { Float($0 * 7919 % 10007) / 10007 * 0.9 }
    for s in 0..<steps { scores[s * classes + want[s]] = 0.95 }
    scores[4 * classes + 900] = 0.95 // a tie
    let line = try Ocr.read(tensor(scores, [1, steps, classes]), steps)
    same(line.steps, 7, "steps")
    same(line.ids, [5, 18709, 18000, 1, 2, 3], "classes, without the blank")
    same(line.at, [1, 2, 3, 4, 5, 6], "where")
    same(line.probs, [Float](repeating: 0.95, count: 6), "probabilities")
    for n in [1, 15, 16, 17, 40] {
      for top in 0..<n {
        let list = (0..<n).map { Float($0 == top ? 2 : -Double($0)) }
        same(Ocr.largest(list, n).index, top, "\(top) of \(n)")
      }
    }
    same(Ocr.largest([.nan, .nan], 2).index, 0, "no number at all")
    same(problemOf { _ = try Ocr.read(tensor(scores, [1, classes, steps]), steps) }, .model, "another network")
  }

  Checks.group("numbers that do not fit do not end the app") {
    same([toByte(-1.0), toByte(0.5), toByte(1.5), toByte(254.5), toByte(1e30), toByte(Double.nan)], [0, 0, 2, 254, 255, 0], "bytes")
    same([rounded(0.5), rounded(-0.5), rounded(2.4999), rounded(0.49999999999999994), rounded(.nan)], [1, 0, 2, 0, 0], "rounding")
    check(rounded(1e300) > 1 << 40 && rounded(-.infinity) < -(1 << 40), "huge")
    check(isNear(5, -9) && !isNear(.nan) && !isNear(1, 1e7), "near")
  }
}

func workersChecks() {
  Checks.group("every item once, and a worker does one thing at a time") {
    let runs = Counter(500)
    let busy = Counter(4)
    try Workers(4).each(500) { item, worker in
      check(busy.add(worker, 1) == 1, "worker \(worker) does two things")
      _ = runs.add(item, 1)
      usleep(20)
      _ = busy.add(worker, -1)
    }
    check(runs.all.allSatisfy { $0 == 1 }, "\(runs.all)")
  }

  Checks.group("a limit is kept") {
    let seen = Counter(4)
    try Workers(4).each(100, limit: 2) { _, worker in
      _ = seen.add(worker, 1)
      usleep(500)
    }
    check(seen.all[2] == 0 && seen.all[3] == 0 && seen.all[1] > 0, "\(seen.all)")
  }

  Checks.group("an error stops the others and arrives after they have stopped") {
    let c = Counter(2) // started, running
    let e = problemOf {
      try Workers(4).each(1000) { item, _ in
        _ = c.add(0, 1)
        _ = c.add(1, 1)
        defer { _ = c.add(1, -1) }
        usleep(2000)
        if item == 10 { throw InferenceError(.write, "broken") }
      }
    }
    same(e, .write, "error")
    same(c.all[1], 0, "still running")
    check(c.all[0] < 50, "\(c.all[0]) of 1000 were started")
  }

  Checks.group("a cancelled job starts nothing more") {
    let job = Job()
    let done = Counter(1)
    let e = problemOf {
      try Workers(3).each(1000, check: job.check) { item, _ in
        _ = done.add(0, 1)
        if item == 5 { job.cancel() }
        usleep(1000)
      }
    }
    same(e, .cancelled, "error")
    check(1...20 ~= done.all[0], "\(done.all[0]) of 1000")
  }

  Checks.group("bands cover all rows once") {
    for rows in [1, 31, 33, 1000, 1001] {
      let hits = Counter(rows)
      Workers(3).bands(rows) { for y in $0 { _ = hits.add(y, 1) } }
      check(hits.all.allSatisfy { $0 == 1 }, "\(rows) rows")
    }
  }

  Checks.group("threads suit the cores") {
    func suits(_ count: Int, _ fast: Int, _ threads: Int, _ lines: Int) {
      let c = Cores(count: count, fast: fast)
      same([c.threads, c.lines], [threads, lines], "\(count) cores, \(fast) fast")
    }
    suits(1, 1, 1, 1)
    suits(2, 2, 2, 2)
    suits(6, 2, 2, 4) // every iPhone since the 8
    suits(8, 4, 4, 6) // iPads
    suits(10, 4, 4, 6)
    let here = Cores.ofThisPhone
    check(here.count >= here.fast && here.fast >= 1, "\(here)")
  }

  Checks.group("progress is not reported too often, but the end always is") {
    let reports = Counter(1)
    let last = Box(0.0)
    let job = Job { done in
      _ = reports.add(0, 1)
      last.value = done
    }
    for i in 1...100_000 { job.progress(i, of: 100_000) }
    same(last.value, 1, "the end")
    check(reports.all[0] < 100, "\(reports.all[0]) reports")
  }
}

func filesChecks(_ temporary: URL) {
  let files = FileManager.default

  Checks.group("a long document does not fill the cache") {
    let folder = temporary.appendingPathComponent("results")
    let results = ResultFiles(folder)
    let saved = try (0..<40).map { try results.save(Data([UInt8($0)])) }
    same(Set(try files.contentsOfDirectory(atPath: folder.path)), Set(saved.suffix(ResultFiles.keepNumbers).map(\.lastPathComponent)), "files")
    same(try Data(contentsOf: saved.last!), Data([39]), "the last one")
  }

  Checks.group("leftovers of the last start go, new pictures stay") {
    let folder = temporary.appendingPathComponent("leftovers")
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    for name in ["old.jpg", "new.jpg", "map.bin"] { try Data([1]).write(to: folder.appendingPathComponent(name)) }
    try files.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -25 * 3600)], ofItemAtPath: folder.appendingPathComponent("old.jpg").path)
    let made = try ResultFiles(folder).save(Data([1]))
    same(Set(try files.contentsOfDirectory(atPath: folder.path)), ["new.jpg", made.lastPathComponent], "files")
  }

  Checks.group("a folder that cannot be written is a write error") {
    let file = temporary.appendingPathComponent("a file")
    try Data([1]).write(to: file)
    same(problemOf { _ = try ResultFiles(file).save(Data([1])) }, .write, "numbers")
    same(problemOf { _ = try ResultFiles(file).save(noise(4, 4), png: true, quality: 90) }, .write, "picture")
  }

  Checks.group("names of files") {
    same(try fileOf("file:///a/b%20c/%E7%99%BC%E7%A5%A8.jpg").path, "/a/b c/發票.jpg", "encoded")
    same(try fileOf("file:///a/發票 1.jpg").path, "/a/發票 1.jpg", "not encoded")
    same(try fileOf("file:///a/100%.jpg").path, "/a/100%.jpg", "a percent sign")
    same(try fileOf("/a/b c.jpg").path, "/a/b c.jpg", "a path")
    same(problemOf { _ = try fileOf("https://example.org/a.png") }, .input, "from the internet")
    same(problemOf { _ = try fileOf("file://") }, .input, "nothing")
  }
}

func modelStoreChecks(_ network: String, _ temporary: URL) throws {
  let broken = temporary.appendingPathComponent("broken.onnx")
  try Data((0..<100).map { UInt8($0) }).write(to: broken)
  let options = ModelOptions(threads: 1)

  func store(_ test: (ModelStore, _ wait: (Double) -> Void, _ opened: () -> [String]) throws -> Void) throws {
    let clock = Box(1000.0)
    let opened = Box<[String]>([])
    try test(ModelStore({ source in
      opened.value.append(source)
      if source == "missing" { throw InferenceError(.model, "not there") }
      return source == "broken" ? broken.path : network
    }, bundled: ["inside": ("asset:///a.onnx", options)], now: { clock.value }), { clock.value += $0 }, { opened.value })
  }

  Checks.group("an idle network is freed and comes back by itself") {
    try store { s, wait, opened in
      weak var first: Session?
      first = try s.load("a", "file", options).session
      wait(100)
      _ = try s.load("b", "file", options)
      wait(50)
      same(s.releaseIdle(120), 1, "still there") // only a was idle for that long
      same(s.loaded, ["b"], "loaded")
      check(first == nil, "its memory is still in use")
      _ = try s.get("a")
      same(opened().count, 3, "opened")
    }
  }

  Checks.group("using a network keeps it") {
    try store { s, wait, _ in
      let a = try s.load("a", "file", options).session
      wait(100)
      check(try s.get("a").session === a, "another one")
      wait(100)
      s.touch("a")
      wait(100)
      s.releaseIdle(150)
      check(try s.get("a").session === a, "freed too early")
    }
  }

  Checks.group("loading again only does something when something changed") {
    try store { s, _, opened in
      let a = try s.load("a", "file", options).session
      check(try s.load("a", "file", options).session === a, "loaded again")
      check(try s.load("a", "file", ModelOptions(threads: 2)).session !== a, "other options")
      _ = try s.load("a", "other", ModelOptions(threads: 2))
      same(opened(), ["file", "file", "other"], "opened")
    }
  }

  Checks.group("networks of the app need no loading") {
    try store { s, _, opened in
      same(try s.get("inside").session.inputs.map(\.name), ["x"], "inputs")
      s.release("inside")
      _ = try s.get("inside")
      same(opened(), ["asset:///a.onnx", "asset:///a.onnx"], "opened")
    }
  }

  Checks.group("a network that cannot be loaded is not remembered") {
    try store { s, _, _ in
      for source in ["broken", "missing"] {
        same(problemOf { _ = try s.load("x", source, options) }, .model, source)
        do { _ = try s.get("x"); Checks.fail("\(source) is known") } catch { check("\(error)".contains("not loaded"), "\(error)") }
      }
    }
  }

  Checks.group("released means unknown") {
    try store { s, _, _ in
      _ = try s.load("a", "file", options)
      s.release("a")
      s.release("a")
      same(problemOf { _ = try s.get("a") }, .model, "a")
      _ = try s.load("b", "file", options)
      s.releaseAll()
      same(s.loaded, [], "loaded")
      same(problemOf { _ = try s.get("b") }, .model, "b")
    }
  }
}

final class Box<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var held: T
  init(_ value: T) { held = value }
  var value: T {
    get { lock.withLock { held } }
    set { lock.withLock { held = newValue } }
  }
}

final class Counter: @unchecked Sendable {
  private let lock = NSLock()
  private var counts: [Int]
  init(_ n: Int) { counts = [Int](repeating: 0, count: n) }
  func add(_ i: Int, _ n: Int) -> Int {
    lock.withLock {
      counts[i] += n
      return counts[i]
    }
  }
  var all: [Int] { lock.withLock { counts } }
}
