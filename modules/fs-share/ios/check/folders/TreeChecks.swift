import Foundation

nonisolated(unsafe) let files = FileManager.default

/// Files to copy from; the same disk as the first folders, another one than the images.
nonisolated(unsafe) var desk = URL(fileURLWithPath: "/")
nonisolated(unsafe) private var number = 0

/// Something the system has noted about the file.
private let note = "freedomscan.check"

func source(_ text: String) -> String { source(Data(text.utf8)) }
func source(_ data: Data) -> String {
  number += 1
  let url = desk.appendingPathComponent("source-\(number).pdf")
  try! data.write(to: url)
  // Not today: the date has to come along.
  try! files.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1_700_000_000)], ofItemAtPath: url.path)
  setxattr(url.path, note, "x", 1, 0, 0)
  return url.path
}

func fresh(_ name: String, in base: URL) -> URL {
  let url = base.appendingPathComponent(name, isDirectory: true)
  try? files.removeItem(at: url)
  try! files.createDirectory(at: url, withIntermediateDirectories: true)
  return url
}

func put(_ text: String, _ path: String, in folder: URL) {
  let url = folder.appendingPathComponent(path)
  try! files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
  try! Data(text.utf8).write(to: url)
}
func read(_ path: String, in folder: URL) -> String? { (try? Data(contentsOf: folder.appendingPathComponent(path))).map { String(decoding: $0, as: UTF8.self) } }

/// Everything in a folder and below, folders with a "/" at the end.
func everything(_ folder: URL) -> [String] {
  let found = (try? files.subpathsOfDirectory(atPath: folder.path)) ?? ["?"]
  return found.map { path in
    var isFolder: ObjCBool = false
    files.fileExists(atPath: folder.appendingPathComponent(path).path, isDirectory: &isFolder)
    return path.precomposedStringWithCanonicalMapping + (isFolder.boolValue ? "/" : "")
  }.sorted()
}

func faults(_ code: String, _ what: String, _ work: () throws -> Void) {
  do {
    try work()
    Checks.fail("\(what): no error")
  } catch let e as FolderFault {
    if e.code != code || e.message.count < 6 { Checks.fail("\(what): \(e.code) \"\(e.message)\" instead of \(code)") }
  } catch { Checks.fail("\(what): \(error) instead of \(code)") }
}

func shown(_ items: [Tree.Item]?) -> [String]? { items?.map { "\($0.name)\($0.folder ? "/" : " \($0.size)")" }.sorted() }

