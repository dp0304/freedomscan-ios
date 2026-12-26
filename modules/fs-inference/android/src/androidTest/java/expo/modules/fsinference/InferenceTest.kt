package expo.modules.fsinference

import ai.onnxruntime.OnnxJavaType
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Collections
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The module as the app uses it, only without Expo: real pictures, files and threads. The networks
 * have known answers (scripts/test-models.py); the last tests use those that come with the app.
 */
@RunWith(AndroidJUnit4::class)
class InferenceTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val folder = File(context.cacheDir, "inference-test").apply {
    deleteRecursively()
    mkdirs()
  }
  private val progress = Collections.synchronizedList(ArrayList<Double>())
  private val opened = ArrayList<Inference>()
  private val inference = open()
  private var lastJob = 0

  private fun open(smallPhone: Boolean = false) = Inference(File(folder, "results"), { context.assets.model(it) }, smallPhone) { _, done -> progress += done }.also { opened += it }

  @After
  fun close() {
    opened.forEach { it.close() }
    folder.deleteRecursively()
  }

  // --- Calls -------------------------------------------------------------------------------------

  private class Call<T> {
    private val future = CompletableFuture<Result<T>>()
    val done: (Result<T>) -> Unit = { future.complete(it) }
    fun result(): Result<T> = future.get(60, TimeUnit.SECONDS)
    fun value(): T = result().getOrThrow()
    fun problem(): Problem? = result().exceptionOrNull()?.let(::problemOf)
  }

  private fun <T> call(start: ((Result<T>) -> Unit) -> Unit): Call<T> = Call<T>().also { start(it.done) }

  private fun load(source: String, id: String = source): Call<Model> = call { inference.load(id, source, null, Provider.CPU, false, it) }

  /** Runs one of the test networks. */
  private fun start(model: String, on: Inference = inference, id: Int = ++lastJob, progress: Boolean = false, spec: (picture: (ImageRef) -> Picture) -> RunSpec): Call<Inference.Ran> {
    call<Model> { on.load(model, "asset:///test/$model.onnx", null, Provider.CPU, false, it) }
    return call { on.run(id, model, progress, { _, picture -> spec(picture) }, it) }
  }

  private fun image(
    picture: Picture,
    width: Int = picture.width,
    height: Int = picture.height,
    name: String = "x",
    size: RunInput.Size? = RunInput.Size.Fixed(width, height),
    area: Area? = null,
    channels: Channels = Channels.RGB,
    nhwc: Boolean = false,
    values: Array<FloatArray> = ImageFormat.values(channels.planes, 1 / 255.0, emptyList(), emptyList(), null),
    contain: Boolean = false,
    pad: Int = 0,
  ) = RunInput.Image(name, picture, area, size, channels, null, nhwc, values, contain, pad)

  private fun view(low: Float? = null, high: Float? = null, sigmoid: Boolean = false, stretch: Boolean = false) = RunOutput.View(null, low, high, sigmoid, stretch)

  private fun png(name: String = "y", view: RunOutput.View = view(), bgr: Boolean = false, paste: RunOutput.Paste? = null) = RunOutput.Image(name, view, bgr, null, null, true, 100, paste)

  private fun Call<Inference.Ran>.picture(): ArrayPixels = pixels((value().results.outputs[0] as Runs.Result.Image).file)

  // --- Pictures ----------------------------------------------------------------------------------

  /** Gradients, a checkerboard with hard edges and a thin line: every mistake in position or colour shows. */
  private fun scene(w: Int = 500, h: Int = 380) = ArrayPixels(w, h, IntArray(w * h) {
    val x = it % w
    val y = it / w
    if (abs(x - y) < 3) Color.WHITE else Color.rgb(x * 255 / w, y * 255 / h, if ((x / 16 + y / 16) % 2 == 0) 40 else 210)
  })

  private val scene = scene()
  private val file by lazy { save(scene, "scene.png") }

  private fun save(p: ArrayPixels, name: String): ImageRef = save(Bitmap.createBitmap(p.data, p.width, p.height, Bitmap.Config.ARGB_8888), name)

  private fun save(b: Bitmap, name: String): ImageRef {
    val file = File(folder, name)
    file.outputStream().use { b.compress(if (name.endsWith("png")) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 100, it) }
    return ImageRef("file://${file.path}", null, 0, 0)
  }

  private fun pixels(file: File): ArrayPixels {
    val b = BitmapFactory.decodeFile(file.path)
    return ArrayPixels(b.width, b.height, IntArray(b.width * b.height).also { b.getPixels(it, 0, b.width, 0, 0, b.width, b.height) })
  }

  private fun scaled(p: Pixels, w: Int, h: Int) = p.resized(w, h, Workers(1) { Thread(it) })

  /** Largest difference of any channel, 0..255. */
  private fun difference(a: ArrayPixels, b: ArrayPixels, where: (x: Int, y: Int) -> Boolean = { _, _ -> true }): Int {
    assertEquals("${a.width} × ${a.height}", "${b.width} × ${b.height}")
    var worst = 0
    for (i in a.data.indices) if (where(i % a.width, i / a.width)) for (s in intArrayOf(16, 8, 0)) worst = max(worst, abs((a.data[i] ushr s and 255) - (b.data[i] ushr s and 255)))
    return worst
  }

  private fun assertSame(name: String, want: ArrayPixels, got: ArrayPixels, tolerance: Int = 0) = difference(want, got).let { assertTrue("$name: up to $it apart", it <= tolerance) }

  private fun brightness(i: Int): Double = scene.data[i].let { (Color.red(it) + Color.green(it) + Color.blue(it)) / 3.0 }

  // --- In and out --------------------------------------------------------------------------------

  @Test
  fun picturesPassThroughUnchanged() {
    assertSame("rgb", scene, start("identity") { p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }.picture())
    assertSame("bgr", scene, start("identity") { p -> RunSpec(listOf(image(p(file), channels = Channels.BGR)), listOf(png(bgr = true)), null) }.picture())
    val swapped = ArrayPixels(500, 380, IntArray(scene.data.size) { i -> scene.data[i].let { Color.rgb(Color.blue(it), Color.green(it), Color.red(it)) } })
    assertSame("bgr in, rgb out", swapped, start("identity") { p -> RunSpec(listOf(image(p(file), channels = Channels.BGR)), listOf(png()), null) }.picture())
    assertSame("rows of bytes", scene, start("identity_nhwc_u8") { p -> RunSpec(listOf(image(p(file), nhwc = true, values = ImageFormat.values(3, 1.0, emptyList(), emptyList(), null))), listOf(png()), null) }.picture())
    assertSame("half floats", scene, start("identity_fp16") { p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }.picture(), 1)
    val bytes = ByteArray(scene.data.size * 4) { i -> (scene.data[i / 4] ushr intArrayOf(16, 8, 0, 24)[i % 4]).toByte() }
    assertSame("pixels from JavaScript", scene, start("identity") { p -> RunSpec(listOf(image(p(ImageRef(null, bytes, 500, 380)))), listOf(png()), null) }.picture())
  }

  @Test
  fun valuesAreNormalisedPerPlane() {
    val values = ImageFormat.values(3, 1 / 255.0, listOf(0.5, 0.4, 0.3), listOf(0.5, 0.6, 0.7), null)
    val raw = start("identity") { p -> RunSpec(listOf(image(p(file), values = values)), listOf(RunOutput.Raw("y", false)), null) }.value().results.outputs[0] as Runs.Result.Raw
    assertEquals(listOf(1L, 3L, 380L, 500L), raw.dims.toList())
    val floats = ByteBuffer.wrap(raw.data!!).order(ByteOrder.nativeOrder()).asFloatBuffer()
    val at = 200 * 500 + 123
    val c = scene.data[at]
    assertEquals((Color.red(c) / 255f - .5f) / .5f, floats.get(at), 1e-6f)
    assertEquals((Color.green(c) / 255f - .4f) / .6f, floats.get(190_000 + at), 1e-6f)
    assertEquals((Color.blue(c) / 255f - .3f) / .7f, floats.get(380_000 + at), 1e-6f)
    val centred = ImageFormat.values(3, 1 / 255.0, listOf(0.5), listOf(0.5), null)
    assertSame("−1..1", scene, start("identity") { p -> RunSpec(listOf(image(p(file), values = centred)), listOf(png(view = view(-1f, 1f))), null) }.picture(), 1)
  }

  @Test
  fun cropsAndPadding() {
    val cut = start("identity") { p -> RunSpec(listOf(image(p(file), 200, 150, area = Area(100.0, 50.0, 200.0, 150.0))), listOf(png()), null) }
    assertSame("crop", ArrayPixels(200, 150, IntArray(30_000).also { scene.read(100, 50, 200, 150, it, 0, 200) }), cut.picture())
    assertEquals(listOf(100.0, 50.0, 1.0, 1.0), cut.value().results.views[0].let { listOf(it.x, it.y, it.scaleX, it.scaleY) })

    val fitted = start("identity") { p -> RunSpec(listOf(image(p(file), 128, 128, contain = true, pad = 114)), listOf(png(), RunOutput.Raw("y", false)), null) }
    assertSame("contained, without the padding", scaled(scene, 128, 97), fitted.picture(), 0)
    val raw = ByteBuffer.wrap((fitted.value().results.outputs[1] as Runs.Result.Raw).data!!).order(ByteOrder.nativeOrder()).asFloatBuffer()
    assertEquals("padding", 114 / 255f, raw.get(127 * 128 + 5), 1e-6f)
    assertEquals(500 / 128.0, fitted.value().results.views[0].scaleX, 1e-9)
    assertEquals(380 / 97.0, fitted.value().results.views[0].scaleY, 1e-9)

    val limited = start("identity") { p -> RunSpec(listOf(image(p(file), size = RunInput.Size.Limit(320, 32))), listOf(RunOutput.Raw("y", false)), null) }
    assertEquals(listOf(1L, 3L, 256L, 320L), (limited.value().results.outputs[0] as Runs.Result.Raw).dims.toList())
  }

  @Test
  fun photosAreTurnedUpright() {
    // Red and green above blue and white, stored in each of the eight ways a camera can write it.
    val w = 96
    val h = 64
    fun upright(x: Int, y: Int) = if (y < h / 2) (if (x < w / 2) Color.RED else Color.GREEN) else (if (x < w / 2) Color.BLUE else Color.WHITE)
    for (orientation in 1..8) {
      val turned = orientation >= 5
      val stored = ArrayPixels(if (turned) h else w, if (turned) w else h, IntArray(w * h) { i ->
        val x = i % (if (turned) h else w)
        val y = i / (if (turned) h else w)
        when (orientation) {
          1 -> upright(x, y)
          2 -> upright(w - 1 - x, y)
          3 -> upright(w - 1 - x, h - 1 - y)
          4 -> upright(x, h - 1 - y)
          5 -> upright(y, x)
          6 -> upright(w - 1 - y, x)
          7 -> upright(w - 1 - y, h - 1 - x)
          else -> upright(y, h - 1 - x)
        }
      })
      val ref = save(stored, "turned$orientation.jpg")
      ExifInterface(ref.uri!!.removePrefix("file://")).apply { setAttribute(ExifInterface.TAG_ORIENTATION, "$orientation") }.saveAttributes()
      val got = start("identity") { p -> RunSpec(listOf(image(p(ref))), listOf(png()), null) }.picture()
      assertEquals("orientation $orientation", "$w × $h", "${got.width} × ${got.height}")
      for ((x, y) in listOf(24 to 16, 72 to 16, 24 to 48, 72 to 48)) {
        val a = got.data[y * w + x]
        val b = upright(x, y)
        val off = maxOf(abs(Color.red(a) - Color.red(b)), abs(Color.green(a) - Color.green(b)), abs(Color.blue(a) - Color.blue(b)))
        assertTrue("orientation $orientation at $x, $y: ${Integer.toHexString(a)}", off < 12)
      }
    }
  }

  @Test
  fun largePhotosAreDecodedSmallerButKeepTheirCoordinates() {
    val phone = open(smallPhone = true) // 12 megapixels at most
    val photo = Bitmap.createBitmap(4400, 3000, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
    android.graphics.Canvas(photo).drawRect(3000f, 2000f, 3400f, 2400f, Paint().apply { color = Color.RED })
    val ref = save(photo, "large.jpg")
    photo.recycle()
    val run = start("identity", phone) { p -> RunSpec(listOf(image(p(ref), 40, 40, area = Area(3000.0, 2000.0, 400.0, 400.0))), listOf(png()), null) }
    val c = run.picture().data[20 * 40 + 20]
    assertTrue(Integer.toHexString(c), Color.red(c) > 240 && Color.green(c) < 15)
    assertEquals(4400, run.value().results.views[0].width)
    val whole = start("identity", phone) { p -> RunSpec(listOf(image(p(ref), 44, 30)), listOf(png(paste = RunOutput.Paste(null, Channels.GRAY, 0))), null) }.value().results.outputs[0] as Runs.Result.Image
    assertEquals("2200 × 1500", "${whole.width} × ${whole.height}")
  }

  @Test
  fun transparentPicturesLieOnWhitePaper() {
    val drawn = Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).apply { setPixel(5, 5, Color.RED); setPixel(6, 5, Color.argb(128, 0, 0, 0)) }
    val got = start("identity") { p -> RunSpec(listOf(image(p(save(drawn, "drawn.png")))), listOf(png()), null) }.picture()
    assertEquals(Color.WHITE, got.data[0])
    assertEquals(Color.RED, got.data[5 * 40 + 5])
    assertEquals(127, Color.red(got.data[5 * 40 + 6]))
  }

  @Test
  fun jpegAtAnotherSize() {
    val out = start("identity") { p -> RunSpec(listOf(image(p(file))), listOf(RunOutput.Image("y", view(), false, 250, 190, false, 95, null)), null) }.value().results.outputs[0] as Runs.Result.Image
    assertTrue(out.file.name.endsWith(".jpg"))
    val want = scaled(scene, 250, 190)
    val got = pixels(out.file)
    val green = want.data.indices.sumOf { abs(Color.green(want.data[it]) - Color.green(got.data[it])) } / want.data.size.toDouble()
    assertTrue("green is $green apart on average", green < 4)
  }

  // --- Tiles -------------------------------------------------------------------------------------

  @Test
  fun tilesGiveTheSameAsOneRun() {
    val large = start("up2") { p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }.picture()
    assertEquals("1000 × 760", "${large.width} × ${large.height}")
    progress.clear()
    val tiles = start("up2", progress = true) { p -> RunSpec(listOf(image(p(file), 128, 128)), listOf(png()), TileSpec(16, 1.0)) }.picture()
    assertSame("twice the size", large, tiles, 1)
    assertTrue("$progress", progress.last() == 1.0 && progress.zipWithNext().all { (a, b) -> a < b })

    val half = start("identity") { p -> RunSpec(listOf(image(p(file), 128, 128)), listOf(png()), TileSpec(16, 0.5)) }.picture()
    assertSame("at half the size", scaled(scene, 250, 190), half, 1)
    val small = scene(100, 80)
    assertSame("a picture smaller than a tile", small, start("identity") { p -> RunSpec(listOf(image(p(save(small, "small.png")), 128, 128)), listOf(png()), TileSpec(16, 1.0)) }.picture())
  }

  @Test
  fun tilesHaveNoSeams() {
    // The network blurs; this is the same over the whole picture, black around it.
    fun box(p: DoubleArray) = DoubleArray(p.size) { i ->
      var sum = 0.0
      for (y in i / 500 - 4..i / 500 + 4) for (x in i % 500 - 4..i % 500 + 4) if (x in 0 until 500 && y in 0 until 380) sum += p[y * 500 + x]
      sum / 81
    }
    val (r, g, b) = listOf(16, 8, 0).map { s -> box(box(DoubleArray(scene.data.size) { (scene.data[it] ushr s and 255).toDouble() })) }
    val want = ArrayPixels(500, 380, IntArray(scene.data.size) { Color.rgb(toByte(r[it]), toByte(g[it]), toByte(b[it])) })
    fun blur(overlap: Int) = start("blur") { p -> RunSpec(listOf(image(p(file), 128, 128)), listOf(png()), TileSpec(overlap, 1.0)) }.picture()
    assertSame("32 px shared", want, blur(32), 1)
    assertTrue("without overlap there must be seams, or this test sees nothing", difference(want, blur(0)) > 20)
  }

  // --- Masks -------------------------------------------------------------------------------------

  private fun fill(name: String, mask: ImageRef, channels: Channels = Channels.GRAY, feather: Int = 4, size: Pair<Int, Int> = 500 to 380, tiles: TileSpec? = null, area: Area? = null) {
    fun distance(x: Int, y: Int) = Math.hypot(x - 260.0, y - 170.0) // from the middle of the hole, which has a radius of 70
    val hard = ImageFormat.values(1, 1 / 255.0, emptyList(), emptyList(), 128)
    val got = start("fill") { p ->
      val m = p(mask)
      val maskArea = area?.takeIf { tiles == null }?.let { Area(it.x * m.width / 500, it.y * m.height / 380, it.width * m.width / 500, it.height * m.height / 380) }
      RunSpec(listOf(image(p(file), size.first, size.second, "image", area = area), image(m, name = "mask", size = null, area = maskArea, channels = channels, values = hard)), listOf(png(paste = RunOutput.Paste(m, channels, feather))), tiles)
    }.picture()
    assertEquals("$name: outside", 0, difference(scene, got) { x, y -> distance(x, y) > 90 })
    val orange = ArrayPixels(500, 380, IntArray(scene.data.size) { Color.rgb(255, 128, 0) })
    assertTrue("$name: inside", difference(orange, got) { x, y -> distance(x, y) < 64 } <= 1)
  }

  @Test
  fun holesAreFilledAndNothingElseChanges() {
    val hole = { i: Int -> Math.hypot(i % 500 - 260.0, i / 500 - 170.0) < 70 }
    val grey = save(ArrayPixels(500, 380, IntArray(scene.data.size) { if (hole(it)) Color.WHITE else Color.BLACK }), "mask.png")
    val drawn = Bitmap.createBitmap(250, 190, Bitmap.Config.ARGB_8888)
    android.graphics.Canvas(drawn).drawCircle(130f, 85f, 35f, Paint().apply { color = Color.RED })
    fill("hard edge", grey, feather = 0)
    fill("soft edge", grey, feather = 6)
    fill("drawn on a transparent canvas of half the size", save(drawn, "drawn.png"), Channels.ALPHA)
    fill("tiles", grey, size = 128 to 128, tiles = TileSpec(32, 1.0))
    fill("only the part around the hole", grey, size = 160 to 160, area = Area(160.0, 70.0, 200.0, 200.0))
    fill("a network of half the size", grey, size = 256 to 192)
    fill("mask as bytes", ImageRef(null, ByteArray(scene.data.size) { if (hole(it)) -1 else 0 }, 500, 380))
  }

  @Test
  fun maps() {
    val run = start("maps") { p ->
      RunSpec(listOf(image(p(file))), listOf(RunOutput.Map("p", view(), null, null, false), RunOutput.Map("logits", view(sigmoid = true), null, null, false), RunOutput.Map("wide", view(stretch = true), null, null, false), RunOutput.Map("flat", view(), 250, 190, true)), null)
    }
    val maps = run.value().results.outputs.map { it as Runs.Result.Map }
    fun check(name: String, map: Runs.Result.Map, tolerance: Double, want: (Int) -> Double) = map.data!!.indices.maxOf { abs((map.data!![it].toInt() and 255) - want(it)) }.let { assertTrue("$name: up to $it apart", it <= tolerance) }
    check("probability", maps[0], 0.51) { brightness(it) }
    check("logits", maps[1], 0.76) { brightness(it).coerceIn(0.255, 254.745) } // the network cuts off at 0.001 and 0.999
    val low = scene.data.indices.minOf(::brightness)
    val high = scene.data.indices.maxOf(::brightness)
    check("unknown range", maps[2], 0.51) { (brightness(it) - low) * 255 / (high - low) }
    assertNull(maps[3].data)
    assertEquals("as a file, without a channel axis, resized", 250L * 190, maps[3].file!!.length())
  }

  // --- Tensors -----------------------------------------------------------------------------------

  private val ids = longArrayOf(3, -7, 9007199254740993, 0)

  private fun numbers(vararg outputs: RunOutput, dims: LongArray = longArrayOf(1, 4)): Call<Inference.Ran> {
    val whole = ByteBuffer.allocate(32).order(ByteOrder.nativeOrder()).also { b -> ids.forEach { b.putLong(it) }; b.flip() }
    val gain = ByteBuffer.allocate(4).order(ByteOrder.nativeOrder()).also { it.putFloat(0.5f); it.flip() }
    return start("mixed") { RunSpec(listOf(RunInput.Raw("ids", whole, OnnxJavaType.INT64, dims), RunInput.Raw("gain", gain, OnnxJavaType.FLOAT, longArrayOf(1))), outputs.toList(), null) }
  }

  @Test
  fun tensorsOfEveryType() {
    val names = listOf("twice", "single", "half", "double", "whole", "positive")
    val out = numbers(*names.map { RunOutput.Raw(it, it == "twice") }.toTypedArray()).value().results.outputs.map { it as Runs.Result.Raw }
    fun buffer(i: Int) = ByteBuffer.wrap(out[i].data ?: out[i].file!!.readBytes()).order(ByteOrder.nativeOrder())
    assertEquals("int64, as a file", ids.map { it * 2 }, buffer(0).asLongBuffer().let { b -> List(4) { b.get(it) } })
    assertEquals(listOf(1.5f, -3.5f), buffer(1).asFloatBuffer().let { b -> List(2) { b.get(it) } })
    assertEquals("half floats come back as floats", OnnxJavaType.FLOAT to -3.5f, out[2].type to buffer(2).asFloatBuffer().get(1))
    assertEquals(3.0, buffer(3).asDoubleBuffer().get(0), 0.0)
    assertEquals(-7, buffer(4).asIntBuffer().get(1))
    assertArrayEquals(byteArrayOf(1, 0, 1, 0), out[5].data)
  }

  // --- Mistakes ----------------------------------------------------------------------------------

  @Test
  fun mistakesHaveACode() {
    val junk = File(folder, "junk.jpg").apply { writeBytes(ByteArray(5000) { (it * 7).toByte() }) }
    assertEquals("network without a file", Problem.MODEL, load("file://${folder.path}/none.onnx").problem())
    assertEquals("network that is not in the app", Problem.MODEL, load("asset:///none.onnx").problem())
    assertEquals("damaged network", Problem.MODEL, load("file://${junk.path}").problem())
    assertEquals("network nobody loaded", Problem.MODEL, call<Inference.Ran> { inference.run(++lastJob, "nothing", false, { _, _ -> RunSpec(emptyList(), emptyList(), null) }, it) }.problem())

    fun identity(outputs: List<RunOutput> = listOf(png()), tiles: TileSpec? = null, input: ((ImageRef) -> Picture) -> RunInput) = start("identity") { p -> RunSpec(listOf(input(p)), outputs, tiles) }.problem()
    assertEquals("picture without a file", Problem.IMAGE, identity { p -> image(p(ImageRef("file:///none.png", null, 0, 0))) })
    assertEquals("damaged picture", Problem.IMAGE, identity { p -> image(p(ImageRef("file://${junk.path}", null, 0, 0))) })
    assertEquals("picture from the internet", Problem.INPUT, identity { p -> image(p(ImageRef("https://example.org/a.png", null, 0, 0))) })
    assertEquals("pixels that do not fill the picture", Problem.INPUT, identity { p -> image(p(ImageRef(null, ByteArray(10), 5, 5))) })
    assertEquals("unknown input", Problem.INPUT, identity { p -> image(p(file), name = "z") })
    assertEquals("unknown output", Problem.INPUT, identity(listOf(png("z"))) { p -> image(p(file)) })
    assertEquals("no size", Problem.INPUT, identity { p -> image(p(file), size = null) })
    assertEquals("crop outside", Problem.INPUT, identity { p -> image(p(file), area = Area(600.0, 0.0, 10.0, 10.0)) })
    assertEquals("tiles with raw output", Problem.INPUT, identity(listOf(RunOutput.Raw("y", false)), TileSpec(8, 1.0)) { p -> image(p(file), 64, 64) })
    assertEquals("tiles that share everything", Problem.INPUT, identity(tiles = TileSpec(64, 1.0)) { p -> image(p(file), 64, 64) })

    assertEquals("forgotten input", Problem.RUN, start("fill") { p -> RunSpec(listOf(image(p(file), name = "image")), listOf(png()), null) }.problem())
    assertEquals("size the network does not take", Problem.RUN, start("blur") { p -> RunSpec(listOf(image(p(file), 100, 100)), listOf(png()), null) }.problem())
    assertEquals("too few bytes", Problem.INPUT, numbers(RunOutput.Raw("twice", false), dims = longArrayOf(1, 5)).problem())
    assertEquals("numbers as a picture", Problem.INPUT, numbers(png("twice")).problem())
    assertSame("and everything still works", scene, start("identity") { p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }.picture())
  }

  // --- Jobs and memory ---------------------------------------------------------------------------

  private fun slow(id: Int = ++lastJob) = start("slow", id = id) { p -> RunSpec(listOf(image(p(file))), listOf(RunOutput.Raw("y", false)), null) }

  @Test
  fun jobsCanBeCancelled() {
    val whole = slow().value().times.run
    val running = ++lastJob
    val call = slow(running)
    Thread.sleep(300)
    inference.cancel(running)
    val start = System.nanoTime()
    assertEquals("while it runs", Problem.CANCELLED, call.problem())
    val ms = (System.nanoTime() - start) / 1e6
    assertTrue("a run of $whole ms went on for $ms ms", ms < whole / 4)

    val first = ++lastJob
    val second = ++lastJob
    val calls = listOf(slow(first), slow(second))
    inference.cancel(second)
    inference.cancel(first)
    assertEquals("while it waits", listOf(Problem.CANCELLED, Problem.CANCELLED), calls.map { it.problem() })

    val early = ++lastJob
    inference.cancel(early)
    assertEquals("before it arrives", Problem.CANCELLED, slow(early).problem())
    inference.cancel(early)
    assertSame("afterwards", scene, start("identity") { p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }.picture())
  }

  private fun status() = call<Inference.Status> { inference.status(it) }.value()

  @Test
  fun memoryIsGivenBack() {
    start("identity") { p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }.value()
    assertEquals(setOf("identity") to 1, status().let { it.models.keys to it.pictures })
    inference.trim()
    assertEquals(emptySet<String>() to 0, status().let { it.models.keys to it.pictures })
    val again = call<Inference.Ran> { inference.run(++lastJob, "identity", false, { _, p -> RunSpec(listOf(image(p(file))), listOf(png()), null) }, it) }
    assertSame("it comes back by itself", scene, again.picture())
    assertTrue(again.value().times.model > 0)
    call<Unit> { inference.release("identity", it) }.value()
    assertEquals(Problem.MODEL, call<Inference.Ran> { inference.run(++lastJob, "identity", false, { _, _ -> error("not reached") }, it) }.problem())
  }

  @Test
  fun aJobKeepsAllItsPictures() {
    // Two are kept between jobs, but a job may need more at once.
    val files = (1..4).map { save(scene(300 + it, 200), "many$it.png") }
    val got = start("identity") { p -> files.map { p(it) }.let { all -> RunSpec(listOf(image(all[0])), listOf(png()), null) } }.picture()
    assertSame("the first of four", scene(301, 200), got)
    assertEquals(2, status().pictures)
  }

  @Test
  fun closingEndsEveryJob() {
    val calls = (1..3).map { slow() }
    inference.close()
    assertTrue(calls.all { it.result().isFailure })
    assertEquals("later calls", Problem.CANCELLED, slow().problem())
  }

  // --- The networks of the app -------------------------------------------------------------------

  @Test
  fun readsText() {
    val page = Bitmap.createBitmap(1000, 400, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 72f }
    // Text, where it starts, and what the recogniser calls it: positions in packages/ocr/src/dictionary.ts.
    val lines = listOf(
      Triple("Freedom 2026", 80f to 130f, listOf(48, 86, 73, 73, 72, 83, 81, 18709, 35, 33, 35, 39)),
      Triple("自由掃描", 420f to 300f, listOf(11784, 9381, 6137, 6194)),
    )
    val boxes = lines.map { (text, at, _) ->
      android.graphics.Canvas(page).drawText(text, at.first, at.second, paint)
      Rect().also { paint.getTextBounds(text, 0, text.length, it); it.offset(at.first.toInt(), at.second.toInt()); it.inset(-10, -10) }
    }
    val file = save(page, "text.png")

    val found = call<Inference.Detected> { inference.detect(++lastJob, "ppocrv6-det", file, 1280, false, it) }.value()
    assertEquals("992 × 416 for 1000 × 400", "${found.map.width} × ${found.map.height} for ${found.width} × ${found.height}")
    fun probability(x: Int, y: Int) = found.map.data[y * found.map.height / 400 * found.map.width + x * found.map.width / 1000].toInt() and 255
    for (box in boxes) assertTrue("nothing found at $box", probability(box.centerX(), box.centerY()) > 128)
    for ((x, y) in listOf(20 to 20, 800 to 60, 100 to 300, 980 to 380)) assertTrue("text at $x, $y", probability(x, y) < 10)

    val quads = boxes.flatMap { listOf(it.left, it.top, it.right, it.top, it.right, it.bottom, it.left, it.bottom) }.map { it.toDouble() }.toDoubleArray()
    val read = call<Inference.Recognized> { inference.recognize(++lastJob, "ppocrv6-rec", file, quads, 0.0, 0.0, null, true, it) }.value()
    fun text(l: Ocr.Line) = l.ids.filterIndexed { i, id -> i == 0 || id != l.ids[i - 1] || l.at[i] != l.at[i - 1] + 1 } // CTC repeats a character over several steps
    assertEquals(lines.map { it.third }, read.lines.map(::text))
    assertTrue(read.lines.all { l -> l.probs.average() > 0.9 && l.at.last() < l.steps })
    assertEquals(1.0, progress.last(), 0.0)

    // The same lines on a page that JavaScript knows at twice the size.
    val scaled = call<Inference.Recognized> { inference.recognize(++lastJob, "ppocrv6-rec", file, DoubleArray(quads.size) { quads[it] * 2 }, 2000.0, 800.0, 1, false, it) }.value()
    assertEquals(read.lines.map { it.ids.toList() }, scaled.lines.map { it.ids.toList() })
    assertFalse(scaled.lines.isEmpty())
  }
}
