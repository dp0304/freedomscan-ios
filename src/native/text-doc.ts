/** Documents made of text or of a finished PDF: notes, answers, typeset letters, practice papers. */
import type { DefaultFolderKey, DocumentType, Field } from "@freedomscan/schema";
import { updateDocumentMeta } from "../lib/library/documents.ts";
import { ensureFolder } from "../lib/library/folders.ts";
import type { DocumentRecord, FolderRecord } from "../lib/library/types.ts";
import type { AppContextValue } from "../state/app.tsx";
import { MIME } from "./deliver.ts";
import { docs } from "./docs.ts";
import { writeCacheFile } from "./files.ts";

interface Kept {
  title: string;
  type: DocumentType;
  /** A folder of its own kind, or the one a document lies in. */
  folder: DefaultFolderKey | { of: Pick<DocumentRecord, "folderId"> };
  sensitive?: boolean;
  fields?: Field[];
}

async function keep(app: AppContextValue, uri: string, name: string, mime: string, o: Kept): Promise<DocumentRecord> {
  const { library, deps, namer } = app;
  if (!library || !deps) throw new Error("library is not open");
  let folder: FolderRecord | null | undefined;
  if (typeof o.folder === "object") folder = await library.repo.getFolder(o.folder.of.folderId);
  folder ??= await ensureFolder(library.repo, library.files, typeof o.folder === "string" ? o.folder : "inbox", namer, { year: new Date().getFullYear(), now: new Date() });
  const [doc] = await docs.importFiles([{ uri, name, mime }], { folder, asOne: true, title: o.title });
  if (!doc) throw new Error("nothing was made");
  const done = await updateDocumentMeta(doc.id, { type: o.type, ...(o.fields ? { fields: o.fields } : {}), ...(o.sensitive ? { sensitivity: "sensitive" } : {}) }, deps);
  app.refresh();
  return done;
}

/** Headings, lists and paragraphs in Markdown become clean pages. */
export async function keepMarkdown(app: AppContextValue, markdown: string, o: Kept): Promise<DocumentRecord> {
  return keep(app, await writeCacheFile(markdown, "notes", "note.md"), "note.md", MIME.md, o);
}

export const keepPdf = (app: AppContextValue, uri: string, o: Kept): Promise<DocumentRecord> => keep(app, uri, "document.pdf", MIME.pdf, o);
