package expo.modules.fsshare.server

import expo.modules.fsshare.Names
import expo.modules.fsshare.ZipItem
import expo.modules.fsshare.ZipPlan
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicInteger

/** A file for the computer. Without `file` it is still being made. */
internal class Offer(val key: String, val file: File?, val name: String, val mime: String, val detail: String, val thumb: File?)

/** What the page can do. Everything else is a 404: no address is ever turned into a path. */
internal class Desk(
  private val page: String,
  /** Files from the computer land here, each in a folder of its own. */
  private val inbox: File,
  private val phone: String,
  /** `enter`, `out`, `in`, `code`, `guessing`: see `ServerEvent` in `src/native/fs-share.ts`. */
  private val emit: (String, Map<String, Any?>) -> Unit,
  private val space: () -> Long = { inbox.usableSpace },
) {
  private class Held(val id: Int, val offer: Offer)

  val gate = Gate { code -> emit("code", mapOf("code" to code)) }
  private val ids = HashMap<String, Int>()
  private val random = SecureRandom()
  private val transfers = AtomicInteger()

  @Volatile private var held: List<Held> = emptyList()

  /** The last time somebody did something; asking for the list again and again is not doing something. */
  @Volatile var used = uptime()
    private set

  fun touch() {
    used = uptime()
  }

  @Synchronized
  fun offer(files: List<Offer>) {
    held = files.map { Held(ids.getOrPut(it.key) { ids.size + 1 }, it) }
    touch()
  }

  fun handle(r: Request): Response {
    // A foreign page can give its own name the address of this phone and then ask as if it were ours.
    // It can't do that with a bare address.
    val host = r.header("host") ?: ""
    if (!ADDRESS.matches(host)) return plain(421)
    val read = r.method == "GET" || r.method == "HEAD"
    if (!read && r.method != "POST") return plain(405)
    if (r.path == "/") return if (read) page() else plain(405)
    // Only our own page can set this header, and it says where it comes from.
    if (!read && (r.header("x-fs") != "1" || (r.header("origin") ?: "http://$host") != "http://$host")) return plain(403)
    if (r.path == "/enter") return if (read) plain(405) else enter(r)

    val who = gate.session(r.cookie(COOKIE), r.from) ?: return plain(401)
    if (r.path == "/send") return if (read) plain(405) else receive(r, who)
    val item = ITEM.matchEntire(r.path)?.destructured
    val known = r.path == "/files" || r.path == "/all.zip" || item != null
    if (!known) return plain(404)
    if (!read) return plain(405)
    if (r.path == "/files") return list()
    if (r.path == "/all.zip") return zip(r, who)
    val (kind, id) = item!!
    val offer = held.firstOrNull { it.id == id.toInt() } ?: return plain(404)
    return if (kind == "thumb") thumb(offer) else file(offer, r, who)
  }

  private fun page(): Response {
    val nonce = random.hex(16)
    val html = page.replace("{{nonce}}", nonce).toByteArray()
    return bytes(
      html, "text/html; charset=utf-8",
      "Content-Security-Policy" to "default-src 'none'; script-src 'nonce-$nonce'; style-src 'nonce-$nonce'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    )
  }

  private fun enter(r: Request): Response {
    if (r.length !in 1..64) return plain(400)
    val given = r.body.readBytes().toString(Charsets.US_ASCII).trim()
    val before = gate.closed
    return when (val answer = gate.enter(r.from, given, computerOf(r.header("user-agent") ?: ""))) {
      is Gate.Answer.Open -> {
        touch()
        emit("enter", mapOf("computer" to answer.session.computer))
        json(200, "{}", "Set-Cookie" to "$COOKIE=${answer.token}; Path=/; HttpOnly; SameSite=Strict")
      }
      is Gate.Answer.Wrong -> json(403, """{"left":${answer.left}}""")
      is Gate.Answer.Wait -> {
        if (!before && gate.closed) emit("guessing", emptyMap())
        json(429, """{"wait":${answer.seconds}}""", "Retry-After" to answer.seconds.toString())
      }
    }
  }

  private fun list(): Response {
    val taken = HashSet<String>()
    val files = held.joinToString(",") { h ->
      val o = h.offer
      val ready = o.file?.isFile == true
      """{"id":${h.id},"name":${quote(Names.unique(Names.safe(o.name), taken))},"size":${if (ready) o.file!!.length() else 0},"detail":${quote(o.detail)},"look":${o.mime in LOOK},"thumb":${o.thumb?.isFile == true},"ready":$ready}"""
    }
    return json(200, """{"phone":${quote(phone)},"free":${room()},"files":[$files]}""")
  }

  private fun room() = maxOf(0L, space() - KEEP_FREE)

  private fun thumb(h: Held): Response {
    val f = h.offer.thumb?.takeIf { it.isFile && it.length() < 4 * 1024 * 1024 } ?: return plain(404)
    return bytes(f.readBytes(), if (f.name.endsWith(".png")) "image/png" else "image/jpeg")
  }

  private fun file(h: Held, r: Request, who: Gate.Session): Response {
    val o = h.offer
    val f = o.file?.takeIf { it.isFile } ?: return plain(404)
    val size = f.length()
    val name = Names.safe(o.name)
    val tag = "\"${h.id}-${size.toString(36)}-${f.lastModified().toString(36)}\""
    if (r.header("if-none-match") == tag) return Response(304, listOf("ETag" to tag))
    // Goes on where a download broke off, unless the file is another one by now.
    val part = if (size > 0 && r.header("if-range").let { it == null || it == tag }) {
      try {
        rangeOf(r.header("range"), size)
      } catch (e: HttpProblem) {
        return plain(e.status, "Content-Range" to "bytes */$size")
      }
    } else null
    val from = part?.first ?: 0
    val count = part?.let { it.last - it.first + 1 } ?: size
    val look = r.query.containsKey("look") && o.mime in LOOK
    val headers = arrayListOf(
      "Content-Type" to o.mime,
      "Content-Disposition" to Names.disposition(name, look),
      "Accept-Ranges" to "bytes",
      "ETag" to tag,
    )
    if (part != null) headers.add("Content-Range" to "bytes $from-${part.last}/$size")
    return Response(if (part == null) 200 else 206, headers + COMMON, count) { out ->
      tell("out", mapOf("key" to o.key, "name" to name, "computer" to who.computer, "look" to look), count, last = from + count == size) { moved ->
        RandomAccessFile(f, "r").use { input ->
          input.seek(from)
          copy(count, { b, n -> input.read(b, 0, n) }, { b, n -> out.write(b, 0, n) }, moved)
        }
      }
    }
  }

  private fun zip(r: Request, who: Gate.Session): Response {
    val taken = HashSet<String>()
    val ready = held.filter { it.offer.file?.isFile == true }
    if (ready.isEmpty()) return plain(404)
    val plan = ZipPlan(ready.map { ZipItem(it.offer.file!!, Names.unique(Names.safe(it.offer.name), taken)) })
    val name = Names.safe(r.query["name"] ?: "", "Freedomscan").removeSuffix(".zip") + ".zip"
    val headers = listOf("Content-Type" to "application/zip", "Content-Disposition" to Names.disposition(name, false))
    return Response(200, headers + COMMON, plan.length) { out ->
      tell("out", mapOf("key" to "", "name" to name, "computer" to who.computer, "look" to false), plan.content, last = true) { moved ->
        plan.send(out) { n -> moved(n) }
      }
    }
  }

  private fun receive(r: Request, who: Gate.Session): Response {
    if (r.length < 0) return plain(411)
    if (r.length > room()) return plain(507)
    val name = Names.safe(r.query["name"] ?: "")
    val folder = File(inbox, random.hex(8))
    if (!folder.mkdirs()) return plain(507)
    val part = File(folder, ".part")
    val done = File(folder, name)
    try {
      tell("in", mapOf("name" to name, "computer" to who.computer), r.length, last = true, extra = { mapOf("uri" to "file://" + done.toURI().toASCIIString().removePrefix("file:")) }) { moved ->
        FileOutputStream(part).use { out ->
          copy(r.length, { b, n -> r.body.read(b, 0, n) }, { b, n -> out.write(b, 0, n) }, moved)
        }
        if (!part.renameTo(done)) throw IOException("Could not keep the file")
      }
    } catch (e: IOException) {
      folder.deleteRecursively()
      if (room() < 1024 * 1024) return plain(507)
      throw e
    }
    return json(200, "{}")
  }

  /** Reports a transfer from its start to its end, a few times a second. */
  private fun tell(type: String, about: Map<String, Any?>, total: Long, last: Boolean, extra: () -> Map<String, Any?> = { emptyMap() }, work: ((Int) -> Unit) -> Unit) {
    val base = about + mapOf("id" to transfers.incrementAndGet(), "total" to total.toDouble())
    var moved = 0L
    var told = uptime()
    touch()
    emit(type, base + mapOf("state" to "running", "bytes" to 0.0))
    try {
      work { n ->
        moved += n
        val now = uptime()
        if (now - told > 200) {
          told = now
          used = now
          emit(type, base + mapOf("state" to "running", "bytes" to moved.toDouble()))
        }
      }
    } catch (e: IOException) {
      emit(type, base + mapOf("state" to "broken", "bytes" to moved.toDouble()))
      throw e
    }
    touch()
    // Part of a file, for a reader that jumps around: finished, but not the whole file.
    emit(type, base + extra() + mapOf("state" to if (last) "done" else "part", "bytes" to moved.toDouble()))
  }

  private fun copy(count: Long, read: (ByteArray, Int) -> Int, write: (ByteArray, Int) -> Unit, moved: (Int) -> Unit) {
    val buffer = ByteArray(256 * 1024)
    var left = count
    while (left > 0) {
      val n = read(buffer, minOf(left, buffer.size.toLong()).toInt())
      if (n < 0) throw IOException("The file got shorter")
      write(buffer, n)
      left -= n
      moved(n)
    }
  }

  private companion object {
    const val COOKIE = "fs"

    /** So that the phone still works when somebody sends a film. */
    const val KEEP_FREE = 200L * 1024 * 1024
    val ADDRESS = Regex("""(\d{1,3}(\.\d{1,3}){3}|localhost)(:\d{1,5})?""")
    val ITEM = Regex("""/(file|thumb)/(\d{1,9})""")

    /** What a browser shows by itself without running anything in it. */
    val LOOK = setOf("application/pdf", "image/jpeg", "image/png", "image/webp")
  }
}

private val COMMON = listOf(
  // Shared computers: nothing of this stays behind.
  "Cache-Control" to "private, no-store",
  "X-Content-Type-Options" to "nosniff",
  "Referrer-Policy" to "no-referrer",
  "X-Frame-Options" to "DENY",
  "Cross-Origin-Resource-Policy" to "same-origin",
)

private fun bytes(body: ByteArray, type: String, vararg headers: Pair<String, String>, status: Int = 200) =
  Response(status, listOf("Content-Type" to type) + headers + COMMON, body.size.toLong()) { out: OutputStream -> out.write(body) }

private fun json(status: Int, body: String, vararg headers: Pair<String, String>) = bytes(body.toByteArray(), "application/json; charset=utf-8", *headers, status = status)

internal fun plain(status: Int, vararg headers: Pair<String, String>) = bytes("$status\n".toByteArray(), "text/plain; charset=utf-8", *headers, status = status)

internal fun quote(text: String): String = buildString {
  append('"')
  for (c in text) {
    when {
      c == '"' || c == '\\' -> append('\\').append(c)
      c < ' ' || c == '\u2028' || c == '\u2029' || c == '<' || c.isSurrogate() -> append("\\u%04x".format(c.code))
      else -> append(c)
    }
  }
  append('"')
}

/** "Windows · Chrome": enough to recognise one's own computer. */
internal fun computerOf(agent: String): String {
  val system = when {
    "Windows" in agent -> "Windows"
    "iPhone" in agent -> "iPhone"
    "iPad" in agent -> "iPad"
    "Android" in agent -> "Android"
    "CrOS" in agent -> "Chromebook"
    "Mac OS X" in agent -> "Mac"
    "Linux" in agent -> "Linux"
    else -> ""
  }
  val browser = when {
    "Edg/" in agent || "EdgA/" in agent -> "Edge"
    "OPR/" in agent -> "Opera"
    "Firefox/" in agent || "FxiOS/" in agent -> "Firefox"
    "Chrome/" in agent || "CriOS/" in agent -> "Chrome"
    "Safari/" in agent -> "Safari"
    else -> ""
  }
  return listOf(system, browser).filter { it.isNotEmpty() }.joinToString(" · ")
}
