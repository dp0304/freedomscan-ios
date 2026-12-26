/**
 * A stand-in for `expo-file-system` on a disk in memory, for tests that switch the phone off, fill its
 * disk or let one write fail, at every single step. It makes the steps the native module makes (read in
 * FileSystemFile.kt, FileSystemPath.kt, fsops and their Swift twins, version 58): writing empties the
 * file first, moving or copying over a file deletes that one first, a directory is deleted file by file,
 * bytes that no longer fit are left out without an error.
 *
 * Use: vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
 */
const utf8 = new TextEncoder();

export interface Cut {
  /** Steps that still work. */
  after: number;
  /** `off`: the app is gone; `full`: there is no room any more, except where a file is deleted; `once`: one step fails, the next ones work. */
  how: "off" | "full" | "once";
}

export class PhoneOff extends Error {
  constructor(step: string) {
    super(`the phone is off: ${step}`);
    this.name = "PhoneOff";
  }
}

export class Disk {
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>(["", "/documents", "/cache"]);
  /** Files that are not complete: the writing was cut off, or there was no room. */
  readonly torn = new Set<string>();
  /** When a file was written (ms), for tests that ask for it. */
  readonly times = new Map<string, number>();
  /** Every step so far. */
  steps: string[] = [];
  cut: Cut | null = null;
  on = true;
  /** This file is there and can't be read now. */
  unreadable: string | null = null;
  /** On a full disk: steps there is room for. A file takes three. */
  private room = 0;

  alive(what = ""): void {
    if (!this.on) throw new PhoneOff(what);
  }

  /** The next thing that happens on the phone; throws when it can't happen. `room`: it needs space. */
  step(what: string, room = false): void {
    this.alive(what);
    const c = this.cut && this.steps.length >= this.cut.after ? this.cut : null;
    if (c?.how === "off") {
      this.on = false;
      throw new PhoneOff(what);
    }
    const fails = c !== null && (c.how === "full" ? room && this.room-- <= 0 : this.steps.length === c.after);
    this.steps.push(fails ? `${what} FAILS` : what);
    if (fails) throw new Error(c.how === "full" ? `ENOSPC (No space left on device): ${what}` : `EIO: ${what}`);
  }

  /** The phone is on again and has room: what lies on the disk is all there is. */
  restart(): void {
    this.on = true;
    this.cut = null;
    this.room = 0;
  }

  kind(at: string): "file" | "dir" | null {
    return this.files.has(at) ? "file" : this.dirs.has(at) ? "dir" : null;
  }

  fits(at: string): void {
    for (const name of at.split("/")) if (utf8.encode(name).length > 255) throw new Error(`ENAMETOOLONG: ${name}`);
  }

  put(at: string, data: Uint8Array, torn: boolean): void {
    this.files.set(at, data);
    if (torn) this.torn.add(at);
    else this.torn.delete(at);
  }

  /** `gives`: its room is free again. */
  drop(at: string, gives = false): void {
    this.files.delete(at);
    this.torn.delete(at);
    if (gives && this.cut && this.steps.length > this.cut.after) this.room = Math.max(0, this.room) + 3;
  }

  below(at: string): { files: string[]; dirs: string[] } {
    const inside = (p: string) => p.startsWith(`${at}/`);
    return { files: [...this.files.keys()].filter(inside).sort(), dirs: [...this.dirs].filter(inside).sort() };
  }

  /** Paths of all files below `at`, relative to it. */
  tree(at: string): string[] {
    return this.below(at).files.map((f) => f.slice(at.length + 1));
  }
}

/** The phone the module works on; a test puts its own here. */
export const phone = { disk: new Disk() };

