import ExpoModulesCore

/// The screen of a program that has none. It takes what is presented and plays the user, who can't be asked.
final class Screen: UIViewController {
  private(set) var shown: UIViewController?
  /// Seconds until a window that was closed is really gone.
  private var fading: UIViewController?

  override var presentedViewController: UIViewController? { shown ?? fading }
  override func present(_ next: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
    // What UIKit does then: a line in the log, and nothing else.
    if presentedViewController != nil { return NSLog("Attempt to present %@ over another one", next) }
    shown = next
    completion?()
  }

  /// Like the system's windows: they tell first and are gone a moment later.
  func close() {
    fading = shown
    shown = nil
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.fading = nil }
  }
}

public final class ScreenModule: Module {
  @MainActor private var screen: Screen { Host.screen as! Screen }

  public func definition() -> ModuleDefinition {
    Name("Screen")

    AsyncFunction("shown") { () -> String in
      MainActor.assumeIsolated {
        switch self.screen.shown {
        case nil: return ""
        case let alert as UIAlertController: return "alert: \(alert.title ?? "") [\(alert.actions.map { $0.title ?? "" }.joined(separator: ", "))]"
        case is UIDocumentPickerViewController: return "picker"
        case let other?: return "\(type(of: other))"
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("pick") { (paths: [String]) in
      MainActor.assumeIsolated {
        guard let picker = self.screen.shown as? UIDocumentPickerViewController else { return }
        self.screen.close()
        picker.delegate?.documentPicker?(picker, didPickDocumentsAt: paths.map { URL(fileURLWithPath: $0, isDirectory: true) })
      }
    }.runOnQueue(.main)

    AsyncFunction("cancel") { (pulledDown: Bool) in
      MainActor.assumeIsolated {
        guard let picker = self.screen.shown as? UIDocumentPickerViewController else { return }
        self.screen.close()
        if pulledDown, let presentation = picker.presentationController { presentation.delegate?.presentationControllerDidDismiss?(presentation) } else { picker.delegate?.documentPickerWasCancelled?(picker) }
      }
    }.runOnQueue(.main)

    AsyncFunction("press") {
      MainActor.assumeIsolated {
        guard let alert = self.screen.shown as? UIAlertController, let button = alert.actions.first, let block = button.value(forKey: "handler") else { return }
        self.screen.close()
        unsafeBitCast(block as AnyObject, to: (@convention(block) (UIAlertAction) -> Void).self)(button)
      }
    }.runOnQueue(.main)

    AsyncFunction("away") { MainActor.assumeIsolated { self.screen.close() } }.runOnQueue(.main)
  }
}

MainActor.assumeIsolated { Host.screen = Screen() }
Host.serve([FsShareModule.self, ScreenModule.self])
