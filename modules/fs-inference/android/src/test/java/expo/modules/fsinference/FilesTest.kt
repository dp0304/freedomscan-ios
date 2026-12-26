package expo.modules.fsinference

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FilesTest {
  @get:Rule val temporary = TemporaryFolder()

  @Test
  fun `a long document does not fill the cache`() {
    val folder = File(temporary.root, "results")
    val files = ResultFiles(folder)
    val saved = (0 until 40).map { files.save(byteArrayOf(it.toByte())) }
    assertEquals(saved.takeLast(ResultFiles.KEEP_NUMBERS).toSet(), folder.listFiles()!!.toSet())
    assertArrayEquals(byteArrayOf(39), saved.last().readBytes())
  }

  @Test
  fun `leftovers of the last start go, new pictures stay`() {
    val old = temporary.newFile("old.jpg").apply { setLastModified(System.currentTimeMillis() - 25 * 3600_000L) }
    val new = temporary.newFile("new.jpg")
    val numbers = temporary.newFile("map.bin")
    ResultFiles(temporary.root).save(byteArrayOf(1))
    assertFalse(old.exists())
    assertFalse(numbers.exists())
    assertTrue(new.exists())
  }

  @Test
  fun `a folder that cannot be written is a write error`() {
    val e = assertThrows(InferenceException::class.java) { ResultFiles(temporary.newFile("a file")).save(byteArrayOf(1)) }
    assertEquals(Problem.WRITE, e.problem)
  }
}
