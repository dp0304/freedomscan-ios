import CoreImage
import Foundation
import Vision

/// The text of a code. Codes carry bytes, and few say in which encoding. Vision guesses UTF-8, Japanese or
/// Latin letters, never Chinese, so the Big5 names of goods on Taiwan's e-invoices and the GB ones of
/// China would come out as nonsense or not at all.
enum CodeText {
  static func of(_ seen: VNBarcodeObservation) -> String? {
    if let code = seen.barcodeDescriptor as? CIQRCodeDescriptor, let bytes = qrBytes(code.errorCorrectedPayload, version: code.symbolVersion), let text = guess(bytes) { return text }
    return seen.payloadStringValue
  }

  /// What Vision gets wrong: Big5, GB 18030, and Latin letters that it takes for Japanese ones ("25 °C").
  /// Nil when it may decide. `simplified`: what the owner of the phone reads, for the few short words that
  /// are something in both kinds of Chinese.
  static func guess(_ bytes: [UInt8], simplified: Bool = CodeText.simplified) -> String? {
    if !bytes.contains(where: { $0 >= 0x80 }) || String(bytes: bytes, encoding: .utf8) != nil { return nil }
    let big5 = share(bytes, trails: [0x40...0x7E, 0xA1...0xFE], common: [0xA1...0xC6])
    let gb = share(bytes, trails: [0xA1...0xFE], common: [0xA1...0xA3, 0xB0...0xD7])
    let best = max(big5, gb)
    if best < 0.75 {
      let alone = !zip(bytes, bytes.dropFirst()).contains { $0 >= 0x80 && $1 >= 0x80 }
      return alone ? String(bytes: bytes, encoding: .windowsCP1252) : nil
    }
    let encoding = gb == best && (big5 < best || simplified) ? CFStringEncodings.GB_18030_2000 : .big5
    return String(bytes: bytes, encoding: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(encoding.rawValue))))
  }

  /// The part of the two-byte characters that are common ones; 0 when some are none at all. Letters with
  /// accents and signs like "°C" look like such characters too, but stand alone.
  private static func share(_ bytes: [UInt8], trails: [ClosedRange<UInt8>], common: [ClosedRange<UInt8>]) -> Double {
    var (pairs, usual, row, longest, i) = (0, 0, 0, 0, 0)
    while i < bytes.count {
      if bytes[i] < 0x80 {
        row = 0
        i += 1
        continue
      }
      guard i + 1 < bytes.count, 0xA1...0xF9 ~= bytes[i], trails.contains(where: { $0 ~= bytes[i + 1] }) else { return 0 }
      pairs += 1
      row += 1
      longest = max(longest, row)
      if common.contains(where: { $0 ~= bytes[i] }) { usual += 1 }
      i += 2
    }
    return longest > 1 ? Double(usual) / Double(pairs) : 0
  }

  private static var simplified: Bool { Locale.preferredLanguages.first { $0.hasPrefix("zh") }?.contains("Hans") ?? false }

  /// The bytes in a QR code's data; nil for the kinds of content that say what they are (Japanese, a named
  /// encoding) and for anything broken.
  static func qrBytes(_ data: Data, version: Int) -> [UInt8]? {
    var bits = Bits(data)
    let size = version < 10 ? 0 : version < 27 ? 1 : 2
    var out: [UInt8] = []
    while bits.left >= 4 {
      switch bits.next(4) {
      case 0: return out
      case 1: // digits, three at a time
        guard var count = bits.next([10, 12, 14][size]) else { return nil }
        while count > 0 {
          let digits = min(count, 3)
          guard let n = bits.next([4, 7, 10][digits - 1]) else { return nil }
          out += String(format: "%0\(digits)d", n).utf8
          count -= digits
        }
      case 2: // digits, capitals and some signs, two at a time
        let letters = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:".utf8)
        guard var count = bits.next([9, 11, 13][size]) else { return nil }
        while count > 0 {
          guard let n = bits.next(count > 1 ? 11 : 6), n < (count > 1 ? 45 * 45 : 45) else { return nil }
          out += count > 1 ? [letters[n / 45], letters[n % 45]] : [letters[n]]
          count -= min(count, 2)
        }
      case 4:
        guard let count = bits.next(size == 0 ? 8 : 16), bits.left >= 8 * count else { return nil }
        for _ in 0..<count { out.append(UInt8(bits.next(8)!)) }
      case 3: // one of several codes that belong together
        if bits.next(16) == nil { return nil }
      default: return nil
      }
    }
    return out
  }

  private struct Bits {
    private let data: [UInt8]
    private var at = 0
    var left: Int { data.count * 8 - at }

    init(_ data: Data) { self.data = Array(data) }

    mutating func next(_ count: Int) -> Int? {
      if left < count { return nil }
      var value = 0
      for i in at..<at + count { value = value << 1 | Int(data[i / 8] >> (7 - i % 8)) & 1 }
      at += count
      return value
    }
  }
}
