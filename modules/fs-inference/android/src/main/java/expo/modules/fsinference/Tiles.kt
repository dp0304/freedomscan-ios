package expo.modules.fsinference

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** A picture that can be written to. */
internal interface Canvas : Pixels {
  fun write(x: Int, y: Int, w: Int, h: Int, from: IntArray, offset: Int, stride: Int)
}

internal class ArrayCanvas(override val width: Int, override val height: Int, val data: IntArray = IntArray(width * height)) : Canvas {
  override fun read(x: Int, y: Int, w: Int, h: Int, out: IntArray, offset: Int, stride: Int) {
    for (r in 0 until h) System.arraycopy(data, (y + r) * width + x, out, offset + r * stride, w)
  }

  override fun write(x: Int, y: Int, w: Int, h: Int, from: IntArray, offset: Int, stride: Int) {
    for (r in 0 until h) System.arraycopy(from, offset + r * stride, data, (y + r) * width + x, w)
  }
}

/** Tiles of one axis. */
internal object Tiles {
  /**
   * Where tiles of [size] start so that they cover [total] with at least [overlap] in common. They
   * are spread evenly, so no tile sticks out and the last one has as much context as the others.
   * A picture smaller than one tile gets one tile that sticks out.
   */
  fun starts(total: Int, size: Int, overlap: Int): IntArray {
    if (total <= size) return intArrayOf(0)
    val step = size - overlap
    val n = (total - overlap + step - 1) / step
    return IntArray(n) { (it.toDouble() * (total - size) / (n - 1)).roundToInt() }
  }

  /**
   * Weight of a tile along one axis against the tile before it, per output pixel: 0 where the
   * earlier one is kept, 1 where this one is, and a ramp over the middle half of what they share.
   * The outer quarters are not used: close to its edge a network has seen only half of the
   * surroundings.
   */
  fun ramp(size: Int, shared: Int): FloatArray? {
    if (shared <= 0) return null
    val from = shared / 4.0
    val length = max(1.0, shared / 2.0)
    return FloatArray(size) { ((it + 0.5 - from) / length).coerceIn(0.0, 1.0).toFloat() }
  }

  /**
   * Lays [tile] over what is already on [canvas] at ([x], [y]); parts outside the canvas are cut
   * off. Tiles have to come row by row, left to right. [across] and [down] are the ramps against
   * the tiles to the left and above, [next] is the ramp of the tile to the right.
   *
   * Where four tiles meet, with ramps a (across) and b (down), they have to end up with the weights
   * (1−a)(1−b), a(1−b), (1−a)b and ab. As they are laid over each other, the lower left one needs
   * b(1−a)/(1−ab) for that. Plain b would let its right edge shine through.
   */
  fun blend(canvas: Canvas, tile: ArrayPixels, x: Int, y: Int, across: FloatArray?, down: FloatArray?, next: FloatArray?) {
    val w = min(tile.width, canvas.width - x)
    val h = min(tile.height, canvas.height - y)
    if (w <= 0 || h <= 0) return
    if (across == null && down == null) {
      canvas.write(x, y, w, h, tile.data, 0, tile.width)
      return
    }
    // How much of each column the tile to the right takes over.
    val taken = next?.let { ramp -> FloatArray(w).also { it.fillEnd(ramp, tile.width) } }
    val row = IntArray(w)
    for (r in 0 until h) {
      canvas.read(x, y + r, w, 1, row, 0, w)
      val b = down?.get(r) ?: 1f
      val o = r * tile.width
      for (c in 0 until w) {
        val a = taken?.get(c) ?: 0f
        val weight = if (b >= 1f || a <= 0f) b else b * (1 - a) / (1 - a * b)
        row[c] = mix(row[c], tile.data[o + c], weight * (across?.get(c) ?: 1f))
      }
      canvas.write(x, y + r, w, 1, row, 0, w)
    }
  }

