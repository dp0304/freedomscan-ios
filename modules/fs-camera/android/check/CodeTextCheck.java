package expo.modules.fscamera;

import java.nio.charset.Charset;
import java.util.Objects;

/** What `CodeText` makes of the bytes of a code; the same cases as in `ios/check/CodeChecks.swift`. */
final class CodeTextCheck {
  private static int wrong = 0;
  private static int all = 0;

  private static void same(String got, String wanted, String what) {
    all++;
    if (Objects.equals(got, wanted)) return;
    wrong++;
    System.out.println("✗ " + what + ": " + got + " instead of " + wanted);
  }

  private static byte[] in(String text, String charset) {
    return text.getBytes(Charset.forName(charset));
  }

  public static void main(String[] args) {
    for (String name : new String[] {"紅茶", "可樂", "牛奶", "白米", "飲料", "御飯糰", "茶葉蛋", "美式咖啡(大)", "衛生紙", "高麗菜", "停車費", "二代健保", "影印", "塑膠袋", "麵包", "口罩"}) {
      String line = "**" + name + ":1:25";
      same(CodeText.guess(in(line, "Big5"), false), line, "Big5");
      same(CodeText.guess(in(line, "UTF-8"), false), null, "UTF-8 is the library's");
    }
    for (String name : new String[] {"红茶", "可乐", "牛奶", "饮料", "茶叶蛋", "增值税", "停车费", "巧克力", "酸奶", "北京市有限公司"}) {
      String line = "**" + name + ":1:25";
      same(CodeText.guess(in(line, "GB18030"), true), line, "GB 18030");
    }
    for (String line : new String[] {"Café für 5 °C", "MÄRZ 25°C 30°F", "ÉCOLE À PARIS", "Preis £5 ©Foo §5"}) same(CodeText.guess(in(line, "ISO-8859-1"), false), line, "Latin letters");
    same(CodeText.guess(in("Größe: 5 µm", "ISO-8859-1"), false), null, "two such letters in a row: the library's");
    for (String line : new String[] {"カタカナと漢字", "株式会社テスト"}) same(CodeText.guess(in(line, "Shift_JIS"), false), null, "Japanese is the library's");
    same(CodeText.guess(in("鳳梨", "Big5"), false), "鳳梨", "what the owner of the phone reads");
    same(CodeText.guess(in("苹果", "GB18030"), true), "苹果", "what the owner of the phone reads");
    same(CodeText.guess(in("plain", "UTF-8"), false), null, "nothing to guess");
    same(CodeText.guess(new byte[0], false), null, "nothing at all");
    same(CodeText.guess(null, false), null, "no bytes");
    same(CodeText.guess(new byte[] {(byte) 0xE9}, false), "é", "a single letter");
    same(CodeText.guess(new byte[] {(byte) 0xA4, (byte) 0xA4, (byte) 0xA4}, false), null, "half a character");
    System.out.println(wrong == 0 ? "ok: " + all + " texts" : wrong + " of " + all + " wrong");
    if (wrong > 0) System.exit(1);
  }
}
