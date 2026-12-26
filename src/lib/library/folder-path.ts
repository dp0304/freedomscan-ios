/** Folders by their path. No document lies in a folder the library doesn't show. */
import { newId } from "../ids.ts";
import { isoDateTimeLocal } from "../time.ts";
import { joinPath, type FileStore } from "./files.ts";
import type { DocumentRecord, FolderRecord, LibraryRepository } from "./types.ts";

export const sameName = (a: string, b: string): boolean => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

/** Find or create the folder records for a library-relative folder path (exact segments). Null: the library itself. */
export async function ensureFolderPath(repo: LibraryRepository, files: FileStore, path: string, now: Date): Promise<FolderRecord | null> {
  if (!path) return null;
  let parent: FolderRecord | null = null;
  let acc = "";
  for (const seg of path.split("/").filter(Boolean)) {
    acc = joinPath(acc, seg);
    const existing: FolderRecord | null = await repo.findFolderByPath(acc);
    if (existing) {
      parent = existing;
      continue;
    }
    const rec: FolderRecord = {
      id: newId(now),
      parentId: parent?.id ?? null,
      name: seg,
      path: acc,
      sensitive: parent?.sensitive ?? false,
      systemKey: null,
      shared: parent?.shared ?? false,
      createdAt: isoDateTimeLocal(now),
    };
    await files.mkdirp(acc);
    await repo.insertFolder(rec);
    parent = rec;
  }
  return parent;
}

/**
 * The folder a document goes to: as it is now, since it may have been renamed after it was chosen, or after the
 * document was deleted. One that is gone meanwhile is made again.
 */
export async function presentFolder(repo: LibraryRepository, files: FileStore, was: { id: string; path: string }, now: Date): Promise<Pick<FolderRecord, "id" | "path" | "sensitive">> {
  const known = (await repo.getFolder(was.id)) ?? (await repo.findFolderByPath(was.path)) ?? (await repo.listFolders()).find((f) => sameName(f.path, was.path));
  return known ?? (await ensureFolderPath(repo, files, was.path, now)) ?? { id: "", path: "", sensitive: false };
}

/** The document as it is in that folder. */
export const inFolder = (doc: DocumentRecord, folder: Pick<FolderRecord, "id" | "path" | "sensitive">): DocumentRecord => {
  // What lies in a sensitive folder is sensitive, whatever its content looks like.
  const sensitivity = folder.sensitive ? "sensitive" : doc.meta.sensitivity;
  return { ...doc, folderId: folder.id, folderPath: folder.path, sensitivity, meta: { ...doc.meta, folder: folder.path, sensitivity } };
};
