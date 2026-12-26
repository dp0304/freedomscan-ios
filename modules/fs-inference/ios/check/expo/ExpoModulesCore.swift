// A small stand-in for ExpoModulesCore, so that a module can run in a program of its own on a Mac.
//
// `run.sh` first compiles the modules against the interface of the real thing (the .swiftinterface in
// node_modules/expo-modules-core), so the declarations here only need to be good enough to run them.
// What they do is copied from Expo's sources (expo-modules-core 58): how arguments are converted and
// on which queue, what a field that is missing or null becomes, how errors get their code.
//
// JavaScript is a process that writes calls to stdin and reads answers from stdout, see host.ts.
@_exported import CoreGraphics
@_exported import CoreMedia
@_exported import Foundation
@_exported import UIKit

// --- Values ----------------------------------------------------------------------------------------

/// What Expo reads from the JavaScript engine. Typed arrays travel as `{"$u8": "<base64>"}`.
public enum JS {
  case undefined, null
  case bool(Bool)
  case number(Double)
  case string(String)
  case bytes(Data)
  case array([JS])
  case object([String: JS])

  init(_ json: Any) {
    switch json {
    case is NSNull: self = .null
    case let v as NSNumber: self = CFGetTypeID(v) == CFBooleanGetTypeID() ? .bool(v.boolValue) : .number(v.doubleValue)
    case let v as String: self = .string(v)
    case let v as [Any]: self = .array(v.map(JS.init))
    case let v as [String: Any]:
      if let text = v["$u8"] as? String {
        self = .bytes(Data(base64Encoded: text) ?? Data())
      } else if let name = v["$number"] as? String {
        self = .number(name == "NaN" ? .nan : name == "Infinity" ? .infinity : -.infinity)
      } else if v["$undefined"] != nil {
        self = .undefined
      } else {
        self = .object(v.mapValues(JS.init))
      }
    default: self = .undefined
    }
  }

  var isNothing: Bool {
    switch self {
    case .undefined, .null: return true
    default: return false
    }
  }
}

/// What can be an argument, a field or a result.
public protocol AnyArgument {
  static func fromJS(_ value: JS) throws -> Self
}

private func mismatch<T>(_ type: T.Type, _ value: JS) -> Exception {
  Exception(name: "ConversionToNativeFailedException", description: "Conversion of \(value) to native \(type) failed", code: "ERR_CONVERSION_TO_NATIVE_FAILED")
}

extension Bool: AnyArgument {
  public static func fromJS(_ value: JS) throws -> Bool {
    guard case .bool(let v) = value else { throw mismatch(Bool.self, value) }
    return v
  }
}
extension Double: AnyArgument {
  public static func fromJS(_ value: JS) throws -> Double {
    guard case .number(let v) = value else { throw mismatch(Double.self, value) }
    return v
  }
}
extension Float: AnyArgument {
  public static func fromJS(_ value: JS) throws -> Float { Float(try Double.fromJS(value)) }
}
extension CGFloat: AnyArgument {
  public static func fromJS(_ value: JS) throws -> CGFloat { CGFloat(try Double.fromJS(value)) }
}
extension Int: AnyArgument {
  /// Ends the app for a number that is not one, like Expo.
  public static func fromJS(_ value: JS) throws -> Int { Int(try Double.fromJS(value).rounded()) }
}
extension String: AnyArgument {
  public static func fromJS(_ value: JS) throws -> String {
    guard case .string(let v) = value else { throw mismatch(String.self, value) }
    return v
  }
}
extension Data: AnyArgument {
  public static func fromJS(_ value: JS) throws -> Data {
    guard case .bytes(let v) = value else { throw mismatch(Data.self, value) }
    return v
  }
}
extension UIColor: AnyArgument {
  /// The number that React Native's `processColor` gives: 0xAARRGGBB.
  public static func fromJS(_ value: JS) throws -> Self {
    guard case .number(let v) = value, let argb = UInt32(exactly: v) else { throw mismatch(UIColor.self, value) }
    func part(_ shift: UInt32) -> CGFloat { CGFloat(argb >> shift & 255) / 255 }
    return Self(red: part(16), green: part(8), blue: part(0), alpha: part(24))
  }
}
extension Optional: AnyArgument where Wrapped: AnyArgument {
  public static func fromJS(_ value: JS) throws -> Wrapped? { value.isNothing ? nil : try Wrapped.fromJS(value) }
}
extension Array: AnyArgument where Element: AnyArgument {
  public static func fromJS(_ value: JS) throws -> [Element] {
    guard case .array(let v) = value else { return [try Element.fromJS(value)] }
    return try v.map(Element.fromJS)
  }
}
extension Dictionary: AnyArgument where Key == String, Value: AnyArgument {
  public static func fromJS(_ value: JS) throws -> [String: Value] {
    guard case .object(let v) = value else { throw mismatch([String: Value].self, value) }
    return try v.mapValues(Value.fromJS)
  }
}

