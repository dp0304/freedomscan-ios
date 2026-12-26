import Foundation

/// Hears what the app that owns a folder would hear.
private final class Owner: NSObject, NSFilePresenter, @unchecked Sendable {
  let presentedItemURL: URL?
  let presentedItemOperationQueue = OperationQueue()
  private let lock = NSLock()
  private var all: [String] = []

  init(_ folder: URL) {
    presentedItemURL = folder
    super.init()
    NSFileCoordinator.addFilePresenter(self)
  }
  func end() { NSFileCoordinator.removeFilePresenter(self) }

  private func note(_ text: String) { lock.withLock { all.append(text) } }
  func presentedSubitemDidChange(at url: URL) { note("changed \(url.lastPathComponent)") }
  func presentedSubitem(at old: URL, didMoveTo new: URL) { note("moved \(old.lastPathComponent) to \(new.lastPathComponent)") }

  func heard(_ text: String) -> Bool {
    for _ in 0..<150 {
      if lock.withLock({ all.contains(text) }) { return true }
      usleep(20_000)
    }
    return false
  }
}

/// Another app that has a file in its hands until `free`.
private final class Holder: @unchecked Sendable {
  private let free = DispatchSemaphore(value: 0)
  init(_ url: URL) {
    let has = DispatchSemaphore(value: 0)
    Thread.detachNewThread { [free] in
      NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: nil) { _ in
        has.signal()
        free.wait()
      }
    }
    has.wait()
  }
  func letGo() { free.signal() }
}

