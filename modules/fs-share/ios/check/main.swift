// The cases of `ServerTest.kt` and `ZipTest.kt` for the Swift side. Not part of the app; runs on any Mac:
//   cd modules/fs-share/ios
//   swiftc -swift-version 5 -o /tmp/fs-check {Names,Files,Zip,Lan}.swift server/*.swift check/main.swift && /tmp/fs-check
// With `serve <folder> <page.html> <name>…` it only opens the page for these files, until "stop" comes in.
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
var failed = 0
func check(_ what: String, _ ok: Bool) {
  if !ok { failed += 1 }
  if !ok { print("FAILED: \(what)") }
}
let root = NSTemporaryDirectory() + "fs-check-\(randomHex(4))"
try FileManager.default.createDirectory(atPath: root + "/inbox", withIntermediateDirectories: true)
func file(_ bytes: [UInt8]) -> String {
  let path = "\(root)/\(randomHex(6))"
  FileManager.default.createFile(atPath: path, contents: Data(bytes))
  return path
}

let arguments = CommandLine.arguments
if arguments.count > 3, arguments[1] == "serve" {
  let print0 = { (type: String, data: [String: Any]) in print(type, data.map { "\($0)=\($1)" }.sorted().joined(separator: " ")) }
  let s = try Server(page: String(contentsOfFile: arguments[3], encoding: .utf8), inbox: root + "/inbox", phone: "iPhone 16", emit: print0)
  s.offer(arguments.dropFirst(4).map { Offer(key: $0, file: "\(arguments[2])/\($0)", name: $0, mime: "application/pdf", detail: "3 頁", thumb: nil) })
  print("READY \(s.port) \(s.code)")
  while let line = readLine(), line != "stop" {}
  s.stop()
  Thread.sleep(forTimeInterval: 0.5)
  exit(0)
}

// The server ------------------------------------------------------------------------------------

let said = NSLock()
var events: [(type: String, data: [String: Any])] = []
func heard(_ type: String, _ state: String? = nil) -> [[String: Any]] {
  said.lock()
  defer { said.unlock() }
  return events.filter { $0.type == type && (state == nil || $0.data["state"] as? String == state) }.map(\.data)
}
func until(_ seconds: Double = 3, _ done: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(seconds)
  while !done() {
    if Date() > end { return false }
    usleep(20_000)
  }
  return true
}
var lan = [Address(host: "192.168.7.7", kind: "wifi")]
let server = try Server(page: "<html nonce={{nonce}}>", inbox: root + "/inbox", phone: "Test \"phone\"", addressesNow: { lan }, idleMs: 1_500, tickSeconds: 0.1) { type, data in
  said.lock()
  events.append((type, data))
  said.unlock()
}

