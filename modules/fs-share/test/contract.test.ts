/**
 * TypeScript, Kotlin and Swift have to agree on names that no compiler compares: a function with one argument
 * more fails only on the phone, an error code that nobody knows becomes "failed", and an event that is spelled
 * differently never comes. This reads the sources of all three.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
/** Every source file of one side; not its checks. */
const every = (folder: string, ending: string) =>
  readdirSync(new URL(folder, import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(ending) && !f.startsWith("check"))
    .map((f) => read(`${folder}/${f}`))
    .join("\n");

const wrapper = read("../../../src/native/fs-share.ts");
const native = { kotlin: read("../android/src/main/java/expo/modules/fsshare/FsShareModule.kt"), swift: read("../ios/FsShareModule.swift") };
const sources = { kotlin: every("../android/src/main/java/expo/modules/fsshare", ".kt"), swift: every("../ios", ".swift") };
const languages = ["kotlin", "swift"] as const;

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) throw new Error(`"${start}" is not there`);
  return text.slice(from + start.length, text.indexOf(end, from + start.length));
}
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);
const sorted = (names: string[]) => [...new Set(names)].sort();
const members = (name: string) => all(between(wrapper, `export interface ${name} {`, "\n}"), /^ {2}(\w+)\??:/gm);
const keys = (text: string) => sorted(all(text, /"(\w+)"(?: to |: )/g));

interface Signature {
  async: boolean;
  args: string[];
}
const TYPES: Record<string, string> = {
  String: "string",
  Boolean: "boolean",
  Bool: "boolean",
  "{ uri: string; name: string }[]": "NamedFile[]",
  "Required<OfferedFile>[]": "OfferedFile[]",
};
/** `List<PathFile>` and `[PathFile]` are `PathFile[]`. */
const type = (name: string) => TYPES[name] ?? name.replace(/^List<(\w+)>$/, "$1[]").replace(/^\[(\w+)\]$/, "$1[]");
const typesOf = (list: string) =>
  list
    .split(", ")
    .filter((p) => p.includes(": ") && !p.endsWith("Promise"))
    .map((p) => type(p.slice(p.indexOf(": ") + 2)));

