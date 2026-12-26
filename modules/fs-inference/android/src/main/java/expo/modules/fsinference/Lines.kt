package expo.modules.fsinference

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Text lines as input for the recogniser: `lineWidth`, `Pyramid` and `lineBatch` of
 * `packages/ocr/src/recognize.ts`, with the same numbers.
 */
internal object Lines {
  const val HEIGHT = 48
  /** Network pixels per output step. */
  const val STEP = 8
  /** Longer lines are squeezed. */
  const val MAX_WIDTH = 3200
  /** Lines are read from the picture in pieces, so a long skewed line does not need its whole bounding box in memory. */
  private const val PIECE = 256

  /** (v/255 − 0.5) / 0.5 */
  private val NORM = FloatArray(256) { (it / 127.5 - 1).toFloat() }

  /** Width at 48 px height of a quad (x, y of four corners; the first edge is the reading direction). */
  fun width(q: DoubleArray, o: Int = 0): Int {
    val length = hypot(q[o + 2] - q[o], q[o + 3] - q[o + 1])
    return max(STEP.toDouble(), min(MAX_WIDTH.toDouble(), ceil(HEIGHT * length / max(thickness(q, o), 1.0)))).toInt()
  }

  fun thickness(q: DoubleArray, o: Int = 0): Double = hypot(q[o + 6] - q[o], q[o + 7] - q[o + 1])

  /** Tensor width: whole steps. */
  fun paddedWidth(width: Int): Int = (width + STEP - 1) / STEP * STEP

  /** Scratch memory of one thread. */
  class Scratch {
    var pixels = IntArray(0)
    var tensor = FloatArray(0)
    fun pixels(n: Int): IntArray = if (pixels.size >= n) pixels else IntArray(n).also { pixels = it }
    fun tensor(n: Int): FloatArray = if (tensor.size >= n) tensor else FloatArray(n).also { tensor = it }
  }

  /**
   * One line as [3, 48, padded] planes in B, G, R order in `scratch.tensor`; the columns after
   * [width] are mid grey (0). Bilinear, from a page that is small enough not to alias.
   */
  fun sample(page: Pyramid, q: DoubleArray, o: Int, width: Int, padded: Int, scratch: Scratch): FloatArray {
    val plane = HEIGHT * padded
    val out = scratch.tensor(3 * plane)
    if (padded > width) java.util.Arrays.fill(out, 0, 3 * plane, 0f)
    val level = page.level(thickness(q, o) / HEIGHT)
    val image = level.image
    val scale = level.scale
    val w = image.width
    val h = image.height
    val maxX = (w - 1).toDouble()
    val maxY = (h - 1).toDouble()
    val ox = q[o] * scale - 0.5
    val oy = q[o + 1] * scale - 0.5
    val ux = (q[o + 2] - q[o]) * scale / width
    val uy = (q[o + 3] - q[o + 1]) * scale / width
    val vx = (q[o + 6] - q[o]) * scale / HEIGHT
    val vy = (q[o + 7] - q[o + 1]) * scale / HEIGHT
    var x0 = 0
    while (x0 < width) {
      val x1 = min(width, x0 + PIECE)
      // The positions are linear in x and y, so the piece's corners bound it.
      val ax = ox + vx * 0.5 + ux * (x0 + 0.5)
      val bx = ox + vx * 0.5 + ux * (x1 - 0.5)
      val ay = oy + vy * 0.5 + uy * (x0 + 0.5)
      val by = oy + vy * 0.5 + uy * (x1 - 0.5)
      val dx = vx * (HEIGHT - 1)
      val dy = vy * (HEIGHT - 1)
      // One pixel of slack: the loop below adds the same terms in another order.
      val left = clamp(floor(min(min(ax, bx), min(ax + dx, bx + dx))).toInt() - 1, w)
      val top = clamp(floor(min(min(ay, by), min(ay + dy, by + dy))).toInt() - 1, h)
      val right = clamp(floor(max(max(ax, bx), max(ax + dx, bx + dx))).toInt() + 2, w)
      val bottom = clamp(floor(max(max(ay, by), max(ay + dy, by + dy))).toInt() + 2, h)
      val stride = right - left + 1
      val rows = bottom - top + 1
      val d = scratch.pixels(stride * rows)
      image.read(left, top, stride, rows, d, 0, stride)
      for (y in 0 until HEIGHT) {
        val rx = ox + vx * (y + 0.5) + ux * 0.5
        val ry = oy + vy * (y + 0.5) + uy * 0.5
        val row = y * padded
        for (x in x0 until x1) {
          var fx = rx + ux * x
          var fy = ry + uy * x
          fx = if (fx < 0) 0.0 else if (fx > maxX) maxX else fx
          fy = if (fy < 0) 0.0 else if (fy > maxY) maxY else fy
          val xi = fx.toInt()
          val yi = fy.toInt()
          val tx = fx - xi
          val ty = fy - yi
          val p = (yi - top) * stride + xi - left
          val px = if (xi + 1 < w) p + 1 else p
          val below = if (yi + 1 < h) stride else 0
          val c00 = d[p]
          val c01 = d[px]
          val c10 = d[p + below]
          val c11 = d[px + below]
          val w00 = (1 - tx) * (1 - ty)
          val w01 = tx * (1 - ty)
          val w10 = (1 - tx) * ty
          val w11 = tx * ty
          val r = (c00 ushr 16 and 255) * w00 + (c01 ushr 16 and 255) * w01 + (c10 ushr 16 and 255) * w10 + (c11 ushr 16 and 255) * w11
          val g = (c00 ushr 8 and 255) * w00 + (c01 ushr 8 and 255) * w01 + (c10 ushr 8 and 255) * w10 + (c11 ushr 8 and 255) * w11
          val b = (c00 and 255) * w00 + (c01 and 255) * w01 + (c10 and 255) * w10 + (c11 and 255) * w11
          out[row + x] = NORM[(b + 0.5).toInt()]
          out[row + plane + x] = NORM[(g + 0.5).toInt()]
          out[row + 2 * plane + x] = NORM[(r + 0.5).toInt()]
        }
      }
      x0 = x1
    }
    return out
  }

  private fun clamp(v: Int, size: Int): Int = if (v < 0) 0 else if (v >= size) size - 1 else v
}

/** The page and its half, quarter … sizes: large print is sampled from a smaller one. */
internal class Pyramid(page: Pixels, private val workers: Workers) {
  class Level(val image: Pixels, val scale: Double)

  private val levels = arrayListOf(Level(page, 1.0))

  /** Builds what lines of this thickness need. Call before lines are sampled on several threads. */
  fun prepare(thickness: Double) {
    level(thickness / Lines.HEIGHT)
  }

  /** The page at a size where neighbouring samples are at most 1.6 px apart; [step] is their distance on the page. */
  fun level(step: Double): Level = synchronized(levels) {
    var k = 0
    while (step / (1 shl k) > 1.6 && k < 5) k++
    for (i in levels.size..k) {
      val previous = levels[i - 1].image
      if (previous.width < 64 || previous.height < 64) {
        k = i - 1
        break
      }
      val half = previous.resized(max(1, previous.width shr 1), max(1, previous.height shr 1), workers)
      levels += Level(half, half.width.toDouble() / levels[0].image.width)
    }
    levels[k]
  }
}
