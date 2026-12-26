import ExpoModulesCore
import UIKit

struct NamedFile: Record {
  @Field var uri: String = ""
  @Field var name: String = ""
}

struct PathFile: Record {
  @Field var uri: String = ""
  @Field var path: String = ""
}

struct OfferedFile: Record {
  @Field var key: String = ""
  /// Empty while the file is still being made.
  @Field var uri: String = ""
  @Field var name: String = ""
  @Field var mime: String = "application/octet-stream"
  @Field var detail: String = ""
  @Field var thumb: String = ""
}

/// The phone needs some room for itself.
private let spare: Int64 = 50 * 1024 * 1024

/// `src/native/fs-share.ts` is the other side of this: names, payloads and error codes must match.
public final class FsShareModule: Module {
  /// Expo's own queue is shared by all modules; an archive of the whole library would block them.
  private let zips = DispatchQueue(label: "freedomscan.zip", qos: .userInitiated)
  private let desk = DispatchQueue(label: "freedomscan.server", qos: .userInitiated)
  /// A folder can be on a server far away, and `Folders` wants one thing after the other.
  private let shelf = DispatchQueue(label: "freedomscan.folders", qos: .utility)
  private let folders = Folders()
  private let lock = NSLock()
  private var stops = Set<String>()
  private var current: Server?
  private var asleep = UIBackgroundTaskIdentifier.invalid

  public func definition() -> ModuleDefinition {
    Name("FsShare")
    Events("onZip", "onServer")

    AsyncFunction("shareMany") { (files: [NamedFile], _: String, title: String, promise: Promise) in
      MainActor.assumeIsolated { self.share(files, title, promise) }
    }.runOnQueue(.main)

    AsyncFunction("zip") { (job: String, files: [PathFile], out: String) -> [String: Any] in
      try self.zip(job, files, out)
    }.runOnQueue(zips)
    Function("stopZip") { (job: String) in
      self.locked { _ = self.stops.insert(job) }
    }

    AsyncFunction("chooseTree") { (promise: Promise) in
      MainActor.assumeIsolated { self.choose(promise) }
    }.runOnQueue(.main)
    // (What kind of file it is only interests Android.)
    AsyncFunction("copyToTree") { (uri: String, tree: String, path: String, _: String, replace: Bool) -> String in
      let source = pathOf(uri) ?? ""
      return try self.inside(tree) { try $0.copyIn(source, path, replace: replace) }
    }.runOnQueue(shelf)
    AsyncFunction("moveInTree") { (tree: String, from: String, to: String) -> String? in
      try self.inside(tree) { try $0.move(from, to) }
    }.runOnQueue(shelf)
    AsyncFunction("removeFromTree") { (tree: String, path: String) in
      try self.inside(tree) { try $0.remove(path) }
    }.runOnQueue(shelf)
    AsyncFunction("pruneTree") { (tree: String, path: String) -> Bool in
      try self.inside(tree) { try $0.prune(path) }
    }.runOnQueue(shelf)
    AsyncFunction("listTree") { (tree: String, path: String) -> [[String: Any]]? in
      try self.inside(tree) { try $0.files(path) }?.map { ["name": $0.name, "folder": $0.folder, "size": Double($0.size)] }
    }.runOnQueue(shelf)
    AsyncFunction("treeName") { (tree: String) -> String? in
      awake { self.folders.name(tree) }
    }.runOnQueue(shelf)
    Function("leaveTree") { (tree: String) in
      self.shelf.async { [folders = self.folders] in folders.leave(tree) }
    }

    AsyncFunction("serverStart") { (files: [OfferedFile], phone: String) -> [String: Any] in
      try self.start(files, phone)
    }.runOnQueue(desk)
    AsyncFunction("serverFiles") { (files: [OfferedFile]) in
      self.server?.offer(try files.map(self.offer))
    }.runOnQueue(desk)
    Function("serverTouch") {
      self.server?.touch()
    }
    Function("serverStatus") { () -> [String: Any]? in
      self.server.map(self.status)
    }
    AsyncFunction("serverStop") {
      self.server?.stop()
    }.runOnQueue(desk)
    OnDestroy {
      self.server?.stop()
    }

    OnAppEntersBackground {
      MainActor.assumeIsolated { self.rest() }
    }
    OnAppEntersForeground {
      MainActor.assumeIsolated { self.wake() }
    }
  }

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  private var server: Server? { locked { current } }

