/**
 * SQLite LibraryRepository. On device the `SqlDb` is an expo-sqlite `SQLiteDatabase` (structurally
 * compatible); tests run the same code against Node's built-in `node:sqlite`.
 * The database file lives in `<library>/.freedomscan/index/` (§7.3) — a rebuildable cache.
 */
import { answerScore, bestAnswers, isTimely, resolveDocumentType, searchFold, searchVariants, type Answer, type Sentence } from "@freedomscan/core";
import type { DefaultFolderKey, DocumentMeta, LeadTime, ReminderKind, Sensitivity, SyncState } from "@freedomscan/schema";
import { dayOf } from "../time.ts";
import { baseName, joinPath, parentPath } from "./files.ts";
import type {
  DocumentPlace,
  DocumentRecord,
  FileStatus,
  FolderRecord,
  LibraryRepository,
  ListedDocument,
  ListQuery,
  ReminderRecord,
  SearchQuery,
  SearchScope,
  SmartFolderRecord,
  TypeCount,
} from "./types.ts";

export type SqlValue = string | number | null;

/** The subset of expo-sqlite's async API we use. */
export interface SqlDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: SqlValue[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params: SqlValue[]): Promise<T | null>;
}

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  sensitive INTEGER NOT NULL DEFAULT 0,
  system_key TEXT,
  shared INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  folder_path TEXT NOT NULL,
  type TEXT NOT NULL,
  mode TEXT,
  document_date TEXT,
  captured_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  pages INTEGER NOT NULL,
  sensitivity TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  needs_review INTEGER NOT NULL DEFAULT 0,
  version_number INTEGER NOT NULL DEFAULT 1,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  file_status TEXT NOT NULL DEFAULT 'ready',
  sync_state TEXT NOT NULL DEFAULT 'local',
  trashed_at TEXT,
  meta TEXT NOT NULL,
  fields_json TEXT NOT NULL DEFAULT '[]',
  text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS documents_folder ON documents(folder_path);
CREATE INDEX IF NOT EXISTS documents_sort ON documents(document_date, captured_at);
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  document_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  field_key TEXT,
  due_date TEXT NOT NULL,
  lead_times TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  next_fire_at TEXT,
  notification_id TEXT
);
CREATE INDEX IF NOT EXISTS reminders_due ON reminders(due_date);
CREATE TABLE IF NOT EXISTS smart_folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  path: string;
  sensitive: number;
  system_key: string | null;
  shared: number;
  created_at: string;
}

interface DocumentRow {
  id: string;
  title: string;
  file_name: string;
  folder_id: string;
  folder_path: string;
  type: string;
  mode: string | null;
  document_date: string | null;
  captured_at: string;
  updated_at: string;
  pages: number;
  sensitivity: string;
  tags: string;
  needs_review: number;
  version_number: number;
  size_bytes: number;
  file_status: string;
  sync_state: string;
  trashed_at: string | null;
  meta: string;
  text: string;
}

interface ReminderRow {
  id: string;
  document_id: string | null;
  kind: string;
  title: string;
  field_key: string | null;
  due_date: string;
  lead_times: string;
  enabled: number;
  next_fire_at: string | null;
}

const toFolder = (r: FolderRow): FolderRecord => ({
  id: r.id,
  parentId: r.parent_id,
  name: r.name,
  path: r.path,
  sensitive: r.sensitive === 1,
  systemKey: (r.system_key as DefaultFolderKey | null) ?? null,
  shared: r.shared === 1,
  createdAt: r.created_at,
});

/** What lists read: not the text (a hundred pages of it for some documents) and not the copy of the fields. */
const LISTED =
  "id, title, file_name, folder_id, folder_path, type, mode, document_date, captured_at, updated_at, pages, sensitivity, tags, needs_review, version_number, size_bytes, file_status, sync_state, trashed_at, meta";

const toListed = (r: Omit<DocumentRow, "text">): ListedDocument => ({
  id: r.id,
  title: r.title,
  fileName: r.file_name,
  folderId: r.folder_id,
  folderPath: r.folder_path,
  type: r.type as DocumentRecord["type"],
  mode: r.mode,
  documentDate: r.document_date,
  capturedAt: r.captured_at,
  updatedAt: r.updated_at,
  pages: r.pages,
  sensitivity: r.sensitivity as Sensitivity,
  tags: JSON.parse(r.tags) as string[],
  needsReview: r.needs_review === 1,
  versionNumber: r.version_number,
  sizeBytes: r.size_bytes,
  fileStatus: r.file_status as FileStatus,
  syncState: r.sync_state as SyncState,
  trashedAt: r.trashed_at,
  meta: JSON.parse(r.meta) as DocumentMeta,
});
const toDocument = (r: DocumentRow): DocumentRecord => ({ ...toListed(r), text: r.text });

const toReminder = (r: ReminderRow): ReminderRecord => ({
  id: r.id,
  documentId: r.document_id,
  kind: r.kind as ReminderKind,
  title: r.title,
  fieldKey: r.field_key,
  dueDate: r.due_date,
  leadTimes: JSON.parse(r.lead_times) as LeadTime[],
  enabled: r.enabled === 1,
  nextFireAt: r.next_fire_at,
});

/** A string as an SQL literal, for statements that run as one batch (those take no parameters). */
const quote = (s: string): string => `'${s.replace(/\u0000/g, "").replace(/'/g, "''")}'`;

/**
 * GLOB pattern that finds `term` however it is written: every character stands for all that mean the same to the
 * search (both Chinese scripts, upper and lower case, accents, full width). `start`: only where a word begins,
 * "rent" not in "current"; the text needs something in front of it then.
 */
export function globPattern(term: string, start = false): string {
  const one = (c: string): string => {
    const all = searchVariants(c);
    if (all.length === c.length && !"*?[".includes(c)) return c;
    // Inside brackets "]" has to come first, "-" last, and "^" not first.
    const rest = [...all].filter((x) => !"]-^".includes(x)).join("");
    const caret = all.includes("^") ? "^" : "";
    return `[${all.includes("]") ? "]" : ""}${rest}${caret}${all.includes("-") ? "-" : ""}]`;
  };
  const letters = [...searchFold(term)];
  return `*${start && /^[0-9a-z\u00c0-\u052f]/.test(letters[0] ?? "") ? "[^0-9A-Za-z\u00c0-\u052f]" : ""}${letters.map(one).join("")}*`;
}

/** Words of a question that are looked for: each costs a look at every text. */
const MAX_WORDS = 24;
/** Only the values of the details: their names ("total", "value") stand in every document. */
const inTags = (glob: string) => `EXISTS (SELECT 1 FROM json_each(documents.tags) x WHERE ${glob.replace("$", "x.value")})`;
const inValues = (glob: string) => `EXISTS (SELECT 1 FROM json_each(documents.fields_json) x WHERE ${glob.replace("$", "json_extract(x.value, '$.value')")})`;

/** What a search is limited to, as SQL. */
function scopeOf(q: SearchScope): { where: string[]; params: SqlValue[] } {
  const where = ["trashed_at IS NULL"];
  const params: SqlValue[] = [];
  for (const word of q.without ?? []) {
    const on = onDocument(word);
    if (!on) continue;
    where.push(`NOT ${on.sql}`);
    params.push(...on.params);
  }
  if (q.types && q.types.length > 0) {
    where.push(`type IN (${q.types.map(() => "?").join(", ")})`);
    params.push(...q.types);
  }
  if (q.folderPrefix) {
    where.push("(folder_path = ? OR substr(folder_path, 1, length(?) + 1) = ? || '/')");
    params.push(q.folderPrefix, q.folderPrefix, q.folderPrefix);
  }
  return { where, params };
}

