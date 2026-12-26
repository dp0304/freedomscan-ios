import ExpoModulesCore
import UIKit

/// Connects `Inference` to JavaScript. The typed side is `src/native/inference.ts`; names, payloads
/// and error codes are those of `FsInferenceModule.kt`.
public final class FsInferenceModule: Module, @unchecked Sendable {
  private static let progress = "progress"
  /// Phones sold with 2 GB.
  private static let smallPhone: UInt64 = 2_500_000_000

  /// Expo's own queue is shared by all modules, and some of them copy large files on it.
  private let calls = DispatchQueue(label: "freedomscan.inference.calls", qos: .userInitiated)
  private var pressure: NSObjectProtocol?
  private let lock = NSLock()
  /// Guarded by the lock.
  private var made: Inference?

  /// Made by the first call. `cancel` comes from another thread than the rest.
  private var inference: Inference {
    lock.withLock {
      if let made { return made }
      let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
      let new = Inference(
        results: caches.appendingPathComponent("inference", isDirectory: true),
        asset: FsInferenceModule.asset,
        smallPhone: ProcessInfo.processInfo.physicalMemory < FsInferenceModule.smallPhone,
        report: { [weak self] job, done in self?.sendEvent(FsInferenceModule.progress, ["job": job, "done": done]) })
      made = new
      return new
    }
  }

  public func definition() -> ModuleDefinition {
    Name("FsInference")
    Events(FsInferenceModule.progress)

    OnCreate {
      self.pressure = NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) { [weak self] _ in self?.trim() }
    }
    // The system closes sleeping apps by their size, largest first.
    OnAppEntersBackground { self.trim() }
    OnDestroy {
      if let pressure = self.pressure { NotificationCenter.default.removeObserver(pressure) }
      self.lock.withLock { self.made }?.close()
    }

    Function("cancel") { (job: Int) in self.inference.cancel(job) }

    AsyncFunction("load") { (id: String, source: String, options: LoadRecord, promise: Promise) in
      promise.catching {
        self.inference.load(id, source, threads: options.threads.map(rounded), try options.backend(), keepMemory: options.keepMemory) { result in
          promise.settle(result) { ["inputs": $0.session.inputs.map(describe), "outputs": $0.session.outputs.map(describe), "ms": $0.loadMs] }
        }
      }
    }.runOnQueue(calls)

    /// All models without an id.
    AsyncFunction("release") { (id: String?, promise: Promise) in
      self.inference.release(id) { result in promise.settle(result) { nil } }
    }.runOnQueue(calls)

    AsyncFunction("status") { (promise: Promise) in
      self.inference.status { result in
        promise.settle(result) { ["cores": $0.cores.count, "fastCores": $0.cores.fast, "threads": $0.cores.threads, "lines": $0.lines, "models": $0.models, "pictures": $0.pictures] }
      }
    }.runOnQueue(calls)

    AsyncFunction("detect") { (job: Int, model: String, image: ImageRecord, buffers: [Data], side: Double, toFile: Bool, promise: Promise) in
      promise.catching {
        self.inference.detect(job, model, try image.ref(buffers), side: rounded(side), toFile: toFile) { result in
          promise.settle(result) { r in
            var answer: [String: Any] = ["width": r.map.width, "height": r.map.height, "imageWidth": r.width, "imageHeight": r.height, "ms": describe(r.times)]
            if let file = r.file { answer["uri"] = file.absoluteString } else { answer["data"] = r.map.data }
            return answer
          }
        }
      }
    }.runOnQueue(calls)

    /// `quads`: doubles, eight per line.
    AsyncFunction("recognize") { (job: Int, model: String, image: ImageRecord, buffers: [Data], quads: Data, options: RecognizeRecord, promise: Promise) in
      promise.catching {
        var corners = [Double](repeating: 0, count: quads.count / 8)
        _ = corners.withUnsafeMutableBytes { quads.copyBytes(to: $0) }
        self.inference.recognize(job, model, try image.ref(buffers), corners, width: options.width, height: options.height, threads: options.threads.map(rounded), progress: options.progress) { result in
          promise.settle(result) { r in
            ["lines": r.lines.map { ["steps": $0.steps, "ids": $0.ids.map(Int.init), "at": $0.at.map(Int.init), "probs": $0.probs] as [String: Any] }, "ms": describe(r.times)]
          }
        }
      }
    }.runOnQueue(calls)

    AsyncFunction("run") { (job: Int, model: String, spec: RunRecord, buffers: [Data], progress: Bool, promise: Promise) in
      self.inference.run(job, model, progress: progress, { network, picture in try spec.spec(network, buffers, picture) }) { result in
        promise.settle(result) { ["outputs": $0.results.outputs.map(describe), "views": $0.results.views.map(describe), "ms": describe($0.times)] }
      }
    }.runOnQueue(calls)
  }

  private func trim() { lock.withLock { made }?.trim() }

  /// `asset:///models/x.onnx`: a network that came with the app, see FsInference.podspec. CocoaPods
  /// puts all files of a bundle side by side, so the folder is dropped.
  @Sendable private static func asset(_ path: String) throws -> URL {
    for home in [Bundle.main, Bundle(for: FsInferenceModule.self)] {
      if let own = home.url(forResource: "FsInference", withExtension: "bundle") {
        let file = own.appendingPathComponent((path as NSString).lastPathComponent)
        if FileManager.default.fileExists(atPath: file.path) { return file }
      }
    }
    throw InferenceError(.model, "The model \(path) is not part of this app")
  }
}

private func describe(_ port: Session.Port) -> [String: Any] { ["name": port.name, "type": port.type.name, "dims": port.shape] }

private func describe(_ t: Times) -> [String: Any] { ["wait": t.wait, "image": t.image, "model": t.model, "run": t.run] }

private func describe(_ v: Runs.View) -> [String: Any] { ["width": v.width, "height": v.height, "x": v.x, "y": v.y, "scaleX": v.scaleX, "scaleY": v.scaleY] }

private func describe(_ r: Runs.Result) -> [String: Any] {
  func with(_ content: Runs.Content, _ facts: [String: Any]) -> [String: Any] {
    switch content {
    case .data(let data): return facts.merging(["data": data]) { $1 }
    case .file(let file): return facts.merging(["uri": file.absoluteString]) { $1 }
    }
  }
  switch r {
  case .raw(let type, let dims, let content): return with(content, ["type": type.name, "dims": dims])
  case .map(let width, let height, let content): return with(content, ["width": width, "height": height])
  case .image(let width, let height, let file): return ["width": width, "height": height, "uri": file.absoluteString]
  }
}

extension Promise {
  /// Errors before the job is queued.
  fileprivate func catching(_ work: () throws -> Void) {
    do { try work() } catch { fail(error) }
  }

  fileprivate func settle<T>(_ result: Result<T, Error>, _ value: (T) -> [String: Any]?) {
    switch result {
    case .success(let made): resolve(value(made) as Any?)
    case .failure(let error): fail(error)
    }
  }

  /// Not thrown: Expo keeps only the code of its own exceptions, and writes its own text in front.
  private func fail(_ error: Error) {
    reject(problem(of: error).rawValue, (error as? InferenceError)?.message ?? error.localizedDescription)
  }
}
