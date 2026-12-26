import Foundation

/// A picture as JavaScript names it: a file, or its pixels.
enum ImageRef: Sendable {
  case file(String)
  case pixels(Data, width: Int, height: Int)
}

/// What a job spent its time on, in ms. Decoding and loading are 0 when an earlier job did them.
struct Times: Sendable {
  var wait = 0.0
  var image = 0.0
  var model = 0.0
  var run = 0.0
}

/// The module without Expo: a queue of jobs, and the networks and pictures that stay in memory
/// between them.
///
/// Jobs run one after the other on one queue. Each uses all fast cores by itself, so two at once
/// would only slow each other down, and nothing can be freed while a job works with it.
final class Inference: @unchecked Sendable {
  /// Called on the inference queue, always and once.
  typealias Done<T> = @Sendable (Result<T, Error>) -> Void

  /// Id of jobs that JavaScript cannot name; its own start at 1.
  private static let quick = 0
  private static let tidyEveryMs = 15_000
  /// Steps on one page follow each other closely; a photo in memory is 50 to 100 MB.
  private static let pictureIdleMs = 15_000.0
  private static let modelIdleMs = 120_000.0

  let cores: Cores
  let lines: Int
  private let asset: @Sendable (_ path: String) throws -> URL
  private let report: @Sendable (_ job: Int, _ done: Double) -> Void
  private let queue = DispatchQueue(label: "freedomscan.inference", qos: .userInitiated)

  // Only touched on the queue.
  private let models: ModelStore
  private let pictures: Pictures
  private let files: ResultFiles
  private let ocr: Ocr
  private let runs: Runs
  private var workers: Workers { ocr.workers }
  private var tidying = false

  // Guarded by the lock.
  private let lock = NSLock()
  private var jobs: [Int: Job] = [:]
  /// Cancelled before they arrived: calls reach us on another thread than `cancel`.
  private var cancelledEarly = Set<Int>()
  private var newest = 0
  private var closed = false

  /// `asset` finds files that are part of the app. `smallPhone`: little memory, so fewer lines are
  /// read side by side and photos are decoded smaller.
  init(results: URL, asset: @escaping @Sendable (String) throws -> URL, smallPhone: Bool, cores: Cores = .ofThisPhone, report: @escaping @Sendable (Int, Double) -> Void) {
    self.cores = cores
    self.asset = asset
    self.report = report
    lines = smallPhone ? min(cores.lines, 2) : cores.lines
    let workers = Workers(max(cores.lines, cores.threads))
    ocr = Ocr(workers: workers)
    files = ResultFiles(results)
    runs = Runs(workers, files)
    pictures = Pictures(maxPixels: smallPhone ? 12_000_000 : 24_000_000)
    // The networks in the app, see FsInference.podspec. Lines are read side by side, each on one thread.
    models = ModelStore({ try Inference.path($0, asset) }, bundled: [
      "ppocrv6-det": ("asset:///models/ppocrv6-det.onnx", ModelOptions(threads: cores.threads)),
      "ppocrv6-rec": ("asset:///models/ppocrv6-rec.onnx", ModelOptions(threads: 1)),
    ])
  }

  private static func path(_ source: String, _ asset: (String) throws -> URL) throws -> String {
    let prefix = "asset:///"
    let file = source.hasPrefix(prefix) ? try asset(String(source.dropFirst(prefix.count))) : try fileOf(source)
    guard FileManager.default.fileExists(atPath: file.path) else { throw InferenceError(.model, "The model file does not exist: \(file.lastPathComponent)") }
    return file.path
  }

  // --- Jobs ----------------------------------------------------------------------------------------

  /// Stops a job, whether it waits or runs. Unknown and finished ones are ignored. Ids count up.
  func cancel(_ id: Int) {
    let job = lock.withLock { () -> Job? in
      if let job = jobs[id] { return job }
      if id > newest { cancelledEarly.insert(id) }
      return nil
    }
    job?.cancel()
  }

  /// Queues `work`.
  private func submit<T>(_ id: Int, progress: Bool = false, model: String? = nil, _ done: @escaping Done<T>, _ work: @escaping (Job, inout Times) throws -> T) {
    let report = report
    let job = progress ? Job { report(id, $0) } : Job()
    let queued = uptime()
    let open = lock.withLock { () -> Bool in
      if closed { return false }
      if id != Inference.quick {
        jobs[id] = job
        newest = max(newest, id)
        if cancelledEarly.remove(id) != nil { job.cancel() }
      }
      return true
    }
    if !open { return done(.failure(InferenceError(.cancelled, "The app is closing"))) }
    let task = UncheckedWork { [self] in
      var times = Times()
      times.wait = uptime() - queued
      // The pool lets go of what the decoders leave behind.
      let result = autoreleasepool { Result { try job.check(); return try work(job, &times) } }
      lock.withLock { jobs[id] = nil }
      pictures.settle()
      if let model { models.touch(model) }
      var answer = result
      if case .failure(let error) = result {
        // Memory is short: start the next job with a clean table.
        if problem(of: error) == .memory { free() }
        // A network that is told to stop fails with an error of its own.
        if job.isCancelled { answer = .failure(InferenceError.cancelled) }
      }
      tidyLater()
      done(answer)
    }
    queue.async { task.run() }
  }

  /// Work that goes to the queue as a whole.
  private struct UncheckedWork: @unchecked Sendable { let run: () -> Void }

  // --- What JavaScript can ask for -----------------------------------------------------------------

