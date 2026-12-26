package expo.modules.fscamera

import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.os.SystemClock

/** What the camera itself reports with every frame: is it in focus, does it run out of light. */
internal class CameraSignals(private val onLightChanged: () -> Unit) : CameraCaptureSession.CaptureCallback() {
  @Volatile var focused = true
    private set

  @Volatile var lowLight = false
    private set

  /** When autofocus gave up. It then stays "unfocused" although the picture may be good enough. */
  private var unfocusedSince = 0L

  fun reset() {
    focused = true
    lowLight = false
    unfocusedSince = 0
  }

  override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
    focused = when (result.get(CaptureResult.CONTROL_AF_STATE)) {
      CameraMetadata.CONTROL_AF_STATE_PASSIVE_SCAN, CameraMetadata.CONTROL_AF_STATE_ACTIVE_SCAN -> {
        unfocusedSince = 0
        false
      }
      CameraMetadata.CONTROL_AF_STATE_PASSIVE_UNFOCUSED, CameraMetadata.CONTROL_AF_STATE_NOT_FOCUSED_LOCKED -> {
        val now = SystemClock.elapsedRealtime()
        if (unfocusedSince == 0L) unfocusedSince = now
        now - unfocusedSince > GIVE_UP_MS
      }
      else -> {
        unfocusedSince = 0
        result.get(CaptureResult.LENS_STATE) != CameraMetadata.LENS_STATE_MOVING
      }
    }
    // (some cameras go through "searching" for a frame now and then; that says nothing about the light)
    val dark = when (result.get(CaptureResult.CONTROL_AE_STATE)) {
      CameraMetadata.CONTROL_AE_STATE_FLASH_REQUIRED -> true
      CameraMetadata.CONTROL_AE_STATE_CONVERGED -> false
      else -> lowLight
    }
    if (dark != lowLight) {
      lowLight = dark
      onLightChanged()
    }
  }

  private companion object {
    const val GIVE_UP_MS = 1200L
  }
}

/** The exposure time of the photo just taken, to match it with the outline of that moment. */
internal class PhotoSignals : CameraCaptureSession.CaptureCallback() {
  /** Seconds on the camera's clock, 0 = not known (yet). */
  @Volatile var exposure = 0.0

  override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
    val intent = request.get(CaptureRequest.CONTROL_CAPTURE_INTENT)
    if (intent != CameraMetadata.CONTROL_CAPTURE_INTENT_STILL_CAPTURE && intent != CameraMetadata.CONTROL_CAPTURE_INTENT_ZERO_SHUTTER_LAG) return
    exposure = (result.get(CaptureResult.SENSOR_TIMESTAMP) ?: 0L) / 1e9
  }
}
