/// What went wrong. The raw values are `InferenceError.code` in `src/native/inference.ts`.
enum Problem: String, CaseIterable, Sendable {
  /// Arguments that make no sense.
  case input
  /// The picture is missing or cannot be decoded.
  case image
  /// The model is missing, damaged or unknown.
  case model
  /// The network cannot work with this input.
  case run
  case memory
  case write
  case cancelled
  /// ONNX Runtime does not work on this device.
  case unavailable
}

struct InferenceError: Error, Sendable {
  let problem: Problem
  let message: String

  init(_ problem: Problem, _ message: String) {
    self.problem = problem
    self.message = message
  }

  static let cancelled = InferenceError(.cancelled, "cancelled")
}

func require(_ condition: Bool, _ message: @autoclosure () -> String) throws {
  if !condition { throw InferenceError(.input, message()) }
}

/// Every error gets a code.
func problem(of error: Error) -> Problem { (error as? InferenceError)?.problem ?? .run }

// Swift ends the app where a number does not fit into the type it is converted to, and where a sum
// overflows. So everything that comes from JavaScript or out of a network goes through these.

/// Positions and sizes beyond this are mistakes. Leaves room for arithmetic in both directions.
let farAway = 1_000_000.0

func isNear(_ values: Double...) -> Bool { values.allSatisfy { abs($0) <= farAway } } // also false for NaN

/// Like `Math.round` in JavaScript and Java: halves go up. NaN becomes 0.
func rounded(_ v: Double) -> Int {
  if !(abs(v) < 1e15) { return v.isNaN ? 0 : v < 0 ? -1_000_000_000_000_000 : 1_000_000_000_000_000 }
  let down = v.rounded(.down)
  return Int(down) + (v - down >= 0.5 ? 1 : 0)
}