  /// A sleeping app can't answer. The system gives it about half a minute to finish a transfer.
  @MainActor private func rest() {
    guard server != nil, asleep == .invalid else { return }
    asleep = UIApplication.shared.beginBackgroundTask(withName: "freedomscan.server") { [weak self] in
      self?.server?.stop("idle")
      self?.wake()
    }
  }

  @MainActor private func wake() {
    if asleep != .invalid { UIApplication.shared.endBackgroundTask(asleep) }
    asleep = .invalid
  }

  // Share sheet ---------------------------------------------------------------------------------

  /// Resolves as soon as the sheet is there.
  @MainActor private func share(_ files: [NamedFile], _ title: String, _ promise: Promise) {
    do {
      if files.isEmpty { throw fault("empty", "Nothing to share") }
      guard let screen = appContext?.utilities?.currentViewController() else { throw fault("failed", "No screen to show it on") }
      let items = try named(files).map { SharedFile($0, title: title) }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      // Without a place to point at, an iPad would refuse to show it.
      sheet.popoverPresentationController?.sourceView = screen.view
      sheet.popoverPresentationController?.sourceRect = CGRect(x: screen.view.bounds.midX, y: screen.view.bounds.maxY - 40, width: 1, height: 1)
      screen.present(sheet, animated: true) { promise.resolve(nil) }
    } catch let e as Exception {
      promise.reject(e)
    } catch {
      promise.reject(fault("failed", "\(error)"))
    }
  }

  /// The receiver sees the name on the disk, so every file gets a second one with the right name.
  private func named(_ files: [NamedFile]) throws -> [URL] {
    let disk = FileManager.default
    let all = disk.temporaryDirectory.appendingPathComponent("fs-share", isDirectory: true)
    // Some receivers take their time: what was shared stays for a while.
    for old in (try? disk.contentsOfDirectory(at: all, includingPropertiesForKeys: nil)) ?? [] {
      if let facts = try? disk.attributesOfItem(atPath: old.path), let made = facts[.creationDate] as? Date, made.timeIntervalSinceNow < -3600 { try? disk.removeItem(at: old) }
    }
    let folder = all.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try disk.createDirectory(at: folder, withIntermediateDirectories: true)
    var taken = Set<String>()
    return try files.map { f in
      let from = try localFile(f.uri)
      let name = Names.unique(Names.safe(f.name.isEmpty ? (from as NSString).lastPathComponent : f.name), &taken)
      let to = folder.appendingPathComponent(name)
      if link(from, to.path) != 0 { try disk.copyItem(atPath: from, toPath: to.path) }
      return to
    }
  }

  private func localFile(_ uri: String) throws -> String {
    guard let path = pathOf(uri), FileFacts(path) != nil else { throw fault("missing", "No such file") }
    return path
  }

  // Archives ------------------------------------------------------------------------------------

  private func zip(_ job: String, _ files: [PathFile], _ out: String) throws -> [String: Any] {
    defer { locked { _ = stops.remove(job) } }
    guard let to = pathOf(out) else { throw fault("failed", "Not a file") }
    let folder = (to as NSString).deletingLastPathComponent
    do {
      var taken = Set<String>()
      let plan = try ZipPlan(files.map { f in
        let path = f.path.split(separator: "/").filter { $0 != "." && $0 != ".." }.joined(separator: "/")
        return ZipItem(file: try localFile(f.uri), path: Names.unique(path, &taken))
      })
      try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
      if freeSpace(folder) < plan.length + spare { throw fault("space", "No room for the archive") }
      var done: Int64 = 0
      var told = uptime()
      try plan.save(to) { n in
        if locked({ stops.contains(job) }) { throw fault("cancelled", "Stopped") }
        done += Int64(n)
        if uptime() - told > 100 {
          told = uptime()
          sendEvent("onZip", ["job": job, "done": Double(done), "total": Double(plan.content)])
        }
      }
      return ["uri": URL(fileURLWithPath: to).absoluteString, "bytes": Double(plan.length)]
    } catch {
      unlink(to)
      if error is Exception { throw error }
      throw fault((error as? Trouble)?.full == true ? "space" : "failed", "The archive could not be written: \(error)")
    }
  }

