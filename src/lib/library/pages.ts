/**
 * Documents as editable pages: the stored model. Platform-free.
 *
 * Everything lives in `.freedomscan/pages/<docId>/`:
 *   state.json          the pages as they are now (`DocState`), written atomically
 *   v<n>.json           the state of version n (a version is a list of file names, not a copy)
 *   <name>.jpg|png      page pictures, thumbnails, photos, signatures — NEVER changed once written
 *   <name>.json         what was read on a page (`PageOcr`)
 *   <name>.pdf          an imported PDF as it came (`source`)
 *
 * Because files are immutable an edit writes new names and a new state: a screen never shows a
 * cached old picture, undo is a swap of the state, and two states can share most of their files.
 * The user's PDF (`<folder>/<name>.pdf`) follows in the background; see `doc-service.ts`.
 */
import type { AutoFixId, FilterMode, Quad } from "@freedomscan/imaging";
import type { DocPage } from "@freedomscan/ocr";
import type { ScriptId } from "@freedomscan/ocr/scripts";
import type { TextLayerWord } from "@freedomscan/pdf";
import type { CaptureMode, VersionAuthor } from "@freedomscan/schema";
import type { Layer, PageInfo } from "@freedomscan/studio";
import type { AdjustValues } from "../pipeline/page-edits.ts";
import type { CustomsKind, FlattenWish, ModeFindings, NormStroke, Rotation } from "../pipeline/plan.ts";
import type { SessionOptions } from "../session.ts";
import { systemPaths, thumbPath, type FileStore } from "./files.ts";
import type { DocumentRecord } from "./types.ts";

// ---------------------------------------------------------------------------------------------
// The stored state
// ---------------------------------------------------------------------------------------------

export interface DocState {
  v: 1;
  /** Counts the changes of this document's pages. */
  rev: number;
  /** The document version these pages belong to (`DocumentRecord.versionNumber`). */
  version: number;
  updatedAt: string;
  /** `pdf`: some pages are still pages of an imported PDF (vector text is kept). */
  backing: "images" | "pdf";
  pages: PageState[];
  /** backing pdf: library path of the imported file, never changed. */
  source?: string;
}

/** A page's own photo: the original picture (≤ 4096 px), never changed. */
export interface PagePhoto {
  file: string;
  width: number;
  height: number;
}

export interface PageState {
  /** Stable for the life of the page, unique in the library. */
  key: string;
  /**
   * The finished page (layers burned in): library-relative path of an immutable file, to be shown
   * with `docs.uri(path)`. Empty for a PDF page that was not drawn yet: `docs.ensurePageImage`.
   */
  image: string;
  /** ≤ 480 px. Empty like `image`; the same file as `image` for documents of older app versions. */
  thumb: string;
  /** Upright pixels of `image` (of the page at 144 dpi while a PDF page has no picture yet). */
  width: number;
  height: number;
  dpi: number;
  photo: PagePhoto | null;
  /** How the page was made from the photo; null: imported, or drawn by a tool. */
  render: PageRender | null;
  /** The page without its layers, when there are layers. Tools that change pixels work on `base ?? image`. */
  base: string | null;
  layers: Layer[];
  /** Asset key of a layer → library-relative path (signature PNGs…). */
  assets: Record<string, string>;
  /** Library-relative path of the page's `PageOcr` json, as it was read. Use `docs.pageText`. */
  ocr: string | null;
  /** Turn of the page since `ocr` was read, clockwise. */
  ocrTurn?: Rotation;
  /**
   * backing pdf: 0-based page of the PDF this page still is (undefined once its pixels were edited).
   * A page with layers is stamped (`overlayOnly`) or, with a redaction on it, goes into the PDF as a
   * picture; without the layers it is the vector page again. `pdfMode` tells which.
   */
  pdfPage?: number;
  /** The PDF `pdfPage` counts in, when it is not `DocState.source` (merged and copied pages). */
  pdfSource?: string;
  /** Turn added to the PDF page since the import, clockwise. */
  pdfRotate?: Rotation;
  /** One of some pages taken out of a PDF: what that file carries beside its pages (attachments, form data) didn't come along. */
  excerpt?: true;
  /** backing pdf: only layers were added, so the vector page is kept and stamped. */
  overlayOnly?: boolean;
  /**
   * The pixels were changed after `render` (erase, enhance, text edit): making the page again from
   * the photo (`sessionPage` / `applySessionPage`) drops that. Screens should say so first.
   */
  touched?: boolean;
  /** Values the margin layers ({title} {page} {pages} {date}) were burned with. */
  stamped?: PageInfo;
}

