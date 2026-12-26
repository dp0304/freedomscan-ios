package expo.modules.fsinference

import ai.onnxruntime.OnnxJavaType
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.ByteBuffer
import java.nio.FloatBuffer
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import kotlin.math.min

/**
 * The two steps of text recognition that touch big tensors. Boxes, characters and layout are
 * TypeScript (`packages/ocr`); what goes into the networks here equals `detectionInput` and
 * `lineBatch` there, number for number.
 */
internal class Ocr(private val environment: OrtEnvironment, private val workers: Workers) : AutoCloseable {
  /** Finds the best class of every step inside native memory. */
  private val best: OrtSession by lazy {
    ModelStore.sessionOptions(ModelOptions(threads = 1)).use { environment.createSession(TinyModels.argMax(), it) }
  }

  /** Probability of text per map pixel, 0..255. */
  class TextMap(val width: Int, val height: Int, val data: ByteArray)

  fun detect(model: Model, page: Pixels, side: Int, job: Job): TextMap {
    job.check()
    val input = detectorInput(page, side, workers)
    val w = input.width
    val h = input.height
    job.check()
    OnnxTensor.createTensor(environment, input.values, longArrayOf(1, 3, h.toLong(), w.toLong())).use { tensor ->
      model.session.run(mapOf(model.inputs[0].name to tensor), job.runOptions()).use { result ->
        val probability = (result.get(0) as OnnxTensor).floatBuffer
        val n = w * h
        if (probability.remaining() != n) fail(Problem.MODEL, "This is not a text detector: ${probability.remaining()} values for $w × $h")
        val data = ByteArray(n)
        for (i in 0 until n) data[i] = toByte(probability.get(i) * 255f).toByte()
        return TextMap(w, h, data)
      }
    }
  }

  /** The recogniser's best class per step, without the blanks. */
  class Line(val steps: Int, val ids: IntArray, val at: IntArray, val probs: FloatArray)

  /**
   * Reads the lines in [quads] (8 numbers each, page pixels, first edge = reading direction).
   *
   * Each line is one run on one thread, and [threads] of them go side by side. That beats batches:
   * a page of 64 lines took 1.21 s this way and 1.64 s in batches of 8 on 4 threads. Batches also
   * pad short lines, and the padding changes what is read: 103 of 502 test lines came out with
   * other characters or other positions.
   */
  fun recognize(model: Model, page: Pyramid, quads: DoubleArray, threads: Int, job: Job): Array<Line> {
    val n = quads.size / 8
    val widths = IntArray(n) { Lines.width(quads, it * 8) }
    for (i in 0 until n) page.prepare(Lines.thickness(quads, i * 8))
    // Longest first, so that no thread starts a long line when the others are finished.
    val order = (0 until n).sortedByDescending { widths[it] }
    val lines = arrayOfNulls<Line>(n)
    val scratch = Array(workers.size) { Lines.Scratch() }
    val buffers = arrayOfNulls<ByteBuffer>(workers.size)
    val done = AtomicInteger()
    val input = model.inputs[0].name
    val best = best
    val options = job.runOptions()
    workers.each(n, job, threads) { item, worker ->
      val i = order[item]
      val width = widths[i]
      val padded = Lines.paddedWidth(width)
      val floats = 3 * Lines.HEIGHT * padded
      val values = Lines.sample(page, quads, i * 8, width, padded, scratch[worker])
      // The first line of a worker is its longest: the buffer never has to grow.
      val memory = buffers[worker]?.takeIf { it.capacity() >= floats * 4 } ?: byteBuffer(floats * 4).also { buffers[worker] = it }
      val buffer = memory.asFloatBuffer()
      buffer.put(values, 0, floats)
      buffer.window(0, floats)
      OnnxTensor.createTensor(environment, buffer, longArrayOf(1, 3, Lines.HEIGHT.toLong(), padded.toLong())).use { tensor ->
        model.session.run(mapOf(input to tensor), options).use { scores ->
          best.run(mapOf("scores" to scores.get(0) as OnnxTensor), options).use { reduced ->
            lines[i] = compact((reduced.get(0) as OnnxTensor).longBuffer.toArray(), (reduced.get(1) as OnnxTensor).floatBuffer.toArray(), padded / Lines.STEP)
          }
        }
      }
      job.progress(done.incrementAndGet(), n)
    }
    return Array(n) { lines[it]!! }
  }

  private fun compact(ids: LongArray, probs: FloatArray, steps: Int): Line {
    if (ids.size != steps) fail(Problem.MODEL, "This is not the text recogniser: ${ids.size} steps instead of $steps")
    val n = ids.count { it != 0L }
    val at = IntArray(n)
    var k = 0
    for (i in ids.indices) if (ids[i] != 0L) at[k++] = i
    return Line(steps, IntArray(n) { ids[at[it]].toInt() }, at, FloatArray(n) { probs[at[it]] })
  }

  override fun close() {
    best.close()
  }

  companion object {
    /** The network takes B, G, R planes, with ImageNet's mean and deviation in plane order. */
    private val DETECTOR_INPUT = ImageFormat(
      Channels.BGR,
      nhwc = false,
      type = OnnxJavaType.FLOAT,
      values = arrayOf(0.485 to 0.229, 0.456 to 0.224, 0.406 to 0.225).map { (mean, std) -> FloatArray(256) { ((it / 255.0 - mean) / std).toFloat() } }.toTypedArray(),
    )

    class DetectorInput(val width: Int, val height: Int, val values: FloatBuffer)

    /** The page with its longest side at most [side], both sides multiples of 32. */
    fun detectorInput(page: Pixels, side: Int, workers: Workers): DetectorInput {
      val scale = min(1.0, side.toDouble() / max(page.width, page.height))
      val w = to32(page.width * scale)
      val h = to32(page.height * scale)
      val memory = byteBuffer(DETECTOR_INPUT.bytes(w, h))
      DETECTOR_INPUT.fill(page.resized(w, h, workers), memory, workers)
      return DetectorInput(w, h, memory.asFloatBuffer())
    }

    /** Nearest multiple of 32, like `Math.round` in JavaScript. */
    private fun to32(v: Double): Int = max(32, Math.floor(v / 32 + 0.5).toInt() * 32)
  }
}
