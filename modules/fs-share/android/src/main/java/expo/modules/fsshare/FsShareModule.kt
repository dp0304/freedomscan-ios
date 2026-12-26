package expo.modules.fsshare

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.WindowManager
import expo.modules.fsshare.server.Offer
import expo.modules.fsshare.server.Server
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class NamedFile : Record {
  @Field val uri: String = ""
  @Field val name: String = ""
}

class PathFile : Record {
  @Field val uri: String = ""
  @Field val path: String = ""
}

class OfferedFile : Record {
  @Field val key: String = ""
  /** Empty while the file is still being made. */
  @Field val uri: String = ""
  @Field val name: String = ""
  @Field val mime: String = "application/octet-stream"
  @Field val detail: String = ""
  @Field val thumb: String = ""
}

/** `src/native/fs-share.ts` is the other side of this: names, payloads and error codes must match. */
class FsShareModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val trees = Trees { context }
  private val stops = ConcurrentHashMap<String, AtomicBoolean>()
  @Volatile private var server: Server? = null

  override fun definition() = ModuleDefinition {
    Name("FsShare")
    Events("onZip", "onServer")

    AsyncFunction("shareMany") { files: List<NamedFile>, mime: String, title: String ->
      if (files.isEmpty()) fail("empty", "Nothing to share")
      val shared = files.map { f ->
        val file = localFile(f.uri)
        providerUri(context, file, f.name.ifEmpty { file.name }) to f.name
      }
      appContext.throwingActivity.startActivity(shareIntent(context, shared, mime, title))
    }

    AsyncFunction("zip") Coroutine { job: String, files: List<PathFile>, out: String -> withContext(Dispatchers.IO) { zip(job, files, out) } }
    Function("stopZip") { job: String -> stops[job]?.set(true) }

    // Folders the user has chosen.
    AsyncFunction("copyToTree") Coroutine { uri: String, tree: String, path: String, mime: String, replace: Boolean ->
      withContext(Dispatchers.IO) { trees.use(tree) { it.copyIn(Uri.parse(uri), path, mime, replace) } }
    }
    AsyncFunction("moveInTree") Coroutine { tree: String, from: String, to: String -> withContext(Dispatchers.IO) { trees.use(tree) { it.move(from, to) } } }
    AsyncFunction("removeFromTree") Coroutine { tree: String, path: String -> withContext(Dispatchers.IO) { trees.use(tree) { it.remove(path) } } }
    AsyncFunction("pruneTree") Coroutine { tree: String, path: String -> withContext(Dispatchers.IO) { trees.use(tree) { it.prune(path) } } }
    AsyncFunction("listTree") Coroutine { tree: String, path: String -> withContext(Dispatchers.IO) { trees.use(tree) { it.files(path) } } }
    AsyncFunction("treeName") Coroutine { tree: String -> withContext(Dispatchers.IO) { Tree(context, Uri.parse(tree)).name() } }
    Function("leaveTree") { tree: String ->
      try {
        context.contentResolver.releasePersistableUriPermission(Uri.parse(tree), Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      } catch (e: SecurityException) {
        // The user has taken it away already.
      }
    }

    // The page for the computer.
    AsyncFunction("serverStart") { files: List<OfferedFile>, phone: String -> start(files, phone) }
    AsyncFunction("serverFiles") { files: List<OfferedFile> -> server?.offer(files.map(::offer)) }
    Function("serverTouch") { server?.touch() }
    Function("serverStatus") { server?.let(::status) }
    AsyncFunction("serverStop") { stop() }
    OnDestroy { stop() }
  }

  private fun localFile(uri: String): File {
    val file = File(Uri.parse(uri).path ?: "")
    if (!file.isFile) fail("missing", "No such file")
    return file
  }

  private fun zip(job: String, files: List<PathFile>, out: String): Map<String, Any> {
    val stop = AtomicBoolean(false)
    stops[job] = stop
    val taken = HashSet<String>()
    val to = File(Uri.parse(out).path ?: fail("failed", "Not a file"))
    try {
      val plan = ZipPlan(files.map { f ->
        val path = f.path.split('/').filter { it.isNotEmpty() && it != "." && it != ".." }.joinToString("/")
        ZipItem(localFile(f.uri), Names.unique(path, taken))
      })
      to.parentFile?.mkdirs()
      if ((to.parentFile?.usableSpace ?: 0) < plan.length + SPARE) fail("space", "No room for the archive")
      var done = 0L
      var told = 0L
      plan.save(to) { n ->
        if (stop.get()) fail("cancelled", "Stopped")
        done += n
        val now = System.currentTimeMillis()
        if (now - told > 100) {
          told = now
          sendEvent("onZip", mapOf("job" to job, "done" to done.toDouble(), "total" to plan.content.toDouble()))
        }
      }
      return mapOf("uri" to Uri.fromFile(to).toString(), "bytes" to plan.length.toDouble())
    } catch (e: IOException) {
      to.delete()
      fail("failed", e.message ?: "The archive could not be written", e)
    } catch (e: CodedException) {
      to.delete()
      throw e
    } finally {
      stops.remove(job)
    }
  }

  @Synchronized
  private fun start(files: List<OfferedFile>, phone: String): Map<String, Any> {
    server?.let {
      it.offer(files.map(::offer))
      return status(it)
    }
    val inbox = File(context.cacheDir, "received")
    inbox.deleteRecursively()
    inbox.mkdirs()
    val page = context.assets.open("fs-share-page.html").use { it.readBytes().decodeToString() }
    val lan = Lan(context.applicationContext)
    val s = try {
      Server(page, inbox, phone, lan::addresses) { type, data ->
        if (type == "stopped") {
          server = null
          keepScreenOn(false)
        }
        sendEvent("onServer", data + ("type" to type))
      }
    } catch (e: IOException) {
      fail("failed", "The phone doesn't open a port", e)
    }
    s.offer(files.map(::offer))
    server = s
    keepScreenOn(true)
    return status(s)
  }

  private fun stop() {
    server?.close()
  }

  private fun status(s: Server) = mapOf("port" to s.port, "code" to s.code, "addresses" to s.addresses.map { mapOf("host" to it.host, "kind" to it.kind) })

  private fun offer(f: OfferedFile) =
    Offer(f.key, if (f.uri.isEmpty()) null else File(Uri.parse(f.uri).path ?: ""), f.name, f.mime, f.detail, if (f.thumb.startsWith("file:")) File(Uri.parse(f.thumb).path ?: "") else null)

  private fun keepScreenOn(on: Boolean) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
  }

  private companion object {
    /** The phone needs some room for itself. */
    const val SPARE = 50L * 1024 * 1024
  }
}

/** Always with a code of our own: class names are shortened in release builds. */
internal fun fail(code: String, message: String, cause: Throwable? = null): Nothing = throw CodedException(code, message, cause)
