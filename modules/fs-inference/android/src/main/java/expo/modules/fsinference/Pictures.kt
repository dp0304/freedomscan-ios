package expo.modules.fsinference

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import android.graphics.Matrix
import android.media.ExifInterface
import android.os.Build
import java.io.File

/** A bitmap as pixels; transparent parts lie on white paper. Bitmaps can be read from several threads. */
internal class BitmapPixels(private val bitmap: Bitmap) : Canvas {
  private val transparent = bitmap.hasAlpha()
  override val width: Int = bitmap.width
  override val height: Int = bitmap.height

  override fun read(x: Int, y: Int, w: Int, h: Int, out: IntArray, offset: Int, stride: Int) {
    bitmap.getPixels(out, offset, stride, x, y, w, h)
    if (!transparent) return
    for (r in 0 until h) {
      for (i in offset + r * stride until offset + r * stride + w) {
        val a = out[i] ushr 24
        if (a != 255) out[i] = mix(WHITE, out[i], a / 255f)
      }
    }
  }

  override fun write(x: Int, y: Int, w: Int, h: Int, from: IntArray, offset: Int, stride: Int) = bitmap.setPixels(from, offset, stride, x, y, w, h)

  private companion object {
    const val WHITE = -1
  }
}

/** The opacity of a bitmap as grey: a mask drawn on a transparent canvas. */
internal class OpacityPixels(private val bitmap: Bitmap) : Pixels {
  override val width: Int = bitmap.width
  override val height: Int = bitmap.height

  override fun read(x: Int, y: Int, w: Int, h: Int, out: IntArray, offset: Int, stride: Int) {
    bitmap.getPixels(out, offset, stride, x, y, w, h)
    for (r in 0 until h) for (i in offset + r * stride until offset + r * stride + w) out[i] = (out[i] ushr 24) * 0x010101
  }
}

/**
 * A decoded picture. Positions from JavaScript refer to the upright file ([width] × [height]);
 * very large files are decoded smaller, so [pixels] can have fewer.
 */
internal class Picture(val pixels: Pixels, private val opacity: Pixels?, val width: Int, val height: Int, private val bitmap: Bitmap?) : AutoCloseable {
  val scaleX: Double = pixels.width.toDouble() / width
  val scaleY: Double = pixels.height.toDouble() / height
  private var pyramid: Pyramid? = null

  fun view(channels: Channels): Pixels = if (channels == Channels.ALPHA) opacity ?: fail(Problem.INPUT, "This picture has no transparency to use as a mask") else pixels

  /** Smaller copies are kept with the picture: a page is read in several calls. */
  fun pyramid(workers: Workers): Pyramid = pyramid ?: Pyramid(pixels, workers).also { pyramid = it }

  override fun close() {
    pyramid = null
    bitmap?.recycle()
  }
}

/**
 * Decodes pictures and keeps the last [KEEP] for the calls that follow: a page is read in several
 * steps. What the running job uses is never taken away from it, see [settle].
 */
internal class Pictures(private val maxPixels: Int, private val now: () -> Long = { System.nanoTime() / 1_000_000 }) : AutoCloseable {
  private class Entry(val key: String, val picture: Picture) {
    var lastUsed = 0L
    var busy = true
  }

  /** Oldest first. */
  private val recent = ArrayList<Entry>()
  val count: Int get() = recent.size

  fun get(uri: String): Picture {
    val file = fileOf(uri)
    val key = "${file.path}|${file.length()}|${file.lastModified()}"
    val known = recent.find { it.key == key }
    if (known != null) recent.remove(known) else makeRoom(KEEP - 1) // before decoding: photos are large
    val entry = known ?: Entry(key, decode(file))
    entry.busy = true
    entry.lastUsed = now()
    recent += entry
    return entry.picture
  }

  /** The job is done with its pictures. */
  fun settle() {
    for (e in recent) {
      if (e.busy) e.lastUsed = now()
      e.busy = false
    }
    makeRoom(KEEP)
  }

  /** Lets go of pictures that were not used for [ms]. */
  fun releaseIdle(ms: Long) {
    val limit = now() - ms
    drop { !it.busy && it.lastUsed <= limit }
  }

  override fun close() = drop { true }

  private fun makeRoom(keep: Int) {
    var over = recent.size - keep
    drop { !it.busy && over-- > 0 }
  }

