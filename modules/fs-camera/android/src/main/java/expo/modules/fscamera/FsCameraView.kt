package expo.modules.fscamera

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Matrix
import android.graphics.RectF
import android.media.AudioManager
import android.media.MediaActionSound
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import android.util.Size
import android.view.Choreographer
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.OrientationEventListener
import android.view.ScaleGestureDetector
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * The scanning camera on screen. From back to front: the preview, a frozen frame (while a photo is
 * taken or the camera is off), the outline, and whatever React puts inside.
 *
 * It decides when the camera runs (`active`, on screen, app in front, permission), carries the
 * finder's results from the analysis thread to the drawing and to JavaScript, and takes the photos.
 */
@SuppressLint("ViewConstructor")
class FsCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext), CameraSession.Events, LifecycleEventObserver {
  override val shouldUseAndroidLayout = true

  // Events: names and payloads are those of scan-camera.tsx.
  private val onCameraReady by EventDispatcher<Map<String, Any?>>()
  private val onMountError by EventDispatcher<Map<String, Any?>>()
  private val onQuad by EventDispatcher<Map<String, Any?>>()
  private val onAutoCapture by EventDispatcher<Map<String, Any?>>()
  private val onBarcodes by EventDispatcher<Map<String, Any?>>()
  private val onZoom by EventDispatcher<Map<String, Any?>>()
  private val onPreviewLayout by EventDispatcher<Map<String, Any?>>()

  private val frameExecutor = Executors.newSingleThreadExecutor { Thread(it, "fs-camera-frames").apply { priority = Thread.MAX_PRIORITY - 2 } }
  private val photoExecutor = Executors.newSingleThreadExecutor { Thread(it, "fs-camera-photos") }

  private val finder = LiveFinder()
  private val signals: CameraSignals = CameraSignals(onLightChanged = { post { session.applyLight() } })
  private val codes: CodeWatcher = CodeWatcher { seen -> post { tellCodes(seen) } }
  private val analyzer: FrameAnalyzer = FrameAnalyzer(finder, signals, codes) { seen -> post { onDetection(seen) } }
  private val clock = PictureClock()
  private val history = QuadHistory()

  private val preview = PreviewView(context).apply {
    // A texture, not a surface: the outline can then be drawn in step with the picture, the picture
    // can be frozen, and rounded corners and transitions of the app work.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
    setBackgroundColor(android.graphics.Color.BLACK)
  }
  private val frozen = FrozenFrame(context)
  private val outline = OutlineView(context, finder, clock)
  private val stage = FrameLayout(context)

  /** React's children. React lays them out itself. */
  internal val content = object : FrameLayout(context) {
    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit
  }

  private val session: CameraSession = CameraSession(context, preview, analyzer, signals, frameExecutor, this)

  // Props ---------------------------------------------------------------------------------------

  internal var active = true
  internal var facing = CameraSelector.LENS_FACING_BACK
  internal var wide = false
  internal var bestQuality = false
  internal var detect = Detect.PAGE
  internal var autoCapture = false
  internal var guide = 0f
  internal var animateShutter = true
  internal var pinchToZoom = true
  internal var tapToFocus = true
  internal var barcodes: List<String> = emptyList()
  internal var flash = "off"
  internal var accent = OutlineView.DEFAULT_ACCENT

  /** The `zoom` prop. A new value moves the camera. */
  internal var zoom = 0f

  private var appliedZoom = 0f

  /** Where the zoom is, 0..1: the prop, or what pinching made of it. Kept when the camera restarts. */
  private var zoomed = 0f

  /** Positions told to JavaScript a moment ago, and when. */
  private val toldZooms = ArrayDeque<Pair<Float, Long>>()
  private var appliedFinder: List<Any>? = null

  // State ---------------------------------------------------------------------------------------

