/**
 * Default folders (§7.3): created per use case at first run, named in the UI language of that
 * moment and tracked by key afterwards (renaming is safe). Folders a document type needs but
 * the user's uses did not create (e.g. a receipt scanned by a student) are created on demand.
 */
import {
  ALWAYS_CREATED_FOLDERS,
  SENSITIVE_FOLDER_KEYS,
  USE_CASE_FOLDERS,
  type DefaultFolderKey,
  type DefaultFolderSpec,
  type DocumentType,
  type UseCase,
} from "@freedomscan/schema";
import { planDefaultFolders, type PlannedFolder } from "@freedomscan/core";
import { newId } from "../ids.ts";
import { isoDateTimeLocal } from "../time.ts";
import { moveDocument } from "./documents.ts";
import { baseName, fitBytes, joinPath, parentPath, systemPaths, type FileStore } from "./files.ts";
import { sameName } from "./folder-path.ts";
import { isInFolder, type FolderRecord, type LibraryRepository, type ListedDocument } from "./types.ts";
import { locksOf, NAMES } from "./work-queue.ts";

export type { PlannedFolder };

/** Every known default-folder spec (first definition wins), plus keys no use case creates. */
const ALL_SPECS: Map<DefaultFolderKey, DefaultFolderSpec> = (() => {
  const m = new Map<DefaultFolderKey, DefaultFolderSpec>();
  const add = (s: DefaultFolderSpec) => {
    if (!m.has(s.key)) m.set(s.key, s);
  };
  ALWAYS_CREATED_FOLDERS.forEach(add);
  (Object.keys(USE_CASE_FOLDERS) as UseCase[]).forEach((u) => USE_CASE_FOLDERS[u].forEach(add));
  add({ key: "family_artwork", parent: "family_shared", shared: true });
  add({ key: "applicants" });
  return m;
})();

export function folderSpec(key: DefaultFolderKey): DefaultFolderSpec {
  return ALL_SPECS.get(key) ?? { key };
}

/** Inbox, archive and the folders of each use, parents first. */
export const planFolders = (uses: readonly UseCase[], year: number): PlannedFolder[] => planDefaultFolders([...uses], { year });

export interface FolderNamer {
  folder(key: DefaultFolderKey): string;
}

/** Longest name of a folder in bytes: file systems take 255, a rename that only changes capitals adds one. */
const MAX_SEGMENT = 240;

/** Make a folder name safe as a path segment on every drive. */
export function folderSegment(name: string): string {
  // Dots in front: ".." leads out of the library, ".freedomscan" is the app's own. At the end Windows drops them.
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "");
  return fitBytes(s, MAX_SEGMENT).trimEnd() || "Folder";
}

/** Tells which of the app's own folders a directory is, by the names they have in the given languages. */
export function systemFolders(namers: readonly FolderNamer[]): (parent: DefaultFolderKey | null, name: string) => DefaultFolderKey | null {
  const at = (parent: DefaultFolderKey | null | undefined, name: string) => `${parent ?? ""}/${name.normalize("NFC").toLowerCase()}`;
  const known = new Map<string, DefaultFolderKey>();
  let year: DefaultFolderSpec | null = null;
  for (const spec of ALL_SPECS.values()) {
    if (spec.isYear) year ??= spec;
    else for (const n of namers) if (!known.has(at(spec.parent, folderSegment(n.folder(spec.key))))) known.set(at(spec.parent, folderSegment(n.folder(spec.key))), spec.key);
  }
  return (parent, name) => known.get(at(parent, name)) ?? (year && (year.parent ?? null) === parent && /^\d{4}$/.test(name) ? year.key : null);
}

/** Find or create the folder for `key` (parents first). */
export async function ensureFolder(
  repo: LibraryRepository,
  files: FileStore,
  key: DefaultFolderKey,
  namer: FolderNamer,
  opts: { year: number; now?: Date },
): Promise<FolderRecord> {
  const existing = await repo.findFolderByKey(key);
  if (existing) {
    await files.mkdirp(existing.path);
    return existing;
  }
  const spec = folderSpec(key);
  const parent = spec.parent ? await ensureFolder(repo, files, spec.parent, namer, opts) : null;
  const name = folderSegment(spec.isYear ? String(opts.year) : namer.folder(key));
  return createFolderAt(repo, files, {
    parent,
    name,
    sensitive: Boolean(spec.sensitive) || SENSITIVE_FOLDER_KEYS.has(key) || Boolean(parent?.sensitive),
    systemKey: key,
    shared: Boolean(spec.shared),
    now: opts.now,
  });
}