/// What a module gives back, as JSON.
private func json(_ value: Any?) -> Any {
  guard let value else { return NSNull() }
  switch value {
  case let v as Data: return ["$u8": v.base64EncodedString()]
  case let v as Record: return json(v.toDictionary())
  case let v as [String: Any?]: return v.mapValues(json)
  case let v as [Any?]: return v.map(json)
  case let v as Double: return v.isFinite ? v as Any : ["$number": v.isNaN ? "NaN" : v > 0 ? "Infinity" : "-Infinity"]
  case let v as Float: return json(Double(v))
  case let v as CGFloat: return json(Double(v))
  case is NSNull, is NSNumber, is String: return value
  case is Void: return ["$undefined": true]
  default:
    // An optional inside `Any`.
    let mirror = Mirror(reflecting: value)
    if mirror.displayStyle == .optional { return json(mirror.children.first?.value) }
    FileHandle.standardError.write(Data("cannot be given to JavaScript: \(type(of: value))\n".utf8))
    return ["$undefined": true]
  }
}

// --- Records ---------------------------------------------------------------------------------------

public protocol Record: AnyArgument {
  init()
}

private protocol AnyField: AnyObject {
  func set(_ value: JS, _ name: String) throws
  var any: Any { get }
}

@propertyWrapper
public final class Field<Type: AnyArgument>: AnyField {
  public var wrappedValue: Type
  public init(wrappedValue: Type) { self.wrappedValue = wrappedValue }
  public init(wrappedValue: Type = nil) where Type: ExpressibleByNilLiteral { self.wrappedValue = wrappedValue }

  fileprivate func set(_ value: JS, _ name: String) throws {
    do { wrappedValue = try Type.fromJS(value) } catch let cause as Exception {
      if case .null = value { throw Exception(name: "FieldRequiredException", description: "Value for field '\(name)' is required, got nil", code: "ERR_FIELD_REQUIRED") }
      throw Exception(name: "FieldInvalidTypeException", description: "Cannot cast '\(value)' for field '\(name)' of type \(Type.self)", code: "ERR_FIELD_INVALID_TYPE").causedBy(cause)
    }
  }

  fileprivate var any: Any { wrappedValue }
}

extension Record {
  private var fields: [(name: String, field: AnyField)] {
    Mirror(reflecting: self).children.compactMap { label, value in (value as? AnyField).map { (String(label!.dropFirst()), $0) } }
  }

  public static func fromJS(_ value: JS) throws -> Self {
    guard case .object(let given) = value else { throw mismatch(Self.self, value) }
    let record = Self()
    for (name, field) in record.fields {
      // Missing and undefined leave the default.
      guard let v = given[name] else { continue }
      if case .undefined = v { continue }
      try field.set(v, name)
    }
    return record
  }

  public func toDictionary() -> [String: Any] {
    Dictionary(uniqueKeysWithValues: fields.map { ($0.name, $0.field.any) })
  }
}

// --- Errors and promises ---------------------------------------------------------------------------

open class Exception: Error, CustomStringConvertible, @unchecked Sendable {
  public let name: String
  public let reason: String
  public let code: String
  public private(set) var cause: Error?

  public init(name: String, description: String, code: String? = nil) {
    self.name = name
    reason = description
    self.code = code ?? "ERR_UNKNOWN"
  }

  public func causedBy(_ cause: Error?) -> Self {
    self.cause = cause
    return self
  }

  public var description: String {
    guard let cause else { return reason }
    return "\(reason)\n→ Caused by: \((cause as? Exception)?.description ?? cause.localizedDescription)"
  }
}

public struct Promise: AnyArgument, Sendable {
  fileprivate let settle: @Sendable (Result<Any?, Exception>) -> Void

  public static func fromJS(_ value: JS) throws -> Promise { throw mismatch(Promise.self, value) }

