import Foundation

/// Why something in a folder of the user didn't work, in the words of `ShareErrorCode` in fs-share.ts.
struct FolderFault: Error {
  let code: String
  let message: String

  init(_ code: String, _ message: String) {
    self.code = code
    self.message = message
  }
}

/// A folder the user has chosen, addressed with plain paths like "發票/2026/a.pdf"; the same rules as
/// `Tree.kt`. What is in a folder is remembered for the length of a batch: a server is slow to list.
///
/// The folder belongs to another app (iCloud Drive, a server, a stick). Every access is coordinated, so
/// that this app learns what is new and never sees half a file.
final class Tree {
  struct Item {
    let url: URL
    /// Composed, as in the library: the disk may have "か" and "゛" where we say "が".
    let name: String
    let folder: Bool
    /// -1 when nobody knows.
    let size: Int64
    /// Only in the cloud: what is on the disk is a small ".a.pdf.icloud".
    let away: Bool
  }

  /// A copy that isn't finished yet. There is one at a time, so one name does: what an interrupted copy has
  /// left goes with the next one. iCloud doesn't send files with ".nosync" in their name.
  static let part = ".freedomscan.nosync"

  let root: URL
  private let scoped: Bool
  private let patience: Double
  private var listings: [String: [Item]] = [:]

  /// `patience`: how many seconds another app may keep us waiting for a file.
  init(_ root: URL, patience: Double = 60) {
    self.root = root
    self.patience = patience
    scoped = root.startAccessingSecurityScopedResource()
  }
  deinit {
    if scoped { root.stopAccessingSecurityScopedResource() }
  }

  /// Deleted in the Files app a folder stays there for some weeks, and the system still finds it for us.
  var deleted: Bool { root.pathComponents.contains { $0 == ".Trash" || $0 == ".Trashes" } }

  /// What is wrong with the folder itself, if anything.
  var trouble: FolderFault? {
    if deleted { return FolderFault("gone", "The folder was deleted") }
    guard let open = opendir(root.path) else {
      let forbidden = errno == EPERM || errno == EACCES
      return forbidden ? FolderFault("denied", "The app may not use this folder any more") : FolderFault("gone", "The folder is gone")
    }
    closedir(open)
    return nil
  }

  /// As the Files app calls it.
  var name: String {
    let plain = root.lastPathComponent
    // "On My iPhone" has an inner name that nobody knows.
    if plain == "File Provider Storage" { return Tree.phone }
    let shown = (try? root.resourceValues(forKeys: [.localizedNameKey]))?.localizedName ?? plain
    return shown == "com~apple~CloudDocs" ? "iCloud Drive" : shown.precomposedStringWithCanonicalMapping
  }

  private static let phone: String = {
    var about = utsname()
    uname(&about)
    let machine = withUnsafeBytes(of: &about.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    return machine.hasPrefix("iPad") ? "iPad" : "iPhone"
  }()

  // What is there -------------------------------------------------------------------------------

  private func list(_ folder: URL, fresh: Bool = false) throws -> [Item] {
    if !fresh, let known = listings[folder.path] { return known }
    let all = try coordinate { c, error, run in
      c.coordinate(readingItemAt: folder, options: .withoutChanges, error: error) { at in
        run { try FileManager.default.contentsOfDirectory(at: at, includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey]).compactMap(Tree.item) }
      }
    }
    listings[folder.path] = all
    return all
  }

  private static func item(_ url: URL) throws -> Item? {
    let name = url.lastPathComponent.precomposedStringWithCanonicalMapping
    // Neither ours nor the user's: computers leave the first one everywhere.
    if name == ".DS_Store" || name == part { return nil }
    if name.hasPrefix("."), name.hasSuffix(".icloud"), name.count > 8 { return Item(url: url, name: String(name.dropFirst().dropLast(7)), folder: false, size: -1, away: true) }
    let facts = try url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
    return Item(url: url, name: name, folder: facts.isDirectory == true, size: facts.fileSize.map(Int64.init) ?? -1, away: false)
  }

  /// Sticks and many servers don't tell "A.pdf" from "a.pdf".
  private func find(_ name: String, in folder: URL) throws -> Item? {
    let all = try list(folder)
    return all.first { $0.name == name } ?? all.first { $0.name.lowercased() == name.lowercased() }
  }

