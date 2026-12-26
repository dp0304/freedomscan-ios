/**
 * Scanned pages → library (§8.3 step 10): the pages are rendered at full resolution (progress
 * shown), the true-size copies page is laid out at 300 dpi, then the document is written with
 * `docs.create`. The PDF, the text and the upload follow in the background, so saving takes as long
 * as rendering and copying the files. Exam papers keep two versions of one document: "original"
 * (v1) and "blank" (v2, current) (§8.6).
 */
import type { OcrPage } from "@freedomscan/core";
import type { StorageKind } from "@freedomscan/schema";
import { copiesFirst, offersCopies } from "../lib/copies.ts";
import { destinationPath } from "../lib/destination.ts";
import { newId } from "../lib/ids.ts";
import { joinPath } from "../lib/library/files.ts";
import type { SaveResult } from "../lib/library/documents.ts";
import { resolveTargetFolder } from "../lib/library/folders.ts";
import type { NewPage } from "../lib/library/pages.ts";
import { effectiveStorage } from "../lib/onboarding.ts";
import { draftNeedsReview, type ReviewDraft } from "../lib/pipeline/document.ts";
import { sessionStore, type CaptureSession, type CopySheet, type SessionPage } from "../lib/session.ts";
import { isoDateTimeLocal } from "../lib/time.ts";
import type { AppContextValue } from "../state/app.tsx";
import { byCapture, forgetAllPages, newPagesFor, renderSessionFull } from "./capture.ts";
import { buildCopySheet } from "./copies.ts";
import { docs } from "./docs.ts";
import { deviceName, saveToPhotos } from "./platform.ts";
import { defaultPaper } from "./country.ts";

export interface SaveOutcome extends SaveResult {
  destination: string;
  photos: "saved" | "failed" | "skipped";
  /** Exam: the blank version was saved as the current version. */
  examVersions: boolean;
  /** Documents written (several when each photo was saved on its own). */
  documents: number;
  /** Their ids; the first one is the document to open. */
  docIds: string[];
}

export type SaveProgress = { phase: "render"; done: number; total: number } | { phase: "copies" } | { phase: "pdf" };

/** Documents are on this device until a cloud provider is connected (accounts arrive with sync). */
export function currentStorageKind(app: Pick<AppContextValue, "settings">): StorageKind {
  void effectiveStorage(app.settings.onboarding);
  return "device";
}

/** Full-resolution pages and the copies page. Kept in the session, so a failed save doesn't redo them. */
async function renderSession(session: CaptureSession, onProgress?: (p: SaveProgress) => void): Promise<{ pages: SessionPage[]; sheet: CopySheet | null }> {
  const paper = defaultPaper() === "Letter" ? "Letter" : "A4";
  const pages = await renderSessionFull(session, (done, total) => onProgress?.({ phase: "render", done, total }), { paper });
  for (const p of pages) sessionStore.replacePage(p.id, p);
  if (!offersCopies(session.mode) || !session.options.copies.enabled) return { pages, sheet: null };
  onProgress?.({ phase: "copies" });
  // In full size they are all there: the copy of a card must not miss the side whose small picture failed.
  const sheet = await buildCopySheet({ ...session, pages: pages.map((p) => ({ ...p, status: "ready" as const })) }, true);
  if (sessionStore.get()?.id === session.id) sessionStore.setCopySheet(sheet);
  return { pages, sheet };
}

/** Documents of a scan whose saving broke off, by the pictures of their pages: the next try goes on behind them instead of saving them twice. */
const halfway = new Map<string, string>();
const picturesIn = (pages: readonly SessionPage[]): string => pages.map((p) => p.full?.uri ?? p.id).join("\n");

/** Pages of a document from rendered ones; the copies stand in front (ID cards) or at the end. */
function documentPages(session: CaptureSession, pages: SessionPage[], sheet: CopySheet | null, ocr: readonly (OcrPage | undefined)[]): { pages: NewPage[]; blank: NewPage[] | null } {
  const copies = (sheet?.pages ?? []).map((p): NewPage => ({ uri: p.uri, width: p.width, height: p.height, dpi: sheet!.dpi, thumbUri: p.thumbUri }));
  const withCopies = (own: NewPage[]) => (copiesFirst(session.mode) ? [...copies, ...own] : [...own, ...copies]);
  const hasBlank = pages.some((p) => p.full?.blank);
  return { pages: withCopies(newPagesFor(session, pages, ocr)), blank: hasBlank ? withCopies(newPagesFor(session, pages, [], "blank")) : null };
}

