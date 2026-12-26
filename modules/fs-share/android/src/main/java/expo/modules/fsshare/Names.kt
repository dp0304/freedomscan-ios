package expo.modules.fsshare

import java.text.Normalizer

/** File names from outside, and names on their way out. */
internal object Names {
  private const val MAX_BYTES = 180

  /** One plain file name: no folders, nothing that hides what it is, not too long for any disk. */
  fun safe(raw: String, fallback: String = "file"): String {
    val last = Normalizer.normalize(raw, Normalizer.Form.NFC).substringAfterLast('/').substringAfterLast('\\')
    val name = buildString {
      for (c in last) {
        when {
          // Marks that turn the reading direction can make "exe.fdp" look like "pdf.exe".
          c in '\u202a'..'\u202e' || c in '\u2066'..'\u2069' || c == '\u200e' || c == '\u200f' -> {}
          c.isISOControl() || c in "<>:\"|?*" -> append('_')
          else -> append(c)
        }
      }
    }.trim().trimStart('.').trimEnd('.', ' ')
    return shorten(name.ifEmpty { fallback })
  }

  private fun shorten(name: String): String {
    if (name.toByteArray().size <= MAX_BYTES) return name
    val (stem, ext) = split(name)
    var end = stem.length
    while (end > 1 && stem.substring(0, end).toByteArray().size > MAX_BYTES - ext.toByteArray().size) end--
    if (stem[end - 1].isHighSurrogate()) end--
    return stem.substring(0, end).trimEnd() + ext
  }

  /** "a.b.pdf" → "a.b" and ".pdf". */
  private fun split(name: String): Pair<String, String> {
    val dot = name.lastIndexOf('.')
    return if (dot < 1 || name.length - dot > 11) name to "" else name.substring(0, dot) to name.substring(dot)
  }

  /** "a.pdf", "a (2).pdf", "a (3).pdf"… `taken` holds names in lower case and gets the new one. */
  fun unique(name: String, taken: MutableSet<String>): String {
    var out = name
    var n = 2
    val (stem, ext) = split(name)
    while (!taken.add(out.lowercase())) out = "$stem (${n++})$ext"
    return out
  }

  /** The header that names a download: plain letters for old programs, the real name for the others. */
  fun disposition(name: String, inline: Boolean): String {
    val plain = name.map { if (it in ' '..'~' && it !in "\"\\%;") it else '_' }.joinToString("")
    return "${if (inline) "inline" else "attachment"}; filename=\"$plain\"; filename*=UTF-8''${percent(name)}"
  }

  fun percent(text: String): String = buildString {
    for (b in text.toByteArray()) {
      val c = (b.toInt() and 0xff).toChar()
      if (c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c in "-._~") append(c) else append('%').append("%02X".format(b.toInt() and 0xff))
    }
  }
}
