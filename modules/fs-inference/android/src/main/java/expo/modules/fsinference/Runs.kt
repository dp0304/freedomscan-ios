package expo.modules.fsinference

import ai.onnxruntime.OnnxJavaType
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import android.graphics.Bitmap
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** One call of `runModel`. */
internal class RunSpec(val inputs: List<RunInput>, val outputs: List<RunOutput>, val tiles: TileSpec?)

internal sealed interface RunInput {
  val name: String

  class Raw(override val name: String, val data: ByteBuffer, val type: OnnxJavaType, val dims: LongArray) : RunInput

  class Image(
    override val name: String,
    val picture: Picture,
    /** Part of the picture, in its pixels; null = all of it. */
    val area: Area?,
    /** null: like the first picture, whose mask this one is. */
    val size: Size?,
    val channels: Channels,
    /** null: as the network declares it. */
    val type: OnnxJavaType?,
    val nhwc: Boolean,
    val values: Array<FloatArray>,
    /** Keep the proportions; the rest at the right or bottom gets the byte value [pad]. */
    val contain: Boolean,
    val pad: Int,
  ) : RunInput

  /** Size of the network's input. */
  sealed interface Size {
    class Fixed(val width: Int, val height: Int) : Size
    /** Longest side at most [side], both sides multiples of [multiple]. */
    class Limit(val side: Int, val multiple: Int) : Size
  }
}

internal sealed interface RunOutput {
  val name: String

  class Raw(override val name: String, val toFile: Boolean) : RunOutput

  class Map(override val name: String, val view: View, val width: Int?, val height: Int?, val toFile: Boolean) : RunOutput

  class Image(
    override val name: String,
    val view: View,
    val bgr: Boolean,
    val width: Int?,
    val height: Int?,
    val png: Boolean,
    val quality: Int,
    val paste: Paste?,
  ) : RunOutput

  /** How values become brightness. */
  class View(val nhwc: Boolean?, val low: Float?, val high: Float?, val sigmoid: Boolean, val stretch: Boolean)

  /** Put the result back into the picture it was cut from; with a mask only where it is set. */
  class Paste(val mask: Picture?, val channels: Channels, val feather: Int)
}

/** Work through the picture in pieces of the input's size. */
internal class TileSpec(val overlap: Int, /** Network pixels per picture pixel. */ val zoom: Double)

/** Runs any network on tensors and pictures, whole or in tiles. */
internal class Runs(private val environment: OrtEnvironment, private val workers: Workers, private val files: ResultFiles) {
  /** Where the network looked: picture x = [x] + input x × [scaleX]. */
  class View(val name: String, val width: Int, val height: Int, val x: Double, val y: Double, val scaleX: Double, val scaleY: Double)

  sealed interface Result {
    class Raw(val type: OnnxJavaType, val dims: LongArray, val data: ByteArray?, val file: File?) : Result
    class Map(val width: Int, val height: Int, val data: ByteArray?, val file: File?) : Result
    class Image(val width: Int, val height: Int, val file: File) : Result
  }

  class Results(val outputs: List<Result>, val views: List<View>)

  /** One run of the network: a piece of the picture, and what it shares with the pieces to the left, above and to the right. */
  private class Piece(val x: Int, val y: Int, val left: Int, val above: Int, val right: Int)

