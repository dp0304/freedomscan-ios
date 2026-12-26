package expo.modules.fscamera

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.Size
import android.view.Surface
import androidx.annotation.OptIn
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.AspectRatio
import androidx.camera.core.Camera
import androidx.camera.core.CameraInfo
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ExperimentalZeroShutterLag
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.Observer
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

/** What the camera is set up for. Any change means a new set-up, a short interruption. */
internal data class CameraSetup(
  val facing: Int,
  val wide: Boolean,
  val bestQuality: Boolean,
  /** Frames for the finder and the barcode reader; null = nobody needs them. */
  val frames: Size?
)

/** Error codes as JavaScript knows them (`CameraErrorCode` in scan-camera.tsx). */
internal object CameraProblem {
  const val PERMISSION = "permission"
  const val NO_CAMERA = "no_camera"
  const val IN_USE = "in_use"
  const val DISABLED = "disabled"
  const val FAILED = "failed"
}

/**
 * CameraX behind one interface: preview, frames for the finder and photos, bound while [run] has a
 * set-up and released with `run(null)`. It gets over interruptions by itself: another app takes the
 * camera, a set-up the device cannot do, a camera service that restarts. Main thread only.
 */
internal class CameraSession(
  private val context: Context,
  private val preview: PreviewView,
  private val analyzer: ImageAnalysis.Analyzer,
  private val signals: CameraSignals,
  private val frameExecutor: ExecutorService,
  private val events: Events
) {
  interface Events {
    /** The camera is open (again). Its first picture follows. */
    fun onCameraOpen()
    fun onCameraProblem(code: String, message: String)
  }

  /** A lifecycle of its own: the view decides when the camera runs, not the activity alone. */
  private class Owner : LifecycleOwner {
    val registry = LifecycleRegistry(this)
    override val lifecycle: Lifecycle get() = registry
  }

  private class Bound(val setup: CameraSetup, val level: Int, val camera: Camera, val cases: List<UseCase>, val photo: ImageCapture, val frames: ImageAnalysis?)

  private val main = Handler(Looper.getMainLooper())
  private val mainExecutor = ContextCompat.getMainExecutor(context)
  private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
  private val owner = Owner().apply { registry.currentState = Lifecycle.State.CREATED }
  private val stateObserver = Observer<CameraState> { onState(it) }

  private var provider: ProcessCameraProvider? = null
  private var asked = false
  private var closed = false
  private var wanted: CameraSetup? = null
  private var bound: Bound? = null
  private var problem: String? = null
  private var retries = 0
  private var retrying = false
  /** 0 = as wanted; higher = simpler, for devices that cannot do it. */
  private var level = 0

  var open = false
    private set

  val photoSignals = PhotoSignals()

  var flash = "off"
    set(value) {
      field = value
      applyLight()
    }

  /** How far apart the longest zoom may be: beyond this it is only a blurry enlargement. */
  private val most = 8f
  private var ratio = 1f

  // Running and stopping ------------------------------------------------------------------------

  /** Runs the camera with this set-up, or lets go of it (null). */
  fun run(setup: CameraSetup?) {
    if (closed) return
    if (setup != wanted) {
      wanted = setup
      level = 0
      retries = 0
      problem = null
    }
    sync()
  }

  fun close() {
    run(null)
    closed = true
    owner.registry.currentState = Lifecycle.State.DESTROYED
    main.removeCallbacksAndMessages(null)
  }

  private fun sync() {
    val setup = wanted
    if (setup == null) {
      unbind()
      return
    }
    if (bound?.setup == setup && bound?.level == level) return
    val provider = provider
    if (provider == null) load() else bind(provider, setup)
  }

  private fun load() {
    if (asked) return
    asked = true
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      asked = false
      try {
        provider = future.get()
        sync()
      } catch (e: Exception) {
        fail(CameraProblem.FAILED, "The camera service does not answer: ${e.cause?.message ?: e.message}")
      }
    }, mainExecutor)
  }

  private fun bind(provider: ProcessCameraProvider, setup: CameraSetup) {
    unbind()
    val selector = selector(provider, setup.facing)
    if (selector == null) {
      fail(CameraProblem.NO_CAMERA, "This device has no camera")
      return
    }
    while (level <= LAST_LEVEL) {
      try {
        val made = make(provider, selector, setup, level)
        bound = made
        owner.registry.currentState = Lifecycle.State.RESUMED
        ratio = ratio.coerceIn(range(made.camera.cameraInfo))
        made.camera.cameraControl.setZoomRatio(ratio)
        made.camera.cameraInfo.cameraState.observeForever(stateObserver)
        manager.registerAvailabilityCallback(availability, main)
        return
      } catch (e: IllegalArgumentException) {
        // This device cannot run these streams side by side: ask for less.
        Log.w(TAG, "set-up $level is not possible: ${e.message}")
        level++
      } catch (e: Exception) {
        fail(CameraProblem.FAILED, e.message ?: e.javaClass.simpleName)
        return
      }
    }
    fail(CameraProblem.FAILED, "The camera supports none of the set-ups")
  }

  private fun unbind() {
    val was = bound ?: return
    bound = null
    open = false
    manager.unregisterAvailabilityCallback(availability)
    was.camera.cameraInfo.cameraState.removeObserver(stateObserver)
    was.frames?.clearAnalyzer()
    owner.registry.currentState = Lifecycle.State.CREATED
    provider?.unbind(*was.cases.toTypedArray())
    signals.reset()
  }

  private fun selector(provider: ProcessCameraProvider, facing: Int): CameraSelector? {
    val other = if (facing == CameraSelector.LENS_FACING_BACK) CameraSelector.LENS_FACING_FRONT else CameraSelector.LENS_FACING_BACK
    for (side in listOf(facing, other)) {
      val selector = CameraSelector.Builder().requireLensFacing(side).build()
      if (runCatching { provider.hasCamera(selector) }.getOrDefault(false)) return selector
    }
    // A webcam on a tablet or Chromebook.
    return provider.availableCameraInfos.firstOrNull()?.cameraSelector
  }

  @OptIn(ExperimentalCamera2Interop::class, ExperimentalZeroShutterLag::class)
  private fun make(provider: ProcessCameraProvider, selector: CameraSelector, setup: CameraSetup, level: Int): Bound {
    val shape = if (setup.wide) AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY else AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
    val rotation = preview.display?.rotation ?: Surface.ROTATION_0
    val info = provider.getCameraInfo(selector)

    val previewCase = Preview.Builder()
      .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(shape).build())
      .setTargetRotation(rotation)
      .also { Camera2Interop.Extender(it).setSessionCaptureCallback(signals) }
      .build()
    previewCase.surfaceProvider = preview.surfaceProvider

    val zsl = !setup.bestQuality && level == 0 && info.isZslSupported
    val size = when {
      setup.bestQuality && level == 0 -> ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY
      level < LAST_LEVEL -> ResolutionStrategy(if (setup.wide) Size(4000, 2250) else Size(4000, 3000), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)
      else -> ResolutionStrategy(Size(1920, 1440), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)
    }
    val photo = ImageCapture.Builder()
      .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(shape).setResolutionStrategy(size).build())
      .setCaptureMode(if (setup.bestQuality) ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY else if (zsl) ImageCapture.CAPTURE_MODE_ZERO_SHUTTER_LAG else ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
      .setJpegQuality(95)
      .setTargetRotation(photoRotation)
      .also { Camera2Interop.Extender(it).setSessionCaptureCallback(photoSignals) }
      .build()

    val frames = setup.frames?.let { wantedSize ->
      val frameSize = if (level == 0) wantedSize else SMALL_FRAME
      ImageAnalysis.Builder()
        .setResolutionSelector(
          ResolutionSelector.Builder()
            .setAspectRatioStrategy(shape)
            .setResolutionStrategy(ResolutionStrategy(frameSize, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
            .build()
        )
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .setTargetRotation(rotation)
        .build()
        .also { it.setAnalyzer(frameExecutor, analyzer) }
    }

    val cases = listOfNotNull(previewCase, photo, frames)
    val camera = provider.bindToLifecycle(owner, selector, *cases.toTypedArray())
    return Bound(setup, level, camera, cases, photo, frames).also { applyLight(it) }
  }

  // Trouble -------------------------------------------------------------------------------------

  private fun onState(state: CameraState) {
    val error = state.error
    if (state.type == CameraState.Type.OPEN && error == null) {
      if (open) return
      open = true
      problem = null
      retries = 0
      applyLight()
      events.onCameraOpen()
      return
    }
    if (state.type != CameraState.Type.OPEN) open = false
    when (error?.code) {
      null -> if (state.type == CameraState.Type.CLOSED) checkBinding()
      CameraState.ERROR_CAMERA_IN_USE, CameraState.ERROR_MAX_CAMERAS_IN_USE -> fail(CameraProblem.IN_USE, "Another app uses the camera")
      CameraState.ERROR_CAMERA_DISABLED -> fail(CameraProblem.DISABLED, "Cameras are switched off on this device")
      CameraState.ERROR_DO_NOT_DISTURB_MODE_ENABLED -> fail(CameraProblem.DISABLED, "The system blocks the camera in \"Do not disturb\" mode")
      CameraState.ERROR_CAMERA_REMOVED -> fail(CameraProblem.NO_CAMERA, "The camera was disconnected")
      CameraState.ERROR_STREAM_CONFIG -> if (level < LAST_LEVEL) {
        level++
        main.post { sync() }
      } else {
        fail(CameraProblem.FAILED, "The camera could not be set up")
      }
      else -> retry(error?.cause?.message ?: "The camera stopped working")
    }
  }

  private fun fail(code: String, message: String) {
    if (wanted == null || problem == code) return
    problem = code
    events.onCameraProblem(code, message)
  }

  /** The camera service or the driver stumbled: start again a few times before giving up. */
  private fun retry(message: String) {
    if (retrying) return
    if (++retries > MOST_RETRIES) {
      fail(CameraProblem.FAILED, message)
      return
    }
    retrying = true
    main.postDelayed({
      retrying = false
      if (!open) restart()
    }, 400L * retries)
  }

  private fun restart() {
    if (wanted == null || closed) return
    unbind()
    sync()
  }

  /**
   * CameraX knows one set of streams per app, and expo-camera clears it when its own view goes away
   * (`unbindAll`), even when that happens after this one was set up.
   */
  private fun checkBinding() = main.post {
    val now = bound ?: return@post
    if (wanted != null && provider?.isBound(now.photo) == false) restart()
  }

  /** CameraX waits for a camera that another app has; this makes sure of it. */
  private val availability = object : CameraManager.AvailabilityCallback() {
    override fun onCameraAvailable(cameraId: String) {
      if (open || problem == null || cameraId != bound?.camera?.cameraInfo?.let(::idOf)) return
      main.postDelayed({ if (!open && problem != null) restart() }, 600)
    }
  }

  @OptIn(ExperimentalCamera2Interop::class)
  private fun idOf(info: CameraInfo): String? = runCatching { Camera2CameraInfo.from(info).getCameraId() }.getOrNull()

  // Light ---------------------------------------------------------------------------------------

  /**
   * "auto" only asks CameraX for an automatic flash while the camera reports too little light: with
   * the flash armed, CameraX cannot deliver the picture the user saw (zero shutter lag).
   */
  fun applyLight() {
    bound?.let { applyLight(it) }
  }

  private fun applyLight(now: Bound) {
    now.photo.flashMode = when (flash) {
      "on" -> ImageCapture.FLASH_MODE_ON
      "auto" -> if (signals.lowLight) ImageCapture.FLASH_MODE_AUTO else ImageCapture.FLASH_MODE_OFF
      else -> ImageCapture.FLASH_MODE_OFF
    }
    if (now.camera.cameraInfo.hasFlashUnit()) {
      val torch = flash == "torch"
      val lit = now.camera.cameraInfo.torchState.value == androidx.camera.core.TorchState.ON
      if (torch != lit) now.camera.cameraControl.enableTorch(torch)
    }
  }

  // Zoom ----------------------------------------------------------------------------------------

  /** Ratios for `zoom` = 0 and 1. The wide-angle lens is left out: it is no good for text. */
  val zoomRange: ClosedFloatingPointRange<Float>
    get() = bound?.camera?.cameraInfo?.let(::range) ?: 1f..1f

  val zoomRatio get() = ratio

  private fun range(info: CameraInfo): ClosedFloatingPointRange<Float> {
    val state = info.zoomState.value ?: return 1f..1f
    val low = maxOf(1f, state.minZoomRatio)
    return low..maxOf(low, minOf(most, state.maxZoomRatio))
  }

  /** Returns the ratio that was possible. */
  fun zoomTo(wantedRatio: Float): Float {
    val now = bound
    ratio = if (now == null) wantedRatio.coerceIn(1f, most) else wantedRatio.coerceIn(range(now.camera.cameraInfo))
    now?.camera?.cameraControl?.setZoomRatio(ratio)
    return ratio
  }

  // Focus ---------------------------------------------------------------------------------------

  /** Focus and exposure on a point of the preview; back to continuous focus after a few seconds. */
  fun focusAt(x: Float, y: Float, done: (Boolean) -> Unit) {
    val camera = bound?.camera ?: return done(false)
    val point = preview.meteringPointFactory.createPoint(x, y)
    val action = FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE).setAutoCancelDuration(5, TimeUnit.SECONDS).build()
    if (!camera.cameraInfo.isFocusMeteringSupported(action)) return done(false)
    val future = camera.cameraControl.startFocusAndMetering(action)
    future.addListener({ done(runCatching { future.get().isFocusSuccessful }.getOrDefault(false)) }, mainExecutor)
  }

  // Photos --------------------------------------------------------------------------------------

  /** How the phone is held, for the photo's EXIF orientation. */
  var photoRotation = Surface.ROTATION_0
    set(value) {
      field = value
      bound?.photo?.targetRotation = value
    }

  val hasFlash get() = bound?.camera?.cameraInfo?.hasFlashUnit() == true

  val zeroShutterLag get() = bound?.photo?.captureMode == ImageCapture.CAPTURE_MODE_ZERO_SHUTTER_LAG && flash != "on"

  /** Size of the photos as they come out when the phone is held upright. */
  val photoSize: Size
    get() {
      val info = bound?.photo?.resolutionInfo ?: return Size(0, 0)
      val size = info.resolution
      return if (info.rotationDegrees % 180 == 0) size else Size(size.height, size.width)
    }

  val frameSize: Size get() = bound?.frames?.resolutionInfo?.resolution ?: Size(0, 0)

  val previewSize: Size get() = bound?.cases?.firstNotNullOfOrNull { (it as? Preview)?.resolutionInfo?.resolution } ?: Size(0, 0)

  /** The whole sensor in its own coordinates, and how far it is turned against a photo taken now. */
  @OptIn(ExperimentalCamera2Interop::class)
  @SuppressLint("RestrictedApi")
  fun sensor(rotation: Int): Pair<Rect, Int>? {
    val info = bound?.camera?.cameraInfo ?: return null
    val area = runCatching { Camera2CameraInfo.from(info).getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE) }.getOrNull() ?: return null
    return area to info.getSensorRotationDegrees(rotation)
  }

  fun takePicture(file: File, callback: ImageCapture.OnImageSavedCallback) {
    val photo = bound?.photo ?: throw IllegalStateException("The camera is not running")
    photoSignals.exposure = 0.0
    photo.takePicture(ImageCapture.OutputFileOptions.Builder(file).build(), mainExecutor, callback)
  }

  private companion object {
    const val TAG = "FsCamera"
    const val LAST_LEVEL = 2
    const val MOST_RETRIES = 4
    val SMALL_FRAME = Size(640, 480)
  }
}
