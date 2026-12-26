import AVFoundation
import ExpoModulesCore

/// The part of the screen: this program has no window. Nothing here may touch a camera, so a view is only
/// shown where the module will not get one.
public final class ScreenModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Screen")

    AsyncFunction("show") { (number: Int, width: Double, height: Double) -> Bool in
      if AVCaptureDevice.authorizationStatus(for: .video) == .authorized { return false }
      MainActor.assumeIsolated {
        guard let view = Host.view(number) as? FsCameraView else { return }
        view.frame = CGRect(x: 0, y: 0, width: width, height: height)
        view.layoutIfNeeded()
        view.stage.appeared(true)
      }
      return true
    }.runOnQueue(.main)

    AsyncFunction("hide") { (number: Int) in MainActor.assumeIsolated { (Host.view(number) as? FsCameraView)?.stage.appeared(false) } }.runOnQueue(.main)
  }
}

Host.serve([FsCameraModule.self, ScreenModule.self])
