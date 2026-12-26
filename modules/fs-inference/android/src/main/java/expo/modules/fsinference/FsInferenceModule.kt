package expo.modules.fsinference

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.AssetManager
import android.content.res.Configuration
import android.net.Uri
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel

/** Connects [Inference] to JavaScript. The typed side is `src/native/inference.ts`. */
class FsInferenceModule : Module() {
  private val context: Context? get() = appContext.reactContext?.applicationContext

  private val inference = lazy {
    val context = context ?: fail(Problem.UNAVAILABLE, "The app is closing")
    val memory = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val total = ActivityManager.MemoryInfo().also(memory::getMemoryInfo).totalMem
    Inference(
      results = File(context.cacheDir, "inference"),
      asset = { context.assets.model(it) },
      smallPhone = memory.isLowRamDevice || total < SMALL_PHONE,
      report = { job, done -> sendEvent(PROGRESS, mapOf("job" to job, "done" to done)) },
    )
  }

  private val pressure = object : ComponentCallbacks2 {
    // From "the phone runs low" on; that includes "the app is not visible any more".
    override fun onTrimMemory(level: Int) {
      if (level >= RUNNING_LOW) onLowMemory()
    }

    override fun onLowMemory() {
      if (inference.isInitialized()) inference.value.trim()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {}
  }

  override fun definition() = ModuleDefinition {
    Name("FsInference")
    Events(PROGRESS)

    OnCreate { context?.registerComponentCallbacks(pressure) }

    OnDestroy {
      context?.unregisterComponentCallbacks(pressure)
      if (inference.isInitialized()) inference.value.close()
    }

    Function("cancel") { job: Int -> inference.value.cancel(job) }

    AsyncFunction("load") { id: String, source: String, options: LoadRecord, promise: Promise ->
      promise.catching {
        inference.value.load(id, source, options.threads, options.provider(), options.keepMemory) { result ->
          promise.settle(result) { mapOf("inputs" to it.inputs.map(::describe), "outputs" to it.outputs.map(::describe), "ms" to it.loadMs) }
        }
      }
    }

    /** All models without an id. */
    AsyncFunction("release") { id: String?, promise: Promise ->
      promise.catching { inference.value.release(id) { promise.settle(it) { null } } }
    }

    AsyncFunction("status") { promise: Promise ->
      promise.catching {
        inference.value.status { result ->
          promise.settle(result) { mapOf("cores" to it.cores.count, "fastCores" to it.cores.fast, "threads" to it.cores.threads, "lines" to it.lines, "models" to it.models.keys.toList(), "pictures" to it.pictures) }
        }
      }
    }

    AsyncFunction("detect") { job: Int, model: String, image: ImageRecord, buffers: List<ByteArray>, side: Int, toFile: Boolean, promise: Promise ->
      promise.catching {
        inference.value.detect(job, model, image.ref(buffers), side, toFile) { result ->
          promise.settle(result) {
            mapOf(
              "width" to it.map.width,
              "height" to it.map.height,
              "imageWidth" to it.width,
              "imageHeight" to it.height,
              (if (it.file == null) "data" to it.map.data else "uri" to uri(it.file)),
              "ms" to describe(it.times),
            )
          }
        }
      }
    }

    /** `quads`: doubles, eight per line. */
    AsyncFunction("recognize") { job: Int, model: String, image: ImageRecord, buffers: List<ByteArray>, quads: ByteArray, options: RecognizeRecord, promise: Promise ->
      promise.catching {
        val corners = DoubleArray(quads.size / 8).also { ByteBuffer.wrap(quads).order(ByteOrder.nativeOrder()).asDoubleBuffer().get(it) }
        inference.value.recognize(job, model, image.ref(buffers), corners, options.width, options.height, options.threads, options.progress) { result ->
          promise.settle(result) {
            mapOf(
              "lines" to it.lines.map { line -> mapOf("steps" to line.steps, "ids" to line.ids, "at" to line.at, "probs" to line.probs) },
              "ms" to describe(it.times),
            )
          }
        }
      }
    }

    AsyncFunction("run") { job: Int, model: String, spec: RunRecord, buffers: List<ByteArray>, progress: Boolean, promise: Promise ->
      promise.catching {
        inference.value.run(job, model, progress, { network, picture -> spec.spec(network, buffers, picture) }) { result ->
          promise.settle(result) { mapOf("outputs" to it.results.outputs.map(::describe), "views" to it.results.views.map(::describe), "ms" to describe(it.times)) }
        }
      }
    }
  }

  private fun describe(port: Model.Port) = mapOf("name" to port.name, "type" to Tensors.name(port.type), "dims" to IntArray(port.shape.size) { port.shape[it].toInt() })

  private fun describe(t: Times) = mapOf("wait" to t.wait, "image" to t.image, "model" to t.model, "run" to t.run)

  private fun describe(v: Runs.View) = mapOf("width" to v.width, "height" to v.height, "x" to v.x, "y" to v.y, "scaleX" to v.scaleX, "scaleY" to v.scaleY)

  private fun describe(r: Runs.Result): Map<String, Any?> = when (r) {
    is Runs.Result.Raw -> mapOf("type" to Tensors.name(r.type), "dims" to IntArray(r.dims.size) { r.dims[it].toInt() }, content(r.data, r.file))
    is Runs.Result.Map -> mapOf("width" to r.width, "height" to r.height, content(r.data, r.file))
    is Runs.Result.Image -> mapOf("width" to r.width, "height" to r.height, "uri" to uri(r.file))
  }

  private fun content(data: ByteArray?, file: File?): Pair<String, Any?> = if (file == null) "data" to data else "uri" to uri(file)

  private fun uri(file: File): String = Uri.fromFile(file).toString()

  /** Errors before the job is queued. */
  private inline fun Promise.catching(block: () -> Unit) {
    try {
      block()
    } catch (e: Throwable) {
      rejectWith(e)
    }
  }

  private inline fun <T> Promise.settle(result: Result<T>, value: (T) -> Any?) {
    result.mapCatching(value).fold({ resolve(it) }, { rejectWith(it) })
  }

  private fun Promise.rejectWith(e: Throwable) = reject(CodedException(problemOf(e).code, e.message ?: e.javaClass.simpleName, e))

  private companion object {
    const val PROGRESS = "progress"
    /** Phones sold with 2 GB. */
    const val SMALL_PHONE = 2_500_000_000L
    /** `ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW`, which newer SDKs mark as deprecated. */
    const val RUNNING_LOW = 10
  }
}

/** A model in the APK. It is stored uncompressed there, so it can be used where it lies. */
internal fun AssetManager.model(path: String): ModelData {
  try {
    openFd(path).use { fd ->
      return ModelData.Mapped(FileInputStream(fd.fileDescriptor).channel.map(FileChannel.MapMode.READ_ONLY, fd.startOffset, fd.declaredLength))
    }
  } catch (e: IOException) {
    // Compressed after all, or not there.
  }
  try {
    val bytes = open(path).use { it.readBytes() }
    return ModelData.Mapped(byteBuffer(bytes.size).put(bytes).window(0, bytes.size))
  } catch (e: IOException) {
    fail(Problem.MODEL, "The model $path is not part of this app", e)
  }
}
