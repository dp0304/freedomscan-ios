package expo.modules.fsinference

import ai.onnxruntime.OnnxJavaType
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.platform.Fp16Conversions
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Which values a picture gives the network, plane by plane. */
internal enum class Channels(val key: String, val planes: Int) {
  RGB("rgb", 3),
  BGR("bgr", 3),
  /** Brightness. */
  GRAY("gray", 1),
  /** Opacity: masks drawn on a transparent canvas. The picture then holds it as grey, see `Picture.view`. */
  ALPHA("alpha", 1),
}

/** How a picture becomes a tensor. */
internal class ImageFormat(
  val channels: Channels,
  val nhwc: Boolean,
  val type: OnnxJavaType,
  /** Network value of each byte value, per plane. */
  private val values: Array<FloatArray>,
) {
  private val planes = channels.planes

  init {
    require(type == OnnxJavaType.FLOAT || type == OnnxJavaType.FLOAT16 || type == OnnxJavaType.UINT8) { "A picture cannot be given as ${Tensors.name(type)}" }
  }

  fun dims(width: Int, height: Int): LongArray =
    if (nhwc) longArrayOf(1, height.toLong(), width.toLong(), planes.toLong()) else longArrayOf(1, planes.toLong(), height.toLong(), width.toLong())

  fun bytes(width: Int, height: Int): Int = Math.multiplyExact(Math.multiplyExact(width, height), planes * type.size)

  /** Writes [image], already at the network's size, to [out]. */
  fun fill(image: ArrayPixels, out: ByteBuffer, workers: Workers) {
    val w = image.width
    val h = image.height
    val put = writer(out)
    workers.bands(h) { from, to ->
      if (nhwc) {
        // One row, interleaved.
        val row = IntArray(w * planes)
        for (y in from until to) {
          for (c in 0 until planes) channel(image.data, y * w, w, c, row, c, planes)
          put(row, y * w * planes, -1)
        }
      } else {
        val row = IntArray(w)
        for (c in 0 until planes) {
          for (y in from until to) {
            channel(image.data, y * w, w, c, row, 0, 1)
            put(row, (c * h + y) * w, c)
          }
        }
      }
    }
  }

  /** Byte values of one plane for one row. */
  private fun channel(pixels: IntArray, start: Int, w: Int, c: Int, out: IntArray, offset: Int, step: Int) {
    var o = offset
    if (channels == Channels.GRAY) {
      for (i in start until start + w) {
        out[o] = luma(pixels[i])
        o += step
      }
      return
    }
    val shift = when (channels) {
      Channels.RGB -> 16 - 8 * c
      Channels.BGR -> 8 * c
      else -> 0
    }
    for (i in start until start + w) {
      out[o] = pixels[i] ushr shift and 255
      o += step
    }
  }

  /**
   * Turns a row of byte values into network values and stores it at an element offset. Whole rows,
   * because single puts into a direct buffer are slow. `plane` −1 = the row is interleaved.
   */
  private fun writer(out: ByteBuffer): (row: IntArray, at: Int, plane: Int) -> Unit = when (type) {
    OnnxJavaType.FLOAT -> { row, at, plane ->
      val line = FloatArray(row.size)
      if (plane >= 0) {
        val table = values[plane]
        for (i in row.indices) line[i] = table[row[i]]
      } else {
        for (i in row.indices) line[i] = values[i % planes][row[i]]
      }
      out.duplicate().order(ByteOrder.nativeOrder()).asFloatBuffer().window(at, at + line.size).put(line)
    }
    OnnxJavaType.FLOAT16 -> {
      val halves = Array(planes) { c -> ShortArray(256) { Fp16Conversions.floatToFp16(values[c][it]) } }
      val write = { row: IntArray, at: Int, plane: Int ->
        val line = ShortArray(row.size) { halves[if (plane >= 0) plane else it % planes][row[it]] }
        out.duplicate().order(ByteOrder.nativeOrder()).asShortBuffer().window(at, at + line.size).put(line)
        Unit
      }
      write
    }
    else -> { row, at, plane ->
      val line = ByteArray(row.size) { values[if (plane >= 0) plane else it % planes][row[it]].roundToInt().coerceIn(0, 255).toByte() }
      out.duplicate().window(at, at + line.size).put(line)
    }
  }

  companion object {
    /**
     * Network value = (byte × [scale] − [mean]) / [std], per plane. With a [threshold], bytes below
     * it count as 0 and all others as 255 (masks that must be hard).
     */
    fun values(planes: Int, scale: Double, mean: List<Double>, std: List<Double>, threshold: Int?): Array<FloatArray> = Array(planes) { c ->
      val m = mean.getOrElse(c) { mean.lastOrNull() ?: 0.0 }
      val s = std.getOrElse(c) { std.lastOrNull() ?: 1.0 }
      FloatArray(256) { v ->
        val byte = if (threshold == null) v else if (v >= threshold) 255 else 0
        ((byte * scale - m) / s).toFloat()
      }
    }
  }
}

