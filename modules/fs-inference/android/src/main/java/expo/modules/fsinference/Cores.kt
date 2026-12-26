package expo.modules.fsinference

import java.io.File

/**
 * How many threads pay off on this phone. Phones mix fast and slow cores; the kernel says how fast
 * each one is (0..1024).
 */
internal class Cores(speeds: List<Int>) {
  val count: Int = speeds.size

  /** Cores at least half as fast as the fastest. */
  val fast: Int = (speeds.maxOrNull() ?: 1).let { top -> speeds.count { it * 2 >= top } }.coerceAtLeast(1)

  /**
   * Threads inside one network. They split every layer in equal parts, so a slow core would hold up
   * the fast ones. Measured with the text detector on 4 equal cores: 1 → 349 ms, 2 → 188, 3 → 138,
   * 4 → 115, 6 → 242 (more threads than cores is far worse than too few).
   */
  val threads: Int = fast.coerceIn(minOf(2, count), 4)

  /**
   * Text lines read side by side, each on one thread. A slow core just reads fewer lines, so it
   * helps. More threads than cores did no harm (1.21 s per page with 4 and with 6 on 4 cores), but
   * every line in flight needs memory.
   */
  val lines: Int = maxOf(fast, count - 2).coerceIn(minOf(2, count), 6)

  companion object {
    fun ofThisPhone(): Cores {
      val n = Runtime.getRuntime().availableProcessors()
      val base = "/sys/devices/system/cpu/cpu"
      fun read(name: String): List<Int>? = (0 until n).map { i ->
        runCatching { File("$base$i/$name").readText().trim().toInt() }.getOrNull() ?: return null
      }.takeIf { list -> list.all { it > 0 } }
      return Cores(read("cpu_capacity") ?: read("cpufreq/cpuinfo_max_freq") ?: List(n) { 1 })
    }
  }
}
