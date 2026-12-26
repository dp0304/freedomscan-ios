/** Pages of a document for the converter (`office.*` in the engine): what was read on them, or the PDF's own text. */
import type { ScriptId } from "@freedomscan/ocr/scripts";
import type { Layer } from "@freedomscan/studio";
import { hides } from "../lib/library/page-geometry.ts";
import { pdfMode, type DocState, type PageState } from "../lib/library/pages.ts";
import type { OfficePage } from "../lib/office/types.ts";
import { docs } from "./docs.ts";

export interface ReadPage {
  key: string;
  /** `pageMark` of the page this was read from: what is made of it belongs to that state, not to a newer one. */
  mark: string;
  page: OfficePage;
  /** False: there is nothing to edit on it, it goes in as a picture. */
  hasText: boolean;
  /** The script of what could not be read (`DocPage.wants`). */
  wants?: ScriptId;
}

/** What people put on the page themselves and expect to find in the file. */
const added = (layers: readonly Layer[]): Layer[] => layers.filter((l) => !l.hidden && (l.kind === "image" || l.kind === "text" || l.kind === "ink"));

/** What a page looks like now: another value means that it has to be read again. */
export const pageMark = (p: PageState): string => `${p.key}|${p.image}|${p.ocr ?? ""}|${p.pdfRotate ?? 0}|${p.layers.length}`;

/** Reads the page if nobody has yet; that takes a moment for a scan. */
export async function readPage(docId: string, key: string): Promise<ReadPage> {
  // A page that can't be read still belongs in the file.
  const ocr = await docs.pageText(docId, key).catch(() => null);
  const state: DocState = await docs.state(docId);
  const p = state.pages.find((x) => x.key === key);
  if (!p) throw new Error("the page is gone");
  const hasText = ocr !== null && ocr.text.trim() !== "";
  const own = added(p.layers);
  const file = p.pdfSource ?? state.source;
  if (p.pdfPage !== undefined && file && pdfMode(p) !== "image" && (ocr?.from === "pdf" || !hasText)) {
    const image = p.layers.length > 0 ? (await docs.ensurePageImage(docId, key)).uri : undefined;
    return { key, mark: pageMark(p), hasText, page: { pdf: docs.uri(file), page: p.pdfPage, ...(image ? { image, ...(p.pdfRotate ? { turn: p.pdfRotate } : {}) } : {}), ...(own.length > 0 ? { added: own } : {}) } };
  }
  const pic = await docs.ensurePageImage(docId, key);
  const hidden = p.layers.filter(hides);
  return {
    key,
    mark: pageMark(p),
    hasText,
    ...(ocr?.layout?.wants ? { wants: ocr.layout.wants } : {}),
    page: {
      image: pic.uri,
      width: pic.width,
      height: pic.height,
      ...(hasText && p.ocr ? { text: { uri: docs.uri(p.ocr), ...(p.ocrTurn ? { turn: p.ocrTurn } : {}), ...(hidden.length > 0 ? { hidden } : {}) } } : {}),
      ...(own.length > 0 ? { added: own } : {}),
    },
  };
}
