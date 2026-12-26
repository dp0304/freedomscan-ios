package expo.modules.fscamera

import android.os.Debug
import android.os.SystemClock

/** Numbers about the running camera for the dev screen (`cameraStats()` in scan-camera.tsx). */
internal object CameraStats {
  private const val WINDOW = 150

  private val finderMs = Ring(WINDOW)
  private val latencyMs = Ring(WINDOW)
  private val barcodeMs = Ring(40)
  private val frameAt = Ring(WINDOW)
  private val found = Ring(WINDOW)
  private val fixed = LinkedHashMap<String, Double>()

  @Synchronized fun reset() {
    listOf(finderMs, latencyMs, barcodeMs, frameAt, found).forEach { it.clear() }
  }

  @Synchronized fun frame(ms: Double, latency: Double, visible: Boolean) {
    finderMs.add(ms)
    if (latency in 0.0..2000.0) latencyMs.add(latency)
    frameAt.add(SystemClock.elapsedRealtimeNanos() / 1e6)
    found.add(if (visible) 1.0 else 0.0)
  }

  @Synchronized fun barcode(ms: Double) = barcodeMs.add(ms)

  @Synchronized fun set(name: String, value: Double) {
    fixed[name] = value
  }

  @Synchronized fun read(): Map<String, Double> {
    val out = LinkedHashMap<String, Double>()
    val span = frameAt.last() - frameAt.first()
    if (frameAt.size > 2 && span > 0) out["analysisFps"] = (frameAt.size - 1) * 1000 / span
    if (finderMs.size > 0) {
      out["finderMsP50"] = finderMs.quantile(0.5)
      out["finderMsP95"] = finderMs.quantile(0.95)
      out["detectionRate"] = found.mean()
    }
    if (latencyMs.size > 0) out["exposureToOutlineMs"] = latencyMs.quantile(0.5)
    if (barcodeMs.size > 0) out["barcodeMsP50"] = barcodeMs.quantile(0.5)
    out.putAll(fixed)
    val memory = Runtime.getRuntime()
    out["javaHeapMb"] = (memory.totalMemory() - memory.freeMemory()) / 1048576.0
    out["nativeHeapMb"] = Debug.getNativeHeapAllocatedSize() / 1048576.0
    return out
  }

  /** The last `limit` values. */
  private class Ring(private val limit: Int) {
    private val values = ArrayDeque<Double>()
    val size get() = values.size

    fun add(v: Double) {
      values.addLast(v)
      if (values.size > limit) values.removeFirst()
    }

    fun clear() = values.clear()
    fun first() = values.firstOrNull() ?: 0.0
    fun last() = values.lastOrNull() ?: 0.0
    fun mean() = if (values.isEmpty()) 0.0 else values.sum() / values.size
    fun quantile(q: Double) = values.sorted()[((values.size - 1) * q).toInt()]
  }
}
