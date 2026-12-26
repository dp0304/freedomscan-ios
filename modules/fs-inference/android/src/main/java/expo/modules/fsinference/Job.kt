package expo.modules.fsinference

import ai.onnxruntime.OrtSession

/** One call from JavaScript. Can be cancelled at any time, also while a network is running. */
internal class Job(private val report: ((Double) -> Unit)? = null) : Cancelled, AutoCloseable {
  @Volatile private var stopped = false
  private var options: OrtSession.RunOptions? = null
  private var reported = 0L
  private val owned = ArrayList<AutoCloseable>()

  override fun get(): Boolean = stopped

  @Synchronized
  fun cancel() {
    stopped = true
    options?.setTerminate(true)
  }

  /** Pass these to every `run` of the job: [cancel] then stops the network between two layers. */
  @Synchronized
  fun runOptions(): OrtSession.RunOptions = options ?: OrtSession.RunOptions().also {
    if (stopped) it.setTerminate(true)
    options = it
  }

  /** Progress 0..1, passed on at most every 50 ms. */
  fun progress(done: Int, total: Int) {
    val report = report ?: return
    synchronized(this) {
      val now = System.nanoTime()
      if (done < total && now - reported < 50_000_000) return
      reported = now
    }
    report(done.toDouble() / total)
  }

  /** Something that is only needed for this job. */
  fun <T : AutoCloseable> own(x: T): T = x.also { owned += it }

  @Synchronized
  override fun close() {
    options?.close()
    options = null
    owned.forEach { it.close() }
    owned.clear()
  }
}