  /// `threads`: nil = what suits this phone.
  func load(_ id: String, _ source: String, threads: Int?, _ provider: Provider, keepMemory: Bool, _ done: @escaping Done<Model>) {
    submit(Inference.quick, done) { [self] _, _ in
      try require(threads.map { 1...16 ~= $0 } ?? true, "A model can use 1 to 16 threads, not \(threads ?? 0)")
      return try models.load(id, source, ModelOptions(threads: threads ?? cores.threads, provider: provider, keepMemory: keepMemory))
    }
  }

  /// All models without an id.
  func release(_ id: String?, _ done: @escaping Done<Void>) {
    submit(Inference.quick, done) { [self] _, _ in if let id { models.release(id) } else { models.releaseAll() } }
  }

  struct Status: Sendable {
    let cores: Cores
    let lines: Int
    let models: [String]
    let pictures: Int
  }

  func status(_ done: @escaping Done<Status>) {
    submit(Inference.quick, done) { [self] _, _ in Status(cores: cores, lines: lines, models: models.loaded, pictures: pictures.count) }
  }

  /// `width` × `height` is the size of the picture.
  struct Detected: Sendable {
    let map: Ocr.TextMap
    /// The map, if it was asked for as a file.
    let file: URL?
    let width: Int
    let height: Int
    let times: Times
  }

  func detect(_ id: Int, _ model: String, _ image: ImageRef, side: Int, toFile: Bool, _ done: @escaping Done<Detected>) {
    submit(id, model: model, done) { [self] job, times in
      try require(32...4096 ~= side, "The side for text detection has to be 32 to 4096, not \(side)")
      let page = try picture(image, &times)
      let network = try network(model, &times)
      let map = try measured(&times.run) { try ocr.detect(network, page.pixels, side, job) }
      return Detected(map: map, file: toFile ? try files.save(map.data) : nil, width: page.width, height: page.height, times: times)
    }
  }

  struct Recognized: Sendable {
    let lines: [Ocr.Line]
    let times: Times
  }

  /// `quads` has eight numbers per line and refers to a page of `width` × `height`; 0 = the picture's own size.
  func recognize(_ id: Int, _ model: String, _ image: ImageRef, _ quads: [Double], width: Double = 0, height: Double = 0, threads: Int? = nil, progress: Bool = false, _ done: @escaping Done<Recognized>) {
    submit(id, progress: progress, model: model, done) { [self] job, times in
      try require(quads.count % 8 == 0, "A quad has 8 numbers")
      try require(quads.allSatisfy { isNear($0) }, "A quad has a corner that is nowhere near the page")
      let page = try picture(image, &times)
      let network = try network(model, &times)
      let kx = Double(page.pixels.width) / (width > 0 ? width : Double(page.width))
      let ky = Double(page.pixels.height) / (height > 0 ? height : Double(page.height))
      try require(isNear(kx, ky), "A page of \(width) × \(height) does not work")
      let corners = stride(from: 0, to: quads.count, by: 8).map { Lines.Quad(quads, at: $0, scaleX: kx, scaleY: ky) }
      let read = try measured(&times.run) { try ocr.recognize(network, page.pyramid(workers), corners, max(1, threads ?? lines), job) }
      return Recognized(lines: read, times: times)
    }
  }

  struct Ran {
    let results: Runs.Results
    let times: Times
  }

  /// `spec` gets a function that turns names of pictures into pictures.
  func run(_ id: Int, _ model: String, progress: Bool = false, _ spec: @escaping (Model, (ImageRef) throws -> Picture) throws -> RunSpec, _ done: @escaping Done<Ran>) {
    submit(id, progress: progress, model: model, done) { [self] job, times in
      let network = try network(model, &times)
      let work = try spec(network) { try picture($0, &times) }
      let results = try measured(&times.run) { try runs.run(network, work, job) }
      return Ran(results: results, times: times)
    }
  }

  private func network(_ id: String, _ times: inout Times) throws -> Model { try measured(&times.model) { try models.get(id) } }

  private func picture(_ ref: ImageRef, _ times: inout Times) throws -> Picture {
    try measured(&times.image) {
      switch ref {
      case .file(let uri): return try pictures.get(uri)
      case .pixels(let data, let width, let height): return try Pictures.from(data, width, height)
      }
    }
  }

  private func measured<T>(_ ms: inout Double, _ work: () throws -> T) rethrows -> T {
    let start = uptime()
    defer { ms += uptime() - start }
    return try work()
  }

  // --- Memory --------------------------------------------------------------------------------------

  /// The system is short of memory, or the user left: let go of everything once the running job is done.
  func trim() { queue.async { [self] in free() } }

  private func free() {
    pictures.releaseIdle(0)
    models.releaseIdle(0)
  }

  private func tidyLater() {
    if tidying || lock.withLock({ closed }) { return }
    tidying = true
    queue.asyncAfter(deadline: .now() + .milliseconds(Inference.tidyEveryMs)) { [weak self] in self?.tidy() }
  }

  private func tidy() {
    tidying = false
    pictures.releaseIdle(Inference.pictureIdleMs)
    if models.releaseIdle(Inference.modelIdleMs) > 0 || pictures.count > 0 { tidyLater() }
  }

  /// Stops all jobs and frees everything once the running one has noticed. Does not wait.
  func close() {
    let running = lock.withLock { () -> [Job] in
      closed = true
      return Array(jobs.values)
    }
    running.forEach { $0.cancel() }
    queue.async { [self] in
      pictures.releaseAll()
      models.releaseAll()
    }
  }
}
