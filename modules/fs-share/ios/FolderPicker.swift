import UIKit
import UniformTypeIdentifiers

/// The system's window for choosing a folder. It lets go of its delegate, so the one that is open is kept here.
@MainActor
final class FolderPicker: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  private static var open: FolderPicker?

  private let screen: UIViewController
  private var answer: ((URL?) -> Void)?

  /// Nil: the user went back.
  static func ask(on screen: UIViewController, _ answer: @escaping (URL?) -> Void) {
    open?.finish(nil)
    let picker = FolderPicker(screen, answer)
    open = picker
    picker.ask()
  }

  private init(_ screen: UIViewController, _ answer: @escaping (URL?) -> Void) {
    self.screen = screen
    self.answer = answer
  }

  private func ask() {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
    picker.delegate = self
    show(picker)
    picker.presentationController?.delegate = self
  }

  /// Nothing opens while a sheet of the app, or our last window, is still on its way out.
  private func show(_ next: UIViewController, tries: Int = 30) {
    if screen.presentedViewController == nil { return screen.present(next, animated: true) }
    if tries == 0 { return finish(nil) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in self?.show(next, tries: tries - 1) }
  }

  private func finish(_ url: URL?) {
    let tell = answer
    answer = nil
    if FolderPicker.open === self { FolderPicker.open = nil }
    tell?(url)
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let url = urls.first else { return finish(nil) }
    if !Folders.isOwn(url) { return finish(url) }
    let words = FolderPicker.words
    let no = UIAlertController(title: words.own, message: nil, preferredStyle: .alert)
    no.addAction(UIAlertAction(title: words.fine, style: .default) { [weak self] _ in self?.ask() })
    show(no)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(nil) }

  /// Pulled down instead of closed.
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(nil) }

  /// In the language of the window it is about, which is the system's and not the one chosen in the app.
  private static var words: (own: String, fine: String) {
    let language = Bundle.main.preferredLocalizations.first ?? ""
    if language.hasPrefix("zh-Hans") { return ("App 自己的文件就放在这里，请选别的文件夹。", "好") }
    if language.hasPrefix("zh") { return ("App 自己的文件就放在這裡，請選別的資料夾。", "好") }
    return ("The app keeps its own documents in this folder. Please choose another one.", "OK")
  }
}
