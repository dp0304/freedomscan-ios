/**
 * Camera/photo → page pipeline, as the app sees it. All pixel work runs in the engine
 * (`engine/src/tasks/capture.ts` over `CaptureCore`); pages come back as records with file URIs.
 */
import type { OcrPage } from "@freedomscan/core";
import type { CaptureMode } from "@freedomscan/schema";
import { renderOf } from "../lib/library/from-photo.ts";
import type { NewPage } from "../lib/library/pages.ts";
import type { FullOptions, PhotoTask, SavedImage, Variant } from "../lib/pipeline/capture-core.ts";
import type { PageAnalysis } from "../lib/pipeline/capture.ts";
import { byCapture, isFullCurrent } from "../lib/pipeline/page-edits.ts";
import { pageDpi } from "../lib/pipeline/plan.ts";
import { partsFor, UndrawnPage, type CaptureSession, type SessionOptions, type SessionPage } from "../lib/session.ts";
import { engine } from "./engine/index.ts";

export { byCapture, isFullCurrent };
export type { FullOptions, PhotoTask, Variant };

export function forgetPage(id: string): void {
  void engine.call("capture.forget", { page: id }).catch(() => undefined);
}

export function forgetAllPages(): void {
  void engine.call("capture.forget", {}).catch(() => undefined);
  void engine.call("capture.forget", {}, { lane: "bg" }).catch(() => undefined);
}

/** Photo → page(s) of `mode`, preview rendered (a split book spread gives two pages). */
export async function capturePhoto(input: PhotoTask, mode: CaptureMode, options: SessionOptions, onSteps?: (steps: Record<string, number>) => void): Promise<SessionPage[]> {
  const { pages, steps } = await engine.call("capture.photo", { uri: input.uri, live: input.live ?? null, filter: input.filter ?? null, mode, options, trace: Boolean(onSteps) });
  onSteps?.(steps);
  return pages;
}

/** Corners as the detector finds them (the corner editor's "auto"). */
export function detectCorners(page: SessionPage, mode: CaptureMode): Promise<PageAnalysis> {
  return engine.call("capture.detect", { page, mode });
}

/** Render the previews of one capture's pages (all parts), status ready. */
export function renderPreview(mode: CaptureMode, options: SessionOptions, pages: SessionPage[]): Promise<SessionPage[]> {
  return engine.call("capture.preview", { mode, options, pages });
}

/** Exam brush editor: the blank page with `page.strokes` (as shown: filter, adjust, rotation). */
export function blankPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage): Promise<SavedImage> {
  return engine.call("capture.blank", { mode, options, page });
}

/** Filter-strip thumbnail of a page in `filter`; returns a file uri. */
export function filterMini(mode: CaptureMode, options: SessionOptions, page: SessionPage, filter: SessionPage["filter"], variant: Variant = "main"): Promise<string> {
  return engine.call("capture.mini", { mode, options, page, filter, variant });
}

/** Live adjust preview (≤ `side` px) of a page: the filtered preview with the sliders applied. */
export function adjustPreview(mode: CaptureMode, options: SessionOptions, page: SessionPage, adjust: SessionPage["adjust"], side = 720, variant: Variant = "main"): Promise<SavedImage> {
  return engine.call("capture.adjust", { mode, options, page, adjust, side, variant });
}

/** Full-resolution render of one capture's pages. Pages whose `full` is current are returned as they are. */
export async function renderFull(mode: CaptureMode, options: SessionOptions, pages: SessionPage[], opts: Omit<FullOptions, "trace"> & { onSteps?: (steps: Record<string, number>) => void; lane?: "ui" | "bg" } = {}): Promise<SessionPage[]> {
  if (pages.every((p) => isFullCurrent(p, mode, options))) return pages;
  const res = await engine.call("capture.full", { mode, options, pages, side: opts.side, paper: opts.paper, trace: Boolean(opts.onSteps) }, { lane: opts.lane ?? "bg" });
  opts.onSteps?.(res.steps);
  return res.pages;
}

/**
 * Full renders for a whole session (save): progress per capture. Of every page, also of one whose preview could not be
 * drawn or is just being drawn again: left out here it would be missing in the document, and its photo goes with the scan.
 */
export async function renderSessionFull(
  session: CaptureSession,
  onProgress?: (done: number, total: number) => void,
  opts: Omit<FullOptions, "trace"> = {},
): Promise<SessionPage[]> {
  const groups = byCapture(session.pages);
  const done: SessionPage[] = [];
  for (let i = 0; i < groups.length; i++) {
    onProgress?.(i, groups.length);
    const pages = groups[i]!;
    try {
      done.push(...(await renderFull(session.mode, session.options, pages, opts)));
    } catch (e) {
      throw new UndrawnPage(session.pages.indexOf(pages[0]!) + 1, e);
    }
  }
  onProgress?.(groups.length, groups.length);
  // As they were put in order: the halves of a spread are made together, but may be far apart (the cover of a magazine).
  const at = new Map(session.pages.map((p, i) => [p.id, i]));
  return done.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
}

/** What the PDF's invisible text layer needs of a page that was read. */
const wordsOf = (page: OcrPage) => page.lines.flatMap((l) => (l.words.length > 0 ? l.words : [l]).map(({ text, box }) => ({ text, box })));

/**
 * Rendered pages → pages of a document, with the photo and everything needed to make them again.
 * Needs `renderFull` first. `ocr`: what was read on the pages already, by position; the others are
 * read in the background. The blank paper is always read again: the handwriting is gone from it.
 */
export function newPagesFor(session: Pick<CaptureSession, "mode" | "options">, pages: SessionPage[], ocr: readonly (OcrPage | undefined)[] = [], variant: Variant = "main"): NewPage[] {
  const { mode, options } = session;
  return pages.map((p, i): NewPage => {
    const f = p.full;
    // A page without a blank version (nothing written on it) keeps its place in the blank paper.
    const blank = variant === "blank" ? (f?.blank ?? null) : null;
    const uri = blank?.uri ?? f?.uri ?? p.outputUri;
    if (!uri) throw new Error("the page is not rendered");
    const width = blank?.width ?? f?.width ?? p.outputWidth;
    const height = blank?.height ?? f?.height ?? p.outputHeight;
    const turned = p.rotation === 90 || p.rotation === 270;
    const read = blank ? undefined : ocr[i];
    return {
      uri,
      width,
      height,
      dpi: f?.dpi ?? pageDpi(mode, turned ? height : width, turned ? width : height, { bookPage: p.part !== null }),
      // (While a page is not drawn, its small picture is the one from before the last change.)
      thumbUri: p.status !== "ready" ? null : blank ? p.blankThumbUri : p.thumbUri,
      photo: p.fullUri && p.fullWidth ? { uri: p.fullUri, width: p.fullWidth, height: p.fullHeight } : { uri: p.sourceUri, width: p.sourceWidth, height: p.sourceHeight },
      render: renderOf({ mode, options, page: p }, blank ? "blank" : "main"),
      ocr: read ? { from: "ocr", text: read.text, words: wordsOf(read), ...(read.languages ? { languages: read.languages } : {}) } : null,
    };
  });
}

/** Split / unsplit a book capture: new page records (edits kept), previews rendered. */
export async function resplitCapture(session: CaptureSession, captureId: string, split: boolean): Promise<SessionPage[]> {
  const parts = session.pages.filter((p) => p.captureId === captureId);
  const template = parts[0];
  if (!template) return [];
  for (const p of parts) forgetPage(p.id);
  return renderPreview(session.mode, { ...session.options, bookSplit: split }, partsFor(template, split));
}
