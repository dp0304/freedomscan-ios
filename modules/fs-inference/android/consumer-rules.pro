# ONNX Runtime's native side finds these classes by name. Its client for usage statistics is left
# out on purpose, and the app ignores the library's own rules for it (see app-plugin). R8 then
# removes it, up to a shell of `HttpClient`: that has @Keep annotations, but no constructor and no
# code any more.
-keep class !ai.onnxruntime.telemetry.**,!ai.onnxruntime.TelemetryInitializer,ai.onnxruntime.** { *; }
