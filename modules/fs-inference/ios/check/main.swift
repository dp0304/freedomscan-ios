import Foundation

// Everything but the Expo part of the module, on this computer: see run.sh.

let module = URL(fileURLWithPath: CommandLine.arguments[1])
let models = URL(fileURLWithPath: CommandLine.arguments[2])
Checks.only = CommandLine.arguments.count > 3 ? CommandLine.arguments[3] : nil

let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("fs-inference-check-\(ProcessInfo.processInfo.processIdentifier)")
try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
print("ONNX Runtime \(Session.version), \(Cores.ofThisPhone.count) cores, \(Cores.ofThisPhone.fast) of them fast")

samplingChecks(try String(contentsOf: module.appendingPathComponent("android/src/test/resources/golden.txt"), encoding: .utf8))
tilesChecks()
tensorsChecks()
workersChecks()
filesChecks(temporary)
try modelStoreChecks(module.appendingPathComponent("android/src/androidTest/assets/test/identity.onnx").path, temporary)
try InferenceChecks(module, models: models, temporary).run()

try? FileManager.default.removeItem(at: temporary)
print(Checks.failures == 0 ? "all good" : "\(Checks.failures) problems")
exit(Checks.failures == 0 ? 0 : 1)
