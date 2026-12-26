/**
 * The folders as the app uses them: `src/native/fs-share.ts`, `deliver.ts` and `mirror.ts` as they are, the
 * module in a process of its own, a library on this Mac, and real folders to copy it to. The windows of the
 * system open on a screen that plays the user (app/main.swift).
 *
 *   node ios/check/calls.ts <program from run.sh> <empty work folder>
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { startModule } from "../../../fs-inference/ios/check/expo/host.ts";
import type { AppContextValue } from "../../../../src/state/app.tsx";

const [program, work] = process.argv.slice(2);
if (!program || !work) throw new Error("usage: node calls.ts <program> <folder>");
const at = (...parts: string[]) => path.join(work, ...parts);
const home = at("home");
mkdirSync(home, { recursive: true });
const module = startModule(program, "FsShare", { CFFIXED_USER_HOME: home });
const screen = module.module("Screen");

// What the three files import, as far as they use it here.
const world = { state: "active", previewed: [] as string[], canPreview: true };
(globalThis as { __world?: typeof world }).__world = world;
const stubs: Record<string, string> = {
  "react-native": "export const Platform = { OS: 'ios' }; export const AppState = { addEventListener: () => ({ remove() {} }) };",
  "expo-intent-launcher": "export const startActivityAsync = async () => { throw new Error('Android'); };",
  "expo-file-system": `import { statSync } from "node:fs"; import { fileURLToPath } from "node:url";
    export class File { constructor(uri) { this.uri = uri; } get name() { return decodeURIComponent(this.uri.split("/").pop()); } get size() { return statSync(fileURLToPath(this.uri)).size; }
      async canPreview() { return globalThis.__world.canPreview; } async preview(o) { globalThis.__world.previewed.push(o.title); } }
    export class Directory { static pickDirectoryAsync() { throw new Error("the picker that keeps no permission"); } } export const Paths = {};`,
  "./files.ts": "export const readUri = null, writeCacheFile = null; export const cacheFile = (_, name) => ({ uri: globalThis.__cache + encodeURIComponent(name) });",
  "./platform.ts": "export const shareFile = null, deviceName = 'iPhone';",
  "./docs.ts": "export const docs = { settle: async () => {} };",
};
(globalThis as { __cache?: string }).__cache = `${pathToFileURL(at("cache")).href}/`;
mkdirSync(at("cache"), { recursive: true });
registerHooks({
  resolve: (name, context, next) => (stubs[name] && !(name.startsWith(".") && !context.parentURL?.includes("/src/native/")) ? { url: `data:text/javascript,${encodeURIComponent(stubs[name])}`, shortCircuit: true } : next(name, context)),
  // Node only leaves the types out; some of our packages need more.
  load: (url, context, next) => (url.endsWith(".ts") ? { format: "module", shortCircuit: true, source: transformSync(readFileSync(fileURLToPath(url), "utf8"), { loader: "ts", format: "esm" }).code } : next(url, context)),
});
const app = (file: string) => pathToFileURL(path.resolve(import.meta.dirname, "../../../../src/native", file)).href;
const share = (await import(app("fs-share.ts"))) as typeof import("../../../../src/native/fs-share.ts");
const deliver = (await import(app("deliver.ts"))) as typeof import("../../../../src/native/deliver.ts");
const { canMirror, mirror } = (await import(app("mirror.ts"))) as typeof import("../../../../src/native/mirror.ts");
const { libraryChanges } = await import("../../../../src/lib/library/changes.ts");

let wrong = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) wrong++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
const same = (got: unknown, want: unknown, text: string) => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  check(a === b, a === b ? text : `${text}: ${a} instead of ${b}`);
};
async function until(what: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 15_000;
  while (!(await ready())) {
    if (Date.now() > end) return check(false, `waited in vain for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
const shown = (what: string) => until(what, async () => ((await screen.shown!()) as string).startsWith(what));
async function fails(code: string, name: string, work: () => Promise<unknown>): Promise<void> {
  try {
    const got = await work();
    check(false, `${name}: no error but ${JSON.stringify(got)}`);
  } catch (e) {
    const error = e as InstanceType<typeof share.ShareError>;
    check(e instanceof share.ShareError && error.code === code, `${name}: ${error.code} "${error.message.replaceAll("\n", " ").slice(0, 90)}"`);
  }
}
/** "a.pdf=content" for everything in a folder. */
function tree(folder: string): string[] {
  const all = readdirSync(folder, { recursive: true, withFileTypes: true }).map((e) => {
    const file = path.join(e.parentPath, e.name);
    return path.relative(folder, file).normalize("NFC") + (e.isDirectory() ? "/" : `=${readFileSync(file, "utf8")}`);
  });
  return all.sort();
}
const folder = (name: string) => {
  mkdirSync(at(name), { recursive: true });
  return at(name);
};

