package expo.modules.fsinference

import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import android.system.Os
import java.io.File
import java.util.concurrent.CancellationException
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** A picture as JavaScript names it: a file, or its pixels. */
internal class ImageRef(val uri: String?, val bytes: ByteArray?, val width: Int, val height: Int)

/** What a job spent its time on, in ms. Decoding and loading are 0 when an earlier job did them. */
internal class Times {
  var wait = 0.0
  var image = 0.0
  var model = 0.0
  var run = 0.0
}

/**
 * The module without Expo: a queue of jobs, and the networks and pictures that stay in memory
 * between them.
 *
 * Jobs run one after the other on one thread. Each uses all fast cores by itself, so two at once
 * would only slow each other down, and nothing can be freed while a job works with it.
 */
internal class Inference(
  results: File,
  private val asset: (path: String) -> ModelData,
  /** Little memory: read fewer lines side by side, decode photos smaller. */
  smallPhone: Boolean,
  private val report: (job: Int, done: Double) -> Unit,
) : AutoCloseable {
  val cores = Cores.ofThisPhone()
  private val lines = if (smallPhone) minOf(cores.lines, 2) else cores.lines
  private val runner = ScheduledThreadPoolExecutor(1) { Thread(it, "fs-inference") }
  private val workers = Workers(maxOf(cores.lines, cores.threads)) { Thread(it, "fs-inference-worker") }

  private val environment: OrtEnvironment by lazy {
    // Microsoft's builds since 1.29 can send usage statistics. The parts that do are left out of
    // this app (see build.gradle); this also keeps the native side from trying.
    Os.setenv("ORT_DISABLE_TELEMETRY", "1", true)
    OrtEnvironment.getEnvironment(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR, "fs-inference").also { it.setTelemetry(false) }
  }
  private val models = ModelStore({ environment }, ::open, bundled(cores))
  private val pictures = Pictures(if (smallPhone) 12_000_000 else 24_000_000)
  private val files = ResultFiles(results)
  private val ocr = lazy { Ocr(environment, workers) }
  private val runs by lazy { Runs(environment, workers, files) }

  // --- Jobs ------------------------------------------------------------------------------------

  /** Guarded by `this`, like the two fields below. */
  private val jobs = HashMap<Int, Job>()
  /** Cancelled before they arrived: calls reach us on another thread than [cancel]. */
  private val cancelledEarly = HashSet<Int>()
  private var newest = 0

  /** Stops a job, whether it waits or runs. Unknown and finished ones are ignored. Ids count up. */
  @Synchronized
  fun cancel(id: Int) {
    val job = jobs[id]
    if (job != null) job.cancel() else if (id > newest) cancelledEarly += id
  }

  /** Queues [work]. [done] is called on the inference thread, always and once. */
  private fun <T> submit(id: Int, progress: Boolean, model: String?, done: (Result<T>) -> Unit, work: (Job, Times) -> T) {
    val job = Job(if (progress) { f -> report(id, f) } else null)
    val queued = System.nanoTime()
    synchronized(this) {
      jobs[id] = job
      if (id > newest) newest = id
      if (cancelledEarly.remove(id)) job.cancel()
    }
    val task = Runnable {
      val times = Times().apply { wait = (System.nanoTime() - queued) / 1e6 }
      val result = runCatching {
        job.check()
        work(job, times)
      }
      synchronized(this) { jobs.remove(id) }
      job.close()
      pictures.settle()
      if (model != null) models.touch(model)
      val error = result.exceptionOrNull()
      // Memory is short: start the next job with a clean table.
      if (error != null && problemOf(error) == Problem.MEMORY) free()
      tidyLater()
      // A network that is told to stop fails with an error of its own.
      done(if (error != null && job.get()) Result.failure(CancellationException("cancelled")) else result)
    }
    try {
      runner.execute(task)
    } catch (e: RejectedExecutionException) {
      synchronized(this) { jobs.remove(id) }
      done(Result.failure(CancellationException("The app is closing")))
    }
  }

  /** Same for work without a picture and without a way to stop it. */
  private fun <T> submit(done: (Result<T>) -> Unit, work: () -> T) = submit(QUICK, false, null, done) { _, _ -> work() }

  // --- What JavaScript can ask for ---------------------------------------------------------------

  /** [threads]: null = what suits this phone. */
  fun load(id: String, source: String, threads: Int?, provider: Provider, keepMemory: Boolean, done: (Result<Model>) -> Unit) = submit(done) {
    require(threads == null || threads in 1..16) { "A model can use 1 to 16 threads, not $threads" }
    models.load(id, source, ModelOptions(threads ?: cores.threads, provider, keepMemory))
  }

  fun release(id: String?, done: (Result<Unit>) -> Unit) = submit(done) { if (id == null) models.releaseAll() else models.release(id) }

  class Status(val cores: Cores, val lines: Int, val models: Map<String, Model>, val pictures: Int)

  fun status(done: (Result<Status>) -> Unit) = submit(done) { Status(cores, lines, models.loaded(), pictures.count) }

  /** [width] × [height] is the size of the picture; [file] has the map if it was asked for. */
  class Detected(val map: Ocr.TextMap, val file: File?, val width: Int, val height: Int, val times: Times)

  fun detect(id: Int, model: String, image: ImageRef, side: Int, toFile: Boolean, done: (Result<Detected>) -> Unit) = submit(id, false, model, done) { job, times ->
    require(side in 32..4096) { "The side for text detection has to be 32 to 4096, not $side" }
    val page = picture(image, job, times)
    val network = network(model, times)
    val map = measured({ times.run = it }) { ocr.value.detect(network, page.pixels, side, job) }
    Detected(map, if (toFile) files.save(map.data) else null, page.width, page.height, times)
  }

  class Recognized(val lines: Array<Ocr.Line>, val times: Times)

  /** [quads] refer to a page of [width] × [height]; 0 = the picture's own size. */
  fun recognize(id: Int, model: String, image: ImageRef, quads: DoubleArray, width: Double, height: Double, threads: Int?, progress: Boolean, done: (Result<Recognized>) -> Unit) = submit(id, progress, model, done) { job, times ->
    require(quads.size % 8 == 0) { "A quad has 8 numbers" }
    require(quads.all { it.isFinite() }) { "A quad has a corner that is not a number" }
    val page = picture(image, job, times)
    val network = network(model, times)
    val kx = page.pixels.width / (if (width > 0) width else page.width.toDouble())
    val ky = page.pixels.height / (if (height > 0) height else page.height.toDouble())
    val scaled = if (kx == 1.0 && ky == 1.0) quads else DoubleArray(quads.size) { quads[it] * if (it % 2 == 0) kx else ky }
    Recognized(measured({ times.run = it }) { ocr.value.recognize(network, page.pyramid(workers), scaled, (threads ?: lines).coerceAtLeast(1), job) }, times)
  }

  class Ran(val results: Runs.Results, val times: Times)

  /** [spec] gets a function that turns picture names into pictures. */
  fun run(id: Int, model: String, progress: Boolean, spec: (Model, (ImageRef) -> Picture) -> RunSpec, done: (Result<Ran>) -> Unit) = submit(id, progress, model, done) { job, times ->
    val network = network(model, times)
    val work = spec(network) { picture(it, job, times) }
    Ran(measured({ times.run = it }) { runs.run(network, work, job) }, times)
  }

  private fun network(id: String, times: Times): Model = measured({ times.model += it }) { models.get(id) }

  private fun picture(ref: ImageRef, job: Job, times: Times): Picture = measured({ times.image += it }) {
    if (ref.bytes != null) job.own(Pictures.fromBytes(ref.bytes, ref.width, ref.height)) else pictures.get(ref.uri ?: fail(Problem.INPUT, "A picture needs a file or pixels"))
  }

  private inline fun <T> measured(add: (Double) -> Unit, block: () -> T): T {
    val start = System.nanoTime()
    return block().also { add((System.nanoTime() - start) / 1e6) }
  }

  // --- Memory ------------------------------------------------------------------------------------

  private var tidying: ScheduledFuture<*>? = null

  /** The system is short of memory, or the user left: let go of everything once the running job is done. */
  fun trim() {
    try {
      runner.execute(::free)
    } catch (e: RejectedExecutionException) {
      // closed: everything is free already
    }
  }

  private fun free() {
    pictures.releaseIdle(0)
    models.releaseIdle(0)
  }

  private fun tidyLater() {
    if (tidying?.isDone == false) return
    try {
      tidying = runner.schedule(::tidy, TIDY_EVERY_MS, TimeUnit.MILLISECONDS)
    } catch (e: RejectedExecutionException) {
      // closing: the last task frees everything
    }
  }

  private fun tidy() {
    tidying = null
    pictures.releaseIdle(PICTURE_IDLE_MS)
    val loaded = models.releaseIdle(MODEL_IDLE_MS)
    if (loaded > 0 || pictures.count > 0) tidyLater()
  }

  private fun open(source: String): ModelData {
    val inApp = ASSETS.find { source.startsWith(it) }
    if (inApp != null) return asset(source.removePrefix(inApp))
    val file = fileOf(source)
    if (!file.isFile) fail(Problem.MODEL, "The model file does not exist: ${file.name}")
    return ModelData.Path(file.path)
  }

  /** Stops all jobs and frees everything once the running one has noticed. Does not wait. */
  override fun close() {
    synchronized(this) { jobs.values.forEach { it.cancel() } }
    try {
      runner.execute {
        tidying?.cancel(false)
        pictures.close()
        models.releaseAll()
        if (ocr.isInitialized()) ocr.value.close()
        workers.shutdown()
      }
    } catch (e: RejectedExecutionException) {
      // closed twice
    }
    runner.shutdown()
  }

  companion object {
    /** Id of jobs that JavaScript cannot name; its own start at 1. */
    private const val QUICK = 0
    private const val TIDY_EVERY_MS = 15_000L
    /** Steps on one page follow each other closely; a photo in memory is 50 to 100 MB. */
    private const val PICTURE_IDLE_MS = 15_000L
    private const val MODEL_IDLE_MS = 120_000L
    private val ASSETS = listOf("asset:///", "file:///android_asset/")

    /** The networks in the APK, see build.gradle. */
    private fun bundled(cores: Cores) = mapOf(
      "ppocrv6-det" to ("asset:///models/ppocrv6-det.onnx" to ModelOptions(cores.threads)),
      // Lines are read side by side, each on one thread.
      "ppocrv6-rec" to ("asset:///models/ppocrv6-rec.onnx" to ModelOptions(1)),
    )
  }
}
