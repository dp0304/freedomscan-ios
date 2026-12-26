package expo.modules.fsentry

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Point
import android.graphics.pdf.PdfRenderer
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import java.io.File
import java.io.FileNotFoundException
import java.text.Normalizer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The library in the system's file picker: whoever is asked for a file in another app finds the documents there,
 * without exporting them first. The library is a folder of PDFs, so the folder is all this reads; the app itself
 * need not run. Only to look at and to take a copy from: nothing is written, renamed or deleted from outside.
 *
 * Which folder that is, and whether it may be seen at all, the app writes down (`share`): with the app lock on
 * there is nothing here, as if the app were not installed.
 */
class LibraryProvider : DocumentsProvider() {
  override fun onCreate(): Boolean = true

  override fun queryRoots(projection: Array<out String>?): Cursor {
    val rows = MatrixCursor(projection ?: ROOT)
    val context = context ?: return rows
    if (shelf() == null) return rows
    rows.newRow().apply {
      add(Root.COLUMN_ROOT_ID, Shelf.TOP)
      add(Root.COLUMN_DOCUMENT_ID, Shelf.TOP)
      add(Root.COLUMN_TITLE, context.applicationInfo.loadLabel(context.packageManager).toString())
      add(Root.COLUMN_ICON, context.applicationInfo.icon)
      add(Root.COLUMN_MIME_TYPES, "$PDF\n${Document.MIME_TYPE_DIR}")
      add(Root.COLUMN_FLAGS, Root.FLAG_LOCAL_ONLY or Root.FLAG_SUPPORTS_SEARCH or Root.FLAG_SUPPORTS_RECENTS or Root.FLAG_SUPPORTS_IS_CHILD)
    }
    return rows
  }

  override fun queryDocument(documentId: String, projection: Array<out String>?): Cursor =
    MatrixCursor(projection ?: DOCUMENT).also { it.add(fileOf(documentId), false) }

  override fun queryChildDocuments(parentDocumentId: String, projection: Array<out String>?, sortOrder: String?): Cursor {
    val rows = MatrixCursor(projection ?: DOCUMENT)
    val folder = fileOf(parentDocumentId)
    for (f in shelf()?.list(folder).orEmpty()) rows.add(f, false)
    rows.setNotificationUri(context!!.contentResolver, DocumentsContract.buildChildDocumentsUri(authority(context!!), parentDocumentId))
    return rows
  }

  /** The latest documents, for the picker's own "recent" page. */
  override fun queryRecentDocuments(rootId: String, projection: Array<out String>?): Cursor {
    val rows = MatrixCursor(projection ?: DOCUMENT)
    for (f in all().sortedByDescending { it.lastModified() }.take(MOST)) rows.add(f, true)
    return rows
  }

  /** By name; the names carry the kind, the day, the sender and the amount. */
  override fun querySearchDocuments(rootId: String, query: String, projection: Array<out String>?): Cursor {
    val rows = MatrixCursor(projection ?: DOCUMENT)
    val words = plain(query).split(' ').filter { it.isNotEmpty() }
    if (words.isEmpty()) return rows
    val found = all().filter { f -> plain(f.name).let { name -> words.all { it in name } } }
    for (f in found.sortedByDescending { it.lastModified() }.take(MOST)) rows.add(f, true)
    return rows
  }

  override fun getDocumentType(documentId: String): String = typeOf(fileOf(documentId))

  override fun isChildDocument(parentDocumentId: String, documentId: String): Boolean =
    documentId == parentDocumentId || documentId.startsWith("$parentDocumentId/")

  override fun openDocument(documentId: String, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
    if (mode.any { it == 'w' || it == 'a' || it == 't' }) throw UnsupportedOperationException("read only")
    return ParcelFileDescriptor.open(fileOf(documentId), ParcelFileDescriptor.MODE_READ_ONLY)
  }

