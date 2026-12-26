package expo.modules.fsinference

import ai.onnxruntime.NodeInfo
import ai.onnxruntime.OnnxJavaType
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtException
import ai.onnxruntime.OrtSession
import ai.onnxruntime.TensorInfo
import java.nio.ByteBuffer

/**
 * What runs the layers. Anything but the CPU is a request: layers it does not know run on the CPU.
 * XNNPACK is missing on purpose: it was no faster and crashed the process in the text recogniser.
 */
internal enum class Provider(val key: String) {
  CPU("cpu"),
  NNAPI("nnapi"),
  WEBGPU("webgpu"),
}

internal data class ModelOptions(
  /** Threads that share the layers of one run. */
  val threads: Int,
  val provider: Provider = Provider.CPU,
  /**
   * Keep working memory between runs. Off by default: after the text detector has read a page, the
   * process then holds 206 MB instead of 543 MB, for about 20 % more time. Worth it for small
   * networks that run many times in a row (decoders).
   */
  val keepMemory: Boolean = false,
)

/** Where a network comes from: a path (ONNX Runtime reads the file itself) or bytes mapped from the APK. */
internal sealed interface ModelData {
  class Path(val path: String) : ModelData
  class Mapped(val bytes: ByteBuffer) : ModelData
}

internal class Model(val session: OrtSession, val loadMs: Double) : AutoCloseable {
  /** An input or output. Sizes that can vary are negative in [shape]. */
  class Port(val name: String, val type: OnnxJavaType, val shape: LongArray) {
    /** Whether a picture lies as rows of pixels and not as planes. */
    val nhwc: Boolean get() = shape.size == 4 && shape[3] in 1..4 && shape[1] !in 1..4
  }

  val inputs: List<Port> = session.inputInfo.values.map(::port)
  val outputs: List<Port> = session.outputInfo.values.map(::port)

  fun input(name: String): Port = inputs.find { it.name == name } ?: fail(Problem.INPUT, "The model has no input \"$name\" (it has ${inputs.joinToString { it.name }})")
  fun output(name: String): Port = outputs.find { it.name == name } ?: fail(Problem.INPUT, "The model has no output \"$name\" (it has ${outputs.joinToString { it.name }})")

  private fun port(info: NodeInfo): Port {
    val tensor = info.info as? TensorInfo
    return Port(info.name, tensor?.type ?: OnnxJavaType.UNKNOWN, tensor?.shape ?: LongArray(0))
  }

  override fun close() = session.close()
}

/**
 * Loaded networks by id. A network that was not used for a while, or that has to go because memory
 * is short, is loaded again from its source when it is needed.
 *
 * Everything here runs on the inference thread, one job after another. That is why closing a
 * session is safe: no job can be using it.
 */
internal class ModelStore(
  private val environment: () -> OrtEnvironment,
  private val open: (source: String) -> ModelData,
  /** Sources of the networks that come with the app. */
  private val bundled: Map<String, Pair<String, ModelOptions>> = emptyMap(),
  private val now: () -> Long = { System.nanoTime() / 1_000_000 },
) {
  private class Entry(val source: String, val options: ModelOptions) {
    var model: Model? = null
    var lastUsed = 0L
  }

  private val entries = LinkedHashMap<String, Entry>()

  /** Makes [id] known and loads it. The same source and options again: nothing happens. */
  fun load(id: String, source: String, options: ModelOptions): Model {
    val known = entries[id]
    if (known == null || known.source != source || known.options != options) {
      known?.model?.close()
      entries[id] = Entry(source, options)
    }
    try {
      return get(id)
    } catch (e: Throwable) {
      entries.remove(id)
      throw e
    }
  }

  fun get(id: String): Model {
    val entry = entries[id]
      ?: bundled[id]?.let { (source, options) -> Entry(source, options).also { entries[id] = it } }
      ?: fail(Problem.MODEL, "The model \"$id\" was not loaded")
    val model = entry.model ?: create(id, entry).also { entry.model = it }
    entry.lastUsed = now()
    return model
  }

  /** Call when a job is done: the idle time starts now. */
  fun touch(id: String) {
    entries[id]?.lastUsed = now()
  }

  fun release(id: String) {
    entries.remove(id)?.model?.close()
  }

  fun releaseAll() {
    entries.values.forEach { it.model?.close() }
    entries.clear()
  }

  /** Frees networks that were not used for [ms]; their ids stay known. Returns how many are still loaded. */
  fun releaseIdle(ms: Long): Int {
    val limit = now() - ms
    for (e in entries.values) {
      if (e.model != null && e.lastUsed <= limit) {
        e.model?.close()
        e.model = null
      }
    }
    return entries.values.count { it.model != null }
  }

  fun loaded(): Map<String, Model> = entries.mapNotNull { (id, e) -> e.model?.let { id to it } }.toMap()

  private fun create(id: String, entry: Entry): Model {
    val start = System.nanoTime()
    val env = environment()
    val data = open(entry.source)
    try {
      val session = sessionOptions(entry.options).use { options ->
        when (data) {
          is ModelData.Path -> env.createSession(data.path, options)
          is ModelData.Mapped -> env.createSession(data.bytes, options)
        }
      }
      return Model(session, (System.nanoTime() - start) / 1e6)
    } catch (e: OrtException) {
      fail(if (problemOf(e) == Problem.MEMORY) Problem.MEMORY else Problem.MODEL, "The model \"$id\" cannot be loaded: ${e.message}", e)
    }
  }

  companion object {
    fun sessionOptions(o: ModelOptions): OrtSession.SessionOptions = OrtSession.SessionOptions().apply {
      setInterOpNumThreads(1)
      setExecutionMode(OrtSession.SessionOptions.ExecutionMode.SEQUENTIAL)
      setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
      setCPUArenaAllocator(o.keepMemory)
      setMemoryPatternOptimization(o.keepMemory)
      // Threads wait actively for the next layer, which is faster, but not after the run.
      addConfigEntry("session.force_spinning_stop", "1")
      setIntraOpNumThreads(o.threads)
      when (o.provider) {
        Provider.CPU -> {}
        Provider.NNAPI -> addNnapi()
        Provider.WEBGPU -> addWebGPU(emptyMap())
      }
    }
  }
}