  public func resolve(_ value: Any? = nil) { settle(.success(value)) }
  public func reject(_ error: Error) { settle(.failure(error as? Exception ?? Exception(name: "UnexpectedException", description: error.localizedDescription, code: "ERR_UNEXPECTED"))) }
  public func reject(_ error: Exception) { settle(.failure(error)) }
  public func reject(_ code: String, _ description: String) { settle(.failure(Exception(name: code, description: description, code: code))) }
}

// --- Definitions -----------------------------------------------------------------------------------

public protocol AnyDefinition {}
public protocol AnyViewDefinitionElement: AnyDefinition {}

@resultBuilder
public struct ModuleDefinitionBuilder {
  public static func buildBlock(_ definitions: AnyDefinition...) -> ModuleDefinition { ModuleDefinition(definitions) }
}

public final class ModuleDefinition {
  let parts: [AnyDefinition]
  init(_ parts: [AnyDefinition]) { self.parts = parts }
}

private struct NameDefinition: AnyDefinition { let name: String }
public func Name(_ name: String) -> AnyDefinition { NameDefinition(name: name) }

public struct EventsDefinition: AnyViewDefinitionElement { let names: [String] }
public func Events(_ names: String...) -> EventsDefinition { EventsDefinition(names: names) }
public func Events(_ names: [String]) -> EventsDefinition { EventsDefinition(names: names) }

private struct Listener: AnyDefinition {
  let event: String
  let call: () -> Void
}
public func OnCreate(@_implicitSelfCapture _ closure: @escaping () -> Void) -> AnyDefinition { Listener(event: "create", call: closure) }
public func OnDestroy(@_implicitSelfCapture _ closure: @escaping () -> Void) -> AnyDefinition { Listener(event: "destroy", call: closure) }
public func OnAppEntersBackground(@_implicitSelfCapture _ closure: @escaping () -> Void) -> AnyDefinition { Listener(event: "background", call: closure) }
public func OnAppEntersForeground(@_implicitSelfCapture _ closure: @escaping () -> Void) -> AnyDefinition { Listener(event: "foreground", call: closure) }
public func OnAppBecomesActive(@_implicitSelfCapture _ closure: @escaping () -> Void) -> AnyDefinition { Listener(event: "active", call: closure) }

private protocol AnyFunction: AnyViewDefinitionElement {
  var name: String { get }
  var types: [any AnyArgument.Type] { get }
  var isSync: Bool { get }
  var queue: DispatchQueue? { get }
  func run(_ values: [Any]) throws -> Any?
}

/// Expo's queue for all functions that name none.
private let defaultQueue = DispatchQueue(label: "expo.modules.AsyncFunctionQueue", qos: .userInitiated)

public final class AsyncFunctionDefinition<Args, FirstArgType, ReturnType>: AnyFunction {
  fileprivate let name: String
  fileprivate let types: [any AnyArgument.Type]
  fileprivate var queue: DispatchQueue?
  fileprivate var isSync: Bool { false }
  private let body: ([Any]) throws -> ReturnType

  fileprivate init(_ name: String, _ types: [any AnyArgument.Type], _ body: @escaping ([Any]) throws -> ReturnType) { (self.name, self.types, self.body) = (name, types, body) }
  fileprivate func run(_ values: [Any]) throws -> Any? { try body(values) }

  public func runOnQueue(_ queue: DispatchQueue?) -> Self {
    self.queue = queue
    return self
  }
}

public final class SyncFunctionDefinition<Args, FirstArgType, ReturnType>: AnyFunction {
  fileprivate let name: String
  fileprivate let types: [any AnyArgument.Type]
  fileprivate var queue: DispatchQueue? { nil }
  fileprivate var isSync: Bool { true }
  private let body: ([Any]) throws -> ReturnType

  fileprivate init(_ name: String, _ types: [any AnyArgument.Type], _ body: @escaping ([Any]) throws -> ReturnType) { (self.name, self.types, self.body) = (name, types, body) }
  fileprivate func run(_ values: [Any]) throws -> Any? { try body(values) }
}