const decode = (uri: string): string => decodeURIComponent(uri.replace(/^file:\/\//, "")).replace(/\/+$/, "");
const encode = (at: string): string => `file://${at.split("/").map(encodeURIComponent).join("/")}`;

function join(parts: (string | Node)[]): string {
  const out: string[] = [];
  parts.forEach((part, i) => {
    const at = typeof part !== "string" ? part.at : i === 0 && part.startsWith("file:") ? decode(part) : part;
    for (const s of at.split("/")) {
      if (s === "" || s === ".") continue;
      if (s === "..") out.pop();
      else out.push(s);
    }
  });
  return `/${out.join("/")}`;
}

const parentOf = (at: string): string => at.slice(0, at.lastIndexOf("/"));

abstract class Node {
  at: string;
  constructor(...parts: (string | Node)[]) {
    this.at = join(parts);
  }
  get uri(): string {
    return encode(this.at);
  }
  get name(): string {
    return this.at.slice(this.at.lastIndexOf("/") + 1);
  }
  get parentDirectory(): Directory {
    return new Directory(encode(parentOf(this.at)));
  }
  protected get disk(): Disk {
    return phone.disk;
  }

  protected makeDirs(at: string): void {
    if (this.disk.dirs.has(at)) return;
    if (this.disk.files.has(at)) throw new Error(`ENOTDIR: ${at}`);
    this.disk.fits(at);
    this.makeDirs(parentOf(at));
    this.disk.step(`mkdir ${at}`, true);
    this.disk.dirs.add(at);
  }

  /** Where a move or copy goes (`getMoveOrCopyPath`): into a directory that is there. */
  protected target(to: Node): string {
    const { disk } = this;
    const own = disk.kind(this.at);
    if (own === null) throw new Error(`ENOENT: ${this.at}`);
    if (to instanceof Directory) {
      if (disk.kind(to.at) === "dir") return `${to.at}/${this.name}`;
      if (own === "file" || disk.kind(parentOf(to.at)) !== "dir") throw new Error(`DestinationDoesNotExist: ${to.at}`);
      return to.at;
    }
    if (own === "dir") throw new Error("CopyOrMoveDirectoryToFile");
    if (disk.kind(parentOf(to.at)) !== "dir") throw new Error(`DestinationDoesNotExist: ${to.at}`);
    if (disk.kind(to.at) === "dir") throw new Error(`the destination is a directory: ${to.at}`);
    return to.at;
  }

  protected makeRoom(at: string, overwrite: boolean): void {
    if (this.disk.kind(at) === null) return;
    if (!overwrite) throw new Error(`DestinationAlreadyExists: ${at}`);
    this.disk.step(`delete ${at} (in the way)`);
    this.disk.drop(at, true);
  }

  moveSync(to: Node, opts: { overwrite?: boolean } = {}): void {
    const { disk } = this;
    disk.alive(`move ${this.at}`);
    const at = this.target(to);
    disk.fits(at);
    this.makeRoom(at, opts.overwrite ?? false);
    disk.step(`rename ${this.at} -> ${at}`);
    if (disk.kind(this.at) === "file") {
      disk.put(at, disk.files.get(this.at)!, disk.torn.has(this.at));
      disk.drop(this.at);
    } else {
      const { files, dirs } = disk.below(this.at);
      for (const d of [this.at, ...dirs]) {
        disk.dirs.delete(d);
        disk.dirs.add(at + d.slice(this.at.length));
      }
      for (const f of files) {
        disk.put(at + f.slice(this.at.length), disk.files.get(f)!, disk.torn.has(f));
        disk.drop(f);
      }
    }
    this.at = at;
  }
  async move(to: Node, opts: { overwrite?: boolean } = {}): Promise<void> {
    await null;
    this.moveSync(to, opts);
  }

  copySync(to: Node, opts: { overwrite?: boolean } = {}): void {
    const { disk } = this;
    disk.alive(`copy ${this.at}`);
    if (disk.kind(this.at) === "dir") throw new Error("copying directories is not part of the stand-in");
    const at = this.target(to);
    disk.fits(at);
    this.makeRoom(at, opts.overwrite ?? false);
    this.pour(at, disk.files.get(this.at)!, "copy", true);
  }
  async copy(to: Node, opts: { overwrite?: boolean } = {}): Promise<void> {
    await null;
    this.copySync(to, opts);
  }

  /** Bytes run into a file: nothing, then half, then all. `tells`: a full disk is an error, not a short file. */
  protected pour(at: string, data: Uint8Array, what: string, tells: boolean): void {
    const { disk } = this;
    disk.step(`${what} ${at}: empty`, disk.kind(at) === null);
    disk.put(at, new Uint8Array(0), data.length > 0);
    if (data.length === 0) return;
    disk.step(`${what} ${at}: half`, true);
    disk.put(at, data.slice(0, Math.floor(data.length / 2)), true);
    try {
      disk.step(`${what} ${at}: all`, true);
    } catch (e) {
      if (!tells && e instanceof Error && e.message.startsWith("ENOSPC")) return;
      throw e;
    }
    disk.put(at, data.slice(), false);
  }

  delete(): void {
    const { disk } = this;
    disk.alive(`delete ${this.at}`);
    const kind = disk.kind(this.at);
    if (kind === null) throw new Error(`does not exist: ${this.at}`);
    if (kind === "file") {
      disk.step(`delete ${this.at}`);
      disk.drop(this.at, true);
      return;
    }
    const { files, dirs } = disk.below(this.at);
    for (const f of files) {
      disk.step(`delete ${f}`);
      disk.drop(f, true);
    }
    for (const d of [...dirs.reverse(), this.at]) {
      disk.step(`rmdir ${d}`);
      disk.dirs.delete(d);
    }
  }

  rename(name: string): void {
    const { disk } = this;
    const at = `${parentOf(this.at)}/${name}`;
    if (disk.kind(at) !== null) throw new Error(`it already exists: ${at}`);
    if (disk.kind(this.at) === "file") this.moveSync(new File(encode(at)));
    else this.moveSync(new Directory(encode(at)));
  }
}

export class File extends Node {
  get exists(): boolean {
    this.disk.alive();
    return this.disk.kind(this.at) === "file";
  }
  get size(): number {
    return this.disk.files.get(this.at)?.length ?? 0;
  }
  get extension(): string {
    return /\.[^./]+$/.exec(this.at)?.[0] ?? "";
  }
  /** Only files a test gave a time have one. */
  get modificationTime(): number | null {
    return this.disk.times.get(this.at) ?? null;
  }

  create(opts: { intermediates?: boolean; overwrite?: boolean } = {}): void {
    this.disk.alive();
    this.disk.fits(this.at);
    if (this.disk.kind(this.at) !== null && !opts.overwrite) throw new Error(`it already exists: ${this.at}`);
    if (opts.intermediates) this.makeDirs(parentOf(this.at));
    if (!this.disk.dirs.has(parentOf(this.at))) throw new Error(`ENOENT: ${parentOf(this.at)}`);
    this.disk.step(`create ${this.at}`, true);
    this.disk.put(this.at, new Uint8Array(0), false);
  }

  bytesSync(): Uint8Array<ArrayBuffer> {
    this.disk.alive(`read ${this.at}`);
    const data = this.disk.files.get(this.at);
    if (!data) throw new Error(`ENOENT: ${this.at}`);
    if (this.disk.unreadable === this.at) throw new Error(`EIO: ${this.at}`);
    return new Uint8Array(data);
  }
  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    await null;
    return this.bytesSync();
  }
  textSync(): string {
    return new TextDecoder().decode(this.bytesSync());
  }
  async text(): Promise<string> {
    await null;
    return this.textSync();
  }

  writeSync(input: string | Uint8Array, opts: { encoding?: "utf8" | "base64" } = {}): void {
    const data = typeof input === "string" && opts.encoding === "base64" ? new Uint8Array(Buffer.from(input, "base64")) : input;
    this.disk.alive(`write ${this.at}`);
    if (!this.disk.dirs.has(parentOf(this.at))) throw new Error(`ENOENT: ${parentOf(this.at)}`);
    if (this.disk.kind(this.at) === "dir") throw new Error(`EISDIR: ${this.at}`);
    this.disk.fits(this.at);
    this.pour(this.at, typeof data === "string" ? utf8.encode(data) : data, "write", typeof data === "string");
  }
  async write(data: string | Uint8Array, opts: { encoding?: "utf8" | "base64" } = {}): Promise<void> {
    await null;
    this.writeSync(data, opts);
  }

  open(_mode?: string): { size: number; offset: number; readBytes(n: number): Promise<Uint8Array>; close(): void } {
    const data = this.bytesSync();
    return {
      size: data.length,
      offset: 0,
      async readBytes(n) {
        const part = data.slice(this.offset, this.offset + n);
        this.offset += part.length;
        return part;
      },
      close: () => undefined,
    };
  }
}

export class Directory extends Node {
  get exists(): boolean {
    this.disk.alive();
    return this.disk.kind(this.at) === "dir";
  }
  create(opts: { intermediates?: boolean; idempotent?: boolean } = {}): void {
    this.disk.alive();
    if (this.disk.kind(this.at) === "dir" && opts.idempotent) return;
    if (this.disk.kind(this.at) !== null) throw new Error(`it already exists: ${this.at}`);
    if (!opts.intermediates && !this.disk.dirs.has(parentOf(this.at))) throw new Error(`ENOENT: ${parentOf(this.at)}`);
    this.makeDirs(this.at);
  }
  list(): (File | Directory)[] {
    this.disk.alive(`list ${this.at}`);
    if (this.disk.kind(this.at) !== "dir") throw new Error(`ENOENT: ${this.at}`);
    const direct = (p: string) => !p.slice(this.at.length + 1).includes("/");
    const { files, dirs } = this.disk.below(this.at);
    return [...dirs.filter(direct).map((d) => new Directory(encode(d))), ...files.filter(direct).map((f) => new File(encode(f)))];
  }
}

export const FileMode = { ReadOnly: "r", WriteOnly: "w", ReadWrite: "rw", Append: "a", Truncate: "wt" } as const;

export const Paths = {
  get document(): Directory {
    return new Directory("file:///documents");
  },
  get cache(): Directory {
    return new Directory("file:///cache");
  },
  info(uri: string): { exists: boolean; isDirectory: boolean | null } {
    phone.disk.alive();
    const kind = phone.disk.kind(join([uri]));
    return { exists: kind !== null, isDirectory: kind === null ? null : kind === "dir" };
  },
};
