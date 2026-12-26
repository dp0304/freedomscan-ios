package expo.modules.fsentry

import java.io.File
import java.io.FileNotFoundException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test

/** Another app may be given one folder; the system tells by the text of the address whether a document lies in it. */
class ShelfTest {
  private lateinit var home: File
  private lateinit var root: File
  private lateinit var shelf: Shelf

  @Before
  fun files() {
    home = File.createTempFile("shelf", "").canonicalFile.apply { delete(); mkdirs() }
    root = File(home, "documents").apply { mkdirs() }
    for (path in listOf("Water.pdf", "Invoices/Power.pdf", "Invoices/2026/May.PDF", "Contracts/Flat.pdf", "Wallet/Passport.pdf", ".trash/Old.pdf", "Invoices/notes.txt")) {
      File(root, path).apply { parentFile!!.mkdirs(); writeText(path) }
    }
    File(home, "Secret.pdf").writeText("outside")
    shelf = Shelf(root, setOf("Wallet"))
  }

  @After
  fun gone() {
    home.deleteRecursively()
  }

  private fun refused(id: String) {
    assertThrows(id, FileNotFoundException::class.java) { shelf.fileOf(id) }
  }

  @Test
  fun `what is listed can be opened by the name it was given`() {
    for (f in shelf.all().toList() + shelf.list(root)) assertEquals(f, shelf.fileOf(shelf.idOf(f)))
    assertEquals(root, shelf.fileOf("library"))
    assertEquals("library/Invoices/Power.pdf", shelf.idOf(File(root, "Invoices/Power.pdf")))
  }

  @Test
  fun `no way out of a folder that an app was given`() {
    refused("library/Invoices/../Contracts/Flat.pdf")
    refused("library/Invoices/../Water.pdf")
    refused("library/Invoices/./Power.pdf")
    refused("library/Invoices//Power.pdf")
    refused("library/Invoices/..")
    refused("library/Invoices/")
    refused("Invoices/Power.pdf")
  }

  @Test
  fun `nothing outside, hidden, locked or of another kind`() {
    refused("library/../Secret.pdf")
    refused("library//${home.path}/Secret.pdf")
    refused("library/Wallet/Passport.pdf")
    refused("library/Wallet")
    refused("library/.trash/Old.pdf")
    refused("library/Invoices/notes.txt")
    refused("library/Nowhere.pdf")
    refused("")
  }

  @Test
  fun `the lists`() {
    assertEquals(setOf("Water.pdf", "Invoices", "Contracts"), shelf.list(root).map { it.name }.toSet())
    assertEquals(setOf("Water.pdf", "Power.pdf", "May.PDF", "Flat.pdf"), shelf.all().map { it.name }.toSet())
    assertEquals("Invoices/2026", shelf.folderOf(File(root, "Invoices/2026/May.PDF")))
    assertEquals(null, shelf.folderOf(File(root, "Water.pdf")))
  }
}
