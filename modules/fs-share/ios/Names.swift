import Foundation

/// File names from outside, and names on their way out. The same rules as `Names.kt`.
enum Names {
  private static let maxBytes = 180

  /// One plain file name: no folders, nothing that hides what it is, not too long for any disk.
  static func safe(_ raw: String, fallback: String = "file") -> String {
    var kept = String.UnicodeScalarView()
    for s in raw.precomposedStringWithCanonicalMapping.unicodeScalars {
      switch s.value {
      case 0x2F, 0x5C:
        // Only what comes after the last "/" or "\".
        kept = String.UnicodeScalarView()
      case 0x202A...0x202E, 0x2066...0x2069, 0x200E, 0x200F:
        // Marks that turn the reading direction can make "exe.fdp" look like "pdf.exe".
        continue
      case 0..<0x20, 0x7F...0x9F, 0x3C, 0x3E, 0x3A, 0x22, 0x7C, 0x3F, 0x2A:
        kept.append("_")
      default:
        kept.append(s)
      }
    }
    var name = String(kept).trimmingCharacters(in: .whitespacesAndNewlines)
    while name.first == "." { name.removeFirst() }
    while name.last == "." || name.last == " " { name.removeLast() }
    return shorten(name.isEmpty ? fallback : name)
  }

  private static func shorten(_ name: String) -> String {
    if name.utf8.count <= maxBytes { return name }
    let (stem, ext) = split(name)
    var kept = Array(stem.unicodeScalars)
    var size = stem.utf8.count
    while kept.count > 1, size > maxBytes - ext.utf8.count {
      size -= String(Character(kept.removeLast())).utf8.count
    }
    var view = String.UnicodeScalarView()
    view.append(contentsOf: kept)
    return String(view).trimmingCharacters(in: .whitespaces) + ext
  }

  /// "a.b.pdf" → "a.b" and ".pdf".
  private static func split(_ name: String) -> (stem: String, ext: String) {
    guard let dot = name.lastIndex(of: "."), dot != name.startIndex, name.distance(from: dot, to: name.endIndex) <= 11 else { return (name, "") }
    return (String(name[..<dot]), String(name[dot...]))
  }

  /// "a.pdf", "a (2).pdf", "a (3).pdf"… `taken` holds names in lower case and gets the new one.
  static func unique(_ name: String, _ taken: inout Set<String>) -> String {
    let (stem, ext) = split(name)
    var out = name
    var n = 2
    while !taken.insert(out.lowercased()).inserted {
      out = "\(stem) (\(n))\(ext)"
      n += 1
    }
    return out
  }

  /// The header that names a download: plain letters for old programs, the real name for the others.
  static func disposition(_ name: String, inline: Bool) -> String {
    var plain = ""
    for s in name.unicodeScalars {
      let fine = (0x20...0x7E).contains(s.value) && s != "\"" && s != "\\" && s != "%" && s != ";"
      plain.unicodeScalars.append(fine ? s : "_")
    }
    return "\(inline ? "inline" : "attachment"); filename=\"\(plain)\"; filename*=UTF-8''\(percent(name))"
  }

  static func percent(_ text: String) -> String {
    let digits = Array("0123456789ABCDEF")
    var out = ""
    for b in text.utf8 {
      switch b {
      case 0x30...0x39, 0x41...0x5A, 0x61...0x7A, 0x2D, 0x2E, 0x5F, 0x7E:
        out.unicodeScalars.append(Unicode.Scalar(b))
      default:
        out.append("%")
        out.append(digits[Int(b >> 4)])
        out.append(digits[Int(b & 15)])
      }
    }
    return out
  }
}
