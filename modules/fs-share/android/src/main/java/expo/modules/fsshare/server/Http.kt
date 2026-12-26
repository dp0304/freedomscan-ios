package expo.modules.fsshare.server

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.util.Locale

// Just enough HTTP/1.1 for a browser in the same network: one request per connection, bodies with a
// known length. Everything that is not understood is refused, nothing is guessed.

/** What is wrong with a request, as the status to answer with. */
internal class HttpProblem(val status: Int, message: String) : IOException(message)

internal class Request(
  val method: String,
  /** Decoded, without the query. */
  val path: String,
  val query: Map<String, String>,
  private val headers: Map<String, String>,
  /** Announced size of the body; -1 when the request does not say. */
  val length: Long,
  /** Ends after `length` bytes. */
  val body: InputStream,
  /** Address of the computer. */
  val from: String,
) {
  fun header(name: String): String? = headers[name.lowercase(Locale.ROOT)]

  fun cookie(name: String): String? =
    header("cookie")?.split(';')?.map { it.trim() }?.firstOrNull { it.startsWith("$name=") }?.substring(name.length + 1)
}

internal class Response(
  val status: Int,
  val headers: List<Pair<String, String>> = emptyList(),
  val length: Long = 0,
  /** Writes exactly `length` bytes. */
  val write: (OutputStream) -> Unit = {},
)

private const val MAX_HEAD = 16 * 1024

/** Null when the connection was closed without a request (browsers open spare ones). */
internal fun readRequest(input: InputStream, from: String, goOn: () -> Unit = {}): Request? {
  val lines = (readHead(input) ?: return null).split("\r\n", "\n")
  val first = lines[0].split(' ')
  if (first.size != 3 || !first[2].startsWith("HTTP/1.") || first[0].isEmpty() || first[0].any { it !in 'A'..'Z' }) throw HttpProblem(400, "Not an HTTP request")
  // Only "/path?query": no other host, no proxying.
  if (!first[1].startsWith("/")) throw HttpProblem(400, "Not a path")

  val headers = HashMap<String, String>()
  for (line in lines.drop(1)) {
    val colon = line.indexOf(':')
    if (colon < 1 || line[0] == ' ' || line[0] == '\t' || line[colon - 1] == ' ') throw HttpProblem(400, "Bad header")
    val name = line.substring(0, colon).lowercase(Locale.ROOT)
    val value = line.substring(colon + 1).trim()
    val known = headers.put(name, value)
    // Two answers to "how long" or "for whom" are how requests get smuggled.
    if (known != null && known != value && (name == "content-length" || name == "host")) throw HttpProblem(400, "Two different $name headers")
  }
  if (headers.containsKey("transfer-encoding")) throw HttpProblem(411, "The body needs a length")
  val length = headers["content-length"]?.let { v -> v.toLongOrNull()?.takeIf { it >= 0 && v.all { c -> c in '0'..'9' } } ?: throw HttpProblem(400, "Bad length") } ?: -1

  val mark = first[1].indexOf('?')
  val path = decode(if (mark < 0) first[1] else first[1].substring(0, mark), false)
  val query = if (mark < 0) emptyMap() else first[1].substring(mark + 1).split('&').filter { it.isNotEmpty() }.associate {
    val eq = it.indexOf('=')
    if (eq < 0) decode(it, true) to "" else decode(it.substring(0, eq), true) to decode(it.substring(eq + 1), true)
  }
  val waits = headers["expect"].equals("100-continue", ignoreCase = true)
  return Request(first[0], path, query, headers, length, Body(input, maxOf(0, length), if (waits) goOn else null), from)
}

/** Up to the empty line, without it. */
private fun readHead(input: InputStream): String? {
  val out = ByteArrayOutputStream(1024)
  var line = 0
  var seen = 0
  while (true) {
    val b = input.read()
    if (b < 0) {
      if (out.size() == 0) return null
      throw EOFException("The request broke off")
    }
    if (++seen > MAX_HEAD) throw HttpProblem(431, "The request is too long")
    // A browser that tries https first gets its answer at once instead of after a timeout.
    if (out.size() == 0 && b != '\r'.code && b != '\n'.code && b !in 'A'.code..'Z'.code) throw HttpProblem(400, "Not an HTTP request")
    if (b == '\n'.code) {
      if (line == 0) {
        // Empty lines before the request line are allowed.
        if (out.size() == 0) continue
        return out.toString("ISO-8859-1").trimEnd('\r', '\n')
      }
      line = 0
    } else if (b != '\r'.code) line++
    if (out.size() > 0 || b != '\r'.code) out.write(b)
  }
}