  private var released = false
  private var attached = false
  private var lifecycle: Lifecycle? = null
  private var started = false
  private var running = false
  private var ready = false
  private var photosUnderway = 0
  private var stopping = false
  private var toldPermission = false
  private var place: Matrix? = null
  private var toSensor: Matrix? = null
  private var toldArea = RectF()
  private var toldQuad: Told? = null
  private var toldAt = 0L
  private var ticking = false
  private var sound: MediaActionSound? = null

  init {
    setWillNotDraw(true)
    clipChildren = true
    val fill = { FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT) }
    stage.addView(preview, fill())
    stage.addView(frozen, fill())
    stage.addView(outline, fill())
    stage.addView(content, fill())
    addView(stage, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    // React Native ignores layout requests from inside: when PreviewView puts its texture in, it has
    // to be measured by hand, or it keeps the size 0.
    preview.setOnHierarchyChangeListener(object : OnHierarchyChangeListener {
      override fun onChildViewAdded(parent: View?, child: View?) {
        layoutPreview()
        post { layoutPreview() }
        // (PreviewView adds a view for its screen flash too, behind the texture's back)
        if (child is TextureView) clock.attach(child)
      }

      override fun onChildViewRemoved(parent: View?, child: View?) {
        if (child is TextureView) clock.attach(null)
      }
    })
    preview.setFrameUpdateListener(Runnable::run) {
      clock.onPicture()
      onPicture()
    }
  }

  private fun layoutPreview() {
    if (width == 0 || height == 0) return
    stage.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
    stage.layout(0, 0, width, height)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
    stage.measure(MeasureSpec.makeMeasureSpec(measuredWidth, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(measuredHeight, MeasureSpec.EXACTLY))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    stage.layout(0, 0, r - l, b - t)
    if (changed) post { updatePlace() }
  }

  // Running and stopping ------------------------------------------------------------------------

  /** After React has set a batch of props. */
  internal fun onPropsChanged() {
    outline.accent = accent
    session.flash = flash
    analyzer.torch = flash == "torch"
    analyzer.detect = detect != Detect.NONE
    codes.watch(barcodes)
    val options = listOf(detect, guide, autoCapture)
    if (options != appliedFinder) {
      if (appliedFinder?.first() != detect) {
        finder.reset()
        history.clear()
        if (detect == Detect.NONE) showNothing()
      }
      finder.setOptions(detect, guide, 0f, autoCapture)
      appliedFinder = options
    }
    if (zoom != appliedZoom) {
      appliedZoom = zoom
      // A screen that follows `onZoom` sends back what it heard, a little late: during a pinch that
      // would pull the zoom back again and again.
      val now = SystemClock.uptimeMillis()
      if (toldZooms.none { (value, at) -> abs(value - zoom) < 1e-4f && now - at < ECHO_MS }) {
        zoomed = zoom
        session.zoomTo(ratioOf(zoomed))
      }
    }
    update()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attached = true
    follow((appContext.currentActivity as? LifecycleOwner)?.lifecycle)
    orientation.enable()
    update()
  }

  override fun onDetachedFromWindow() {
    attached = false
    orientation.disable()
    update()
    super.onDetachedFromWindow()
  }

  private fun follow(next: Lifecycle?) {
    if (next === lifecycle) return
    lifecycle?.removeObserver(this)
    lifecycle = next
    started = next == null
    next?.addObserver(this)
  }

  override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) {
    started = source.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    // (also on resume: the permission may have been granted in a dialog or in the settings)
    if (event == Lifecycle.Event.ON_START || event == Lifecycle.Event.ON_STOP || event == Lifecycle.Event.ON_RESUME) update()
  }

