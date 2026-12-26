import CoreGraphics
import CoreImage
import CoreVideo
import Foundation
import QuartzCore
import Vision

/// One code: its kind as JavaScript knows it, the text, and its corners as fractions of the picture, from
/// the code's own top left on.
struct ReadCode: Equatable, Sendable {
  var type: String
  var text: String
  var corners: [CGPoint]
  /// Bars: at best one check digit stands between a wrong reading and the list. The others find and
  /// correct their own reading errors.
  var bars: Bool
}

/// Reads codes with Vision, which is part of iOS and works offline.
struct CodeReader: Sendable {
  /// "maxicode" is missing: Vision does not know it. UPC-A comes as an EAN-13 that starts with 0.
  static let kinds: [String: [VNBarcodeSymbology]] = [
    "qr": [.qr, .microQR],
    "aztec": [.aztec],
    "datamatrix": [.dataMatrix],
    "pdf417": [.pdf417, .microPDF417],
    "code128": [.code128],
    "code39": [.code39, .code39FullASCII],
    "code93": [.code93, .code93i],
    "codabar": [.codabar],
    "itf14": [.i2of5, .itf14],
    "ean13": [.ean13],
    "ean8": [.ean8],
    "upc_a": [.ean13],
    "upc_e": [.upce]
  ]
  private static let square: Set<VNBarcodeSymbology> = [.qr, .microQR, .aztec, .dataMatrix, .pdf417, .microPDF417]
  private static let most = 8

  let wanted: Set<String>
  private let symbologies: [VNBarcodeSymbology]

  /// Kinds it does not know are ignored.
  init(_ kinds: [String]) {
    wanted = Set(kinds).intersection(CodeReader.kinds.keys)
    let supported = (try? VNDetectBarcodesRequest().supportedSymbologies()) ?? []
    symbologies = Set(wanted.flatMap { CodeReader.kinds[$0] ?? [] }).filter(supported.contains).sorted { $0.rawValue < $1.rawValue }
  }

  /// Corners are fractions of the frame as it is. Vision still wants to know how it has to be turned: it finds
  /// the corners of bars best when they stand upright.
  func read(_ frame: CVPixelBuffer, rotation: Int) -> [ReadCode] {
    let orientation: CGImagePropertyOrientation = [90: .right, 180: .down, 270: .left][rotation] ?? .up
    return read(VNImageRequestHandler(cvPixelBuffer: frame, orientation: orientation), uprightToNative(rotation))
  }

  func read(_ picture: CGImage) -> [ReadCode] { read(VNImageRequestHandler(cgImage: picture), .identity) }

  /// For a picture that does not come again. Vision overlooks small codes on a large page: when it finds
  /// nothing, it looks at the page's parts, which overlap so that none cuts through every code.
  func readThoroughly(_ picture: CGImage) -> [ReadCode] {
    var codes = read(picture)
    let (width, height) = (CGFloat(picture.width), CGFloat(picture.height))
    if !codes.isEmpty || max(width, height) < 1000 { return codes }
    let part = 0.6
    for (x, y) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
      let place = CGAffineTransform(a: part, b: 0, c: 0, d: part, tx: CGFloat(x) * (1 - part), ty: CGFloat(y) * (1 - part))
      let area = CGRect(x: place.tx * width, y: place.ty * height, width: part * width, height: part * height)
      guard let piece = picture.cropping(to: area) else { continue }
      for code in read(VNImageRequestHandler(cgImage: piece), place) where !codes.contains(where: { $0.type == code.type && $0.text == code.text }) { codes.append(code) }
    }
    return Array(codes.prefix(CodeReader.most))
  }

  private func read(_ handler: VNImageRequestHandler, _ place: CGAffineTransform) -> [ReadCode] {
    if symbologies.isEmpty { return [] }
    let request = VNDetectBarcodesRequest()
    request.symbologies = symbologies
    guard (try? handler.perform([request])) != nil else { return [] }
    var codes: [ReadCode] = []
    for seen in request.results ?? [] {
      guard let text = CodeText.of(seen), !text.isEmpty, let (type, own) = name(seen.symbology, text) else { continue }
      // (Vision counts from the bottom)
      let corners = [seen.topLeft, seen.topRight, seen.bottomRight, seen.bottomLeft].map { CGPoint(x: $0.x, y: 1 - $0.y).applying(place) }
      let code = ReadCode(type: type, text: own, corners: corners, bars: !CodeReader.square.contains(seen.symbology))
      if !codes.contains(where: { $0.type == code.type && $0.text == code.text }) { codes.append(code) }
    }
    return Array(codes.prefix(CodeReader.most))
  }

  private func name(_ symbology: VNBarcodeSymbology, _ text: String) -> (String, String)? {
    if symbology == .ean13 {
      if text.count == 13, text.hasPrefix("0"), wanted.contains("upc_a") { return ("upc_a", String(text.dropFirst())) }
      return wanted.contains("ean13") ? ("ean13", text) : nil
    }
    let kind = wanted.first { $0 != "upc_a" && CodeReader.kinds[$0]!.contains(symbology) }
    return kind.map { ($0, text) }
  }
}

/// A code that was read: how often, and how often in a row it was not since.
private struct Held {
  var code: ReadCode
  var reads = 1
  var misses = 0

