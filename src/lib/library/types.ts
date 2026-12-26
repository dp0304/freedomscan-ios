/**
 * Local library model (§7.1, §8.8, §8.9.2). Files are the truth: one PDF per document in
 * human-readable folders; this index (SQLite on device, in-memory in tests) is a cache that can be
 * rebuilt from the PDFs' embedded document.json.
 */
import type { Answer, Sentence } from "@freedomscan/core";
import type {
  DefaultFolderKey,
  DocumentMeta,
  DocumentType,
  LeadTime,
  ReminderKind,
  Sensitivity,
  SyncState,
} from "@freedomscan/schema";
import { dayOf } from "../time.ts";

export interface FolderRecord {
  id: string;
  parentId: string | null;
  /** Display + on-disk name (localized at creation, §7.3). */
  name: string;
  /** Path from the library root, "/" separated, e.g. "Finance/Receipts". */
  path: string;
  sensitive: boolean;
  systemKey: DefaultFolderKey | null;
  shared: boolean;
  createdAt: string;
}

/** `pending_pdf`: saved as page images + document.json while @freedomscan/pdf is unavailable. */
export type FileStatus = "ready" | "pending_pdf";

/** A document as lists know it: everything but its text, which can be long. */
export interface ListedDocument {
  id: string;
  title: string;
  /** File name inside the folder, with extension, e.g. "2026-03-14 Receipt Costco 83.20.pdf". */
  fileName: string;
  folderId: string;
  folderPath: string;
  type: DocumentType;
  mode: string | null;
  documentDate: string | null;
  capturedAt: string;
  updatedAt: string;
  pages: number;
  sensitivity: Sensitivity;
  tags: string[];
  needsReview: boolean;
  versionNumber: number;
  sizeBytes: number;
  fileStatus: FileStatus;
  syncState: SyncState;
  trashedAt: string | null;
  meta: DocumentMeta;
}

export interface DocumentRecord extends ListedDocument {
  /** OCR text of all pages (local full-text search). */
  text: string;
}

export interface ReminderRecord {
  id: string;
  documentId: string | null;
  kind: ReminderKind;
  title: string;
  fieldKey: string | null;
  dueDate: string;
  leadTimes: LeadTime[];
  enabled: boolean;
  /** Next notification time, or null when every lead time has passed / disabled. */
  nextFireAt: string | null;
}

export interface SmartFolderRecord {
  id: string;
  name: string;
  query: string;
  createdAt: string;
}

export interface TypeCount {
  type: DocumentType;
  count: number;
  bytes: number;
}

export type SortKey = "document_date" | "captured_at" | "title";

/** Where a document is and how it stands with the cloud: the sync compares all of them at every pass. */
export interface DocumentPlace {
  id: string;
  /** Library-relative path of its PDF; for one in the trash the place it had. */
  path: string;
  trashed: boolean;
  fileStatus: FileStatus;
  syncState: SyncState;
}

export interface ListQuery {
  folderPath?: string;
  includeSubfolders?: boolean;
  needsReview?: boolean;
  type?: DocumentType;
  /** Leaves this type out. */
  notType?: DocumentType;
  tag?: string;
  fileStatus?: FileStatus;
  /** Default false: trashed documents only show in Trash. */
  trashed?: boolean;
  sort?: SortKey;
  limit?: number;
}

export interface SearchScope {
  /** Words that are not on it. */
  without?: string[];
  types?: DocumentType[];
  folderPrefix?: string;
  /** What else it has to be. */
  only?: (doc: ListedDocument) => boolean;
  limit?: number;
}

export interface SearchQuery extends SearchScope {
  /** Words and phrases, all of them: in the title, the text, a tag or a value, or the name of its kind ("receipt"). */
  terms: string[];
}

export interface LibraryRepository {
  init(): Promise<void>;

  listFolders(): Promise<FolderRecord[]>;
  getFolder(id: string): Promise<FolderRecord | null>;
  findFolderByPath(path: string): Promise<FolderRecord | null>;
  findFolderByKey(key: DefaultFolderKey): Promise<FolderRecord | null>;
  insertFolder(folder: FolderRecord): Promise<void>;
  /**
   * Gives a folder a new name and path. Its subfolders and every document inside follow, those in the
   * trash too, so that a restore finds its place. Returns the ids of the documents.
   */
  renameFolder(id: string, name: string, path: string): Promise<string[]>;
  /** Drops one folder's entry. Its documents and subfolders have to be gone before. */
  deleteFolder(id: string): Promise<void>;

  upsertDocument(doc: DocumentRecord): Promise<void>;
  getDocument(id: string): Promise<DocumentRecord | null>;
  listDocuments(query?: ListQuery): Promise<ListedDocument[]>;
  searchDocuments(query: SearchQuery): Promise<DocumentRecord[]>;
  /** Those that answer a question in a sentence, best first. */
  answerDocuments(sentence: Sentence, scope?: SearchScope): Promise<Answer<DocumentRecord>[]>;
  countDocuments(opts?: { trashed?: boolean; needsReview?: boolean }): Promise<number>;
  /** How many documents of each type there are and how large they are, the most frequent type first. Without the trash. */
  countByType(): Promise<TypeCount[]>;
  /** File names already used in a folder (including trashed docs, whose files still exist). */
  fileNamesInFolder(folderPath: string): Promise<string[]>;
  /** Every document, also those in the trash. */
  listPlaces(): Promise<DocumentPlace[]>;
  /** The document that has this place, also while its PDF is still being made. Not those in the trash. */
  documentAt(path: string): Promise<string | null>;
  trashDocument(id: string, at: string): Promise<void>;
  restoreDocument(id: string): Promise<void>;
  setSyncState(id: string, state: SyncState): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  listTags(): Promise<{ name: string; count: number }[]>;

  replaceReminders(documentId: string, reminders: ReminderRecord[]): Promise<void>;
  listReminders(opts?: { fromDate?: string; toDate?: string; enabledOnly?: boolean }): Promise<ReminderRecord[]>;

  listSmartFolders(): Promise<SmartFolderRecord[]>;
  saveSmartFolder(folder: SmartFolderRecord): Promise<void>;
  deleteSmartFolder(id: string): Promise<void>;
}

/** Sort key used by both implementations: document date (fallback: capture day), newest first. */
export function documentSortDate(d: Pick<DocumentRecord, "documentDate" | "capturedAt">): string {
  return d.documentDate ?? dayOf(d.capturedAt);
}

export function isInFolder(docFolderPath: string, folderPath: string, includeSubfolders: boolean): boolean {
  if (docFolderPath === folderPath) return true;
  return includeSubfolders && docFolderPath.startsWith(`${folderPath}/`);
}