struct Answer {
  var status = 0
  var headers: [String: String] = [:]
  var body: [UInt8] = []
  var text: String { String(decoding: body, as: UTF8.self) }
}
func dial() -> Int32? {
  let fd = socket(AF_INET, SOCK_STREAM, 0)
  var on: Int32 = 1
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, 4)
  var at = sockaddr_in()
  at.sin_family = sa_family_t(AF_INET)
  at.sin_port = UInt16(server.port).bigEndian
  at.sin_addr.s_addr = UInt32(0x7F00_0001).bigEndian
  let ok = withUnsafePointer(to: &at) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
  if ok == 0 { return fd }
  close(fd)
  return nil
}
func say(_ fd: Int32, _ bytes: [UInt8]) {
  var at = 0
  while at < bytes.count {
    let n = bytes.withUnsafeBytes { send(fd, $0.baseAddress! + at, bytes.count - at, 0) }
    if n <= 0 { return }
    at += n
  }
}
func raw(_ text: String, _ body: [UInt8] = []) -> Answer {
  guard let fd = dial() else { return Answer() }
  defer { close(fd) }
  say(fd, Array(text.utf8) + body)
  var all: [UInt8] = []
  var buffer = [UInt8](repeating: 0, count: 65536)
  while true {
    let n = recv(fd, &buffer, buffer.count, 0)
    if n <= 0 { break }
    all += buffer[0..<n]
  }
  guard let end = Data(all).range(of: Data("\r\n\r\n".utf8)) else { return Answer() }
  let lines = String(decoding: all[0..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
  var a = Answer(status: Int(lines[0].split(separator: " ")[1])!, body: Array(all[end.upperBound...]))
  for l in lines.dropFirst() { a.headers[l.components(separatedBy: ": ")[0].lowercased()] = l.components(separatedBy: ": ").dropFirst().joined(separator: ": ") }
  return a
}
func ask(_ line: String, _ headers: [String] = [], _ body: [UInt8] = []) -> Answer {
  let length = line.hasPrefix("POST") ? "Content-Length: \(body.count)\r\n" : ""
  return raw("\(line) HTTP/1.1\r\nHost: 127.0.0.1:\(server.port)\r\n\(headers.map { $0 + "\r\n" }.joined())\(length)\r\n", body)
}
func offer(_ files: [(String, [UInt8])]) {
  server.offer(files.enumerated().map { Offer(key: "k\($0)", file: file($1.1), name: $1.0, mime: "application/pdf", detail: "2 頁", thumb: nil) })
}

let whole = (0..<300_000).map { UInt8(truncatingIfNeeded: $0 * 7) }
offer([("高二數學 期末考\"卷\".pdf", whole), ("b.pdf", [1, 2, 3])])
let page = ask("GET /")
let nonce = page.text.components(separatedBy: "nonce=").last!.dropLast()
check("the page opens without the code", page.status == 200 && page.headers["content-security-policy"]!.contains("'nonce-\(nonce)'"))
for path in ["/files", "/file/1", "/thumb/1", "/all.zip"] { check("\(path) needs the code", ask("GET \(path)").status == 401) }
check("sending needs the code", ask("POST /send?name=a.pdf", ["X-FS: 1"], [1]).status == 401)

let entered = ask("POST /enter", ["X-FS: 1", "User-Agent: Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537"], Array(server.code.utf8))
let me = "Cookie: " + (entered.headers["set-cookie"] ?? "").components(separatedBy: ";")[0]
check("the code opens it", entered.status == 200 && heard("enter").first?["computer"] as? String == "Windows · Chrome")
let list = ask("GET /files", [me]).text
check("the list: \(list)", list.contains("\"name\":\"高二數學 期末考_卷_.pdf\"") && list.contains("\"size\":300000") && list.contains("\"phone\":\"Test \\\"phone\\\"\"") && (try? JSONSerialization.jsonObject(with: Data(list.utf8))) != nil)
let got = ask("GET /file/1", [me])
check("a whole file", got.body == whole)
check("its name: \(got.headers["content-disposition"] ?? "")", got.headers["content-disposition"]!.hasSuffix("filename*=UTF-8''%E9%AB%98%E4%BA%8C%E6%95%B8%E5%AD%B8%20%E6%9C%9F%E6%9C%AB%E8%80%83_%E5%8D%B7_.pdf"))
let rest = ask("GET /file/1", [me, "Range: bytes=299990-", "If-Range: \(got.headers["etag"]!)"])
check("the end of a file", rest.status == 206 && rest.headers["content-range"] == "bytes 299990-299999/300000" && rest.body == Array(whole[299_990...]))
check("another file by now", ask("GET /file/1", [me, "Range: bytes=5-", "If-Range: \"old\""]).status == 200)
check("beyond the end", ask("GET /file/1", [me, "Range: bytes=300000-"]).status == 416)
check("nothing new", ask("GET /file/1", [me, "If-None-Match: \(got.headers["etag"]!)"]).status == 304)
let head = ask("HEAD /file/1", [me])
check("HEAD", head.headers["content-length"] == "300000" && head.body.isEmpty)
check("told", until { !heard("out", "done").isEmpty } && heard("out", "done")[0]["key"] as? String == "k0")

let zip = ask("GET /all.zip?name=%E6%88%91%E7%9A%84", [me])
check("ZIP", zip.headers["content-length"] == "\(zip.body.count)" && zip.headers["content-disposition"]!.hasSuffix("''%E6%88%91%E7%9A%84.zip"))

let sent = (0..<700_000).map { UInt8(truncatingIfNeeded: $0) }
for name in ["報告.docx", "../../../etc/passwd", "..%5C..%5Cx.pdf", "/data/a.pdf", "a%00b.pdf", "", "...", "gpj%E2%80%AEfdp.exe"] {
  let plain = name.unicodeScalars.map { $0.isASCII ? String($0) : Names.percent(String($0)) }.joined()
  check("sending \(name)", ask("POST /send?name=\(plain)", [me, "X-FS: 1"], sent).status == 200)
}
let landed = heard("in", "done").map { URL(string: $0["uri"] as! String)! }
check("harmless names: \(landed.map(\.lastPathComponent))", landed.map(\.lastPathComponent) == ["報告.docx", "passwd", "x.pdf", "a.pdf", "a_b.pdf", "file", "file", "gpjfdp.exe"])
for f in landed { check("inside the inbox, whole", f.deletingLastPathComponent().deletingLastPathComponent().path.hasSuffix("/inbox") && (try? Data(contentsOf: f)) == Data(sent)) }

let cut = dial()!
say(cut, Array("POST /send?name=a.pdf HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\n\(me)\r\nContent-Length: 1000\r\n\r\nabc".utf8))
usleep(100_000)
close(cut)
check("a broken upload is told", until { !heard("in", "broken").isEmpty })
usleep(50_000)
check("and leaves nothing behind", try! FileManager.default.contentsOfDirectory(atPath: root + "/inbox").count == landed.count)
let post = "POST /send?name=a HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\n\(me)\r\n"
check("too large for the phone", raw(post + "Content-Length: 9000000000000000\r\n\r\n").status == 507)
check("without a length", raw(post + "Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n").status == 411)
check("waits for the go-ahead", {
  let fd = dial()!
  defer { close(fd) }
  say(fd, Array((post + "Expect: 100-continue\r\nContent-Length: 2\r\n\r\n").utf8))
  var b = [UInt8](repeating: 0, count: 100)
  return String(decoding: b[0..<max(0, recv(fd, &b, 100, 0))], as: UTF8.self).hasPrefix("HTTP/1.1 100 ")
}())

for path in ["/../../etc/passwd", "/file/../../x", "/file/1/../2", "/%2e%2e/%2e%2e/etc/passwd", "/file/99", "/file/-1", "/file/1.pdf", "/favicon.ico", "/file/99999999999", "//evil", "/files/"] {
  check("no \(path)", ask("GET \(path)", [me]).status == 404)
}
check("another host in the line", raw("GET http://evil/ HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").status == 400)
check("rebinding", raw("GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n").status == 421)
check("no host", raw("GET / HTTP/1.1\r\n\r\n").status == 421)
check("a foreign form", ask("POST /enter", [], Array(server.code.utf8)).status == 403)
check("a foreign page", ask("POST /send?name=a", [me, "X-FS: 1", "Origin: http://evil.example"], [1]).status == 403)
for method in ["PUT", "DELETE", "OPTIONS", "TRACE"] { check(method, ask("\(method) /files", [me]).status == 405) }
check("https", raw("\u{16}\u{3}\u{1}hello").status == 400)
check("an endless head", raw("GET / HTTP/1.1\r\nX: \(String(repeating: "a", count: 20_000))\r\n\r\n").status == 431)
check("two lengths", raw("POST /enter HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FS: 1\r\nContent-Length: 6\r\nContent-Length: 7\r\n\r\n1234567").status == 400)

let bad = server.code == "123456" ? "654321" : "123456"
check("wrong tries", (1...5).map { _ in ask("POST /enter", ["X-FS: 1"], Array(bad.utf8)).status } == [403, 403, 403, 403, 429])
check("the right code has to wait as well", ask("POST /enter", ["X-FS: 1"], Array(server.code.utf8)).status == 429)

// Many at once: more than there are places.
let crowd = DispatchGroup()
var answers: [Int] = []
for _ in 0..<60 {
  Thread { [me] in
    let s = ask("GET /file/1", [me])
    said.lock()
    if s.status == 503 || s.body == whole { answers.append(s.status) }
    said.unlock()
    crowd.leave()
  }.start()
  crowd.enter()
}
crowd.wait()
check("a crowd: \(answers.count)", answers.count == 60 && answers.contains(200))

lan = [Address(host: "10.0.0.5", kind: "hotspot")]
check("another network", until { !heard("addresses").isEmpty })
let quiet = Date().addingTimeInterval(1.2)
// Looking at the list again and again does not keep it open.
while Date() < quiet {
  _ = ask("GET /files", [me])
  usleep(100_000)
}
check("closes by itself", until(1.5) { !heard("stopped").isEmpty } && heard("stopped")[0]["reason"] as? String == "idle" && dial() == nil)

// The gate --------------------------------------------------------------------------------------

var time: Int64 = 0
var codes: [String] = []
let gate = Gate(now: { time }) { codes.append($0) }
let firstCode = gate.code
func wrong(_ from: String) -> String { "\(gate.enter(from: from, given: gate.code == "000000" ? "111111" : "000000", computer: ""))" }
check("tries left", (1...4).map { _ in wrong("a") } == ["wrong(left: 4)", "wrong(left: 3)", "wrong(left: 2)", "wrong(left: 1)"])
check("then it waits", wrong("a") == "wait(seconds: 30)")
guard case .open(let token, _) = gate.enter(from: "b", given: firstCode, computer: "Mac") else { fatalError("the right code") }
check("a stolen cookie", gate.session(token, from: "b") != nil && gate.session(token, from: "c") == nil)
time += 30_000
check("longer and longer", wrong("a") == "wait(seconds: 60)")
for i in 1...19 { _ = wrong("x\(i)") }
check("another code", codes == [gate.code] && gate.code.count == 6 && gate.code != firstCode)
for i in 1...75 { _ = wrong("y\(i)") }
check("nobody new", gate.closed && "\(gate.enter(from: "z", given: gate.code, computer: ""))" == "wait(seconds: 900)" && gate.session(token, from: "b") != nil)

// Archives and names ------------------------------------------------------------------------------

let items = [ZipItem(file: file(whole), path: "考卷/數學 1.pdf"), ZipItem(file: file([]), path: "leer.txt"), ZipItem(file: file([104, 105]), path: "考卷/b.txt")]
let plan = try ZipPlan(items)
var counted = 0
try plan.save(root + "/out.zip") { counted += $0 }
var stream: [UInt8] = []
try plan.send({ stream.append(contentsOf: $0) }, onBytes: { _ in })
let saved = [UInt8](try Data(contentsOf: URL(fileURLWithPath: root + "/out.zip")))
check("both ways of writing give the same archive", saved == stream && Int64(saved.count) == plan.length && counted == 300_002)
func unzip(_ path: String) -> Int32 {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
  p.arguments = ["-I", "-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); sys.exit(0 if z.testzip() is None and z.namelist()==['考卷/數學 1.pdf','leer.txt','考卷/b.txt'] else 1)", path]
  try! p.run()
  p.waitUntilExit()
  return p.terminationStatus
}
check("others can read it", unzip(root + "/out.zip") == 0)
let big = file([])
truncate(big, 4_300_000_000)
let long = try ZipPlan([ZipItem(file: big, path: "big.bin"), ZipItem(file: file([1]), path: "after.txt")])
var length: Int64 = 0
var lastSize = 0
try long.send({ length += Int64($0.count); lastSize = $0.count }, onBytes: { _ in })
check("over 4 GB", length == long.length && lastSize == 98 + (46 + 7 + 20) + (46 + 9 + 12))

check("names", ["a/../b.pdf", "a:b.pdf. ", " . "].map { Names.safe($0) } == ["b.pdf", "a_b.pdf", "file"])
let longName = Names.safe(String(repeating: "長", count: 300) + ".pdf")
check("long names", longName.hasSuffix("長.pdf") && longName.utf8.count <= 180)
var taken = Set<String>()
check("names twice", ["A.pdf", "a.pdf", "a.pdf", "b"].map { Names.unique($0, &taken) } == ["A.pdf", "a (2).pdf", "a (3).pdf", "b"])
check("ranges", try! rangeOf("bytes=-10", size: 100) == 90...99 && rangeOf("bytes=50-1000", size: 100) == 50...99 && rangeOf("bytes=0-1,5-6", size: 100) == nil)
for bad in ["bytes=100-", "bytes=9-5", "bytes=-0", "bytes=99999999999999999999-"] { check(bad, (try? rangeOf(bad, size: 100)) == nil) }

try? FileManager.default.removeItem(atPath: root)
print(failed == 0 ? "All fine" : "\(failed) failed")
exit(failed == 0 ? 0 : 1)
