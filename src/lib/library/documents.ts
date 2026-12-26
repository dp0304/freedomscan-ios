/**
 * Documents as entries of the library: name, folder, fields, trash (§8.3, §8.8.5, §8.9.2). What is
 * on the pages and how the PDF is built lives in `doc-service.ts`.
 *
 * Every function here changes the index at once. When the PDF has to follow (its document.json holds
 * the title and the fields) the record becomes `pending_pdf` and the document service rebuilds the
 * file in the background. Deleting moves the file to `.freedomscan/trash/` for 30 days.
 */
import { uniqueFileName } from "@freedomscan/core";
import {
  DocumentMeta as DocumentMetaSchema,
  SYSTEM_SUBDIRS,
  TRASH_RETENTION_DAYS,
  type DocumentMeta,
  type ReminderSpec,
} from "@freedomscan/schema";
import { remindersFor, toReminderRecords } from "../reminders.ts";
import { isoDateTimeLocal } from "../time.ts";
import { fitBytes, systemPaths, type FileStore } from "./files.ts";
import { inFolder, presentFolder } from "./folder-path.ts";
import { dropDocument, finishWork, inTrash, leaveTrash, openWork, pdfPathOf, placeOf, relocate, trashFilePath } from "./place.ts";
import type { DocumentRecord, FolderRecord, LibraryRepository, ReminderRecord } from "./types.ts";
import { locksOf, NAMES } from "./work-queue.ts";

export { pdfPathOf };

/** What the document service does for these functions. Without it they still work on the index. */
export interface DocHooks {
  /** The PDF has to follow the index. */
  outdated(docId: string): void;
  /** The document came back from the trash, or left for good. */
  forget(docId: string): void;
}

export interface DocumentDeps {
  repo: LibraryRepository;
  files: FileStore;
  docs?: DocHooks;
  now?: () => Date;
  reminderTitle?: (spec: ReminderSpec, meta: DocumentMeta) => string;
}

export interface SaveResult {
  record: DocumentRecord;
  /** Library-relative path of the PDF. It is written in the background: `docs.ensurePdf` waits for it. */
  pdfPath: string;
  reminders: ReminderRecord[];
}

/**
 * Names in use in a folder: the index knows files that are still being built, the disk foreign ones and the
 * folders. `but`: the document that is looking for a name; its own one doesn't count.
 */
export async function takenNames(deps: Pick<DocumentDeps, "repo" | "files">, folderPath: string, but?: DocumentRecord): Promise<string[]> {
  const indexed = await deps.repo.fileNamesInFolder(folderPath);
  const onDisk = (await deps.files.list(folderPath)).map((e) => e.name);
  if (but && but.folderPath === folderPath) {
    // Once: another document, in the trash or being built, may have the same one.
    const own = indexed.indexOf(but.fileName);
    if (own >= 0) indexed.splice(own, 1);
    if (!but.trashedAt) return [...indexed, ...onDisk.filter((n) => n !== but.fileName)];
  }
  return [...indexed, ...onDisk];
}

/** Longest file name in bytes. File systems take 255; " (12)" and the ending while it is written need room, too. */
const MAX_NAME = 240;

/** "x.pdf" → "x (2).pdf" when it is taken (App. B). Never longer than a file system takes. */
export function uniqueName(name: string, taken: string[]): string {
  const ext = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? "";
  const stem = name.slice(0, name.length - ext.length);
  const fits = fitBytes(stem, MAX_NAME - ext.length);
  return uniqueFileName(fits === stem ? name : fits.trimEnd() + ext, taken);
}

/** Runs `fn` while nothing else changes this document. */
const exclusive = <T>(deps: DocumentDeps, docId: string, fn: () => Promise<T>): Promise<T> => locksOf(deps.files).run(docId, fn);

/**
 * The same for work that gives the document another name or folder: no other document gets a name meanwhile, so
 * no two get the same one. Always first the names, then the document (`renameFolder` does so too): two calls
 * never wait for each other.
 */