  /** The first page. A PDF with a password has none: the picker shows its own sign. */
  override fun openDocumentThumbnail(documentId: String, sizeHint: Point, signal: CancellationSignal?): AssetFileDescriptor {
    val file = fileOf(documentId)
    val picture = File.createTempFile("picker", ".jpg", context!!.cacheDir)
    try {
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        PdfRenderer(fd).use { pdf ->
          pdf.openPage(0).use { page ->
            val scale = min(sizeHint.x / page.width.toFloat(), sizeHint.y / page.height.toFloat())
            val drawn = Bitmap.createBitmap(max(1, (page.width * scale).roundToInt()), max(1, (page.height * scale).roundToInt()), Bitmap.Config.ARGB_8888)
            drawn.eraseColor(Color.WHITE)
            page.render(drawn, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            picture.outputStream().use { drawn.compress(Bitmap.CompressFormat.JPEG, 85, it) }
            drawn.recycle()
          }
        }
      }
      return AssetFileDescriptor(ParcelFileDescriptor.open(picture, ParcelFileDescriptor.MODE_READ_ONLY), 0, picture.length())
    } catch (e: Exception) {
      throw FileNotFoundException("no picture: ${e.message}")
    } finally {
      // Whoever holds it open can still read it, and nothing of a document is left lying in the cache.
      picture.delete()
    }
  }

  // The folder --------------------------------------------------------------------------------------

  /** Null: nothing is to be seen. */
  private fun shelf(): Shelf? {
    val saved = saved(context!!)
    val root = saved.getString(FOLDER, null)?.let { File(it).canonicalFile }?.takeIf { it.isDirectory } ?: return null
    // Folders behind a lock of their own (the ID wallet's), as they are called in the library.
    return Shelf(root, saved.getStringSet(CLOSED, null) ?: emptySet())
  }

  private fun fileOf(id: String): File = (shelf() ?: throw FileNotFoundException(id)).fileOf(id)
  private fun all(): Sequence<File> = shelf()?.all() ?: emptySequence()

  /** `from`: found by a search or among the latest, where the folder is not to be seen. */
  private fun MatrixCursor.add(f: File, from: Boolean) {
    val shelf = shelf() ?: return
    newRow().apply {
      add(Document.COLUMN_DOCUMENT_ID, shelf.idOf(f))
      add(Document.COLUMN_DISPLAY_NAME, f.name)
      add(Document.COLUMN_MIME_TYPE, typeOf(f))
      add(Document.COLUMN_LAST_MODIFIED, f.lastModified())
      add(Document.COLUMN_SIZE, if (f.isDirectory) null else f.length())
      add(Document.COLUMN_FLAGS, if (f.isDirectory) Document.FLAG_DIR_PREFERS_LAST_MODIFIED else Document.FLAG_SUPPORTS_THUMBNAIL)
      if (from) shelf.folderOf(f)?.let { add(Document.COLUMN_SUMMARY, it) }
    }
  }

  private fun typeOf(f: File): String = if (f.isDirectory) Document.MIME_TYPE_DIR else PDF

  /** "Müller" is found with "muller", wide digits with narrow ones. */
  private fun plain(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFKD).replace(Regex("\\p{Mn}+"), "").lowercase()

  companion object {
    private const val PDF = "application/pdf"
    private const val MOST = 60
    private const val FOLDER = "library"
    private const val CLOSED = "library-closed"
    private val ROOT = arrayOf(Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_TITLE, Root.COLUMN_ICON, Root.COLUMN_MIME_TYPES, Root.COLUMN_FLAGS)
    private val DOCUMENT = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE, Document.COLUMN_FLAGS, Document.COLUMN_SUMMARY)

    private fun saved(context: Context) = context.getSharedPreferences("fs-entry", Context.MODE_PRIVATE)
    private fun authority(context: Context) = "${context.packageName}.library"

    /** `folder` null: nothing is seen from outside (any more). */
    fun share(context: Context, folder: String?, closed: List<String>) {
      val was = saved(context)
      if (was.getString(FOLDER, null) == folder && (was.getStringSet(CLOSED, null) ?: emptySet<String>()) == closed.toSet()) return
      was.edit().putString(FOLDER, folder).putStringSet(CLOSED, closed.toSet()).commit()
      context.contentResolver.notifyChange(DocumentsContract.buildRootsUri(authority(context)), null)
    }
  }
}