// The user chooses ----------------------------------------------------------------------------------------
check(share.canCopyToTree && deliver.canSaveToFolder && deliver.canOpenWith && canMirror, "the app offers folders on the iPhone");
const chosen = folder("雲端/掃描 Scans");
const first = share.chooseTree();
await shown("picker");
await screen.pick!([chosen]);
const one = await first;
check(/^folder:\/\/[0-9a-f-]{36}$/.test(one?.uri ?? "") && one?.name === "掃描 Scans", `a folder: ${JSON.stringify(one)}`);
for (const pulledDown of [false, true]) {
  const none = share.chooseTree();
  await shown("picker");
  await screen.cancel!(pulledDown);
  same(await none, null, pulledDown ? "pulled down" : "closed again");
}
const twice = share.chooseTree();
await shown("picker");
await screen.pick!([chosen]);
same((await twice)?.uri, one!.uri, "the same folder again has the same address");
// The library lies in the app's own folder.
const own = share.chooseTree();
await shown("picker");
await screen.pick!([path.join(home, "Documents/Freedomscan")]);
await shown("alert");
check(/own documents.*\[OK\]$/.test(await screen.shown!()), `the app's own folder: ${await screen.shown!()}`);
await screen.press!();
await shown("picker");
await screen.pick!([folder("other")]);
same((await own)?.name, "other", "and then another one");
share.leaveTree((await own)!.uri);
const [lost, asked] = [share.chooseTree(), share.chooseTree()];
same(await lost, null, "asked twice: the first one is over");
await until("the picker", async () => (await screen.shown!()) === "picker");
await screen.cancel!(false);
same(await asked, null, "and so is the second");

// Files that were made -------------------------------------------------------------------------------------
const made = (name: string, text: string) => {
  writeFileSync(at("cache", name), text);
  return { uri: `${(globalThis as { __cache?: string }).__cache}${encodeURIComponent(name)}`, name, mime: deliver.mimeOf(name) };
};
const report = made("報告 #1.docx", "report");
const saving = deliver.saveToFolder([report, made("b.pdf", "b")], null);
await shown("picker");
await screen.pick!([chosen]);
const kept = await saving;
same([kept?.folder.uri, kept?.folder.name, kept?.names], [one!.uri, one!.name, ["報告 #1.docx", "b.pdf"]], "saved after the question where");
same((await deliver.saveToFolder([report], kept!.folder))?.names, ["報告 #1 (2).docx"], "the next time without a question");
same(tree(chosen), ["b.pdf=b", "報告 #1 (2).docx=report", "報告 #1.docx=report"], "what is there");
await fails("failed", "a file that is not there", () => deliver.saveToFolder([{ ...report, uri: `${report.uri}x` }], kept!.folder));
same(await share.treeName("folder://nobody"), null, "a folder nobody knows has no name");
await fails("gone", "and takes nothing", () => share.copyToTree(report.uri, "folder://nobody", "a.docx", report.mime));
await deliver.openWith(report);
same(world.previewed, ["報告 #1.docx"], "opened in the iPhone's viewer");

