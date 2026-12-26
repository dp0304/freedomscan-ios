package expo.modules.fsinference

import ai.onnxruntime.OnnxJavaType
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.channels.FileChannel

// What `src/native/inference.ts` sends; the options are explained there. Typed arrays cannot be
// part of a record, so they come in a list of their own and the records hold their index.

internal class ImageRecord : Record {
  @Field val uri: String? = null
  @Field val pixels: Int? = null
  @Field val width: Int = 0
  @Field val height: Int = 0

  fun ref(buffers: List<ByteArray>) = ImageRef(uri, pixels?.let { buffers[it] }, width, height)
}

internal class AreaRecord : Record {
  @Field val x: Double = 0.0
  @Field val y: Double = 0.0
  @Field val width: Double = 0.0
  @Field val height: Double = 0.0
}

internal class InputRecord : Record {
  @Field val name: String = ""

  // A tensor
  @Field val data: Int? = null
  @Field val uri: String? = null
  @Field val dims: List<Int> = emptyList()

  // or a picture
  @Field val image: ImageRecord? = null
  @Field val crop: AreaRecord? = null
  @Field val width: Int? = null
  @Field val height: Int? = null
  @Field val side: Int? = null
  @Field val multiple: Int? = null
  @Field val contain: Boolean = false
  @Field val pad: Int = 0
  @Field val order: String? = null
  @Field val layout: String? = null
  @Field val scale: Double? = null
  @Field val mean: List<Double> = emptyList()
  @Field val std: List<Double> = emptyList()
  @Field val threshold: Int? = null

  @Field val dtype: String? = null

  fun input(model: Model, buffers: List<ByteArray>, picture: (ImageRef) -> Picture): RunInput {
    val port = model.input(name)
    val type = dtype?.let(Tensors::type) ?: port.type
    val image = image
    if (image == null) {
      val bytes = data?.let { ByteBuffer.wrap(buffers[it]) } ?: map(uri ?: fail(Problem.INPUT, "The input \"$name\" has no data"))
      return RunInput.Raw(name, bytes, type, LongArray(dims.size) { dims[it].toLong() })
    }
    val nhwc = layout?.let { it == "nhwc" } ?: port.nhwc
    val channels = channels(order ?: "rgb")
    // Bytes stay as they are for networks that take bytes; the others usually want 0..1.
    val scale = scale ?: if (type == OnnxJavaType.UINT8) 1.0 else 1 / 255.0
    require(std.none { it == 0.0 }) { "std cannot be 0" }
    return RunInput.Image(
      name,
      picture(image.ref(buffers)),
      crop?.let { Area(it.x, it.y, it.width, it.height) },
      size(port, nhwc),
      channels,
      type,
      nhwc,
      ImageFormat.values(channels.planes, scale, mean, std, threshold),
      contain,
      pad.coerceIn(0, 255),
    )
  }

  /** As asked for, else as the model declares it, else null. */
  private fun size(port: Model.Port, nhwc: Boolean): RunInput.Size? {
    val w = width
    val h = height
    val side = side
    if (w != null && h != null) {
      require(w in 1..MAX_SIDE && h in 1..MAX_SIDE) { "An input of $w × $h does not work" }
      return RunInput.Size.Fixed(w, h)
    }
    if (side != null) {
      val multiple = multiple ?: 32
      require(side in 1..MAX_SIDE && multiple in 1..1024) { "An input with a side of $side in steps of $multiple does not work" }
      return RunInput.Size.Limit(side, multiple)
    }
    val s = port.shape
    val dh = if (s.size != 4) -1 else s[if (nhwc) 1 else 2]
    val dw = if (s.size != 4) -1 else s[if (nhwc) 2 else 3]
    return if (dw > 0 && dh > 0) RunInput.Size.Fixed(dw.toInt(), dh.toInt()) else null
  }

  /** Large tensors come as files; mapped, they are not copied. */
  private fun map(uri: String): ByteBuffer {
    val file = fileOf(uri)
    if (!file.isFile) fail(Problem.INPUT, "The file for the input \"$name\" does not exist: ${file.name}")
    return FileInputStream(file).use { it.channel.map(FileChannel.MapMode.READ_ONLY, 0, file.length()) }
  }

  private companion object {
    const val MAX_SIDE = 8192
  }
}

internal class PasteRecord : Record {
  @Field val mask: ImageRecord? = null
  @Field val order: String? = null
  @Field val feather: Int = 0
}

internal class OutputRecord : Record {
  @Field val name: String = ""
  /** "raw", "map" or "image" */
  @Field val kind: String = "raw"
  @Field val file: Boolean = false
  @Field val layout: String? = null
  @Field val low: Double? = null
  @Field val high: Double? = null
  @Field val sigmoid: Boolean = false
  @Field val stretch: Boolean = false
  @Field val width: Int? = null
  @Field val height: Int? = null
  @Field val bgr: Boolean = false
  @Field val png: Boolean = false
  @Field val quality: Int = 92
  @Field val paste: PasteRecord? = null

  fun output(buffers: List<ByteArray>, picture: (ImageRef) -> Picture): RunOutput {
    require((width ?: 1) > 0 && (height ?: 1) > 0) { "A result of $width × $height does not work" }
    val view = RunOutput.View(layout?.let { it == "nhwc" }, low?.toFloat(), high?.toFloat(), sigmoid, stretch)
    return when (kind) {
      "raw" -> RunOutput.Raw(name, file)
      "map" -> RunOutput.Map(name, view, width, height, file)
      "image" -> RunOutput.Image(name, view, bgr, width, height, png, quality.coerceIn(1, 100), paste?.let { p -> RunOutput.Paste(p.mask?.let { picture(it.ref(buffers)) }, channels(p.order ?: "gray"), p.feather.coerceIn(0, 200)) })
      else -> fail(Problem.INPUT, "Unknown kind of output \"$kind\"")
    }
  }
}

internal class TilesRecord : Record {
  @Field val overlap: Int = 32
  @Field val zoom: Double = 1.0
}

internal class RunRecord : Record {
  @Field val inputs: List<InputRecord> = emptyList()
  @Field val outputs: List<OutputRecord> = emptyList()
  @Field val tiles: TilesRecord? = null

  fun spec(model: Model, buffers: List<ByteArray>, picture: (ImageRef) -> Picture): RunSpec {
    require(outputs.isNotEmpty()) { "No output was asked for" }
    val tiles = tiles?.let {
      require(it.zoom.isFinite() && it.zoom > 0) { "A zoom of ${it.zoom} does not work" }
      TileSpec(it.overlap, it.zoom)
    }
    return RunSpec(inputs.map { it.input(model, buffers, picture) }, outputs.map { it.output(buffers, picture) }, tiles)
  }
}

internal class LoadRecord : Record {
  @Field val threads: Int? = null
  @Field val provider: String? = null
  @Field val keepMemory: Boolean = false

  fun provider(): Provider = if (provider == null) Provider.CPU else Provider.entries.find { it.key == provider } ?: fail(Problem.INPUT, "Unknown provider \"$provider\"")
}

internal class RecognizeRecord : Record {
  /** Size of the page the quads refer to. */
  @Field val width: Double = 0.0
  @Field val height: Double = 0.0
  @Field val threads: Int? = null
  @Field val progress: Boolean = false
}

private fun channels(name: String): Channels = Channels.entries.find { it.key == name } ?: fail(Problem.INPUT, "Unknown channel order \"$name\"")
