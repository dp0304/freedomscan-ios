/**
 * The library on disk (§7.3, §8.9.2): human-readable folders with plain PDFs, plus the
 * `.freedomscan/` system folder (index, thumbnails, versions, settings, trash, README).
 * `FileStore` is what the library needs of a file system, `WholeFiles` makes it out of single steps so
 * that no file is ever half there; `ExpoFileStore` (src/native/files.ts) does the steps on the device,
 * `MemoryFileStore` in the unit tests.
 */
import { SYSTEM_DIR, SYSTEM_DIR_README, SYSTEM_SUBDIRS, type Locale } from "@freedomscan/schema";
import { KeyedLock } from "./work-queue.ts";

export interface DirEntry {
  name: string;
  isDirectory: boolean;
}

export interface FileStore {
  /** URI of the library root, e.g. file:///…/Documents/Freedomscan */
  readonly rootUri: string;
  /** URI of a path relative to the root (for <Image>, sharing, printing). */
  uri(rel: string): string;
  exists(rel: string): Promise<boolean>;
  read(rel: string): Promise<Uint8Array>;
  readText(rel: string): Promise<string>;
  /** Creates parent directories as needed; overwrites: completely, or not at all. */
  write(rel: string, data: Uint8Array | string): Promise<void>;
  mkdirp(rel: string): Promise<void>;
  /** Empty when there is no such directory. */
  list(rel: string): Promise<DirEntry[]>;
  /** Overwrites a file that is there. A directory only goes where nothing is. */
  move(fromRel: string, toRel: string): Promise<void>;
  /** One file. */
  copy(fromRel: string, toRel: string): Promise<void>;
  /** The first bytes of a file (picture headers). */
  head(rel: string, bytes: number): Promise<Uint8Array>;
  /** Take a file from outside the library in (cache, camera, picker). Overwrites. */
  adopt(uri: string, toRel: string, opts?: { move?: boolean }): Promise<void>;
  /** File or directory (recursive). Missing paths are ignored. */
  remove(rel: string): Promise<void>;
  size(rel: string): Promise<number>;
}

export function normalizePath(p: string): string {
  return p
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== ".")
    .join("/");
}

export function joinPath(...parts: (string | null | undefined)[]): string {
  return normalizePath(parts.filter((p): p is string => typeof p === "string" && p.length > 0).join("/"));
}

export function parentPath(p: string): string {
  const n = normalizePath(p);
  const i = n.lastIndexOf("/");
  return i < 0 ? "" : n.slice(0, i);
}

export function baseName(p: string): string {
  const n = normalizePath(p);
  const i = n.lastIndexOf("/");
  return i < 0 ? n : n.slice(i + 1);
}

/** As much of the start of `s` as fits into `max` bytes: file systems count bytes, and a Chinese character has three. */
export function fitBytes(s: string, max: number): string {
  let out = "";
  let used = 0;
  for (const c of s) {
    const code = c.codePointAt(0)!;
    used += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (used > max) break;
    out += c;
  }
  return out;
}

// ---------------------------------------------------------------------------
// System folder layout (§7.3)
// ---------------------------------------------------------------------------

export const systemPaths = {
  dir: SYSTEM_DIR,
  readme: `${SYSTEM_DIR}/README.txt`,
  index: SYSTEM_SUBDIRS.index,
  thumbnails: SYSTEM_SUBDIRS.thumbnails,
  versions: SYSTEM_SUBDIRS.versions,
  settings: SYSTEM_SUBDIRS.settings,
  trash: SYSTEM_SUBDIRS.trash,
  /** Documents waiting for @freedomscan/pdf (page images + document.json). */
  pending: `${SYSTEM_DIR}/pending`,
} as const;

export const thumbPath = (docId: string) => `${systemPaths.thumbnails}/${docId}/thumb.jpg`;
/** Full page image used by the in-app viewer (RN has no built-in PDF view). */
export const pagePreviewPath = (docId: string, page: number) => `${systemPaths.thumbnails}/${docId}/p${page}.jpg`;
export const versionFilePath = (docId: string, n: number) => `${systemPaths.versions}/${docId}/${n}.pdf`;

