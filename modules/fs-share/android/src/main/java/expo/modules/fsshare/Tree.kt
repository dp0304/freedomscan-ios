package expo.modules.fsshare

import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.system.ErrnoException
import android.system.OsConstants
import java.io.FileNotFoundException
import java.io.IOException

/**
 * A folder the user has chosen, addressed with plain paths like "發票/2026/a.pdf". Asks the provider
 * directly and remembers what is in a folder for the length of a batch: with `DocumentFile`, every
 * look for a name lists the whole folder again.
 */
internal class Tree(context: Context, private val tree: Uri) {
  private class Item(val id: String, val name: String, val folder: Boolean, val size: Long)

  private val resolver = context.contentResolver
  private val root: String = if (DocumentsContract.isDocumentUri(context, tree)) DocumentsContract.getDocumentId(tree) else DocumentsContract.getTreeDocumentId(tree)
  private val listings = HashMap<String, MutableList<Item>>()

  private fun uriOf(id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)

  /** The folder's name; null when it is gone or may not be used any more. */
  fun name(): String? = try {
    nameOf(uriOf(root))
  } catch (e: Exception) {
    null
  }

  private fun nameOf(uri: Uri): String? = resolver.query(uri, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) ?: "" else null }

  private fun list(folder: String, fresh: Boolean = false): MutableList<Item> {
    if (fresh) listings.remove(folder)
    return listings.getOrPut(folder) {
      val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE)
      val out = ArrayList<Item>()
      val found: Cursor = resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder), columns, null, null, null) ?: throw FileNotFoundException("The folder can't be read")
      found.use { while (it.moveToNext()) out.add(Item(it.getString(0), it.getString(1) ?: "", it.getString(2) == Document.MIME_TYPE_DIR, if (it.isNull(3)) -1 else it.getLong(3))) }
      out
    }
  }

  /** Memory cards don't tell "A.pdf" from "a.pdf". */
  private fun find(folder: String, name: String): Item? = list(folder).let { all -> all.firstOrNull { it.name == name } ?: all.firstOrNull { it.name.equals(name, ignoreCase = true) } }

  private fun partsOf(path: String): List<String> {
    val parts = path.split('/').filter { it.isNotEmpty() }
    if (parts.isEmpty() || parts.any { it == "." || it == ".." }) fail("failed", "Not a path")
    return parts
  }

  private fun folderOf(parts: List<String>, make: Boolean): String? {
    var at = root
    for (part in parts) {
      val known = find(at, part)
      if (known != null && !known.folder) fail("failed", "A file is where a folder should be")
      at = known?.id ?: if (make) create(at, Document.MIME_TYPE_DIR, part).id else return null
    }
    return at
  }

  private fun create(folder: String, mime: String, name: String): Item {
    val uri = DocumentsContract.createDocument(resolver, uriOf(folder), mime, name) ?: throw FileNotFoundException("The folder doesn't take new files")
    // The provider has the last word on the name.
    val item = Item(DocumentsContract.getDocumentId(uri), nameOf(uri) ?: name, mime == Document.MIME_TYPE_DIR, 0)
    list(folder).add(item)
    return item
  }

  /** The path it has now: with `replace` false an existing file of that name stays and ours is numbered. */
  fun copyIn(source: Uri, path: String, mime: String, replace: Boolean): String {
    val parts = partsOf(path)
    val folder = folderOf(parts.dropLast(1), true)!!
    var name = parts.last()
    val old = find(folder, name)?.takeIf { replace && !it.folder }
    if (old == null) name = Names.unique(name, list(folder).mapTo(HashSet()) { it.name.lowercase() })
    val item = old ?: create(folder, mime, name)
    try {
      val input = resolver.openInputStream(source) ?: throw FileNotFoundException("No such file")
      input.use { from ->
        // "w" alone leaves the end of a longer old file behind on some systems.
        val output = resolver.openOutputStream(uriOf(item.id), "wt") ?: throw FileNotFoundException("The folder can't be written")
        output.use { from.copyTo(it, 256 * 1024) }
      }
    } catch (e: Exception) {
      if (old == null) runCatching { remove(folder, item) }
      throw e
    }
    return (parts.dropLast(1) + item.name).joinToString("/")
  }

  private fun remove(folder: String, item: Item) {
    val uri = uriOf(item.id)
    try {
      DocumentsContract.deleteDocument(resolver, uri)
    } catch (e: Exception) {
      // Gone already is as good; still there is not.
      if (runCatching { nameOf(uri) }.getOrNull() != null) throw e
    }
    listings[folder]?.remove(item)
  }

  /** The new path, or null when the provider can't do it: then the caller copies and removes. */
  fun move(from: String, to: String): String? {
    val a = partsOf(from)
    val b = partsOf(to)
    val source = folderOf(a.dropLast(1), false) ?: return null
    val item = find(source, a.last()) ?: return null
    val target = folderOf(b.dropLast(1), true)!!
    if (find(target, b.last()).let { it != null && it.id != item.id }) return null
    var uri = uriOf(item.id)
    try {
      if (target != source) uri = DocumentsContract.moveDocument(resolver, uri, uriOf(source), uriOf(target)) ?: return null
    } catch (e: Exception) {
      return null
    }
    listings[source]?.remove(item)
    if (a.last() != b.last()) {
      try {
        uri = DocumentsContract.renameDocument(resolver, uri, b.last()) ?: uri
      } catch (e: Exception) {
        // Half done is worse than not done.
        if (target != source) runCatching { DocumentsContract.deleteDocument(resolver, uri) } else listings[source]?.add(item)
        return null
      }
    }
    val moved = Item(DocumentsContract.getDocumentId(uri), nameOf(uri) ?: b.last(), item.folder, item.size)
    list(target).let { all -> if (all.none { it.id == moved.id }) all.add(moved) }
    return (b.dropLast(1) + moved.name).joinToString("/")
  }

  fun remove(path: String) {
    val parts = partsOf(path)
    val folder = folderOf(parts.dropLast(1), false) ?: return
    find(folder, parts.last())?.takeIf { !it.folder }?.let { remove(folder, it) }
  }

  /** Removes a folder that has nothing in it any more. True when it is not there afterwards. */
  fun prune(path: String): Boolean {
    val parts = partsOf(path)
    val folder = folderOf(parts.dropLast(1), false) ?: return true
    val item = find(folder, parts.last()) ?: return true
    if (!item.folder || list(item.id, fresh = true).isNotEmpty()) return false
    remove(folder, item)
    return true
  }

  /** Files with their sizes and folders in one folder ("" is the chosen one); null when it isn't there. */
  fun files(path: String): List<Map<String, Any>>? {
    val folder = (if (path.isEmpty()) root else folderOf(partsOf(path), false)) ?: return null
    return list(folder, fresh = true).map { mapOf("name" to it.name, "folder" to it.folder, "size" to it.size.toDouble()) }
  }
}

