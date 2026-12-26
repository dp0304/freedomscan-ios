/**
 * This module is written in TypeScript, Kotlin and Swift, and no compiler compares their names: an
 * option that one side does not know is silently ignored, a result under another name is undefined.
 * This test reads the sources and compares them.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { detectText, loadModel, recognizeText, runModel } from "../../../src/native/inference.ts";

const native = vi.hoisted(() => ({ calls: {} as Record<string, unknown[]> }));
vi.mock("expo", () => {
  const ms = {};
  const answers: Record<string, object> = { load: {}, detect: { width: 1, height: 1, data: new Uint8Array(1), ms }, recognize: { lines: [], ms }, run: { outputs: [{ uri: "a" }, { uri: "a" }, { uri: "a" }], views: [], ms } };
  const module = Object.fromEntries(Object.keys(answers).map((name) => [name, async (...args: unknown[]) => ((native.calls[name] = args), answers[name])]));
  return { requireOptionalNativeModule: () => ({ ...module, cancel: () => {}, addListener: () => {} }) };
});

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const kotlin = (name: string) => read(`../android/src/main/java/expo/modules/fsinference/${name}.kt`);
const swift = (name: string) => read(`../ios/${name}.swift`);
const typescript = read("../../../src/native/inference.ts");
const modules = { kotlin: kotlin("FsInferenceModule"), swift: swift("FsInferenceModule") };

/** What stands between `start` and the next `end`. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) throw new Error(`"${start}" is not there`);
  return text.slice(from + start.length, text.indexOf(end, from + start.length));
}
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();
const words = (text: string) => sorted(all(text, /"([^"]+)"/g));
const members = (name: string) => sorted(all(between(typescript, `interface ${name} {`, "\n}"), /^ {2}(\w+)\??:/gm));

/** Both languages, and what TypeScript says, in the same words. */
function plain(type: string): string {
  const names: Record<string, string> = { Int: "number", Double: "number", Bool: "boolean", Boolean: "boolean", String: "string", Data: "bytes", ByteArray: "bytes", Uint8Array: "bytes", NativeImage: "ImageRecord", NativeRun: "RunRecord", LoadOptions: "LoadRecord", object: "RecognizeRecord" };
  const list = /^(?:List<(.+)>|\[(.+)\]|(.+)\[\])(\?)?$/.exec(type);
  if (list) return `${plain(list[1] ?? list[2] ?? list[3]!)}[]${list[4] ?? ""}`;
  const optional = type.endsWith("?") || type.endsWith(" | null");
  const name = type.replace(/\?$| \| null$/, "");
  return (names[name] ?? name) + (optional ? "?" : "");
}

/** `{ ImageRecord: { uri: "string?", width: "number = 0" } }` */
function records(text: string): Record<string, Record<string, string>> {
  const value = (v: string | undefined) => (v === undefined || v === "null" ? "" : ` = ${v.replace("emptyList()", "[]").replace(/\.0$/, "")}`);
  return Object.fromEntries(
    [...text.matchAll(/(?:class|struct) (\w+Record) ?: Record \{([\s\S]*?)\n\}/g)].map(([, name, body]) => [
      name,
      Object.fromEntries([...body!.matchAll(/@Field va[lr] (\w+): ([^=\n]+?)(?: = (.+))?$/gm)].map(([, field, type, start]) => [field, plain(type!) + value(start)])),
    ]),
  );
}

/** `{ cancel: "job: number", … }`, without the promise. */
const functions = (text: string) => Object.fromEntries([...text.matchAll(/Function\("(\w+)"\) \{ \(?(.*?)\)? (?:->|in)/g)].map(([, name, list]) => [name, parameters(list!)]));
const parameters = (list: string) => {
  const parts = list.split(", ").map((p) => p.split(": ") as [string, string]);
  return parts.filter(([, type]) => type !== "Promise").map(([name, type]) => `${name}: ${plain(type)}`);
};
const types = (list: string[]) => list.map((p) => p.split(": ")[1]);

/** The names in what the function `name` answers. */
const answer = (text: string, name: string) => sorted(all(text.slice(text.indexOf(`AsyncFunction("${name}")`)).split("\n    AsyncFunction(")[0]!.split("\n  }\n")[0]!, /"(\w+)"(?: to |: |\] = )/g));
const description = (text: string, of: string) => sorted(all(between(text, `describe(${of}`, "\n\n"), /"(\w+)"(?: to |: )/g));

