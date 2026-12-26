package expo.modules.fsinference

import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/** Asked between pieces of work; true stops the job. */
internal fun interface Cancelled {
  fun get(): Boolean

  companion object {
    val NEVER = Cancelled { false }
  }
}

internal fun Cancelled.check() {
  if (get()) throw CancellationException("cancelled")
}

/**
 * Helper threads for loops over lines or rows. The caller works along, so [size] is the number of
 * threads that are busy. Idle helpers end after a few seconds.
 */
internal class Workers(val size: Int, threads: ThreadFactory) {
  private val pool: ThreadPoolExecutor? = if (size > 1) {
    ThreadPoolExecutor(size - 1, size - 1, 5, TimeUnit.SECONDS, LinkedBlockingQueue(), threads).apply { allowCoreThreadTimeOut(true) }
  } else {
    null
  }

  /**
   * Runs `body(item, worker)` for every item below [count], in order of start but not of end.
   * `worker` is below `size`; one worker never runs two items at once (it can own scratch buffers).
   * Returns when all threads have stopped; the first error is thrown here.
   */
  fun each(count: Int, cancelled: Cancelled = Cancelled.NEVER, limit: Int = size, body: (item: Int, worker: Int) -> Unit) {
    val helpers = if (pool == null) 0 else minOf(limit, size, count) - 1
    val next = AtomicInteger()
    val failure = AtomicReference<Throwable>()
    fun work(worker: Int) {
      try {
        while (failure.get() == null) {
          val item = next.getAndIncrement()
          if (item >= count) return
          cancelled.check()
          body(item, worker)
        }
      } catch (e: Throwable) {
        failure.compareAndSet(null, e)
      }
    }
    if (helpers <= 0) {
      work(0)
    } else {
      val done = CountDownLatch(helpers)
      for (w in 1..helpers) {
        pool!!.execute {
          try {
            work(w)
          } finally {
            done.countDown()
          }
        }
      }
      work(0)
      // Helpers may still use native memory of this job: wait for them, whatever happens.
      var interrupted = false
      while (true) {
        try {
          done.await()
          break
        } catch (e: InterruptedException) {
          interrupted = true
        }
      }
      if (interrupted) Thread.currentThread().interrupt()
    }
    failure.get()?.let { throw it }
  }

  /** Splits [rows] into bands of similar size, one per thread. */
  fun bands(rows: Int, minRows: Int = 32, body: (from: Int, to: Int) -> Unit) {
    val n = minOf(size, (rows + minRows - 1) / minRows).coerceAtLeast(1)
    each(n) { i, _ -> body((rows.toLong() * i / n).toInt(), (rows.toLong() * (i + 1) / n).toInt()) }
  }

  fun shutdown() {
    pool?.shutdown()
  }
}