  private inline fun drop(which: (Entry) -> Boolean) {
    val old = recent.filter(which)
    recent.removeAll(old.toSet())
    old.forEach { it.picture.close() }
  }

  private fun decode(file: File): Picture {
    if (!file.isFile) fail(Problem.IMAGE, "The picture does not exist: ${file.name}")
    if (!file.canRead()) fail(Problem.IMAGE, "The picture cannot be read: ${file.name}")
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) fail(Problem.IMAGE, "This is not a picture: ${file.name}")
    val options = BitmapFactory.Options().apply {
      inPreferredConfig = Bitmap.Config.ARGB_8888
      if (Build.VERSION.SDK_INT >= 26) inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
      inSampleSize = 1
      while (bounds.outWidth.toLong() * bounds.outHeight / (inSampleSize * inSampleSize) > maxPixels) inSampleSize *= 2
    }
    val decoded = BitmapFactory.decodeFile(file.path, options) ?: fail(Problem.IMAGE, "The picture is damaged: ${file.name}")
    val turn = orientation(file)
    val upright = if (turn == null) decoded else Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, turn, false).also { if (it !== decoded) decoded.recycle() }
    // Ten-bit and palette pictures come in other formats.
    val bitmap = if (upright.config == Bitmap.Config.ARGB_8888) upright else (upright.copy(Bitmap.Config.ARGB_8888, false) ?: throw OutOfMemoryError("bitmap")).also { upright.recycle() }
    val swapped = turn != null && turn.isTurned()
    return Picture(
      BitmapPixels(bitmap),
      if (bitmap.hasAlpha()) OpacityPixels(bitmap) else null,
      if (swapped) bounds.outHeight else bounds.outWidth,
      if (swapped) bounds.outWidth else bounds.outHeight,
      bitmap,
    )
  }

  /** What makes a photo upright, or null. */
  private fun orientation(file: File): Matrix? {
    val tag = try {
      ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } catch (e: Exception) {
      // Damaged metadata makes the platform's parser throw all kinds of errors; the picture itself is fine.
      ExifInterface.ORIENTATION_NORMAL
    }
    val m = Matrix()
    when (tag) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> m.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> m.apply { setRotate(90f); postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_90 -> m.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> m.apply { setRotate(-90f); postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_270 -> m.setRotate(-90f)
      else -> return null
    }
    return m
  }

  private fun Matrix.isTurned(): Boolean {
    val v = floatArrayOf(1f, 0f)
    mapVectors(v)
    return Math.abs(v[1]) > 0.5f
  }

  companion object {
    /** A page and its mask. */
    private const val KEEP = 2

    /** Pixels from JavaScript: four bytes each (RGBA) or one (grey: masks and maps). */
    fun fromBytes(bytes: ByteArray, width: Int, height: Int): Picture {
      val n = width.toLong() * height
      require(width > 0 && height > 0 && (bytes.size.toLong() == n * 4 || bytes.size.toLong() == n)) { "${bytes.size} bytes are not $width × $height pixels" }
      if (bytes.size.toLong() == n) {
        val grey = IntArray(bytes.size) { (0xff shl 24) or (bytes[it].toInt() and 255) * 0x010101 }
        return Picture(ArrayPixels(width, height, grey), null, width, height, null)
      }
      val bitmap = blank(width, height)
      bitmap.setHasAlpha(true)
      // Not `copyPixelsFromBuffer`: it expects colours multiplied by their opacity.
      val row = IntArray(width)
      for (y in 0 until height) {
        var p = y * width * 4
        for (x in 0 until width) {
          row[x] = (bytes[p + 3].toInt() and 255 shl 24) or (bytes[p].toInt() and 255 shl 16) or (bytes[p + 1].toInt() and 255 shl 8) or (bytes[p + 2].toInt() and 255)
          p += 4
        }
        bitmap.setPixels(row, 0, width, 0, y, width, 1)
      }
      return Picture(BitmapPixels(bitmap), OpacityPixels(bitmap), width, height, bitmap)
    }

    /** An opaque picture to write to. Its pixels are outside the Java heap on Android 8 and later. */
    fun blank(width: Int, height: Int): Bitmap {
      require(width > 0 && height > 0 && width.toLong() * height <= MAX_RESULT) { "A result of $width × $height pixels is too large" }
      return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply { setHasAlpha(false) }
    }

    /** 60 megapixels: 240 MB while it is being written. */
    private const val MAX_RESULT = 60_000_000L
  }
}
