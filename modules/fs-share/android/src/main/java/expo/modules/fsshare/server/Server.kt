package expo.modules.fsshare.server

import java.io.Closeable
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** An address of this phone in the local network. */
internal data class Address(val host: String, /** `wifi`, `cable`, `hotspot` */ val kind: String)

/** The page for the computer, from the moment the screen opens until it closes. */
internal class Server(
  page: String,
  inbox: File,
  phone: String,
  private val addressesNow: () -> List<Address>,
  private val idleMs: Long = 15 * 60_000L,
  private val tickMs: Long = 2_000L,
  private val emit: (String, Map<String, Any?>) -> Unit,
) : Closeable {
  private val stopped = AtomicBoolean(false)

  @Volatile var addresses: List<Address> = addressesNow()
    private set

  private val desk = Desk(page, inbox, phone, emit)
  private val http = HttpServer(desk::handle) { at -> at.isLoopbackAddress || addresses.any { it.host == at.hostAddress } }

  val port get() = http.port
  val code get() = desk.gate.code

  init {
    thread(name = "fs-share-tick", isDaemon = true) {
      while (!stopped.get()) {
        Thread.sleep(tickMs)
        if (stopped.get()) break
        http.sweep()
        val now = addressesNow()
        if (now != addresses) {
          // Another Wi-Fi: the old address leads nowhere.
          addresses = now
          emit("addresses", mapOf("addresses" to now.map { mapOf("host" to it.host, "kind" to it.kind) }))
        }
        if (uptime() - desk.used > idleMs) stop("idle")
      }
    }
  }

  fun offer(files: List<Offer>) = desk.offer(files)
  fun touch() = desk.touch()

  private fun stop(reason: String) {
    if (!stopped.compareAndSet(false, true)) return
    http.close()
    emit("stopped", mapOf("reason" to reason))
  }

  override fun close() = stop("closed")
}
