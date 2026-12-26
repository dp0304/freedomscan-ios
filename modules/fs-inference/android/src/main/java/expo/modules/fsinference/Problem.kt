package expo.modules.fsinference

import ai.onnxruntime.OrtException
import java.util.concurrent.CancellationException

/** What went wrong. [code] is `InferenceError.code` in `src/native/inference.ts`. */
internal enum class Problem(val code: String) {
  /** Arguments that make no sense. */
  INPUT("input"),
  /** The picture is missing or cannot be decoded. */
  IMAGE("image"),
  /** The model is missing, damaged or unknown. */
  MODEL("model"),
  /** The network cannot work with this input. */
  RUN("run"),
  MEMORY("memory"),
  WRITE("write"),
  CANCELLED("cancelled"),
  /** ONNX Runtime does not work on this device. */
  UNAVAILABLE("unavailable"),
}

internal class InferenceException(val problem: Problem, message: String, cause: Throwable? = null) : Exception(message, cause)

internal fun fail(problem: Problem, message: String, cause: Throwable? = null): Nothing = throw InferenceException(problem, message, cause)

internal fun require(condition: Boolean, message: () -> String) {
  if (!condition) fail(Problem.INPUT, message())
}

/** Every error gets a code: R8 renames classes, so their names mean nothing in JavaScript. */
internal fun problemOf(e: Throwable): Problem = when (e) {
  is InferenceException -> e.problem
  is CancellationException -> Problem.CANCELLED
  is OutOfMemoryError -> Problem.MEMORY
  is LinkageError -> Problem.UNAVAILABLE
  is OrtException -> if (isOutOfMemory(e)) Problem.MEMORY else Problem.RUN
  else -> Problem.RUN
}

private fun isOutOfMemory(e: OrtException): Boolean {
  val text = e.message.orEmpty()
  return text.contains("bad_alloc") || text.contains("Failed to allocate memory") || text.contains("bad allocation")
}
