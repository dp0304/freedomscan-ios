package expo.modules.fscamera

import android.app.Activity
import android.content.ActivityNotFoundException
import android.net.Uri
import android.view.View
import androidx.camera.core.CameraSelector
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class PictureOptions : Record {
  @Field val quality: Double = 1.0
  @Field val shutterSound: Boolean = true
}

class AnalyzeOptions : Record {
  @Field val detect: String = "page"
  @Field val guide: Double = 0.0
  @Field val repeat: Int = 1
}

private fun detectOf(name: String?) = when (name) {
  "card" -> Detect.CARD
  "none" -> Detect.NONE
  else -> Detect.PAGE
}

private const val WIFI_REQUEST = 7341

/** `src/native/scan-camera.tsx` and `codes.ts` are the other side of this: names, defaults and payloads must match. */
class FsCameraModule : Module() {
  /** The system is asking about a network right now. */
  private var asking: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("FsCamera")

    /** Numbers about the running camera, for the dev screen. */
    Function("stats") { CameraStats.read() }

    /** Codes in a picture file, looked at with at most `side` pixels. */
    AsyncFunction("readCodes") { uri: Uri, kinds: List<String>, side: Int ->
      FileAnalysis.codes(appContext.reactContext ?: throw Exceptions.ReactContextLost(), uri, kinds, side)
    }

    /** The system asks whether to save the network of a code: "saved", "no", or "unavailable" where it can't ask. */
    AsyncFunction("joinWifi") { ssid: String, password: String, security: String, hidden: Boolean, promise: Promise ->
      val question = WifiCode.question(ssid, password, security, hidden)
      if (question == null || asking != null) {
        promise.resolve("unavailable")
      } else {
        try {
          asking = promise
          appContext.throwingActivity.startActivityForResult(question, WIFI_REQUEST)
        } catch (e: ActivityNotFoundException) {
          asking = null
          promise.resolve("unavailable")
        }
      }
    }
    OnActivityResult { _, result ->
      if (result.requestCode == WIFI_REQUEST) {
        asking?.resolve(if (result.resultCode == Activity.RESULT_OK && WifiCode.saved(result.data)) "saved" else "no")
        asking = null
      }
    }

    /** The live finder on a picture file, for the dev screen. */
    AsyncFunction("analyzeFile") { uri: Uri, options: AnalyzeOptions ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      FileAnalysis.run(context, uri, detectOf(options.detect), options.guide.toFloat(), options.repeat)
    }

    View(FsCameraView::class) {
      Events("onCameraReady", "onMountError", "onQuad", "onAutoCapture", "onBarcodes", "onZoom", "onPreviewLayout")

      Prop("active") { view: FsCameraView, value: Boolean? -> view.active = value ?: true }
      Prop("facing") { view: FsCameraView, value: String? -> view.facing = if (value == "front") CameraSelector.LENS_FACING_FRONT else CameraSelector.LENS_FACING_BACK }
      Prop("flash") { view: FsCameraView, value: String? -> view.flash = value ?: "off" }
      Prop("zoom") { view: FsCameraView, value: Float? -> view.zoom = value ?: 0f }
      Prop("pinchToZoom") { view: FsCameraView, value: Boolean? -> view.pinchToZoom = value ?: true }
      Prop("tapToFocus") { view: FsCameraView, value: Boolean? -> view.tapToFocus = value ?: true }
      Prop("quality") { view: FsCameraView, value: String? -> view.bestQuality = value == "max" }
      Prop("aspect") { view: FsCameraView, value: String? -> view.wide = value == "16:9" }
      Prop("detect") { view: FsCameraView, value: String? -> view.detect = detectOf(value) }
      Prop("autoCapture") { view: FsCameraView, value: Boolean? -> view.autoCapture = value ?: false }
      Prop("overlayColor") { view: FsCameraView, value: Int? -> view.accent = value ?: OutlineView.DEFAULT_ACCENT }
      Prop("guide") { view: FsCameraView, value: Float? -> view.guide = value ?: 0f }
      Prop("animateShutter") { view: FsCameraView, value: Boolean? -> view.animateShutter = value ?: true }
      Prop("barcodes") { view: FsCameraView, value: List<String>? -> view.barcodes = value ?: emptyList() }
      OnViewDidUpdateProps { view: FsCameraView -> view.onPropsChanged() }
      OnViewDestroys { view: FsCameraView -> view.release() }

      AsyncFunction("takePicture") { view: FsCameraView, options: PictureOptions, promise: Promise ->
        view.takePicture(options.quality, options.shutterSound, promise)
      }
      AsyncFunction("focusAt") { view: FsCameraView, x: Double, y: Double -> view.focusAt(x, y) }

      // React's children lie above the outline.
      GroupView<FsCameraView> {
        AddChildView { parent, child: View, index -> parent.content.addView(child, index) }
        GetChildCount { parent -> parent.content.childCount }
        GetChildViewAt { parent, index -> parent.content.getChildAt(index) }
        RemoveChildView { parent, child: View -> parent.content.removeView(child) }
        RemoveChildViewAt { parent, index -> parent.content.removeViewAt(index) }
      }
    }
  }
}
