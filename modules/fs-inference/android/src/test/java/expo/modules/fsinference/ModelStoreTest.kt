package expo.modules.fsinference

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import java.nio.FloatBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** With ONNX Runtime for this computer and networks that the module writes itself. */
class ModelStoreTest {
  private val environment = OrtEnvironment.getEnvironment()
  private var clock = 1000L
  private val opened = ArrayList<String>()
  private val options = ModelOptions(1)
  private val store = ModelStore({ environment }, ::open, mapOf("inside" to ("asset:///a.onnx" to options))) { clock }

  private fun open(source: String): ModelData {
    opened += source
    if (source == "missing") fail(Problem.MODEL, "not there")
    val bytes = if (source == "broken") ByteArray(100) { it.toByte() } else TinyModels.argMax()
    return ModelData.Mapped(byteBuffer(bytes.size).put(bytes).window(0, bytes.size))
  }

  @Test
  fun `an idle network is freed and comes back by itself`() {
    val first = store.load("a", "file", options)
    clock += 100
    store.load("b", "file", options)
    clock += 50
    assertEquals(1, store.releaseIdle(120)) // only a was idle for that long
    assertEquals(setOf("b"), store.loaded().keys)
    assertNotSame(first, store.get("a"))
    assertEquals(3, opened.size)
  }

  @Test
  fun `using a network keeps it`() {
    val a = store.load("a", "file", options)
    clock += 100
    assertSame(a, store.get("a"))
    clock += 100
    store.touch("a")
    clock += 100
    store.releaseIdle(150)
    assertSame(a, store.get("a"))
  }

  @Test
  fun `loading again only does something when something changed`() {
    val a = store.load("a", "file", options)
    assertSame(a, store.load("a", "file", options))
    assertNotSame(a, store.load("a", "file", ModelOptions(2)))
    store.load("a", "other", ModelOptions(2))
    assertEquals(listOf("file", "file", "other"), opened)
  }

  @Test
  fun `networks of the app need no loading`() {
    assertEquals(listOf("scores"), store.get("inside").inputs.map { it.name })
    store.release("inside")
    store.get("inside")
    assertEquals(listOf("asset:///a.onnx", "asset:///a.onnx"), opened)
  }

  @Test
  fun `a network that cannot be loaded is not remembered`() {
    for (source in listOf("broken", "missing")) {
      assertEquals(Problem.MODEL, assertThrows(InferenceException::class.java) { store.load("x", source, options) }.problem)
      val e = assertThrows(InferenceException::class.java) { store.get("x") }
      assertTrue(e.message!!, e.message!!.contains("not loaded"))
    }
  }

  @Test
  fun `released means unknown`() {
    store.load("a", "file", options)
    store.release("a")
    store.release("a")
    assertThrows(InferenceException::class.java) { store.get("a") }
    store.load("b", "file", options)
    store.releaseAll()
    assertTrue(store.loaded().isEmpty())
    assertThrows(InferenceException::class.java) { store.get("b") }
  }

  @Test
  fun `the best class of every step, the first one if several are equal`() {
    val steps = 7
    val classes = 18710
    val scores = FloatArray(steps * classes) { ((it * 7919L) % 10007 / 10007f) * 0.9f }
    val want = intArrayOf(0, 5, 18709, 18000, 1, 2, 3)
    for (s in 0 until steps) scores[s * classes + want[s]] = 0.95f
    scores[4 * classes + 900] = 0.95f // a tie
    val best = store.load("best", "file", options)
    OnnxTensor.createTensor(environment, FloatBuffer.wrap(scores), longArrayOf(1, steps.toLong(), classes.toLong())).use { tensor ->
      best.session.run(mapOf("scores" to tensor)).use { r ->
        assertArrayEquals(want, (r.get(0) as OnnxTensor).longBuffer.toArray().map { it.toInt() }.toIntArray())
        assertArrayEquals(FloatArray(steps) { 0.95f }, (r.get(1) as OnnxTensor).floatBuffer.toArray(), 0f)
      }
    }
  }
}
