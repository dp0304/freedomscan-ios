/**
 * Filing a new document by what was read on it (§8.3 steps 4–9). Reading takes a while, and the document is in use
 * meanwhile: what was decided about it since it was saved stays as it is, on this device or on another one.
 */
import type { DocumentMeta, DocumentType, Field } from "@freedomscan/schema";
import { safeFileName } from "../pipeline/document.ts";
import { moveDocument, renameDocument, updateDocumentMeta, type DocumentDeps } from "./documents.ts";
import type { DocumentRecord, FolderRecord } from "./types.ts";

/** What the document was saved with: whatever differs from it was decided by somebody. */
export type AsSaved = Pick<DocumentRecord, "title" | "folderPath" | "type" | "documentDate">;

export const asSaved = ({ title, folderPath, type, documentDate }: DocumentRecord): AsSaved => ({ title, folderPath, type, documentDate });

export interface ToFile {
  /** Decided by the user: not touched. */
  title: boolean;
  folder: boolean;
  type: boolean;
  /** (Lists of earlier versions of the app don't have it.) */
  was?: AsSaved;
}

/** What the reading says about it. */
export interface Reading {
  meta: Pick<DocumentMeta, "type" | "fields" | "documentDate" | "sensitivity" | "language">;
  name: string;
  folder: (type: DocumentType) => Promise<FolderRecord | null>;
  /**
   * What the user's own rules say about it, now that its kind and its name are known: a folder that goes before that of its
   * kind, and tags. `sure`: it is the paper the rule means, nobody has to look. `own`: somebody said what kind it is.
   */
  rule?: (doc: DocumentRecord, own: boolean) => Promise<{ folder: FolderRecord | null; tags: readonly string[]; sure?: boolean } | null>;
  /** Whether somebody should look at it. */
  review: (type: DocumentType, chosen: boolean) => boolean;
}

/** What was corrected by hand stays, also when nothing like it was read. */
function together(read: readonly Field[], here: readonly Field[]): Field[] {
  const own = here.filter((f) => f.confirmed);
  return [...read.map((f) => own.find((o) => o.key === f.key) ?? f), ...own.filter((o) => !read.some((f) => f.key === o.key))];
}

/** `job` is asked before every step: the user may have named it a moment ago. */
export async function fileDocument(id: string, job: () => ToFile, reading: Reading, deps: DocumentDeps): Promise<DocumentRecord> {
  const { meta } = reading;
  const chosen = (d: DocumentRecord, what: "title" | "folder" | "type"): boolean => {
    const { was, ...said } = job();
    const key = what === "folder" ? "folderPath" : what;
    return said[what] || (was !== undefined && d[key] !== was[key]);
  };
  let doc = await updateDocumentMeta(
    id,
    (d) => {
      const own = chosen(d, "type");
      const type = own ? d.type : meta.type;
      const was = job().was;
      const dated = was ? d.documentDate !== was.documentDate : d.documentDate !== null;
      return {
        type,
        fields: together(meta.fields, d.meta.fields),
        documentDate: dated ? d.documentDate : meta.documentDate,
        // Pages of a sensitive document may be in it, whatever was read on the others: that is never taken back here.
        sensitivity: d.meta.sensitivity === "sensitive" ? "sensitive" : meta.sensitivity,
        ...(meta.language ? { language: meta.language } : {}),
        needsReview: type !== "other" && reading.review(type, own),
      };
    },
    deps,
  );
  // "2026-12-22 文件" says nothing more than the name it has: only a better name replaces it.
  if (doc.type !== "other") doc = await renameDocument(id, reading.name, safeFileName(reading.name), deps, (d) => !d.trashedAt && !chosen(d, "title"));
  const ruled = doc.trashedAt ? null : ((await reading.rule?.(doc, chosen(doc, "type"))) ?? null);
  const more = ruled?.tags.filter((x) => !doc.tags.includes(x)) ?? [];
  // The user has said where such papers go: it is not one that still has to be sorted.
  const settled = doc.needsReview && ruled !== null && ruled.folder !== null && ruled.sure === true && !chosen(doc, "folder");
  if (more.length > 0 || settled) doc = await updateDocumentMeta(id, (d) => ({ tags: [...new Set([...d.tags, ...more])], ...(settled ? { needsReview: false } : {}) }), deps);
  const folder = chosen(doc, "folder") ? null : (ruled?.folder ?? (await reading.folder(doc.type)));
  if (folder) doc = await moveDocument(id, folder, deps, (d) => !d.trashedAt && !chosen(d, "folder"));
  return doc;
}
