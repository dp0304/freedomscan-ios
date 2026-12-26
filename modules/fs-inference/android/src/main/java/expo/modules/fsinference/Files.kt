package expo.modules.fsinference

import android.graphics.Bitmap
import android.net.Uri
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.UUID

/** A local file from JavaScript: a file:// URI or a path. */
internal fun fileOf(uri: String): File {
  if (uri.startsWith("/")) return File(uri)
  val parsed = Uri.parse(uri)
  if (parsed.scheme != "file") fail(Problem.INPUT, "Only file:// URIs can be read, not \"${uri.take(40)}\"")
  return File(parsed.path ?: fail(Problem.INPUT, "The URI has no path"))
}

/**
 * Files made for JavaScript, in the cache folder. Callers move what they want to keep: pictures stay
 * for a day, and of the number files (one map per page of text) only the newest [KEEP_NUMBERS].
 */
internal class ResultFiles(private val folder: File) {
  private val numbers = ArrayDeque<File>()
  private var cleaned = false

  fun save(bitmap: Bitmap, png: Boolean, quality: Int): File = create(if (png) "png" else "jpg") { out ->
    if (!bitmap.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, quality, out)) throw IOException("the encoder failed")
  }

  fun save(bytes: ByteArray): File = create("bin") { it.write(bytes) }.also {
    numbers += it
    while (numbers.size > KEEP_NUMBERS) numbers.removeFirst().delete()
  }

  private fun create(extension: String, write: (OutputStream) -> Unit): File {
    val file = File(folder, "${UUID.randomUUID()}.$extension")
    try {
      folder.mkdirs()
      if (!cleaned) clean()
      FileOutputStream(file).use(write)
      return file
    } catch (e: IOException) {
      file.delete() // no half files
      fail(Problem.WRITE, "The result cannot be saved: ${e.message}", e)
    }
  }

  /** What is left of earlier starts of the app. */
  private fun clean() {
    cleaned = true
    val limit = System.currentTimeMillis() - 24 * 3600_000L
    folder.listFiles()?.forEach { if (it.extension == "bin" || it.lastModified() < limit) it.delete() }
  }

  companion object {
    const val KEEP_NUMBERS = 16
  }
}
