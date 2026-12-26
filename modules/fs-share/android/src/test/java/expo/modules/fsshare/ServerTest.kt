package expo.modules.fsshare

import expo.modules.fsshare.server.Address
import expo.modules.fsshare.server.Gate
import expo.modules.fsshare.server.Offer
import expo.modules.fsshare.server.Server
import expo.modules.fsshare.server.rangeOf
import expo.modules.fsshare.server.readRequest
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.net.Socket
import java.net.URI
import java.util.concurrent.CopyOnWriteArrayList
import java.util.zip.ZipInputStream

/** The real server on this computer, asked with plain sockets like a browser or an attacker would. */
class ServerTest {
  @get:Rule val folder = TemporaryFolder()
  private val events = CopyOnWriteArrayList<Pair<String, Map<String, Any?>>>()
  private lateinit var inbox: File
  private lateinit var server: Server
  private var lan = listOf(Address("192.168.7.7", "wifi"))

  private class Answer(val status: Int, val headers: Map<String, String>, val body: ByteArray) {
    val text get() = String(body)
  }

  @Before fun start() {
    inbox = folder.newFolder("inbox")
    server = Server("<html nonce={{nonce}}>", inbox, "Test \"phone\"", { lan }, idleMs = 1_500, tickMs = 100) { type, data -> events.add(type to data) }
  }

  @After fun stop() = server.close()

  private fun offer(vararg files: Pair<String, ByteArray>) = server.offer(files.mapIndexed { i, (name, bytes) ->
    Offer("k$i", File(folder.newFolder(), "x").apply { writeBytes(bytes) }, name, "application/pdf", "2 頁", null)
  })

  private fun raw(text: String, body: ByteArray = ByteArray(0)): Answer? = Socket("127.0.0.1", server.port).use { s ->
    s.soTimeout = 5000
    s.getOutputStream().write(text.toByteArray() + body)
    s.getOutputStream().flush()
    val all = s.getInputStream().readBytes()
    val end = String(all, Charsets.ISO_8859_1).indexOf("\r\n\r\n")
    if (end < 0) return null
    val head = String(all, 0, end).split("\r\n")
    Answer(head[0].split(' ')[1].toInt(), head.drop(1).associate { it.substringBefore(": ").lowercase() to it.substringAfter(": ") }, all.copyOfRange(end + 4, all.size))
  }

  private fun ask(line: String, vararg headers: String, body: ByteArray = ByteArray(0)): Answer =
    raw("$line HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n${headers.joinToString("") { "$it\r\n" }}${if (line.startsWith("POST")) "Content-Length: ${body.size}\r\n" else ""}\r\n", body)!!

  private fun enter(code: String = server.code) = ask("POST /enter", "X-FS: 1", body = code.toByteArray())
  private fun cookie() = "Cookie: " + enter().headers["set-cookie"]!!.substringBefore(';')

  @Test fun `the page opens without the code, the files only with it`() {
    offer("a.pdf" to ByteArray(10))
    val page = ask("GET /")
    assertEquals(200, page.status)
    assertTrue(page.headers["content-security-policy"]!!.contains("'nonce-" + page.text.substringAfter("nonce=").substringBefore('>') + "'"))
    for (path in listOf("/files", "/file/1", "/thumb/1", "/all.zip")) assertEquals(path, 401, ask("GET $path").status)
    assertEquals(401, ask("GET /files", "Cookie: fs=0123").status)
    assertEquals(401, ask("POST /send?name=a.pdf", "X-FS: 1", body = ByteArray(3)).status)
    assertEquals(0, inbox.list()!!.size)
  }

