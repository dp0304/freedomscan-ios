import Foundation

struct Model: Sendable {
  let session: Session
  let loadMs: Double

  func input(_ name: String) throws -> Session.Port { try Model.port(name, session.inputs, "input") }
  func output(_ name: String) throws -> Session.Port { try Model.port(name, session.outputs, "output") }

  private static func port(_ name: String, _ ports: [Session.Port], _ kind: String) throws -> Session.Port {
    guard let port = ports.first(where: { $0.name == name }) else {
      throw InferenceError(.input, "The model has no \(kind) \"\(name)\" (it has \(ports.map(\.name).joined(separator: ", ")))")
    }
    return port
  }
}

/// Loaded networks by id. A network that was not used for a while, or that has to go because memory
/// is short, is loaded again from its source when it is needed.
///
/// Everything here runs on the inference queue, one job after another.
final class ModelStore {
  typealias Source = (source: String, options: ModelOptions)

  private struct Entry {
    let source: String
    let options: ModelOptions
    var model: Model?
    var lastUsed = 0.0
  }

  /// Turns a source into a path.
  private let open: (_ source: String) throws -> String
  /// Networks that come with the app.
  private let bundled: [String: Source]
  /// Milliseconds.
  private let now: () -> Double
  private var entries: [String: Entry] = [:]

  init(_ open: @escaping (String) throws -> String, bundled: [String: Source] = [:], now: @escaping () -> Double = uptime) {
    self.open = open
    self.bundled = bundled
    self.now = now
  }

  /// Makes `id` known and loads it. The same source and options again: nothing happens.
  func load(_ id: String, _ source: String, _ options: ModelOptions) throws -> Model {
    let known = entries[id]
    if known?.source != source || known?.options != options { entries[id] = Entry(source: source, options: options) }
    do { return try get(id) } catch {
      entries[id] = nil
      throw error
    }
  }

  func get(_ id: String) throws -> Model {
    guard var entry = entries[id] ?? bundled[id].map({ Entry(source: $0.source, options: $0.options) }) else {
      throw InferenceError(.model, "The model \"\(id)\" was not loaded")
    }
    let model = try entry.model ?? create(id, entry)
    entry.model = model
    entry.lastUsed = now()
    entries[id] = entry
    return model
  }

  /// Call when a job is done: the idle time starts now.
  func touch(_ id: String) { entries[id]?.lastUsed = now() }

  func release(_ id: String) { entries[id] = nil }
  func releaseAll() { entries = [:] }

  /// Frees networks that were not used for `ms`; their ids stay known. Returns how many are still loaded.
  @discardableResult
  func releaseIdle(_ ms: Double) -> Int {
    let limit = now() - ms
    for (id, e) in entries where e.lastUsed <= limit { entries[id]?.model = nil }
    return loaded.count
  }

  /// Ids of the networks that are in memory.
  var loaded: [String] { entries.filter { $0.value.model != nil }.keys.sorted() }

  private func create(_ id: String, _ entry: Entry) throws -> Model {
    let start = uptime()
    let path = try open(entry.source)
    do {
      return Model(session: try Session(path, entry.options), loadMs: uptime() - start)
    } catch let error as InferenceError {
      throw InferenceError(error.problem, "The model \"\(id)\" cannot be loaded: \(error.message)")
    }
  }
}

/// Milliseconds on a clock that never jumps.
func uptime() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }
