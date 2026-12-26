package expo.modules.fsinference

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pictures go into the networks exactly as `packages/imaging` and `packages/ocr` would put them
 * there: golden.txt holds hashes of their numbers (see scripts/golden.ts).
 */
class SamplingTest {
  private val workers = testWorkers(3)

  private class Case(val name: String, val kind: String, val numbers: List<Double>, val hash: String) {
    fun int(i: Int) = numbers[i].toInt()
  }

  private fun cases(kind: String): List<Case> {
    val all = javaClass.getResourceAsStream("/golden.txt")!!.bufferedReader().readLines().filter { it.isNotBlank() && !it.startsWith("#") }.map { line ->
      val words = line.split(" ")
      Case(words.dropLast(1).joinToString(" "), words.first(), words.drop(1).dropLast(1).map { it.toDouble() }, words.last())
    }
    return all.filter { it.kind == kind }.also { assertTrue("no $kind in golden.txt", it.isNotEmpty()) }
  }

  @Test
  fun `pictures are scaled like in packages-imaging`() {
    for (c in cases("resize")) {
      val out = noise(c.int(0), c.int(1)).resized(c.int(6), c.int(7), workers, Area(c.numbers[2], c.numbers[3], c.numbers[4], c.numbers[5]))
      val rgb = ByteArray(out.data.size * 3) { (out.data[it / 3] ushr (16 - 8 * (it % 3))).toByte() }
      assertEquals(c.name, c.hash, hash(rgb))
    }
  }

  @Test
  fun `the detector gets the same numbers as in packages-ocr`() {
    for (c in cases("detector")) {
      val input = Ocr.detectorInput(noise(c.int(0), c.int(1)), c.int(2), workers)
      assertEquals(c.name, "${c.int(3)} × ${c.int(4)}", "${input.width} × ${input.height}")
      assertEquals(c.name, c.hash, hash(input.values))
    }
  }

  @Test
  fun `lines are sampled like in packages-ocr`() {
    for (c in cases("line")) {
      val page = Pyramid(noise(c.int(0), c.int(1)), workers)
      // Somewhere in the middle of the array, as in a page with many lines.
      val quads = DoubleArray(24) { c.numbers[2 + it % 8] }
      val width = Lines.width(quads, 8)
      assertEquals(c.name, c.int(10), width)
      assertEquals(c.name, c.int(11), Lines.paddedWidth(width))
      // Scratch memory is dirty from the line before.
      val scratch = Lines.Scratch().apply { tensor(500_000).fill(7f); pixels(10).fill(-1) }
      val tensor = Lines.sample(page, quads, 8, width, Lines.paddedWidth(width), scratch)
      assertEquals(c.name, c.hash, hash(FloatBuffer.wrap(tensor, 0, 3 * Lines.HEIGHT * Lines.paddedWidth(width))))
    }
  }

  @Test
  fun `the number of threads changes nothing`() {
    val page = noise(500, 700)
    val one = page.resized(311, 402, testWorkers(1)).data
    for (n in listOf(2, 5)) assertTrue("$n threads", one.contentEquals(page.resized(311, 402, testWorkers(n)).data))
  }

  private fun hash(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun hash(values: FloatBuffer): String {
    val bytes = ByteBuffer.allocate(values.remaining() * 4).order(ByteOrder.LITTLE_ENDIAN)
    bytes.asFloatBuffer().put(values.duplicate())
    return hash(bytes.array())
  }
}
