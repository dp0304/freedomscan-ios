package expo.modules.fscamera;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;

/**
 * The text of a QR code. Codes carry bytes, and few say in which encoding. The library guesses UTF-8,
 * Japanese or Latin letters, never Chinese, so the Big5 names of goods on Taiwan's e-invoices and the
 * GB ones of China would come out as nonsense. (`ios/core/CodeText.swift` does the same.)
 */
final class CodeText {
  private CodeText() {}

  /**
   * What the library gets wrong: Big5, GB 18030, and Latin letters that it takes for Japanese ones
   * ("25 °C"). Null when its own text is to be kept. `simplified`: what the owner of the phone reads,
   * for the few short words that are something in both kinds of Chinese.
   */
  static String guess(byte[] bytes, boolean simplified) {
    if (bytes == null || isPlain(bytes) || decoded(bytes, StandardCharsets.UTF_8) != null) return null;
    double big5 = share(bytes, 0x40, 0x7E, 0xA1, 0xC6, 0xA1, 0xC6);
    double gb = share(bytes, 0xA1, 0xFE, 0xA1, 0xA3, 0xB0, 0xD7);
    double best = Math.max(big5, gb);
    if (best < 0.75) return standsAlone(bytes) ? decoded(bytes, Charset.forName("windows-1252")) : null;
    return decoded(bytes, Charset.forName(gb == best && (big5 < best || simplified) ? "GB18030" : "Big5"));
  }

  private static boolean isPlain(byte[] bytes) {
    for (byte b : bytes) if (b < 0) return false;
    return true;
  }

  /** No two bytes above 127 side by side: single letters with accents, signs like "°C". */
  private static boolean standsAlone(byte[] bytes) {
    for (int i = 1; i < bytes.length; i++) if (bytes[i] < 0 && bytes[i - 1] < 0) return false;
    return true;
  }

  /** Null when the bytes are nothing in this encoding. */
  private static String decoded(byte[] bytes, Charset charset) {
    try {
      return charset.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
    } catch (CharacterCodingException e) {
      return null;
    }
  }

  /**
   * The part of the two-byte characters that are common ones (first byte a … b or c … d); 0 when some
   * are none at all (second byte 0xA1 … 0xFE, or from `low` to `high`), or when none stands beside another one.
   */
  private static double share(byte[] bytes, int low, int high, int a, int b, int c, int d) {
    int pairs = 0;
    int common = 0;
    int row = 0;
    int longest = 0;
    for (int i = 0; i < bytes.length; ) {
      int first = bytes[i] & 0xFF;
      if (first < 0x80) {
        row = 0;
        i++;
        continue;
      }
      if (i + 1 >= bytes.length || first < 0xA1 || first > 0xF9) return 0;
      int second = bytes[i + 1] & 0xFF;
      if (!(second >= 0xA1 && second <= 0xFE) && !(second >= low && second <= high)) return 0;
      pairs++;
      longest = Math.max(longest, ++row);
      if ((first >= a && first <= b) || (first >= c && first <= d)) common++;
      i += 2;
    }
    return longest > 1 ? (double) common / pairs : 0;
  }
}
