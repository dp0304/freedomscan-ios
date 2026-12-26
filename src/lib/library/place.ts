/**
 * Where a document's PDF lies, and how it gets from one place to another.
 *
 * A file and its entry in the index can't change in one go, and the app can be ended in between. So what is
 * about to happen is written down first, in `.freedomscan/index/open/<id>.json`: the places the PDF may lie in,
 * or that the document is just being made or deleted for good. `finishOpenWork` (documents.ts) runs at the
 * start, before anything else looks at the library, and makes the files what the index says.
 */
import { joinPath, systemPaths, type FileStore } from "./files.ts";
import { pagesDir } from "./pages.ts";
import type { DocumentRecord, LibraryRepository } from "./types.ts";

type Named = Pick<DocumentRecord, "folderPath" | "fileName">;

export const pdfPathOf = (d: Named): string => joinPath(d.folderPath, d.fileName);

const trashDir = (docId: string) => `${systemPaths.trash}/${docId}`;
export const trashFilePath = (doc: Pick<DocumentRecord, "id" | "fileName">) => `${trashDir(doc.id)}/${doc.fileName}`;

/** In its folder, or in the trash. */
export const placeOf = (d: Named & Pick<DocumentRecord, "id" | "trashedAt">): string => (d.trashedAt ? trashFilePath(d) : pdfPathOf(d));

/** Written next to a PDF when the user wants that. */
const BESIDE = [".json", ".md"];
const stem = (path: string) => path.replace(/\.pdf$/i, "");

/** Move a PDF and the `.json` / `.md` written next to it. Files that are in the way are left alone. */
export async function moveFile(files: FileStore, from: string, to: string): Promise<void> {
  if (from === to) return;
  if (await files.exists(from)) await files.move(from, to);
  for (const ext of BESIDE) {
    if ((await files.exists(stem(from) + ext)) && !(await files.exists(stem(to) + ext))) await files.move(stem(from) + ext, stem(to) + ext);
  }
}

/** Remove a PDF and what was written next to it. */
export async function removeFile(files: FileStore, path: string): Promise<void> {
  for (const p of [path, ...BESIDE.map((ext) => stem(path) + ext)]) await files.remove(p);
}

/** The document's file has left the trash. */
export async function leaveTrash(files: FileStore, docId: string): Promise<void> {
  if ((await files.list(trashDir(docId))).length === 0) await files.remove(trashDir(docId));
}

/** Its file in the trash. Older app versions left it its name when the document was renamed there. */
export async function inTrash(files: FileStore, doc: Pick<DocumentRecord, "id" | "fileName">): Promise<string> {
  const path = trashFilePath(doc);
  if (await files.exists(path)) return path;
  const other = (await files.list(trashDir(doc.id))).find((e) => !e.isDirectory && /\.pdf$/i.test(e.name));
  return other ? `${trashDir(doc.id)}/${other.name}` : path;
}

/** Everything the app keeps for a document, besides the PDF in its folder. */
async function removeKept(files: FileStore, docId: string): Promise<void> {
  for (const dir of [trashDir(docId), `${systemPaths.thumbnails}/${docId}`, `${systemPaths.versions}/${docId}`, `${systemPaths.pending}/${docId}`, pagesDir(docId)]) await files.remove(dir);
}

// ---------------------------------------------------------------------------------------------
// Open work
// ---------------------------------------------------------------------------------------------

interface OpenWork {
  id: string;
  /** Where its PDF may lie. With `arrival`: where the file lies that is replaced. */
  places: string[];
  /** Being made, or deleted for good: when it is not in the index, nothing of it stays. */
  whole?: boolean;
  /** A file that came in becomes the document's PDF once the index has this version. */
  arrival?: { from: string; version: number };
}

const OPEN = `${systemPaths.index}/open`;
const notePath = (docId: string) => `${OPEN}/${docId}.json`;

const begin = (files: FileStore, work: OpenWork): Promise<void> => files.write(notePath(work.id), JSON.stringify(work));
/** Done. A note that can't be removed does no harm: at the start everything is found in its place. */
const end = (files: FileStore, docId: string): Promise<void> => files.remove(notePath(docId)).catch(() => undefined);

/**
 * The PDF goes from `from` to `to`, and `write` tells the index: both or neither. Under the document's lock;
 * when `to` was chosen because it was free, also under `NAMES`.
 */
