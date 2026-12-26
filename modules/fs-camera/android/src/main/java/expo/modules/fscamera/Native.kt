package expo.modules.fscamera

import android.graphics.Bitmap
import java.nio.ByteBuffer

/** The finder in C++: `cpp/fs_scan.h` through `jni.cpp`. Use it through [LiveFinder]. */
internal object Native {
  init {
    System.loadLibrary("fscamera")
  }

  @JvmStatic external fun create(): Long

  @JvmStatic external fun destroy(handle: Long)

  @JvmStatic external fun setOptions(handle: Long, detect: Int, aspect: Float, focal: Float, autoCapture: Boolean)

  @JvmStatic external fun reset(handle: Long)

  @JvmStatic external fun shotTaken(handle: Long)

  @JvmStatic external fun process(
    handle: Long,
    y: ByteBuffer,
    u: ByteBuffer?,
    v: ByteBuffer?,
    width: Int,
    height: Int,
    yStride: Int,
    uvStride: Int,
    uvStep: Int,
    rotation: Int,
    time: Double,
    focused: Boolean,
    lowLight: Boolean,
    torch: Boolean,
    out: FloatArray
  ): Boolean

  @JvmStatic external fun outline(handle: Long, time: Double, corners: FloatArray): Float

  @JvmStatic external fun analyze(bitmap: Bitmap, detect: Int, aspect: Float, repeat: Int, out: FloatArray): Boolean

  @JvmStatic external fun copyLuma(y: ByteBuffer, stride: Int, width: Int, height: Int, bitmap: Bitmap): Boolean
}