  /// A QR code corrects itself, bars don't: half of them cut off can still make a valid number. Only what
  /// is read again counts.
  var sure: Bool { !code.bars || reads >= CodeTracker.reads }
}

/// Which codes are in view. Speaks up when the set changes or one of them has moved.
struct CodeTracker {
  /// Passes that have to read bars alike before they are told.
  static let reads = 3
  private static let misses = 8
  /// Further than a hand's tremble, measured by the size of the code itself.
  private static let still = 0.04

  private var held: [Held] = []
  private var told: [ReadCode] = []

  /// The codes in view, nil when there is nothing new to say. `shape`: height ÷ width of the frame.
  mutating func see(_ codes: [ReadCode], shape: CGFloat) -> [ReadCode]? {
    func size(_ c: [CGPoint]) -> CGFloat { max(away(c[0], c[1]), away(c[0], c[3])) }
    func away(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, (a.y - b.y) * shape) }
    func middle(_ c: [CGPoint]) -> CGPoint { CGPoint(x: c.reduce(0) { $0 + $1.x } / 4, y: c.reduce(0) { $0 + $1.y } / 4) }

    for code in codes {
      guard let i = held.firstIndex(where: { $0.code.type == code.type && $0.code.text == code.text }) else {
        held.append(Held(code: code))
        continue
      }
      held[i].reads += 1
      held[i].misses = 0
      let still = size(code.corners) * CodeTracker.still
      if zip(held[i].code.corners, code.corners).contains(where: { abs($0.x - $1.x) > still || abs($0.y - $1.y) * shape > still }) { held[i].code = code }
    }
    // A code is easily missed for a frame while the phone moves: only believe in a loss after a few.
    held = held.compactMap { h in
      if codes.contains(where: { $0.type == h.code.type && $0.text == h.code.text }) { return h }
      var h = h
      h.misses += 1
      return h.misses >= (h.sure ? CodeTracker.misses : CodeTracker.reads) ? nil : h
    }
    // Of two readings of the same bars the one that came more often is right.
    let sure = held.filter { h in
      h.sure && !held.contains { other in
        other.reads > h.reads && other.code.bars && h.code.bars && away(middle(other.code.corners), middle(h.code.corners)) < max(size(other.code.corners), size(h.code.corners)) / 2
      }
    }
    return tell(sure.map(\.code))
  }

  /// The camera stopped: what is in view when it starts again is news.
  mutating func forget() -> [ReadCode]? {
    held = []
    return tell([])
  }

  private mutating func tell(_ codes: [ReadCode]) -> [ReadCode]? {
    if codes == told { return nil }
    told = codes
    return codes
  }
}

/// Reads codes next to the page finder: on a queue of its own, a few times a second, so that the outline
/// keeps the full frame rate.
final class CodeWatcher: @unchecked Sendable {
  private static let every = 0.12

  private let work = DispatchQueue(label: "freedomscan.camera.codes", qos: .utility, autoreleaseFrequency: .workItem)
  private let onCodes: @Sendable ([ReadCode]) -> Void
  private let lock = NSLock()
  /// Guarded by the lock.
  private var kinds: [String] = []
  private var busy = false
  private var started = 0.0
  /// These belong to the queue.
  private var reader: (kinds: [String], reader: CodeReader)?
  private var tracker = CodeTracker()

  init(_ onCodes: @escaping @Sendable ([ReadCode]) -> Void) { self.onCodes = onCodes }

  func watch(_ kinds: [String]) {
    let changed = lock.withLock {
      defer { self.kinds = kinds }
      return self.kinds != kinds
    }
    if changed, kinds.isEmpty { forget() }
  }

  func forget() {
    work.async { if let codes = self.tracker.forget() { self.onCodes(codes) } }
  }

  func offer(_ frame: CVPixelBuffer, rotation: Int) {
    let now = CACurrentMediaTime()
    let kinds = lock.withLock { () -> [String]? in
      if self.kinds.isEmpty || busy || now - started < CodeWatcher.every { return nil }
      busy = true
      started = now
      return self.kinds
    }
    guard let kinds else { return }
    let picture = Frame(frame)
    work.async {
      self.read(picture.buffer, rotation, kinds)
      self.lock.withLock { self.busy = false }
    }
  }

  private func read(_ frame: CVPixelBuffer, _ rotation: Int, _ kinds: [String]) {
    if reader?.kinds != kinds { reader = (kinds, CodeReader(kinds)) }
    let start = CACurrentMediaTime()
    let codes = reader!.reader.read(frame, rotation: rotation)
    CameraStats.shared.barcode(ms: (CACurrentMediaTime() - start) * 1000)
    let shape = CGFloat(CVPixelBufferGetHeight(frame)) / CGFloat(max(CVPixelBufferGetWidth(frame), 1))
    // (switched off while it was at work)
    let wanted = lock.withLock { !self.kinds.isEmpty }
    if wanted, let news = tracker.see(codes, shape: shape) { onCodes(news) }
  }
}

/// A camera frame on its way to another queue: nobody writes into it any more.
struct Frame: @unchecked Sendable {
  let buffer: CVPixelBuffer
  init(_ buffer: CVPixelBuffer) { self.buffer = buffer }
}
