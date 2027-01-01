/**
 * `LocalStore` for @freedomscan/sync over the app's SQLite index (expo-sqlite on device,
 * node:sqlite in tests) and the library files.
 *
 * - Records are stored LOSSLESSLY as a JSON column (the engine's bookkeeping fields —
 *   remotePath, remoteHash, baseHash, pendingOp, trashOrigin, … — are what make retries crash-safe).
 * - Where a document's file lies is the library's business. What the engine brings in waits in
 *   `.freedomscan/tmp/incoming/<id>.pdf` until `pullIntoLibrary` takes it over, also when the app was
 *   stopped in between: a file that waits is a file the library has not seen.
 * - One store per storage target: records and the cursor are keyed by target id.
 */
import { SYSTEM_SUBDIRS } from "@freedomscan/schema";
import type { LocalDocRecord, LocalStore } from "@freedomscan/sync";
import type { FileStore } from "../library/files.ts";
import type { SqlDb } from "../library/sqlite.ts";
import { locksOf } from "../library/work-queue.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sync_records (
  target TEXT NOT NULL,
  document_id TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (target, document_id)
);
CREATE TABLE IF NOT EXISTS sync_cursors (
  target TEXT PRIMARY KEY,
  cursor TEXT
);
CREATE TABLE IF NOT EXISTS sync_unread (
  target TEXT PRIMARY KEY,
  json TEXT NOT NULL
);`;

const ARRIVALS = `${SYSTEM_SUBDIRS.tmp}/incoming`;
/** Where a file waits that came in for this document. */
export const arrivalOf = (documentId: string) => `${ARRIVALS}/${documentId}.pdf`;
/** The hash of the file here that the one that waits is going to replace. */
const replacedBy = (documentId: string) => `${ARRIVALS}/${documentId}.was`;

/** What the store asks the library. */
export interface LibraryView {
  /** The document's file, also when it is in the trash. */
  fileOf(documentId: string): Promise<string | null>;
  /** The document that has this place, also while its PDF is still being made. */
  documentAt(path: string): Promise<string | null>;
}

export async function initSyncTables(db: SqlDb): Promise<void> {
  await db.execAsync(SCHEMA);
}

export class SqlSyncStore implements LocalStore {
  private readonly db: SqlDb;
  private readonly files: FileStore;
  readonly target: string;
  private readonly library: LibraryView;
  /**
   * Papers this place knows less about than the phone (`known-again.ts`). They wait to be sent, whatever the pass that
   * found them notes about them; the next one sends them.
   */
  readonly owed = new Set<string>();

  constructor(db: SqlDb, files: FileStore, target: string, library: LibraryView) {
    this.db = db;
    this.files = files;
    this.target = target;
    this.library = library;
  }

  async init(): Promise<this> {
    await initSyncTables(this.db);
    // What was still being written when the app was stopped: nobody asks for it any more.
    const waiting = await this.files.list(ARRIVALS);
    for (const { name } of waiting) {
      const whole = name.endsWith(".pdf") || (name.endsWith(".was") && waiting.some((e) => e.name === name.replace(/was$/, "pdf")));
      if (!whole) await this.files.remove(`${ARRIVALS}/${name}`).catch(() => undefined);
    }
    return this;
  }

  async all(): Promise<LocalDocRecord[]> {
    const rows = await this.db.getAllAsync<{ json: string }>("SELECT json FROM sync_records WHERE target = ?", [this.target]);
    return rows.map((r) => JSON.parse(r.json) as LocalDocRecord);
  }

  async get(documentId: string): Promise<LocalDocRecord | null> {
    const row = await this.db.getFirstAsync<{ json: string }>("SELECT json FROM sync_records WHERE target = ? AND document_id = ?", [
      this.target,
      documentId,
    ]);
    return row ? (JSON.parse(row.json) as LocalDocRecord) : null;
  }

  /** Which documents these files over there are. A copy made in a conflict, or one that came in from there, has another id here. */
  async localIds(remoteIds: readonly string[]): Promise<Map<string, string>> {
    const rows = remoteIds.length === 0 ? [] : await this.db.getAllAsync<{ local: string; remote: string }>(
      `SELECT document_id AS local, json_extract(json, '$.remoteId') AS remote FROM sync_records WHERE target = ? AND json_extract(json, '$.remoteId') IN (${remoteIds.map(() => "?").join(", ")})`,
      [this.target, ...remoteIds],
    );
    return new Map(rows.map((r) => [r.remote, r.local]));
  }

  async put(rec: LocalDocRecord): Promise<void> {
    const owes = this.owed.has(rec.documentId) && rec.remoteId !== undefined;
    // JSON drops `undefined` fields exactly like the reference MemoryLocalStore (cloneRecord).
    await this.db.runAsync("INSERT OR REPLACE INTO sync_records (target, document_id, json) VALUES (?, ?, ?)", [
      this.target,
      rec.documentId,
      JSON.stringify(owes ? { ...rec, dirty: true } : rec),
    ]);
  }

  /** The record only: the library empties its trash itself, and another document may have the old path by now. */
  async delete(documentId: string): Promise<void> {
    await this.dropArrival(documentId);
    await this.db.runAsync("DELETE FROM sync_records WHERE target = ? AND document_id = ?", [this.target, documentId]);
  }

  /** Under the document's lock: a file that is just moved or replaced is not missing. */
  readFile(documentId: string): Promise<Uint8Array | null> {
    return locksOf(this.files).run(documentId, async () => {
      for (const path of [arrivalOf(documentId), await this.library.fileOf(documentId)]) {
        if (path && (await this.files.exists(path))) return this.files.read(path);
      }
      return null;
    });
  }

  async writeFile(documentId: string, bytes: Uint8Array): Promise<void> {
    const path = arrivalOf(documentId);
    if (!(await this.files.exists(path))) await this.files.write(replacedBy(documentId), (await this.get(documentId))?.contentHash ?? "");
    await this.files.write(path, bytes);
  }

  async taken(path: string, documentId?: string): Promise<boolean> {
    const holder = await this.library.documentAt(path);
    // The engine knows where a document with a record belongs; the library may just not have moved it yet.
    return holder ? holder !== documentId && (await this.get(holder)) === null : this.files.exists(path);
  }

  /** The documents a file came in for that the library has not taken over yet. */
  async arrivals(): Promise<Set<string>> {
    return new Set((await this.files.list(ARRIVALS)).filter((f) => f.name.endsWith(".pdf")).map((f) => f.name.slice(0, -4)));
  }

  /** The hash of the file here that a newer one is going to replace; null when none waits. */
  async aboutToReplace(documentId: string): Promise<string | null> {
    if (!(await this.files.exists(arrivalOf(documentId)))) return null;
    return this.files.readText(replacedBy(documentId)).catch(() => "");
  }

  async dropArrival(documentId: string): Promise<void> {
    await this.files.remove(arrivalOf(documentId));
    await this.files.remove(replacedBy(documentId));
  }

  async getCursor(): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ cursor: string | null }>("SELECT cursor FROM sync_cursors WHERE target = ?", [this.target]);
    return row?.cursor ?? null;
  }

  async setCursor(cursor: string | null): Promise<void> {
    await this.db.runAsync("INSERT OR REPLACE INTO sync_cursors (target, cursor) VALUES (?, ?)", [this.target, cursor]);
  }

  /** What `server/reading.ts` notes about the papers over there that wait for a reader. */
  async getUnread(): Promise<string | null> {
    return (await this.db.getFirstAsync<{ json: string }>("SELECT json FROM sync_unread WHERE target = ?", [this.target]))?.json ?? null;
  }

  async setUnread(json: string): Promise<void> {
    await this.db.runAsync("INSERT OR REPLACE INTO sync_unread (target, json) VALUES (?, ?)", [this.target, json]);
  }

  /**
   * Left, perhaps to come back (`come-back.ts`): only what had been the same on both sides stays. A file that came in and
   * was not taken over is no part of that; its document would look as if it had been changed here.
   */
  async rest(): Promise<void> {
    for (const id of await this.arrivals()) await this.delete(id);
    for (const table of ["sync_cursors", "sync_unread"]) await this.db.runAsync(`DELETE FROM ${table} WHERE target = ?`, [this.target]);
  }

  /** Forget everything synced with this target (the user disconnected it). The documents stay. */
  async clear(): Promise<void> {
    await this.files.remove(ARRIVALS);
    for (const table of ["sync_records", "sync_cursors", "sync_unread"]) await this.db.runAsync(`DELETE FROM ${table} WHERE target = ?`, [this.target]);
  }
}