  fun run(model: Model, spec: RunSpec, job: Job): Results {
    val images = spec.inputs.filterIsInstance<RunInput.Image>()
    val main = images.firstOrNull()
    val pasting = spec.outputs.any { it is RunOutput.Image && it.paste != null }
    if (main == null) {
      require(spec.tiles == null) { "Tiles need a picture as input" }
      require(!pasting) { "Only a result made from a picture can be pasted back" }
    }
    require(spec.tiles == null || spec.outputs.none { it is RunOutput.Raw }) { "Raw outputs of tiles cannot be put together" }
    for (i in spec.inputs) model.input(i.name)
    for (o in spec.outputs) model.output(o.name)

    // The part of the picture that is worked on, and the network's input size.
    val area = main?.let { areaOf(it, whole = pasting) }
    val size = if (main != null && area != null) sizeOf(main, area, null) else 0 to 0
    val (tw, th) = size
    val zoom = spec.tiles?.zoom ?: 1.0
    val across = if (spec.tiles != null) max(1, (area!!.width * zoom).roundToInt()) else 0
    val down = if (spec.tiles != null) max(1, (area!!.height * zoom).roundToInt()) else 0
    val pieces = if (spec.tiles == null) listOf(Piece(0, 0, 0, 0, 0)) else pieces(across, down, tw, th, spec.tiles.overlap)
    // How much of the input is picture and not padding.
    val (vw, vh) = when {
      spec.tiles != null -> across to down
      main != null && main.contain -> contained(area!!, tw, th)
      else -> tw to th
    }

    val finishers = spec.outputs.map { finisher(it, main, area, vw, vh, tw, th) }
    val buffers = HashMap<RunInput, ByteBuffer>()
    val names = spec.outputs.mapTo(LinkedHashSet()) { it.name }
    val fixed = spec.inputs.filterIsInstance<RunInput.Raw>().associate { it.name to Tensors.create(environment, it.data, it.type, it.dims) }
    try {
      pieces.forEachIndexed { index, piece ->
        job.check()
        // Tiles without anything to repair keep the picture as it is.
        if (spec.tiles == null || finishers.any { it.wants(piece.x, piece.y, tw, th) }) {
          val tensors = LinkedHashMap<String, OnnxTensor>(fixed)
          val own = ArrayList<OnnxTensor>()
          try {
            for (image in images) {
              val part = when {
                image === main && spec.tiles == null -> area!!
                spec.tiles == null -> areaOf(image, whole = false)
                else -> Area(area!!.x + piece.x / zoom, area.y + piece.y / zoom, tw / zoom, th / zoom).on(main!!.picture, image.picture)
              }
              val tensor = picture(model, image, part, if (spec.tiles != null) size else sizeOf(image, part, size), buffers)
              own += tensor
              tensors[image.name] = tensor
            }
            job.check()
            model.session.run(tensors, names, job.runOptions()).use { result ->
              for ((o, finisher) in spec.outputs.zip(finishers)) {
                val tensor = result.get(o.name).orElse(null) as? OnnxTensor ?: fail(Problem.INPUT, "The output \"${o.name}\" is not a tensor")
                finisher.take(tensor, piece)
              }
            }
          } finally {
            own.forEach { it.close() }
          }
        }
        job.progress(index + 1, pieces.size)
      }
      job.check()
      return Results(finishers.map { it.finish() }, images.map { view(it, if (it === main) area!! else areaOf(it, whole = false), size, spec.tiles) })
    } finally {
      fixed.values.forEach { it.close() }
      finishers.forEach { it.close() }
    }
  }

  private fun pieces(across: Int, down: Int, tw: Int, th: Int, overlap: Int): List<Piece> {
    require(overlap >= 0 && overlap < min(tw, th)) { "Tiles of $tw × $th cannot overlap by $overlap" }
    val xs = Tiles.starts(across, tw, overlap)
    val ys = Tiles.starts(down, th, overlap)
    return ys.flatMapIndexed { j, y ->
      xs.mapIndexed { i, x -> Piece(x, y, if (i == 0) 0 else xs[i - 1] + tw - x, if (j == 0) 0 else ys[j - 1] + th - y, if (i == xs.size - 1) 0 else x + tw - xs[i + 1]) }
    }
  }

  private fun areaOf(image: RunInput.Image, whole: Boolean): Area {
    val p = image.picture
    val a = image.area ?: return Area(0.0, 0.0, p.width.toDouble(), p.height.toDouble())
    require(a.width > 0 && a.height > 0 && a.x < p.width && a.y < p.height && a.x + a.width > 0 && a.y + a.height > 0) { "The crop lies outside the picture (${p.width} × ${p.height})" }
    if (!whole) return a
    // Results are pasted on whole pixels, inside the picture.
    val x0 = max(0, a.x.roundToInt())
    val y0 = max(0, a.y.roundToInt())
    val x1 = min(p.width, (a.x + a.width).roundToInt())
    val y1 = min(p.height, (a.y + a.height).roundToInt())
    require(x1 > x0 && y1 > y0) { "The crop is empty" }
    return Area(x0.toDouble(), y0.toDouble(), (x1 - x0).toDouble(), (y1 - y0).toDouble())
  }

  private fun sizeOf(image: RunInput.Image, area: Area, main: Pair<Int, Int>?): Pair<Int, Int> = when (val s = image.size) {
    null -> main ?: fail(Problem.INPUT, "The size of the input \"${image.name}\" is missing: the model takes any")
    is RunInput.Size.Fixed -> s.width to s.height
    is RunInput.Size.Limit -> {
      val k = min(1.0, s.side / max(area.width, area.height))
      fun round(v: Double) = max(s.multiple, Math.floor(v / s.multiple + 0.5).toInt() * s.multiple)
      round(area.width * k) to round(area.height * k)
    }
  }

  /** The same place on another picture of the same scene (its mask), which can have another size. */
  private fun Area.on(from: Picture, to: Picture): Area {
    if (from === to) return this
    val kx = to.width.toDouble() / from.width
    val ky = to.height.toDouble() / from.height
    return Area(x * kx, y * ky, width * kx, height * ky)
  }