/** That a word is on a document, or names its kind. */
function onDocument(word: string): { sql: string; params: SqlValue[] } | null {
  const term = word.trim();
  if (!term) return null;
  const p = globPattern(term);
  const type = resolveDocumentType(term);
  return {
    sql: `(${type ? "type = ? OR " : ""}title GLOB ? OR text GLOB ? OR ${inTags("$ GLOB ?")} OR ${inValues("$ GLOB ?")})`,
    params: [...(type ? [type] : []), p, p, p, p],
  };
}

const ORDER: Record<NonNullable<ListQuery["sort"]>, string> = {
  document_date: "COALESCE(document_date, substr(captured_at, 1, 10)) DESC, captured_at DESC, id DESC",
  captured_at: "captured_at DESC, id DESC",
  title: "title COLLATE NOCASE ASC, id ASC",
};

export class SqliteLibraryRepository implements LibraryRepository {
  constructor(private readonly db: SqlDb) {}

  async init(): Promise<void> {
    await this.db.execAsync("PRAGMA journal_mode = WAL;");
    await this.db.execAsync(SCHEMA);
    // Only when it is new: with a full disk the start must not fail over a write that changes nothing.
    const at = await this.db.getFirstAsync<{ user_version: number }>("PRAGMA user_version", []);
    if (at?.user_version !== SCHEMA_VERSION) await this.db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }

  // --- folders ---------------------------------------------------------------
  async listFolders(): Promise<FolderRecord[]> {
    return (await this.db.getAllAsync<FolderRow>("SELECT * FROM folders ORDER BY path", [])).map(toFolder);
  }
  async getFolder(id: string): Promise<FolderRecord | null> {
    const r = await this.db.getFirstAsync<FolderRow>("SELECT * FROM folders WHERE id = ?", [id]);
    return r ? toFolder(r) : null;
  }
  async findFolderByPath(path: string): Promise<FolderRecord | null> {
    const r = await this.db.getFirstAsync<FolderRow>("SELECT * FROM folders WHERE path = ?", [path]);
    return r ? toFolder(r) : null;
  }
  async findFolderByKey(key: DefaultFolderKey): Promise<FolderRecord | null> {
    const r = await this.db.getFirstAsync<FolderRow>("SELECT * FROM folders WHERE system_key = ? ORDER BY created_at LIMIT 1", [key]);
    return r ? toFolder(r) : null;
  }
  async insertFolder(f: FolderRecord): Promise<void> {
    await this.db.runAsync(
      "INSERT INTO folders (id, parent_id, name, path, sensitive, system_key, shared, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [f.id, f.parentId, f.name, f.path, f.sensitive ? 1 : 0, f.systemKey, f.shared ? 1 : 0, f.createdAt],
    );
  }

  async renameFolder(id: string, name: string, path: string): Promise<string[]> {
    const folder = await this.getFolder(id);
    if (!folder) return [];
    const from = quote(folder.path);
    const to = quote(path);
    // SQLite counts characters, JavaScript UTF-16 units: let SQLite measure.
    const inside = (col: string) => `(${col} = ${from} OR substr(${col}, 1, length(${from}) + 1) = ${from} || '/')`;
    const moved = (col: string) => `${to} || substr(${col}, length(${from}) + 1)`;
    const docs = await this.db.getAllAsync<{ id: string }>(`SELECT id FROM documents WHERE ${inside("folder_path")}`, []);
    // One call, so that no other query of this connection gets into the transaction.
    try {
      await this.db.execAsync(
        `BEGIN;
         UPDATE documents SET meta = json_set(meta, '$.folder', ${moved("folder_path")}), folder_path = ${moved("folder_path")} WHERE ${inside("folder_path")};
         UPDATE folders SET path = ${moved("path")} WHERE ${inside("path")};
         UPDATE folders SET name = ${quote(name)} WHERE id = ${quote(id)};
         COMMIT;`,
      );
    } catch (e) {
      await this.db.execAsync("ROLLBACK").catch(() => undefined);
      throw e;
    }
    return docs.map((d) => d.id);
  }
  async deleteFolder(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM folders WHERE id = ?", [id]);
  }