  @Test fun `files arrive whole, in part, and with their real names`() {
    val bytes = ByteArray(300_000) { (it * 7).toByte() }
    offer("高二數學 期末考\"卷\".pdf" to bytes, "b.pdf" to ByteArray(5))
    val me = cookie()
    val list = ask("GET /files", me).text
    assertTrue(list, list.contains("\"name\":\"高二數學 期末考_卷_.pdf\"") && list.contains("\"size\":300000") && list.contains("\"phone\":\"Test \\\"phone\\\"\""))
    val whole = ask("GET /file/1", me)
    assertArrayEquals(bytes, whole.body)
    val name = whole.headers["content-disposition"]!!
    assertTrue(name, name.startsWith("attachment; filename=\"") && name.endsWith("filename*=UTF-8''%E9%AB%98%E4%BA%8C%E6%95%B8%E5%AD%B8%20%E6%9C%9F%E6%9C%AB%E8%80%83_%E5%8D%B7_.pdf"))
    val rest = ask("GET /file/1", me, "Range: bytes=299990-", "If-Range: ${whole.headers["etag"]}")
    assertEquals(206, rest.status)
    assertEquals("bytes 299990-299999/300000", rest.headers["content-range"])
    assertArrayEquals(bytes.copyOfRange(299_990, 300_000), rest.body)
    assertEquals("another file by now", 200, ask("GET /file/1", me, "Range: bytes=5-", "If-Range: \"old\"").status)
    assertEquals(416, ask("GET /file/1", me, "Range: bytes=300000-").status)
    val head = ask("HEAD /file/1", me)
    assertEquals("300000" to 0, head.headers["content-length"] to head.body.size)
    assertTrue(events.any { it.first == "out" && it.second["state"] == "done" && it.second["key"] == "k0" })
  }

  @Test fun `all files as one ZIP, names twice become different names`() {
    offer("a.pdf" to "one".toByteArray(), "a.pdf" to "two".toByteArray(), "選択.pdf" to ByteArray(0))
    val zip = ask("GET /all.zip?name=%E6%88%91%E7%9A%84", cookie())
    assertEquals(zip.headers["content-length"], zip.body.size.toString())
    assertTrue(zip.headers["content-disposition"]!!.endsWith("''%E6%88%91%E7%9A%84.zip"))
    val found = LinkedHashMap<String, String>()
    ZipInputStream(ByteArrayInputStream(zip.body)).use { z -> while (true) found[(z.nextEntry ?: break).name] = String(z.readBytes()) }
    assertEquals(mapOf("a.pdf" to "one", "a (2).pdf" to "two", "選択.pdf" to ""), found)
  }

  @Test fun `a file from the computer is kept under a harmless name`() {
    val me = cookie()
    val bytes = ByteArray(700_000) { it.toByte() }
    for (name in listOf("報告.docx", "../../../etc/passwd", "..%5C..%5Cx.pdf", "/data/a.pdf", "a%00b.pdf", "", "...", "gpj%E2%80%AEfdp.exe")) {
      assertEquals(200, ask("POST /send?name=${name.map { if (it.code > 127) Names.percent(it.toString()) else it.toString() }.joinToString("")}", me, "X-FS: 1", body = bytes).status)
    }
    val got = events.filter { it.first == "in" && it.second["state"] == "done" }.map { File(URI(it.second["uri"] as String)) }
    assertEquals(listOf("報告.docx", "passwd", "x.pdf", "a.pdf", "a_b.pdf", "file", "file", "gpjfdp.exe"), got.map { it.name })
    for (f in got) {
      assertEquals(inbox.canonicalPath, f.canonicalFile.parentFile.parent)
      assertArrayEquals(bytes, f.readBytes())
    }
  }

  @Test fun `a broken upload leaves nothing behind`() {
    val me = cookie()
    Socket("127.0.0.1", server.port).use { it.getOutputStream().write("POST /send?name=a.pdf HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\n$me\r\nContent-Length: 1000\r\n\r\nabc".toByteArray()) }
    val end = System.currentTimeMillis() + 3000
    while (events.none { it.first == "in" && it.second["state"] == "broken" } && System.currentTimeMillis() < end) Thread.sleep(20)
    Thread.sleep(50)
    assertEquals(0, inbox.list()!!.size)
    assertEquals("too large for the phone", 507, raw("POST /send?name=a HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\n$me\r\nContent-Length: 9000000000000000\r\n\r\n")!!.status)
    assertEquals("without a length", 411, raw("POST /send?name=a HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\n$me\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n")!!.status)
  }

  @Test fun `other addresses, foreign pages and other methods are refused`() {
    offer("a.pdf" to ByteArray(3))
    val me = cookie()
    for (path in listOf("/../../etc/passwd", "/file/../../x", "/file/1/../2", "/%2e%2e/%2e%2e/etc/passwd", "/file/99", "/file/-1", "/file/1.pdf", "/favicon.ico", "/file/99999999999", "//evil", "/files/")) assertEquals(path, 404, ask("GET $path", me).status)
    assertEquals(400, raw("GET http://evil/ HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")!!.status)
    assertEquals("rebinding", 421, raw("GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n")!!.status)
    assertEquals(421, raw("GET / HTTP/1.1\r\n\r\n")!!.status)
    assertEquals(403, ask("POST /enter", body = server.code.toByteArray()).status)
    assertEquals(403, ask("POST /send?name=a", me, "X-FS: 1", "Origin: http://evil.example", body = ByteArray(2)).status)
    for (method in listOf("PUT", "DELETE", "OPTIONS", "TRACE")) assertEquals(method, 405, ask("$method /files", me).status)
    assertEquals(400, raw("\u0016\u0003\u0001hello")!!.status)
    assertEquals(431, raw("GET / HTTP/1.1\r\nX: ${"a".repeat(20_000)}\r\n\r\n")!!.status)
    assertEquals(400, raw("POST /enter HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\nContent-Length: 6\r\nContent-Length: 7\r\n\r\n1234567")!!.status)
  }