public func AsyncFunction<R>(_ name: String, @_implicitSelfCapture _ closure: @escaping () throws -> R) -> AsyncFunctionDefinition<(), Void, R> {
  AsyncFunctionDefinition(name, []) { _ in try closure() }
}
public func AsyncFunction<R, A0: AnyArgument, each A: AnyArgument>(_ name: String, @_implicitSelfCapture _ closure: @escaping (A0, repeat each A) throws -> R) -> AsyncFunctionDefinition<(A0, repeat each A), A0, R> {
  AsyncFunctionDefinition(name, list(A0.self, repeat (each A).self)) { values in
    var rest = values[...]
    let first = rest.removeFirst() as! A0
    return try closure(first, repeat next(&rest, (each A).self))
  }
}
public func Function<R>(_ name: String, @_implicitSelfCapture _ closure: @escaping () throws -> R) -> SyncFunctionDefinition<(), Void, R> {
  SyncFunctionDefinition(name, []) { _ in try closure() }
}
public func Function<R, A0: AnyArgument, each A: AnyArgument>(_ name: String, @_implicitSelfCapture _ closure: @escaping (A0, repeat each A) throws -> R) -> SyncFunctionDefinition<(A0, repeat each A), A0, R> {
  SyncFunctionDefinition(name, list(A0.self, repeat (each A).self)) { values in
    var rest = values[...]
    let first = rest.removeFirst() as! A0
    return try closure(first, repeat next(&rest, (each A).self))
  }
}

private func next<T>(_ values: inout ArraySlice<Any>, _: T.Type) -> T { values.removeFirst() as! T }
private func list<A0: AnyArgument, each A: AnyArgument>(_ first: A0.Type, _ rest: repeat (each A).Type) -> [any AnyArgument.Type] {
  var all: [any AnyArgument.Type] = [first]
  repeat all.append(each rest)
  return all
}

// --- Views -----------------------------------------------------------------------------------------

public protocol AnyViewProp: AnyViewDefinitionElement {
  var name: String { get }
  @MainActor func set(_ value: JS, _ view: UIView) throws
}

public final class ConcreteViewProp<ViewType: UIView, PropType: AnyArgument>: AnyViewProp {
  public let name: String
  private let fallback: PropType?
  private let setter: @MainActor (ViewType, PropType) -> Void

  fileprivate init(_ name: String, _ fallback: PropType?, _ setter: @escaping @MainActor (ViewType, PropType) -> Void) { (self.name, self.fallback, self.setter) = (name, fallback, setter) }

  @MainActor public func set(_ value: JS, _ view: UIView) throws {
    if value.isNothing, let fallback { return setter(view as! ViewType, fallback) }
    setter(view as! ViewType, try PropType.fromJS(value))
  }
}

public func Prop<ViewType: UIView, PropType: AnyArgument>(_ name: String, @_implicitSelfCapture _ setter: @escaping @MainActor (ViewType, PropType) -> Void) -> ConcreteViewProp<ViewType, PropType> { ConcreteViewProp(name, nil, setter) }
public func Prop<ViewType: UIView, PropType: AnyArgument>(_ name: String, _ defaultValue: PropType, @_implicitSelfCapture _ setter: @escaping @MainActor (ViewType, PropType) -> Void) -> ConcreteViewProp<ViewType, PropType> { ConcreteViewProp(name, defaultValue, setter) }

public final class ViewLifecycleMethod<ViewType>: AnyViewDefinitionElement {
  fileprivate let closure: @MainActor (UIView) -> Void
  fileprivate init(_ closure: @escaping @MainActor (ViewType) -> Void) { self.closure = { closure($0 as! ViewType) } }
}
public func OnViewDidUpdateProps<ViewType: UIView>(@_implicitSelfCapture _ closure: @escaping @MainActor (ViewType) -> Void) -> ViewLifecycleMethod<ViewType> { ViewLifecycleMethod(closure) }
private protocol Updated { var closure: @MainActor (UIView) -> Void { get } }
extension ViewLifecycleMethod: Updated {}

@resultBuilder
public struct ViewDefinitionBuilder<ViewType: UIView> {
  public static func buildBlock(_ elements: AnyViewDefinitionElement...) -> [AnyViewDefinitionElement] { elements }
}

public final class ViewDefinition<ViewType>: AnyDefinition {
  let parts: [AnyViewDefinitionElement]
  init(_ parts: [AnyViewDefinitionElement]) { self.parts = parts }
}
private protocol AnyViewDefinition {
  var parts: [AnyViewDefinitionElement] { get }
  @MainActor func make(_ context: AppContext) -> UIView
}
extension ViewDefinition: AnyViewDefinition where ViewType: UIView {
  @MainActor func make(_ context: AppContext) -> UIView {
    if let type = ViewType.self as? ExpoView.Type { return type.init(appContext: context) }
    return ViewType.init(frame: .zero)
  }
}
public func View<ViewType: UIView>(_ viewType: ViewType.Type, @ViewDefinitionBuilder<ViewType> _ elements: @escaping () -> [AnyViewDefinitionElement]) -> ViewDefinition<ViewType> { ViewDefinition(elements()) }