  // --- documents ---------------------------------------------------------------
  async upsertDocument(d: DocumentRecord): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO documents (id, title, file_name, folder_id, folder_path, type, mode, document_date, captured_at,
         updated_at, pages, sensitivity, tags, needs_review, version_number, size_bytes, file_status, sync_state,
         trashed_at, meta, fields_json, text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, file_name = excluded.file_name,
         folder_id = excluded.folder_id, folder_path = excluded.folder_path, type = excluded.type,
         mode = excluded.mode, document_date = excluded.document_date, captured_at = excluded.captured_at,
         updated_at = excluded.updated_at, pages = excluded.pages, sensitivity = excluded.sensitivity,
         tags = excluded.tags, needs_review = excluded.needs_review, version_number = excluded.version_number,
         size_bytes = excluded.size_bytes, file_status = excluded.file_status, sync_state = excluded.sync_state,
         trashed_at = excluded.trashed_at, meta = excluded.meta, fields_json = excluded.fields_json, text = excluded.text`,
      [
        d.id,
        d.title,
        d.fileName,
        d.folderId,
        d.folderPath,
        d.type,
        d.mode,
        d.documentDate,
        d.capturedAt,
        d.updatedAt,
        d.pages,
        d.sensitivity,
        JSON.stringify(d.tags),
        d.needsReview ? 1 : 0,
        d.versionNumber,
        d.sizeBytes,
        d.fileStatus,
        d.syncState,
        d.trashedAt,
        JSON.stringify(d.meta),
        JSON.stringify(d.meta.fields),
        d.text,
      ],
    );
  }
  async getDocument(id: string): Promise<DocumentRecord | null> {
    const r = await this.db.getFirstAsync<DocumentRow>("SELECT * FROM documents WHERE id = ?", [id]);
    return r ? toDocument(r) : null;
  }
  async listDocuments(q: ListQuery = {}): Promise<ListedDocument[]> {
    const where: string[] = [q.trashed ? "trashed_at IS NOT NULL" : "trashed_at IS NULL"];
    const params: SqlValue[] = [];
    if (q.folderPath !== undefined) {
      if (q.includeSubfolders) {
        where.push("(folder_path = ? OR substr(folder_path, 1, length(?) + 1) = ? || '/')");
        params.push(q.folderPath, q.folderPath, q.folderPath);
      } else {
        where.push("folder_path = ?");
        params.push(q.folderPath);
      }
    }
    if (q.needsReview !== undefined) {
      where.push("needs_review = ?");
      params.push(q.needsReview ? 1 : 0);
    }
    if (q.type !== undefined) {
      where.push("type = ?");
      params.push(q.type);
    }
    if (q.notType !== undefined) {
      where.push("type <> ?");
      params.push(q.notType);
    }
    if (q.tag !== undefined) {
      where.push("EXISTS (SELECT 1 FROM json_each(documents.tags) WHERE json_each.value = ?)");
      params.push(q.tag);
    }
    if (q.fileStatus !== undefined) {
      where.push("file_status = ?");
      params.push(q.fileStatus);
    }
    params.push(q.limit ?? -1);
    const rows = await this.db.getAllAsync<Omit<DocumentRow, "text">>(
      `SELECT ${LISTED} FROM documents WHERE ${where.join(" AND ")} ORDER BY ${ORDER[q.sort ?? "document_date"]} LIMIT ?`,
      params,
    );
    return rows.map(toListed);
  }
  async searchDocuments(q: SearchQuery): Promise<DocumentRecord[]> {
    const { where, params } = scopeOf(q);
    for (const word of q.terms) {
      const on = onDocument(word);
      if (!on) continue;
      where.push(on.sql);
      params.push(...on.params);
    }
    const found = `FROM documents WHERE ${where.join(" AND ")} ORDER BY ${ORDER.document_date}`;
    if (!q.only) return (await this.db.getAllAsync<DocumentRow>(`SELECT * ${found} LIMIT ?`, [...params, q.limit ?? 50])).map(toDocument);
    const listed = (await this.db.getAllAsync<Omit<DocumentRow, "text">>(`SELECT ${LISTED} ${found}`, params)).map(toListed);
    return this.whole(listed.filter(q.only).slice(0, q.limit ?? 50).map((d) => d.id));
  }
  async answerDocuments(s: Sentence, q: SearchScope = {}): Promise<Answer<DocumentRecord>[]> {
    const allowed = q.only ? new Set((await this.listDocuments()).filter(q.only).map((d) => d.id)) : null;
    const { where, params } = scopeOf(q);
    const words = s.words.slice(0, MAX_WORDS).map((w) => globPattern(w, true));
    // As in the browser and on a server, but whether a word is on the pages counts, not how often: a text is long, a library longer.
    const worth = words.map((_, i) => `, ((' ' || title) GLOB ?) * 6 + ((' ' || folder_path) GLOB ? OR ${inTags("(' ' || $) GLOB ?")} OR ${inValues("(' ' || $) GLOB ?")}) * 3 + ((' ' || text) GLOB ?) * 2 AS w${i}`);
    const rows = await this.db.getAllAsync<Record<string, SqlValue>>(
      `SELECT id, type, document_date, captured_at${worth.join("")} FROM documents WHERE ${where.join(" AND ")} ORDER BY ${ORDER.document_date}`,
      [...words.flatMap((p) => [p, p, p, p, p]), ...params],
    );
    const all = rows
      .filter((r) => !allowed || allowed.has(r.id as string))
      .map((r): Answer<string> => {
        const hits = words.map((_, i) => r[`w${i}`] as number);
        const matched = hits.filter((n) => n > 0).length;
        const typed = s.types.includes(r.type as DocumentRecord["type"]);
        return { doc: r.id as string, score: answerScore(hits.reduce((a, b) => a + b, 0), matched, typed), matched, typed, timely: isTimely(s, [r.document_date as string | null, dayOf(r.captured_at as string)]) };
      });
    const best = bestAnswers(s, all).slice(0, q.limit ?? 50);
    const docs = new Map((await this.whole(best.map((x) => x.doc))).map((d) => [d.id, d]));
    return best.flatMap((x) => (docs.has(x.doc) ? [{ ...x, doc: docs.get(x.doc)! }] : []));
  }
  /** These documents with their text, in this order. */
  private async whole(ids: readonly string[]): Promise<DocumentRecord[]> {
    if (ids.length === 0) return [];
    const rows = new Map((await this.db.getAllAsync<DocumentRow>(`SELECT * FROM documents WHERE id IN (${ids.map(() => "?").join(", ")})`, [...ids])).map((r) => [r.id, r]));
    return ids.flatMap((id) => (rows.has(id) ? [toDocument(rows.get(id)!)] : []));
  }
  async countDocuments(opts: { trashed?: boolean; needsReview?: boolean } = {}): Promise<number> {
    const review = opts.needsReview === undefined ? "" : ` AND needs_review = ${opts.needsReview ? 1 : 0}`;
    const r = await this.db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM documents WHERE ${opts.trashed ? "trashed_at IS NOT NULL" : "trashed_at IS NULL"}${review}`,
      [],
    );
    return r?.n ?? 0;
  }
  async countByType(): Promise<TypeCount[]> {
    return this.db.getAllAsync<TypeCount>("SELECT type, COUNT(*) AS count, SUM(size_bytes) AS bytes FROM documents WHERE trashed_at IS NULL GROUP BY type ORDER BY count DESC, type ASC", []);
  }
  async fileNamesInFolder(folderPath: string): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ file_name: string }>("SELECT file_name FROM documents WHERE folder_path = ?", [folderPath]);
    return rows.map((r) => r.file_name);
  }
  async listPlaces(): Promise<DocumentPlace[]> {
    const rows = await this.db.getAllAsync<Pick<DocumentRow, "id" | "folder_path" | "file_name" | "trashed_at" | "file_status" | "sync_state">>(
      "SELECT id, folder_path, file_name, trashed_at, file_status, sync_state FROM documents",
      [],
    );
    return rows.map((r) => ({ id: r.id, path: joinPath(r.folder_path, r.file_name), trashed: r.trashed_at !== null, fileStatus: r.file_status as FileStatus, syncState: r.sync_state as SyncState }));
  }
  async documentAt(path: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ id: string }>("SELECT id FROM documents WHERE folder_path = ? AND file_name = ? AND trashed_at IS NULL", [parentPath(path), baseName(path)]);
    return row?.id ?? null;
  }
  async trashDocument(id: string, at: string): Promise<void> {
    await this.db.runAsync("UPDATE documents SET trashed_at = ? WHERE id = ?", [at, id]);
  }
  async restoreDocument(id: string): Promise<void> {
    await this.db.runAsync("UPDATE documents SET trashed_at = NULL WHERE id = ?", [id]);
  }
  async setSyncState(id: string, state: SyncState): Promise<void> {
    await this.db.runAsync("UPDATE documents SET sync_state = ? WHERE id = ?", [state, id]);
  }
  async deleteDocument(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM reminders WHERE document_id = ?", [id]);
    await this.db.runAsync("DELETE FROM documents WHERE id = ?", [id]);
  }
  async listTags(): Promise<{ name: string; count: number }[]> {
    return this.db.getAllAsync<{ name: string; count: number }>(
      `SELECT json_each.value AS name, COUNT(*) AS count FROM documents, json_each(documents.tags)
       WHERE documents.trashed_at IS NULL GROUP BY json_each.value ORDER BY count DESC, name ASC`,
      [],
    );
  }

  // --- reminders -----------------------------------------------------------------
  async replaceReminders(documentId: string, reminders: ReminderRecord[]): Promise<void> {
    await this.db.runAsync("DELETE FROM reminders WHERE document_id = ?", [documentId]);
    for (const r of reminders) {
      await this.db.runAsync(
        `INSERT OR REPLACE INTO reminders (id, document_id, kind, title, field_key, due_date, lead_times, enabled,
           next_fire_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          r.id,
          documentId,
          r.kind,
          r.title,
          r.fieldKey,
          r.dueDate,
          JSON.stringify(r.leadTimes),
          r.enabled ? 1 : 0,
          r.nextFireAt,
        ],
      );
    }
  }
  async listReminders(opts: { fromDate?: string; toDate?: string; enabledOnly?: boolean } = {}): Promise<ReminderRecord[]> {
    const where = ["(d.trashed_at IS NULL)"];
    const params: SqlValue[] = [];
    if (opts.enabledOnly) where.push("r.enabled = 1");
    if (opts.fromDate) {
      where.push("r.due_date >= ?");
      params.push(opts.fromDate);
    }
    if (opts.toDate) {
      where.push("r.due_date <= ?");
      params.push(opts.toDate);
    }
    const rows = await this.db.getAllAsync<ReminderRow>(
      `SELECT r.* FROM reminders r LEFT JOIN documents d ON d.id = r.document_id
       WHERE ${where.join(" AND ")} ORDER BY r.due_date ASC, r.id ASC`,
      params,
    );
    return rows.map(toReminder);
  }

  // --- smart folders -------------------------------------------------------------
  async listSmartFolders(): Promise<SmartFolderRecord[]> {
    const rows = await this.db.getAllAsync<{ id: string; name: string; query: string; created_at: string }>(
      "SELECT * FROM smart_folders ORDER BY name COLLATE NOCASE ASC, id ASC",
      [],
    );
    return rows.map((r) => ({ id: r.id, name: r.name, query: r.query, createdAt: r.created_at }));
  }
  async saveSmartFolder(s: SmartFolderRecord): Promise<void> {
    await this.db.runAsync("INSERT OR REPLACE INTO smart_folders (id, name, query, created_at) VALUES (?, ?, ?, ?)", [
      s.id,
      s.name,
      s.query,
      s.createdAt,
    ]);
  }
  async deleteSmartFolder(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM smart_folders WHERE id = ?", [id]);
  }
}