  /// Files with their sizes and folders in one folder ("" is the chosen one); nil when it isn't there.
  func files(_ path: String) throws -> [Item]? {
    guard let folder = path.isEmpty ? root : try folderOf(Tree.parts(path)[...], make: false) else { return nil }
    return try list(folder, fresh: true)
  }

  private static func parts(_ path: String) throws -> [String] {
    let parts = path.split(separator: "/").map(String.init)
    if parts.isEmpty || parts.contains(".") || parts.contains("..") { throw FolderFault("failed", "Not a path") }
    return parts
  }

  private func folderOf(_ parts: ArraySlice<String>, make: Bool) throws -> URL? {
    var at = root
    for part in parts {
      if let known = try find(part, in: at) {
        if !known.folder { throw FolderFault("failed", "A file is where a folder should be") }
        at = known.url
      } else if make {
        at = try self.make(part, in: at)
      } else {
        return nil
      }
    }
    return at
  }

  // What changes --------------------------------------------------------------------------------

  private func make(_ name: String, in folder: URL) throws -> URL {
    let url = folder.appendingPathComponent(name, isDirectory: true)
    try coordinate { c, error, run in
      c.coordinate(writingItemAt: url, options: [], error: error) { at in
        run { if mkdir(at.path, 0o755) != 0 { throw Trouble() } }
      }
    }
    listings[folder.path]?.append(Item(url: url, name: name, folder: true, size: -1, away: false))
    return url
  }

  /// The path it has now: with `replace` false an existing file of that name stays and ours gets a number.
  func copyIn(_ source: String, _ path: String, replace: Bool) throws -> String {
    let parts = try Tree.parts(path)
    let folder = try folderOf(parts.dropLast(), make: true)!
    var name = parts.last!
    var old: Item?
    if replace, let known = try find(name, in: folder), !known.folder {
      old = known
      name = known.name
    } else {
      var taken = Set(try list(folder).map { $0.name.lowercased() })
      name = Names.unique(name, &taken)
    }
    let target = old.flatMap { $0.away ? nil : $0.url } ?? folder.appendingPathComponent(name, isDirectory: false)
    try coordinate { c, error, run in
      c.coordinate(writingItemAt: target, options: .forReplacing, error: error) { at in
        run {
          // Never half a file under the real name, whatever happens to the stick or the phone.
          let home = at.deletingLastPathComponent().path
          let part = "\(home)/\(Tree.part)"
          defer { unlink(part) }
          let shared = try Tree.copy(source, part)
          try Tree.rename(part, at.path, over: old != nil)
          if let old, old.away { unlink(old.url.path) }
          if !shared { Tree.settle(home) }
        }
      }
    }
    listings[folder.path]?.removeAll { $0.name == name }
    listings[folder.path]?.append(Item(url: target, name: name, folder: false, size: FileFacts(target.path)?.size ?? -1, away: false))
    return (parts.dropLast() + [name]).joined(separator: "/")
  }

  /// The new path, or nil when it can't be done: then the caller copies and removes.
  func move(_ from: String, _ to: String) throws -> String? {
    let a = try Tree.parts(from)
    let b = try Tree.parts(to)
    guard let source = try folderOf(a.dropLast(), make: false), let item = try find(a.last!, in: source), !item.away else { return nil }
    let target = try folderOf(b.dropLast(), make: true)!
    let there = try find(b.last!, in: target)
    if let there, there.url != item.url { return nil }
    let next = target.appendingPathComponent(b.last!, isDirectory: item.folder)
    do {
      try coordinate { c, error, run in
        c.coordinate(writingItemAt: item.url, options: .forMoving, writingItemAt: next, options: .forReplacing, error: error) { old, new in
          run {
            // Only the capitals change: then the name in the way is our own.
            try Tree.rename(old.path, new.path, over: there != nil)
            c.item(at: old, didMoveTo: new)
          }
        }
      }
    } catch {
      listings = [:]
      return nil
    }
    if item.folder { listings = [:] }
    listings[source.path]?.removeAll { $0.url == item.url }
    listings[target.path]?.append(Item(url: next, name: b.last!, folder: item.folder, size: item.size, away: false))
    return b.joined(separator: "/")
  }