describe("the module in TypeScript, Kotlin and Swift", () => {
  it("has the same functions with the same arguments", () => {
    const [android, apple] = [functions(modules.kotlin), functions(modules.swift)];
    expect(sorted(Object.keys(android))).toEqual(["cancel", "detect", "load", "recognize", "release", "run", "status"]);
    expect(apple).toEqual(android);
    const wrapper = [...between(typescript, "interface NativeInference {", "\n}").matchAll(/^ {2}(\w+)\((.*?)\): /gm)].filter(([, name]) => name !== "addListener");
    expect(Object.fromEntries(wrapper.map(([, name, list]) => [name, types(list ? parameters(list) : [])]))).toEqual(Object.fromEntries(Object.entries(android).map(([name, list]) => [name, types(list)])));
  });

  it("has the same options with the same defaults", () => {
    const [android, apple] = [records(kotlin("Records")), records(swift("Records"))];
    expect(Object.keys(android)).toHaveLength(9);
    expect(android.OutputRecord).toMatchObject({ kind: 'string = "raw"', quality: "number = 92", paste: "PasteRecord?" });
    expect(apple).toEqual(android);
  });

  it("knows every option that the TypeScript side sends", async () => {
    const image = { width: 1, height: 1, data: new Uint8Array(4) };
    const picture = { image: "file:///a.jpg", crop: { x: 0, y: 0, width: 1, height: 1 }, width: 1, height: 1, side: 1, multiple: 1, fit: "contain", pad: 1, order: "rgb", layout: "nchw", dtype: "uint8", scale: 1, mean: 1, std: 1, threshold: 1 } as const;
    const values = { range: [0, 1], layout: "nchw", width: 1, height: 1 } as const;
    await loadModel("a", "file:///a.onnx", { threads: 1, provider: "cpu", keepMemory: true });
    await detectText({ image });
    await recognizeText({ image, quads: [], size: { width: 1, height: 1 }, threads: 1 });
    await runModel({
      id: "a",
      inputs: { a: picture, b: { ...picture, image }, c: { dims: [1], data: [1], dtype: "float32" }, d: { dims: [1], uri: "file:///a.f32" } },
      outputs: {
        raw: { as: "raw", file: true },
        map: { ...values, as: "map", sigmoid: true, stretch: true, file: true },
        image: { ...values, as: "image", format: "png", quality: 1, order: "bgr", paste: { mask: image, order: "gray", feather: 1 } },
      },
      tiles: { overlap: 1, zoom: 1 },
    });

    const known = records(swift("Records"));
    const sent: Record<string, Set<string>> = {};
    const look = (type: string, value: unknown) => {
      if (Array.isArray(value)) return value.forEach((v) => look(type.slice(0, -2), v));
      if (typeof value !== "object" || value === null || !(type in known)) return;
      for (const [key, inner] of Object.entries(value)) {
        (sent[type] ??= new Set()).add(key);
        look((known[type]![key] ?? "").split(" ")[0]!.replace("?", ""), inner);
      }
    };
    for (const [name, list] of Object.entries(functions(modules.swift))) list.forEach((p, i) => look(p.split(": ")[1]!, native.calls[name]?.[i]));
    // All of them are known, and nothing is known that nobody can send.
    expect(Object.fromEntries(Object.entries(sent).map(([type, keys]) => [type, sorted(keys)]))).toEqual(Object.fromEntries(Object.entries(known).map(([type, fields]) => [type, sorted(Object.keys(fields))])));
    // The test above sends everything that the types allow.
    expect(members("ImageInput")).toEqual(sorted(Object.keys(picture)));
    expect(members("LoadOptions")).toEqual(sorted(Object.keys(known.LoadRecord!)));
  });

  it("answers with the names that the types promise", () => {
    const port = members("Port");
    const promised = {
      load: members("ModelInfo"),
      status: members("InferenceStatus"),
      detect: sorted(all(between(typescript, "file: boolean): Promise<{", "}>"), /(\w+)\??:/g)),
      recognize: ["at", "ids", "lines", "ms", "probs", "steps"], // with `LineTokens` of packages/ocr
      run: ["ms", "outputs", "views"],
    };
    const output = sorted(all(between(typescript, "type NativeOutput = {", "}"), /(\w+)\?:/g));
    for (const [language, text] of Object.entries(modules)) {
      for (const [name, names] of Object.entries(promised)) expect(answer(text, name), `${language}: ${name}`).toEqual(names);
      expect(description(text, language === "kotlin" ? "port: " : "_ port: "), language).toEqual(port);
      expect(description(text, language === "kotlin" ? "t: Times" : "_ t: Times"), language).toEqual(members("JobTimes"));
      expect(description(text, language === "kotlin" ? "v: Runs.View" : "_ v: Runs.View"), language).toEqual(members("ImageView"));
      const results = text.slice(text.indexOf(language === "kotlin" ? "describe(r: Runs.Result)" : "describe(_ r: Runs.Result)"));
      expect(sorted(all(results.slice(0, results.search(/Promise\.catching|extension Promise/)), /"(\w+)"(?: to |: )/g)), language).toEqual(output);
      expect(text, language).toMatch(/"job"(?: to |: )job, "done"(?: to |: )done/);
    }
  });

  it("knows the same errors, networks' types, channels and providers", () => {
    const cases = (text: string, name: string) => sorted(all(between(text, `enum ${name}: String`, "\n}"), /^ {2}case (\w+)$/gm));
    const errors = words(between(typescript, "type InferenceErrorCode =", ";"));
    expect(errors).toHaveLength(8);
    expect(sorted(all(between(kotlin("Problem"), "enum class Problem", "\n}"), /\("(\w+)"\)/g))).toEqual(errors);
    expect(cases(swift("core/Problem"), "Problem")).toEqual(errors);

    const tensors = words(between(typescript, "type TensorType =", ";"));
    expect(sorted(all(between(kotlin("Tensors"), "val TYPES = mapOf(", "\n  )"), /"(\w+)" to/g))).toEqual(tensors);
    expect(sorted(all(between(swift("core/Ort"), "let known: [TensorType] = [", "]"), /\.(\w+)/g))).toEqual(tensors);

    const orders = words(between(typescript, 'order?: "rgb" | "bgr" | "gray"', ";")).concat("rgb", "bgr", "gray");
    expect(sorted(all(between(kotlin("Tensors"), "enum class Channels", "\n}"), /\("(\w+)", \d\)/g))).toEqual(sorted(orders));
    expect(cases(swift("core/Tensors"), "Channels")).toEqual(sorted(orders));

    const providers = sorted(["cpu", ...words(between(typescript, "provider?: ", ";"))]);
    const android = all(between(kotlin("Models"), "enum class Provider", "\n}"), /\("(\w+)"\)/g);
    const apple = cases(swift("core/Ort"), "Provider");
    expect([android[0], android.includes("cpu"), apple.includes("cpu")]).toEqual(["cpu", true, true]);
    expect(sorted([...android, ...apple])).toEqual(providers);
  });

  it("waits, keeps and limits the same", () => {
    const constants = (text: string, pattern: RegExp) => Object.fromEntries([...text.matchAll(pattern)].map(([, name, v]) => [name!.toLowerCase().replaceAll("_", ""), Number(v!.replaceAll("_", ""))]));
    const files = { Inference: "core/Inference", Lines: "core/Lines", Files: "core/Files", FsInferenceModule: "FsInferenceModule" };
    const names = ["tidyeveryms", "pictureidlems", "modelidlems", "height", "step", "maxwidth", "keepnumbers", "smallphone"];
    const pick = (o: Record<string, number>) => Object.fromEntries(names.map((n) => [n, o[n]]));
    const android = pick(constants(Object.keys(files).map(kotlin).join("\n"), /const val (\w+) = ([\d_]+)L?$/gm));
    expect(android).toMatchObject({ modelidlems: 120_000, pictureidlems: 15_000, maxwidth: 3200 });
    expect(pick(constants(Object.values(files).map(swift).join("\n"), /static let (\w+)(?:: \w+)? = ([\d_]+)(?:\.0)?$/gm))).toEqual(android);
  });

  it("is built with the same runtime and the same networks", () => {
    const [gradle, podspec] = [read("../android/build.gradle"), read("../FsInference.podspec")];
    const version = /def onnxRuntime = '([\d.]+)'/.exec(gradle)![1]!;
    expect(podspec).toContain(`s.dependency 'onnxruntime-c', '${version}'`);
    expect(read("../ios/onnxruntime.sh")).toContain(version);
    const list = (text: string, start: string) => all(between(text, start, "]"), /'([^']+)'/g);
    expect(list(podspec, "model_files = [")).toEqual(list(gradle, "def files = ["));
  });
});
