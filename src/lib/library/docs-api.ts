/**
 * The documents API every screen and tool uses (`docs` / `useDocs()` in `src/native/docs.ts`).
 *
 * Rules that hold for every call:
 * - Everything is addressed by document id and page key; positions only appear where a page goes in.
 * - An edit resolves as soon as the new pages and the index are written. The document's PDF follows in
 *   the background (`record.fileStatus` is `pending_pdf` until then); use `ensurePdf` before a file
 *   leaves the app.
 * - Edits that follow each other within a few seconds, or between `beginEdit` and `endEdit`, become
 *   one version and one build of the PDF. Those between `beginEdit` and `endEdit` are one undo step.
 * - Errors are `DocsError` (`code` says what to tell the user).
 */
import type { CaptureMode, DocumentMeta } from "@freedomscan/schema";
import type { Layer } from "@freedomscan/studio";
import type { Rendered, SessionOptions, SessionPage } from "../session.ts";
import type { SaveResult } from "./documents.ts";
import type {
  DocChange,
  DocState,
  DocStatus,
  DocsError,
  DocVersion,
  NewPage,
  OcrApi,
  OcrRequest,
  PageOcr,
  PageRender,
  VersionNote,
} from "./pages.ts";
import type { DocumentRecord, FolderRecord } from "./types.ts";

export interface CreateInput {
  meta: DocumentMeta;
  /** Without extension; made unique in the folder. */
  fileName: string;
  folder: FolderRecord;
  pages: NewPage[];
  /** Text for the search index; default: the text of the pages' `ocr`. */
  text?: string;
  needsReview: boolean;
  /** How its pages were taken; "form": a PDF with fields to be filled in. */
  mode: CaptureMode | "form" | null;
  tags?: string[];
  /** File uri of the PDF that pages with `pdfPage` belong to. */
  source?: string;
}

export interface ImportFile {
  uri: string;
  name: string;
  mime?: string | null;
}

export interface ImportOptions {
  /** Default: the inbox. */
  folder?: FolderRecord;
  /** All files become the pages of one document, in this order. Default: one document per file. */
  asOne?: boolean;
  /** Title of the document with `asOne`; default the first file's name. */
  title?: string;
  /**
   * A PDF is locked: ask the user for its password. `retry`: the last one was wrong. Null skips the
   * file. The document is stored without the password.
   */
  password?: (file: ImportFile, retry: boolean) => Promise<string | null>;
  /** `file` is 0-based. */
  onProgress?: (p: { file: number; files: number; name: string }) => void;
  /** A file could not be imported; the others go on. Without it the first error is thrown at the end. */
  onError?: (file: ImportFile, error: DocsError) => void;
  signal?: AbortSignal;
}

export interface ReplaceImage {
  uri: string;
  width: number;
  height: number;
  /** Default: the page keeps its paper size. */
  dpi?: number;
  /** Given: the page can be made again from the photo with this. Left out: the page counts as `touched`. */
  render?: PageRender | null;
  /**
   * True when the picture was made from `base ?? image` of a page with layers: they are burned in
   * again and stay editable. Default false: `uri` is the whole page and the layers are gone.
   */
  keepLayers?: boolean;
  /** Text of the new picture when it is known (text edit); otherwise the page is read again. */
  ocr?: PageOcr | null;
}

export interface SetLayers {
  layers: Layer[];
  /** Asset key → file uri; uris made with `docs.uri(page.assets[key])` are fine. */
  assets: Record<string, string>;
}

/** Answers for the fields of a fillable PDF. */
export interface FillForm {
  /** Name of a field → its text, one of its options, or whether it is ticked. */
  values: Record<string, string | boolean>;
  /** Pages of the PDF (from 0) that show one of them. */
  pages: number[];
  /** The answers become part of the pages; the file is no form any more. */
  flat?: boolean;
}

/** Where copied pages go: into a document at a position (0 = before the first page), or a new one. */
export type PageTarget = { docId: string; at: number } | { newTitle: string; folder: FolderRecord };

/** A stored page as the capture screens (crop, filter, mode tools) know it. */
export interface StoredSessionPage {
  mode: CaptureMode;
  options: SessionOptions;
  page: SessionPage;
}

export interface DocFile {
  uri: string;
  /** File name with extension. */
  name: string;
  bytes: number;
}

export interface DocsApi {
  // Read --------------------------------------------------------------------------------------
  state(docId: string): Promise<DocState>;
  /** File uri of a library-relative path (`page.image`, `page.thumb`…). */
  uri(path: string): string;
  /** The page's picture, drawn now when it is a PDF page nobody looked at yet. */
  ensurePageImage(docId: string, key: string): Promise<Rendered>;
  /** The finished PDF: waits for the build, or runs it now. Share, print and sync use this. */
  ensurePdf(docId: string): Promise<DocFile>;
  /**
   * What stands on the page; reads it now when that has not happened yet. No words: there are none. Throws when it can't be read.
   * `urgent` false: nobody waits for it, whatever somebody does wait for comes first.
   */
  pageText(docId: string, key: string, opts?: { urgent?: boolean }): Promise<PageOcr>;
  /** `docId` "*": every document. Returns the function that stops listening. */
  onChange(docId: string, fn: (e: DocChange) => void): () => void;
  status(docId: string): DocStatus;

