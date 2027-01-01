import ExpoModulesCore
import UIKit

struct EntryItem: Record {
  @Field var id: String = ""
  @Field var label: String = ""
  @Field var url: String = ""
  /// SF Symbol.
  @Field var symbol: String = ""
}

/// A quick action can start the app: what was tapped waits here until JavaScript asks for it.
@MainActor
enum Entry {
  static var waiting: String?
  static var tell: (() -> Void)?

  static func came(_ url: String) {
    waiting = url
    tell?()
  }
}

/// For the app switcher the system takes a picture of the app as soon as it is in the background, and keeps it.
/// With the app lock on this sheet lies over everything then, and not the document that was open last.
@MainActor
enum Cover {
  static var wanted = false {
    didSet { if !wanted { lift() } }
  }
  private static var sheets: [UIView] = []
  private static var watching = false

  /// Notifications instead of the app delegate: those come with scenes, too.
  static func watch() {
    guard !watching else { return }
    watching = true
    // No queue: the picture is taken right after this one has been told to everybody.
    NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { _ in
      MainActor.assumeIsolated { lay() }
    }
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: nil) { _ in
      // JavaScript puts the lock screen up now: the sheet stays until that is there.
      MainActor.assumeIsolated { lift(after: 0.15) }
    }
  }

  private static func lay() {
    guard wanted, sheets.isEmpty else { return }
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
      for window in scene.windows where !window.isHidden {
        let sheet = UIView(frame: window.bounds)
        sheet.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        sheet.backgroundColor = .systemBackground
        let size = UIImage.SymbolConfiguration(pointSize: 60, weight: .light)
        let mark = UIImageView(image: UIImage(systemName: "doc.viewfinder", withConfiguration: size))
        mark.tintColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0xB2 / 255, green: 0xEE / 255, blue: 0x57 / 255, alpha: 1) : UIColor(red: 0x2F / 255, green: 0x61 / 255, blue: 0x12 / 255, alpha: 1) }
        mark.center = CGPoint(x: sheet.bounds.midX, y: sheet.bounds.midY)
        mark.autoresizingMask = [.flexibleTopMargin, .flexibleBottomMargin, .flexibleLeftMargin, .flexibleRightMargin]
        sheet.addSubview(mark)
        window.addSubview(sheet)
        sheets.append(sheet)
      }
    }
  }

  private static func lift(after delay: TimeInterval = 0) {
    let old = sheets
    sheets = []
    guard !old.isEmpty else { return }
    UIView.animate(withDuration: 0.2, delay: delay) {
      for sheet in old { sheet.alpha = 0 }
    } completion: { _ in
      for sheet in old { sheet.removeFromSuperview() }
    }
  }
}

/// `src/native/entry.ts` is the other side of this: names and answers must match.
/// Tiles in the quick settings exist only on Android.
/// (Sendable: it keeps nothing.)
public final class FsEntryModule: Module, @unchecked Sendable {
  public func definition() -> ModuleDefinition {
    Name("FsEntry")
    Events("onEntry")

    OnStartObserving {
      DispatchQueue.main.async { Entry.tell = { [weak self] in self?.sendEvent("onEntry") } }
    }
    OnStopObserving {
      DispatchQueue.main.async { Entry.tell = nil }
    }

    AsyncFunction("setShortcuts") { (items: [EntryItem]) in
      MainActor.assumeIsolated {
        UIApplication.shared.shortcutItems = items.map { item in
          UIApplicationShortcutItem(
            type: item.id,
            localizedTitle: item.label,
            localizedSubtitle: nil,
            icon: item.symbol.isEmpty ? nil : UIApplicationShortcutIcon(systemImageName: item.symbol),
            userInfo: ["url": item.url as NSString]
          )
        }
      }
    }.runOnQueue(.main)

    Function("hideInRecents") { (on: Bool) in
      DispatchQueue.main.async {
        Cover.watch()
        Cover.wanted = on
      }
    }

    /// The library, its database and the downloaded models stay out of iCloud and of backups on a computer. A folder
    /// takes everything in it along. What is made later is a new one: this is said again at every start.
    AsyncFunction("keepOutOfBackup") { () -> Int in
      let files = FileManager.default
      guard let home = files.urls(for: .documentDirectory, in: .userDomainMask).first else { return 0 }
      var out = URLResourceValues()
      out.isExcludedFromBackup = true
      var done = 0
      for place in [home] + ((try? files.contentsOfDirectory(at: home, includingPropertiesForKeys: nil)) ?? []) {
        var url = place
        if (try? url.setResourceValues(out)) != nil { done += 1 }
      }
      return done
    }

    AsyncFunction("takeEntry") { () -> String? in
      MainActor.assumeIsolated {
        defer { Entry.waiting = nil }
        return Entry.waiting
      }
    }.runOnQueue(.main)
  }
}

/// Expo passes on the taps on the icon's menu, also the one that started the app.
public final class FsEntryDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    guard let url = shortcutItem.userInfo?["url"] as? String else { return completionHandler(false) }
    Entry.came(url)
    completionHandler(true)
  }
}