  // Folders the user has chosen -------------------------------------------------------------------

  /// Nil when the user went back.
  @MainActor private func choose(_ promise: Promise) {
    guard let screen = appContext?.utilities?.currentViewController() else { return promise.reject(fault("failed", "No screen to show it on")) }
    FolderPicker.ask(on: screen) { [shelf, folders] url in
      guard let url else { return promise.resolve(nil) }
      shelf.async {
        do {
          let kept = try folders.keep(url)
          promise.resolve(["uri": kept.uri, "name": kept.name])
        } catch let e as FolderFault {
          promise.reject(fault(e.code, e.message))
        } catch {
          promise.reject(fault("failed", "The folder can't be kept: \(error.localizedDescription)"))
        }
      }
    }
  }

  private func inside<T>(_ tree: String, _ work: (Tree) throws -> T) throws -> T {
    do { return try awake { try folders.use(tree, work) } } catch let e as FolderFault { throw fault(e.code, e.message) }
  }

  // The page for the computer -------------------------------------------------------------------

  /// On the queue of the server, like everything that changes which one is running.
  private func start(_ files: [OfferedFile], _ phone: String) throws -> [String: Any] {
    let offers = try files.map(offer)
    if let running = server {
      running.offer(offers)
      return status(running)
    }
    let disk = FileManager.default
    guard let caches = disk.urls(for: .cachesDirectory, in: .userDomainMask).first, let page = FsShareModule.page() else { throw fault("failed", "The page is missing") }
    let inbox = caches.appendingPathComponent("received", isDirectory: true).path
    try? disk.removeItem(atPath: inbox)
    try? disk.createDirectory(atPath: inbox, withIntermediateDirectories: true)
    let made: Server
    do {
      made = try Server(page: page, inbox: inbox, phone: phone) { [weak self] type, data in
        guard let self else { return }
        if type == "stopped" {
          self.locked { self.current = nil }
          self.keepScreenOn(false)
        }
        self.sendEvent("onServer", data.merging(["type": type]) { $1 })
      }
    } catch {
      throw fault("failed", "The phone doesn't open a port: \(error)")
    }
    made.offer(offers)
    locked { current = made }
    keepScreenOn(true)
    return status(made)
  }

  private static func page() -> String? {
    for home in [Bundle.main, Bundle(for: FsShareModule.self)] {
      if let own = home.url(forResource: "FsShare", withExtension: "bundle").flatMap(Bundle.init(url:)), let file = own.url(forResource: "fs-share-page", withExtension: "html") {
        return try? String(contentsOf: file, encoding: .utf8)
      }
    }
    return nil
  }

  private func status(_ s: Server) -> [String: Any] {
    ["port": s.port, "code": s.code, "addresses": s.addresses.map(\.asMap)]
  }

  private func offer(_ f: OfferedFile) throws -> Offer {
    Offer(key: f.key, file: f.uri.isEmpty ? nil : pathOf(f.uri), name: f.name, mime: f.mime, detail: f.detail, thumb: pathOf(f.thumb))
  }

  private func keepScreenOn(_ on: Bool) {
    DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = on }
  }
}

/// Nil for anything but a file.
private func pathOf(_ uri: String) -> String? {
  guard let url = URL(string: uri), url.isFileURL else { return nil }
  return url.path
}

private func fault(_ code: String, _ message: String) -> Exception { Exception(name: "FsShareError", description: message, code: code) }

/// A file with a subject for mail programs.
private final class SharedFile: NSObject, UIActivityItemSource {
  private let url: URL
  private let title: String

  init(_ url: URL, title: String) {
    self.url = url
    self.title = title
  }
  func activityViewControllerPlaceholderItem(_ controller: UIActivityViewController) -> Any { url }
  func activityViewController(_ controller: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? { url }
  func activityViewController(_ controller: UIActivityViewController, subjectForActivityType type: UIActivity.ActivityType?) -> String { title }
}
