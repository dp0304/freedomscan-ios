package expo.modules.fsshare

import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.util.Calendar
import java.util.zip.CRC32

internal class ZipItem(val file: File, val path: String)

private const val MAX32 = 0xFFFFFFFFL
private const val UTF8_NAMES = 0x0800

/**
 * A ZIP that is written file by file, so a library of many gigabytes needs no memory. Nothing is
 * compressed: PDFs and photos don't get smaller, and this way the length is known before the first
 * byte is sent. Archives and files over 4 GB get the "zip64" fields.
 */
internal class ZipPlan(items: List<ZipItem>) {
  private class Entry(val file: File, path: String, val offset: Long) {
    val name = path.toByteArray()
    val size = file.length()
    val time = dosTime(file.lastModified())
    var crc = 0L
    val big = size >= MAX32
    val far = offset >= MAX32
    val headSize = 30 + name.size + if (big) 20 else 0
    val extra = (if (big) 16 else 0) + (if (far) 8 else 0)
    val directorySize = 46 + name.size + if (extra > 0) 4 + extra else 0
  }

  private val entries = ArrayList<Entry>(items.size)
  private val directoryAt: Long
  private val directorySize: Long
  private val big: Boolean

  /** Of the whole archive, to the byte. */
  val length: Long

  /** Of the files alone. */
  val content: Long

  init {
    var at = 0L
    for (item in items) {
      val e = Entry(item.file, item.path, at)
      entries.add(e)
      at += e.headSize + e.size
    }
    directoryAt = at
    directorySize = entries.sumOf { it.directorySize.toLong() }
    big = entries.size >= 0xFFFF || directoryAt >= MAX32 || directorySize >= MAX32
    length = directoryAt + directorySize + if (big) 98 else 22
    content = entries.sumOf { it.size }
  }

  /** To the network: every file is read twice, its checksum comes before it. */
  fun send(out: OutputStream, onBytes: (Int) -> Unit) {
    for (e in entries) {
      val crc = CRC32()
      e.read { buffer, n -> crc.update(buffer, 0, n) }
      e.crc = crc.value
      out.write(head(e))
      e.read { buffer, n ->
        out.write(buffer, 0, n)
        onBytes(n)
      }
    }
    out.write(directory())
  }

  /** To a file: every file is read once, its checksum is filled in behind it. */
  fun save(to: File, onBytes: (Int) -> Unit) {
    FileOutputStream(to).use { out ->
      for (e in entries) {
        out.write(head(e))
        val crc = CRC32()
        e.read { buffer, n ->
          crc.update(buffer, 0, n)
          out.write(buffer, 0, n)
          onBytes(n)
        }
        e.crc = crc.value
        out.channel.write(ByteBuffer.wrap(Fields(4).u32(e.crc).bytes), e.offset + 14)
      }
      out.write(directory())
      out.fd.sync()
    }
  }

  private inline fun Entry.read(use: (ByteArray, Int) -> Unit) {
    FileInputStream(file).use { input ->
      val buffer = ByteArray(256 * 1024)
      var left = size
      while (left > 0) {
        val n = input.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
        // The length is promised already: better no archive than a broken one.
        if (n < 0) throw EOFException("${file.name} changed while it was read")
        use(buffer, n)
        left -= n
      }
    }
  }

  private fun head(e: Entry): ByteArray {
    val f = Fields(e.headSize)
    f.u32(0x04034b50).u16(if (e.big) 45 else 20).u16(UTF8_NAMES).u16(0).u32(e.time).u32(e.crc)
    f.u32(minOf(e.size, MAX32)).u32(minOf(e.size, MAX32)).u16(e.name.size).u16(if (e.big) 20 else 0).raw(e.name)
    if (e.big) f.u16(1).u16(16).u64(e.size).u64(e.size)
    return f.bytes
  }

  private fun directory(): ByteArray {
    val f = Fields((length - directoryAt).toInt())
    for (e in entries) {
      f.u32(0x02014b50).u16(0x0300 or 45).u16(if (e.extra > 0) 45 else 20).u16(UTF8_NAMES).u16(0).u32(e.time).u32(e.crc)
      f.u32(minOf(e.size, MAX32)).u32(minOf(e.size, MAX32)).u16(e.name.size).u16(if (e.extra > 0) 4 + e.extra else 0)
      // No comment, first disk, no text flag, permissions rw-r--r-- of a plain file.
      f.u16(0).u16(0).u16(0).u32(0x81A40000L).u32(minOf(e.offset, MAX32)).raw(e.name)
      if (e.extra > 0) f.u16(1).u16(e.extra)
      if (e.big) f.u64(e.size).u64(e.size)
      if (e.far) f.u64(e.offset)
    }
    if (big) {
      f.u32(0x06064b50).u64(44).u16(0x0300 or 45).u16(45).u32(0).u32(0).u64(entries.size.toLong()).u64(entries.size.toLong()).u64(directorySize).u64(directoryAt)
      f.u32(0x07064b50).u32(0).u64(directoryAt + directorySize).u32(1)
    }
    val count = minOf(entries.size, 0xFFFF)
    f.u32(0x06054b50).u16(0).u16(0).u16(count).u16(count).u32(minOf(directorySize, MAX32)).u32(minOf(directoryAt, MAX32)).u16(0)
    return f.bytes
  }
}

/** Little-endian numbers, as ZIP wants them. */
private class Fields(size: Int) {
  val bytes = ByteArray(size)
  private var at = 0

  private fun put(v: Long, n: Int) = apply { repeat(n) { bytes[at++] = (v ushr (8 * it)).toByte() } }
  fun u16(v: Int) = put(v.toLong(), 2)
  fun u32(v: Long) = put(v, 4)
  fun u64(v: Long) = put(v, 8)
  fun raw(b: ByteArray) = apply {
    b.copyInto(bytes, at)
    at += b.size
  }
}

/** Date and time as the two 16 bit numbers of MS-DOS, in local time. */
private fun dosTime(ms: Long): Long {
  val c = Calendar.getInstance().apply { timeInMillis = ms }
  val year = c.get(Calendar.YEAR)
  if (year < 1980) return (1L shl 21) or (1L shl 16)
  val date = (minOf(year - 1980, 127) shl 9) or ((c.get(Calendar.MONTH) + 1) shl 5) or c.get(Calendar.DAY_OF_MONTH)
  val time = (c.get(Calendar.HOUR_OF_DAY) shl 11) or (c.get(Calendar.MINUTE) shl 5) or (c.get(Calendar.SECOND) / 2)
  return (date.toLong() shl 16) or time.toLong()
}