// A library with its second copy ----------------------------------------------------------------------------
const root = folder("library");
type Doc = { id: string; folderPath: string; fileName: string; fileStatus: string; versionNumber: number; sizeBytes: number; sensitivity: string };
const docs = new Map<string, Doc>();
/** Writes a document as the app does and changes the index. */
function doc(id: string, where: string, text: string, sensitivity = "normal"): void {
  const old = docs.get(id);
  if (old) rmSync(path.join(root, old.folderPath, old.fileName), { force: true });
  const file = path.join(root, where);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  docs.set(id, { id, folderPath: path.dirname(where) === "." ? "" : path.dirname(where), fileName: path.basename(where), fileStatus: "ready", versionNumber: (old?.versionNumber ?? 0) + 1, sizeBytes: Buffer.byteLength(text), sensitivity });
}
let settings = { saveFolder: null, mirror: null } as unknown as AppContextValue["settings"];
let gone = 0;
const context = {
  library: {
    rootName: "library",
    repo: { listDocuments: async () => [...docs.values()] },
    files: {
      uri: (p: string) => pathToFileURL(path.join(root, p)).href,
      readText: async (p: string) => readFileSync(path.join(root, p), "utf8"),
      write: async (p: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
        writeFileSync(path.join(root, p), text);
      },
      list: async (p: string) => readdirSync(path.join(root, p), { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
    },
  },
  get settings() {
    return settings;
  },
  update: (f: (s: typeof settings) => typeof settings) => {
    settings = f(settings);
    bind();
  },
} as unknown as Parameters<typeof mirror.bind>[0];
const bind = () => mirror.bind(context, () => gone++);
bind();
const stopWatching = mirror.watch();
/** What should be in the folder now. */
const want = (sensitive = false) => {
  const files = [...docs.values()].filter((d) => sensitive || d.sensitivity !== "sensitive");
  const all = new Set<string>();
  for (const d of files) {
    const p = path.join(d.folderPath, d.fileName);
    all.add(`${p}=${readFileSync(path.join(root, p), "utf8")}`);
    for (let up = path.dirname(p); up !== "."; up = path.dirname(up)) all.add(`${up}/`);
  }
  return [...all].sort();
};
const copied = (where: string, sensitive = false) => until(`the copies: ${JSON.stringify(tree(where))} instead of ${JSON.stringify(want(sensitive))}`, () => mirror.get().state === "idle" && JSON.stringify(tree(where)) === JSON.stringify(want(sensitive)));

doc("1", "發票/2026/電費.pdf", "power");
doc("2", "發票/2026/水費.pdf", "water");
doc("3", "レシート/が・é.pdf", "kana");
doc("4", "letter.pdf", "letter");
doc("5", "護照.pdf", "passport", "sensitive");
let copies = folder("second");
const start = mirror.choose();
await shown("picker");
await screen.pick!([copies]);
check(await start, "the folder for the second copy is chosen");
await copied(copies);
same([mirror.get().done, mirror.get().total, mirror.get().left, mirror.get().folder?.name], [4, 4, 1, "second"], "every PDF is there, the passport isn't");
const date = statSync(path.join(root, "letter.pdf")).mtimeMs;
check(Math.abs(statSync(path.join(copies, "letter.pdf")).mtimeMs - date) < 2000, "with its date");

doc("1", "發票/2026/電費 12 月.pdf", "power, corrected");
doc("2", "水費.pdf", "water");
doc("3", "レシート/が・é.pdf", "kana, longer");
docs.delete("4");
rmSync(path.join(root, "letter.pdf"));
doc("6", "新/空/資料夾.pdf", "new");
libraryChanges.tell();
await copied(copies);
check(true, "a new name with a new version, a move, an edit, a deletion and a new document");
same(readdirSync(path.join(root, ".freedomscan")).length > 0, true, "what it remembers is in the library");

const swap = [docs.get("1")!, docs.get("2")!].map((d) => path.join(d.folderPath, d.fileName));
doc("1", "tmp.pdf", "power, corrected");
doc("2", swap[0]!, "water");
doc("1", swap[1]!, "power, corrected");
libraryChanges.tell();
await copied(copies);
check(true, "two documents that changed places");

rmSync(path.join(copies, "發票"), { recursive: true });
writeFileSync(path.join(copies, "水費.pdf"), "cut o");
mirror.runNow();
await copied(copies);
check(true, "what somebody deleted or damaged comes again");
writeFileSync(path.join(copies, "theirs.pdf"), "theirs");
doc("7", "theirs.pdf", "ours");
libraryChanges.tell();
await until("our copy next to the other file", () => existsSync(path.join(copies, "theirs (2).pdf")));
same(readFileSync(path.join(copies, "theirs.pdf"), "utf8"), "theirs", "a file of somebody else stays");
docs.delete("7");
rmSync(path.join(root, "theirs.pdf"));
libraryChanges.tell();
await until("our copy to go", () => !existsSync(path.join(copies, "theirs (2).pdf")));
rmSync(path.join(copies, "theirs.pdf"));

// The user moves the folder in the Files app.
renameSync(copies, at("雲端/搬走了"));
copies = at("雲端/搬走了");
doc("8", "after the move.pdf", "8");
libraryChanges.tell();
await copied(copies);
same(existsSync(at("second")), false, "a folder that was moved is still the same");
mirror.setSensitive(true);
await copied(copies, true);
mirror.setSensitive(false);
await copied(copies);
check(true, "the passport comes and goes with the switch");
same(existsSync(path.join(root, "護照.pdf")), true, "the original of it stays");

// And deletes it.
mkdirSync(at(".Trash"), { recursive: true });
renameSync(copies, at(".Trash/away"));
doc("9", "too late.pdf", "9");
libraryChanges.tell();
await until("the trouble", () => mirror.get().state === "gone");
same([gone, existsSync(at(".Trash/away/too late.pdf"))], [1, false], "told once that it is gone, and nothing goes into the trash");
libraryChanges.tell();
await new Promise((r) => setTimeout(r, 3200));
same(gone, 1, "not told again");
renameSync(at(".Trash/away"), copies);
mirror.runNow();
await copied(copies);
check(true, "taken out of the trash it goes on");

settings = { ...settings, saveFolder: { ...settings.mirror! } };
const uri = settings.mirror!.uri;
mirror.turnOff();
same([mirror.get().state, await share.treeName(uri)], ["off", "搬走了"], "turned off; the permission stays while exports go there");
settings = { ...settings, saveFolder: null, mirror: { uri, name: "x", sensitive: false } };
bind();
await copied(copies);
mirror.turnOff();
same(await share.treeName(uri), null, "and is given back when nobody needs it");
const left = want();
same(tree(copies), left, "the copies stay where they are");
stopWatching();

// The rest of the module ------------------------------------------------------------------------------------
const progress: number[] = [];
const zipped = await share.zip([{ uri: report.uri, path: "a/報告.docx" }], `${(globalThis as { __cache?: string }).__cache}all.zip`, { onProgress: (f) => progress.push(f) });
check(zipped.bytes === statSync(fileURLToPath(zipped.uri)).size && zipped.bytes > 100, `an archive of ${zipped.bytes} bytes`);
await until("the last window to go", async () => (await screen.shown!()) === "");
world.canPreview = false;
await deliver.openWith(report);
check(((await screen.shown!()) as string).length > 0, `what the viewer can't show goes to the share sheet: ${await screen.shown!()}`);
await screen.away!();

const memory = await module.memory();
console.log(`     memory: ${memory.now.toFixed(0)} MB now, ${memory.peak.toFixed(0)} MB at most`);
await module.lifecycle("destroy");
console.log(wrong ? `${wrong} mistakes` : "all calls as expected");
module.stop();
process.exit(wrong ? 1 : 0);