/// What `Tree` does with files and folders; on every kind of disk.
func treeChecks(_ place: String, _ base: URL) {
  Checks.group("\(place): new files") {
    let root = fresh("new", in: base)
    let tree = Tree(root)
    let a = source("first")
    same(try tree.copyIn(a, "發票/2026/a.pdf", replace: false), "發票/2026/a.pdf", "two folders deep")
    same(try tree.copyIn(source("second"), "發票/2026/a.pdf", replace: false), "發票/2026/a (2).pdf", "the name was taken")
    same(try tree.copyIn(source("third"), "發票/2026/A.PDF", replace: false), "發票/2026/A (3).PDF", "taken in small letters")
    put("theirs", "發票/2026/SCAN.PDF", in: root)
    same(try Tree(root).copyIn(a, "發票/2026/scan.pdf", replace: false), "發票/2026/scan (2).pdf", "taken in capitals")
    same(try tree.copyIn(a, "//發票//b.pdf", replace: false), "發票/b.pdf", "too many slashes")
    same(try tree.copyIn(a, "no extension", replace: false), "no extension", "at the top")
    try files.createDirectory(at: root.appendingPathComponent("x.pdf"), withIntermediateDirectories: true)
    let again = Tree(root)
    same(try again.copyIn(a, "x.pdf", replace: false), "x (2).pdf", "a folder has the name")
    same(try again.copyIn(a, "x.pdf", replace: true), "x (3).pdf", "a folder is not replaced")
    same(everything(root), ["no extension", "x (2).pdf", "x (3).pdf", "x.pdf/", "發票/", "發票/2026/", "發票/2026/A (3).PDF", "發票/2026/SCAN.PDF", "發票/2026/a (2).pdf", "發票/2026/a.pdf", "發票/2026/scan (2).pdf", "發票/b.pdf"].sorted(), "what is there")
    same(["a.pdf", "a (2).pdf", "A (3).PDF"].map { read("發票/2026/\($0)", in: root) }, ["first", "second", "third"], "what is in them")
    let date = try files.attributesOfItem(atPath: root.path + "/發票/b.pdf")[.modificationDate] as! Date
    check(abs(date.timeIntervalSince1970 - 1_700_000_000) <= 2, "the date came along: \(date)")
    // (A Mac marks every new file itself, so there is no use in looking for "._" files.)
    if place != "this disk" { same(getxattr(root.path + "/發票/b.pdf", note, nil, 0, 0, 0), -1, "its other attributes didn't: on a stick they would lie next to it as \"._b.pdf\"") }
    let big = Data((0..<3_000_001).map { UInt8(truncatingIfNeeded: $0 &* 31 >> 3) })
    _ = try tree.copyIn(source(big), "big.pdf", replace: false)
    check(try Data(contentsOf: root.appendingPathComponent("big.pdf")) == big, "three megabytes")
    same(try tree.copyIn(source(Data()), "empty.pdf", replace: false), "empty.pdf", "nothing in it")
  }

  Checks.group("\(place): names in every script") {
    let root = fresh("names", in: base)
    let tree = Tree(root)
    let composed = "が/é ñ 각.pdf".precomposedStringWithCanonicalMapping
    let decomposed = composed.decomposedStringWithCanonicalMapping
    check(Array(composed.utf8) != Array(decomposed.utf8), "two ways to write it")
    func bytes(_ text: String?) -> [UInt8] { Array((text ?? "").utf8) }
    same(bytes(try tree.copyIn(source("1"), composed, replace: false)), bytes(composed), "the path as it was given")
    // `mirror.ts` compares the names it gets with those of the library, letter by letter.
    same(bytes(try tree.files("")?.first?.name), bytes("が"), "the folder in the list")
    same(bytes(try tree.files("が")?.first?.name), bytes("é ñ 각.pdf".precomposedStringWithCanonicalMapping), "the file in the list")
    same(try Tree(root).copyIn(source("2"), decomposed, replace: true).precomposedStringWithCanonicalMapping, composed, "the other way to write it is the same file")
    same(everything(root), ["が/", composed], "still one file")
    same(read(composed, in: root), "2", "replaced")
    let long = String(repeating: "長", count: 70) + ".pdf"
    same(try tree.copyIn(source("long"), long, replace: false), long, "214 bytes")
    for odd in ["a & b's #1 100%.pdf", "😀.pdf", " space.pdf", "..two.pdf"] { same(try tree.copyIn(source(odd), "odd/\(odd)", replace: false), "odd/\(odd)", "as it is") }
    same(try tree.files("odd")?.count, 4, "odd names")
  }

  Checks.group("\(place): replaced files") {
    let root = fresh("replaced", in: base)
    let tree = Tree(root)
    _ = try tree.copyIn(source(String(repeating: "long ", count: 5000)), "a/b.pdf", replace: false)
    same(try tree.copyIn(source("short"), "a/b.pdf", replace: true), "a/b.pdf", "same name")
    same(read("a/b.pdf", in: root), "short", "nothing of the old one is left")
    same(try tree.copyIn(source("new"), "a/c.pdf", replace: true), "a/c.pdf", "nothing to replace")
    put("theirs", "Rechnung.pdf", in: root)
    same(try Tree(root).copyIn(source("ours"), "rechnung.PDF", replace: true), "Rechnung.pdf", "keeps the name it has")
    same(everything(root), ["Rechnung.pdf", "a/", "a/b.pdf", "a/c.pdf"], "what is there")
    same(read("Rechnung.pdf", in: root), "ours", "replaced")
    same(shown(try tree.files("a")), ["b.pdf 5", "c.pdf 3"], "the sizes")
    // A disk that tells capitals from small letters can have both.
    put("capitals", "S.pdf", in: root)
    put("small", "s.pdf", in: root)
    let both = read("S.pdf", in: root) == "capitals"
    for name in ["S.pdf", "s.pdf"] { same(try Tree(root).copyIn(source(name), name, replace: true), both ? name : "S.pdf", "the one with exactly this name") }
    same([read("S.pdf", in: root), read("s.pdf", in: root)], both ? ["S.pdf", "s.pdf"] : ["s.pdf", "s.pdf"], "and not the other")
  }

  Checks.group("\(place): moved and renamed") {
    let root = fresh("moved", in: base)
    let tree = Tree(root)
    for (i, name) in ["a.pdf", "b.pdf", "x/c.pdf"].enumerated() { _ = try tree.copyIn(source("\(i)"), name, replace: false) }
    same(try tree.move("a.pdf", "new.pdf"), "new.pdf", "another name")
    same(try tree.move("new.pdf", "y/z/a.pdf"), "y/z/a.pdf", "into a folder that wasn't there")
    same(try tree.move("y/z/a.pdf", "x/c.pdf"), nil, "never over another file")
    same(try tree.move("y/z/a.pdf", "x/C.pdf"), nil, "nor over one that a stick takes for the same")
    same(try tree.move("nothing.pdf", "q.pdf"), nil, "not there")
    same(try tree.move("no/folder.pdf", "q.pdf"), nil, "its folder isn't there")
    same(try tree.move("b.pdf", "B.pdf"), "B.pdf", "only the capitals")
    same(try tree.move("B.pdf", "B.pdf"), "B.pdf", "to where it is")
    same(everything(root), ["B.pdf", "x/", "x/c.pdf", "y/", "y/z/", "y/z/a.pdf"], "what is there")
    same([read("B.pdf", in: root), read("x/c.pdf", in: root), read("y/z/a.pdf", in: root)], ["1", "2", "0"], "what is in them")
    same(try tree.move("x", "y/x"), "y/x", "a folder")
    same(try tree.copyIn(source("3"), "x/c.pdf", replace: false), "x/c.pdf", "the old place is free")
    same(try tree.copyIn(source("4"), "y/x/c.pdf", replace: false), "y/x/c (2).pdf", "the new one isn't")
  }

  Checks.group("\(place): removed, empty folders") {
    let root = fresh("removed", in: base)
    let tree = Tree(root)
    for name in ["a/b/c.pdf", "a/d.pdf", "e.pdf"] { _ = try tree.copyIn(source("x"), name, replace: false) }
    try tree.remove("a/b/c.pdf")
    try tree.remove("a/b/c.pdf")
    try tree.remove("no/folder.pdf")
    try tree.remove("a")
    same(everything(root), ["a/", "a/b/", "a/d.pdf", "e.pdf"], "the file, and never a folder")
    same(try tree.prune("a"), false, "something is in it")
    same(try tree.prune("e.pdf"), false, "a file")
    same(try tree.prune("a/b"), true, "empty")
    same(try tree.prune("a/b"), true, "gone already")
    same(try tree.prune("no/such/folder"), true, "never was")
    try tree.remove("a/d.pdf")
    put("", "a/.DS_Store", in: root)
    put("", "a/\(Tree.part)", in: root)
    same(try tree.files("a")?.count, 0, "what computers leave behind doesn't count")
    same(try tree.prune("a"), true, "nor does it keep a folder")
    same(everything(root), ["e.pdf"], "what is there")
    put("theirs", "f/.hidden", in: root)
    same(try Tree(root).prune("f"), false, "a hidden file of somebody else does")
  }

  Checks.group("\(place): lists, and things that are no paths") {
    let root = fresh("lists", in: base)
    put("12345", "a.pdf", in: root)
    put("1", "f/g/h.pdf", in: root)
    let tree = Tree(root)
    same(shown(try tree.files("")), ["a.pdf 5", "f/"], "the folder itself")
    same(shown(try tree.files("f/g")), ["h.pdf 1"], "a folder in it")
    same(shown(try tree.files("f/x")), nil, "not there")
    put("new", "b.pdf", in: root)
    same(shown(try tree.files("")), ["a.pdf 5", "b.pdf 3", "f/"], "always looked up")
    faults("failed", "a file is no folder") { _ = try tree.files("a.pdf") }
    for path in ["", "/", ".", "../x.pdf", "f/../../x.pdf", "f/./x.pdf"] {
      faults("failed", "copied to \"\(path)\"") { _ = try tree.copyIn(source("x"), path, replace: true) }
      faults("failed", "removed \"\(path)\"") { try tree.remove(path) }
      faults("failed", "pruned \"\(path)\"") { _ = try tree.prune(path) }
      faults("failed", "moved \"\(path)\"") { _ = try tree.move(path, "y.pdf") }
    }
    faults("failed", "a file where a folder should be") { _ = try tree.copyIn(source("x"), "a.pdf/b.pdf", replace: false) }
    same(everything(root), ["a.pdf", "b.pdf", "f/", "f/g/", "f/g/h.pdf"], "nothing has happened")
  }
}

