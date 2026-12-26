package expo.modules.fsshare

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile
import java.util.zip.ZipFile

class ZipTest {
  @get:Rule val folder = TemporaryFolder()

  private fun file(bytes: ByteArray) = folder.newFile().apply { writeBytes(bytes) }

  @Test fun `both ways of writing give the same, readable archive`() {
    val a = ByteArray(600_000) { (it * 31).toByte() }
    val plan = ZipPlan(listOf(ZipItem(file(a), "考卷/數學 1.pdf"), ZipItem(file(ByteArray(0)), "leer.txt"), ZipItem(file("hi".toByteArray()), "考卷/b.txt")))
    val saved = File(folder.root, "out.zip")
    var counted = 0L
    plan.save(saved) { counted += it }
    assertEquals(plan.length, saved.length())
    assertEquals(600_002L, counted)
    ZipFile(saved).use { z ->
      assertEquals(listOf("考卷/數學 1.pdf", "leer.txt", "考卷/b.txt"), z.entries().toList().map { it.name })
      assertArrayEquals(a, z.getInputStream(z.getEntry("考卷/數學 1.pdf")).readBytes())
    }
    val sent = ByteArrayOutputStream()
    plan.send(sent) {}
    assertArrayEquals(saved.readBytes(), sent.toByteArray())
  }

  @Test fun `archives over 4 GB have the length they promise and can be read`() {
    // Files with a hole take no room on the disk.
    val big = folder.newFile().apply { RandomAccessFile(this, "rw").use { it.setLength(4_300_000_000L) } }
    val plan = ZipPlan(listOf(ZipItem(big, "big.bin"), ZipItem(file("after".toByteArray()), "after.txt")))
    var length = 0L
    val tail = ArrayDeque<ByteArray>()
    plan.send(object : OutputStream() {
      override fun write(b: Int) = write(byteArrayOf(b.toByte()))
      override fun write(b: ByteArray, off: Int, len: Int) {
        length += len
        if (len < 100_000) tail.addLast(b.copyOfRange(off, off + len))
      }
    }) {}
    assertEquals(plan.length, length)
    // Directory of two entries with zip64 fields, then the three end records.
    val end = tail.last()
    assertTrue(plan.length > 4_300_000_000L && end.size == 98 + (46 + 7 + 20) + (46 + 9 + 12))
  }

  @Test fun `names from outside`() {
    assertEquals("b.pdf", Names.safe("a/../b.pdf"))
    assertEquals("a_b.pdf", Names.safe("a:b.pdf. "))
    assertEquals("file", Names.safe(" . "))
    val long = Names.safe("長".repeat(300) + ".pdf")
    assertTrue(long.endsWith("長.pdf") && long.toByteArray().size <= 180)
    val taken = HashSet<String>()
    assertEquals(listOf("A.pdf", "a (2).pdf", "a (3).pdf", "b"), listOf("A.pdf", "a.pdf", "a.pdf", "b").map { Names.unique(it, taken) })
  }
}
