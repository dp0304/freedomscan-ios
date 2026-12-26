package expo.modules.fscamera

import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.SystemClock
import android.util.Log
import androidx.camera.core.ImageProxy
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.hypot

/** A code in view, with its corners in sensor coordinates. */
internal class SeenCode(val type: String, val text: String, val corners: FloatArray?)

/** A code that was read: how often, and how often in a row it was not since. */
private class Held(var code: SeenCode, val bars: Boolean, var reads: Int = 1, var misses: Int = 0) {
  /** A QR code corrects itself, bars don't: half of them cut off can still make a valid number. Only what is read again counts. */
  val sure get() = !bars || reads >= READS

  /** Two readings of the same bars. */
  fun sameBars(other: Held): Boolean {
    val (a, b) = (code.corners ?: return false) to (other.code.corners ?: return false)
    val away = hypot((a[0] + a[2] + a[4] + a[6] - b[0] - b[2] - b[4] - b[6]) / 4, (a[1] + a[3] + a[5] + a[7] - b[1] - b[3] - b[5] - b[7]) / 4)
    return bars && other.bars && away < maxOf(size(a), size(b)) / 2
  }
}

/** The longer side. */
private fun size(corners: FloatArray) = maxOf(hypot(corners[2] - corners[0], corners[3] - corners[1]), hypot(corners[6] - corners[0], corners[7] - corners[1]))

/** Passes that have to read bars alike before they are told. */
private const val READS = 3

/**
 * Reads barcodes next to the page finder. It works on a copy of the frame in its own thread, a few
 * times a second, so the outline keeps the full frame rate. Reports the codes in view when the set
 * changes or one of them has moved.
 */
internal class CodeWatcher(private val onCodes: (List<SeenCode>) -> Unit) : AutoCloseable {
  private val worker: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "fs-barcodes").apply { priority = Thread.MIN_PRIORITY + 1 } }
  private val busy = AtomicBoolean(false)

  @Volatile private var kinds: List<String> = emptyList()
  private var lastStart = 0L

  // Owned by the worker.
  private var reader: CodeReader? = null
  private var readerKinds: List<String> = emptyList()
  private val held = LinkedHashMap<Pair<String, String>, Held>()
  private var told: List<SeenCode> = emptyList()

  // Handed from the analysis thread to the worker while `busy`.
  private var picture: Bitmap? = null

  val wanted get() = kinds.isNotEmpty()

  fun watch(kinds: List<String>) {
    this.kinds = kinds
    if (kinds.isEmpty()) forget()
  }

  /** The camera stopped: what is in view when it starts again is news. */
  fun forget() = submit {
    held.clear()
    tell(emptyList())
  }

  private fun tell(codes: List<SeenCode>) {
    if (codes == told) return
    told = codes
    onCodes(codes)
  }

  /** On the analysis thread, before the frame is closed. */
  fun offer(image: ImageProxy) {
    val kinds = kinds
    if (kinds.isEmpty() || image.planes.isEmpty()) return
    val now = SystemClock.elapsedRealtime()
    if (now - lastStart < EVERY_MS || !busy.compareAndSet(false, true)) return
    lastStart = now
    val plane = image.planes[0]
    val bitmap = picture?.takeIf { it.width == image.width && it.height == image.height }
      ?: Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ALPHA_8).also { picture = it }
    val toSensor = Matrix()
    if (!Native.copyLuma(plane.buffer, plane.rowStride, image.width, image.height, bitmap) || !image.imageInfo.sensorToBufferTransformMatrix.invert(toSensor)) {
      busy.set(false)
      return
    }
    submit {
      try {
        read(bitmap, kinds, toSensor)
      } finally {
        busy.set(false)
      }
    }
  }

  private fun read(bitmap: Bitmap, kinds: List<String>, toSensor: Matrix) {
    if (reader == null || readerKinds != kinds) {
      reader = CodeReader(kinds)
      readerKinds = kinds
    }
    val start = System.nanoTime()
    val codes = reader!!.read(bitmap)
    CameraStats.barcode((System.nanoTime() - start) / 1e6)
    val now = codes.associateBy { it.type to it.text }
    for ((key, code) in now) {
      val corners = code.corners?.also(toSensor::mapPoints)
      val before = held[key]
      if (before == null) {
        held[key] = Held(SeenCode(code.type, code.text, corners), code.bars)
      } else {
        before.reads++
        before.misses = 0
        if (moved(before.code.corners, corners)) before.code = SeenCode(code.type, code.text, corners)
      }
    }
    // A code is easily missed for a frame while the phone moves: only believe in a loss after a few.
    held.entries.removeAll { (key, code) -> key !in now && ++code.misses >= (if (code.sure) MISSES else READS) }
    // Of two readings of the same bars the one that came more often is right.
    tell(held.values.filter { it.sure && held.values.none { other -> other !== it && other.reads > it.reads && other.sameBars(it) } }.map { it.code })
  }

  /** Further than a hand's tremble, measured by the size of the code itself. */
  private fun moved(before: FloatArray?, now: FloatArray?): Boolean {
    if (before == null || now == null) return (before == null) != (now == null)
    val still = size(now) * STILL
    return before.indices.any { abs(before[it] - now[it]) > still }
  }

  private fun submit(job: () -> Unit) {
    try {
      worker.execute {
        try {
          job()
        } catch (e: Throwable) {
          Log.w("FsCamera", "barcodes", e)
        }
      }
    } catch (_: RejectedExecutionException) {
      busy.set(false) // (closed)
    }
  }

  override fun close() {
    worker.shutdown()
  }

  private companion object {
    const val EVERY_MS = 120L
    const val STILL = 0.04f
    const val MISSES = 8
  }
}