/// `Folders` around it, while other programs work in the same folder.
func sharedChecks(_ place: String, _ base: URL, _ marks: URL) {
  Checks.group("\(place): others work in the folder too") {
    let root = fresh("shared", in: base)
    let folders = Folders(file: marks)
    let uri = try folders.keep(root).uri
    _ = try folders.use(uri) { try $0.copyIn(source("ours"), "a.pdf", replace: false) }
    // Within the time in which nobody looks again:
    put("theirs", "b.pdf", in: root)
    same(try folders.use(uri) { try $0.copyIn(source("ours"), "b.pdf", replace: false) }, "b (2).pdf", "a file that came a moment ago keeps its name")
    same(read("b.pdf", in: root), "theirs", "and what is in it")
    _ = try folders.use(uri) { try $0.copyIn(source("1"), "x/a.pdf", replace: false) }
    try files.removeItem(at: root.appendingPathComponent("x"))
    same(try folders.use(uri) { try $0.copyIn(source("2"), "x/a.pdf", replace: true) }, "x/a.pdf", "a folder that went a moment ago is made again")
    same(read("x/a.pdf", in: root), "2", "with the file")
    try files.removeItem(at: root.appendingPathComponent("a.pdf"))
    try folders.use(uri) { try $0.remove("a.pdf") }
    same(try folders.use(uri) { try $0.move("a.pdf", "c.pdf") }, nil, "a file that went a moment ago")
    same(everything(root), ["b (2).pdf", "b.pdf", "x/", "x/a.pdf"], "what is there")
  }
}
