package expo.modules.fsinference

import java.nio.Buffer
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.LongBuffer

/** Direct memory that ONNX Runtime uses without a copy. */
internal fun byteBuffer(bytes: Int): ByteBuffer = ByteBuffer.allocateDirect(bytes).order(ByteOrder.nativeOrder())

internal fun floatBuffer(floats: Int): FloatBuffer = byteBuffer(Math.multiplyExact(floats, 4)).asFloatBuffer()

/**
 * Sets position and limit. Goes through `Buffer` on purpose: the variants that return the exact
 * class are missing on older Android versions, where calling them ends in a NoSuchMethodError.
 */
internal fun <B : Buffer> B.window(from: Int, to: Int): B {
  val buffer: Buffer = this
  buffer.limit(to)
  buffer.position(from)
  return this
}

/** What is left in the buffer. ONNX Runtime's buffers mostly have an array of just the right size, but not always. */
internal fun FloatBuffer.toArray(): FloatArray = if (hasArray() && arrayOffset() == 0 && array().size == remaining()) array() else FloatArray(remaining()).also { duplicate().get(it) }

internal fun LongBuffer.toArray(): LongArray = if (hasArray() && arrayOffset() == 0 && array().size == remaining()) array() else LongArray(remaining()).also { duplicate().get(it) }

internal fun ByteBuffer.toArray(): ByteArray = if (hasArray() && arrayOffset() == 0 && array().size == remaining()) array() else ByteArray(remaining()).also { duplicate().get(it) }
