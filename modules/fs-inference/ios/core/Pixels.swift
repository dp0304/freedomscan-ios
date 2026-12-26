import Foundation

/// An opaque picture, read as 0xAARRGGBB. Several threads read at the same time.
protocol Pixels: AnyObject, Sendable {
  var width: Int { get }
  var height: Int { get }
  /// Copies a rectangle that lies inside the picture to `out`, `stride` numbers per row.
  func read(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ out: UnsafeMutablePointer<UInt32>, _ stride: Int)
}

/// A picture that can be written to.
protocol Canvas: Pixels {
  func write(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ from: UnsafePointer<UInt32>, _ stride: Int)
}

/// Pixels in memory, row by row.
final class Bitmap: Canvas {
  let width: Int
  let height: Int
  private let memory: Memory
  var data: UnsafeMutablePointer<UInt32> { memory.pointer(UInt32.self) }
  var count: Int { width * height }

  /// Empty: all numbers are 0.
  init(_ width: Int, _ height: Int) throws {
    self.width = width
    self.height = height
    memory = try Memory(bytes: width * height * 4)
  }

  func read(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ out: UnsafeMutablePointer<UInt32>, _ stride: Int) {
    for r in 0..<h { memcpy(out + r * stride, data + (y + r) * width + x, w * 4) }
  }

  func write(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ from: UnsafePointer<UInt32>, _ stride: Int) {
    for r in 0..<h { memcpy(data + (y + r) * width + x, from + r * stride, w * 4) }
  }
}

/// Part of a picture in pixels of the upright picture; may stick out (edges repeat).
struct Area: Equatable, Sendable {
  var x: Double
  var y: Double
  var width: Double
  var height: Double
}

let opaque: UInt32 = 0xff00_0000

@inline(__always) func red(_ p: UInt32) -> UInt32 { p &>> 16 & 255 }
@inline(__always) func green(_ p: UInt32) -> UInt32 { p &>> 8 & 255 }
@inline(__always) func blue(_ p: UInt32) -> UInt32 { p & 255 }

/// Like storing into a `Uint8ClampedArray`: round half to even, clamp.
@inline(__always) func toByte(_ v: Double) -> UInt32 { v >= 255 ? 255 : v > 0 ? UInt32(v.rounded(.toNearestOrEven)) : 0 }
@inline(__always) func toByte(_ v: Float) -> UInt32 { v >= 255 ? 255 : v > 0 ? UInt32(v.rounded(.toNearestOrEven)) : 0 }

// Scaling, with the numbers of `packages/imaging/src/internal/resample.ts`: area average when
// shrinking, bilinear when growing. Networks notice how their input was scaled, and equal numbers
// make the implementations comparable. So the arithmetic is the same down to the order of the
// additions, which decides about ties. `check/` compares them (golden.txt).

/// What each output sample of one axis covers when shrinking: first and last source sample, and how
/// much of those two.
private struct Coverage {
  private(set) var first: [Int] = []
  private(set) var last: [Int] = []
  private(set) var firstWeight: [Double] = []
  private(set) var lastWeight: [Double] = []

  init(_ sourceSize: Int, _ size: Int, _ start: Double, _ length: Double) {
    let scale = length / Double(size)
    for i in 0..<size {
      let a = start + Double(i) * scale
      let b = a + scale
      let from = min(sourceSize - 1, Int((a + 1e-9).rounded(.down)))
      // The sample that b falls into, unless b lies on its border.
      let to = min(sourceSize - 1, max(from, Int((b - 1e-9).rounded(.up)) - 1))
      first.append(from)
      last.append(to)
      firstWeight.append(to == from ? b - a : Double(from + 1) - a)
      lastWeight.append(to == from ? 0 : b - Double(to))
    }
  }
}

/// Which source samples make up each output sample of one axis, and how much of each: the general case.
private struct AxisPlan {
  /// Where each output sample starts in the two lists below.
  private(set) var offset: [Int] = [0]
  private(set) var index: [Int] = []
  private(set) var weight: [Float] = []