  /** The start of [ramp] at the end of a tile of [size]; the rest stays 0. */
  private fun FloatArray.fillEnd(ramp: FloatArray, size: Int) {
    for (i in ramp.indices) if (size - ramp.size + i in indices) this[size - ramp.size + i] = ramp[i]
  }
}

/** [a] of colour [over] on colour [under]. */
internal fun mix(under: Int, over: Int, a: Float): Int {
  if (a >= 1f) return over
  if (a <= 0f) return under
  val b = 1f - a
  val r = (under ushr 16 and 255) * b + (over ushr 16 and 255) * a
  val g = (under ushr 8 and 255) * b + (over ushr 8 and 255) * a
  val l = (under and 255) * b + (over and 255) * a
  return (0xff shl 24) or ((r + 0.5f).toInt() shl 16) or ((g + 0.5f).toInt() shl 8) or (l + 0.5f).toInt()
}

/** One byte per pixel, 0 = keep the picture, 255 = use the network's result. */
internal class Mask(val width: Int, val height: Int, val data: ByteArray) {
  val empty: Boolean by lazy { data.all { it.toInt() == 0 } }

  /**
   * A soft border of about 2 × [radius] px around the masked area. The area itself stays fully
   * masked: what the user marked has to disappear completely, so the mask first grows by the radius.
   */
  fun feathered(radius: Int): Mask {
    if (radius <= 0 || empty) return this
    val a = data.copyOf()
    val b = ByteArray(a.size)
    rows(a, b, width, height) { from, o, to, n -> slidingMax(from, o, to, n, radius) }
    transpose(b, a, width, height)
    rows(a, b, height, width) { from, o, to, n -> slidingMax(from, o, to, n, radius) }
    rows(b, a, height, width) { from, o, to, n -> slidingMean(from, o, to, n, radius) }
    transpose(a, b, height, width)
    rows(b, a, width, height) { from, o, to, n -> slidingMean(from, o, to, n, radius) }
    return Mask(width, height, a)
  }

  /** Whether anything is masked in a part of the picture. */
  fun touches(x: Int, y: Int, w: Int, h: Int): Boolean {
    for (r in maxOf(0, y) until minOf(height, y + h)) {
      for (c in maxOf(0, x) until minOf(width, x + w)) if (data[r * width + c].toInt() != 0) return true
    }
    return false
  }

  private inline fun rows(from: ByteArray, to: ByteArray, w: Int, h: Int, filter: (from: ByteArray, offset: Int, to: ByteArray, n: Int) -> Unit) {
    for (y in 0 until h) filter(from, y * w, to, w)
  }

  private fun transpose(from: ByteArray, to: ByteArray, w: Int, h: Int) {
    for (y in 0 until h) for (x in 0 until w) to[x * h + y] = from[y * w + x]
  }

  /** Maximum over ±r in constant time per pixel (a queue of candidates with falling values). */
  private fun slidingMax(from: ByteArray, o: Int, to: ByteArray, n: Int, r: Int) {
    val queue = IntArray(n)
    var head = 0
    var tail = 0
    for (i in 0 until n + r) {
      if (i < n) {
        val v = from[o + i].toInt() and 255
        while (tail > head && (from[o + queue[tail - 1]].toInt() and 255) <= v) tail--
        queue[tail++] = i
      }
      val x = i - r
      if (x < 0) continue
      while (queue[head] < x - r) head++
      to[o + x] = from[o + queue[head]]
    }
  }

  /** Mean over ±r, edges repeated. */
  private fun slidingMean(from: ByteArray, o: Int, to: ByteArray, n: Int, r: Int) {
    fun at(i: Int): Int = from[o + if (i < 0) 0 else if (i >= n) n - 1 else i].toInt() and 255
    var sum = 0
    for (i in -r..r) sum += at(i)
    val size = 2 * r + 1
    for (x in 0 until n) {
      to[o + x] = ((sum + r) / size).toByte()
      sum += at(x + r + 1) - at(x - r)
    }
  }
}
