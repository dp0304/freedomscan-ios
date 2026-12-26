import Foundation

/// The folders the user has chosen, and the permission to come back to them after a restart. The app's
/// settings keep an address like "folder://<id>". What the system needs to find the folder again, also under
/// a new name or in another place, is kept here: it changes, the address doesn't.
///
/// Not for several threads at once: the module does everything on one queue, hence `@unchecked`.
final class Folders: @unchecked Sendable {
  private static let scheme = "folder://"

  private let file: URL
  private let memory: Int64
  private let patience: Double
  private var tree: Tree?
  private var address = ""
  private var used: Int64 = 0

  /// `memory`: how many milliseconds a listing counts without looking again. The user can change the folder at
  /// any time.
  init(file: URL = Folders.standard, memory: Int64 = 5_000, patience: Double = 60) {
    self.file = file
    self.memory = memory
    self.patience = patience
  }

  static let standard = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("fs-share/folders.plist")

  // Which there are -----------------------------------------------------------------------------

  /// From the picker. The same folder always gets the same address.
  func keep(_ url: URL) throws -> (uri: String, name: String) {
    let tree = Tree(url)
    if let trouble = tree.trouble { throw trouble }
    let mark = try Folders.mark(url)
    var all = marks
    let place = Folders.plain(url)
    let id = all.first { Folders.resolve($0.value).map { Folders.plain($0.url) } == place }?.key ?? UUID().uuidString.lowercased()
    all[id] = mark
    try save(all)
    return (Folders.scheme + id, tree.name)
  }

  /// Gives the permission back.
  func leave(_ uri: String) {
    if uri == address { tree = nil }
    var all = marks
    if all.removeValue(forKey: Folders.id(uri)) != nil { try? save(all) }
  }

  /// Nil when it is gone or may not be used any more.
  func name(_ uri: String) -> String? {
    guard let tree = try? open(uri), tree.trouble == nil else { return nil }
    return tree.name
  }

  // Work in one of them -------------------------------------------------------------------------

  func use<T>(_ uri: String, _ work: (Tree) throws -> T) throws -> T {
    defer { used = uptime() }
    do {
      if let tree, uri == address, uptime() - used < memory {
        do { return try work(tree) } catch let error where !(error is FolderFault) && !Folders.full(error) {
          // Something has moved since we looked: once more with fresh eyes.
        }
      }
      let fresh = try open(uri)
      tree = fresh
      address = uri
      return try work(fresh)
    } catch let fault as FolderFault {
      throw fault
    } catch {
      tree = nil
      if Folders.full(error) { throw FolderFault("space", "No room left") }
      if let trouble = try open(uri).trouble { throw trouble }
      let reason = (error as? Trouble).map { String(cString: strerror($0.number)) } ?? error.localizedDescription
      throw FolderFault("failed", "The folder can't be written: \(reason)")
    }
  }

  private static func full(_ error: Error) -> Bool { (error as? Trouble)?.full == true }

  private func open(_ uri: String) throws -> Tree {
    let id = Folders.id(uri)
    guard let mark = marks[id], let found = Folders.resolve(mark) else { throw FolderFault("gone", "The folder is gone") }
    let tree = Tree(found.url, patience: patience)
    if tree.deleted { throw FolderFault("gone", "The folder was deleted") }
    // It has moved or got another name: the next time the system may not find it with the old one.
    if found.stale, let new = try? Folders.mark(found.url) {
      var all = marks
      all[id] = new
      try? save(all)
    }
    return tree
  }

  // What is kept --------------------------------------------------------------------------------

  private static func id(_ uri: String) -> String { uri.hasPrefix(scheme) ? String(uri.dropFirst(scheme.count)) : "" }

  /// On an iPhone the permission is always part of it.
  private static func mark(_ url: URL) throws -> Data {
    try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
  }

  private static func resolve(_ mark: Data) -> (url: URL, stale: Bool)? {
    var stale = false
    // `Tree` starts and ends the access itself.
    guard let url = try? URL(resolvingBookmarkData: mark, options: [.withoutUI, .withoutImplicitStartAccessing], relativeTo: nil, bookmarkDataIsStale: &stale) else { return nil }
    return (url, stale)
  }

  /// A damaged list is like none: the user is asked for the folder again.
  private var marks: [String: Data] {
    guard let data = try? Data(contentsOf: file) else { return [:] }
    return (try? PropertyListDecoder().decode([String: Data].self, from: data)) ?? [:]
  }

  private func save(_ marks: [String: Data]) throws {
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try PropertyListEncoder().encode(marks).write(to: file, options: .atomic)
  }

  // Which are ours ------------------------------------------------------------------------------

  /// The library lies in the app's own folder, and that one is in the Files app too. Copies must not go there:
  /// removing a copy would remove the document.
  static func isOwn(_ url: URL) -> Bool {
    let home = plain(URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true))
    let place = plain(url)
    return place == home || place.hasPrefix(home + "/")
  }

  /// The system gives the same place with and without "/private".
  private static func plain(_ url: URL) -> String {
    let path = url.standardizedFileURL.path
    return path.hasPrefix("/private/") ? String(path.dropFirst(8)) : path
  }
}

/// When the user leaves the app in the middle of a copy, the system would stop us with a file of another app in
/// our hands. This asks for the time to finish.
func awake<T>(_ work: () throws -> T) rethrows -> T {
  let done = DispatchSemaphore(value: 0)
  ProcessInfo.processInfo.performExpiringActivity(withReason: "freedomscan.folders") { expired in
    // The first call holds the app awake; the second one says that there is no more time.
    if expired { done.signal() } else { done.wait() }
  }
  defer { done.signal() }
  return try work()
}