export async function relocate(files: FileStore, docId: string, from: string, to: string, write: () => Promise<void>): Promise<void> {
  if (from === to || !(await files.exists(from))) return write();
  await begin(files, { id: docId, places: [from, to] });
  try {
    await moveFile(files, from, to);
    await write();
  } catch (e) {
    // Back again. When that fails too, the note stays, and the start puts the file where the index says.
    await moveFile(files, to, from);
    await end(files, docId);
    throw e;
  }
  await end(files, docId);
}

/** Runs `make`, which puts the files of a new document into place and then writes its entry. Without the entry no file stays. */
export async function making<T>(repo: LibraryRepository, files: FileStore, docId: string, make: () => Promise<T>): Promise<T> {
  await begin(files, { id: docId, places: [], whole: true });
  try {
    return await make();
  } finally {
    // An index that can't be read says nothing: the note stays for the start.
    const known = await repo.getDocument(docId).catch(() => undefined);
    if (known === null) await removeKept(files, docId).then(() => end(files, docId), () => undefined);
    else if (known) await end(files, docId);
  }
}

/** Removes a document from the index and then everything kept for it. */
export async function dropDocument(repo: LibraryRepository, files: FileStore, docId: string): Promise<void> {
  const doc = await repo.getDocument(docId);
  const path = doc && !doc.trashedAt ? pdfPathOf(doc) : null;
  const wipe = async () => {
    await removeKept(files, docId);
    if (path) await removeFile(files, path);
  };
  try {
    await begin(files, { id: docId, places: path ? [path] : [], whole: true });
    await repo.deleteDocument(docId);
  } catch {
    // No room for that. The files go first then: the user wants them gone, and it makes room.
    await wipe();
    await repo.deleteDocument(docId);
  }
  // What can't be removed now goes at the next start.
  await wipe().then(() => end(files, docId), () => undefined);
}

/**
 * The file at `from`, which came in through sync, becomes the PDF of the document: `next` is its entry, `prev`
 * the one it had. The note stays until `settled`: the pages have to follow the new file, too.
 */
export async function takeIn(repo: LibraryRepository, files: FileStore, from: string, prev: DocumentRecord | null, next: DocumentRecord): Promise<void> {
  const [old, path] = [prev && (prev.trashedAt ? await inTrash(files, prev) : pdfPathOf(prev)), pdfPathOf(next)];
  await begin(files, { id: next.id, places: old ? [old] : [], arrival: { from, version: next.versionNumber } });
  try {
    // The index first: an old index with the new file would never notice.
    await repo.upsertDocument(next);
    await files.move(from, path);
  } catch (e) {
    await (prev ? repo.upsertDocument(prev) : repo.deleteDocument(next.id));
    await end(files, next.id);
    throw e;
  }
  if (old && old !== path) await removeFile(files, old);
  if (prev?.trashedAt) await leaveTrash(files, next.id);
}

/** What had to follow has followed. */
export const settled = end;

/** The notes earlier runs left, by document. */
export const openWork = async (files: FileStore): Promise<string[]> => (await files.list(OPEN)).filter((e) => !e.isDirectory && e.name.endsWith(".json")).map((e) => e.name.slice(0, -".json".length));

/**
 * Finishes what the note of a document says, under its lock. "gone": the document was deleted, or never got into
 * the index, and everything of it is removed; "replaced": it has another PDF now, and its pages have to follow.
 */
export async function finishWork(repo: LibraryRepository, files: FileStore, docId: string): Promise<"gone" | "replaced" | null> {
  if (!(await files.exists(notePath(docId)))) return null;
  let work: OpenWork;
  try {
    work = JSON.parse(await files.readText(notePath(docId))) as OpenWork;
  } catch {
    await files.remove(notePath(docId)); // not one of ours
    return null;
  }
  const doc = await repo.getDocument(docId);
  const want = doc && placeOf(doc);
  const { arrival } = work;
  const replaced = arrival !== undefined && doc?.versionNumber === arrival.version;
  if (replaced && (await files.exists(arrival.from))) await files.move(arrival.from, want!);
  // Without its entry a file that came in still waits, and nothing here has changed.
  if (!arrival || replaced) {
    for (const place of work.places) {
      // Another document may have got the name meanwhile.
      if (place === want || ![null, docId].includes(await repo.documentAt(place))) continue;
      if (replaced || (!want && work.whole)) await removeFile(files, place);
      else if (want && (!(await files.exists(want)) || !(await files.exists(place)))) await moveFile(files, place, want);
    }
  }
  const gone = !doc && work.whole === true;
  if (gone) await removeKept(files, docId);
  await files.remove(notePath(docId));
  return gone ? "gone" : replaced ? "replaced" : null;
}