func folderChecks(_ base: URL, _ marks: URL) {
  Checks.group("an address for every folder") {
    let one = fresh("Scans 發票", in: base)
    let two = fresh("Second", in: base)
    let folders = Folders(file: marks)
    let a = try folders.keep(one)
    let b = try folders.keep(two)
    check(a.uri.hasPrefix("folder://") && a.uri != b.uri, "\(a.uri) \(b.uri)")
    same([a.name, b.name], ["Scans 發票", "Second"], "their names")
    same(try folders.keep(one).uri, a.uri, "the same folder chosen again")
    same(try folders.keep(URL(fileURLWithPath: one.path + "/../Scans 發票/")).uri, a.uri, "written in another way")
    // The app was started again.
    let later = Folders(file: marks)
    same(later.name(a.uri), "Scans 發票", "after a restart")
    _ = try later.use(a.uri) { try $0.copyIn(source("1"), "a.pdf", replace: false) }
    same(read("a.pdf", in: one), "1", "the right folder")
    same(everything(two), [], "and not the other one")
    let moved = base.appendingPathComponent("else/Renamed", isDirectory: true)
    try? files.removeItem(at: moved)
    try files.createDirectory(at: moved.deletingLastPathComponent(), withIntermediateDirectories: true)
    try files.moveItem(at: one, to: moved)
    same(later.name(a.uri), "Renamed", "found under its new name in its new place")
    _ = try later.use(a.uri) { try $0.copyIn(source("2"), "b.pdf", replace: false) }
    same(everything(moved), ["a.pdf", "b.pdf"], "copies go there")
    // Another one took its place, as when a backup is played back. The old bookmark knew neither: looking into
    // the folder has to have renewed it.
    try files.removeItem(at: moved)
    try files.createDirectory(at: moved, withIntermediateDirectories: true)
    same(Folders(file: marks).name(a.uri), "Renamed", "a new folder with that name in that place")
    same(try later.keep(moved).uri, a.uri, "still the same folder")
    _ = try later.use(a.uri) { try $0.files("") }
    later.leave(a.uri)
    same([later.name(a.uri), later.name(b.uri)], [nil, "Second"], "given back")
    faults("gone", "a folder that was given back a moment ago") { _ = try later.use(a.uri) { try $0.files("") } }
    faults("gone", "an address of Android") { _ = try folders.use("content://com.android.externalstorage.documents/tree/primary%3ADocuments") { try $0.files("") } }
    same(folders.name(""), nil, "no address")
    try Data("damaged".utf8).write(to: marks)
    same(Folders(file: marks).name(b.uri), nil, "a damaged list")
    check(try Folders(file: marks).keep(two).uri.hasPrefix("folder://"), "starts from nothing")
  }

  Checks.group("a folder that is gone, or closed to us") {
    let root = fresh("Going", in: base)
    let folders = Folders(file: marks)
    let uri = try folders.keep(root).uri
    _ = try folders.use(uri) { try $0.copyIn(source("1"), "a/b.pdf", replace: false) }
    let trash = fresh(".Trash", in: base).appendingPathComponent("Going")
    try files.moveItem(at: root, to: trash)
    faults("gone", "deleted a moment ago") { _ = try folders.use(uri) { try $0.copyIn(source("2"), "c.pdf", replace: false) } }
    same(folders.name(uri), nil, "in the trash is gone")
    faults("gone", "listed from the trash") { _ = try Folders(file: marks).use(uri) { try $0.files("") } }
    same(everything(trash), ["a/", "a/b.pdf"], "nothing more was put into it")
    faults("gone", "chosen in the trash") { _ = try folders.keep(trash) }
    try files.moveItem(at: trash, to: root)
    same(folders.name(uri), "Going", "taken out again")
    same(try folders.use(uri) { try $0.copyIn(source("2"), "a/b.pdf", replace: false) }, "a/b (2).pdf", "and in use")

    chmod(root.path, 0)
    faults("denied", "a new file where we may not look") { _ = try folders.use(uri) { try $0.copyIn(source("3"), "d.pdf", replace: false) } }
    faults("denied", "a list") { _ = try folders.use(uri) { try $0.files("") } }
    same(folders.name(uri), nil, "no name either")
    chmod(root.path, 0o555)
    same(folders.name(uri), "Going", "a folder that can only be read")
    faults("failed", "takes nothing") { _ = try folders.use(uri) { try $0.copyIn(source("3"), "d.pdf", replace: false) } }
    chmod(root.path, 0o755)
    same(everything(root), ["a/", "a/b (2).pdf", "a/b.pdf"], "nothing half done")

    // `mirror.ts` goes on with the next file after "failed" and stops for everything else.
    faults("failed", "a document that was moved a moment ago") { _ = try folders.use(uri) { try $0.copyIn(desk.path + "/nothing.pdf", "e.pdf", replace: false) } }
    faults("failed", "a folder instead of a document") { _ = try folders.use(uri) { try $0.copyIn("", "e.pdf", replace: false) } }
    try files.removeItem(at: root)
    faults("gone", "removed for good") { try folders.use(uri) { try $0.remove("a/b.pdf") } }
    same(folders.name(uri), nil, "no name")
  }

  Checks.group("documents that are only in the cloud") {
    let root = fresh("Cloud", in: base)
    let tree = Tree(root)
    put("placeholder", ".a.pdf.icloud", in: root)
    put("placeholder", ".b.pdf.icloud", in: root)
    put("placeholder", ".c.pdf.icloud", in: root)
    put("x", ".icloud", in: root)
    same(shown(try tree.files("")), [".icloud 1", "a.pdf -1", "b.pdf -1", "c.pdf -1"], "under their real names, size unknown")
    same(try tree.copyIn(source("new"), "a.pdf", replace: false), "a (2).pdf", "the name is taken")
    same(try tree.copyIn(source("newer"), "a.pdf", replace: true), "a.pdf", "replaced")
    try tree.remove("b.pdf")
    same(try tree.move("c.pdf", "d.pdf"), nil, "can't be moved, so the app copies it again")
    same(everything(root), [".c.pdf.icloud", ".icloud", "a (2).pdf", "a.pdf"], "what is there")
    same(read("a.pdf", in: root), "newer", "the new one")
  }

  Checks.group("the app that owns the folder hears of it") {
    let root = fresh("Owned", in: base)
    let owner = Owner(root)
    defer { owner.end() }
    let tree = Tree(root)
    _ = try tree.copyIn(source("1"), "a.pdf", replace: false)
    check(owner.heard("changed a.pdf"), "a new file")
    _ = try tree.copyIn(source("1"), "sub/b.pdf", replace: false)
    check(owner.heard("changed sub") && owner.heard("changed b.pdf"), "a new folder with a file")
    _ = try tree.move("a.pdf", "c.pdf")
    check(owner.heard("moved a.pdf to c.pdf"), "a new name")
  }

  Checks.group("another app has the file in its hands") {
    let root = fresh("Held", in: base)
    put("old", "a.pdf", in: root)
    let folders = Folders(file: marks, patience: 0.4)
    let uri = try folders.keep(root).uri
    /// Whatever we want there has to wait until the other one is done.
    func waits(_ what: String, for path: String, _ work: (Tree) throws -> Void) {
      let other = Holder(root.appendingPathComponent(path))
      DispatchQueue.global().asyncAfter(deadline: .now() + 0.2) { other.letGo() }
      let start = uptime()
      do { try folders.use(uri, work) } catch { Checks.fail("\(what): \(error)") }
      check(uptime() - start >= 190, "\(what) didn't wait: \(uptime() - start) ms")
    }
    waits("a newer copy", for: "a.pdf") { same(try $0.copyIn(source("new"), "a.pdf", replace: true), "a.pdf", "its name") }
    _ = try folders.use(uri) { try $0.copyIn(source("x"), "m.pdf", replace: false) }
    waits("a new name", for: "m.pdf") { same(try $0.move("m.pdf", "sub/n.pdf"), "sub/n.pdf", "its name") }
    waits("a list", for: "sub") { same(shown(try $0.files("sub")), ["n.pdf 1"], "what is in it") }
    waits("removing", for: "sub/n.pdf") { try $0.remove("sub/n.pdf") }
    waits("removing a folder", for: "sub") { same(try $0.prune("sub"), true, "gone") }
    waits("a new folder", for: "fresh") { same(try $0.copyIn(source("y"), "fresh/y.pdf", replace: false), "fresh/y.pdf", "its name") }
    same(everything(root), ["a.pdf", "fresh/", "fresh/y.pdf"], "what is there")
    let slow = Holder(root.appendingPathComponent("a.pdf"))
    let second = uptime()
    faults("failed", "one that never lets go") { _ = try folders.use(uri) { try $0.copyIn(source("newer"), "a.pdf", replace: true) } }
    check(uptime() - second < 3_000, "not for ever: \(uptime() - second) ms")
    same(try folders.use(uri) { try $0.copyIn(source("other"), "b.pdf", replace: false) }, "b.pdf", "other files go on")
    slow.letGo()
    same(read("a.pdf", in: root), "new", "the file is as it was")
  }

  Checks.group("a folder of the app itself is recognised") {
    let home = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)
    check(Folders.isOwn(home.appendingPathComponent("Documents/Freedomscan/發票")), "in the library")
    check(Folders.isOwn(home), "all of it")
    check(Folders.isOwn(URL(fileURLWithPath: "/private" + home.standardizedFileURL.path.replacingOccurrences(of: "/private/", with: "/") + "/Documents")), "the way the picker gives it")
    check(!Folders.isOwn(home.deletingLastPathComponent().appendingPathComponent(home.lastPathComponent + "2")), "a neighbour")
    check(!Folders.isOwn(base), "somewhere else")
    same(Tree(fresh("File Provider Storage", in: base)).name, "iPhone", "\"On My iPhone\"")
  }

  Checks.group("a whole library") {
    let root = fresh("Library", in: base)
    let folders = Folders(file: marks)
    let uri = try folders.keep(root).uri
    let page = source(Data(repeating: 7, count: 400_000))
    let start = uptime()
    for i in 0..<1500 { _ = try awake { try folders.use(uri) { try $0.copyIn(page, "Folder \(i % 30)/2026/Document \(i).pdf", replace: false) } } }
    let copied = uptime()
    var there = 0
    for i in 0..<30 { there += try folders.use(uri) { try $0.files("Folder \(i)/2026") }?.count ?? 0 }
    same(there, 1500, "all there")
    // Otherwise every document would be on the phone twice.
    same(block(root.appendingPathComponent("Folder 7/2026/Document 7.pdf").path), block(page), "a copy on the phone itself shares its room with the original")
    print("     1500 documents of 400 KB copied in \(copied - start) ms, listed again in \(uptime() - copied) ms")
  }
}