const declared = [...between(wrapper, "interface Native {", "\n}").matchAll(/^ {2}(\w+)\??\((.*?)\): (.+);$/gm)].filter(([, name]) => name !== "addListener");
const functions = {
  typescript: Object.fromEntries(declared.map(([, name, list, result]) => [name!, { async: result!.startsWith("Promise<"), args: typesOf(list!) }])),
  kotlin: Object.fromEntries([...native.kotlin.matchAll(/\b(Async)?Function\("(\w+)"\)(?: Coroutine)? \{(?: ((?:\w+: [\w<>]+(?:, )?)+) ->)?/g)].map(([, async, name, list]) => [name!, { async: !!async, args: typesOf(list ?? "") }])),
  swift: Object.fromEntries([...native.swift.matchAll(/\b(Async)?Function\("(\w+)"\) \{(?: \(([^)]*)\)(?: -> [^\n]+?)? in)?/g)].map(([, async, name, list]) => [name!, { async: !!async, args: typesOf(list ?? "") }])),
} satisfies Record<string, Record<string, Signature>>;

describe("fs-share.ts and the native sides", () => {
  it("have the same functions with the same arguments", () => {
    const { chooseTree, ...both } = functions.typescript;
    expect(Object.keys(both).length).toBe(15);
    // Android has the folder picker of expo-file-system, whose permission lasts there.
    expect(chooseTree).toEqual({ async: true, args: [] });
    expect(functions.kotlin).toEqual(both);
    expect(functions.swift).toEqual(functions.typescript);
    expect(both.copyToTree).toEqual({ async: true, args: ["string", "string", "string", "string", "boolean"] });
  });

  it("give back what is promised", () => {
    const names: Record<string, string> = { string: "String", boolean: "Bool", "TreeEntry[]": "[[String: Any]]", ServerInfo: "[String: Any]", "{ uri: string; bytes: number }": "[String: Any]", Tree: "[String: Any]" };
    for (const [, name, , result] of declared) {
      const [, inner] = /^(?:Promise<)?(.+?)>?$/.exec(result!)!;
      const [plain, nothing] = inner!.split(" | ");
      const found = new RegExp(`Function\\("${name}"\\) \\{ (?:\\([^)]*\\) )?-> ([^\\n]+?) in`).exec(native.swift)?.[1];
      // (`chooseTree` answers through a promise)
      if (name !== "chooseTree") expect(found, name).toBe(plain === "void" ? undefined : `${names[plain!]}${nothing ? "?" : ""}`);
    }
    const entries = sorted(members("TreeEntry"));
    expect(keys(between(read("../android/src/main/java/expo/modules/fsshare/Tree.kt"), "fresh = true).map { mapOf(", "}"))).toEqual(entries);
    expect(keys(between(native.swift, "files(path) }?.map { [", "]"))).toEqual(entries);
    expect(keys(between(native.swift, "let kept = ", "])"))).toEqual(sorted(members("Tree")));
    const status = { kotlin: between(native.kotlin, "fun status(s: Server) = mapOf(", "\n"), swift: between(native.swift, "func status(_ s: Server) -> [String: Any] {\n", "\n") };
    const address = { kotlin: between(status.kotlin, "mapOf(", ")"), swift: between(sources.swift, "var asMap: ", "\n") };
    for (const language of languages) {
      expect(all(status[language], /"(\w+)"(?: to |: )s\./g), language).toEqual(members("ServerInfo"));
      expect(keys(address[language]), language).toEqual(sorted(members("LanAddress")));
    }
  });

  it("read the same fields of files, with the same defaults", () => {
    const fields = (text: string, start: string) => Object.fromEntries([...between(text, start, "\n}").matchAll(/@Field va[lr] (\w+): String = (".*")/g)].map(([, name, value]) => [name!, value!]));
    for (const name of ["NamedFile", "PathFile", "OfferedFile"]) {
      const kotlin = fields(native.kotlin, `class ${name} : Record {`);
      expect(fields(native.swift, `struct ${name}: Record {`), name).toEqual(kotlin);
      expect(sorted(Object.keys(kotlin)), name).toEqual(sorted(members(name)));
    }
  });

  it("know the same errors", () => {
    const codes = sorted(all(between(wrapper, "new Set<ShareErrorCode>([", "])"), /"(\w+)"/g));
    expect(codes.length).toBe(6);
    // ("empty" can't happen: fs-share.ts asks for nothing then)
    expect(sorted(all(sources.kotlin, /\bfail\("(\w+)"/g)).filter((c) => c !== "empty")).toEqual(codes);
    expect(sorted(all(sources.swift, /(?:fault|FolderFault)\("(\w+)"/g)).filter((c) => c !== "empty")).toEqual(codes);
    const known = all(between(wrapper, "export type ShareErrorCode = ", ";"), /"(\w+)"/g);
    expect(sorted(known)).toEqual(sorted([...codes, "unavailable"]));
  });

  it("send the same events", () => {
    const events = sorted(all(wrapper, /addListener\(name: "(\w+)"/g));
    expect(events).toEqual(["onServer", "onZip"]);
    for (const language of languages) {
      expect(sorted(all(between(native[language], "Events(", ")"), /"(\w+)"/g)), language).toEqual(events);
      expect(sorted(all(native[language], /sendEvent\("(\w+)"/g)), language).toEqual(events);
      expect(keys(between(native[language], 'sendEvent("onZip", ', "\n")), language).toEqual(["done", "job", "total"]);
    }
    expect(wrapper).toContain("fn: (e: { job: string; done: number; total: number }) => void");
    const types = sorted(all(between(wrapper, "export type ServerEvent =", ";\n\ninterface Native"), /type: "(\w+)"/g));
    expect(types.length).toBe(7);
    // Files that move have a type of their own for each direction.
    for (const language of languages) {
      expect(sorted([...all(sources[language], /\bemit\("(\w+)"/g), "in", "out"]), language).toEqual(types);
      for (const word of ["in", "out", "running", "broken", "part", "done", "idle", "closed", "wifi", "cable", "hotspot"]) expect(sources[language], `${language}: ${word}`).toContain(`"${word}"`);
    }
  });

  it("are found by Expo", () => {
    const config = JSON.parse(read("../expo-module.config.json")) as { platforms: string[]; android: { modules: string[] }; apple: { modules: string[]; podspecPath: string } };
    expect(config.platforms).toEqual(["android", "apple"]);
    expect(native.kotlin).toContain(`class ${config.android.modules[0]!.split(".").pop()} : Module()`);
    expect(native.swift).toContain(`final class ${config.apple.modules[0]}: Module`);
    expect(read(`../${config.apple.podspecPath}`)).toContain("s.exclude_files = 'ios/check/**/*'");
    for (const language of languages) expect(native[language], language).toContain('Name("FsShare")');
    expect(wrapper).toContain('requireOptionalNativeModule<Native>("FsShare")');
  });
});
