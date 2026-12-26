/**
 * Library ↔ sync records.
 *
 * - Every library write goes through the repository; `trackLibraryChanges` wraps it and records the
 *   touched document ids in SQLite (`sync_dirty`), so a crash between "saved" and "synced" loses
 *   nothing.
 * - Before each sync pass, `pushLibraryChanges` turns dirty ids into `LocalDocRecord` updates
 *   (new file, new bytes, local move/rename, local trash).
 * - During and after each pass, `pullIntoLibrary` brings the library in line with the records: new documents,
 *   external edits, conflict copies, remote moves/renames, deleted and restored ones, and the sync state. It
 *   compares the two and does not listen to events, so a pass that was cut off is finished by the next one.
 * - `syncPass` is all of it.
 */
import type { DocumentMeta, SyncState } from "@freedomscan/schema";
import type { LocalDocRecord, SyncEngine, SyncProgress, SyncReport } from "@freedomscan/sync";
import { basicMeta } from "../basic-meta.ts";
import { isoDateTimeLocal } from "../time.ts";
import { moveToTrash, takenNames, uniqueName } from "../library/documents.ts";
import { baseName, joinPath, parentPath, type FileStore } from "../library/files.ts";
import { ensureFolderPath } from "../library/folder-path.ts";
import { inTrash, leaveTrash, pdfPathOf, relocate, settled, takeIn, trashFilePath } from "../library/place.ts";
import type { SqlDb } from "../library/sqlite.ts";
import type { DocumentRecord, LibraryRepository } from "../library/types.ts";
import { locksOf, NAMES } from "../library/work-queue.ts";
import { remindersFor, toReminderRecords } from "../reminders.ts";
import { arrivalOf, type LibraryView, type SqlSyncStore } from "./store.ts";

// ---------------------------------------------------------------------------------------------
// Dirty queue (persisted)
// ---------------------------------------------------------------------------------------------

export interface DirtyQueue {
  mark(documentId: string): Promise<void>;
  list(): Promise<string[]>;
  /** Runs a write to these documents. They are in the queue before it begins: a stop in between forgets nothing. */
  during<T>(documentIds: readonly string[], write: () => Promise<T>): Promise<T>;
  /**
   * Sends on what changed about a document (`send`; false: not possible yet) and takes it out of the queue,
   * unless it was changed again meanwhile. While a write to it is under way it stays for the next pass.
   */
  handle(documentId: string, send: () => Promise<boolean>): Promise<void>;
}

abstract class Queue implements DirtyQueue {
  /** How often each document was marked in this run. */
  private readonly marks = new Map<string, number>();
  private readonly writing = new Map<string, number>();

  protected abstract add(id: string): Promise<void>;
  protected abstract drop(id: string): Promise<void>;
  abstract list(): Promise<string[]>;

  mark(id: string): Promise<void> {
    this.marks.set(id, (this.marks.get(id) ?? 0) + 1);
    return this.add(id);
  }

  async during<T>(ids: readonly string[], write: () => Promise<T>): Promise<T> {
    const count = (by: number) => ids.forEach((id) => this.writing.set(id, (this.writing.get(id) ?? 0) + by));
    count(1);
    try {
      for (const id of ids) await this.mark(id);
      return await write();
    } finally {
      count(-1);
    }
  }

  async handle(id: string, send: () => Promise<boolean>): Promise<void> {
    const seen = this.marks.get(id);
    const still = () => !this.writing.get(id) && this.marks.get(id) === seen;
    if (still() && (await send()) && still()) await this.drop(id);
  }
}

class SqlQueue extends Queue {
  private readonly db: SqlDb;
  constructor(db: SqlDb) {
    super();
    this.db = db;
  }
  protected async add(id: string): Promise<void> {
    await this.db.runAsync("INSERT OR IGNORE INTO sync_dirty (document_id) VALUES (?)", [id]);
  }
  protected async drop(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM sync_dirty WHERE document_id = ?", [id]);
  }
  async list(): Promise<string[]> {
    return (await this.db.getAllAsync<{ document_id: string }>("SELECT document_id FROM sync_dirty", [])).map((r) => r.document_id);
  }
}