  init(_ sourceSize: Int, _ size: Int, _ start: Double, _ length: Double) {
    let scale = length / Double(size)
    func clamp(_ j: Int) -> Int { min(max(j, 0), sourceSize - 1) }
    for i in 0..<size {
      if scale > 1 {
        let a = start + Double(i) * scale
        let b = a + scale
        var own: [(index: Int, weight: Double)] = []
        var sum = 0.0
        for j in Int(a.rounded(.down))..<Int(b.rounded(.up)) {
          let overlap = min(b, Double(j) + 1) - max(a, Double(j))
          if overlap <= 1e-9 { continue }
          let jj = clamp(j)
          if own.last?.index == jj { own[own.count - 1].weight += overlap } else { own.append((jj, overlap)) }
          sum += overlap
        }
        for part in own {
          index.append(part.index)
          weight.append(Float(part.weight / sum))
        }
      } else {
        let c = start + (Double(i) + 0.5) * scale - 0.5
        let j0 = c.rounded(.down)
        let f = c - j0
        let a = clamp(Int(j0))
        let b = clamp(Int(j0) + 1)
        if a == b || f < 1e-6 {
          index.append(f > 1 - 1e-6 ? b : a)
          weight.append(1)
        } else {
          index += [a, b]
          weight += [Float(1 - f), Float(f)]
        }
      }
      offset.append(index.count)
    }
  }
}

extension Pixels {
  /// `area` of the picture (all of it by default) at `width` × `height`. Same result as `resize` in TypeScript.
  func resized(_ width: Int, _ height: Int, _ workers: Workers, _ area: Area? = nil) throws -> Bitmap {
    let area = area ?? Area(x: 0, y: 0, width: Double(self.width), height: Double(self.height))
    let out = try Bitmap(width, height)
    let inside = area.x >= 0 && area.y >= 0 && area.x + area.width <= Double(self.width) && area.y + area.height <= Double(self.height)
    if width == self.width && height == self.height && inside && area.width == Double(width) && area.height == Double(height) {
      read(0, 0, width, height, out.data, width)
    } else if inside && area.width >= Double(width) && area.height >= Double(height) {
      let across = Coverage(self.width, width, area.x, area.width)
      let down = Coverage(self.height, height, area.y, area.height)
      let norm = Double(width) / area.width * (Double(height) / area.height)
      workers.bands(height) { shrinkRows(self, across, down, norm, $0, out) }
    } else {
      let across = AxisPlan(self.width, width, area.x, area.width)
      let down = AxisPlan(self.height, height, area.y, area.height)
      workers.bands(height) { stretchRows(self, across, down, $0, out) }
    }
    return out
  }
}

/// Some rows of a smaller output.
private func shrinkRows(_ source: Pixels, _ across: Coverage, _ down: Coverage, _ norm: Double, _ rows: Range<Int>, _ out: Bitmap) {
  let width = out.width
  let n = width * 3
  let left = across.first[0]
  let span = across.last[width - 1] - left + 1
  withRoom(UInt32.self, span) { pixels in
    withRoom(Double.self, n * 2) { row in
      let sum = row + n
      // The source row in `row`. Neighbouring output rows share at most one.
      var held = -1
      for y in rows {
        sum.update(repeating: 0, count: n)
        let y0 = down.first[y]
        let y1 = down.last[y]
        for j in y0...y1 {
          if held != j {
            source.read(left, j, span, 1, pixels, span)
            sumCells(pixels, across, left, row)
            held = j
          }
          let k = j == y0 ? down.firstWeight[y] : j == y1 ? down.lastWeight[y] : 1
          if k == 1 { for i in 0..<n { sum[i] += row[i] } } else { for i in 0..<n { sum[i] += row[i] * k } }
        }
        let line = out.data + y * width
        for x in 0..<width {
          line[x] = opaque | toByte(sum[x &* 3] * norm) &<< 16 | toByte(sum[x &* 3 &+ 1] * norm) &<< 8 | toByte(sum[x &* 3 &+ 2] * norm)
        }
      }
    }
  }
}

