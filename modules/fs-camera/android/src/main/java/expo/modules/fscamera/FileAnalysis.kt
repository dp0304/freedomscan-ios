package expo.modules.fscamera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import java.io.FileNotFoundException
import kotlin.math.max

/** Pictures that are files already: codes in them, and the live finder on them (for the dev screen and tests). */
internal object FileAnalysis {
  /** Longest side of a camera's analysis frame. */
  private const val FRAME = 640

  /**
   * Codes in a picture, corners as fractions of it when upright. `side`: how large to look at it at
   * most; small shows whether a code can be read from far away.
   */
  fun codes(context: Context, uri: Uri, kinds: List<String>, side: Int): List<Map<String, Any?>> {
    val picture = load(context, uri, side.coerceIn(80, 4096), false)
    try {
      return CodeReader(kinds).readThoroughly(picture).map { code ->
        mapOf(
          "type" to code.type,
          "text" to code.text,
          "corners" to code.corners?.let { c -> List(8) { (c[it] / (if (it % 2 == 0) picture.width else picture.height)).toDouble() } }
        )
      }
    } finally {
      picture.recycle()
    }
  }

  fun run(context: Context, uri: Uri, detect: Detect, guide: Float, repeat: Int): Map<String, Any?> {
    val frame = load(context, uri, FRAME, true)
    val out = FloatArray(17)
    val aspect = if (guide > 0) max(guide, 1 / guide) else 0f
    check(Native.analyze(frame, if (detect == Detect.CARD) 1 else 0, aspect, repeat.coerceIn(1, 1000), out)) { "The picture could not be read" }
    val result = mapOf(
      "image" to if (out[0] > 0) List(8) { out[5 + it].toDouble() } else null,
      "confidence" to out[4].toDouble(),
      "support" to List(4) { out[13 + it].toDouble() },
      "luma" to out[2].toDouble(),
      "sharpness" to out[3].toDouble(),
      "ms" to out[1].toDouble(),
      "width" to frame.width,
      "height" to frame.height
    )
    frame.recycle()
    return result
  }

  /** Upright, its longest side `side`; smaller pictures stay as they are unless `exact`. */
  private fun load(context: Context, uri: Uri, side: Int, exact: Boolean): Bitmap {
    fun open() = context.contentResolver.openInputStream(uri) ?: throw FileNotFoundException(uri.toString())
    val turn = open().use { ExifInterface(it).rotationDegrees }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    open().use { BitmapFactory.decodeStream(it, null, bounds) }
    val longest = max(bounds.outWidth, bounds.outHeight)
    check(longest > 0) { "Not a picture: $uri" }
    val options = BitmapFactory.Options().apply {
      inPreferredConfig = Bitmap.Config.ARGB_8888
      inSampleSize = 1
      while (longest / (inSampleSize * 2) >= side) inSampleSize *= 2
    }
    val large = open().use { BitmapFactory.decodeStream(it, null, options) } ?: throw IllegalStateException("Not a picture: $uri")
    val scale = (side / max(large.width, large.height).toFloat()).let { if (exact) it else minOf(it, 1f) }
    val matrix = Matrix().apply {
      postScale(scale, scale)
      postRotate(turn.toFloat())
    }
    val frame = Bitmap.createBitmap(large, 0, 0, large.width, large.height, matrix, true)
    if (frame !== large) large.recycle()
    return if (frame.config == Bitmap.Config.ARGB_8888) frame else frame.copy(Bitmap.Config.ARGB_8888, false)
  }
}