export function systemReadme(locale: Locale): string {
  return SYSTEM_DIR_README[locale] ?? SYSTEM_DIR_README.en;
}

/** Create `.freedomscan/` with its README and subfolders. Idempotent. */
export async function initLibraryLayout(files: FileStore, locale: Locale): Promise<void> {
  for (const dir of [systemPaths.index, systemPaths.thumbnails, systemPaths.versions, systemPaths.settings, systemPaths.trash]) {
    await files.mkdirp(dir);
  }
  if (!(await files.exists(systemPaths.readme))) {
    await files.write(systemPaths.readme, `${systemReadme(locale)}\n`);
  }
}

/** Library root folder name: "Freedomscan", "自由掃描" (zh-Hant) or "自由扫描" (zh-Hans) (§4.1, §7.3). */
export function libraryRootName(locale: Locale, brand: { latin: string; zhHant: string; zhHans: string }): string {
  if (locale === "zh-Hant") return brand.zhHant;
  if (locale === "zh-Hans") return brand.zhHans;
  return brand.latin;
}

// ---------------------------------------------------------------------------
// Whole files
// ---------------------------------------------------------------------------

/** Still being written. */
const PART = ".part";
/** Steps aside for the file that replaces it. */
const OLD = ".old";

export type PathKind = "file" | "dir" | null;

/**
 * A file under its own name is always complete. The system only knows single steps, and the app can be ended
 * between any two of them: writing empties a file before it fills it, and a name has to be free before another
 * file can get it. So what is written or copied grows as `<name>.part`, and what it replaces steps aside as
 * `<name>.old` until the new file is in place. When that was cut off (`<name>` is missing, `<name>.old` is
 * there), the next look at the file brings the old one back.
 */
export abstract class WholeFiles implements FileStore {
  abstract readonly rootUri: string;
  /**
   * Two writes to one file: one after the other, the later one stays. Reading waits its turn, too: the system reads
   * on another thread, where a file is missing for a moment while it is replaced.
   */
  private readonly turns = new KeyedLock();

  // Single steps. Paths are normalized -------------------------------------------------------

  protected abstract kind(p: string): PathKind;
  /** Any state may be left behind when it fails or is cut off. */
  protected abstract fill(p: string, data: Uint8Array | string): Promise<void>;
  /** Copies (moves) the file at `uri`, from inside or outside the library. Like `fill`. */
  protected abstract bring(uri: string, p: string, move: boolean): Promise<void>;
  /** Another name for a file or a directory. Nothing has that name. */
  protected abstract shift(from: string, to: string): void;
  protected abstract erase(p: string): void;
  protected abstract makeDir(p: string): void;
  protected abstract entries(p: string): DirEntry[];
  protected abstract length(p: string): number;
  protected abstract bytes(p: string): Promise<Uint8Array>;
  protected abstract text(p: string): Promise<string>;
  protected abstract start(p: string, bytes: number): Promise<Uint8Array>;
  protected abstract address(p: string): string;

  // What is made of them ---------------------------------------------------------------------

  /** What is there, after putting right a replacement that was cut off. */
  private look(p: string): PathKind {
    const kind = this.kind(p);
    if (kind !== null || this.kind(p + OLD) !== "file") return kind;
    this.shift(p + OLD, p);
    return "file";
  }

  private existing(p: string): string {
    if (this.look(p) !== "file") throw new Error(`ENOENT: ${p}`);
    return p;
  }

  /** A complete file gets its place. Without waiting in between, so nobody in the app sees the steps. */
  private place(from: string, to: string): void {
    const kind = this.look(to);
    if (kind === "dir") throw new Error(`EISDIR: ${to}`);
    if (kind === null) return this.shift(from, to);
    const old = to + OLD;
    if (this.kind(old) !== null) this.erase(old);
    this.shift(to, old);
    try {
      this.shift(from, to);
    } catch (e) {
      this.shift(old, to);
      throw e;
    }
    this.lose(old);
  }