extension UIView: @MainActor AnyArgument {
  public static func fromJS(_ value: JS) throws -> Self { throw mismatch(Self.self, value) }
}

open class ExpoView: UIView {
  public weak var appContext: AppContext?
  required public init(appContext: AppContext? = nil) {
    self.appContext = appContext
    super.init(frame: .zero)
  }
  @available(*, unavailable)
  public required init?(coder: NSCoder) { fatalError() }
}

public final class EventDispatcher {
  fileprivate var handler: (([String: Any]) -> Void)?
  fileprivate let customName: String?
  public init(_ customName: String? = nil) { self.customName = customName }
  public func callAsFunction(_ payload: [String: Any] = [:]) { handler?(payload) }
}

// --- Modules ---------------------------------------------------------------------------------------

public final class AppContext {
  public struct Utilities {
    public func currentViewController() -> UIViewController? { Host.screen }
  }
  public var utilities: Utilities? { Utilities() }
}

public protocol AnyModule: AnyObject {
  init(appContext: AppContext)
  @ModuleDefinitionBuilder func definition() -> ModuleDefinition
}

open class BaseModule {
  public private(set) weak var appContext: AppContext?
  fileprivate var name = ""
  required public init(appContext: AppContext) { self.appContext = appContext }
  public func sendEvent(_ eventName: String, _ body: [String: Any?] = [:]) { Host.write(["module": name, "event": eventName, "body": json(body)]) }
}

public typealias Module = AnyModule & BaseModule

/// Serves modules to the process at the other end of stdin and stdout.
public enum Host {
  /// Where the engine would run: arguments are converted here, and `Function` runs here.
  private static let javascript = DispatchQueue(label: "javascript", qos: .userInteractive)
  private static let output = DispatchQueue(label: "output")
  nonisolated(unsafe) private static var out = FileHandle.standardOutput
  private static let context = AppContext()
  nonisolated(unsafe) private static var modules: [String: (module: BaseModule, parts: [AnyDefinition])] = [:]
  nonisolated(unsafe) private static var views: [Int: (view: UIView, parts: [AnyViewDefinitionElement])] = [:]
  /// What `currentViewController()` gives; set it before `serve`.
  nonisolated(unsafe) public static var screen: UIViewController?