/** Brightness as in `@freedomscan/imaging`: 0.299 R + 0.587 G + 0.114 B. */
internal fun luma(p: Int): Int = (0.299 * (p ushr 16 and 255) + 0.587 * (p ushr 8 and 255) + 0.114 * (p and 255) + 0.5).toInt()

/**
 * An output tensor that is a picture or a map: [1, C, H, W], [1, H, W, C], [C, H, W], [1, H, W] or
 * [H, W]. Values from [low] (black) to [high] (white).
 */
internal class Raster(tensor: OnnxTensor, nhwc: Boolean?, low: Float?, high: Float?, private val sigmoid: Boolean) {
  val width: Int
  val height: Int
  val planes: Int
  private val interleaved: Boolean
  private val bytes: ByteArray?
  private val floats: FloatArray?
  private var low: Float
  private var factor: Float

  init {
    val s = tensor.info.shape.map { it.toInt() }
    val shape = if (s.size == 4) s.drop(1) else s
    if (s.size !in 2..4 || (s.size == 4 && s[0] != 1)) fail(Problem.INPUT, "An output of shape ${s.joinToString(" × ")} is not one picture")
    // Few planes, many rows: the small axis tells the layout when the caller does not.
    interleaved = shape.size == 3 && (nhwc ?: (shape[2] <= 4 && shape[0] > 4))
    planes = if (shape.size == 2) 1 else if (interleaved) shape[2] else shape[0]
    height = if (shape.size == 2 || interleaved) shape[0] else shape[1]
    width = if (shape.size == 2 || interleaved) shape[1] else shape[2]
    if (tensor.info.type == OnnxJavaType.UINT8) {
      bytes = tensor.byteBuffer.toArray()
      floats = null
    } else {
      bytes = null
      floats = tensor.floatBuffer?.toArray() ?: fail(Problem.INPUT, "An output of type ${Tensors.name(tensor.info.type)} is not a picture")
    }
    this.low = low ?: 0f
    factor = factor(this.low, high ?: if (bytes != null) 255f else 1f)
  }

  private fun factor(low: Float, high: Float): Float = if (high == low) 0f else 255f / (high - low)

  /** Uses the smallest value as black and the largest as white (networks without a fixed range). */
  fun stretch() {
    var a = Float.POSITIVE_INFINITY
    var b = Float.NEGATIVE_INFINITY
    for (i in 0 until width * height) {
      val v = value(0, i)
      if (v < a) a = v
      if (v > b) b = v
    }
    low = a
    factor = factor(a, b)
  }

  private fun value(plane: Int, i: Int): Float {
    val at = if (interleaved) i * planes + plane else plane * width * height + i
    val v = if (floats != null) floats[at] else (bytes!![at].toInt() and 255).toFloat()
    return if (sigmoid) (1 / (1 + Math.exp(-v.toDouble()))).toFloat() else v
  }

