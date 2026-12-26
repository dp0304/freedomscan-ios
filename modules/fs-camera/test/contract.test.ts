/**
 * The camera is written in five languages, and no compiler compares their names: a prop that only one side
 * knows is silently ignored, a hint that only one side knows shows nothing. This reads the sources of
 * TypeScript, Kotlin, Swift and C++ and compares them.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const kotlin = (name: string) => read(`../android/src/main/java/expo/modules/fscamera/${name}`);
const swift = (name: string) => read(`../ios/${name}.swift`);

const wrapper = read("../../../src/native/scan-camera.tsx");
const codes = read("../../../src/native/codes.ts");
const bridge = { kotlin: kotlin("FsCameraModule.kt"), swift: swift("FsCameraModule") };
const view = { kotlin: kotlin("FsCameraView.kt"), swift: swift("core/Stage") };

/** What stands between `start` and the next `end`. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) throw new Error(`"${start}" is not there`);
  return text.slice(from + start.length, text.indexOf(end, from + start.length));
}
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);
const sorted = (names: string[]) => [...new Set(names)].sort();

const members = (name: string) => all(between(wrapper, `interface ${name} `, "\n}"), /^ {2}(\w+)\??:/gm);
const words = (type: string) => all(between(wrapper, `type ${type} =`, ";\n"), /"([^"]+)"/g);
/** Keys of the map that starts after `start` (one `"key" to …` or `"key": …` per line, or all on one). */
const keys = (text: string, start: string, end: string) => sorted(all(between(text, start, end), /"(\w+)"(?: to |: )/g));
/** `{ quality: 1, shutterSound: true }`, whichever language wrote it. */
const fields = (text: string, name: string) =>
  Object.fromEntries([...between(text, `${name}`, "\n}").matchAll(/@Field va[lr] `?(\w+)`?: \w+ = (\S+)/g)].map(([, field, value]) => [field!, value!.replace(/\.0$/, "")]));