/** One `Tree` for a batch of calls; forgotten soon, because the user can change the folder at any time. */
internal class Trees(private val context: () -> Context) {
  private var tree: Tree? = null
  private var uri: String = ""
  private var used = 0L

  @Synchronized
  fun <T> use(at: String, work: (Tree) -> T): T {
    val old = tree?.takeIf { at == uri && SystemClock.elapsedRealtime() - used < 5_000 }
    try {
      if (old != null) {
        try {
          return work(old)
        } catch (e: IOException) {
          if (noSpace(e)) throw e
        } catch (e: IllegalArgumentException) {
          // Something has moved since we looked: once more with fresh eyes.
        }
      }
      val fresh = Tree(context(), Uri.parse(at))
      tree = fresh
      uri = at
      return work(fresh)
    } catch (e: SecurityException) {
      fail("denied", "The app may not use this folder any more", e)
    } catch (e: Exception) {
      if (e is expo.modules.kotlin.exception.CodedException) throw e
      if (noSpace(e)) fail("space", "No room left", e)
      if (Tree(context(), Uri.parse(at)).name() == null) fail("gone", "The folder is gone", e)
      fail("failed", e.message ?: "The folder can't be written", e)
    } finally {
      used = SystemClock.elapsedRealtime()
    }
  }

  private fun noSpace(e: Throwable?): Boolean = e != null && ((e is ErrnoException && e.errno == OsConstants.ENOSPC) || noSpace(e.cause))
}
