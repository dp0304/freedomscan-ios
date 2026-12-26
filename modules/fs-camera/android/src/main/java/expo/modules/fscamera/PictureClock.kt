package expo.modules.fscamera

import android.graphics.SurfaceTexture
import android.view.TextureView

/**
 * Tells which camera picture the screen shows during the display frame that is being drawn, so that
 * the outline can be drawn for exactly that moment and sticks to the page while the phone moves.
 *
 * The render thread takes the picture out of the SurfaceTexture only after this frame has been drawn
 * by the UI thread. So the timestamp that can be read now belongs to the picture before; the coming
 * one is a camera interval later.
 */
internal class PictureClock {
  private var texture: TextureView? = null
  private var latched = 0L

  /** Between two pictures of the camera: the median of the last steps, so dropped pictures don't count. */
  private var interval = USUAL
  private val steps = LongArray(9) { USUAL }
  private var step = 0

  /** Pictures handed to the render thread whose timestamp has not shown up yet. */
  private var pending = 0

  /** The newest analysis frame: its time on the camera's clock and when its result arrived. */
  private var reference = 0L
  private var referenceAt = 0L

  fun attach(view: TextureView?) {
    if (view === texture) return
    texture = view
    restart()
  }

  fun restart() {
    latched = 0
    pending = 0
    reference = 0
  }

  /** At the start of each display frame. */
  fun onDisplayFrame() {
    val now = texture?.surfaceTexture?.timestamp() ?: return
    if (now == latched) return
    val since = now - latched
    if (latched != 0L && since in 5_000_000L..120_000_000L) {
      steps[step++ % steps.size] = since
      interval = steps.sortedArray()[steps.size / 2]
    }
    latched = now
    pending = 0
  }

  /** The preview takes a new picture in the display frame being drawn. */
  fun onPicture() {
    pending = (pending + 1).coerceAtMost(2)
  }

  fun onAnalysis(time: Double) {
    reference = (time * 1e9).toLong()
    referenceAt = System.nanoTime()
  }

  /** Exposure time, in seconds on the analysis' clock, of the picture on screen in this display frame. */
  fun time(): Double {
    if (latched > 0) {
      val shown = CameraClock.align(latched, reference) + pending * interval
      if (reference == 0L || kotlin.math.abs(shown - reference) < CameraClock.FAR) return shown / 1e9
    }
    // No usable timestamps: the picture is a little older than the newest result plus its age.
    return (reference + System.nanoTime() - referenceAt - interval / 2) / 1e9
  }

  private fun SurfaceTexture.timestamp(): Long = try {
    timestamp
  } catch (_: RuntimeException) {
    0L // (released a moment ago)
  }

  private companion object {
    const val USUAL = 33_333_333L
  }
}
