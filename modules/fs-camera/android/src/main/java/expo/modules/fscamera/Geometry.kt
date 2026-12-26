package expo.modules.fscamera

import android.graphics.Matrix
import android.graphics.RectF
import kotlin.math.abs

/*
 * Every stream of the camera (preview, analysis, photo) shows its own part of the sensor, turned its
 * own way. Corners therefore travel through sensor coordinates:
 *
 *   upright fraction of the analysis frame → its buffer → sensor → view  (the outline)
 *                                                       ↘ photo          (the hint for the crop)
 */

/** Upright fractions 0..1 → pixels of a buffer that has to be turned `rotation` degrees clockwise. */
internal fun uprightToBuffer(width: Float, height: Float, rotation: Int): Matrix {
  val unit = floatArrayOf(0f, 0f, 1f, 0f, 1f, 1f)
  val corners = when (((rotation % 360) + 360) % 360) {
    90 -> floatArrayOf(0f, height, 0f, 0f, width, 0f)
    180 -> floatArrayOf(width, height, 0f, height, 0f, 0f)
    270 -> floatArrayOf(width, 0f, width, height, 0f, height)
    else -> floatArrayOf(0f, 0f, width, 0f, width, height)
  }
  return Matrix().apply { setPolyToPoly(unit, 0, corners, 0, 3) }
}

/** Keeps the last matrix: the streams change only when the camera is set up again. */
internal class FrameGeometry {
  private var width = 0
  private var height = 0
  private var rotation = 0
  private var sensorToBuffer = Matrix()
  private var result = Matrix()

  fun toSensor(width: Int, height: Int, rotation: Int, sensorToBuffer: Matrix): Matrix {
    if (width == this.width && height == this.height && rotation == this.rotation && sensorToBuffer == this.sensorToBuffer) return result
    this.width = width
    this.height = height
    this.rotation = rotation
    this.sensorToBuffer = Matrix(sensorToBuffer)
    val back = Matrix()
    result = uprightToBuffer(width.toFloat(), height.toFloat(), rotation)
    if (sensorToBuffer.invert(back)) result.postConcat(back)
    return result
  }
}

/**
 * Sensor coordinates → pixels of the upright photo. The photo is the largest centred part of the
 * sensor with its shape; `rotation` turns the sensor picture upright.
 */
internal fun sensorToPhoto(sensorWidth: Float, sensorHeight: Float, photoWidth: Int, photoHeight: Int, rotation: Int): Matrix {
  val turned = rotation % 180 != 0
  val w = (if (turned) photoHeight else photoWidth).toFloat()
  val h = (if (turned) photoWidth else photoHeight).toFloat()
  val scale = maxOf(w / sensorWidth, h / sensorHeight)
  val matrix = Matrix()
  matrix.setScale(scale, scale)
  matrix.postTranslate((w - sensorWidth * scale) / 2, (h - sensorHeight * scale) / 2)
  val upright = Matrix()
  if (uprightToBuffer(w, h, rotation).invert(upright)) matrix.postConcat(upright)
  matrix.postScale(photoWidth.toFloat(), photoHeight.toFloat())
  return matrix
}

/** The matrix that applies `first`, then `second`. */
internal fun chain(first: Matrix, second: Matrix): Matrix = Matrix(first).apply { postConcat(second) }

/**
 * An outline in a picture that may be turned against the frame it was found in (the phone is held
 * sideways, the app stays upright): the first corner is the top left one of that picture again.
 */
internal fun Matrix.mapOutline(corners: FloatArray): FloatArray {
  val frame = floatArrayOf(0f, 0f, 1f, 0f, 1f, 1f, 0f, 1f)
  mapPoints(frame)
  val first = (0 until 4).minBy { frame[2 * it] + frame[2 * it + 1] }
  val mapped = corners.copyOf()
  mapPoints(mapped)
  return FloatArray(8) { mapped[(2 * first + it) % 8] }
}

/** Where the whole camera picture lies. */
internal fun Matrix.unitSquare(): RectF = RectF(0f, 0f, 1f, 1f).also { mapRect(it) }

/** The last seconds of outlines: a photo is matched with the outline at the moment of its exposure. */
internal class QuadHistory(private val size: Int = 90) {
  private val entries = ArrayDeque<Detection>()

  fun add(detection: Detection) {
    entries.addLast(detection)
    while (entries.size > size) entries.removeFirst()
  }

  fun clear() = entries.clear()

  /** The outline at `time`, between the two frames around it; null when there was none. */
  fun at(time: Double): Detection? {
    val before = entries.lastOrNull { it.time <= time }
    val after = entries.firstOrNull { it.time > time }
    val a = before ?: after ?: return null
    val b = after ?: a
    val nearest = if (abs(a.time - time) <= abs(b.time - time)) a else b
    // Too far from any frame: the page may be elsewhere by now.
    if (abs(nearest.time - time) > 0.5 || !nearest.visible) return null
    if (a === b || !a.visible || !b.visible || b.time - a.time > 0.5) return nearest
    // Another outline, or its corners were renamed because the page lies askew: nothing to blend.
    if ((0 until 8).any { abs(a.corners[it] - b.corners[it]) > 0.12f }) return nearest
    val t = ((time - a.time) / (b.time - a.time)).toFloat().coerceIn(0f, 1f)
    val corners = FloatArray(8) { a.corners[it] + (b.corners[it] - a.corners[it]) * t }
    return Detection(time, true, corners, nearest.confidence, nearest.stability, 0f, nearest.hint, false, nearest.luma, nearest.sharpness, nearest.toSensor)
  }
}
