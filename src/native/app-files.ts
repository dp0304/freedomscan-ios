/**
 * Files that come with the app and are read from disk: the engine and its parts, the networks that are
 * built in, pages. Android copies them out of the app into the cache, under names made of their
 * content, and nobody takes away the copies of the version before: `sweepAppFiles` does.
 */
import { Asset } from "expo-asset";
import { Directory, File, Paths } from "expo-file-system";

const COPY = /^ExponentAsset-.*\.(bin|html|onnx)$/;
/** Names asked for since the start: these are in use. */
const used = new Set<string>();

/** Address of a file of the app (`require("../../assets/…")`), copied out of it when needed. */
export async function appFile(module: number): Promise<string> {
  const a = Asset.fromModule(module);
  used.add(`ExponentAsset-${a.hash}.${a.type}`);
  await a.downloadAsync();
  return a.localUri ?? a.uri;
}

/**
 * For a web view with a page of ours, which leads nowhere: `<WebView {...stays} …>`. An address that `originWhitelist` doesn't
 * name would not be refused but handed to the phone's browser.
 */
export const stays = { originWhitelist: ["*"], onShouldStartLoadWithRequest: (r: { url: string }): boolean => r.url.startsWith("file:") };

/** Once after an update. `modules`: files that differ from version to version. What goes too early is copied again. */
export function sweepAppFiles(modules: readonly number[]): void {
  const version = modules.map((m) => Asset.fromModule(m).hash).join("\n");
  const mark = new File(Paths.cache, "app-files.txt");
  if (mark.exists && mark.textSync() === version) return;
  for (const f of new Directory(Paths.cache).list()) if (f instanceof File && COPY.test(f.name) && !used.has(f.name)) f.delete();
  if (!mark.exists) mark.create();
  mark.writeSync(version);
}
