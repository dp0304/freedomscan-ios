/**
 * Files on their way out: several at once into the share sheet, into one ZIP, into a folder of the
 * phone, and to a computer in the same network. The native part is `modules/fs-share`.
 *
 *   await shareMany([{ uri, name: "發票.pdf" }, …], "application/pdf", "發票");
 *   const { uri, bytes } = await zip([{ uri, path: "2026/a.pdf" }], out, { onProgress: (f) => …, signal });
 *   const path = await copyToTree(uri, folder.uri, "發票/2026/a.pdf", "application/pdf");
 *   const server = await openServer({ files, phone: deviceName, onEvent });   // server.info.code, server.stop()
 *
 * Without the native module (older development build) sharing makes a ZIP and archives are made in
 * memory; folders and the server need it: ask `canCopyToTree` and `canServe` first.
 */
import { createZip } from "@freedomscan/sync";
import { File } from "expo-file-system";
import { requireOptionalNativeModule, type EventSubscription } from "expo";
import { readUri, writeCacheFile } from "./files.ts";
import { shareFile } from "./platform.ts";

/**
 * - `space`: no room left where the file should go
 * - `gone`: the folder does not exist any more, or its card or stick is out
 * - `denied`: the app may not use the folder any more
 * - `missing`: the file to be sent is not there
 * - `cancelled`: by the signal
 */
export type ShareErrorCode = "space" | "gone" | "denied" | "missing" | "cancelled" | "unavailable" | "failed";

export class ShareError extends Error {
  readonly code: ShareErrorCode;
  constructor(message: string, code: ShareErrorCode) {
    super(message);
    this.name = "ShareError";
    this.code = code;
  }
}

export interface NamedFile {
  uri: string;
  /** What the receiver sees; default the name on the disk. */
  name?: string;
}
export interface PathFile {
  uri: string;
  /** Inside the archive, with "/" between folders. */
  path: string;
}

/** A file on the page for the computer. */
export interface OfferedFile {
  /** Stays the same when the file changes (the document's id). */
  key: string;
  /** Empty while the file is still being made. */
  uri: string;
  name: string;
  mime: string;
  /** Next to the size: "3 頁". */
  detail?: string;
  /** file:// uri of a small picture. */
  thumb?: string;
}

export interface LanAddress {
  host: string;
  /** `hotspot`: the computer is in the phone's own network. */
  kind: "wifi" | "cable" | "hotspot";
}
export interface ServerInfo {
  port: number;
  /** Six digits. */
  code: string;
  /** Best one first; empty without a network. */
  addresses: LanAddress[];
}

interface Transfer {
  /** Of this transfer. */
  id: number;
  name: string;
  /** "Windows · Chrome" */
  computer: string;
  total: number;
  bytes: number;
}
export type ServerEvent =
  | { type: "enter"; computer: string }
  /** From the computer; `uri` when `done`. */
  | ({ type: "in"; state: "running" | "broken" | "done"; uri?: string } & Transfer)
  /** To the computer. `key` is empty for the ZIP with everything, `look`: opened in the browser, `part`: a piece of it. */
  | ({ type: "out"; state: "running" | "broken" | "part" | "done"; key: string; look: boolean } & Transfer)
  /** After many wrong tries. */
  | { type: "code"; code: string }
  /** Somebody keeps guessing: nobody new comes in any more. */
  | { type: "guessing" }
  | { type: "addresses"; addresses: LanAddress[] }
  | { type: "stopped"; reason: "idle" | "closed" };

interface Native {
  shareMany(files: { uri: string; name: string }[], mime: string, title: string): Promise<void>;
  zip(job: string, files: PathFile[], out: string): Promise<{ uri: string; bytes: number }>;
  stopZip(job: string): void;
  /** Only on the iPhone. */
  chooseTree?(): Promise<Tree | null>;
  copyToTree?(uri: string, tree: string, path: string, mime: string, replace: boolean): Promise<string>;
  moveInTree(tree: string, from: string, to: string): Promise<string | null>;
  removeFromTree(tree: string, path: string): Promise<void>;
  pruneTree(tree: string, path: string): Promise<boolean>;
  listTree(tree: string, path: string): Promise<TreeEntry[] | null>;
  treeName(tree: string): Promise<string | null>;
  leaveTree(tree: string): void;
  serverStart(files: Required<OfferedFile>[], phone: string): Promise<ServerInfo>;
  serverFiles(files: Required<OfferedFile>[]): Promise<void>;
  serverTouch(): void;
  serverStatus(): ServerInfo | null;
  serverStop(): Promise<void>;
  addListener(name: "onZip", fn: (e: { job: string; done: number; total: number }) => void): EventSubscription;
  addListener(name: "onServer", fn: (e: ServerEvent) => void): EventSubscription;
}
const native = requireOptionalNativeModule<Native>("FsShare");

const CODES: ReadonlySet<string> = new Set<ShareErrorCode>(["space", "gone", "denied", "missing", "cancelled", "failed"]);
async function run<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string };
    throw new ShareError(message ?? String(e), code && CODES.has(code) ? (code as ShareErrorCode) : "failed");
  }
}
function need(): Native {
  if (!native) throw new ShareError("fs-share is not in this build", "unavailable");
  return native;
}

// Share sheet ---------------------------------------------------------------------------------

