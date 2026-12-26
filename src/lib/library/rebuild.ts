/**
 * The index made anew from the files, for a database that is damaged or gone. The files are the truth: a PDF
 * carries its document.json, `.freedomscan/pages/<id>/` has the pages, `.freedomscan/trash/<id>/` what was
 * deleted. Only what nothing but the index knew is lost: saved searches, which documents were still to be
 * looked at, and when something was deleted (it stays in the trash for another 30 days).
 */
import { SENSITIVE_FOLDER_KEYS, type DefaultFolderKey, type DocumentMeta } from "@freedomscan/schema";
import { newId } from "../ids.ts";
import { remindersFor } from "../reminders.ts";
import { isoDateTimeLocal } from "../time.ts";
import type { DocServiceDeps } from "./doc-core.ts";
import { planReminders, takenNames, uniqueName } from "./documents.ts";
import { baseName, joinPath, parentPath, systemPaths, type FileStore } from "./files.ts";
import { folderSpec, systemFolders, type FolderNamer } from "./folders.ts";
import { visibleText } from "./page-geometry.ts";
import { PageStore } from "./page-store.ts";
import { PAGES_DIR, type DocState } from "./pages.ts";
import type { DocumentRecord, FolderRecord, LibraryRepository } from "./types.ts";

export interface RebuildDeps extends Pick<DocServiceDeps, "repo" | "files" | "newMeta" | "inbox" | "now" | "reminderTitle"> {
  /** What the app wrote into a PDF of the library (its path); null for files of others. */
  readMeta(path: string): Promise<DocumentMeta | null>;
  /** The names of the app's own folders, in every language they may have been made in. */
  namers: readonly FolderNamer[];
  /** A document whose pages are only in its PDF: they are looked at later (`DocBackground.received`). */
  received(docId: string): Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

/** There while the index is made (a start that finds it begins again), or from the moment its database was found damaged. */
const NOTE = `${systemPaths.index}/rebuild.json`;
const DAMAGED = "damaged";

/** The database can't be used any more: the next start sets it aside. */
export const markDamaged = (files: FileStore): Promise<void> => files.write(NOTE, JSON.stringify(DAMAGED));
export const isMarkedDamaged = async (files: FileStore): Promise<boolean> => (await files.readText(NOTE).catch(() => "")) === JSON.stringify(DAMAGED);
/** So many files in a row nobody could read: it is not the files. */
const GIVE_UP = 3;

/** The index knows nothing, but there are documents or folders. */
export async function needsRebuild(repo: LibraryRepository, files: FileStore): Promise<boolean> {
  if (await files.exists(NOTE)) return true;
  if ((await repo.listFolders()).length > 0 || (await repo.countDocuments()) + (await repo.countDocuments({ trashed: true })) > 0) return false;
  const has = async (dir: string) => (await files.list(dir)).some((e) => e.isDirectory && e.name !== systemPaths.dir);
  return (await has("")) || (await has(PAGES_DIR)) || (await has(systemPaths.trash));
}

interface Found {
  path: string;
  meta: DocumentMeta | null;
  /** Known by the place it lies in: the trash has a directory for each document. */
  id?: string;
}

const isPdf = (name: string) => /\.pdf$/i.test(name);

/** Returns how many documents there are. */
export async function rebuildIndex(d: RebuildDeps): Promise<number> {
  const { repo, files } = d;
  const now = d.now?.() ?? new Date();
  const store = new PageStore(files);
  await files.write(NOTE, JSON.stringify("begun"));

  // What is there -----------------------------------------------------------------------------

  const dirs: string[] = [];
  const paths: { path: string; id?: string }[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await files.list(dir)) {
      const path = joinPath(dir, e.name);
      if (path === systemPaths.dir) continue;
      if (e.isDirectory) {
        dirs.push(path);
        await walk(path);
      } else if (isPdf(e.name)) paths.push({ path });
    }
  };
  await walk("");
  for (const t of await files.list(systemPaths.trash)) {
    const dir = `${systemPaths.trash}/${t.name}`;
    const file = t.isDirectory ? (await files.list(dir)).find((e) => !e.isDirectory && isPdf(e.name)) : undefined;
    if (file) paths.push({ path: `${dir}/${file.name}`, id: t.name });
  }
  const states = new Map<string, DocState>();
  for (const e of await files.list(PAGES_DIR)) {
    // One that can't be read right now is asked again when somebody opens the document.
    const state = e.isDirectory ? await store.stored(e.name).catch(() => null) : null;
    if (state && state.pages.length > 0) states.set(e.name, state);
  }

  const found: Found[] = [];
  let failed = 0;
  for (const p of paths) {
    d.onProgress?.(found.length, paths.length);
    const meta = await d.readMeta(p.path).then(
      (m) => ((failed = 0), m),
      (e: unknown) => {
        // One file can be broken. When nothing can be read, everything would lose its type and its details.
        if (++failed >= Math.min(GIVE_UP, paths.length)) throw e;
        return null;
      },
    );
    found.push({ ...p, meta });
  }
  // A copy that sync made of a document changed on both sides says it is that document. It has the longer name.
  const atHome = (f: Found) => (f.meta && f.meta.folder === parentPath(f.path) ? 0 : 1);
  found.sort((a, b) => Number(!a.id) - Number(!b.id) || atHome(a) - atHome(b) || a.path.length - b.path.length);

  // Folders -----------------------------------------------------------------------------------