const naming = <T>(deps: DocumentDeps, docId: string, fn: () => Promise<T>): Promise<T> => locksOf(deps.files).run(NAMES, () => exclusive(deps, docId, fn));

/** Writes `next` in the place of `doc` and brings the PDF where that says. */
async function put(deps: DocumentDeps, doc: DocumentRecord, next: DocumentRecord): Promise<void> {
  // What an earlier move could not finish.
  await finishWork(deps.repo, deps.files, doc.id);
  const from = doc.trashedAt ? await inTrash(deps.files, doc) : pdfPathOf(doc);
  await relocate(deps.files, doc.id, from, placeOf(next), () => deps.repo.upsertDocument(next));
}

async function mustGet(deps: DocumentDeps, docId: string): Promise<DocumentRecord> {
  const doc = await deps.repo.getDocument(docId);
  if (!doc) throw new Error(`document not found: ${docId}`);
  return doc;
}

/** Timestamp of a change: always later than the last one, so lists see that something changed. */
export function changeStamp(now: Date, previous: string): string {
  const stamp = isoDateTimeLocal(now);
  const last = Date.parse(previous);
  return Number.isFinite(last) && Date.parse(stamp) <= last && last - now.getTime() < 60_000 ? isoDateTimeLocal(new Date(last + 1000)) : stamp;
}

// ---------------------------------------------------------------------------------------------
// Trash
// ---------------------------------------------------------------------------------------------

/** Delete = move to `.freedomscan/trash/` for 30 days (§8.8.5). The pages stay where they are. */
export function moveToTrash(docId: string, deps: DocumentDeps): Promise<void> {
  return exclusive(deps, docId, async () => {
    const doc = await deps.repo.getDocument(docId);
    if (!doc || doc.trashedAt) return;
    await finishWork(deps.repo, deps.files, docId);
    await relocate(deps.files, docId, pdfPathOf(doc), trashFilePath(doc), () => deps.repo.trashDocument(docId, isoDateTimeLocal(deps.now?.() ?? new Date())));
  });
}

export async function restoreFromTrash(docId: string, deps: DocumentDeps): Promise<DocumentRecord | null> {
  const restored = await naming(deps, docId, async () => {
    const doc = await deps.repo.getDocument(docId);
    if (!doc || !doc.trashedAt) return doc;
    const home = inFolder(doc, await presentFolder(deps.repo, deps.files, { id: doc.folderId, path: doc.folderPath }, deps.now?.() ?? new Date()));
    const back: DocumentRecord = { ...home, fileName: uniqueName(doc.fileName, await takenNames(deps, home.folderPath, doc)), trashedAt: null };
    await put(deps, doc, back);
    await leaveTrash(deps.files, docId).catch(() => undefined);
    return back;
  });
  // Deleted before its PDF was built: go on with it.
  if (restored?.fileStatus === "pending_pdf") deps.docs?.outdated(docId);
  return restored;
}

/** Remove a document and everything kept for it: index row, file, pages, photos, versions. */
export async function deleteForever(docId: string, deps: DocumentDeps): Promise<void> {
  await exclusive(deps, docId, () => dropDocument(deps.repo, deps.files, docId));
  deps.docs?.forget(docId);
}

/** The same for a document in the trash. False: it is not there any more, because another device restored it while somebody looked at the trash here. */
export async function deleteFromTrash(docId: string, deps: DocumentDeps): Promise<boolean> {
  const gone = await exclusive(deps, docId, async () => {
    if (!(await deps.repo.getDocument(docId))?.trashedAt) return false;
    await dropDocument(deps.repo, deps.files, docId);
    return true;
  });
  if (gone) deps.docs?.forget(docId);
  return gone;
}

const DAY = 86_400_000;
const KEPT = TRASH_RETENTION_DAYS * DAY;
/** When a document was first found to be overdue, by id. */
const OVERDUE = `${systemPaths.index}/overdue.json`;
/** How long after that it goes: a clock that was set ahead for an evening must not empty the trash. */
const SECOND_LOOK = 20 * 3_600_000;