  // New documents -----------------------------------------------------------------------------
  create(input: CreateInput): Promise<SaveResult>;
  /** PDF, JPEG, PNG, WebP, HEIC, GIF, BMP, TIFF (where the system can), plain text and Markdown. */
  importFiles(files: ImportFile[], opts?: ImportOptions): Promise<DocumentRecord[]>;

  // Pages -------------------------------------------------------------------------------------
  /** `at`: 0 = before the first page, `state.pages.length` = at the end. */
  insertPages(docId: string, at: number, pages: NewPage[], opts?: { source?: string }): Promise<DocState>;
  removePages(docId: string, keys: string[]): Promise<DocState>;
  /** All keys in their new order; pages left out keep their order and go to the end. */
  orderPages(docId: string, keys: string[]): Promise<DocState>;
  /** Clockwise; the page's layers and text turn with it. */
  rotatePages(docId: string, keys: string[], degrees: 90 | 180 | 270): Promise<DocState>;
  replaceImage(docId: string, key: string, input: ReplaceImage): Promise<DocState>;
  /**
   * Another text for the page as it is shown now (corrected by the user, or read again); its picture
   * stays. Search and the PDF's text layer follow. Words under a redaction stay with the page and
   * stay hidden, so `ocr` is what `pageText` gave with the corrections in it.
   */
  setPageText(docId: string, key: string, ocr: PageOcr): Promise<DocState>;
  /**
   * Reads the page once more from its picture. What was corrected on it is replaced; `undoLast` brings it back.
   * `script`: somebody said what it is written in.
   */
  readPageAgain(docId: string, key: string, opts?: Pick<OcrRequest, "script" | "signal">): Promise<DocState>;
  /** All pages at once, as a version of its own (exam: the blank paper after the original). */
  replacePages(docId: string, pages: NewPage[], note?: VersionNote): Promise<DocState>;
  /** Replaces all layers of the page and burns them in. An empty list takes them off again. */
  setLayers(docId: string, key: string, input: SetLayers): Promise<DocState>;
  /** Writes into the fields of the PDF the pages come from (`DocState.source`). The pages stay pages of that PDF, with what is on them. */
  fillForm(docId: string, input: FillForm): Promise<DocState>;
  /** Returns the document the pages went to. */
  copyPages(fromDoc: string, keys: string[], target: PageTarget): Promise<DocumentRecord>;
  /** Like `copyPages`, and takes them out of `fromDoc`. When no page is left it goes to the trash. */
  movePages(fromDoc: string, keys: string[], target: PageTarget): Promise<DocumentRecord>;

  // Documents ---------------------------------------------------------------------------------
  /** One new document per group of page keys; the document itself stays as it is. */
  split(docId: string, groups: string[][], opts?: { titles?: string[]; folder?: FolderRecord }): Promise<DocumentRecord[]>;
  merge(docIds: string[], opts: { title: string; folder: FolderRecord; keepOriginals: boolean }): Promise<DocumentRecord>;
  /** A full copy with its own files: pages, layers, type, fields, tags. Default: same title, same folder. */
  duplicate(docId: string, opts?: { title?: string; folder?: FolderRecord }): Promise<DocumentRecord>;

  // Several edits as one version --------------------------------------------------------------
  /** Hold the PDF build and collect the following edits in one version, named by `note`. */
  beginEdit(docId: string, note?: VersionNote): Promise<void>;
  endEdit(docId: string): Promise<void>;

  // Make a page again from its photo -----------------------------------------------------------
  /**
   * The page as crop / filter screens edit it. A page without a photo gives its own picture as the
   * photo with the corners at the edges. Null when the page does not exist. `version`: as it was in
   * an older version that is still kept.
   */
  sessionPage(docId: string, key: string, version?: number): Promise<StoredSessionPage | null>;
  /** Renders the page at full resolution and stores it; layers stay where they are on the paper. */
  applySessionPage(docId: string, key: string, input: StoredSessionPage): Promise<DocState>;

  // History -----------------------------------------------------------------------------------
  /** Newest first. */
  versions(docId: string): Promise<DocVersion[]>;
  /** The pages of an older version, to look at. Null when it is no longer kept. */
  versionState(docId: string, n: number): Promise<DocState | null>;
  /** Brings an older version back as the newest one. */
  restoreVersion(docId: string, n: number): Promise<DocState>;
  /** Takes back the last edit (repeat for more). Null when there is nothing left to take back. */
  undoLast(docId: string): Promise<DocState | null>;
  canUndo(docId: string): Promise<boolean>;

  // Files that leave the app ------------------------------------------------------------------
  /** A copy with a password (AES-256) in the cache, for sharing; the library keeps the open file. */
  encrypt(docId: string, password: string): Promise<DocFile>;

  /** Text recognition: injected at start by whoever owns it. Pages waiting for it are read then. */
  setOcr(api: OcrApi | null): void;
  /** A reader for a script has arrived: the pages that asked for it (`PageOcr.layout.wants`) are read again; with `docId` those of one document. */
  readFor(script: string, docId?: string): Promise<void>;
  /** Scripts on pages that nothing on this phone can read, with the number of documents. */
  unknownScripts(): Promise<Record<string, number>>;
  /** Builds every PDF that is waiting (before a sync pass or an export). */
  settle(): Promise<void>;
}