/** Percent-decoding as UTF-8. */
internal fun decode(text: String, form: Boolean): String {
  val out = ByteArrayOutputStream(text.length)
  var i = 0
  while (i < text.length) {
    val c = text[i]
    when {
      c == '%' -> {
        val hi = if (i + 2 < text.length) Character.digit(text[i + 1], 16) else -1
        val lo = if (i + 2 < text.length) Character.digit(text[i + 2], 16) else -1
        if (hi < 0 || lo < 0) throw HttpProblem(400, "Bad address")
        out.write(hi * 16 + lo)
        i += 2
      }
      c == '+' && form -> out.write(' '.code)
      else -> out.write(c.code)
    }
    i++
  }
  try {
    return Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(out.toByteArray())).toString()
  } catch (e: CharacterCodingException) {
    throw HttpProblem(400, "Bad address")
  }
}

/** The announced bytes and no more. Tells the computer to go on when it waits for that. */
private class Body(private val input: InputStream, private var left: Long, private var goOn: (() -> Unit)?) : InputStream() {
  private fun start() {
    goOn?.invoke()
    goOn = null
  }

  override fun read(): Int {
    val one = ByteArray(1)
    return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
  }

  override fun read(b: ByteArray, off: Int, len: Int): Int {
    if (left == 0L) return -1
    if (len == 0) return 0
    start()
    val n = input.read(b, off, minOf(len.toLong(), left).toInt())
    if (n < 0) throw EOFException("The body broke off")
    left -= n
    return n
  }
}

private val REASONS = mapOf(
  200 to "OK", 204 to "No Content", 206 to "Partial Content", 304 to "Not Modified",
  400 to "Bad Request", 401 to "Unauthorized", 403 to "Forbidden", 404 to "Not Found", 405 to "Method Not Allowed", 408 to "Request Timeout",
  410 to "Gone", 411 to "Length Required", 416 to "Range Not Satisfiable", 421 to "Misdirected Request", 429 to "Too Many Requests",
  431 to "Request Header Fields Too Large", 500 to "Internal Server Error", 503 to "Service Unavailable", 507 to "Insufficient Storage",
)

internal fun writeResponse(r: Response, head: Boolean, out: OutputStream) {
  val text = StringBuilder("HTTP/1.1 ${r.status} ${REASONS[r.status] ?: "Status"}\r\n")
  for ((name, value) in r.headers) {
    // A name from outside must never start a header of its own.
    check(value.none { it == '\r' || it == '\n' }) { "Line break in $name" }
    text.append(name).append(": ").append(value).append("\r\n")
  }
  if (r.status != 204 && r.status != 304) text.append("Content-Length: ").append(r.length).append("\r\n")
  text.append("Connection: close\r\n\r\n")
  out.write(text.toString().toByteArray(Charsets.ISO_8859_1))
  if (!head && r.length > 0) r.write(out)
  out.flush()
}

/**
 * The part of a file a browser asks for to go on with a download that broke off. Null: all of it,
 * also for several parts at once, which nobody needs here.
 */
internal fun rangeOf(header: String?, size: Long): LongRange? {
  val m = Regex("""bytes=(\d*)-(\d*)""").matchEntire(header?.trim() ?: return null) ?: return null
  val (from, to) = m.destructured
  if (from.isEmpty() && to.isEmpty()) return null
  if (from.length > 18 || to.length > 18) throw HttpProblem(416, "No such part")
  val range = if (from.isEmpty()) maxOf(0, size - to.toLong()) until size else from.toLong()..minOf(size - 1, if (to.isEmpty()) size - 1 else to.toLong())
  if (range.isEmpty() || range.first >= size) throw HttpProblem(416, "No such part")
  return range
}