/** Remove what was in the trash for 30 days. */
export async function purgeExpiredTrash(deps: DocumentDeps): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const before = await deps.files.readText(OVERDUE).then((json) => JSON.parse(json) as Record<string, string>).catch((): Record<string, string> => ({}));
  const after: Record<string, string> = {};
  let purged = 0;
  for (const doc of await deps.repo.listDocuments({ trashed: true })) {
    const at = Date.parse(doc.trashedAt ?? "");
    // (A date that can't be read is never over.)
    if (!(now - at >= KEPT)) continue;
    const since = Date.parse(before[doc.id] ?? "");
    // Deleted before it was last changed: the clock stood in the past then, and the days count from the first look.
    if (now - since >= (at < Date.parse(doc.updatedAt) ? KEPT : SECOND_LOOK)) purged += (await deleteFromTrash(doc.id, deps)) ? 1 : 0;
    else after[doc.id] = now >= since ? before[doc.id]! : new Date(now).toISOString();
  }
  if (JSON.stringify(after) !== JSON.stringify(before)) await (Object.keys(after).length > 0 ? deps.files.write(OVERDUE, JSON.stringify(after)) : deps.files.remove(OVERDUE));
  return purged;
}

/** For the list of the trash: from 30 down to 1, which is the day it goes. */
export function daysLeftInTrash(trashedAt: string, now: Date): number {
  const left = Math.ceil((Date.parse(trashedAt) + KEPT - now.getTime()) / DAY);
  return Number.isNaN(left) ? TRASH_RETENTION_DAYS : Math.min(TRASH_RETENTION_DAYS, Math.max(1, left));
}

// ---------------------------------------------------------------------------------------------
// At the start
// ---------------------------------------------------------------------------------------------

export interface FinishDeps extends DocumentDeps {
  /** A document was deleted for good. */
  gone?: (docId: string) => void;
  /** A document has another PDF: its pages follow (`DocService.replacedByPdf`). */
  replaced?: (docId: string) => Promise<void>;
}

