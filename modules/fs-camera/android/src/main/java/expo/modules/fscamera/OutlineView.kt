package expo.modules.fscamera

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import androidx.core.graphics.ColorUtils
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.min

/**
 * Draws over the preview, at display rate: the page outline (corner marks, thin edges, a soft fill;
 * the marks grow along the edges while the automatic shot counts down) and the focus ring.
 */
@SuppressLint("ViewConstructor")
internal class OutlineView(context: Context, private val finder: LiveFinder, private val clock: PictureClock) : View(context) {
  /** Upright fractions → this view. Null while the preview is not up. */
  var place: Matrix? = null

  var accent: Int = DEFAULT_ACCENT

  /** Well framed and steady: full colour. */
  var ready = false

  /** Countdown to the shot, 0..1. */
  var progress = 0f

  /** Something is on screen or about to be: keep drawing. */
  val busy get() = drawn || ring.active || flash > 0.01f

  private val density = resources.displayMetrics.density
  private val corners = FloatArray(8)
  private val points = FloatArray(8)
  private var drawn = false
  private var held = 0f
  private var frozen = false

  private var strength = 0f
  private var grown = 0f
  private var flash = 0f
  private var last = 0L

  private val path = Path()
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val ring = FocusRing(density)

  init {
    setWillNotDraw(false)
  }

  /** Keep the outline where it is now (the frame is frozen for a shot), lit up for a moment. */
  fun freeze() {
    if (!frozen) held = if (drawn) 1f else 0f
    frozen = true
    if (held > 0) flash = 1f
    invalidate()
  }

  fun unfreeze() {
    frozen = false
    held = 0f
    invalidate()
  }

  fun focusAt(x: Float, y: Float) {
    ring.start(x, y)
    invalidate()
  }

  fun focused(success: Boolean) = ring.settle(success)

  override fun onDraw(canvas: Canvas) {
    val now = System.nanoTime()
    val dt = if (last == 0L) 0f else ((now - last) / 1e9f).coerceIn(0f, 0.1f)
    last = now
    ring.draw(canvas, now, accent)

    val place = place
    val opacity = if (frozen) held else if (place == null) 0f else finder.outline(clock.time(), corners)
    if (opacity <= 0f) {
      drawn = false
      strength = 0f
      grown = 0f
      flash = 0f
      return
    }
    if (!frozen) {
      points.indices.forEach { points[it] = corners[it] }
      place!!.mapPoints(points)
    }
    drawn = true
    strength = ease(strength, if (ready || frozen) 1f else 0f, dt, 0.08f)
    grown = ease(grown, if (frozen) 1f else progress, dt, 0.045f)
    flash = ease(flash, 0f, dt, 0.11f)
    drawOutline(canvas, opacity)
  }

  private fun drawOutline(canvas: Canvas, opacity: Float) {
    // Unsure or moving: paler and thinner. Ready: the full colour.
    val colour = ColorUtils.blendARGB(accent, Color.WHITE, 0.28f * (1 - strength))
    path.rewind()
    path.moveTo(points[0], points[1])
    for (i in 1 until 4) path.lineTo(points[2 * i], points[2 * i + 1])
    path.close()

    fill.color = alpha(colour, opacity * (0.08f + 0.06f * strength + 0.30f * flash))
    canvas.drawPath(path, fill)

    // A dark rim under the lines keeps them visible on white paper and white desks.
    line.strokeWidth = 3.2f * density
    line.color = alpha(Color.BLACK, 0.14f * opacity)
    canvas.drawPath(path, line)
    line.strokeWidth = (1.4f + 0.4f * strength) * density
    line.color = alpha(colour, opacity * (0.72f + 0.2f * strength))
    canvas.drawPath(path, line)

    path.rewind()
    for (i in 0 until 4) addCorner(i)
    line.strokeWidth = (5.6f + 0.6f * strength) * density
    line.color = alpha(Color.BLACK, 0.20f * opacity)
    canvas.drawPath(path, line)
    line.strokeWidth = (3.6f + 0.6f * strength) * density
    line.color = alpha(ColorUtils.blendARGB(colour, Color.WHITE, 0.55f * flash), opacity)
    canvas.drawPath(path, line)
  }

