/** FileStore over expo-file-system (SDK 58 File/Directory API), rooted at Documents/<library root>. */
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { WholeFiles, type DirEntry, type PathKind } from "../lib/library/files.ts";

/**
 * The single steps on the device. What the native module does with them: `write` empties the file first; `move`
 * and `copy` delete what is in the way first; bytes that no longer fit are left out without an error; a
 * directory that is moved onto another one goes into it. `WholeFiles` is written with that in mind.
 */
export class ExpoFileStore extends WholeFiles {
  readonly rootUri: string;
  private readonly root: Directory;

  constructor(rootName: string) {
    super();
    this.root = new Directory(Paths.document, rootName);
    this.root.create({ intermediates: true, idempotent: true });
    this.rootUri = this.root.uri;
  }

  private file(p: string): File {
    return new File(this.root, ...p.split("/"));
  }
  private dir(p: string): Directory {
    return p ? new Directory(this.root, ...p.split("/")) : this.root;
  }

  protected address(p: string): string {
    return p ? this.file(p).uri : this.rootUri;
  }
  protected kind(p: string): PathKind {
    const i = Paths.info(this.address(p));
    return !i.exists ? null : i.isDirectory ? "dir" : "file";
  }
  protected async fill(p: string, data: Uint8Array | string): Promise<void> {
    const f = this.file(p);
    if (!f.exists) f.create({ intermediates: true });
    await f.write(data);
  }
  protected async bring(uri: string, p: string, move: boolean): Promise<void> {
    const from = new File(uri);
    if (move) await from.move(this.file(p), { overwrite: true });
    else await from.copy(this.file(p), { overwrite: true });
  }
  protected shift(from: string, to: string): void {
    if (this.kind(from) === "dir") this.dir(from).moveSync(this.dir(to));
    else this.file(from).moveSync(this.file(to));
  }
  protected erase(p: string): void {
    if (this.kind(p) === "dir") this.dir(p).delete();
    else this.file(p).delete();
  }
  protected makeDir(p: string): void {
    this.dir(p).create({ intermediates: true, idempotent: true });
  }
  protected entries(p: string): DirEntry[] {
    return this.dir(p)
      .list()
      .map((e) => ({ name: e.name, isDirectory: e instanceof Directory }));
  }
  protected length(p: string): number {
    return this.file(p).size ?? 0;
  }
  protected bytes(p: string): Promise<Uint8Array> {
    return this.file(p).bytes();
  }
  protected text(p: string): Promise<string> {
    return this.file(p).text();
  }
  protected async start(p: string, bytes: number): Promise<Uint8Array> {
    const h = this.file(p).open(FileMode.ReadOnly);
    try {
      return await h.readBytes(bytes);
    } finally {
      h.close();
    }
  }
}

/** Scratch files (captures, renders, exports) in the cache directory. */
export function cacheFile(...segments: string[]): File {
  const dir = new Directory(Paths.cache, "freedomscan", ...segments.slice(0, -1));
  dir.create({ intermediates: true, idempotent: true });
  return new File(dir, segments[segments.length - 1] as string);
}

export async function writeCacheFile(data: Uint8Array | string, ...segments: string[]): Promise<string> {
  const f = cacheFile(...segments);
  if (!f.exists) f.create({ intermediates: true });
  await f.write(data);
  return f.uri;
}

export async function readUri(uri: string): Promise<Uint8Array> {
  return new File(uri).bytes();
}
