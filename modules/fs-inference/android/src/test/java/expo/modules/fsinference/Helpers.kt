package expo.modules.fsinference

internal fun testWorkers(n: Int) = Workers(n) { Thread(it).apply { isDaemon = true } }

/** Every pixel different; the same picture as `noise` in scripts/golden.ts. */
internal fun noise(width: Int, height: Int): ArrayPixels {
  var seed = 1
  fun next(): Int {
    seed = (seed * 1103515245 + 12345) and 0x7fffffff
    return seed shr 16 and 255
  }
  return ArrayPixels(width, height, IntArray(width * height) {
    val rgb = (next() shl 16) or (next() shl 8) or next()
    next() // opacity there
    (0xff shl 24) or rgb
  })
}

internal fun grey(v: Int): Int = (0xff shl 24) or v * 0x010101
