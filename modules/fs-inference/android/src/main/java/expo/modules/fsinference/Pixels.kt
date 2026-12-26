package expo.modules.fsinference

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** An opaque picture, read as 0xAARRGGBB. Several threads read at the same time. */
internal interface Pixels {
  val width: Int
  val height: Int

  /** Copies a rectangle that lies inside the picture to [out], [stride] entries per row. */
  fun read(x: Int, y: Int, w: Int, h: Int, out: IntArray, offset: Int, stride: Int)
}

internal class ArrayPixels(override val width: Int, override val height: Int, val data: IntArray) : Pixels {
  override fun read(x: Int, y: Int, w: Int, h: Int, out: IntArray, offset: Int, stride: Int) {
    for (r in 0 until h) System.arraycopy(data, (y + r) * width + x, out, offset + r * stride, w)
  }
}

/** Part of a picture in pixels of the upright picture; may stick out (edges repeat). */
internal data class Area(val x: Double, val y: Double, val width: Double, val height: Double)

/*
 * Scaling, with the numbers of `packages/imaging/src/internal/resample.ts`: area average when
 * shrinking, bilinear when growing. Networks notice how their input was scaled, and equal numbers
 * make the two implementations comparable. So the arithmetic is the same down to the order of the
 * additions, which decides about ties. `ResampleTest` compares both.
 */

/** What each output sample of one axis covers when shrinking: first and last source sample, and how much of those two. */
private class Coverage(sourceSize: Int, size: Int, start: Double, length: Double) {
  val first = IntArray(size)
  val last = IntArray(size)
  val firstWeight = DoubleArray(size)
  val lastWeight = DoubleArray(size)

  init {
    val scale = length / size
    for (i in 0 until size) {
      val a = start + i * scale
      val b = a + scale
      val from = min(sourceSize - 1, floor(a + 1e-9).toInt())
      // The sample that b falls into, unless b lies on its border.
      val to = min(sourceSize - 1, max(from, ceil(b - 1e-9).toInt() - 1))
      first[i] = from
      last[i] = to
      firstWeight[i] = if (to == from) b - a else from + 1 - a
      lastWeight[i] = if (to == from) 0.0 else b - to
    }
  }
}

/** Which source samples make up each output sample of one axis, and how much of each: the general case. */
private class AxisPlan private constructor(private val offset: IntArray, val index: IntArray, val weight: FloatArray) {
  fun from(i: Int): Int = offset[i]
  fun to(i: Int): Int = offset[i + 1]

  companion object {
    fun of(sourceSize: Int, size: Int, start: Double, length: Double): AxisPlan {
      val scale = length / size
      val offset = IntArray(size + 1)
      val capacity = size * (if (scale > 1) ceil(scale).toInt() + 2 else 2)
      val index = IntArray(capacity)
      val weight = DoubleArray(capacity)
      var n = 0
      fun clamp(j: Int): Int = if (j < 0) 0 else if (j >= sourceSize) sourceSize - 1 else j
      for (i in 0 until size) {
        val o = n
        if (scale > 1) {
          val a = start + i * scale
          val b = a + scale
          var sum = 0.0
          for (j in floor(a).toInt() until ceil(b).toInt()) {
            val overlap = min(b, j + 1.0) - max(a, j.toDouble())
            if (overlap <= 1e-9) continue
            val jj = clamp(j)
            if (n > o && index[n - 1] == jj) {
              weight[n - 1] += overlap
            } else {
              index[n] = jj
              weight[n++] = overlap
            }
            sum += overlap
          }
          for (k in o until n) weight[k] /= sum
        } else {
          val c = start + (i + 0.5) * scale - 0.5
          val j0 = floor(c).toInt()
          val f = c - j0
          val a = clamp(j0)
          val b = clamp(j0 + 1)
          if (a == b || f < 1e-6) {
            index[n] = if (f > 1 - 1e-6) b else a
            weight[n++] = 1.0
          } else {
            index[n] = a
            weight[n++] = 1 - f
            index[n] = b
            weight[n++] = f
          }
        }
        offset[i + 1] = n
      }
      return AxisPlan(offset, index.copyOf(n), FloatArray(n) { weight[it].toFloat() })
    }
  }
}

/** [area] of the picture (all of it by default) at [width] × [height]. Same result as `resize` in TypeScript. */
internal fun Pixels.resized(width: Int, height: Int, workers: Workers, area: Area = Area(0.0, 0.0, this.width.toDouble(), this.height.toDouble())): ArrayPixels {
  val out = IntArray(width * height)
  val inside = area.x >= 0 && area.y >= 0 && area.x + area.width <= this.width && area.y + area.height <= this.height
  if (width == this.width && height == this.height && inside && area.width == width.toDouble() && area.height == height.toDouble()) {
    read(0, 0, width, height, out, 0, width)
  } else if (inside && area.width >= width && area.height >= height) {
    val across = Coverage(this.width, width, area.x, area.width)
    val down = Coverage(this.height, height, area.y, area.height)
    val norm = width / area.width * (height / area.height)
    workers.bands(height) { from, to -> shrinkRows(this, across, down, norm, width, from, to, out) }
  } else {
    val across = AxisPlan.of(this.width, width, area.x, area.width)
    val down = AxisPlan.of(this.height, height, area.y, area.height)
    // Columns that are used at all: a crop reads only its own part of each row.
    var left = Int.MAX_VALUE
    var right = 0
    for (j in across.index) {
      if (j < left) left = j
      if (j > right) right = j
    }
    workers.bands(height) { from, to -> stretchRows(this, across, down, left, right, width, from, to, out) }
  }
  return ArrayPixels(width, height, out)
}

