import CoreGraphics
import CoreImage
import Foundation

/// Draws one code of every kind that the module reads. Two-dimensional ones come from Core Image, bars from
/// the tables of their standards.
enum Symbols {
  /// One row of dark and light modules, or several.
  static func picture(_ rows: [[Bool]], module: Int, height: Int, quiet: Int = 10) -> CGImage {
    let (width, tall) = ((rows[0].count + 2 * quiet) * module, rows.count * height + 2 * quiet * module)
    return drawing(width, tall) { g in
      g.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
      g.fill(CGRect(x: 0, y: 0, width: width, height: tall))
      g.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
      for (y, row) in rows.enumerated() {
        for (x, dark) in row.enumerated() where dark { g.fill(CGRect(x: (quiet + x) * module, y: quiet * module + y * height, width: module, height: height)) }
      }
    }
  }

  static func made(_ filter: String, _ message: Data, scale: CGFloat = 5, quiet: CGFloat = 40) -> CGImage {
    let f = CIFilter(name: filter)!
    f.setValue(message, forKey: "inputMessage")
    let code = f.outputImage!.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    let area = code.extent.insetBy(dx: -quiet, dy: -quiet)
    return CIContext().createCGImage(code.composited(over: CIImage(color: .white).cropped(to: area)), from: area)!
  }

  static func qr(_ text: Data, scale: CGFloat = 5) -> CGImage { made("CIQRCodeGenerator", text, scale: scale) }

  static func bars(_ modules: String, module: Int = 3) -> CGImage { picture([modules.map { $0 == "1" }], module: module, height: 60 * module) }

