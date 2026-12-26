/**
 * Changed words on the pages of a document (糾錯, 協改): all pages are made first and stored together,
 * so stopping in the middle leaves the document as it was. The result is one new version.
 */
import type { TextEdit } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { placesOf, planWords, rewritten, type LineDone } from "../lib/words/plan.ts";
import type { PageText } from "../state/doc-text.ts";
import { docs, type DocState, type PageState } from "./docs.ts";
import { engine } from "./engine/index.ts";

export interface WordsApplied {
  /** Edits that stand on the pages now, and where (two places for words over a line break). */
  done: { edit: TextEdit; key: string; boxes: Box[] }[];
  /** Edits that have no printed line of their own: vertical writing, words cut in two. */
  skipped: TextEdit[];
  /** Pages that were replaced: each is a step to take back. */
  pages: number;
}

/** Long side of a PDF page that becomes a picture: sharp in print. */
const PDF_SIDE = 3200;

/**
 * The picture that tools which change pixels start from: the page without its layers. A page of a PDF
 * is drawn once more from the file, as sharp as print needs.
 */
export async function pictureOf(docId: string, state: DocState, p: PageState, signal?: AbortSignal): Promise<{ uri: string; width: number; height: number; layers: boolean }> {
  const layers = p.layers.length > 0;
  const pdf = p.pdfPage !== undefined ? (p.pdfSource ?? state.source) : undefined;
  if (pdf) {
    const [r] = await engine.call("pdf.render", { uri: docs.uri(pdf), pages: [{ page: p.pdfPage!, ...(p.pdfRotate ? { rotate: p.pdfRotate } : {}) }], maxSide: PDF_SIDE }, { lane: "ui", ...(signal ? { signal } : {}) });
    if (r) return { uri: r.uri, width: r.width, height: r.height, layers };
  }
  if (layers && p.base) return { uri: docs.uri(p.base), width: p.width, height: p.height, layers };
  return { ...(await docs.ensurePageImage(docId, p.key)), layers: false };
}

export async function writeOnPages(docId: string, state: DocState, texts: readonly PageText[], edits: readonly TextEdit[], o: { signal?: AbortSignal; onProgress?: (fraction: number, page: number) => void } = {}): Promise<WordsApplied> {
  const wanted = edits.filter((e) => e.after !== null && e.after !== e.before);
  const jobs = texts.flatMap((text) => {
    const mine = wanted.filter((e) => e.page === text.page);
    const page = state.pages.find((p) => p.key === text.key);
    return mine.length > 0 && page ? [{ text, page, mine }] : [];
  });
  const made: { page: PageState; uri: string; width: number; height: number; layers: boolean; lines: LineDone[]; mine: TextEdit[]; text: PageText; places: ReturnType<typeof placesOf> }[] = [];
  const lost = new Set(wanted.filter((e) => !jobs.some((j) => j.mine.includes(e))).map((e) => e.id));
  for (const [i, { text, page, mine }] of jobs.entries()) {
    const layout = text.ocr?.layout;
    const tell = (f: number) => o.onProgress?.((i + f) / jobs.length, text.page);
    tell(0);
    const plan = layout ? planWords(layout, mine) : { jobs: [], skipped: mine.map((e) => e.id) };
    for (const id of plan.skipped) lost.add(id);
    if (plan.jobs.length === 0) continue;
    const from = await pictureOf(docId, state, page, o.signal);
    const r = await engine.call("words.set", { uri: from.uri, jobs: plan.jobs }, { lane: "ui", signal: o.signal, onProgress: (f) => tell(0.1 + 0.9 * f) });
    for (const id of r.failed) lost.add(id);
    made.push({ page, uri: r.picture.uri, width: r.picture.width, height: r.picture.height, layers: from.layers, lines: r.lines, mine: mine.filter((e) => !lost.has(e.id)), text, places: placesOf(plan.jobs, r.lines) });
  }
  if (o.signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
  const kept = made.filter((m) => m.mine.length > 0);
  if (kept.length > 0) {
    await docs.beginEdit(docId, { reason: "words" });
    try {
      for (const m of kept) {
        await docs.replaceImage(docId, m.page.key, { uri: m.uri, width: m.width, height: m.height, keepLayers: m.layers, ocr: m.text.ocr ? rewritten(m.text.ocr, m.mine, m.lines) : null });
      }
    } finally {
      await docs.endEdit(docId);
    }
  }
  return {
    done: kept.flatMap((m) => m.mine.map((edit) => ({ edit, key: m.page.key, boxes: m.places.filter((p) => p.id === edit.id).map((p) => p.box) }))),
    skipped: wanted.filter((e) => lost.has(e.id)),
    pages: kept.length,
  };
}

/** Back to the pages as they were before `writeOnPages`. */
export async function takeBack(docId: string, { pages }: Pick<WordsApplied, "pages">): Promise<void> {
  if (pages > 0) await docs.undoLast(docId);
}