  @Test fun `guessing gets slow, then the code changes, then nobody new comes in`() {
    var time = 0L
    val codes = ArrayList<String>()
    val gate = Gate({ time }) { codes.add(it) }
    val first = gate.code
    val wrong = { from: String -> gate.enter(from, if (gate.code == "000000") "111111" else "000000", "") }
    assertEquals(listOf(4, 3, 2, 1), (1..4).map { (wrong("a") as Gate.Answer.Wrong).left })
    assertEquals(30L, (wrong("a") as Gate.Answer.Wait).seconds)
    assertTrue("the right code has to wait as well", gate.enter("a", first, "") is Gate.Answer.Wait)
    val open = gate.enter("b", first, "Mac") as Gate.Answer.Open
    assertNotNull(gate.session(open.token, "b"))
    assertNull("a stolen cookie", gate.session(open.token, "c"))
    time += 30_000
    assertEquals(60L, (wrong("a") as Gate.Answer.Wait).seconds)
    for (i in 1..19) wrong("x$i")
    assertEquals(listOf(gate.code), codes)
    assertTrue(gate.code.matches(Regex("\\d{6}")))
    for (i in 1..75) wrong("y$i")
    assertTrue(gate.closed && gate.enter("z", gate.code, "") is Gate.Answer.Wait)
    assertNotNull("who is in stays in", gate.session(open.token, "b"))
  }

  @Test fun `wrong tries over the network`() {
    val bad = if (server.code == "123456") "654321" else "123456"
    assertEquals(listOf(403, 403, 403, 403, 429), (1..5).map { enter(bad).status })
    assertEquals(429, enter().status)
  }

  @Test fun `closes by itself when nobody uses it, and tells when the network changes`() {
    lan = listOf(Address("10.0.0.5", "hotspot"))
    Thread.sleep(400)
    assertEquals(listOf(mapOf("host" to "10.0.0.5", "kind" to "hotspot")), events.single { it.first == "addresses" }.second["addresses"])
    val me = cookie()
    val end = System.currentTimeMillis() + 1_200
    // Looking at the list again and again does not keep it open.
    while (System.currentTimeMillis() < end) {
      ask("GET /files", me)
      Thread.sleep(100)
    }
    Thread.sleep(700)
    assertEquals("idle", events.single { it.first == "stopped" }.second["reason"])
    assertTrue(runCatching { Socket("127.0.0.1", server.port).close() }.isFailure)
  }

  @Test fun `ranges and requests`() {
    assertEquals(0L..9L, rangeOf("bytes=0-9", 100))
    assertEquals(90L..99L, rangeOf("bytes=-10", 100))
    assertEquals(0L..99L, rangeOf("bytes=-1000", 100))
    assertEquals(50L..99L, rangeOf("bytes=50-1000", 100))
    assertNull(rangeOf("bytes=0-1,5-6", 100))
    assertNull(rangeOf("pages=1-2", 100))
    for (bad in listOf("bytes=100-", "bytes=9-5", "bytes=-0", "bytes=99999999999999999999-")) assertTrue(bad, runCatching { rangeOf(bad, 100) }.isFailure)
    val r = readRequest(ByteArrayInputStream("GET /a%20b?x=1+2&y=%E5%AD%97 HTTP/1.1\r\nHost: h\r\nCookie: a=1; fs=zz\r\n\r\n".toByteArray()), "")!!
    assertEquals("/a b", r.path)
    assertEquals(mapOf("x" to "1 2", "y" to "字"), r.query)
    assertEquals("zz", r.cookie("fs"))
    assertNull(readRequest(ByteArrayInputStream(ByteArray(0)), ""))
    assertFalse(runCatching { readRequest(ByteArrayInputStream("GET /%zz HTTP/1.1\r\n\r\n".toByteArray()), "") }.isSuccess)
  }
}
