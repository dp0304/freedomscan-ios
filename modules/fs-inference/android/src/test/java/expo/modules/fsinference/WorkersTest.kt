package expo.modules.fsinference

import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicIntegerArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkersTest {
  @Test
  fun `every item once, and a worker does one thing at a time`() {
    val workers = testWorkers(4)
    val runs = AtomicIntegerArray(500)
    val busy = AtomicIntegerArray(4)
    workers.each(500) { item, worker ->
      assertEquals(1, busy.incrementAndGet(worker))
      runs.incrementAndGet(item)
      Thread.sleep(0, 20_000)
      busy.decrementAndGet(worker)
    }
    for (i in 0 until 500) assertEquals("item $i", 1, runs.get(i))
  }

  @Test
  fun `a limit is kept`() {
    val seen = ConcurrentHashMap.newKeySet<Int>()
    testWorkers(4).each(100, limit = 2) { _, worker ->
      seen += worker
      Thread.sleep(1)
    }
    assertEquals(setOf(0, 1), seen)
  }

  @Test
  fun `an error stops the others and arrives after they have stopped`() {
    val started = AtomicInteger()
    val running = AtomicInteger()
    val e = assertThrows(IllegalStateException::class.java) {
      testWorkers(4).each(1000) { item, _ ->
        started.incrementAndGet()
        running.incrementAndGet()
        try {
          Thread.sleep(2)
          if (item == 10) error("broken")
        } finally {
          running.decrementAndGet()
        }
      }
    }
    assertEquals("broken", e.message)
    assertEquals("still running", 0, running.get())
    assertTrue("${started.get()} of 1000 were started", started.get() < 50)
  }

  @Test
  fun `a cancelled job starts nothing more`() {
    val job = Job()
    val done = AtomicInteger()
    assertThrows(CancellationException::class.java) {
      testWorkers(3).each(1000, job) { item, _ ->
        done.incrementAndGet()
        if (item == 5) job.cancel()
        Thread.sleep(1)
      }
    }
    assertTrue("${done.get()} of 1000", done.get() in 1..20)
  }

  @Test
  fun `bands cover all rows once`() {
    for (rows in listOf(1, 31, 33, 1000, 1001)) {
      val hits = AtomicIntegerArray(rows)
      testWorkers(3).bands(rows) { from, to -> for (y in from until to) hits.incrementAndGet(y) }
      for (y in 0 until rows) assertEquals("row $y of $rows", 1, hits.get(y))
    }
  }

  @Test
  fun `threads suit the cores`() {
    fun check(speeds: List<Int>, threads: Int, lines: Int) = Cores(speeds).let { assertEquals("$speeds", threads to lines, it.threads to it.lines) }
    check(listOf(1024), 1, 1)
    check(listOf(1024, 1024), 2, 2)
    check(List(4) { 1024 }, 4, 4)
    check(List(8) { 1800000 }, 4, 6) // clock rates instead of capacities
    // One large, three medium and four small cores: the small ones are too slow to share a layer, but can read lines.
    check(listOf(250, 250, 250, 250, 800, 800, 800, 1024), 4, 6)
    // Two large and six small ones.
    check(listOf(300, 300, 300, 300, 300, 300, 1024, 1024), 2, 6)
  }

  @Test
  fun `progress is not reported too often, but the end always is`() {
    val reports = ArrayList<Double>()
    val job = Job { reports += it }
    for (i in 1..100_000) job.progress(i, 100_000)
    assertEquals(1.0, reports.last(), 0.0)
    assertTrue("${reports.size} reports", reports.size < 100)
  }
}