  // EAN and UPC: digits of seven modules in three alphabets.
  private static let odd = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"]
  private static let parity = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]
  private static func l(_ d: Int) -> String { odd[d] }
  private static func r(_ d: Int) -> String { String(odd[d].map { $0 == "0" ? "1" : "0" }) }
  private static func g(_ d: Int) -> String { String(r(d).reversed()) }
  private static func digits(_ s: String) -> [Int] { s.map { $0.wholeNumberValue! } }

  static func ean13(_ s: String) -> String {
    let d = digits(s)
    let left = zip(d[1...6], parity[d[0]]).map { $1 == "L" ? l($0) : g($0) }.joined()
    return "101" + left + "01010" + d[7...12].map(r).joined() + "101"
  }

  static func ean8(_ s: String) -> String {
    let d = digits(s)
    return "101" + d[0...3].map(l).joined() + "01010" + d[4...7].map(r).joined() + "101"
  }

  /// Eight digits: 0, six, and the check digit of the long form.
  static func upcE(_ s: String) -> String {
    let d = digits(s)
    let even = ["GGGLLL", "GGLGLL", "GGLLGL", "GGLLLG", "GLGGLL", "GLLGGL", "GLLLGG", "GLGLGL", "GLGLLG", "GLLGLG"][d[7]]
    return "101" + zip(d[1...6], even).map { $1 == "L" ? l($0) : g($0) }.joined() + "010101"
  }

  /// Interleaved 2 of 5: bars and gaps of two digits woven into each other.
  static func itf(_ s: String) -> String {
    let wide = ["00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"].map { $0.map { $0 == "1" } }
    let d = digits(s)
    var out = "1010"
    for i in stride(from: 0, to: d.count, by: 2) {
      for (bar, gap) in zip(wide[d[i]], wide[d[i + 1]]) { out += (bar ? "111" : "1") + (gap ? "000" : "0") }
    }
    return out + "11101"
  }

  static func code39(_ s: String) -> String {
    let letters = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. *")
    // Nine elements, wide ones marked.
    let wide = [
      "000110100", "100100001", "001100001", "101100000", "000110001", "100110000", "001110000", "000100101", "100100100", "001100100",
      "100001001", "001001001", "101001000", "000011001", "100011000", "001011000", "000001101", "100001100", "001001100", "000011100",
      "100000011", "001000011", "101000010", "000010011", "100010010", "001010010", "000000111", "100000110", "001000110", "000010110",
      "110000001", "011000001", "111000000", "010010001", "110010000", "011010000", "010000101", "110000100", "011000100", "010010100"
    ]
    return "*\(s)*".map { c in
      wide[letters.firstIndex(of: c)!].enumerated().map { i, w in String(repeating: i % 2 == 0 ? "1" : "0", count: w == "1" ? 3 : 1) }.joined()
    }.joined(separator: "0")
  }

  static func code93(_ s: String) -> String {
    let letters = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%")
    let table = [
      "100010100", "101001000", "101000100", "101000010", "100101000", "100100100", "100100010", "101010000", "100010010", "100001010",
      "110101000", "110100100", "110100010", "110010100", "110010010", "110001010", "101101000", "101100100", "101100010", "100110100",
      "100011010", "101011000", "101001100", "101000110", "100101100", "100010110", "110110100", "110110010", "110101100", "110100110",
      "110010110", "110011010", "101101100", "101100110", "100110110", "100111010", "100101110", "111010100", "111010010", "111001010",
      "101101110", "101110110", "110101110", "100100110", "111011010", "111010110", "100110010"
    ]
    var values = s.map { letters.firstIndex(of: $0)! }
    for most in [20, 15] { values.append(values.reversed().enumerated().reduce(0) { $0 + ($1.offset % most + 1) * $1.element } % 47) }
    let edge = "101011110"
    return edge + values.map { table[$0] }.joined() + edge + "1"
  }

  static func codabar(_ s: String) -> String {
    let letters = Array("0123456789-$:/.+ABCD")
    // Seven elements, wide ones marked.
    let wide = [
      "0000011", "0000110", "0001001", "1100000", "0010010", "1000010", "0100001", "0100100", "0110000", "1001000",
      "0001100", "0011000", "1000101", "1010001", "1010100", "0010101", "0011010", "0101001", "0001011", "0001110"
    ]
    return s.map { c in
      wide[letters.firstIndex(of: c)!].enumerated().map { i, w in String(repeating: i % 2 == 0 ? "1" : "0", count: w == "1" ? 3 : 1) }.joined()
    }.joined(separator: "0")
  }

  /// The example of the standard: "123456" in 10 × 10 modules.
  static func dataMatrix() -> [[Bool]] {
    let words = [142, 164, 186, 114, 25, 5, 88, 102]
    let n = 8
    var bits = [[Bool?]](repeating: [Bool?](repeating: nil, count: n), count: n)
    func put(_ row: Int, _ col: Int, _ at: Int, _ bit: Int) {
      var (row, col) = (row, col)
      if row < 0 { (row, col) = (row + n, col + 4 - (n + 4) % 8) }
      if col < 0 { (row, col) = (row + 4 - (n + 4) % 8, col + n) }
      bits[row][col] = words[at] >> (8 - bit) & 1 == 1
    }
    var (at, row, col) = (0, 4, 0)
    func shape(_ row: Int, _ col: Int) {
      for (i, (r, c)) in [(-2, -2), (-2, -1), (-1, -2), (-1, -1), (-1, 0), (0, -2), (0, -1), (0, 0)].enumerated() { put(row + r, col + c, at, i + 1) }
      at += 1
    }
    repeat {
      if row == n + 4, col == 2 {
        for (i, (r, c)) in [(n - 1, 0), (n - 1, n - 1), (0, n - 3), (0, n - 2), (0, n - 1), (1, n - 3), (1, n - 2), (1, n - 1)].enumerated() { put(r, c, at, i + 1) }
        at += 1
      }
      repeat {
        if row < n, col >= 0, bits[row][col] == nil { shape(row, col) }
        (row, col) = (row - 2, col + 2)
      } while row >= 0 && col < n
      (row, col) = (row + 1, col + 3)
      repeat {
        if row >= 0, col < n, bits[row][col] == nil { shape(row, col) }
        (row, col) = (row + 2, col - 2)
      } while row < n && col >= 0
      (row, col) = (row + 3, col + 1)
    } while row < n || col < n
    // Solid on the left and below, dotted above and on the right.
    return (0..<n + 2).map { y in
      (0..<n + 2).map { x in
        if x == 0 || y == n + 1 { return true }
        if y == 0 { return x % 2 == 0 }
        if x == n + 1 { return y % 2 == 1 }
        return bits[y - 1][x - 1] ?? false
      }
    }
  }
}
