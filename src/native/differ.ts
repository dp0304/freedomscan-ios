/**
 * 比對文件: opens the two papers (a document as it is now, or one of its older versions), sees to it that every page is
 * read, and lets the engine find what differs.
 */
import type { TextLayer } from "@freedomscan/studio/types";
import type { ComparePage } from "../../engine/src/ocr/compare.ts";
import { mirrored, paperKey, type Differ, type PaperRef } from "../lib/differ.ts";
import { hides } from "../lib/library/page-geometry.ts";
import type { DocState, PageOcr, PageState } from "../lib/library/pages.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import type { AppContextValue } from "../state/app.tsx";
import { docs, readPicture } from "./docs.ts";
import { engine } from "./engine/index.ts";

export interface Paper {
  ref: PaperRef;
  doc: DocumentRecord;
  state: DocState;
  /** When it came into the library; for an older version when that was made. */
  at: string;
}

/** Null when the document or its version is gone. */
export async function openPaper(library: NonNullable<AppContextValue["library"]>, ref: PaperRef): Promise<Paper | null> {
  const doc = await library.repo.getDocument(ref.id);
  if (!doc) return null;
  if (ref.version === undefined) return { ref, doc, state: await docs.state(ref.id), at: doc.capturedAt };
  const [state, versions] = await Promise.all([docs.versionState(ref.id, ref.version), docs.versions(ref.id)]);
  const made = versions.find((v) => v.number === ref.version);
  return state && made ? { ref, doc, state, at: made.createdAt } : null;
}

// Pages --------------------------------------------------------------------------------------------------

const drawn = new Map<string, Promise<string>>();

/** The page as it was. A page of an older version nobody had looked at then is drawn from the file it came in: the document's own page shows what was written on it later. */
export function pagePicture({ ref, state }: Paper, page: PageState): Promise<string> {
  if (page.image) return Promise.resolve(docs.uri(page.image));
  const file = page.pdfSource ?? state.source;
  if (ref.version === undefined || page.pdfPage === undefined || !file) return docs.ensurePageImage(ref.id, page.key).then((r) => r.uri);
  const mark = `${file}|${page.pdfPage}|${page.pdfRotate ?? 0}`;
  const known = drawn.get(mark);
  if (known) return known;
  const made = engine.call("pdf.render", { uri: docs.uri(file), pages: [{ page: page.pdfPage, ...(page.pdfRotate ? { rotate: page.pdfRotate } : {}) }], maxSide: 1800 }, { lane: "ui" }).then((r) => (r as { uri: string }[])[0]!.uri);
  made.catch(() => drawn.delete(mark));
  drawn.set(mark, made);
  return made;
}

/** The same picture, so what was read on one of them holds for the other. */
const samePixels = (p: PageState, q: PageState): boolean =>
  p.key === q.key && (p.pdfPage !== undefined ? p.pdfPage === q.pdfPage && p.pdfSource === q.pdfSource && (p.pdfRotate ?? 0) === (q.pdfRotate ?? 0) : (p.base ?? p.image) === (q.base ?? q.image));

async function wordsOf(paper: Paper, page: PageState, signal: AbortSignal): Promise<ComparePage> {
  const size = { width: page.width, height: page.height };
  const hidden = page.layers.filter(hides);
  const typed = page.layers.filter((l): l is TextLayer => l.kind === "text" && !l.hidden);
  const kept = (uri: string, turn: PageState["ocrTurn"]): ComparePage => ({
    ...size,
    text: { uri: docs.uri(uri), ...(turn ? { turn } : {}), ...(hidden.length > 0 ? { hidden } : {}) },
    ...(typed.length > 0 ? { typed } : {}),
  });
  if (paper.ref.version === undefined) {
    // Reads the page if nobody has yet. What can't be read is compared without words, and said so.
    const read: PageOcr | null = await docs.pageText(paper.ref.id, page.key).catch(() => null);
    const now = (await docs.state(paper.ref.id)).pages.find((p) => p.key === page.key);
    if (now?.ocr && pagesAgree(now, page)) return kept(now.ocr, now.ocrTurn);
    return { ...size, ...(read ? { read } : {}), ...(typed.length > 0 ? { typed } : {}) };
  }
  if (page.ocr) return kept(page.ocr, page.ocrTurn);
  // It was read after that version was closed: the document knows the words now.
  const same = (await docs.state(paper.ref.id)).pages.find((p) => samePixels(p, page));
  if (same) {
    await docs.pageText(paper.ref.id, same.key).catch(() => null);
    const now = (await docs.state(paper.ref.id)).pages.find((p) => samePixels(p, page));
    if (now?.ocr) return kept(now.ocr, now.ocrTurn);
  }
  const read = await pagePicture(paper, page)
    .then((uri) => readPicture(uri, { signal }))
    .catch(() => null);
  return { ...size, ...(read ? { read } : {}) };
}
const pagesAgree = (p: PageState, q: PageState): boolean => p.image === q.image && p.layers.length === q.layers.length;

// Comparing ----------------------------------------------------------------------------------------------

/** What of a paper was compared. Words that somebody corrected since then make another one. */
const markOf = ({ ref, state }: Paper, words?: readonly ComparePage[]): string =>
  `${paperKey(ref)}#${state.pages.map((p, i) => [p.key, p.image, words ? (words[i]?.text?.uri ?? "") : p.ocr ? docs.uri(p.ocr) : "", p.ocrTurn ?? 0, p.layers.length].join("|")).join()}`;
const done = new Map<string, Differ>();
const LAST = 4;

/** What was found the last time; nothing has to be read or compared again. */
export function knownDiffer(a: Paper, b: Paper): Differ | null {
  const [x, y] = [markOf(a), markOf(b)];
  const other = done.get(`${y}→${x}`);
  return done.get(`${x}→${y}`) ?? (other ? mirrored(other) : null);
}

export type Step = { what: "read"; page: number; total: number } | { what: "compare" };

export async function findDiffer(a: Paper, b: Paper, o: { signal: AbortSignal; onStep: (s: Step) => void }): Promise<Differ> {
  const known = knownDiffer(a, b);
  if (known) return known;
  const total = a.state.pages.length + b.state.pages.length;
  let page = 0;
  const all = async (paper: Paper): Promise<ComparePage[]> => {
    const out: ComparePage[] = [];
    for (const p of paper.state.pages) {
      o.onStep({ what: "read", page: ++page, total });
      out.push(await wordsOf(paper, p, o.signal));
      o.signal.throwIfAborted();
    }
    return out;
  };
  const [first, second] = [await all(a), await all(b)];
  o.onStep({ what: "compare" });
  const found = await engine.call("differ.find", { a: first, b: second }, { signal: o.signal });
  const mark = `${markOf(a, first)}→${markOf(b, second)}`;
  done.delete(mark);
  done.set(mark, found);
  for (const old of done.keys()) if (done.size > LAST) done.delete(old);
  return found;
}