  private fun picture(model: Model, image: RunInput.Image, area: Area, size: Pair<Int, Int>, buffers: HashMap<RunInput, ByteBuffer>): OnnxTensor {
    val (w, h) = size
    val p = image.picture
    val pixels = p.view(image.channels)
    val source = Area(area.x * p.scaleX, area.y * p.scaleY, area.width * p.scaleX, area.height * p.scaleY)
    val scaled = if (image.contain) {
      val (cw, ch) = contained(area, w, h)
      pad(pixels.resized(cw, ch, workers, source), w, h, image.pad)
    } else {
      pixels.resized(w, h, workers, source)
    }
    val format = ImageFormat(image.channels, image.nhwc, image.type ?: model.input(image.name).type, image.values)
    val bytes = format.bytes(w, h)
    val buffer = buffers[image]?.takeIf { it.capacity() == bytes } ?: byteBuffer(bytes).also { buffers[image] = it }
    format.fill(scaled, buffer, workers)
    return OnnxTensor.createTensor(environment, buffer.window(0, bytes), format.dims(w, h), format.type)
  }

  private fun pad(image: ArrayPixels, w: Int, h: Int, value: Int): ArrayPixels {
    if (image.width == w && image.height == h) return image
    val out = IntArray(w * h)
    java.util.Arrays.fill(out, (0xff shl 24) or value * 0x010101)
    for (y in 0 until image.height) System.arraycopy(image.data, y * image.width, out, y * w, image.width)
    return ArrayPixels(w, h, out)
  }

  private fun view(image: RunInput.Image, area: Area, main: Pair<Int, Int>, tiles: TileSpec?): View {
    val (w, h) = sizeOf(image, area, main)
    val (sx, sy) = when {
      tiles != null -> 1 / tiles.zoom to 1 / tiles.zoom
      image.contain -> contained(area, w, h).let { (cw, ch) -> area.width / cw to area.height / ch }
      else -> area.width / w to area.height / h
    }
    return View(image.name, image.picture.width, image.picture.height, area.x, area.y, sx, sy)
  }

  /** Collects one output over all pieces and turns it into what was asked for. */
  private abstract inner class Finisher : AutoCloseable {
    /** Whether the piece at this place of the input is needed at all. */
    open fun wants(x: Int, y: Int, w: Int, h: Int): Boolean = true
    abstract fun take(tensor: OnnxTensor, piece: Piece)
    abstract fun finish(): Result
    override fun close() {}
  }

  private fun finisher(o: RunOutput, main: RunInput.Image?, area: Area?, vw: Int, vh: Int, tw: Int, th: Int): Finisher = when (o) {
    is RunOutput.Raw -> object : Finisher() {
      private var result: Result? = null
      override fun take(tensor: OnnxTensor, piece: Piece) {
        val dims = tensor.info.shape
        val (type, data) = Tensors.bytes(tensor)
        val file = if (o.toFile) files.save(data) else null
        result = Result.Raw(type, dims, if (file == null) data else null, file)
      }
      override fun finish() = result!!
    }

    is RunOutput.Map -> object : Assembler(o.view, vw, vh, tw, th) {
      override fun canvas(width: Int, height: Int): Canvas = ArrayCanvas(width, height)
      override fun picture(raster: Raster) = raster.map(workers)
      override fun finish(): Result {
        val all = result()
        val w = o.width ?: all.width
        val h = o.height ?: all.height
        val grey = all.resized(w, h, workers).data
        val data = ByteArray(w * h) { grey[it].toByte() }
        val file = if (o.toFile) files.save(data) else null
        return Result.Map(w, h, if (file == null) data else null, file)
      }
    }

    is RunOutput.Image -> object : Assembler(o.view, vw, vh, tw, th) {
      private val bitmaps = ArrayList<Bitmap>()
      private val mask: Mask? = o.paste?.mask?.let { maskOf(it, o.paste.channels, o.paste.feather, area!!, main!!.picture) }

      override fun canvas(width: Int, height: Int): Canvas = BitmapPixels(Pictures.blank(width, height).also { bitmaps += it })
      override fun picture(raster: Raster) = raster.picture(o.bgr, workers)
      override fun wants(x: Int, y: Int, w: Int, h: Int): Boolean {
        val m = mask ?: return true
        val kx = m.width.toDouble() / vw
        val ky = m.height.toDouble() / vh
        return m.touches((x * kx).toInt(), (y * ky).toInt(), Math.ceil(w * kx).toInt() + 1, Math.ceil(h * ky).toInt() + 1)
      }

      override fun finish(): Result {
        val out: Bitmap = if (o.paste != null) {
          val picture = main!!.picture
          val base = Pictures.blank(picture.pixels.width, picture.pixels.height).also { bitmaps += it }
          copy(picture.pixels, BitmapPixels(base))
          if (!nothing) paste(result(), BitmapPixels(base), area!!, picture, mask)
          base
        } else {
          val all = result()
          val w = o.width ?: all.width
          val h = o.height ?: all.height
          if (w == all.width && h == all.height) bitmaps.last() else Pictures.blank(w, h).also {
            bitmaps += it
            val scaled = all.resized(w, h, workers)
            it.setPixels(scaled.data, 0, w, 0, 0, w, h)
          }
        }
        return Result.Image(out.width, out.height, files.save(out, o.png, o.quality))
      }

      override fun close() = bitmaps.forEach { it.recycle() }
    }
  }

