import Foundation

/// What a call that has to fail gives as its code.
func problemOf(_ work: () throws -> Void) -> Problem? {
  do { try work(); return nil } catch { return problem(of: error) }
}

/// Every pixel different; the same picture as `noise` in scripts/golden.ts.
func noise(_ width: Int, _ height: Int) -> Bitmap {
  var seed: UInt32 = 1
  func next() -> UInt32 {
    seed = (seed &* 1103515245 &+ 12345) & 0x7fffffff
    return seed >> 16 & 255
  }
  return bitmap(width, height) { _, _ in
    let rgb = next() << 16 | next() << 8 | next()
    _ = next() // opacity there
    return opaque | rgb
  }
}

func bitmap(_ width: Int, _ height: Int, _ pixel: (Int, Int) -> UInt32) -> Bitmap {
  let b = try! Bitmap(width, height)
  for y in 0..<height { for x in 0..<width { b.data[y * width + x] = pixel(x, y) } }
  return b
}

func grey(_ v: Int) -> UInt32 { opaque | UInt32(v) * 0x010101 }

extension Bitmap {
  var pixels: [UInt32] { Array(UnsafeBufferPointer(start: data, count: count)) }
  var rgb: [UInt8] { pixels.flatMap { [UInt8(red($0)), UInt8(green($0)), UInt8(blue($0))] } }
}