/** Rows [from] until [to] of a smaller output. */
private fun shrinkRows(source: Pixels, across: Coverage, down: Coverage, norm: Double, width: Int, from: Int, to: Int, out: IntArray) {
  val left = across.first[0]
  val pixels = IntArray(across.last[width - 1] - left + 1)
  val row = DoubleArray(width * 3)
  val sum = DoubleArray(width * 3)
  // The source row in `row`. Neighbouring output rows share at most one.
  var held = -1
  for (y in from until to) {
    java.util.Arrays.fill(sum, 0.0)
    val y0 = down.first[y]
    val y1 = down.last[y]
    for (j in y0..y1) {
      if (held != j) {
        source.read(left, j, pixels.size, 1, pixels, 0, pixels.size)
        sumCells(pixels, across, left, row)
        held = j
      }
      val k = if (j == y0) down.firstWeight[y] else if (j == y1) down.lastWeight[y] else 1.0
      if (k == 1.0) for (i in sum.indices) sum[i] += row[i] else for (i in sum.indices) sum[i] += row[i] * k
    }
    var i = 0
    for (o in y * width until (y + 1) * width) {
      out[o] = (0xff shl 24) or (toByte(sum[i] * norm) shl 16) or (toByte(sum[i + 1] * norm) shl 8) or toByte(sum[i + 2] * norm)
      i += 3
    }
  }
}

/** One source row summed up per output pixel. Only the two pixels at the rim of a cell need a weight. */
private fun sumCells(pixels: IntArray, cells: Coverage, left: Int, out: DoubleArray) {
  val first = cells.first
  val last = cells.last
  var o = 0
  for (i in first.indices) {
    var x = first[i] - left
    val end = last[i] - left
    var p = pixels[x]
    var k = cells.firstWeight[i]
    var r = (p ushr 16 and 255) * k
    var g = (p ushr 8 and 255) * k
    var b = (p and 255) * k
    if (end > x) {
      p = pixels[end]
      k = cells.lastWeight[i]
      r += (p ushr 16 and 255) * k
      g += (p ushr 8 and 255) * k
      b += (p and 255) * k
      x++
      while (x < end) {
        // Red and blue in two halves of one number; 128 pixels at most keep it positive.
        val stop = min(x + 128, end)
        var redBlue = 0
        var green = 0
        while (x < stop) {
          p = pixels[x++]
          redBlue += p and 0xff00ff
          green += p ushr 8 and 255
        }
        r += redBlue ushr 16
        g += green
        b += redBlue and 0xffff
      }
    }
    out[o] = r
    out[o + 1] = g
    out[o + 2] = b
    o += 3
  }
}

/** Rows [from] until [to] in the general case. */
private fun stretchRows(source: Pixels, px: AxisPlan, py: AxisPlan, left: Int, right: Int, width: Int, from: Int, to: Int, out: IntArray) {
  val row = IntArray(right - left + 1)
  // The last two source rows, scaled horizontally. Neighbouring output rows share at most two of them.
  var a = FloatArray(width * 3)
  var b = FloatArray(width * 3)
  var rowA = -1
  var rowB = -1
  val sum = FloatArray(width * 3)
  for (y in from until to) {
    java.util.Arrays.fill(sum, 0f)
    for (k in py.from(y) until py.to(y)) {
      val j = py.index[k]
      val scaled: FloatArray
      if (j == rowA) {
        scaled = a
      } else if (j == rowB) {
        scaled = b
      } else {
        // Replace the older one.
        val old = a
        a = b
        rowA = rowB
        b = old
        rowB = j
        source.read(left, j, row.size, 1, row, 0, row.size)
        scaleRow(row, px, left, width, b)
        scaled = b
      }
      val w = py.weight[k].toDouble()
      for (i in sum.indices) sum[i] = (sum[i] + scaled[i] * w).toFloat()
    }
    var i = 0
    for (o in y * width until (y + 1) * width) {
      out[o] = (0xff shl 24) or (toByte(sum[i]) shl 16) or (toByte(sum[i + 1]) shl 8) or toByte(sum[i + 2])
      i += 3
    }
  }
}

private fun scaleRow(row: IntArray, px: AxisPlan, left: Int, width: Int, out: FloatArray) {
  val index = px.index
  val weight = px.weight
  var o = 0
  for (i in 0 until width) {
    var r = 0.0
    var g = 0.0
    var b = 0.0
    for (k in px.from(i) until px.to(i)) {
      val p = row[index[k] - left]
      val w = weight[k].toDouble()
      r += (p ushr 16 and 255) * w
      g += (p ushr 8 and 255) * w
      b += (p and 255) * w
    }
    out[o] = r.toFloat()
    out[o + 1] = g.toFloat()
    out[o + 2] = b.toFloat()
    o += 3
  }
}

/** Like storing into a `Uint8ClampedArray`: round half to even, clamp. */
internal fun toByte(v: Double): Int {
  val r = Math.rint(v).toInt()
  return if (r < 0) 0 else if (r > 255) 255 else r
}

internal fun toByte(v: Float): Int = toByte(v.toDouble())