/** Before anybody works with the library: what an earlier run did not finish. */
export async function finishOpenWork(deps: FinishDeps): Promise<void> {
  const { repo, files } = deps;
  // Copies made for an import. What came in through sync waits in a folder of its own.
  for (const e of await files.list(SYSTEM_SUBDIRS.tmp)) if (!e.isDirectory) await files.remove(`${SYSTEM_SUBDIRS.tmp}/${e.name}`).catch(() => undefined);
  for (const id of await openWork(files)) {
    try {
      const what = await exclusive(deps, id, async () => {
        const done = await finishWork(repo, files, id);
        const doc = await repo.getDocument(id);
        if (doc) await planReminders(deps, doc, deps.now?.() ?? new Date());
        return done;
      });
      if (what === "gone") deps.gone?.(id);
      if (what === "replaced") await deps.replaced?.(id);
    } catch {
      // Its note is still there, or its next edit puts it right.
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Name, folder, fields
// ---------------------------------------------------------------------------------------------

export type MetaPatch = Partial<Pick<DocumentMeta, "title" | "type" | "fields" | "tags" | "sensitivity">> & {
  /** The user's own (kind "custom"), and whether and how early the others ring; which there are comes from the dates in `fields`. */
  reminders?: ReminderSpec[];
  needsReview?: boolean;
  /** YYYY-MM-DD; null: the document has no date. */
  documentDate?: string | null;
  /** BCP-47; null: unknown. */
  language?: string | null;
};

/** The document as the patch makes it. Its PDF has to be written again: it carries the fields. */
async function patched(doc: DocumentRecord, patch: MetaPatch, deps: DocumentDeps, now: Date): Promise<DocumentRecord> {
  const { needsReview, language, ...metaPatch } = patch;
  const next = { ...doc.meta, ...metaPatch };
  if (language) next.language = language;
  else if (language === null) delete next.language;
  // What lies in a sensitive folder is sensitive, whatever its content looks like.
  const folder = (await deps.repo.getFolder(doc.folderId)) ?? (await deps.repo.findFolderByPath(doc.folderPath));
  if (folder?.sensitive) next.sensitivity = "sensitive";
  const meta = DocumentMetaSchema.parse(next);
  meta.reminders = remindersFor(meta, now);
  return {
    ...doc,
    meta,
    title: meta.title,
    type: meta.type,
    tags: meta.tags,
    documentDate: meta.documentDate ?? null,
    sensitivity: meta.sensitivity,
    needsReview: needsReview ?? doc.needsReview,
    updatedAt: changeStamp(now, doc.updatedAt),
    // The edited document.json goes into the PDF; the pages are the same, so no new version.
    fileStatus: "pending_pdf",
  };
}

/** The reminders of a document as its fields are now. */
export async function planReminders(deps: Pick<DocumentDeps, "repo" | "reminderTitle">, doc: DocumentRecord, now: Date): Promise<ReminderRecord[]> {
  const titleFor = deps.reminderTitle ?? ((_: ReminderSpec, m: DocumentMeta) => m.title);
  const reminders = toReminderRecords(doc.meta, { now, title: (s) => titleFor(s, doc.meta) });
  await deps.repo.replaceReminders(doc.id, reminders);
  return reminders;
}

/** Change type/fields/name later (document page): a metadata-only edit. A function gets the document as it is by then. */
export async function updateDocumentMeta(docId: string, patch: MetaPatch | ((doc: DocumentRecord) => MetaPatch), deps: DocumentDeps): Promise<DocumentRecord> {
  const now = deps.now?.() ?? new Date();
  const updated = await exclusive(deps, docId, async () => {
    const doc = await mustGet(deps, docId);
    const next = await patched(doc, typeof patch === "function" ? patch(doc) : patch, deps, now);
    await deps.repo.upsertDocument(next);
    // Saved. Reminders that can't be written now are made at the next start (`resume`).
    await planReminders(deps, next, now).catch(() => undefined);
    return next;
  });
  deps.docs?.outdated(docId);
  return updated;
}

/** Move a document to another folder (file + index + document.json `folder`). `only`: when that holds for it by then. */
export function moveDocument(docId: string, folder: FolderRecord, deps: DocumentDeps, only?: (doc: DocumentRecord) => boolean): Promise<DocumentRecord> {
  return naming(deps, docId, async () => {
    const doc = await mustGet(deps, docId);
    if (only && !only(doc)) return doc;
    const to = await presentFolder(deps.repo, deps.files, folder, deps.now?.() ?? new Date());
    if (doc.folderPath === to.path) return doc;
    // A file in the trash stays there under its name; restoring it makes the name unique.
    const next: DocumentRecord = { ...inFolder(doc, to), fileName: doc.trashedAt ? doc.fileName : uniqueName(doc.fileName, await takenNames(deps, to.path)) };
    await put(deps, doc, next);
    return next;
  });
}

/** Rename: title in document.json and the PDF file name (kept unique in its folder). `only`: when that holds for it by then. */
export async function renameDocument(docId: string, title: string, fileStem: string, deps: DocumentDeps, only?: (doc: DocumentRecord) => boolean): Promise<DocumentRecord> {
  const now = deps.now?.() ?? new Date();
  const renamed = await naming(deps, docId, async () => {
    const doc = await mustGet(deps, docId);
    if (only && !only(doc)) return doc;
    const next = await patched(doc, { title }, deps, now);
    const desired = `${fileStem}.pdf`;
    if (desired !== doc.fileName) next.fileName = uniqueName(desired, await takenNames(deps, doc.folderPath, doc));
    await put(deps, doc, next);
    await planReminders(deps, next, now).catch(() => undefined);
    return next;
  });
  deps.docs?.outdated(docId);
  return renamed;
}