  public static func serve(_ types: [any Module.Type]) -> Never {
    // Whatever else is printed goes to stderr.
    out = FileHandle(fileDescriptor: dup(1))
    dup2(2, 1)
    for type in types {
      let module = type.init(appContext: context)
      let parts = module.definition().parts
      module.name = parts.lazy.compactMap { ($0 as? NameDefinition)?.name }.first ?? "\(type)"
      modules[module.name] = (module, parts)
      tell(parts, "create")
    }
    Thread.detachNewThread {
      while let line = readLine() { if let call = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] { javascript.sync { receive(call) } } }
      exit(0)
    }
    RunLoop.main.run()
    exit(0)
  }

  static func write(_ message: [String: Any]) {
    let line = try! JSONSerialization.data(withJSONObject: message) + Data("\n".utf8)
    output.sync { out.write(line) }
  }

  private static func tell(_ parts: [AnyDefinition], _ event: String) { for case let l as Listener in parts where l.event == event { l.call() } }

  private static func receive(_ call: [String: Any]) {
    let id = call["id"] as? Int ?? 0
    @Sendable func answer(_ result: Result<Any?, Exception>) {
      switch result {
      case .success(let value): write(["id": id, "value": json(value)])
      case .failure(let e): write(["id": id, "error": ["code": e.code, "message": e.description]])
      }
    }
    if call["memory"] != nil { return answer(.success(memory())) }
    if let event = call["lifecycle"] as? String {
      DispatchQueue.main.async {
        let notes = ["memory": UIApplication.didReceiveMemoryWarningNotification, "background": UIApplication.didEnterBackgroundNotification, "foreground": UIApplication.willEnterForegroundNotification, "active": UIApplication.didBecomeActiveNotification]
        if let note = notes[event] { NotificationCenter.default.post(name: note, object: nil) }
        for (_, m) in modules { tell(m.parts, event) }
        answer(.success(nil))
      }
      return
    }
    guard let module = modules[call["module"] as? String ?? ""] else { return answer(.failure(Exception(name: "ModuleNotFound", description: "No such module", code: "ERR_MODULE_NOT_FOUND"))) }
    if let props = call["props"] as? [String: Any] {
      let given = props.mapValues(JS.init)
      let number = call["view"] as? Int
      return DispatchQueue.main.async { MainActor.assumeIsolated { answer(Result { try update(number, module.parts, given, module.module.name) }.mapError { $0 as! Exception }) } }
    }
    let name = call["name"] as? String ?? ""
    let view = (call["view"] as? Int).flatMap { views[$0] }
    let functions: [AnyDefinition] = view?.parts ?? module.parts
    guard let function = functions.lazy.compactMap({ $0 as? AnyFunction }).first(where: { $0.name == name }) else { return answer(.failure(Exception(name: "NoFunction", description: "There is no function \(name)", code: "ERR_NO_FUNCTION"))) }
    do {
      let promised = function.types.last is Promise.Type
      var types = function.types.dropLast(promised ? 1 : 0)
      var values: [Any] = []
      if let view {
        values.append(view.view)
        types = types.dropFirst()
      }
      let given = (call["args"] as? [Any] ?? []).map(JS.init)
      let optional = types.reversed().prefix { $0 is any Nothing.Type }.count
      if given.count > types.count || given.count < types.count - optional { throw Exception(name: "InvalidArgsNumberException", description: "Received \(given.count) arguments, but \(types.count) was expected", code: "ERR_INVALID_ARGS_NUMBER") }
      for (i, type) in types.enumerated() { values.append(try type.fromJS(i < given.count ? given[i] : .undefined)) }
      if promised { values.append(Promise(settle: answer)) }
      let ready = values
      func work() {
        do {
          let result = try function.run(ready)
          if !promised { answer(.success(result)) }
        } catch let e as Exception {
          answer(.failure(Exception(name: "FunctionCallException", description: "Calling the '\(name)' function has failed", code: e.code).causedBy(e)))
        } catch {
          answer(.failure(Exception(name: "UnexpectedException", description: error.localizedDescription, code: "ERR_UNEXPECTED")))
        }
      }
      if function.isSync { work() } else { (function.queue ?? (view == nil ? defaultQueue : .main)).async(execute: work) }
    } catch {
      answer(.failure(error as! Exception))
    }
  }

  /// Megabytes as the system counts them against an app: now, and at the highest.
  private static func memory() -> [String: Any] {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    _ = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) } }
    return ["now": Double(info.phys_footprint) / 1e6, "peak": Double(info.ledger_phys_footprint_peak) / 1e6]
  }

  /// Makes a view, or gives one new props. Returns its number.
  @MainActor private static func update(_ number: Int?, _ parts: [AnyDefinition], _ props: [String: JS], _ module: String) throws -> Int {
    let id = number ?? views.count + 1
    if number == nil {
      guard let definition = parts.lazy.compactMap({ $0 as? AnyViewDefinition }).first else { throw Exception(name: "NoView", description: "\(module) has no view") }
      let view = definition.make(context)
      for case let events as EventsDefinition in definition.parts {
        for event in events.names {
          let dispatcher = Mirror(reflecting: view).children.first { ($0.value as? EventDispatcher).map { d in d.customName ?? "" == event } ?? false || ($0.value is EventDispatcher && $0.label == event) }?.value as? EventDispatcher
          guard let dispatcher else { throw Exception(name: "NoEvent", description: "The view has no dispatcher for \(event)") }
          dispatcher.handler = { write(["module": module, "view": id, "event": event, "body": json($0)]) }
        }
      }
      views[id] = (view, definition.parts)
    }
    let (view, own) = views[id]!
    for (name, value) in props {
      guard let prop = own.lazy.compactMap({ $0 as? AnyViewProp }).first(where: { $0.name == name }) else { throw Exception(name: "NoProp", description: "The view has no prop \(name)") }
      try prop.set(value, view)
    }
    for case let method as Updated in own { method.closure(view) }
    return id
  }

  /// The view with this number, for checks that drive it from Swift.
  @MainActor public static func view(_ number: Int) -> UIView? { views[number]?.view }
}

/// Optionals at the end can be left out.
private protocol Nothing {}
extension Optional: Nothing {}