/// Where on the disk a file begins; nil when nobody says.
private func block(_ path: String) -> off_t? {
  let file = open(path, O_RDONLY)
  defer { close(file) }
  var place = log2phys(l2p_flags: 0, l2p_contigbytes: 1, l2p_devoffset: 0)
  return fcntl(file, F_LOG2PHYS_EXT, &place) == 0 ? place.l2p_devoffset : nil
}

/// A stick with little room. Afterwards it is filled for `goneChecks`.
func fullChecks(_ place: String, _ base: URL, _ marks: URL) {
  Checks.group("\(place): no room left") {
    let root = fresh("full", in: base)
    let folders = Folders(file: marks)
    let uri = try folders.keep(root).uri
    let page = source(Data(repeating: 1, count: 1_500_000))
    var copies = 0
    faults("space", "when it is full") { while copies < 100 { _ = try folders.use(uri) { try $0.copyIn(page, "\(copies).pdf", replace: false) }; copies += 1 } }
    check(copies > 1 && copies < 20, "\(copies) copies")
    let left = everything(root)
    same(left.count, copies, "nothing is left of the one that didn't fit: \(left)")
    same(try folders.use(uri) { try $0.files("") }?.allSatisfy { $0.size == 1_500_000 }, true, "the others are whole")
    faults("space", "nor does a larger one fit over an old one") { _ = try folders.use(uri) { try $0.copyIn(source(Data(repeating: 2, count: 3_500_000)), "0.pdf", replace: true) } }
    same((try? Data(contentsOf: root.appendingPathComponent("0.pdf")))?.first, 1, "the old one is still there")
    try folders.use(uri) { try $0.remove("0.pdf") }
    same(try folders.use(uri) { try $0.copyIn(page, "new.pdf", replace: false) }, "new.pdf", "after making room")
    try files.removeItem(at: root)
  }
}

/// The stick is out, and then in again; each in a new start of the program.
func stickChecks(_ base: URL, _ marks: URL, _ note: URL, _ step: String) {
  Checks.group("a stick: \(step)") {
    let folders = Folders(file: marks)
    if step == "chosen" {
      let kept = try folders.keep(fresh("Backup", in: base))
      same(kept.name, "Backup", "its name")
      _ = try folders.use(kept.uri) { try $0.copyIn(source("1"), "a.pdf", replace: false) }
      return try Data(kept.uri.utf8).write(to: note)
    }
    let uri = String(decoding: try Data(contentsOf: note), as: UTF8.self)
    if step == "pulled out" {
      same(folders.name(uri), nil, "no name")
      faults("gone", "a copy") { _ = try folders.use(uri) { try $0.copyIn(source("2"), "b.pdf", replace: false) } }
    } else {
      same(folders.name(uri), "Backup", "known again")
      same(try folders.use(uri) { try $0.copyIn(source("2"), "b.pdf", replace: false) }, "b.pdf", "goes on")
      same(everything(base.appendingPathComponent("Backup")), ["a.pdf", "b.pdf"], "what is on it")
    }
  }
}