  /** Starts, changes or stops the camera, whatever the state asks for. */
  private fun update() {
    if (released) return
    val wanted = active && attached && started
    if (!wanted) {
      toldPermission = false
      // A photo that is being taken gets its moment.
      if (running && photosUnderway > 0) {
        if (!stopping) {
          stopping = true
          postDelayed({ if (stopping) stop() }, 2500)
        }
      } else {
        stop()
      }
      return
    }
    stopping = false
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      stop()
      if (!toldPermission) onCameraProblem(CameraProblem.PERMISSION, "The camera permission is missing")
      toldPermission = true
      return
    }
    toldPermission = false
    if (!running) {
      running = true
      ready = false
      finder.reset()
      history.clear()
      clock.restart()
      CameraStats.reset()
    }
    val frames = when {
      barcodes.isNotEmpty() -> CODE_FRAME
      detect != Detect.NONE -> PAGE_FRAME
      else -> null
    }
    session.run(CameraSetup(facing, wide, bestQuality, frames))
  }

  private fun stop() {
    stopping = false
    if (!running) return
    running = false
    ready = false
    // What was seen last stays on screen instead of a black hole.
    if (!frozen.visible) frozen.take(texture(), blinking = false)
    session.run(null)
    codes.forget()
    showNothing()
    outline.unfreeze()
  }

  /** The view is gone for good. */
  internal fun release() {
    if (released) return
    active = false
    stopping = false
    running = false
    released = true
    lifecycle?.removeObserver(this)
    lifecycle = null
    orientation.disable()
    session.close()
    codes.close()
    // The finder may be at work: it is closed behind the last frame.
    frameExecutor.execute { finder.close() }
    frameExecutor.shutdown()
    photoExecutor.shutdown()
    sound?.release()
    sound = null
    frozen.clear()
    clock.attach(null)
  }

  /** Opened: for the first time, with another set-up, or again after an interruption. */
  override fun onCameraOpen() {
    ready = false // (its first picture says so, with what this camera can do)
    session.zoomTo(ratioOf(zoomed))
    updatePlace()
  }

  /** A new preview picture is about to be drawn. */
  private fun onPicture() {
    if (!running || !session.open) return
    if (!ready) {
      ready = true
      frozen.leave()
      val size = session.photoSize
      val zoom = session.zoomRange
      stats(size)
      onCameraReady(
        mapOf(
          "hasFlash" to session.hasFlash,
          "minZoom" to zoom.start.toDouble(),
          "maxZoom" to zoom.endInclusive.toDouble(),
          "photoWidth" to size.width,
          "photoHeight" to size.height,
          "zeroShutterLag" to session.zeroShutterLag
        )
      )
      post { updatePlace() }
    }
  }

  private fun stats(photo: Size) {
    CameraStats.set("photoWidth", photo.width.toDouble())
    CameraStats.set("photoHeight", photo.height.toDouble())
    CameraStats.set("previewWidth", session.previewSize.width.toDouble())
    CameraStats.set("previewHeight", session.previewSize.height.toDouble())
    CameraStats.set("frameWidth", session.frameSize.width.toDouble())
    CameraStats.set("frameHeight", session.frameSize.height.toDouble())
    CameraStats.set("zeroShutterLag", if (session.zeroShutterLag) 1.0 else 0.0)
  }

  override fun onCameraProblem(code: String, message: String) {
    Log.w("FsCamera", "$code: $message")
    ready = false
    showNothing()
    onMountError(mapOf("code" to code, "message" to message))
  }

  // The outline ---------------------------------------------------------------------------------

  /** One result of the finder, on the main thread. */
  private fun onDetection(seen: Detection) {
    // (the last results of a camera that is gone come in behind the error)
    if (!running || released || !session.open || detect == Detect.NONE) return
    history.add(seen)
    clock.onAnalysis(seen.time)
    if (seen.toSensor !== toSensor) {
      toSensor = seen.toSensor
      updatePlace()
    }
    if (place == null) updatePlace()
    outline.ready = seen.hint == Hint.READY
    outline.progress = seen.progress
    if (seen.visible) tick()
    tellQuad(seen)
    if (seen.fire) onAutoCapture(quadEvent(seen, corners(seen), 1f))
  }

  /** How upright fractions of the camera picture lie in this view. */
  private fun updatePlace() {
    val sensorToView = preview.sensorToViewTransform ?: return
    val sensor = toSensor ?: return
    val matrix = chain(sensor, sensorToView)
    if (matrix == place) return
    place = matrix
    outline.place = matrix
    val density = resources.displayMetrics.density
    val area = matrix.unitSquare()
    if (abs(area.left - toldArea.left) + abs(area.top - toldArea.top) + abs(area.right - toldArea.right) + abs(area.bottom - toldArea.bottom) < 1f) return
    toldArea = area
    onPreviewLayout(
      mapOf(
        "x" to (area.left / density).toDouble(),
        "y" to (area.top / density).toDouble(),
        "width" to (area.width() / density).toDouble(),
        "height" to (area.height() / density).toDouble()
      )
    )
  }

  /** Draw at display rate, as long as there is something to draw. */
  private fun tick() {
    if (ticking) return
    ticking = true
    outline.invalidate()
    Choreographer.getInstance().postFrameCallback(frame)
  }

  private val frame = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      clock.onDisplayFrame()
      outline.invalidate()
      if (attached && (outline.busy || toldQuad?.corners != null)) Choreographer.getInstance().postFrameCallback(this) else ticking = false
    }
  }

  private fun corners(seen: Detection): FloatArray? {
    val place = place
    if (!seen.visible || place == null || width == 0 || height == 0) return null
    return FloatArray(8) { seen.corners[it] }.also {
      place.mapPoints(it)
      for (i in 0 until 4) {
        it[2 * i] /= width.toFloat()
        it[2 * i + 1] /= height.toFloat()
      }
    }
  }

  /** What JavaScript was told last, to stay quiet while nothing changes. */
  private class Told(val corners: FloatArray?, val confidence: Float, val stability: Float, val progress: Float, val hint: Hint) {
    fun differs(o: Told): Boolean {
      if (hint != o.hint || (corners == null) != (o.corners == null)) return true
      if (abs(progress - o.progress) > 0.02f || (progress == 0f) != (o.progress == 0f)) return true
      if (abs(stability - o.stability) > 0.08f || abs(confidence - o.confidence) > 0.08f) return true
      val a = corners ?: return false
      val b = o.corners ?: return true
      return a.indices.any { abs(a[it] - b[it]) > 0.003f }
    }
  }

  private fun tellQuad(seen: Detection) {
    val now = SystemClock.uptimeMillis()
    if (now - toldAt < QUAD_EVERY_MS) return // (the next frame is here in a moment)
    val view = corners(seen)
    val next = Told(view, seen.confidence, seen.stability, seen.progress, seen.hint)
    if (toldQuad?.differs(next) == false) return
    toldQuad = next
    toldAt = now
    onQuad(quadEvent(seen, view, seen.progress))
  }

  private fun quadEvent(seen: Detection, view: FloatArray?, progress: Float): Map<String, Any?> = mapOf(
    "view" to view?.toList()?.map { it.toDouble() },
    "image" to (if (view != null) seen.corners.map { it.toDouble() } else null),
    "confidence" to (if (view != null) seen.confidence.toDouble() else 0.0),
    "stability" to seen.stability.toDouble(),
    "progress" to progress.toDouble(),
    "hint" to seen.hint.label
  )

  /** The camera stopped or the finder is off: no outline, and JavaScript knows. */
  private fun showNothing() {
    finder.reset()
    outline.ready = false
    outline.progress = 0f
    outline.invalidate()
    val before = toldQuad ?: return
    toldQuad = null
    if (before.corners == null && before.hint == Hint.SEARCHING) return
    onQuad(mapOf("view" to null, "image" to null, "confidence" to 0.0, "stability" to 0.0, "progress" to 0.0, "hint" to Hint.SEARCHING.label))
  }

  private fun tellCodes(seen: List<SeenCode>) {
    if (released) return
    val toView = preview.sensorToViewTransform
    onBarcodes(
      mapOf(
        "codes" to seen.map { code ->
          val corners = code.corners?.takeIf { toView != null && width > 0 && height > 0 }?.copyOf()?.also { c ->
            toView!!.mapPoints(c)
            for (i in 0 until 4) {
              c[2 * i] /= width.toFloat()
              c[2 * i + 1] /= height.toFloat()
            }
          }
          mapOf("type" to code.type, "text" to code.text, "view" to corners?.map { it.toDouble() })
        }
      )
    )
  }

  // Touch ---------------------------------------------------------------------------------------

  private val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
    override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
      parent?.requestDisallowInterceptTouchEvent(true)
      return ready
    }

    override fun onScale(detector: ScaleGestureDetector): Boolean {
      zoomed = zoomOf(session.zoomTo(session.zoomRatio * detector.scaleFactor))
      if (SystemClock.uptimeMillis() - (toldZooms.lastOrNull()?.second ?: 0) >= ZOOM_EVERY_MS) tellZoom()
      return true
    }

    override fun onScaleEnd(detector: ScaleGestureDetector) = tellZoom()
  }).apply { isQuickScaleEnabled = false }

  private fun tellZoom() {
    toldZooms.addLast(zoomed to SystemClock.uptimeMillis())
    if (toldZooms.size > 40) toldZooms.removeFirst()
    onZoom(mapOf("zoom" to zoomed.toDouble(), "ratio" to session.zoomRatio.toDouble()))
  }

  private val tap = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
    override fun onDown(e: MotionEvent) = true

    override fun onSingleTapUp(e: MotionEvent): Boolean {
      focus(e.x, e.y)
      return true
    }
  }).apply { setIsLongpressEnabled(false) }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (!pinchToZoom && !tapToFocus) return super.onTouchEvent(event)
    if (pinchToZoom) pinch.onTouchEvent(event)
    if (tapToFocus && !pinch.isInProgress) tap.onTouchEvent(event)
    return true
  }

  private fun focus(x: Float, y: Float) {
    if (!ready) return
    outline.focusAt(x, y)
    tick()
    session.focusAt(x, y) { outline.focused(it) }
  }

  /** Fractions of the view, from JavaScript. */
  internal fun focusAt(x: Double, y: Double) = focus((x * width).toFloat(), (y * height).toFloat())

  /** Even in how much of the scene is seen (1 / ratio), like expo-camera and CameraX's linear zoom. */
  private fun ratioOf(zoom: Float): Float {
    val widest = 1 / session.zoomRange.start
    val closest = 1 / session.zoomRange.endInclusive
    return 1 / (widest + (closest - widest) * zoom.coerceIn(0f, 1f))
  }

  private fun zoomOf(ratio: Float): Float {
    val widest = 1 / session.zoomRange.start
    val closest = 1 / session.zoomRange.endInclusive
    return if (widest > closest) ((widest - 1 / ratio) / (widest - closest)).coerceIn(0f, 1f) else 0f
  }

  // Photos --------------------------------------------------------------------------------------

  /** Follows how the phone is held. Lying flat over a page it says nothing: the last answer stays. */
  private val orientation = object : OrientationEventListener(context) {
    override fun onOrientationChanged(degrees: Int) {
      if (degrees == ORIENTATION_UNKNOWN) return
      // Only near the four upright positions, so it does not flip on a diagonal.
      val rotation = when (degrees) {
        in 0..30, in 330..359 -> Surface.ROTATION_0
        in 60..120 -> Surface.ROTATION_270
        in 150..210 -> Surface.ROTATION_180
        in 240..300 -> Surface.ROTATION_90
        else -> return
      }
      if (rotation != session.photoRotation) session.photoRotation = rotation
    }
  }

  internal fun takePicture(quality: Double, shutterSound: Boolean, promise: Promise) {
    if (!running || !ready) {
      promise.reject(CodedException("ERR_CAMERA_NOT_READY", "The camera is not running", null))
      return
    }
    val pressed = System.nanoTime()
    val shownAt = clock.time()
    val rotation = session.photoRotation
    val folder = File(context.cacheDir, "scan-camera").apply { mkdirs() }
    val file = File(folder, "${UUID.randomUUID()}.jpg")
    var animated = false
    val done = {
      photosUnderway--
      if (animated && !released) postDelayed({ thaw() }, (FREEZE_MS - (System.nanoTime() - pressed) / 1_000_000).coerceAtLeast(0))
      if (stopping && photosUnderway == 0) stop()
    }
    photosUnderway++
    // The page just photographed must not start the next countdown.
    finder.shotTaken()
    var startedAt = 0.0
    var startedMs = 0.0
    try {
      session.takePicture(file, object : ImageCapture.OnImageSavedCallback {
        override fun onCaptureStarted() {
          startedMs = (System.nanoTime() - pressed) / 1e6
          startedAt = clock.time()
        }

        override fun onImageSaved(output: ImageCapture.OutputFileResults) {
          val savedMs = (System.nanoTime() - pressed) / 1e6
          val exposed = session.photoSignals.exposure
          val quad = history.at(if (exposed > 0) exposed else if (startedAt > 0) startedAt else shownAt)
          val sensor = session.sensor(rotation)
          done()
          CameraStats.set("shutterStartMs", startedMs)
          CameraStats.set("shutterFileMs", savedMs)
          if (exposed > 0) CameraStats.set("shutterLagMs", (exposed - shownAt) * 1000)
          photoExecutor.execute {
            try {
              val photo = finishPhoto(file, quality.toFloat())
              val corners = quad?.let {
                val map = if (sensor != null) {
                  chain(it.toSensor, sensorToPhoto(sensor.first.width().toFloat(), sensor.first.height().toFloat(), photo.width, photo.height, sensor.second))
                } else {
                  Matrix().apply { setScale(photo.width.toFloat(), photo.height.toFloat()) }
                }
                map.mapOutline(it.corners)
              }
              promise.resolve(
                mapOf(
                  "uri" to Uri.fromFile(photo.file).toString(),
                  "width" to photo.width,
                  "height" to photo.height,
                  "quad" to corners?.map { it.toDouble() },
                  "confidence" to (quad?.confidence ?: 0f).toDouble()
                )
              )
            } catch (e: Exception) {
              promise.reject(CodedException("ERR_CAPTURE_FAILED", e.message, e))
            }
          }
        }

        override fun onError(exception: ImageCaptureException) {
          done()
          file.delete()
          promise.reject(CodedException("ERR_CAPTURE_FAILED", exception.message, exception))
        }
      })
    } catch (e: Exception) {
      done()
      promise.reject(CodedException("ERR_CAPTURE_FAILED", e.message, e))
      return
    }
    // The camera is at work by now: reading the shown picture back takes a frame or two.
    if (shutterSound) playShutter()
    animated = animateShutter && frozen.take(texture(), blinking = true)
    if (animated) outline.freeze()
    CameraStats.set("shutterFreezeMs", (System.nanoTime() - pressed) / 1e6)
  }

  /** Back to the live picture after a photo. */
  private fun thaw() {
    if (photosUnderway > 0) return
    outline.unfreeze()
    if (running) frozen.leave()
    tick()
  }

  private fun playShutter() {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val must = runCatching { androidx.camera.core.CameraInfo.mustPlayShutterSound() }.getOrDefault(false)
    if (!must && audio?.ringerMode != AudioManager.RINGER_MODE_NORMAL) return
    val player = sound ?: MediaActionSound().also {
      it.load(MediaActionSound.SHUTTER_CLICK)
      sound = it
    }
    player.play(MediaActionSound.SHUTTER_CLICK)
  }

  private fun texture(): TextureView? = preview.findTexture()

  private fun ViewGroup.findTexture(): TextureView? = (0 until childCount).firstNotNullOfOrNull { getChildAt(it) as? TextureView }

  private companion object {
    val PAGE_FRAME = Size(640, 480)
    /** Barcodes need more detail than outlines. */
    val CODE_FRAME = Size(1280, 960)
    const val QUAD_EVERY_MS = 100L
    const val ZOOM_EVERY_MS = 33L
    /** A `zoom` prop equal to a position told within this time is its echo. */
    const val ECHO_MS = 600L
    /** How long the frozen frame stays at least. */
    const val FREEZE_MS = 220L
  }
}