/// One source row summed up per output pixel. Only the two pixels at the rim of a cell need a weight.
private func sumCells(_ pixels: UnsafePointer<UInt32>, _ cells: Coverage, _ left: Int, _ out: UnsafeMutablePointer<Double>) {
  cells.first.withUnsafeBufferPointer { first in
    cells.last.withUnsafeBufferPointer { last in
      cells.firstWeight.withUnsafeBufferPointer { firstWeight in
        cells.lastWeight.withUnsafeBufferPointer { lastWeight in
          for i in 0..<first.count {
            var x = first[i] - left
            let end = last[i] - left
            var p = pixels[x]
            var k = firstWeight[i]
            var r = Double(red(p)) * k
            var g = Double(green(p)) * k
            var b = Double(blue(p)) * k
            if end > x {
              p = pixels[end]
              k = lastWeight[i]
              r += Double(red(p)) * k
              g += Double(green(p)) * k
              b += Double(blue(p)) * k
              x += 1
              while x < end {
                // Red and blue in two halves of one number; 256 pixels at most fit into 16 bits.
                let stop = min(x + 256, end)
                var redBlue: UInt32 = 0
                var greens: UInt32 = 0
                while x < stop {
                  p = pixels[x]
                  redBlue &+= p & 0xff00ff
                  greens &+= green(p)
                  x &+= 1
                }
                r += Double(redBlue &>> 16)
                g += Double(greens)
                b += Double(redBlue & 0xffff)
              }
            }
            out[i &* 3] = r
            out[i &* 3 &+ 1] = g
            out[i &* 3 &+ 2] = b
          }
        }
      }
    }
  }
}

/// Some rows in the general case.
private func stretchRows(_ source: Pixels, _ px: AxisPlan, _ py: AxisPlan, _ rows: Range<Int>, _ out: Bitmap) {
  let width = out.width
  let n = width * 3
  // Columns that are used at all: a crop reads only its own part of each row.
  let left = px.index.min()!
  let span = px.index.max()! - left + 1
  withRoom(UInt32.self, span) { row in
    withRoom(Float.self, n * 3) { room in
      let sum = room + 2 * n
      // The last two source rows, scaled horizontally. Neighbouring output rows share at most two of them.
      var a = room
      var b = room + n
      var rowA = -1
      var rowB = -1
      for y in rows {
        sum.update(repeating: 0, count: n)
        for k in py.offset[y]..<py.offset[y + 1] {
          let j = py.index[k]
          let scaled: UnsafeMutablePointer<Float>
          if j == rowA {
            scaled = a
          } else if j == rowB {
            scaled = b
          } else {
            // Replace the older one.
            swap(&a, &b)
            rowA = rowB
            rowB = j
            source.read(left, j, span, 1, row, span)
            scaleRow(row, px, left, width, b)
            scaled = b
          }
          let w = Double(py.weight[k])
          for i in 0..<n { sum[i] = Float(Double(sum[i]) + Double(scaled[i]) * w) }
        }
        let line = out.data + y * width
        for x in 0..<width {
          line[x] = opaque | toByte(sum[x &* 3]) &<< 16 | toByte(sum[x &* 3 &+ 1]) &<< 8 | toByte(sum[x &* 3 &+ 2])
        }
      }
    }
  }
}

private func scaleRow(_ row: UnsafePointer<UInt32>, _ px: AxisPlan, _ left: Int, _ width: Int, _ out: UnsafeMutablePointer<Float>) {
  px.offset.withUnsafeBufferPointer { offset in
    px.index.withUnsafeBufferPointer { index in
      px.weight.withUnsafeBufferPointer { weight in
        for i in 0..<width {
          var r = 0.0
          var g = 0.0
          var b = 0.0
          for k in offset[i]..<offset[i + 1] {
            let p = row[index[k] - left]
            let w = Double(weight[k])
            r += Double(red(p)) * w
            g += Double(green(p)) * w
            b += Double(blue(p)) * w
          }
          out[i &* 3] = Float(r)
          out[i &* 3 &+ 1] = Float(g)
          out[i &* 3 &+ 2] = Float(b)
        }
      }
    }
  }
}