  const system = systemFolders(d.namers);
  const folders = new Map<string, FolderRecord>();
  const used = new Set<DefaultFolderKey>();
  for (const path of dirs) {
    const known = await repo.findFolderByPath(path);
    if (known) {
      folders.set(path, known);
      if (known.systemKey) used.add(known.systemKey);
      continue;
    }
    const parent = folders.get(parentPath(path)) ?? null;
    let key = parent && !parent.systemKey ? null : system(parent?.systemKey ?? null, baseName(path));
    if (key && used.has(key)) key = null;
    if (key) used.add(key);
    // A mark of the user's own is gone, but what lies in such a folder was marked with it.
    const inside = found.filter((f) => !f.id && f.meta && parentPath(f.path) === path);
    const marked = inside.length > 0 && inside.every((f) => f.meta!.sensitivity === "sensitive");
    const rec: FolderRecord = {
      id: newId(now),
      parentId: parent?.id ?? null,
      name: baseName(path),
      path,
      sensitive: marked || (key !== null && (Boolean(folderSpec(key).sensitive) || SENSITIVE_FOLDER_KEYS.has(key))) || (parent?.sensitive ?? false),
      systemKey: key,
      shared: (key !== null && Boolean(folderSpec(key).shared)) || (parent?.shared ?? false),
      createdAt: isoDateTimeLocal(now),
    };
    await repo.insertFolder(rec);
    folders.set(path, rec);
  }

  // Documents ---------------------------------------------------------------------------------

  const textOf = async (state: DocState): Promise<string> => {
    const out: string[] = [];
    for (const p of state.pages) {
      const ocr = p.ocr ? await store.readOcr(p.ocr) : null;
      if (ocr) out.push(visibleText(ocr, p.ocrTurn, p.layers, p.width, p.height).text);
    }
    return out.filter(Boolean).join("\n\n");
  };
  const received: string[] = [];
  /** Its pages lie in its own folder, and don't only stand in the user's PDF. */
  const own = (state: DocState): boolean => !state.source || state.source.startsWith(`${systemPaths.dir}/`);
  const enter = async (id: string, meta: DocumentMeta, place: { folder: FolderRecord | null; folderPath: string; fileName: string }, more: Pick<DocumentRecord, "fileStatus" | "sizeBytes" | "trashedAt">): Promise<void> => {
    const state = states.get(id);
    const sensitivity = place.folder?.sensitive ? "sensitive" : meta.sensitivity;
    const full: DocumentMeta = { ...meta, id, folder: place.folderPath, sensitivity };
    full.reminders = remindersFor(full, now);
    const record: DocumentRecord = {
      id,
      title: full.title,
      fileName: place.fileName,
      folderId: place.folder?.id ?? "",
      folderPath: place.folderPath,
      type: full.type,
      mode: null,
      documentDate: full.documentDate ?? null,
      capturedAt: full.capturedAt,
      updatedAt: full.version.createdAt,
      pages: full.pages,
      sensitivity,
      tags: full.tags,
      needsReview: false,
      // Pages that only stand in the PDF count their versions as the index did.
      versionNumber: state && !own(state) ? state.version : full.version.number,
      syncState: "local",
      ...more,
      meta: full,
      text: state ? await textOf(state) : "",
    };
    await repo.upsertDocument(record);
    await planReminders(d, record, now);
    if (!(state && own(state)) && !more.trashedAt) received.push(id);
  };

  const done = new Set<string>();
  const fromSource = new Map([...states].filter(([, s]) => s.source).map(([id, s]) => [s.source!, id]));
  for (const f of found) {
    const trashed = f.id !== undefined;
    const said = [f.id, f.meta?.id, (await repo.documentAt(f.path)) ?? undefined, fromSource.get(f.path)].find((id) => id !== undefined && !done.has(id));
    const id = said ?? newId(now);
    done.add(id);
    const meta = f.meta ?? d.newMeta({ title: baseName(f.path).replace(/\.pdf$/i, ""), type: "other", source: "import", sensitive: false, pages: states.get(id)?.pages.length ?? 0 });
    const folderPath = trashed ? meta.folder : parentPath(f.path);
    let folder = folders.get(folderPath) ?? null;
    if (trashed && !folder) folder = await d.inbox();
    const state = states.get(id);
    // The pages were changed, and the app stopped before its PDF was made again.
    const behind = state !== undefined && own(state) && (state.version > meta.version.number || (state.version === meta.version.number && state.updatedAt !== meta.version.createdAt));
    await enter(
      id,
      meta,
      { folder, folderPath: folder?.path ?? folderPath, fileName: baseName(f.path) },
      { fileStatus: behind ? "pending_pdf" : "ready", sizeBytes: await files.size(f.path), trashedAt: trashed ? isoDateTimeLocal(now) : null },
    );
  }
  // Saved, and the app stopped before there was a PDF: only the pages are there, and nobody knows its name.
  for (const [id, state] of states) {
    if (done.has(id) || !own(state)) continue;
    const known = await repo.getDocument(id);
    if (known) continue;
    const folder = await d.inbox();
    const title = state.updatedAt.slice(0, 16).replace("T", " ").replace(":", ".");
    const meta = d.newMeta({ title, type: "other", source: "camera", sensitive: false, pages: state.pages.length });
    const fileName = uniqueName(`${title}.pdf`, await takenNames(d, folder.path));
    done.add(id);
    await enter(id, { ...meta, capturedAt: state.updatedAt, version: { ...meta.version, number: state.version, createdAt: state.updatedAt } }, { folder, folderPath: folder.path, fileName }, { fileStatus: "pending_pdf", sizeBytes: 0, trashedAt: null });
  }

  for (const id of received) await d.received(id);
  await files.remove(NOTE);
  return done.size;
}