  /** Remove what is only in the way; when that fails it goes another time. */
  private lose(p: string): void {
    try {
      if (this.kind(p) !== null) this.erase(p);
    } catch {
      // the next replacement or the next `list` gets it
    }
  }

  private async grow(rel: string, make: (part: string) => Promise<void>): Promise<void> {
    const p = normalizePath(rel);
    return this.turns.run(p, async () => {
      this.makeDir(parentPath(p));
      try {
        await make(p + PART);
        this.place(p + PART, p);
      } catch (e) {
        this.lose(p + PART);
        throw e;
      }
    });
  }

  uri(rel: string): string {
    return this.address(normalizePath(rel));
  }
  async exists(rel: string): Promise<boolean> {
    return this.look(normalizePath(rel)) !== null;
  }
  private reading<T>(rel: string, read: (p: string) => Promise<T>): Promise<T> {
    const p = normalizePath(rel);
    return this.turns.run(p, async () => read(this.existing(p)));
  }
  read(rel: string): Promise<Uint8Array> {
    return this.reading(rel, (p) => this.bytes(p));
  }
  readText(rel: string): Promise<string> {
    return this.reading(rel, (p) => this.text(p));
  }
  head(rel: string, bytes: number): Promise<Uint8Array> {
    return this.reading(rel, (p) => this.start(p, bytes));
  }
  async size(rel: string): Promise<number> {
    const p = normalizePath(rel);
    return this.look(p) === "file" ? this.length(p) : 0;
  }
  write(rel: string, data: Uint8Array | string): Promise<void> {
    return this.grow(rel, async (part) => {
      await this.fill(part, data);
      // On a full disk bytes are left out without an error.
      if (typeof data !== "string" && this.length(part) !== data.length) throw new Error(`ENOSPC: ${rel}`);
    });
  }
  copy(fromRel: string, toRel: string): Promise<void> {
    return this.grow(toRel, (part) => this.bring(this.address(this.existing(normalizePath(fromRel))), part, false));
  }
  adopt(uri: string, toRel: string, opts: { move?: boolean } = {}): Promise<void> {
    return this.grow(toRel, (part) => this.bring(uri, part, opts.move ?? false));
  }
  async mkdirp(rel: string): Promise<void> {
    this.makeDir(normalizePath(rel));
  }
  async move(fromRel: string, toRel: string): Promise<void> {
    const [from, to] = [normalizePath(fromRel), normalizePath(toRel)];
    if (from === to) return;
    const kind = this.look(from);
    if (kind === null) throw new Error(`ENOENT: ${fromRel}`);
    // What an earlier replacement could not remove would come back in the place the file leaves.
    if (this.kind(from + OLD) === "file") this.erase(from + OLD);
    this.makeDir(parentPath(to));
    const taken = this.look(to) !== null;
    if (kind === "dir") {
      if (taken) throw new Error(`EEXIST: ${toRel}`);
      this.shift(from, to);
    } else if (taken && !this.entries(parentPath(to)).some((e) => e.name === baseName(to))) {
      // Only the capitals change, on a system that doesn't tell them apart: it is this file that has the name.
      this.shift(from, to + OLD);
      this.shift(to + OLD, to);
    } else this.place(from, to);
  }
  async list(rel: string): Promise<DirEntry[]> {
    const p = normalizePath(rel);
    if (this.kind(p) !== "dir") return [];
    const all = this.entries(p);
    const aside = all.filter((e) => !e.isDirectory && e.name.endsWith(OLD));
    if (aside.length === 0) return all;
    for (const e of aside) {
      const name = e.name.slice(0, -OLD.length);
      if (all.some((x) => x.name === name)) this.lose(joinPath(p, e.name));
      else this.look(joinPath(p, name));
    }
    return this.entries(p).filter((e) => e.isDirectory || !e.name.endsWith(OLD));
  }
  async remove(rel: string): Promise<void> {
    const p = normalizePath(rel);
    if (p === "") throw new Error("the library itself is not removed");
    // First what could bring the file back.
    for (const x of [p + OLD, p + PART]) if (this.kind(x) === "file") this.erase(x);
    if (this.kind(p) !== null) this.erase(p);
  }
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests)
// ---------------------------------------------------------------------------