/**
 * The session as pages for a document, e.g. to add them to an existing one (`docs.insertPages`).
 * `blank`: the exam's blank paper, page by page like `pages`; null when there is none.
 */
export async function sessionPages(_app: AppContextValue, session: CaptureSession, opts: { onProgress?: (p: SaveProgress) => void } = {}): Promise<{ pages: NewPage[]; blank: NewPage[] | null }> {
  const { pages, sheet } = await renderSession(session, opts.onProgress);
  return documentPages(session, pages, sheet, []);
}

/**
 * `ocr`: what was read on the session's pages so far, by position; [] when nothing was. `saved` hears of each document as
 * soon as it is in the library, whatever becomes of the others; `written` when all of them are.
 */
export async function saveSession(
  app: AppContextValue,
  session: CaptureSession,
  draft: ReviewDraft,
  ocr: OcrPage[],
  opts: { copyToPhotos: boolean; onProgress?: (p: SaveProgress) => void; saved?: (docId: string) => Promise<void>; written?: () => void },
): Promise<SaveOutcome> {
  const { library, namer, i18n } = app;
  if (!library) throw new Error("library is not open");
  const now = new Date();
  const { pages: rendered, sheet } = await renderSession(session, opts.onProgress);
  if (rendered.length === 0) throw new Error("nothing to save");

  opts.onProgress?.({ phase: "pdf" });
  const folder = await resolveTargetFolder(
    library.repo,
    library.files,
    { folderOverride: draft.folderOverride, folderKey: draft.folderKey, type: draft.meta.type, documentDate: draft.meta.documentDate ?? null },
    namer,
    { year: now.getFullYear(), now },
  );
  // One multi-page document by default; with "separate", one document per photo (a split book
  // spread stays together). Copies pages only exist in modes that never split.
  const groups = session.options.separate && !offersCopies(session.mode) ? byCapture(rendered) : [rendered];
  const textAt = new Map(session.pages.map((p, i) => [p.id, ocr[i]]));
  let res: SaveResult | null = null;
  let blankSaved = false;
  const docIds: string[] = [];
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g]!;
    const { pages, blank } = documentPages(session, group, g === 0 ? sheet : null, group.map((p) => textAt.get(p.id)));
    // Each separate document needs its own id (the draft has one) and a numbered name.
    const meta = groups.length > 1 ? { ...draft.meta, id: g === 0 ? draft.meta.id : newId(now), title: `${draft.meta.title} ${g + 1}` } : draft.meta;
    const key = picturesIn(group);
    const there = halfway.has(key) ? await library.repo.getDocument(halfway.get(key)!) : null;
    let saved: SaveResult;
    if (there && !there.trashedAt) saved = { record: there, pdfPath: joinPath(there.folderPath, there.fileName), reminders: [] };
    else {
      saved = await docs.create({
        meta: blank ? { ...meta, version: { ...meta.version, label: "original" } } : meta,
        fileName: groups.length > 1 ? `${draft.fileName} ${g + 1}` : draft.fileName,
        folder,
        pages,
        needsReview: draftNeedsReview(draft),
        mode: session.mode,
      });
      halfway.set(key, saved.record.id);
      await opts.saved?.(saved.record.id);
    }
    if (blank) {
      // Exam (§8.6): one document, two versions — the paper as taken, and the blank paper.
      if (saved.record.versionNumber === 1) await docs.replacePages(saved.record.id, blank, { author: { kind: "device", device: deviceName }, label: "blank", reason: session.options.handwriting });
      saved.record = (await library.repo.getDocument(saved.record.id)) ?? saved.record;
      blankSaved = true;
    }
    docIds.push(saved.record.id);
    res ??= saved;
  }
  halfway.clear();
  opts.written?.();

  let photos: SaveOutcome["photos"] = "skipped";
  if (opts.copyToPhotos) {
    const { pages, blank } = documentPages(session, rendered, sheet, []);
    photos = (await saveToPhotos((blank ?? pages).map((p) => p.uri), i18n.t("app.name"), draft.meta.title)) ? "saved" : "failed";
  }
  app.update((s) => ({ ...s, firstDocumentSavedAt: s.firstDocumentSavedAt ?? isoDateTimeLocal(now) }));
  if (app.settings.onboarding.step === "firstScan") app.onboard({ type: "FIRST_SCAN_SAVED" });
  void app.syncReminders();
  app.refresh();
  forgetAllPages();
  const destination = destinationPath(i18n.storage(currentStorageKind(app)), library.rootName, folder.path, i18n.t("m.common.pathSeparator"));
  return { ...res!, destination, photos, examVersions: blankSaved, documents: groups.length, docIds };
}
