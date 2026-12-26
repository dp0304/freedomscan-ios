package expo.modules.fscamera

import android.os.SystemClock
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy

/** Runs on the analysis thread for every camera frame that finds it idle. */
internal class FrameAnalyzer(
  private val finder: LiveFinder,
  private val signals: CameraSignals,
  private val codes: CodeWatcher,
  private val onDetection: (Detection) -> Unit
) : ImageAnalysis.Analyzer {
  /** Look for a page at all. */
  @Volatile var detect = true

  @Volatile var torch = false

  override fun analyze(image: ImageProxy) {
    try {
      codes.offer(image)
      if (!detect) return
      val start = System.nanoTime()
      val seen = finder.process(image, signals.focused, signals.lowLight, torch) ?: return
      val end = System.nanoTime()
      CameraStats.frame((end - start) / 1e6, CameraClock.age(image.imageInfo.timestamp) / 1e6, seen.visible)
      onDetection(seen)
    } finally {
      image.close()
    }
  }
}

/**
 * Camera timestamps count either from boot, deep sleep included (elapsedRealtimeNanos), or like
 * System.nanoTime(). The nearer one is meant.
 */
internal object CameraClock {
  /** Nanoseconds since `timestamp`. */
  fun age(timestamp: Long): Long {
    val boot = SystemClock.elapsedRealtimeNanos() - timestamp
    val awake = System.nanoTime() - timestamp
    return if (kotlin.math.abs(boot) < kotlin.math.abs(awake)) boot else awake
  }

  /** `timestamp` moved by the time the phone has slept when it is on the other clock than `reference`. */
  fun align(timestamp: Long, reference: Long): Long {
    if (kotlin.math.abs(timestamp - reference) < FAR) return timestamp
    val slept = SystemClock.elapsedRealtimeNanos() - System.nanoTime()
    return listOf(timestamp + slept, timestamp - slept).minBy { kotlin.math.abs(it - reference) }
  }

  const val FAR = 500_000_000L
}