export class MemoryFileStore extends WholeFiles {
  readonly rootUri: string;
  private readonly files = new Map<string, Uint8Array>();
  private readonly dirs = new Set<string>([""]);
  /** Files outside the library, by uri (what the engine and the camera leave in the cache). */
  readonly outside = new Map<string, Uint8Array>();

  constructor(rootUri = "memory:///library") {
    super();
    this.rootUri = rootUri;
  }

  protected address(p: string): string {
    return `${this.rootUri}/${p}`;
  }
  protected kind(p: string): PathKind {
    return this.files.has(p) ? "file" : this.dirs.has(p) ? "dir" : null;
  }
  protected async fill(p: string, data: Uint8Array | string): Promise<void> {
    this.files.set(p, typeof data === "string" ? new TextEncoder().encode(data) : data.slice());
  }
  protected async bring(uri: string, p: string, move: boolean): Promise<void> {
    const inside = uri.startsWith(`${this.rootUri}/`) ? uri.slice(this.rootUri.length + 1) : null;
    const data = inside === null ? this.outside.get(uri) : this.files.get(inside);
    if (!data) throw new Error(`ENOENT: ${uri}`);
    this.files.set(p, data);
    if (!move) return;
    if (inside === null) this.outside.delete(uri);
    else this.files.delete(inside);
  }
  protected shift(from: string, to: string): void {
    if (this.kind(to) !== null) throw new Error(`EEXIST: ${to}`);
    const data = this.files.get(from);
    if (data) this.files.set(to, data);
    else {
      this.dirs.add(to);
      for (const d of [...this.dirs]) if (d.startsWith(`${from}/`)) this.dirs.add(to + d.slice(from.length));
      for (const [f, inside] of [...this.files]) if (f.startsWith(`${from}/`)) this.files.set(to + f.slice(from.length), inside);
    }
    this.erase(from);
  }
  protected erase(p: string): void {
    this.files.delete(p);
    for (const f of [...this.files.keys()]) if (f.startsWith(`${p}/`)) this.files.delete(f);
    for (const d of [...this.dirs]) if (d === p || d.startsWith(`${p}/`)) this.dirs.delete(d);
  }
  protected makeDir(p: string): void {
    const parts = p.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (this.files.has(dir)) throw new Error(`ENOTDIR: ${dir}`);
      this.dirs.add(dir);
    }
  }
  protected entries(p: string): DirEntry[] {
    const prefix = p ? `${p}/` : "";
    const direct = (x: string) => x !== p && x.startsWith(prefix) && !x.slice(prefix.length).includes("/");
    const names = (all: Iterable<string>, isDirectory: boolean) => [...all].filter(direct).map((x) => ({ name: x.slice(prefix.length), isDirectory }));
    return [...names(this.dirs, true), ...names(this.files.keys(), false)].sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  protected length(p: string): number {
    return this.files.get(p)?.length ?? 0;
  }
  protected async bytes(p: string): Promise<Uint8Array> {
    return this.files.get(p)!.slice();
  }
  protected async text(p: string): Promise<string> {
    return new TextDecoder().decode(this.files.get(p)!);
  }
  protected async start(p: string, bytes: number): Promise<Uint8Array> {
    return this.files.get(p)!.slice(0, bytes);
  }
  /** Test helper: every file path. */
  allFiles(): string[] {
    return [...this.files.keys()].sort();
  }
}