  private fun byte(plane: Int, i: Int): Int = toByte((value(plane, i) - low) * factor)

  /** The first plane, 0..255, as a grey picture. */
  fun map(workers: Workers): ArrayPixels = picture(workers, 0, 0, 0)

  fun picture(bgr: Boolean, workers: Workers): ArrayPixels = when {
    planes == 1 -> picture(workers, 0, 0, 0)
    planes < 3 || planes > 4 -> fail(Problem.INPUT, "An output with $planes planes is not a picture")
    bgr -> picture(workers, 2, 1, 0)
    else -> picture(workers, 0, 1, 2)
  }

  private fun picture(workers: Workers, r: Int, g: Int, b: Int): ArrayPixels {
    val out = IntArray(width * height)
    workers.bands(height) { from, to ->
      for (i in from * width until to * width) {
        val red = byte(r, i)
        out[i] = (0xff shl 24) or (red shl 16) or ((if (g == r) red else byte(g, i)) shl 8) or (if (b == r) red else byte(b, i))
      }
    }
    return ArrayPixels(width, height, out)
  }
}

/** Raw tensors as JavaScript sends and receives them. */
internal object Tensors {
  private val TYPES = mapOf(
    "float32" to OnnxJavaType.FLOAT,
    "float16" to OnnxJavaType.FLOAT16,
    "float64" to OnnxJavaType.DOUBLE,
    "int64" to OnnxJavaType.INT64,
    "int32" to OnnxJavaType.INT32,
    "int16" to OnnxJavaType.INT16,
    "int8" to OnnxJavaType.INT8,
    "uint8" to OnnxJavaType.UINT8,
    "bool" to OnnxJavaType.BOOL,
  )

  fun type(name: String): OnnxJavaType = TYPES[name] ?: fail(Problem.INPUT, "Unknown tensor type \"$name\"")
  fun name(type: OnnxJavaType): String = TYPES.entries.find { it.value == type }?.key ?: type.name.lowercase()

  fun create(env: OrtEnvironment, data: ByteBuffer, type: OnnxJavaType, dims: LongArray): OnnxTensor {
    var count = 1L
    for (d in dims) {
      require(d >= 0) { "A dimension cannot be negative: ${dims.joinToString(" × ")}" }
      count = Math.multiplyExact(count, d)
    }
    require(count * type.size == data.remaining().toLong()) { "${data.remaining()} bytes do not fill ${dims.joinToString(" × ")} values of ${type.size} bytes" }
    val size = data.remaining()
    val direct = if (data.isDirect) data else byteBuffer(size).put(data).window(0, size)
    return OnnxTensor.createTensor(env, direct.order(ByteOrder.nativeOrder()), dims, type)
  }

  /** The values as bytes. Half floats come back as float32: JavaScript engines do not all have an array for them. */
  fun bytes(tensor: OnnxTensor): Pair<OnnxJavaType, ByteArray> {
    val type = tensor.info.type
    if (type == OnnxJavaType.FLOAT16 || type == OnnxJavaType.BFLOAT16) {
      val values = tensor.floatBuffer.toArray()
      val out = ByteBuffer.allocate(values.size * 4).order(ByteOrder.nativeOrder())
      out.asFloatBuffer().put(values)
      return OnnxJavaType.FLOAT to out.array()
    }
    return type to (tensor.byteBuffer ?: fail(Problem.INPUT, "Outputs of type ${name(type)} cannot be read")).toArray()
  }
}

/** Size inside [width] × [height] with the proportions of [area]. */
internal fun contained(area: Area, width: Int, height: Int): Pair<Int, Int> {
  val s = min(width / area.width, height / area.height)
  return max(1, min(width, (area.width * s).roundToInt())) to max(1, min(height, (area.height * s).roundToInt()))
}