  /** Puts the pieces of an output together; padding is cut off. */
  private abstract inner class Assembler(private val view: RunOutput.View, private val vw: Int, private val vh: Int, private val tw: Int, private val th: Int) : Finisher() {
    private var all: Canvas? = null
    val nothing: Boolean get() = all == null

    abstract fun canvas(width: Int, height: Int): Canvas
    abstract fun picture(raster: Raster): ArrayPixels

    override fun take(tensor: OnnxTensor, piece: Piece) {
      val raster = Raster(tensor, view.nhwc, view.low, view.high, view.sigmoid)
      if (view.stretch) raster.stretch()
      // Output pixels per input pixel. Without a picture as input the output is simply complete.
      val kx = if (tw == 0) 1.0 else raster.width.toDouble() / tw
      val ky = if (th == 0) 1.0 else raster.height.toDouble() / th
      val canvas = all ?: (if (tw == 0) canvas(raster.width, raster.height) else canvas(max(1, (vw * kx).roundToInt()), max(1, (vh * ky).roundToInt()))).also { all = it }
      Tiles.blend(
        canvas,
        picture(raster),
        (piece.x * kx).roundToInt(),
        (piece.y * ky).roundToInt(),
        Tiles.ramp(raster.width, (piece.left * kx).roundToInt()),
        Tiles.ramp(raster.height, (piece.above * ky).roundToInt()),
        (piece.right * kx).roundToInt().let { Tiles.ramp(it, it) },
      )
    }

    fun result(): Pixels = all ?: fail(Problem.RUN, "The network gave no result")
  }

  private fun maskOf(mask: Picture, channels: Channels, feather: Int, area: Area, picture: Picture): Mask {
    // In decoded pixels of the picture, where the result is pasted.
    val w = max(1, (area.width * picture.scaleX).roundToInt())
    val h = max(1, (area.height * picture.scaleY).roundToInt())
    val a = area.on(picture, mask)
    val source = Area(a.x * mask.scaleX, a.y * mask.scaleY, a.width * mask.scaleX, a.height * mask.scaleY)
    val grey = mask.view(channels).resized(w, h, workers, source).data
    val bytes = if (channels == Channels.ALPHA) ByteArray(w * h) { grey[it].toByte() } else ByteArray(w * h) { luma(grey[it]).toByte() }
    return Mask(w, h, bytes).feathered(feather)
  }

  private fun copy(from: Pixels, to: Canvas) {
    val rows = 64
    val buffer = IntArray(from.width * rows)
    for (y in 0 until from.height step rows) {
      val n = min(rows, from.height - y)
      from.read(0, y, from.width, n, buffer, 0, from.width)
      to.write(0, y, from.width, n, buffer, 0, from.width)
    }
  }

  private fun paste(result: Pixels, onto: Canvas, area: Area, picture: Picture, mask: Mask?) {
    val x = (area.x * picture.scaleX).roundToInt()
    val y = (area.y * picture.scaleY).roundToInt()
    val w = min(mask?.width ?: max(1, (area.width * picture.scaleX).roundToInt()), onto.width - x)
    val h = min(mask?.height ?: max(1, (area.height * picture.scaleY).roundToInt()), onto.height - y)
    val scaled = result.resized(mask?.width ?: w, mask?.height ?: h, workers)
    if (mask == null) {
      onto.write(x, y, w, h, scaled.data, 0, scaled.width)
      return
    }
    val row = IntArray(w)
    for (r in 0 until h) {
      onto.read(x, y + r, w, 1, row, 0, w)
      val o = r * mask.width
      for (c in 0 until w) row[c] = mix(row[c], scaled.data[o + c], (mask.data[o + c].toInt() and 255) / 255f)
      onto.write(x, y + r, w, 1, row, 0, w)
    }
  }
}