/** Find or create a plain child folder (e.g. Receipts/2026). */
export async function ensureChildFolder(
  repo: LibraryRepository,
  files: FileStore,
  parent: FolderRecord,
  name: string,
  now?: Date,
): Promise<FolderRecord> {
  const path = joinPath(parent.path, folderSegment(name));
  const existing = await repo.findFolderByPath(path);
  if (existing) return existing;
  return createFolderAt(repo, files, { parent, name, sensitive: parent.sensitive, systemKey: null, shared: parent.shared, now });
}

async function createFolderAt(
  repo: LibraryRepository,
  files: FileStore,
  f: {
    parent: FolderRecord | null;
    name: string;
    sensitive: boolean;
    systemKey: DefaultFolderKey | null;
    shared: boolean;
    now?: Date | undefined;
  },
): Promise<FolderRecord> {
  const name = folderSegment(f.name);
  const path = joinPath(f.parent?.path, name);
  // "receipts" is "Receipts": on most drives they are one folder.
  const same = (await repo.listFolders()).find((x) => sameName(x.path, path));
  if (same) return same;
  const parent = parentPath(path);
  const inside = [...(await repo.fileNamesInFolder(parent)), ...(await files.list(parent)).filter((e) => !e.isDirectory).map((e) => e.name)];
  if (inside.some((n) => sameName(n, name))) throw new FolderError("name_taken", `a file has this name: ${name}`);
  const now = f.now ?? new Date();
  const rec: FolderRecord = {
    id: newId(now),
    parentId: f.parent?.id ?? null,
    name,
    path,
    sensitive: f.sensitive,
    systemKey: f.systemKey,
    shared: f.shared,
    createdAt: isoDateTimeLocal(now),
  };
  await files.mkdirp(path);
  try {
    await repo.insertFolder(rec);
  } catch (e) {
    // Two calls at once: the other one made it.
    const made = await repo.findFolderByPath(path);
    if (!made) throw e;
    return made;
  }
  return rec;
}

// ---------------------------------------------------------------------------------------------
// Rename and delete
// ---------------------------------------------------------------------------------------------

export class FolderError extends Error {
  constructor(
    readonly code: "not_found" | "name_taken" | "protected" | "target_inside",
    message: string,
  ) {
    super(message);
    this.name = "FolderError";
  }
}

/** Every document of a folder and its subfolders, those in the trash too. */
async function documentsIn(repo: LibraryRepository, path: string): Promise<ListedDocument[]> {
  const q = { folderPath: path, includeSubfolders: true };
  return [...(await repo.listDocuments(q)), ...(await repo.listDocuments({ ...q, trashed: true }))];
}

async function mustGetFolder(repo: LibraryRepository, id: string): Promise<FolderRecord> {
  const folder = await repo.getFolder(id);
  if (!folder) throw new FolderError("not_found", `folder not found: ${id}`);
  return folder;
}

/** Another folder or file has this name. Drives and some systems don't tell capital letters apart. */
async function nameTaken(repo: LibraryRepository, files: FileStore, folder: FolderRecord, name: string): Promise<boolean> {
  const parent = parentPath(folder.path);
  if ((await repo.listFolders()).some((f) => f.id !== folder.id && parentPath(f.path) === parent && sameName(baseName(f.path), name))) return true;
  const own = baseName(folder.path);
  for (const e of await files.list(parent)) {
    if (e.name === own || !sameName(e.name, name)) continue;
    const path = joinPath(parent, e.name);
    if (!e.isDirectory || (await files.list(path)).length > 0) return true;
    // An empty directory the library knows nothing about is only in the way.
    await files.remove(path);
  }
  return false;
}

/** What a rename does on disk, kept until the index knows it too (see `repairFolders`). */
const RENAME_NOTE = `${systemPaths.index}/folder-rename.json`;

/**
 * Renames a folder: its directory, the paths of its subfolders and of the documents inside (those in
 * the trash too). Throws `FolderError` "name_taken" when the name is in use there.
 */
