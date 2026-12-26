package expo.modules.fsshare.server

import java.io.BufferedInputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

private const val WORKERS = 24
private const val HEAD_MS = 15_000
private const val STALLED_MS = 60_000
private const val LINGER_MS = 3_000

/** Sockets and threads. What a request means is the business of `handle`. */
internal class HttpServer(
  private val handle: (Request) -> Response,
  /** By the address of this phone that a connection came in through. */
  private val accepts: (InetAddress) -> Boolean,
) : Closeable {
  private inner class Connection(val socket: Socket) {
    val since = uptime()
    @Volatile var moved = since
    @Volatile var asked = false

    val input = object : InputStream() {
      private val from = socket.getInputStream()
      override fun read() = from.read().also { moved = uptime() }
      override fun read(b: ByteArray, off: Int, len: Int) = from.read(b, off, len).also { moved = uptime() }
    }
    val output = object : OutputStream() {
      private val to = socket.getOutputStream()
      override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
      override fun write(b: ByteArray, off: Int, len: Int) {
        // In pieces, so that a slow computer isn't taken for one that has gone.
        var at = off
        while (at < off + len) {
          val n = minOf(64 * 1024, off + len - at)
          to.write(b, at, n)
          at += n
          moved = uptime()
        }
      }
    }
  }

  private val open: MutableSet<Connection> = ConcurrentHashMap.newKeySet()
  private val workers = ThreadPoolExecutor(0, WORKERS, 20, TimeUnit.SECONDS, SynchronousQueue()) { Thread(it, "fs-share").apply { isDaemon = true } }
  private val socket = bind()

  val port: Int get() = socket.localPort

  init {
    thread(name = "fs-share-listen", isDaemon = true) { listen() }
  }

  /** A port that is easy to type when it is free. */
  private fun bind(): ServerSocket {
    var last: IOException? = null
    for (port in intArrayOf(8080, 8088, 8181, 0)) {
      val s = ServerSocket()
      try {
        s.reuseAddress = true
        s.bind(InetSocketAddress(port), 50)
        return s
      } catch (e: IOException) {
        s.close()
        last = e
      }
    }
    throw last!!
  }

  private fun listen() {
    while (!socket.isClosed) {
      val s = try {
        socket.accept()
      } catch (e: IOException) {
        if (socket.isClosed) return
        // Out of file handles, for example: not in a hot loop.
        Thread.sleep(200)
        continue
      }
      try {
        if (!accepts(s.localAddress)) {
          s.close()
          continue
        }
        val c = Connection(s)
        open.add(c)
        try {
          workers.execute { serve(c) }
        } catch (e: RejectedExecutionException) {
          open.remove(c)
          s.soTimeout = 500
          writeResponse(plain(503), false, c.output)
          s.close()
        }
      } catch (e: IOException) {
        s.close()
      }
    }
  }

  private fun serve(c: Connection) {
    try {
      val s = c.socket
      s.tcpNoDelay = true
      s.soTimeout = HEAD_MS
      val input = BufferedInputStream(c.input, 64 * 1024)
      var head = false
      val response = try {
        val request = readRequest(input, s.inetAddress.hostAddress ?: "") { c.output.write("HTTP/1.1 100 Continue\r\n\r\n".toByteArray()) } ?: return
        c.asked = true
        s.soTimeout = STALLED_MS
        head = request.method == "HEAD"
        handle(request)
      } catch (e: HttpProblem) {
        plain(e.status)
      }
      writeResponse(response, head, c.output)
      s.shutdownOutput()
      linger(s)
    } catch (e: IOException) {
      // The computer has gone or was sent away; whoever was in the middle of something knows already.
    } catch (e: RuntimeException) {
      // Nothing a computer sends may bring the app down.
    } finally {
      open.remove(c)
      c.socket.close()
    }
  }

  /** Closing while the computer is still sending would throw the answer away with it. */
  private fun linger(s: Socket) {
    val end = uptime() + LINGER_MS
    val rest = ByteArray(16 * 1024)
    s.soTimeout = 1000
    while (uptime() < end && s.getInputStream().read(rest) >= 0) Unit
  }

  /** Called every second or so: ends connections on which nothing happens. */
  fun sweep() {
    val now = uptime()
    for (c in open) {
      if (now - c.moved > STALLED_MS || (!c.asked && now - c.since > HEAD_MS)) c.socket.close()
    }
  }

  override fun close() {
    socket.close()
    for (c in open) c.socket.close()
    workers.shutdownNow()
  }
}
