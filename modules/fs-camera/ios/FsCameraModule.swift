import ExpoModulesCore
import NetworkExtension
import UIKit

struct PictureOptions: Record {
  @Field var quality: Double = 1
  @Field var shutterSound: Bool = true
}

struct AnalyzeOptions: Record {
  @Field var detect: String = "page"
  @Field var guide: Double = 0
  @Field var `repeat`: Double = 1
}

private func detect(_ name: String?) -> Detect {
  switch name {
  case "card": return .card
  case "none": return .none
  default: return .page
  }
}

/// `src/native/scan-camera.tsx` and `codes.ts` are the other side of this: names, defaults and payloads must
/// match.
public final class FsCameraModule: Module, @unchecked Sendable {
  /// Pictures take a moment, and Expo's own queue is shared by all modules.
  private let pictures = DispatchQueue(label: "freedomscan.camera.pictures", qos: .userInitiated, autoreleaseFrequency: .workItem)

  public func definition() -> ModuleDefinition {
    Name("FsCamera")

    /// Numbers about the running camera, for the dev screen.
    Function("stats") { CameraStats.shared.read() }

    /// Codes in a picture file, looked at with at most `side` pixels.
    AsyncFunction("readCodes") { (uri: String, kinds: [String], side: Double) in try Pictures.codes(uri, kinds, side: side) }.runOnQueue(pictures)

    /// The system asks whether to join the network of a code: "saved", "no", or "unavailable" where it can't ask.
    AsyncFunction("joinWifi") { (ssid: String, password: String, security: String, hidden: Bool, promise: Promise) in
      guard let network = Wifi.network(ssid, password, security, hidden: hidden) else { return promise.resolve("unavailable") }
      NEHotspotConfigurationManager.shared.apply(network) { promise.resolve(Wifi.answer($0)) }
    }

    /// The live finder on a picture file, for the dev screen.
    AsyncFunction("analyzeFile") { (uri: String, options: AnalyzeOptions) in
      try Pictures.analyze(uri, detect(options.detect), guide: options.guide, times: options.repeat)
    }.runOnQueue(pictures)

    View(FsCameraView.self) {
      Events("onCameraReady", "onMountError", "onQuad", "onAutoCapture", "onBarcodes", "onZoom", "onPreviewLayout")

      Prop("active") { (view: FsCameraView, value: Bool?) in view.stage.props.active = value ?? true }
      Prop("facing") { (view: FsCameraView, value: String?) in view.stage.props.front = value == "front" }
      Prop("flash") { (view: FsCameraView, value: String?) in view.stage.props.flash = value ?? "off" }
      Prop("zoom") { (view: FsCameraView, value: Double?) in view.stage.props.zoom = value ?? 0 }
      Prop("pinchToZoom") { (view: FsCameraView, value: Bool?) in view.stage.props.pinchToZoom = value ?? true }
      Prop("tapToFocus") { (view: FsCameraView, value: Bool?) in view.stage.props.tapToFocus = value ?? true }
      Prop("quality") { (view: FsCameraView, value: String?) in view.stage.props.best = value == "max" }
      Prop("aspect") { (view: FsCameraView, value: String?) in view.stage.props.wide = value == "16:9" }
      Prop("detect") { (view: FsCameraView, value: String?) in view.stage.props.detect = detect(value) }
      Prop("autoCapture") { (view: FsCameraView, value: Bool?) in view.stage.props.autoCapture = value ?? false }
      Prop("overlayColor") { (view: FsCameraView, value: UIColor?) in view.stage.props.accent = value }
      Prop("guide") { (view: FsCameraView, value: Double?) in view.stage.props.guide = value ?? 0 }
      Prop("animateShutter") { (view: FsCameraView, value: Bool?) in view.stage.props.animateShutter = value ?? true }
      Prop("barcodes") { (view: FsCameraView, value: [String]?) in view.stage.props.barcodes = value ?? [] }
      OnViewDidUpdateProps { (view: FsCameraView) in view.stage.update() }

      // (Expo calls these on the main thread, but does not say so to the compiler)
      AsyncFunction("takePicture") { (view: FsCameraView, options: PictureOptions, promise: Promise) in
        MainActor.assumeIsolated {
          view.stage.takePicture(quality: options.quality, shutterSound: options.shutterSound) { result in
            switch result {
            case .success(let photo): promise.resolve(photo)
            case .failure(let error): promise.reject(error.code, error.message)
            }
          }
        }
      }
      AsyncFunction("focusAt") { (view: FsCameraView, x: Double, y: Double) in MainActor.assumeIsolated { view.stage.focus(x: x, y: y) } }
    }
  }
}