/** One type for all: "image/*" when they are all pictures. */
export function commonMime(types: readonly string[]): string {
  const first = types[0] ?? "*/*";
  if (types.every((m) => m === first)) return first;
  const group = first.split("/")[0];
  return types.every((m) => m.startsWith(`${group}/`)) ? `${group}/*` : "*/*";
}

/** Opens the share sheet; resolves as soon as it is there. */
export async function shareMany(files: readonly NamedFile[], mime: string, title = ""): Promise<void> {
  const [first] = files;
  if (!first) return;
  const named = files.map((f) => ({ uri: f.uri, name: f.name ?? new File(f.uri).name }));
  if (native) return run(native.shareMany(named, mime, title));
  if (files.length === 1) return shareFile(first.uri, mime, title);
  const bytes = await createZip(await Promise.all(named.map(async (f) => ({ path: f.name, bytes: await readUri(f.uri) }))));
  await shareFile(await writeCacheFile(bytes, "share", `${title || "Freedomscan"}.zip`), "application/zip", title);
}

// Archives ------------------------------------------------------------------------------------

let jobs = 0;

/** Writes the archive to `out` (file:// uri) without ever holding more than a piece of one file. */
export async function zip(files: readonly PathFile[], out: string, o: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<{ uri: string; bytes: number }> {
  if (o.signal?.aborted) throw new ShareError("stopped", "cancelled");
  if (!native) {
    const bytes = await createZip(await Promise.all(files.map(async (f) => ({ path: f.path, bytes: await readUri(f.uri) }))));
    const file = new File(out);
    file.create({ intermediates: true, overwrite: true });
    await file.write(bytes);
    return { uri: file.uri, bytes: bytes.byteLength };
  }
  const job = `z${++jobs}`;
  const progress = o.onProgress ? native.addListener("onZip", (e) => e.job === job && o.onProgress?.(e.total > 0 ? e.done / e.total : 1)) : null;
  const stop = () => native.stopZip(job);
  o.signal?.addEventListener("abort", stop);
  try {
    return await run(native.zip(job, [...files], out));
  } finally {
    progress?.remove();
    o.signal?.removeEventListener("abort", stop);
  }
}

// Folders the user has chosen -------------------------------------------------------------------

export interface Tree {
  /** Stays the same for the same folder: "content://…" on Android, "folder://…" on the iPhone. */
  uri: string;
  name: string;
}
export interface TreeEntry {
  name: string;
  folder: boolean;
  /** -1: the folder's app doesn't say. */
  size: number;
}

export const canCopyToTree = native?.copyToTree !== undefined;

/**
 * The iPhone's window for choosing a folder; null when the user went back. The app may use it from then on,
 * also after a restart and when it has moved: the module keeps what the system needs for that, which
 * `expo-file-system`'s picker doesn't. On Android that one is right.
 */
export const chooseTree = (): Promise<Tree | null> => run(need().chooseTree!());
/**
 * Copies a file to `path` inside the folder and makes the folders on the way. An existing file is
 * overwritten with `replace`, otherwise the new one gets a number. Returns the path it has now.
 */
export const copyToTree = (uri: string, tree: string, path: string, mime: string, o: { replace?: boolean } = {}): Promise<string> => run(need().copyToTree!(uri, tree, path, mime, o.replace ?? false));
/** Renames or moves a file; null when the folder's app can't, or something is in the way. */
export const moveInTree = (tree: string, from: string, to: string): Promise<string | null> => run(need().moveInTree(tree, from, to));
/** A file that is not there is fine. */
export const removeFromTree = (tree: string, path: string): Promise<void> => run(need().removeFromTree(tree, path));
/** Removes a folder when nothing is in it. True: it is not there any more. */
export const pruneTree = (tree: string, path: string): Promise<boolean> => run(need().pruneTree(tree, path));
/** What is in a folder ("" is the chosen one); null when it is not there. */
export const listTree = (tree: string, path: string): Promise<TreeEntry[] | null> => run(need().listTree(tree, path));
/** The folder's name; null when it is gone or may not be used any more. */
export const treeName = (tree: string): Promise<string | null> => run(need().treeName(tree));
/** Gives the permission back. */
export const leaveTree = (tree: string): void => native?.leaveTree(tree);

// The page for the computer -----------------------------------------------------------------------

export const canServe = native !== null;

export interface TransferServer {
  info: ServerInfo;
  /** Another choice of files; the page follows within three seconds. */
  setFiles(files: readonly OfferedFile[]): void;
  /** Somebody is using the screen: the 15 minutes start again. */
  touch(): void;
  stop(): Promise<void>;
}

const full = (files: readonly OfferedFile[]): Required<OfferedFile>[] => files.map((f) => ({ detail: "", thumb: "", ...f }));

/**
 * Starts the page in the local network. There is one per app; it closes with `stop`, or by itself
 * after 15 minutes in which nobody did anything (`stopped` event). The screen stays on meanwhile.
 */
export async function openServer(o: { files: readonly OfferedFile[]; phone: string; onEvent: (e: ServerEvent) => void }): Promise<TransferServer> {
  const n = need();
  const events = n.addListener("onServer", o.onEvent);
  try {
    const info = await run(n.serverStart(full(o.files), o.phone));
    return {
      info,
      setFiles: (files) => void n.serverFiles(full(files)),
      touch: () => n.serverTouch(),
      stop: async () => {
        events.remove();
        await n.serverStop();
      },
    };
  } catch (e) {
    events.remove();
    throw e;
  }
}