/** Everything needed to make the page again from its photo. Mirrors `SessionPage`. */
export interface PageRender {
  mode: CaptureMode;
  options: SessionOptions;
  /** Corners as fractions (0..1) of the photo. */
  quad: Quad;
  /** Width / height of the flat page. */
  aspect: number;
  /** Shared by the two halves of a split book spread. */
  captureId: string;
  part: "left" | "right" | null;
  filter: FilterMode;
  rotation: Rotation;
  autoFix: boolean;
  fixes: AutoFixId[] | null;
  flatten?: FlattenWish;
  adjust: AdjustValues;
  strokes: NormStroke[];
  customsKind: CustomsKind;
  found: ModeFindings | null;
  /** Exam: this is the page with the handwriting taken off. */
  variant: "main" | "blank";
}

// ---------------------------------------------------------------------------------------------
// Text on a page
// ---------------------------------------------------------------------------------------------

/** What was read on a page. Stored as json next to the page; never changed. */
export interface PageOcr {
  /** `ocr`: read from the picture, `pdf`: the imported file's own text. */
  from: "ocr" | "pdf";
  /** Plain text in reading order. */
  text: string;
  /** Words (CJK: characters or runs) with [x0, y0, x1, y1] as fractions of the page: text layer, search hits. */
  words: TextLayerWord[];
  languages?: string[];
  /** Mean confidence, 0..1. */
  confidence?: number;
  /** Which reader read the page (`READER` in read-text.ts): a better one can tell what is worth reading again. */
  reader?: number;
  /** Lines, blocks and tables in pixels of `layout.width × layout.height` (Word / Excel export, text edit). */
  layout?: DocPage;
}

export interface OcrRequest {
  /** Preferred languages, BCP-47, most likely first. */
  languages?: string[];
  /** The user is waiting (`pageText`); otherwise it runs in the background queue. */
  urgent: boolean;
  signal?: AbortSignal;
  /** Somebody said what the page is written in; "base": Chinese, Japanese or Latin letters. */
  script?: ScriptId | "base";
}

/** Reads one page. Injected with `docs.setOcr`; without it pages simply have no text. */
export interface OcrApi {
  page(imageUri: string, req: OcrRequest): Promise<PageOcr>;
}

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

/**
 * A page to put into a document. File uris only, never bytes; files are copied, the caller's stay.
 * `uri` is the finished page WITHOUT `layers` (they are burned in here). JPEG goes into the PDF
 * untouched; use PNG only for a few flat colours.
 */
export interface NewPage {
  uri: string;
  /** Upright pixels. */
  width: number;
  height: number;
  /** Pixels per inch of the real page; default: the page fills an A4 sheet. */
  dpi?: number;
  /** ≤ 480 px; made here when missing. */
  thumbUri?: string | null;
  photo?: { uri: string; width: number; height: number } | null;
  render?: PageRender | null;
  layers?: Layer[];
  /** Asset key → file uri. */
  assets?: Record<string, string>;
  /** Already read (review reads the pages for the name): not read again. */
  ocr?: PageOcr | null;
  /**
   * 0-based page of the PDF given as `source`: the page is kept as it is in that file and `uri` may
   * be "" (its picture is drawn when needed).
   */
  pdfPage?: number;
}

/** What a version is called in the history. */
export interface VersionNote {
  author?: VersionAuthor;
  /** Named variants, e.g. exam paper "original" / "blank". */
  label?: string;
  reason?: string;
}

