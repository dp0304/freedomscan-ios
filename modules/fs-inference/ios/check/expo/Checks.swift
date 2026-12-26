import CryptoKit
import Foundation

/// The smallest thing that can be called a test framework: no XCTest without Xcode.
enum Checks {
  nonisolated(unsafe) static var failures = 0
  nonisolated(unsafe) static var only: String?

  static func group(_ name: String, _ work: () throws -> Void) {
    if let only, !name.contains(only) { return }
    let before = failures
    let start = DispatchTime.now().uptimeNanoseconds
    do { try work() } catch { fail("stopped by \(error)") }
    let ms = Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6
    print("\(failures == before ? "ok  " : "FAIL") \(name) (\(String(format: "%.0f", ms)) ms)")
  }

  static func fail(_ what: String) {
    failures += 1
    print("     ✗ \(what)")
  }
}

func check(_ ok: Bool, _ what: @autoclosure () -> String) {
  if !ok { Checks.fail(what()) }
}

func same<T: Equatable>(_ got: T, _ want: T, _ what: @autoclosure () -> String) {
  if got != want { Checks.fail("\(what()): \(String(describing: got).prefix(300)) instead of \(String(describing: want).prefix(300))") }
}

func sha256(_ bytes: some DataProtocol) -> String { SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined() }