class MemoryQueue extends Queue {
  readonly ids = new Set<string>();
  protected async add(id: string): Promise<void> {
    this.ids.add(id);
  }
  protected async drop(id: string): Promise<void> {
    this.ids.delete(id);
  }
  async list(): Promise<string[]> {
    return [...this.ids];
  }
}

export async function sqlDirtyQueue(db: SqlDb): Promise<DirtyQueue> {
  await db.execAsync("CREATE TABLE IF NOT EXISTS sync_dirty (document_id TEXT PRIMARY KEY)");
  return new SqlQueue(db);
}

export const memoryDirtyQueue = (): DirtyQueue & { ids: Set<string> } => new MemoryQueue();

/** Writes that concern documents, and which ones. */
const TRACKED: Record<string, (repo: LibraryRepository, args: unknown[]) => string[] | Promise<string[]>> = {
  upsertDocument: (_repo, a) => [(a[0] as DocumentRecord).id],
  trashDocument: (_repo, a) => [a[0] as string],
  restoreDocument: (_repo, a) => [a[0] as string],
  deleteDocument: (_repo, a) => [a[0] as string],
  renameFolder: async (repo, a) => {
    const folder = await repo.getFolder(a[0] as string);
    const inside = { folderPath: folder?.path ?? "", includeSubfolders: true };
    return folder ? [...(await repo.listDocuments(inside)), ...(await repo.listDocuments({ ...inside, trashed: true }))].map((d) => d.id) : [];
  },
};