export interface DocVersion {
  number: number;
  createdAt: string;
  author: VersionAuthor;
  label?: string;
  reason?: string;
  pages: number;
  current: boolean;
  /** Library-relative path of the first page's thumbnail; null when it has to be drawn first. */
  thumb: string | null;
}

/** What `docs.onChange` reports. */
export interface DocChange {
  docId: string;
  /**
   * `pages`: an edit; `images`: page pictures became available (`ensurePageImage`, thumbnails);
   * `text`: a page was read; `file`: the PDF was built (or failed: see `status`).
   */
  kind: "pages" | "images" | "text" | "file";
  /** Null with `pages`: the document is gone. With the others: its pages can't be read right now. */
  state: DocState | null;
}

/** Work behind a document, for a small badge. */
export interface DocStatus {
  pdf: "ready" | "waiting" | "building" | "failed";
  /** Reason of `failed`; the build is tried again with the next edit, `ensurePdf` or app start. */
  error?: string;
  /** Pages still to be read; 0 when done or when there is no text recognition. */
  reading: number;
}

export type DocsErrorCode =
  | "library_closed"
  | "not_found"
  /** A document can't lose its last page: offer the trash instead. */
  | "last_page"
  | "encrypted"
  | "wrong_password"
  /** Not a file we can read. `detail` = file name. */
  | "unsupported"
  /** Something on the page can't be drawn, so it can't become a picture. `detail` = number of the page. */
  | "undrawn"
  | "damaged"
  | "cancelled"
  | "failed";

export class DocsError extends Error {
  constructor(
    readonly code: DocsErrorCode,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "DocsError";
  }
}

/** How a page goes into the PDF: as the page of the imported file, that page with layers on top, or a picture. */
export function pdfMode(p: PageState): "vector" | "stamp" | "image" {
  if (p.pdfPage === undefined) return "image";
  if (p.layers.length === 0) return "vector";
  return p.overlayOnly ? "stamp" : "image";
}

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

export const PAGES_DIR = `${systemPaths.dir}/pages`;
export const pagesDir = (docId: string) => `${PAGES_DIR}/${docId}`;
export const statePath = (docId: string) => `${pagesDir(docId)}/state.json`;
export const versionStatePath = (docId: string, n: number) => `${pagesDir(docId)}/v${n}.json`;

/**
 * Address of a document's list thumbnail. The file keeps its name (`thumbPath`), so the address
 * carries what changes with every edit: lists refresh and image caches can't show an old picture.
 */
export function docThumbUri(files: Pick<FileStore, "uri">, doc: Pick<DocumentRecord, "id" | "updatedAt" | "versionNumber">): string {
  let known = thumbs.get(files);
  if (!known) thumbs.set(files, (known = new Map()));
  let uri = known.get(doc.id);
  if (!uri) known.set(doc.id, (uri = files.uri(thumbPath(doc.id))));
  return `${uri}?v=${doc.versionNumber}-${doc.updatedAt.replace(/[^0-9]/g, "")}`;
}
/**
 * The picture of a document's first page at its full size, where a paper stands large: the thumbnail has 320 pixels, and of
 * a long receipt only 80 across. Null when there is none yet (a PDF nobody opened, a document that lies in the cloud):
 * nothing is drawn or fetched for it here.
 */
export async function pagePictureUri(files: Pick<FileStore, "uri" | "readText">, doc: Pick<DocumentRecord, "id" | "versionNumber">): Promise<string | null> {
  try {
    const s = JSON.parse(await files.readText(statePath(doc.id))) as Partial<DocState>;
    // Older than the document: sync has replaced the file, the pages follow when it is opened.
    const image = (s.version ?? 0) >= doc.versionNumber ? s.pages?.[0]?.image : undefined;
    return image ? files.uri(image) : null;
  } catch {
    return null;
  }
}

/** Every row of every list asks for its picture each time it is drawn, and the file system answers slowly. */
const thumbs = new WeakMap<object, Map<string, string>>();
