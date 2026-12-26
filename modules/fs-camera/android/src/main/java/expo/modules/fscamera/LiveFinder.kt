package expo.modules.fscamera

import android.graphics.Matrix
import androidx.camera.core.ImageProxy

/** What to look for; the numbers are those of fs_scan.h. */
internal enum class Detect { PAGE, CARD, NONE }

/** The one thing to tell the user, in the order of fs_scan.h. The names go to JavaScript. */
internal enum class Hint(val label: String) {
  SEARCHING("searching"),
  TOO_DARK("too_dark"),
  MOVE_BACK("move_back"),
  MOVE_CLOSER("move_closer"),
  TILT("tilt"),
  HOLD_STILL("hold_still"),
  READY("ready")
}

/** What the finder says about one camera frame. */
internal class Detection(
  /** Exposure time in seconds, on the camera's clock. */
  val time: Double,
  val visible: Boolean,
  /** x0,y0 … x3,y3 as fractions of the upright picture, clockwise from the top left. */
  val corners: FloatArray,
  val confidence: Float,
  val stability: Float,
  val progress: Float,
  val hint: Hint,
  /** The moment for the automatic shot. */
  val fire: Boolean,
  val luma: Float,
  val sharpness: Float,
  /** Upright fractions → sensor coordinates, to carry the corners over to preview and photo. */
  val toSensor: Matrix
)

/**
 * A camera session of the finder. [process] and [close] belong to the analysis thread; everything
 * else may be called from any thread.
 */
internal class LiveFinder : AutoCloseable {
  private val lock = Any()
  private var handle = Native.create()
  private val numbers = FloatArray(24)
  private val geometry = FrameGeometry()

  fun setOptions(detect: Detect, guide: Float, focal: Float, autoCapture: Boolean) = locked {
    // The finder wants long side : short side.
    val aspect = if (guide > 0) maxOf(guide, 1 / guide) else 0f
    Native.setOptions(it, if (detect == Detect.CARD) 1 else 0, aspect, focal, autoCapture && detect != Detect.NONE)
  }

  fun reset() = locked { Native.reset(it) }

  fun shotTaken() = locked { Native.shotTaken(it) }

  /** The outline in the picture taken at `time`: corners as upright fractions, returns its opacity. */
  fun outline(time: Double, corners: FloatArray): Float = synchronized(lock) {
    if (handle == 0L) 0f else Native.outline(handle, time, corners)
  }

  fun process(image: ImageProxy, focused: Boolean, lowLight: Boolean, torch: Boolean): Detection? {
    val handle = synchronized(lock) { handle }
    if (handle == 0L || image.planes.isEmpty()) return null
    val y = image.planes[0]
    val u = image.planes.getOrNull(1)
    val v = image.planes.getOrNull(2)
    val time = image.imageInfo.timestamp / 1e9
    val rotation = image.imageInfo.rotationDegrees
    val ok = Native.process(
      handle, y.buffer, u?.buffer, v?.buffer, image.width, image.height, y.rowStride, u?.rowStride ?: 0, u?.pixelStride ?: 1,
      rotation, time, focused, lowLight, torch, numbers
    )
    if (!ok) return null
    return Detection(
      time = time,
      visible = numbers[0] > 0,
      corners = numbers.copyOfRange(12, 20),
      confidence = numbers[8],
      stability = numbers[1],
      progress = numbers[2],
      hint = Hint.entries.getOrElse(numbers[3].toInt()) { Hint.SEARCHING },
      fire = numbers[4] > 0,
      luma = numbers[6],
      sharpness = numbers[7],
      toSensor = geometry.toSensor(image.width, image.height, rotation, image.imageInfo.sensorToBufferTransformMatrix)
    )
  }

  override fun close() = synchronized(lock) {
    if (handle != 0L) Native.destroy(handle)
    handle = 0
  }

  private inline fun locked(run: (Long) -> Unit) = synchronized(lock) { if (handle != 0L) run(handle) }
}