/** Wrap a repository so that every write to a document puts it into the queue for the next pass. */
export function trackLibraryChanges(repo: LibraryRepository, dirty: DirtyQueue): LibraryRepository {
  return new Proxy(repo, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      const call = (args: unknown[]) => (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
      const idsOf = typeof prop === "string" ? TRACKED[prop] : undefined;
      if (!idsOf) return (...args: unknown[]) => call(args);
      return async (...args: unknown[]) => dirty.during(await idsOf(target, args), () => call(args));
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Library → records
// ---------------------------------------------------------------------------------------------

export interface BridgeDeps {
  store: SqlSyncStore;
  /** The UNTRACKED repository (bridge writes must not re-mark documents dirty). */
  repo: LibraryRepository;
  files: FileStore;
  dirty: DirtyQueue;
  hash: (bytes: Uint8Array) => Promise<string>;
  /** The same for a file of the library (its relative path), without loading it. */
  hashFile?: (path: string) => Promise<string>;
  now?: () => Date;
  /** A document came back whose PDF was never finished, or one waits for a PDF that could not be made (`DocService.outdated`). */
  onUnfinished?: (documentId: string) => void;
}

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const toIso = (s: string) => (Number.isNaN(Date.parse(s)) ? new Date().toISOString() : new Date(s).toISOString());

/**
 * Queue local changes for upload. `adoptAll` (first sync with a new target) also records every
 * ready, untrashed document that has no record yet. `errors` collects what went wrong with single documents:
 * they stay in the queue, and the others go on.
 */
export async function pushLibraryChanges(d: BridgeDeps, opts: { adoptAll?: boolean; errors?: string[] } = {}): Promise<number> {
  const now = (d.now ?? (() => new Date()))();
  const ids = new Set(await d.dirty.list());
  if (opts.adoptAll) for (const doc of await d.repo.listDocuments({ fileStatus: "ready" })) ids.add(doc.id);
  let changed = 0;
  for (const id of ids) {
    // Under its lock: a file that is just moved or replaced is not missing.
    const send = () =>
      locksOf(d.files).run(id, async () => {
        const did = await pushOne(d, id, now);
        if (did === "changed") changed++;
        return did !== "later";
      });
    await d.dirty.handle(id, send).catch(async (e: unknown) => {
      opts.errors?.push(reason(e));
      // Only the first pass looks at every document: one that was not in the queue would never be sent.
      await d.dirty.mark(id);
    });
  }
  return changed;
}

/** What changed about one document. "later": its PDF is still being written, it goes with the pass after that. */
async function pushOne(d: BridgeDeps, id: string, now: Date): Promise<"changed" | "same" | "later"> {
  const doc = await d.repo.getDocument(id);
  const rec = await d.store.get(id);
  // In the trash, or already deleted for good: the copy in the cloud goes to the trash there.
  if (!doc || doc.trashedAt) {
    if (rec && !rec.trashedAt) await d.store.put({ ...rec, trashedAt: doc?.trashedAt ? toIso(doc.trashedAt) : now.toISOString(), trashOrigin: "local", updatedAt: now.toISOString() });
    if (!doc) await d.store.dropArrival(id);
    return rec && !rec.trashedAt ? "changed" : "same";
  }
  if (doc.fileStatus !== "ready") {
    // Making it may have failed (no room, no memory): without another try it would wait for the next start of the app.
    d.onUnfinished?.(id);
    return "later";
  }
  const path = pdfPathOf(doc);
  // Nothing to send. Once the file is made again, the document is back in the queue.
  if (!(await d.files.exists(path))) return "same";
  const contentHash = d.hashFile ? await d.hashFile(path) : await d.hash(await d.files.read(path));
  if (!rec) {
    await d.store.put({
      documentId: id,
      path,
      contentHash,
      versionNumber: doc.versionNumber,
      syncState: "local",
      updatedAt: now.toISOString(),
      dirty: true,
    });
    return "changed";
  }
  const next: LocalDocRecord = { ...rec };
  let touched = false;
  if (next.trashedAt) {
    delete next.trashedAt;
    delete next.trashOrigin;
    touched = true;
  }
  if (next.path !== path) {
    next.path = path;
    touched = true;
  }
  // A newer file from the cloud waits for a document that was only moved or renamed here: it still comes in.
  const replaces = await d.store.aboutToReplace(id);
  if (next.contentHash !== contentHash && replaces !== contentHash) {
    next.contentHash = contentHash;
    next.versionNumber = Math.max(next.versionNumber + 1, doc.versionNumber);
    next.dirty = true;
    if (next.syncState !== "conflict") next.syncState = "local";
    if (replaces !== null) {
      // Changed on both sides. Without a common base the engine looks at the other version again and keeps both.
      for (const known of ["baseHash", "etag", "remoteHash"] as const) delete next[known];
      await d.store.dropArrival(id);
    }
    touched = true;
  }
  if (!touched) return "same";
  next.updatedAt = now.toISOString();
  await d.store.put(next);
  return "changed";
}

// ---------------------------------------------------------------------------------------------
// Records → library
// ---------------------------------------------------------------------------------------------

export interface PullDeps extends BridgeDeps {
  /** What the app wrote into the PDF; null for files of others. Throws when it can't be told just now. */
  readMeta: (pdf: Uint8Array) => Promise<DocumentMeta | null>;
  region: DocumentMeta["region"];
  deviceName: string;
  /** Do the files at these two places show the same pages? Then only the title, the tags or the like were changed. */
  samePages?: (path: string, other: string) => Promise<boolean>;
  /**
   * The document's PDF is new here or was replaced: its pages are those of this file now (`DocService.newPdf`).
   * `sameAs`: the version that had the very same pages. Runs under the document's lock.
   */
  onReplaced?: (documentId: string, sameAs: number | null) => Promise<void>;
}

const stem = (fileName: string) => fileName.replace(/\.pdf$/i, "");

/** The entry of a document whose file came in: new here (`prev` null), or in the place of `own`, the one it had. */
async function entryOf(d: PullDeps, rec: LocalDocRecord, path: string, pdf: Uint8Array, prev: DocumentRecord | null, own: string | null, now: Date): Promise<DocumentRecord> {
  // Without them a document that is new here would lose its type and tags for good: it waits for the next pass.
  const embedded = await d.readMeta(pdf).catch((e) => {
    if (!prev) throw e;
    return null;
  });
  const fileName = baseName(path);
  let title = prev ? titleAt(prev, fileName) : (embedded?.title ?? stem(fileName));
  if (own && embedded && embedded.title !== title) {
    // Renamed by the app on another device. A file that only kept the title it had says nothing.
    const before = await d.files.read(own).then(d.readMeta).catch(() => null);
    if (before?.title !== embedded.title) title = embedded.title;
  }
  // A conflict copy carries the original's title; its file name tells them apart.
  if (rec.conflictOf) title = stem(fileName);
  const known: DocumentMeta =
    embedded ??
    prev?.meta ??
    basicMeta({ title, type: "other", region: d.region, source: "import", device: d.deviceName, pages: 0, now });
  // An index ahead of the stored pages tells that the file is a new one (`PageStore.load`). Pages whose PDF was
  // never finished may be one ahead of the index themselves.
  const versionNumber = prev ? Math.max(rec.versionNumber, prev.versionNumber + (prev.fileStatus === "ready" ? 1 : 2)) : rec.versionNumber;
  // The other device counts for itself: here the version has the number the history knows it by.
  const { meta, ...place } = await placeAt(d, path, { ...known, id: rec.documentId, title, version: { ...known.version, number: versionNumber } }, now);
  return {
    id: rec.documentId,
    title,
    ...place,
    type: meta.type,
    mode: prev?.mode ?? null,
    documentDate: meta.documentDate ?? null,
    capturedAt: meta.capturedAt,
    updatedAt: isoDateTimeLocal(now),
    pages: meta.pages,
    tags: meta.tags,
    needsReview: prev?.needsReview ?? false,
    versionNumber,
    sizeBytes: pdf.length,
    fileStatus: "ready",
    syncState: rec.syncState,
    trashedAt: null,
    meta,
    text: prev?.text ?? "",
  };
}

/** The same document in another place: the same version, and its pages stay editable. */
async function entryAt(d: PullDeps, rec: LocalDocRecord, path: string, doc: DocumentRecord, now: Date): Promise<DocumentRecord> {
  const title = titleAt(doc, baseName(path));
  return { ...doc, title, ...(await placeAt(d, path, { ...doc.meta, title }, now)), updatedAt: isoDateTimeLocal(now), syncState: rec.syncState, trashedAt: null };
}

/** Renamed in the drive: a title that was the file name goes with it. */
const titleAt = (doc: DocumentRecord, fileName: string) => (doc.title === stem(doc.fileName) ? stem(fileName) : doc.title);

/** What a place says about the document in it: what lies in a sensitive folder is sensitive. */
async function placeAt(d: PullDeps, path: string, was: DocumentMeta, now: Date) {
  const folderPath = parentPath(path);
  const folder = await ensureFolderPath(d.repo, d.files, folderPath, now);
  const sensitivity = folder?.sensitive ? ("sensitive" as const) : was.sensitivity;
  return { fileName: baseName(path), folderId: folder?.id ?? "", folderPath, sensitivity, meta: { ...was, folder: folderPath, sensitivity } };
}

/** How often a running pass shows what came in. */
const FILL_EVERY_MS = 2500;

export interface PassOptions {
  adoptAll?: boolean;
  onProgress?: (p: SyncProgress) => void;
  onSent?: (documentId: string) => void;
  /** Documents came in; more may follow. */
  onArrived?: () => void;
  /** Deleted in the cloud: they are in the trash here now. */
  onTrashed?: (documentIds: string[]) => void;
  fillEveryMs?: number;
}

/**
 * One pass: what changed here goes to the cloud, and what changed there into the library. Files that come in are
 * shown while the pass goes on, so that a new phone fills up file by file.
 */
export async function syncPass(d: PullDeps, engine: Pick<SyncEngine, "on" | "syncOnce">, opts: PassOptions = {}): Promise<SyncReport> {
  const every = opts.fillEveryMs ?? FILL_EVERY_MS;
  const errors: string[] = [];
  d.store.owed.clear();
  await pushLibraryChanges(d, { ...(opts.adoptAll ? { adoptAll: true } : {}), errors });
  let filling: Promise<void> = Promise.resolve();
  let filledAt = Date.now();
  const off = engine.on((e) => {
    if (e.type === "uploaded" && e.documentId) opts.onSent?.(e.documentId);
    if ((e.type !== "downloaded" && e.type !== "imported") || Date.now() - filledAt < every) return;
    filledAt = Date.now();
    filling = filling
      .then(() => pullIntoLibrary(d, { arrivedOnly: true }))
      .then((ids) => void (ids.length && opts.onArrived?.()))
      .catch(() => undefined); // looked at again after the pass
  });
  let report: SyncReport;
  try {
    report = await engine.syncOnce({ onProgress: opts.onProgress });
  } finally {
    off();
    await filling;
  }
  report.errors.push(...errors);
  const trashed: string[] = [];
  await pullIntoLibrary(d, { trashed, errors: report.errors });
  if (trashed.length > 0) opts.onTrashed?.(trashed);
  return report;
}

/**
 * Bring the library in line with the records. Returns the ids that changed. `arrivedOnly`: the pass is still
 * running, only documents a file came in for are looked at. `trashed` collects those that were deleted in the
 * cloud, `errors` what went wrong: the others go on, and this one is tried again by the next pass.
 */
export async function pullIntoLibrary(d: PullDeps, opts: { arrivedOnly?: boolean; trashed?: string[]; errors?: string[] } = {}): Promise<string[]> {
  const now = (d.now ?? (() => new Date()))();
  const arrivals = await d.store.arrivals();
  if (opts.arrivedOnly && arrivals.size === 0) return [];
  const places = new Map((await d.repo.listPlaces()).map((p) => [p.id, p]));
  const records = opts.arrivedOnly ? (await Promise.all([...arrivals].map((id) => d.store.get(id)))).filter((r) => r !== null) : await d.store.all();
  // Changed here since the pass began: the next one brings both together.
  const busy = new Set(await d.dirty.list());
  const changed: string[] = [];
  let open: LocalDocRecord[] = [];
  for (const rec of records) {
    const id = rec.documentId;
    const place = places.get(id);
    if (busy.has(id)) continue;
    if (rec.trashedAt) {
      // A file that came in before it was deleted: nobody takes it over any more.
      if (arrivals.has(id)) await d.store.dropArrival(id);
      if (rec.trashOrigin !== "remote" || !place || place.trashed) continue;
      await moveToTrash(id, { repo: d.repo, files: d.files, now: () => now });
      changed.push(id);
      opts.trashed?.push(id);
    } else if (arrivals.has(id) || (place && (place.trashed || place.path !== joinPath(rec.path)))) {
      open.push(rec);
    } else if (place && place.fileStatus === "ready" && place.syncState !== rec.syncState) {
      await d.repo.setSyncState(id, rec.syncState);
      changed.push(id);
    }
  }
  if (!opts.arrivedOnly) {
    // The app was stopped before the record of this file was written: the pass has read it again, or it is gone from
    // the drive since then, and then no copy of it stays here either.
    const known = new Set(records.map((r) => r.documentId));
    for (const id of arrivals) if (!known.has(id)) await d.store.dropArrival(id).catch(() => undefined);
  }
  const locks = locksOf(d.files);
  // Names that are handed on ("1.pdf" is "2.pdf" now, and "2.pdf" is "3.pdf"): who has to wait gets another turn.
  // When nobody moves any more, the place is really taken.
  for (let stuck = false; open.length > 0; ) {
    const waiting: LocalDocRecord[] = [];
    for (const rec of open) {
      const id = rec.documentId;
      const failed = (e: unknown) => void opts.errors?.push(`${rec.path}: ${reason(e)}`);
      // Under the document's lock: an edit must not come between reading and writing its entry, nor between the new
      // file and its pages. And nobody else gets a name.
      const under = async () => {
        const how = await follow(d, rec, now, stuck);
        if (how?.done === "file")
          await Promise.resolve(d.onReplaced?.(id, how.sameAs))
            .then(() => settled(d.files, id))
            .catch(failed);
        return how?.done;
      };
      const done = await locks.run(NAMES, () => locks.run(id, under)).catch(failed);
      if (done === "wait") waiting.push(rec);
      else if (done) changed.push(id);
      if (done === "unfinished") d.onUnfinished?.(id);
    }
    if (opts.arrivedOnly && waiting.length === open.length) break;
    stuck = waiting.length === open.length;
    open = waiting;
  }
  return changed;
}

/** Another document or a file of another program is at this place now. */
async function isOccupied(d: PullDeps, path: string, documentId: string): Promise<boolean> {
  const holder = await d.repo.documentAt(path);
  return holder ? holder !== documentId : d.files.exists(path);
}

/**
 * "file": the document has another PDF now, maybe with the pages one of its versions had; "entry": only its place
 * changed; "unfinished": it is back, and its PDF has to be made; "wait": something else has its place.
 */
type Followed = { done: "file"; sameAs: number | null } | { done: "entry" | "unfinished" | "wait" };

/** Makes the library's document what its record says. */
async function follow(d: PullDeps, rec: LocalDocRecord, now: Date, stuck: boolean): Promise<Followed | null> {
  const id = rec.documentId;
  if ((await d.dirty.list()).includes(id)) return null; // changed here in this moment
  const doc = await d.repo.getDocument(id);
  const arrival = arrivalOf(id);
  const arrived = await d.files.exists(arrival);
  if (!doc && !arrived) return null;
  const unfinished = doc !== null && doc.fileStatus !== "ready";
  if (unfinished && !doc.trashedAt) return null; // its PDF is being made, and then it is sent

  const own = doc && (doc.trashedAt ? await inTrash(d.files, doc) : pdfPathOf(doc));
  const wanted = joinPath(rec.path);
  // A drive takes longer names than the phone does. Without this the document would never come in.
  let path = joinPath(parentPath(wanted), uniqueName(baseName(wanted), []));
  let there = own !== null && own.toLowerCase() === path.toLowerCase();
  if (!there && (await isOccupied(d, path, id))) {
    // Moved already, and the app was stopped before the library knew.
    there = own !== null && !(await d.files.exists(own)) && (await d.repo.documentAt(path)) === null;
    if (!there && !stuck) return { done: "wait" };
    if (!there) path = joinPath(parentPath(path), uniqueName(baseName(path), await takenNames(d, parentPath(path))));
  }

  let sameAs: number | null = null;
  if (arrived) {
    // Before the new file takes the place of the old one.
    if (doc && own && !unfinished && (await d.samePages?.(own, arrival).catch(() => false))) sameAs = doc.versionNumber;
    const pdf = await d.files.read(arrival);
    const made = await entryOf(d, rec, path, pdf, doc, own, now).catch(() => null);
    if (!made) return null;
    // Its days as they are now, with what was changed about them on the other device.
    const entry = { ...made, meta: { ...made.meta, reminders: remindersFor(made.meta, now) } };
    await takeIn(d.repo, d.files, arrival, doc, entry);
    await d.repo.replaceReminders(id, toReminderRecords(entry.meta, { now, title: () => entry.title }));
    await d.store.dropArrival(id);
  } else if (doc && own && own !== path) {
    const entry = await entryAt(d, rec, path, doc, now);
    await relocate(d.files, id, own, path, () => d.repo.upsertDocument(entry));
    if (doc.trashedAt) {
      await leaveTrash(d.files, id);
      // Of a deleted document only that was told, and not what was changed in it before.
      await d.dirty.mark(id);
    }
  } else return null;
  // It could not have the place it has in the cloud: the cloud follows.
  if (path !== wanted) await d.dirty.mark(id);
  return arrived ? { done: "file", sameAs } : { done: unfinished ? "unfinished" : "entry" };
}

/** What is remembered about the target after a pass. "Last synced" is only one that got there, not one without a network. */
export function afterPass<T extends { lastSyncAt: string | null; adopted: boolean }>(target: T, report: Pick<SyncReport, "state">, now: Date): T {
  const arrived = report.state === "synced" || report.state === "conflict";
  return { ...target, adopted: true, lastSyncAt: arrived ? now.toISOString() : target.lastSyncAt };
}

/** Count records per sync state (trash excluded). */
export function summarizeStates(records: readonly LocalDocRecord[]): Record<SyncState, number> {
  const out: Record<SyncState, number> = { local: 0, syncing: 0, synced: 0, offline: 0, conflict: 0, failed: 0 };
  for (const r of records) if (!r.trashedAt) out[r.syncState]++;
  return out;
}

/** What the sync store asks the library. */
export function libraryView(repo: LibraryRepository, files: FileStore): LibraryView {
  return {
    fileOf: async (documentId) => {
      const doc = await repo.getDocument(documentId);
      if (!doc) return null;
      const live = pdfPathOf(doc);
      if (!doc.trashedAt && (await files.exists(live))) return live;
      const trashed = trashFilePath(doc);
      return (await files.exists(trashed)) ? trashed : null;
    },
    documentAt: (path) => repo.documentAt(path),
  };
}
