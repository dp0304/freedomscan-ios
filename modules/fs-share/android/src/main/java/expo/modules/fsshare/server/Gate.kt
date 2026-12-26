package expo.modules.fsshare.server

import java.security.MessageDigest
import java.security.SecureRandom

/** Milliseconds that only go forward. */
internal fun uptime(): Long = System.nanoTime() / 1_000_000

internal fun SecureRandom.hex(bytes: Int): String = ByteArray(bytes).also(::nextBytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

/**
 * Who may look at the page. A computer gives the six digits once and gets a cookie; whoever guesses
 * has to wait longer and longer, and after some wrong tries the digits change.
 */
internal class Gate(
  private val now: () -> Long = ::uptime,
  /** The digits have changed: the phone shows the new ones. */
  private val onCode: (String) -> Unit = {},
) {
  class Session(val from: String, val computer: String)

  sealed interface Answer {
    class Open(val token: String, val session: Session) : Answer
    /** Tries left before this computer has to wait. */
    class Wrong(val left: Int) : Answer
    class Wait(val seconds: Long) : Answer
  }

  private class Tries {
    var wrong = 0
    var until = 0L
  }

  private val random = SecureRandom()
  private val tries = HashMap<String, Tries>()
  private val sessions = LinkedHashMap<String, Session>()
  private var wrong = 0

  @get:Synchronized
  var code = newCode()
    private set

  /** Nobody new comes in: somebody has tried far too often. */
  @get:Synchronized
  val closed get() = wrong >= MAX_WRONG

  @Synchronized
  fun enter(from: String, given: String, computer: String): Answer {
    val mine = tries.getOrPut(from) { Tries() }
    val wait = mine.until - now()
    if (closed) return Answer.Wait(LONGEST_WAIT / 1000)
    if (wait > 0) return Answer.Wait((wait + 999) / 1000)
    if (MessageDigest.isEqual(given.toByteArray(), code.toByteArray())) {
      tries.remove(from)
      if (sessions.size >= MAX_SESSIONS) sessions.remove(sessions.keys.first())
      val session = Session(from, computer)
      val token = random.hex(24)
      sessions[token] = session
      return Answer.Open(token, session)
    }
    mine.wrong++
    wrong++
    if (wrong % PER_CODE == 0) {
      code = newCode()
      onCode(code)
    }
    if (mine.wrong < FREE_TRIES) return Answer.Wrong(FREE_TRIES - mine.wrong)
    val pause = minOf(LONGEST_WAIT, FIRST_WAIT shl minOf(10, mine.wrong - FREE_TRIES))
    mine.until = now() + pause
    return Answer.Wait(pause / 1000)
  }

  /** The cookie only works for the computer that got it. */
  @Synchronized
  fun session(token: String?, from: String): Session? = token?.let(sessions::get)?.takeIf { it.from == from }

  // Not with `format`: in some languages it writes other digits.
  private fun newCode() = random.nextInt(1_000_000).toString().padStart(6, '0')

  companion object {
    const val FREE_TRIES = 5
    const val FIRST_WAIT = 30_000L
    const val LONGEST_WAIT = 15 * 60_000L

    /** All computers together: then the digits change. */
    const val PER_CODE = 25
    const val MAX_WRONG = 100
    const val MAX_SESSIONS = 20
  }
}