export function renameFolder(repo: LibraryRepository, files: FileStore, id: string, name: string): Promise<FolderRecord> {
  const locks = locksOf(files);
  return locks.run(NAMES, async () => {
    const folder = await mustGetFolder(repo, id);
    const next = folderSegment(name);
    if (next === folder.name) return folder;
    const path = joinPath(parentPath(folder.path), next);
    const inside = await documentsIn(repo, folder.path);
    return locks.runAll(
      inside.map((d) => d.id),
      async () => {
        if (await nameTaken(repo, files, folder, next)) throw new FolderError("name_taken", `name in use: ${next}`);
        // Only the case changes: some file systems take both names for the same directory.
        const via = sameName(path, folder.path) ? `${path}~` : null;
        await files.write(RENAME_NOTE, JSON.stringify({ id, places: [via, path].filter(Boolean) }));
        try {
          if (await files.exists(folder.path)) {
            if (via) await files.move(folder.path, via);
            await files.move(via ?? folder.path, path);
          } else await files.mkdirp(path);
          await repo.renameFolder(id, next, path);
        } catch (e) {
          // The index has the old name: the directory goes back. If that fails too, it does so at the next start.
          await repairFolders(repo, files).catch(() => undefined);
          throw e;
        }
        await files.remove(RENAME_NOTE).catch(() => undefined);
        return { ...folder, name: next, path };
      },
    );
  });
}

/** At start: when the app was stopped inside a rename, the directory goes where the index says. */
export async function repairFolders(repo: LibraryRepository, files: FileStore): Promise<void> {
  let note: { id: string; places: string[] };
  try {
    note = JSON.parse(await files.readText(RENAME_NOTE)) as typeof note;
  } catch {
    return;
  }
  const folder = await repo.getFolder(note.id);
  if (folder && !(await files.exists(folder.path))) {
    for (const place of note.places) {
      if (place === folder.path || !(await files.exists(place))) continue;
      await files.move(place, folder.path);
      break;
    }
  }
  await files.remove(RENAME_NOTE);
}

/**
 * Deletes a folder and its subfolders. Their documents go to `moveTo` under names that are free
 * there; a document in the trash would be restored there. Folders the app files into (`systemKey`)
 * can't be deleted. A directory that still holds files the library doesn't know stays on disk.
 */
export async function deleteFolder(repo: LibraryRepository, files: FileStore, id: string, opts: { moveTo: FolderRecord }): Promise<void> {
  const treeOf = async () => {
    const folder = await mustGetFolder(repo, id);
    const tree = (await repo.listFolders()).filter((f) => isInFolder(f.path, folder.path, true));
    if (tree.some((f) => f.systemKey !== null)) throw new FolderError("protected", "the app files documents into this folder");
    if (isInFolder(opts.moveTo.path, folder.path, true)) throw new FolderError("target_inside", "the documents can't go into the folder that is deleted");
    return { tree, docs: await documentsIn(repo, folder.path) };
  };
  for (let done = false; !done; ) {
    for (const d of (await treeOf()).docs) await moveDocument(d.id, opts.moveTo, { repo, files });
    // Nothing gets a place meanwhile. Again until it is empty: a scan may have been saved into it while the others moved out.
    done = await locksOf(files).run(NAMES, async () => {
      const { tree, docs } = await treeOf();
      if (docs.length > 0) return false;
      for (const f of tree.sort((a, b) => b.path.length - a.path.length)) {
        await repo.deleteFolder(f.id);
        if ((await files.exists(f.path)) && (await files.list(f.path)).length === 0) await files.remove(f.path);
      }
      return true;
    });
  }
}

/** First run: create the planned folders for the chosen uses. */
export async function ensureDefaultFolders(
  repo: LibraryRepository,
  files: FileStore,
  uses: readonly UseCase[],
  namer: FolderNamer,
  opts: { year: number; now?: Date },
): Promise<FolderRecord[]> {
  const out: FolderRecord[] = [];
  for (const planned of planFolders(uses, opts.year)) {
    out.push(await ensureFolder(repo, files, planned.key, namer, opts));
  }
  return out;
}

/** Types filed into a per-year subfolder (§8.2.2 receipts: Finance/Receipts/{year}). */
export function yearSubfolderFor(type: DocumentType): boolean {
  return type === "receipt";
}

/** Resolve where a document goes: hand-picked path > type default folder (+year) > inbox. */
export async function resolveTargetFolder(
  repo: LibraryRepository,
  files: FileStore,
  input: { folderOverride: string | null; folderKey: DefaultFolderKey | null; type: DocumentType; documentDate: string | null },
  namer: FolderNamer,
  opts: { year: number; now?: Date },
): Promise<FolderRecord> {
  if (input.folderOverride !== null) {
    const picked = await repo.findFolderByPath(input.folderOverride);
    if (picked) return picked;
  }
  const base = await ensureFolder(repo, files, input.folderKey ?? "inbox", namer, opts);
  if (input.folderKey && yearSubfolderFor(input.type)) {
    const year = input.documentDate?.slice(0, 4) ?? String(opts.year);
    return ensureChildFolder(repo, files, base, year, opts.now);
  }
  return base;
}