/** `{ readCodes: ["uri: string", …] }` of the module itself, without the promise. */
function functions(text: string): Record<string, string[]> {
  const names: Record<string, string> = { Uri: "string", String: "string", Int: "number", Double: "number", Boolean: "boolean", Bool: "boolean", "List<String>": "string[]", "[String]": "string[]" };
  const own = text.slice(0, text.indexOf("View(FsCameraView"));
  return Object.fromEntries(
    [...own.matchAll(/Function\("(\w+)"\) \{(?: \(?([\w:<>[\], ]+?)\)? (?:->|in\b))?/g)].map(([, name, list]) => [
      name,
      (list ?? "").split(", ").filter((p) => p.includes(": ") && !p.endsWith("Promise")).map((p) => p.replace(/: (.+)$/, (_, type: string) => `: ${names[type] ?? type}`)),
    ]),
  );
}
/** What a prop is when React takes it away, in the words of both languages. */
const defaults = (text: string) =>
  Object.fromEntries([...text.matchAll(/\bProp\("(\w+)"\) \{ ?.*? (?:->|in) (.*?) \}$/gm)].map(([, name, body]) => [name!, (/(?:\?:|\?\?) (\S+)$/.exec(body!)?.[1] ?? "").replace("emptyList()", "[]").replace(/(?:\.0)?f?$/, "").replace("OutlineView.DEFAULT_ACCENT", "")]));

const languages = ["kotlin", "swift"] as const;

describe("scan-camera.tsx and the native sides", () => {
  const props = members("ScanCameraProps").filter((p) => p !== "ref");
  const events = sorted(props.filter((p) => p.startsWith("on")));

  it("have the same props, and the same without them", () => {
    expect(props.length).toBeGreaterThan(20);
    for (const language of languages) expect(sorted(all(bridge[language], /\bProp\("(\w+)"\)/g)), language).toEqual(sorted(props.filter((p) => !p.startsWith("on"))));
    expect(defaults(bridge.kotlin)).toMatchObject({ active: "true", flash: '"off"', zoom: "0", barcodes: "[]" });
    expect(defaults(bridge.swift)).toEqual(defaults(bridge.kotlin));
    // The three words that decide something: any other value is the default.
    for (const word of ['value == "front"', 'value == "max"', 'value == "16:9"']) for (const language of languages) expect(bridge[language], language).toContain(word);
  });

  it("have the same events, and the views can send each of them", () => {
    for (const language of languages) expect(sorted(all(between(bridge[language], "Events(", ")"), /"(\w+)"/g)), language).toEqual(events);
    expect(sorted(all(view.kotlin, /private val (on\w+) by EventDispatcher/g))).toEqual(events);
    const apple = swift("FsCameraView");
    expect(sorted(all(apple, /^ {2}let (on\w+) = EventDispatcher\(\)$/gm))).toEqual(events);
    expect(sorted(all(between(view.swift, "enum CameraEvent", "\n}"), /\b(on\w+)/g))).toEqual(events);
    // Each one through its own dispatcher.
    expect(sorted([...apple.matchAll(/case \.(on\w+): (on\w+)\(body\)/g)].filter(([, from, to]) => from === to).map((m) => m[1]!))).toEqual(events);
  });

  it("have the same functions with the same arguments", () => {
    const own = functions(bridge.kotlin);
    expect(own).toEqual({ stats: [], readCodes: ["uri: string", "kinds: string[]", "side: number"], joinWifi: ["ssid: string", "password: string", "security: string", "hidden: boolean"], analyzeFile: ["uri: string", "options: AnalyzeOptions"] });
    expect(functions(bridge.swift)).toEqual(own);
    const called = [...between(codes, "interface Native {", "\n}").matchAll(/^ {2}(\w+)\?\((.*?)\): /gm)].map(([, name, list]) => [name, list!.replace("readonly ", "").split(", ")]);
    expect(called).toEqual(["readCodes", "joinWifi"].map((name) => [name, own[name]]));
    expect(sorted(all(between(wrapper, "interface NativeModule {", "\n}"), /^ {2}(\w+)\(/gm))).toEqual(["analyzeFile", "stats"]);
    for (const [language, name] of [["kotlin", "class AnalyzeOptions : Record {"], ["swift", "struct AnalyzeOptions: Record {"]] as const) expect(fields(bridge[language], name), language).toEqual({ detect: '"page"', guide: "0", repeat: "1" });
  });

  it("have the same methods of the view, options and errors", () => {
    const methods = sorted(all(between(wrapper, "interface ScanCameraRef ", "\n}"), /^ {2}(\w+)\(/gm));
    const parts = { kotlin: between(bridge.kotlin, "View(FsCameraView::class)", "GroupView"), swift: bridge.swift.slice(bridge.swift.indexOf("View(FsCameraView.self)")) };
    for (const language of languages) expect(sorted(all(parts[language], /AsyncFunction\("(\w+)"\)/g)), language).toEqual(methods);
    const options = { kotlin: fields(bridge.kotlin, "class PictureOptions : Record {"), swift: fields(bridge.swift, "struct PictureOptions: Record {") };
    expect(options.kotlin).toEqual({ quality: "1", shutterSound: "true" });
    expect(options.swift).toEqual(options.kotlin);
    expect(sorted(Object.keys(options.swift))).toEqual(sorted(members("TakePictureOptions")));
    for (const language of languages) expect(sorted(all(view[language], /"(ERR_\w+)"/g)), language).toEqual(["ERR_CAMERA_NOT_READY", "ERR_CAPTURE_FAILED"]);
  });

  it("send the fields that the types promise", () => {
    const quad = sorted(members("QuadEvent"));
    const inline = (event: string) => sorted(all(between(wrapper, `  ${event}?: (`, "=> void"), /(\w+): (?:number|string|CameraErrorCode)/g));
    const found = {
      kotlin: {
        quad: [keys(view.kotlin, "private fun quadEvent(", "\n  )\n"), keys(view.kotlin, "private fun showNothing()", "\n  }\n")],
        ready: keys(view.kotlin, "onCameraReady(\n", "\n      )\n"),
        photo: keys(view.kotlin, "promise.resolve(", "\n              )\n"),
        analysis: keys(kotlin("FileAnalysis.kt"), "val result = mapOf(", "\n    )\n"),
        layout: keys(view.kotlin, "onPreviewLayout(\n", "\n    )\n"),
        zoom: keys(view.kotlin, "onZoom(mapOf(", "))"),
        error: keys(view.kotlin, "onMountError(mapOf(", "))"),
        code: keys(between(view.kotlin, "private fun tellCodes", "\n  }\n"), "          mapOf(", "\n"),
        read: keys(kotlin("FileAnalysis.kt"), "fun codes(", "\n  }\n"),
      },
      swift: {
        quad: [keys(view.swift, "private func quadEvent(", "\n  }\n"), keys(view.swift, "private func showNothing()", "\n  }\n")],
        ready: keys(view.swift, "send(.onCameraReady, [", "])"),
        photo: keys(view.swift, "done(.success([", "]))"),
        analysis: keys(swift("core/Pictures"), "let result: [String: Any] = [\n", "\n    ]\n"),
        layout: keys(view.swift, "send(.onPreviewLayout, [", "])"),
        zoom: keys(view.swift, "send(.onZoom, [", "])"),
        error: keys(view.swift, "send(.onMountError, [", "])"),
        code: keys(between(view.swift, "private func tellCodes", "\n  }\n"), "return [", "]"),
        read: keys(swift("core/Pictures"), "static func codes(", "\n  }\n"),
      },
    };
    for (const language of languages) {
      expect(found[language], language).toEqual({
        quad: [quad, quad],
        ready: sorted(members("CameraReadyEvent")),
        photo: sorted(members("ScanPhoto")),
        analysis: sorted(members("FrameAnalysis")),
        layout: inline("onPreviewLayout"),
        zoom: inline("onZoom"),
        error: inline("onMountError"),
        code: sorted(members("ScannedBarcode")),
        read: sorted(all(between(codes, "interface ReadCode {", "\n}"), /^ {2}(\w+):/gm)),
      });
    }
    for (const text of Object.values(view)) expect(text).toMatch(/onBarcodes[^\n]*\(?\n?[^\n]*(?:\n\s+)?"codes"/);
  });

  it("know the same hints, in the order of fs_scan.h", () => {
    const hints = words("ScanHint");
    expect(all(between(kotlin("LiveFinder.kt"), "enum class Hint", "\n}"), /\("(\w+)"\)/g)).toEqual(hints);
    expect(all(between(swift("core/Finder"), "enum Hint: String", "\n}"), /= "(\w+)"/g)).toEqual(hints);
    expect(all(between(read("../cpp/fs_scan.h"), "typedef enum fs_hint {", "}"), /FS_HINT_(\w+)/g).map((h) => h.toLowerCase())).toEqual(hints);
  });

  it("know the same errors and kinds of barcodes", () => {
    expect(sorted(all(between(kotlin("CameraSession.kt"), "object CameraProblem {", "\n}"), /= "(\w+)"/g))).toEqual(sorted(words("CameraErrorCode")));
    expect(sorted(all(between(swift("core/Session"), "enum Code: String", "}"), /= "(\w+)"/g))).toEqual(sorted(words("CameraErrorCode")));
    const kinds = sorted(words("ScanBarcodeType"));
    expect(sorted(all(kotlin("CodeReader.java"), /FORMATS\.put\("(\w+)"/g))).toEqual(kinds);
    expect(sorted(all(codes.slice(codes.indexOf("ALL_CODES"), codes.indexOf("];")), /"(\w+)"/g))).toEqual(kinds);
    // Vision reads all but one.
    expect(sorted([...all(between(swift("core/Codes"), "static let kinds: [String: [VNBarcodeSymbology]] = [", "\n  ]"), /^ {4}"(\w+)": /gm), "maxicode"])).toEqual(kinds);
  });

  it("answer the question about a network with the same three words", () => {
    const answers = all(between(codes, "joinWifi?(", ";").split("Promise<")[1]!, /"(\w+)"/g);
    expect(answers).toEqual(["saved", "no", "unavailable"]);
    // (the lines that answer, not the comments about them)
    const said = (text: string) => sorted(all(text.split("\n").filter((line) => /resolve\(|return "/.test(line) && !line.includes("//")).join("\n"), /"([a-z]+)"/g));
    expect(said(bridge.kotlin)).toEqual(sorted(answers));
    expect(said(bridge.swift + between(swift("core/Wifi"), "static func answer(", "\n  }\n"))).toEqual(sorted(answers));
  });

  it("wait and count the same", () => {
    // Kotlin counts in milliseconds, Swift in seconds.
    const k = (file: string, name: string) => Number(new RegExp(`\\b(?:const val|private val) ${name} = ([\\d.]+)`).exec(kotlin(file))![1]);
    const s = (file: string, name: string) => Number(new RegExp(`static let ${name} = ([\\d.]+)$`, "m").exec(swift(`core/${file}`))![1]);
    expect([s("Stage", "quadsEvery") * 1000, s("Stage", "zoomsEvery") * 1000, s("Stage", "echo") * 1000, s("Stage", "freeze") * 1000]).toEqual([k("FsCameraView.kt", "QUAD_EVERY_MS"), k("FsCameraView.kt", "ZOOM_EVERY_MS"), k("FsCameraView.kt", "ECHO_MS"), k("FsCameraView.kt", "FREEZE_MS")]);
    expect([s("Codes", "reads"), s("Codes", "misses"), s("Codes", "still"), s("Codes", "every") * 1000]).toEqual([k("CodeWatcher.kt", "READS"), k("CodeWatcher.kt", "MISSES"), k("CodeWatcher.kt", "STILL"), k("CodeWatcher.kt", "EVERY_MS")]);
    expect([s("Session", "mostRetries"), s("Hardware", "longest"), s("Pictures", "frame")]).toEqual([k("CameraSession.kt", "MOST_RETRIES"), k("CameraSession.kt", "most"), k("FileAnalysis.kt", "FRAME")]);
  });

  it("measure under names that the dev screen knows", () => {
    const names = (text: string) => sorted(all(text, /(?:CameraStats(?:\.shared)?\.set\(|out\[)"(\w+)"/g));
    const [android, apple] = [names(view.kotlin + kotlin("CameraStats.kt")), names(view.swift + swift("core/Stats"))];
    const shown = all(read("../../../app/dev/camera.tsx"), /stats\.(\w+)/g);
    expect(shown.length).toBeGreaterThan(3);
    for (const name of shown) expect([android, apple].every((n) => n.includes(name)), name).toBe(true);
    // Memory is counted in another way, and the preview layer does not tell the size of its pictures.
    expect(apple.filter((n) => !android.includes(n))).toEqual(["memoryMb"]);
    expect(android.filter((n) => !apple.includes(n))).toEqual(["javaHeapMb", "nativeHeapMb", "previewHeight", "previewWidth"]);
  });
});
