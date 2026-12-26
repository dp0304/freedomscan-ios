package expo.modules.fsentry

import java.io.File
import java.io.FileNotFoundException

/**
 * What of the library may be seen from outside, and what it is called there: "library/Invoices/Water.pdf". No Android in
 * it, so that it can be tried on a computer (`src/test`). `closed`: folders behind a lock of their own.
 */
internal class Shelf(private val root: File, private val closed: Set<String>) {
  fun idOf(f: File): String = if (f == root) TOP else "$TOP/${inside(f)}"

  /** Nothing outside of the library, nothing hidden, nothing behind a lock, whatever the address says. */
  fun fileOf(id: String): File {
    val f = (if (id == TOP) root else File(root, id.removePrefix("$TOP/"))).canonicalFile
    // Only the names given out here. Whether something lies in a folder that an app was given is told from the text alone, and
    // "Invoices/../Contracts/x.pdf" begins like something in "Invoices".
    if (idOf(f) != id) throw FileNotFoundException(id)
    if (f != root && !(f.path.startsWith("${root.path}/") && f.exists() && mayShow(f))) throw FileNotFoundException(id)
    return f
  }

  fun mayShow(f: File): Boolean {
    val path = inside(f)
    if (path.split('/').any { it.startsWith(".") }) return false
    if (!f.isDirectory && !f.name.endsWith(".pdf", ignoreCase = true)) return false
    return closed.none { path == it || path.startsWith("$it/") }
  }

  fun list(folder: File): List<File> = folder.listFiles()?.filter(::mayShow) ?: emptyList()

  fun all(): Sequence<File> = root.walkTopDown().onEnter { it == root || mayShow(it) }.filter { it.isFile && mayShow(it) }

  /** The folder a document lies in; null at the top. */
  fun folderOf(f: File): String? = f.parentFile?.takeIf { it != root }?.let(::inside)

  private fun inside(f: File): String = f.relativeTo(root).invariantSeparatorsPath

  companion object {
    const val TOP = "library"
  }
}
