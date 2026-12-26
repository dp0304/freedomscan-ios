package expo.modules.fsinference

import ai.onnxruntime.OnnxJavaType
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import java.nio.ByteBuffer
import java.nio.FloatBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class TensorsTest {
  private val environment = OrtEnvironment.getEnvironment()
  private val workers = testWorkers(1)
  /** Two pixels, one above the other. */
  private val picture = ArrayPixels(1, 2, intArrayOf(0xff102030.toInt(), 0xff405060.toInt()))

  private fun filled(format: ImageFormat): ByteBuffer = byteBuffer(format.bytes(1, 2)).also { format.fill(picture, it, workers) }

  private fun values(channels: Channels) = ImageFormat.values(channels.planes, 1.0, emptyList(), emptyList(), null)

  @Test
  fun `planes and rows, in the order the network wants`() {
    fun floats(channels: Channels, nhwc: Boolean) = filled(ImageFormat(channels, nhwc, OnnxJavaType.FLOAT, values(channels))).asFloatBuffer().toArray().map { it.toInt() }
    assertEquals(listOf(0x10, 0x40, 0x20, 0x50, 0x30, 0x60), floats(Channels.RGB, nhwc = false))
    assertEquals(listOf(0x30, 0x60, 0x20, 0x50, 0x10, 0x40), floats(Channels.BGR, nhwc = false))
    assertEquals(listOf(0x10, 0x20, 0x30, 0x40, 0x50, 0x60), floats(Channels.RGB, nhwc = true))
    assertEquals(listOf(luma(picture.data[0]), luma(picture.data[1])), floats(Channels.GRAY, nhwc = false))
    assertArrayEquals(longArrayOf(1, 3, 2, 1), ImageFormat(Channels.RGB, false, OnnxJavaType.FLOAT, values(Channels.RGB)).dims(1, 2))
    assertArrayEquals(longArrayOf(1, 2, 1, 3), ImageFormat(Channels.RGB, true, OnnxJavaType.FLOAT, values(Channels.RGB)).dims(1, 2))
  }

  @Test
  fun `bytes stay bytes`() {
    assertArrayEquals(byteArrayOf(0x10, 0x20, 0x30, 0x40, 0x50, 0x60), filled(ImageFormat(Channels.RGB, true, OnnxJavaType.UINT8, values(Channels.RGB))).toArray())
    assertThrows(InferenceException::class.java) { ImageFormat(Channels.RGB, true, OnnxJavaType.INT64, values(Channels.RGB)) }
  }

  @Test
  fun `network values follow scale, mean, std and threshold`() {
    val v = ImageFormat.values(3, 1 / 255.0, listOf(0.5, 0.25, 0.0), listOf(0.5, 1.0, 2.0), null)
    assertArrayEquals(floatArrayOf(-1f, -0.25f, 0f), FloatArray(3) { v[it][0] }, 1e-7f)
    assertArrayEquals(floatArrayOf(1f, 0.75f, 0.5f), FloatArray(3) { v[it][255] }, 1e-7f)
    // One number counts for all planes.
    assertArrayEquals(floatArrayOf(2f, 2f, 2f), ImageFormat.values(3, 1 / 255.0, listOf(0.0), listOf(0.5), null).map { it[255] }.toFloatArray(), 1e-7f)
    val hard = ImageFormat.values(1, 1 / 255.0, emptyList(), emptyList(), 128)[0]
    assertArrayEquals(floatArrayOf(0f, 0f, 1f, 1f), floatArrayOf(hard[0], hard[127], hard[128], hard[255]), 1e-7f)
  }

  private fun <T> raster(values: FloatArray, vararg dims: Long, nhwc: Boolean? = null, low: Float? = null, high: Float? = null, sigmoid: Boolean = false, use: (Raster) -> T): T =
    OnnxTensor.createTensor(environment, FloatBuffer.wrap(values), dims).use { use(Raster(it, nhwc, low, high, sigmoid)) }

  @Test
  fun `outputs become pictures whatever their layout`() {
    val planes = floatArrayOf(0f, .2f, .4f, .6f, .8f, 1f) // R R G G B B
    val pixels = intArrayOf(0xff0066cc.toInt(), 0xff3399ff.toInt())
    assertArrayEquals(pixels, raster(planes, 1, 3, 1, 2) { it.picture(false, workers).data })
    assertArrayEquals(pixels, raster(planes, 3, 1, 2) { it.picture(false, workers).data })
    assertArrayEquals(pixels, raster(floatArrayOf(0f, .4f, .8f, .2f, .6f, 1f), 1, 1, 2, 3, nhwc = true) { it.picture(false, workers).data })
    assertArrayEquals(intArrayOf(0xffcc6600.toInt(), 0xffff9933.toInt()), raster(planes, 1, 3, 1, 2) { it.picture(true, workers).data })
    // −1..1, and too large values are cut off.
    assertArrayEquals(intArrayOf(grey(0), grey(128), grey(255)), raster(floatArrayOf(-1f, 0.004f, 3f), 1, 1, 1, 3, low = -1f, high = 1f) { it.picture(false, workers).data })
  }

  @Test
  fun `maps can be logits or have any range`() {
    assertArrayEquals(intArrayOf(grey(0), grey(128), grey(255)), raster(floatArrayOf(-20f, 0.01f, 20f), 1, 3, sigmoid = true) { it.map(workers).data })
    assertArrayEquals(intArrayOf(grey(0), grey(51), grey(255)), raster(floatArrayOf(5f, 6f, 10f), 1, 1, 1, 3) { it.stretch(); it.map(workers).data })
    // The same value everywhere: black, not a division by zero.
    assertArrayEquals(intArrayOf(grey(0), grey(0)), raster(floatArrayOf(5f, 5f), 1, 1, 1, 2) { it.stretch(); it.map(workers).data })
  }

  @Test
  fun `what is not a picture is refused`() {
    assertThrows(InferenceException::class.java) { raster(FloatArray(8), 2, 1, 2, 2) { } } // two pictures
    assertThrows(InferenceException::class.java) { raster(FloatArray(8), 8) { } }
    assertThrows(InferenceException::class.java) { raster(FloatArray(8), 1, 2, 2, 2) { it.picture(false, workers) } } // two planes
  }

  @Test
  fun `tensors need the right number of bytes`() {
    val bytes = ByteBuffer.wrap(ByteArray(24))
    Tensors.create(environment, bytes, OnnxJavaType.FLOAT, longArrayOf(2, 3)).use { assertArrayEquals(longArrayOf(2, 3), it.info.shape) }
    bytes.rewind()
    for (dims in listOf(longArrayOf(2, 2), longArrayOf(-2, -3), longArrayOf(7))) {
      assertEquals(Problem.INPUT, assertThrows(InferenceException::class.java) { Tensors.create(environment, bytes, OnnxJavaType.FLOAT, dims) }.problem)
    }
  }

  @Test
  fun `errors have a code`() {
    assertEquals("cancelled", problemOf(java.util.concurrent.CancellationException()).code)
    assertEquals("memory", problemOf(OutOfMemoryError()).code)
    assertEquals("unavailable", problemOf(UnsatisfiedLinkError()).code)
    assertEquals("run", problemOf(NullPointerException()).code)
    assertEquals("image", problemOf(InferenceException(Problem.IMAGE, "")).code)
  }
}