  /// A file that isn't there is fine; a folder of that name stays.
  func remove(_ path: String) throws {
    let parts = try Tree.parts(path)
    guard let folder = try folderOf(parts.dropLast(), make: false), let item = try find(parts.last!, in: folder), !item.folder else { return }
    try coordinate { c, error, run in
      c.coordinate(writingItemAt: item.away ? folder.appendingPathComponent(item.name) : item.url, options: .forDeleting, error: error) { at in
        run { if unlink(item.away ? item.url.path : at.path) != 0, errno != ENOENT { throw Trouble() } }
      }
    }
    listings[folder.path]?.removeAll { $0.url == item.url }
  }

  /// Removes a folder that has nothing in it any more. True when it is not there afterwards.
  func prune(_ path: String) throws -> Bool {
    let parts = try Tree.parts(path)
    guard let folder = try folderOf(parts.dropLast(), make: false), let item = try find(parts.last!, in: folder) else { return true }
    guard item.folder, try list(item.url, fresh: true).isEmpty else { return false }
    let empty: Bool = try coordinate { c, error, run in
      c.coordinate(writingItemAt: item.url, options: .forDeleting, error: error) { at in
        run {
          for left in [".DS_Store", Tree.part] { unlink("\(at.path)/\(left)") }
          // Takes only empty folders: what somebody puts in at this moment is safe.
          if rmdir(at.path) == 0 || errno == ENOENT { return true }
          if errno == ENOTEMPTY { return false }
          throw Trouble()
        }
      }
    }
    if empty { listings[folder.path]?.removeAll { $0.url == item.url } }
    return empty
  }

  // On the disk ---------------------------------------------------------------------------------

  /// Waits for other apps that are using the file right now. Not for ever: one that hangs must not hold up
  /// every other copy.
  private func coordinate<T>(_ begin: (NSFileCoordinator, NSErrorPointer, (() throws -> T) -> Void) -> Void) throws -> T {
    let coordinator = NSFileCoordinator()
    let enough = DispatchWorkItem { coordinator.cancel() }
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + patience, execute: enough)
    var refused: NSError?
    var result: Result<T, Error>?
    begin(coordinator, &refused) { work in
      enough.cancel()
      result = Result(catching: work)
    }
    enough.cancel()
    if let result { return try result.get() }
    throw refused ?? Trouble(ETIMEDOUT)
  }

  /// True when the copy shares its blocks with the original: that works on the phone's own disk, takes no
  /// time and no room.
  private static func copy(_ from: String, _ to: String) throws -> Bool {
    unlink(to)
    if clonefile(from, to, 0) == 0 { return true }
    let source = open(from, O_RDONLY)
    // (Moved or deleted a moment ago; the folder has nothing to do with it.)
    if source < 0 { throw FolderFault("failed", "The document isn't there") }
    defer { close(source) }
    let target = open(to, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
    if target < 0 { throw Trouble() }
    defer { close(target) }
    // Only what is in it: other attributes would lie next to it as "._a.pdf" on a stick.
    if fcopyfile(source, target, nil, copyfile_flags_t(COPYFILE_DATA)) != 0 { throw Trouble() }
    // Its date is nice to have; not every disk keeps one.
    var facts = stat()
    if fstat(source, &facts) == 0 {
      var times = [timeval(tv_sec: facts.st_mtimespec.tv_sec, tv_usec: 0), timeval(tv_sec: facts.st_mtimespec.tv_sec, tv_usec: 0)]
      futimes(target, &times)
    }
    // Sticks are pulled out as soon as we say that it is done.
    if fsync(target) != 0 { throw Trouble() }
    return false
  }

  /// The name of a new file has to reach the stick too.
  private static func settle(_ folder: String) {
    let fd = open(folder, O_RDONLY)
    if fd < 0 { return }
    fsync(fd)
    close(fd)
  }

  /// With `over` false nothing is ever written over, also when the file came a moment ago.
  private static func rename(_ from: String, _ to: String, over: Bool) throws {
    if !over {
      if renamex_np(from, to, UInt32(RENAME_EXCL)) == 0 { return }
      // Not every disk can do both at once.
      if errno != ENOTSUP && errno != EINVAL { throw Trouble() }
      var facts = stat()
      if lstat(to, &facts) == 0 { throw Trouble(EEXIST) }
    }
    if Darwin.rename(from, to) != 0 { throw Trouble() }
  }
}
