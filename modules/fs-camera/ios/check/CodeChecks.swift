import CoreGraphics
import CoreVideo
import Foundation

private let every = Array(CodeReader.kinds.keys)

private func encoded(_ text: String, _ encoding: CFStringEncodings) -> Data {
  (text as NSString).data(using: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(encoding.rawValue)))!
}

/// `folder`: the pictures of codes that were made for Android, if they are there.
func codeChecks(_ folder: URL?) {
  Checks.group("codes of every kind, upright and turned") {
    let samples: [(kind: String, text: String, picture: CGImage)] = [
      ("qr", "https://www.example.com/menu?table=4", Symbols.qr(Data("https://www.example.com/menu?table=4".utf8))),
      ("aztec", "Aztec ticket", Symbols.made("CIAztecCodeGenerator", Data("Aztec ticket".utf8))),
      ("datamatrix", "123456", Symbols.picture(Symbols.dataMatrix(), module: 8, height: 8, quiet: 5)),
      ("pdf417", "M1WANG/HSIAOMING", Symbols.made("CIPDF417BarcodeGenerator", Data("M1WANG/HSIAOMING".utf8), scale: 3)),
      ("code128", "Scan-128", Symbols.made("CICode128BarcodeGenerator", Data("Scan-128".utf8))),
      ("code39", "SCAN-39 A", Symbols.bars(Symbols.code39("SCAN-39 A"))),
      ("code93", "SCAN 93", Symbols.bars(Symbols.code93("SCAN 93"))),
      ("codabar", "A40156B", Symbols.bars(Symbols.codabar("A40156B"))),
      ("itf14", "15400141288763", Symbols.bars(Symbols.itf("15400141288763"))),
      ("ean13", "4710088432339", Symbols.bars(Symbols.ean13("4710088432339"))),
      ("ean8", "96385074", Symbols.bars(Symbols.ean8("96385074"))),
      ("upc_a", "036000291452", Symbols.bars(Symbols.ean13("0036000291452"))),
      ("upc_e", "01234565", Symbols.bars(Symbols.upcE("01234565")))
    ]
    same(Set(samples.map(\.kind)), Set(every), "all kinds are tried")
    for s in samples {
      for turn in [0, 90, 180, 270] {
        let picture = turned(s.picture, turn)
        // The sensor's frame of a phone held upright, with the code upright on the screen, and the others.
        let found = CodeReader(every).read(cameraFrame(picture), rotation: (360 - turn) % 360)
        same(found.map { "\($0.type) \($0.text)" }, ["\(s.kind) \(s.text)"], "\(s.kind) turned by \(turn)°")
        // Its corners lie around it: all four quarters of the picture have one.
        if let c = found.first?.corners { same(Set(c.map { "\($0.x < 0.5 ? "left" : "right") \($0.y < 0.5 ? "top" : "bottom")" }).count, 4, "corners of \(s.kind) at \(turn)°: \(text(c))") }
      }
      same(CodeReader([s.kind]).read(s.picture).map(\.text), [s.text], "\(s.kind) alone")
      same(CodeReader(every.filter { $0 != s.kind && !(s.kind == "upc_a" && $0 == "ean13") }).read(s.picture).map(\.type), [], "\(s.kind) when nobody wants it")
    }
    same(CodeReader(["ean13"]).read(samples[11].picture).map(\.text), ["0036000291452"], "a UPC-A is an EAN-13 too")
    same(CodeReader([]).read(samples[0].picture), [], "no kinds")
    same(CodeReader(["maxicode", "nonsense"]).wanted, [], "kinds that Vision does not know")
    same(CodeReader(["qr"]).read(Scene().picture), [], "no code at all")
  }

  Checks.group("texts of codes in the encodings of Taiwan, China, Japan and Europe") {
    func said(_ bytes: Data) -> String? { CodeReader(["qr"]).read(Symbols.qr(bytes)).first?.text }
    let goods = ["紅茶", "可樂", "牛奶", "白米", "飲料", "御飯糰", "茶葉蛋", "美式咖啡(大)", "衛生紙", "高麗菜", "停車費", "二代健保", "影印", "塑膠袋", "麵包", "口罩"]
    for name in goods {
      let line = "**\(name):1:25"
      same(said(encoded(line, .big5)), line, "Big5")
      same(said(Data(line.utf8)), line, "UTF-8")
    }
    for name in ["红茶", "可乐", "牛奶", "饮料", "茶叶蛋", "增值税", "停车费", "巧克力", "酸奶", "北京市有限公司"] {
      let line = "**\(name):1:25"
      same(said(encoded(line, .GB_18030_2000)), line, "GB 18030")
    }
    for line in ["Café für 5 °C", "MÄRZ 25°C 30°F", "Größe: 5 µm", "ÉCOLE À PARIS", "Preis £5 ©Foo §5"] { same(said(line.data(using: .isoLatin1)!), line, "Latin letters") }
    for line in ["カタカナと漢字", "株式会社テスト"] { same(said(line.data(using: .shiftJIS)!), line, "Japanese") }
    for line in ["12345678901234567890", "HELLO WORLD $5", "1", String(repeating: "https://example.com/", count: 40)] { same(said(Data(line.utf8)), line, "plain") }
    // The few that are common characters in both.
    let (pineapple, apple) = (Array(encoded("鳳梨", .big5)), Array(encoded("苹果", .GB_18030_2000)))
    same([CodeText.guess(pineapple, simplified: false), CodeText.guess(apple, simplified: true)], ["鳳梨", "苹果"], "what the owner of the phone reads")
    same(CodeText.guess(Array("plain".utf8)), nil, "nothing to guess")
    same(CodeText.guess([0xE9]), "é", "a single letter")
    same(CodeText.guess([0xA4, 0xA4, 0xA4]), nil, "half a character")
  }

  Checks.group("the bits of a QR code") {
    // Mode, count, content; as in the standard's own example "01234567" and "AC-42".
    func bits(_ s: String) -> Data {
      let all = Array(s.filter { $0 != " " })
      return Data(stride(from: 0, to: all.count, by: 8).map { i in UInt8(String(all[i..<min(i + 8, all.count)]).padding(toLength: 8, withPad: "0", startingAt: 0), radix: 2)! })
    }
    func text(_ s: String, _ version: Int = 1) -> String? { CodeText.qrBytes(bits(s), version: version).map { String(decoding: $0, as: UTF8.self) } }
    same(text("0001 0000001000 0000001100 0101011001 1000011 0000"), "01234567", "digits")
    same(text("0010 000000101 00111001110 11100111001 000010 0000"), "AC-42", "letters")
    same(text("0100 00000010 01000001 01000010 0000"), "AB", "bytes")
    same(text("0100 0000000000000010 01000001 01000010 0000", 10), "AB", "bytes of a larger code")
    same(text("0001 0000000001 0111 0100 00000001 01000001 0000"), "7A", "two parts")
    same(text("0011 0001000100000000 0100 00000001 01000001 0000"), "A", "one of several codes")
    same(text("0111 00011010 0100 00000001 01000001 0000"), nil, "a named encoding is Vision's")
    same(text("0100 11111111 01000001"), nil, "cut off")
    same(text("0001 0000000011 01"), nil, "cut off in digits")
  }

  Checks.group("codes in view: told once, bars only after three equal readings") {
    func code(_ text: String, _ x: Double = 0.3, bars: Bool = false, size: Double = 0.2) -> ReadCode {
      ReadCode(type: bars ? "ean13" : "qr", text: text, corners: [CGPoint(x: x, y: 0.3), CGPoint(x: x + size, y: 0.3), CGPoint(x: x + size, y: 0.3 + size), CGPoint(x: x, y: 0.3 + size)], bars: bars)
    }
    var t = CodeTracker()
    same(t.see([], shape: 0.75), nil, "nothing is no news")
    same(t.see([code("a")], shape: 0.75)?.map(\.text), ["a"], "at once")
    same(t.see([code("a", 0.302)], shape: 0.75), nil, "a tremble")
    same(t.see([code("a", 0.33)], shape: 0.75)?.first?.corners[0].x, 0.33, "it moved")
    same(t.see([code("a", 0.33), code("b", 0.6)], shape: 0.75)?.map(\.text), ["a", "b"], "one more")
    for i in 1...7 { same(t.see([code("b", 0.6)], shape: 0.75), nil, "missed \(i) times") }
    same(t.see([code("b", 0.6)], shape: 0.75)?.map(\.text), ["b"], "gone after eight")
    same(t.forget(), [], "the camera stopped")
    same(t.forget(), nil, "told already")

    var b = CodeTracker()
    same([b.see([code("471", bars: true)], shape: 0.75), b.see([code("471", bars: true)], shape: 0.75)], [nil, nil], "not sure yet")
    same(b.see([code("471", bars: true)], shape: 0.75)?.map(\.text), ["471"], "the third time")
    // Another reading of the same bars, less often.
    for _ in 0..<4 { _ = b.see([code("471", bars: true)], shape: 0.75) }
    for _ in 0..<4 { same(b.see([code("977", 0.31, bars: true)], shape: 0.75), nil, "a rarer reading in the same place") }
    var c = CodeTracker()
    for i in 0..<30 { same(c.see([code("wrong\(i)", bars: true)], shape: 0.75), nil, "a new number every time") }
    var d = CodeTracker()
    for _ in 0..<3 { _ = d.see([code("1", 0.1, bars: true)], shape: 0.75) }
    for i in 0..<3 { same(d.see([code("1", 0.1, bars: true), code("2", 0.6, bars: true)], shape: 0.75)?.map(\.text), i == 2 ? ["1", "2"] : nil, "two bars side by side") }
  }

  Checks.group("the watcher looks a few times a second and tells what it sees") {
    let told = Told()
    let watcher = CodeWatcher { told.add($0) }
    let frame = cameraFrame(turned(Symbols.qr(Data("live".utf8)), 270, longest: 900))
    func play(_ seconds: Double, until: () -> Bool = { false }) {
      let end = Date(timeIntervalSinceNow: seconds)
      while Date() < end, !until() {
        watcher.offer(frame, rotation: 90)
        Thread.sleep(forTimeInterval: 1 / 30.0)
      }
    }
    CameraStats.shared.reset()
    play(0.3)
    same(told.all.count, 0, "nobody asked")
    watcher.watch(["qr"])
    play(10) { !told.all.isEmpty } // (the very first time Vision has to be loaded)
    play(0.6)
    same(told.all.map { $0.map(\.text) }, [["live"]], "told once")
    check((CameraStats.shared.read()["barcodeMsP50"] ?? 0) > 0, "its time is measured")
    watcher.watch([])
    play(0.3)
    same(told.all.map { $0.map(\.text) }, [["live"], []], "switched off: nothing in view")
  }

  Checks.group("codes in files: small ones on a page, sizes, corners") {
    let small = drawing(2480, 3508) { g in
      g.setFillColor(red: 0.96, green: 0.96, blue: 0.95, alpha: 1)
      g.fill(CGRect(x: 0, y: 0, width: 2480, height: 3508))
      g.setFillColor(red: 0.2, green: 0.2, blue: 0.2, alpha: 1)
      for y in 0..<50 { for x in 0..<40 where (x * 7 + y * 3) % 11 > 2 { g.fill(CGRect(x: 200 + x * 50, y: 300 + y * 50, width: 38, height: 26)) } }
      let bars = Symbols.bars(Symbols.ean13("4710088432339"))
      g.translateBy(x: 1700, y: 3000 + 98)
      g.scaleBy(x: 1, y: -1)
      g.interpolationQuality = .high
      g.draw(bars, in: CGRect(x: 0, y: 0, width: 177, height: 98)) // 15 mm wide
    }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("發票 \(UUID().uuidString).jpg")
    defer { try? FileManager.default.removeItem(at: file) }
    save(small, file)
    let found = try Pictures.codes(file.absoluteString, every, side: 3000)
    same(found.map { $0["text"] as? String }, ["4710088432339"], "a small code on a large page")
    if let c = quad(found.first?["corners"]) { check(c.allSatisfy { 0.68...0.76 ~= $0.x && 0.85...0.89 ~= $0.y }, "its corners: \(text(c))") }
    same(Set(found.first?.keys.map { $0 } ?? []), ["type", "text", "corners"], "what JavaScript gets")
    same(try Pictures.codes(file.absoluteString, every, side: 400).count, 0, "from far away nobody can read it")
    same(try Pictures.codes(file.path, every, side: .nan).count, 1, "a plain path, and a size that is none")
    // A photo that lies on its side in the file.
    save(turned(Scene(page: false).picture, 0), file)
    let lying = turned(placed(Symbols.qr(Data("lying".utf8))), 270)
    save(lying, file, orientation: 6)
    let up = try Pictures.codes(file.absoluteString, ["qr"], side: 1600)
    if let c = quad(up.first?["corners"]) { check(c[0].x < 0.35 && c[0].y < 0.35 && c[2].x < 0.6 && c[2].y < 0.6, "upright corners: \(text(c))") } else { check(false, "not read") }
    for bad in ["content://x/1", "https://example.com/a.jpg", "file:///no/such/picture.jpg", ""] {
      do {
        _ = try Pictures.codes(bad, every, side: 1000)
        check(false, "\(bad) was read")
      } catch { check(!error.localizedDescription.isEmpty, "no reason for \(bad)") }
    }
  }

  guard let folder, FileManager.default.fileExists(atPath: folder.path) else { return }
  Checks.group("the pictures that the app makes, also small") {
    let wanted = ["url": 1, "fake": 1, "wifi": 1, "contact": 1, "event": 1, "ean": 1, "one": 1, "onewifi": 1, "many": 4]
    for (name, count) in wanted.sorted(by: { $0.key < $1.key }) {
      let path = folder.appendingPathComponent("\(name).png").path
      for side in [3000.0, 420] + (["url", "fake", "wifi"].contains(name) ? [230.0] : []) {
        if count > 1 || name.hasPrefix("one"), side < 1000 { continue }
        same(try Pictures.codes(path, every, side: side).count, count, "\(name) at \(Int(side))")
      }
    }
  }
}

/// On a page of 1000 × 1400 near its top left.
private func placed(_ code: CGImage) -> CGImage {
  drawing(1000, 1400) { g in
    g.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    g.fill(CGRect(x: 0, y: 0, width: 1000, height: 1400))
    g.translateBy(x: 100, y: 500)
    g.scaleBy(x: 1, y: -1)
    g.draw(code, in: CGRect(x: 0, y: 0, width: 400, height: 400))
  }
}

private final class Told: @unchecked Sendable {
  private let lock = NSLock()
  private var sets: [[ReadCode]] = []
  var all: [[ReadCode]] { lock.withLock { sets } }
  func add(_ codes: [ReadCode]) { lock.withLock { sets.append(codes) } }
}
