import Foundation
import QuartzCore

/// Numbers about the running camera for the dev screen (`cameraStats()` in scan-camera.tsx).
final class CameraStats: @unchecked Sendable {
  static let shared = CameraStats()

  private let lock = NSLock()
  private var finder = Ring(150), latency = Ring(150), frames = Ring(150), found = Ring(150), codes = Ring(40)
  private var fixed: [String: Double] = [:]

  func reset() {
    lock.withLock { (finder, latency, frames, found, codes) = (Ring(150), Ring(150), Ring(150), Ring(150), Ring(40)) }
  }

  func frame(ms: Double, latencyMs: Double, visible: Bool) {
    let now = CACurrentMediaTime() * 1000
    lock.withLock {
      finder.add(ms)
      if 0...2000 ~= latencyMs { latency.add(latencyMs) }
      frames.add(now)
      found.add(visible ? 1 : 0)
    }
  }

  func barcode(ms: Double) { lock.withLock { codes.add(ms) } }

  func set(_ name: String, _ value: Double) { lock.withLock { fixed[name] = value } }

  func read() -> [String: Double] {
    var out: [String: Double] = lock.withLock {
      var out = fixed
      let span = (frames.values.last ?? 0) - (frames.values.first ?? 0)
      if frames.values.count > 2, span > 0 { out["analysisFps"] = Double(frames.values.count - 1) * 1000 / span }
      if !finder.values.isEmpty {
        out["finderMsP50"] = finder.quantile(0.5)
        out["finderMsP95"] = finder.quantile(0.95)
        out["detectionRate"] = found.values.reduce(0, +) / Double(found.values.count)
      }
      if !latency.values.isEmpty { out["exposureToOutlineMs"] = latency.quantile(0.5) }
      if !codes.values.isEmpty { out["barcodeMsP50"] = codes.quantile(0.5) }
      return out
    }
    out["memoryMb"] = CameraStats.memory()
    return out
  }

  /// What the system counts against this app.
  private static func memory() -> Double {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let ok = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) } }
    return ok == KERN_SUCCESS ? Double(info.phys_footprint) / 1_048_576 : 0
  }

  /// The last `limit` values.
  private struct Ring {
    let limit: Int
    private(set) var values: [Double] = []

    init(_ limit: Int) { self.limit = limit }

    mutating func add(_ v: Double) {
      if values.count == limit { values.removeFirst() }
      values.append(v)
    }

    func quantile(_ q: Double) -> Double { values.sorted()[Int(Double(values.count - 1) * q)] }
  }
}
