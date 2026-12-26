package expo.modules.fscamera;

import android.graphics.Bitmap;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.LocaleList;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import zxingcpp.BarcodeReader;
import zxingcpp.BarcodeReader.Format;

/**
 * ZXing-C++ (Apache-2.0). In Java because the library is built with a newer Kotlin than this app:
 * Java only sees plain classes, whatever their Kotlin version. No type of the library may appear in
 * the signatures here.
 */
final class CodeReader {
  /** One code: its kind as JavaScript knows it, the text, and x0,y0 … x3,y3 in the bitmap or null. */
  static final class Code {
    final String type;
    final String text;
    final float[] corners;
    /** Bars: at best one check digit stands between a wrong reading and the list. */
    final boolean bars;

    Code(String type, String text, float[] corners) {
      this.type = type;
      this.text = text;
      this.corners = corners;
      this.bars = !SQUARE.contains(type);
    }
  }

  /** These find and correct their own reading errors. */
  private static final Set<String> SQUARE = new HashSet<>(Arrays.asList("qr", "aztec", "datamatrix", "pdf417", "maxicode"));
  /** So many lines across the bars have to say the same. */
  private static final int LINES = 3;

  private static final Map<String, Format[]> FORMATS = new HashMap<>();

  static {
    FORMATS.put("qr", new Format[] {Format.QR_CODE, Format.MICRO_QR_CODE});
    FORMATS.put("aztec", new Format[] {Format.AZTEC});
    FORMATS.put("datamatrix", new Format[] {Format.DATA_MATRIX});
    FORMATS.put("pdf417", new Format[] {Format.PDF_417});
    FORMATS.put("maxicode", new Format[] {Format.MAXI_CODE});
    FORMATS.put("code128", new Format[] {Format.CODE_128});
    FORMATS.put("code39", new Format[] {Format.CODE_39});
    FORMATS.put("code93", new Format[] {Format.CODE_93});
    FORMATS.put("codabar", new Format[] {Format.CODABAR});
    FORMATS.put("itf14", new Format[] {Format.ITF, Format.ITF_14});
    FORMATS.put("ean13", new Format[] {Format.EAN_13});
    FORMATS.put("ean8", new Format[] {Format.EAN_8});
    FORMATS.put("upc_a", new Format[] {Format.UPC_A});
    FORMATS.put("upc_e", new Format[] {Format.UPC_E});
  }

  private final BarcodeReader reader = new BarcodeReader();
  private final Map<Format, String> names = new HashMap<>();

  /** Kinds it does not know are ignored. */
  CodeReader(List<String> kinds) {
    Set<Format> wanted = new HashSet<>();
    for (String kind : kinds) {
      Format[] formats = FORMATS.get(kind);
      if (formats == null) continue;
      for (Format format : formats) {
        wanted.add(format);
        names.put(format, kind);
      }
    }
    BarcodeReader.Options options = reader.getOptions();
    options.setFormats(wanted);
    options.setTryHarder(true);
    options.setTryRotate(true);
    options.setTryInvert(true);
    options.setTryDownscale(true);
    options.setMinLineCount(LINES);
    options.setMaxNumberOfSymbols(8);
    reader.setOptions(options);
  }

  /** ALPHA_8 (brightness) or ARGB_8888. */
  List<Code> read(Bitmap luminance) {
    List<Code> codes = new ArrayList<>();
    for (BarcodeReader.Result result : reader.read(luminance, new Rect(0, 0, luminance.getWidth(), luminance.getHeight()), 0)) {
      String type = names.get(result.getFormat());
      String text = textOf(result);
      if (type == null || text == null || text.isEmpty()) continue;
      codes.add(new Code(type, text, corners(result.getPosition())));
    }
    return codes;
  }

  private static String textOf(BarcodeReader.Result result) {
    String kind = result.getSymbologyIdentifier();
    // (]Q1: a QR code that does not name its encoding)
    String guess = "]Q1".equals(kind) ? CodeText.guess(result.getBytes(), readsSimplified()) : null;
    return guess == null ? result.getText() : guess;
  }

  /** Whether the first kind of Chinese among the phone's languages is the simplified one. */
  private static boolean readsSimplified() {
    LocaleList languages = LocaleList.getDefault();
    for (int i = 0; i < languages.size(); i++) {
      Locale language = languages.get(i);
      if (!"zh".equals(language.getLanguage())) continue;
      if (!language.getScript().isEmpty()) return "Hans".equals(language.getScript());
      return !Arrays.asList("TW", "HK", "MO").contains(language.getCountry());
    }
    return false;
  }

  /** For a picture that does not come again: a second look with one threshold for all of it when the first finds nothing. */
  List<Code> readThoroughly(Bitmap picture) {
    List<Code> codes = read(picture);
    if (!codes.isEmpty()) return codes;
    BarcodeReader.Options options = reader.getOptions();
    BarcodeReader.Binarizer usual = options.getBinarizer();
    options.setBinarizer(BarcodeReader.Binarizer.GLOBAL_HISTOGRAM);
    reader.setOptions(options);
    codes = read(picture);
    options.setBinarizer(usual);
    reader.setOptions(options);
    return codes;
  }

  private static float[] corners(BarcodeReader.Position position) {
    if (position == null) return null;
    Point[] points = {position.getTopLeft(), position.getTopRight(), position.getBottomRight(), position.getBottomLeft()};
    float[] out = new float[8];
    for (int i = 0; i < 4; i++) {
      if (points[i] == null) return null;
      out[2 * i] = points[i].x;
      out[2 * i + 1] = points[i].y;
    }
    return out;
  }
}
