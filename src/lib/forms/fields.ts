/**
 * The fields of a fillable PDF on the pages of a document as they lie now. What they are asked and answered
 * is `@freedomscan/core/sheet`. Pure.
 */
import { answeredBoxes } from "@freedomscan/core/sheet";
import type { FormField } from "@freedomscan/pdf";
import { turnWords } from "../library/page-geometry.ts";
import type { PageOcr, PageState } from "../library/pages.ts";

const isPageOf = (p: Pick<PageState, "pdfPage" | "pdfSource">): boolean => p.pdfPage !== undefined && !p.pdfSource;

/** The fields as they lie on page `n` (from 1) of the document, which may have been moved and turned since the import. Their order stays: they are named by it. */
export function fieldsOn(fields: readonly FormField[], page: Pick<PageState, "pdfPage" | "pdfSource" | "pdfRotate">, n: number): FormField[] {
  if (!isPageOf(page)) return [];
  const own = page.pdfPage! + 1;
  // Places on other pages stay in the list as well, on no page at all.
  return fields.map((f) => ({ ...f, places: (f.places ?? []).map((p) => (p.page === own ? { ...p, page: n, box: turnWords([{ text: "", box: p.box }], page.pdfRotate ?? 0)[0]!.box } : { ...p, page: 0 })) }));
}

/** What is printed on a page, without what stands in its fields: that is no label of anything. */
export function printOnly(ocr: PageOcr, fields: readonly FormField[], n: number): PageOcr {
  const boxes = answeredBoxes(fields, n);
  if (boxes.length === 0) return ocr;
  const inField = (x: number, y: number) => boxes.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
  const words = ocr.words.filter((w) => !inField((w.box[0] + w.box[2]) / 2, (w.box[1] + w.box[3]) / 2));
  const layout = ocr.layout && { ...ocr.layout, lines: ocr.layout.lines.filter((l) => !inField((l.bounds[0] + l.bounds[2]) / 2 / ocr.layout!.width, (l.bounds[1] + l.bounds[3]) / 2 / ocr.layout!.height)) };
  return { ...ocr, words, ...(layout ? { layout } : {}) };
}
