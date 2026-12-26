package expo.modules.fscamera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.view.TextureView
import android.view.View
import androidx.core.graphics.ColorUtils
import kotlin.math.exp
import kotlin.math.roundToInt

/**
 * The last camera picture as a still, over the preview: at once when a photo is taken, and while the
 * camera is off. It fades away when the live picture is back.
 */
internal class FrozenFrame(context: Context) : View(context) {
  private var bitmap: Bitmap? = null
  private val place = Matrix()
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
  private var shown = 0f
  private var leaving = false
  private var blink = 0f
  private var last = 0L

  val visible get() = bitmap != null && shown > 0

  /** Copies what `texture` shows. False when there is no picture yet. */
  fun take(texture: TextureView?, blinking: Boolean): Boolean {
    if (texture == null || !texture.isAvailable || texture.width == 0 || texture.height == 0) return false
    // The texture view has the size of the camera's buffer and is scaled to fit; read it at a bit
    // less than its size on screen, which is quick and still looks sharp for a moment.
    val scaled = floatArrayOf(texture.width.toFloat(), 0f, 0f, texture.height.toFloat())
    texture.matrix.mapVectors(scaled)
    val w = (kotlin.math.hypot(scaled[0], scaled[1]) * DETAIL).roundToInt().coerceIn(16, 2048)
    val h = (kotlin.math.hypot(scaled[2], scaled[3]) * DETAIL).roundToInt().coerceIn(16, 2048)
    val target = bitmap?.takeIf { it.width == w && it.height == h } ?: Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    texture.getBitmap(target)
    bitmap = target
    place.setScale(texture.width / w.toFloat(), texture.height / h.toFloat())
    place.postConcat(texture.getTransform(null))
    place.postConcat(texture.matrix)
    place.postTranslate(texture.left.toFloat(), texture.top.toFloat())
    shown = 1f
    leaving = false
    blink = if (blinking) 1f else 0f
    last = System.nanoTime()
    invalidate()
    return true
  }

  /** Give way to the live picture. */
  fun leave() {
    if (bitmap == null || leaving) return
    leaving = true
    last = System.nanoTime()
    invalidate()
  }

  fun clear() {
    bitmap = null
    shown = 0f
    blink = 0f
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val picture = bitmap ?: return
    val now = System.nanoTime()
    val dt = ((now - last) / 1e9f).coerceIn(0f, 0.1f)
    last = now
    if (leaving) shown -= dt / LEAVE
    if (shown <= 0) {
      shown = 0f
      leaving = false
      blink = 0f
      return
    }
    paint.alpha = (shown.coerceIn(0f, 1f) * 255).toInt()
    canvas.drawBitmap(picture, place, paint)
    if (blink > 0.01f) {
      canvas.drawColor(ColorUtils.setAlphaComponent(Color.BLACK, (140 * blink).toInt()))
      blink *= exp(-dt / 0.055f)
    }
    if (leaving || blink > 0.01f) postInvalidateOnAnimation()
  }

  private companion object {
    const val DETAIL = 0.7f
    /** Seconds to fade into the live picture. */
    const val LEAVE = 0.12f
  }
}
