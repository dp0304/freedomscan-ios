package expo.modules.fsinference

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class TilesTest {
  @Test
  fun `tiles cover everything, share enough and stay inside`() {
    for (total in listOf(1, 99, 100, 101, 180, 181, 1000, 1697)) {
      for (overlap in listOf(0, 1, 20, 99)) {
        val starts = Tiles.starts(total, 100, overlap)
        val name = "$total px, overlap $overlap: ${starts.toList()}"
        assertEquals(name, 0, starts.first())
        assertTrue(name, starts.last() + 100 >= total)
        if (total >= 100) assertEquals(name, total, starts.last() + 100)
        starts.toList().zipWithNext().forEach { (a, b) -> assertTrue(name, b > a && a + 100 - b >= overlap) }
      }
    }
    assertArrayEquals(intArrayOf(0, 80), Tiles.starts(180, 100, 20))
  }

  /** A picture cut into tiles and laid down again. */
  private fun assemble(width: Int, height: Int, size: Int, overlap: Int, tile: (x: Int, y: Int) -> ArrayPixels): ArrayCanvas {
    val canvas = ArrayCanvas(width, height)
    val xs = Tiles.starts(width, size, overlap)
    val ys = Tiles.starts(height, size, overlap)
    ys.forEachIndexed { j, y ->
      xs.forEachIndexed { i, x ->
        val next = if (i == xs.size - 1) 0 else x + size - xs[i + 1]
        Tiles.blend(
          canvas, tile(x, y), x, y,
          Tiles.ramp(size, if (i == 0) 0 else xs[i - 1] + size - x),
          Tiles.ramp(size, if (j == 0) 0 else ys[j - 1] + size - y),
          Tiles.ramp(next, next),
        )
      }
    }
    return canvas
  }

  @Test
  fun `tiles that agree give the picture back`() {
    val picture = noise(230, 170)
    val whole = assemble(230, 170, 64, 16) { x, y -> ArrayPixels(64, 64, IntArray(64 * 64).also { picture.read(x, y, 64, 64, it, 0, 64) }) }
    assertArrayEquals(picture.data, whole.data)
  }

  @Test
  fun `a wrong border never shows`() {
    // Networks go wrong close to the edge of their input. Here the outer 4 px of each tile are white.
    val canvas = assemble(230, 170, 64, 16) { _, _ -> ArrayPixels(64, 64, IntArray(64 * 64) { i -> grey(if (i % 64 in 4..59 && i / 64 in 4..59) 100 else 255) }) }
    for (y in 4 until 166) for (x in 4 until 226) assertEquals("at $x, $y", grey(100), canvas.data[y * 230 + x])
  }

  @Test
  fun `neighbours fade into each other`() {
    // The left tile is black, the right one white, and they share 32 px.
    val canvas = ArrayCanvas(96, 64)
    val next = Tiles.ramp(32, 32)
    Tiles.blend(canvas, ArrayPixels(64, 64, IntArray(64 * 64) { grey(0) }), 0, 0, null, null, next)
    Tiles.blend(canvas, ArrayPixels(64, 64, IntArray(64 * 64) { grey(255) }), 32, 0, Tiles.ramp(64, 32), null, null)
    val row = canvas.data.take(96).map { it and 255 }
    assertTrue("$row", row.take(40).all { it == 0 } && row.drop(56).all { it == 255 })
    row.subList(40, 56).zipWithNext().forEach { (a, b) -> assertTrue("$row", b > a && b - a < 20) }
  }

  @Test
  fun `a soft mask covers all that was marked and ends after twice the radius`() {
    val marked = { i: Int -> i % 80 in 30..49 && i / 80 in 25..34 }
    val soft = Mask(80, 60, ByteArray(80 * 60) { if (marked(it)) -1 else 0 }).feathered(5)
    for (i in soft.data.indices) {
      val v = soft.data[i].toInt() and 255
      val x = i % 80
      val y = i / 80
      if (marked(i)) assertEquals("at $x, $y", 255, v)
      if (x < 20 || x > 59 || y < 15 || y > 44) assertEquals("at $x, $y", 0, v)
    }
    val across = (15..30).map { soft.data[30 * 80 + it].toInt() and 255 }
    assertTrue("$across", across.zipWithNext().all { (a, b) -> b >= a } && across.count { it in 1..254 } >= 8)
  }

  @Test
  fun `masks know where they are empty`() {
    val mask = Mask(100, 50, ByteArray(5000).also { it[20 * 100 + 70] = 1 })
    assertFalse(mask.empty)
    assertTrue(mask.touches(60, 10, 20, 20))
    assertTrue(mask.touches(-10, -10, 200, 200))
    assertFalse(mask.touches(0, 0, 70, 50))
    assertFalse(mask.touches(0, 21, 100, 100))
    val nothing = Mask(10, 10, ByteArray(100))
    assertTrue(nothing.empty)
    assertSame(nothing, nothing.feathered(8))
  }
}