  /** The mark around corner `i`: along both sides, rounded at the corner. */
  private fun addCorner(i: Int) {
    val x = points[2 * i]
    val y = points[2 * i + 1]
    val p = (i + 3) and 3
    val n = (i + 1) and 3
    val px = points[2 * p] - x
    val py = points[2 * p + 1] - y
    val nx = points[2 * n] - x
    val ny = points[2 * n + 1] - y
    val before = hypot(px, py)
    val after = hypot(nx, ny)
    if (before < 1 || after < 1) return
    val a = reach(before) / before
    val b = reach(after) / after
    val r = min(7f * density, 0.3f * min(before, after))
    path.moveTo(x + px * a, y + py * a)
    path.lineTo(x + px * r / before, y + py * r / before)
    path.quadTo(x, y, x + nx * r / after, y + ny * r / after)
    path.lineTo(x + nx * b, y + ny * b)
  }

  /** How far a mark goes along a side: a short piece, up to the middle at the end of the countdown. */
  private fun reach(side: Float): Float {
    val rest = min(24f * density, 0.24f * side)
    return rest + (0.5f * side - rest) * grown
  }

  private fun ease(from: Float, to: Float, dt: Float, time: Float) = to + (from - to) * exp(-dt / time)

  private fun alpha(colour: Int, a: Float) = ColorUtils.setAlphaComponent(colour, (a.coerceIn(0f, 1f) * Color.alpha(colour)).toInt())

  companion object {
    /** The locked frame's colour in the design tokens (`camera.frameLocked`). */
    val DEFAULT_ACCENT = Color.rgb(0x64, 0x84, 0xFF)
  }
}

/** Where the user tapped: a ring that closes in, brightens when the focus is found, then fades. */
internal class FocusRing(private val density: Float) {
  private var x = 0f
  private var y = 0f
  private var started = 0L
  private var settled = 0L
  private var success = false
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

  val active get() = started != 0L

  fun start(x: Float, y: Float) {
    this.x = x
    this.y = y
    started = System.nanoTime()
    settled = 0
    success = false
  }

  fun settle(success: Boolean) {
    if (started == 0L || settled != 0L) return
    settled = System.nanoTime()
    this.success = success
  }

  fun draw(canvas: Canvas, now: Long, accent: Int) {
    if (started == 0L) return
    val age = (now - started) / 1e9f
    val since = if (settled == 0L) 0f else (now - settled) / 1e9f
    if (since > HOLD + FADE || age > LONGEST) {
      started = 0
      return
    }
    val come = 1 - (1 - (age / 0.22f).coerceIn(0f, 1f)).let { it * it * it }
    val go = ((since - HOLD) / FADE).coerceIn(0f, 1f).coerceAtLeast(((age - LONGEST + FADE) / FADE).coerceIn(0f, 1f))
    val a = come * (1 - go)
    val radius = (34f + 18f * (1 - come)) * density
    // (the dark rim is what one sees of it on white paper)
    paint.strokeWidth = 4.2f * density
    paint.color = ColorUtils.setAlphaComponent(Color.BLACK, (120 * a).toInt())
    canvas.drawCircle(x, y, radius, paint)
    paint.strokeWidth = (if (success) 2.2f else 1.6f) * density
    paint.color = ColorUtils.setAlphaComponent(if (success) accent else Color.WHITE, (255 * a).toInt())
    canvas.drawCircle(x, y, radius, paint)
    paint.strokeWidth = 1.6f * density
    // Four ticks inwards, as on a viewfinder.
    val from = radius - 5 * density
    for (k in 0 until 4) {
      val dx = if (k == 0) 1f else if (k == 2) -1f else 0f
      val dy = if (k == 1) 1f else if (k == 3) -1f else 0f
      canvas.drawLine(x + dx * from, y + dy * from, x + dx * radius, y + dy * radius, paint)
    }
  }

  private companion object {
    const val HOLD = 0.5f
    const val FADE = 0.25f
    const val LONGEST = 3.5f
  }
}
