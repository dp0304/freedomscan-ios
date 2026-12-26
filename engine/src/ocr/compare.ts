/** Two documents side by side: the words one of them has and the other one doesn't. */
import { compareDocuments, type Change, type Fit } from "@freedomscan/core/compare";
import type { OcrLine, OcrPage } from "@freedomscan/core";
import { searchFold } from "@freedomscan/core";
import { toComparePages } from "@freedomscan/ocr/documents";
import { PAGE_UNITS, type TextLayer } from "@freedomscan/studio/types";
import { visibleText } from "../../../src/lib/library/page-geometry.ts";
import type { ComposeText } from "../../../src/lib/library/doc-engine.ts";
import type { PageOcr } from "../../../src/lib/library/pages.ts";
import { withLayout } from "../../../src/lib/words/layout.ts";
import { checkpoint, readFile, type TaskContext } from "../runtime.ts";

export interface ComparePage {
  /** Upright pixels of the page as it is shown. */
  width: number;
  height: number;
  /** What was read on it: the file, or the text itself. Missing: nothing was. */
  text?: ComposeText;
  read?: PageOcr;
  /** Words people put on the page themselves. */
  typed?: TextLayer[];
}

export interface CompareParams {
  a: ComparePage[];
  b: ComparePage[];
}

export interface CompareResult {
  changes: Change[];
  /** Share of the words that both have, 0..1. */
  alike: number;
  words: { a: number; b: number };
  pages: { a: number; b: number };
  /** Pages (1-based) without a word: they are empty, or nobody could read them. */
  blank: { a: number[]; b: number[] };
  /** Words that were read from a picture, not taken from a file: any of them may have been misread. */
  read: { a: boolean; b: boolean };
  /** Pages (1-based) of the first and the second paper that belong together. */
  beside: [number, number][];
  over: Fit[];
}

const EMPTY = (page: number): OcrPage => ({ page, text: "", lines: [] });

/** What was typed onto a page, one line of it for each printed one. Forms keep their answers in the text of the page too: those are there already. */
function typedLines(p: ComparePage, known: readonly OcrLine[]): OcrLine[] {
  const high = (PAGE_UNITS * p.height) / Math.max(1, p.width);
  return (p.typed ?? []).flatMap((l) => {
    const rows = l.text.split("\n");
    const [left, top] = [(l.cx - l.w / 2) / PAGE_UNITS, (l.cy - l.h / 2) / high];
    const [w, h] = [l.w / PAGE_UNITS, l.h / high / rows.length];
    return rows.flatMap((text, i): OcrLine[] => {
      const said = searchFold(text).replace(/\s+/g, "");
      if (!said) return [];
      const y = top + i * h;
      const there = known.some((k) => k.box && k.box[1] < y + h && y < k.box[3] && k.box[0] < left + w && left < k.box[2] && searchFold(k.text).replace(/\s+/g, "").includes(said));
      return there ? [] : [{ text, box: [Math.max(0, left), Math.max(0, y), Math.min(1, left + w), Math.min(1, y + h)], words: [] }];
    });
  });
}

async function paper(pages: readonly ComparePage[], ctx: TaskContext, tell: () => void): Promise<{ pages: OcrPage[]; exact: boolean }> {
  const out: OcrPage[] = [];
  let exact = true;
  for (const [i, p] of pages.entries()) {
    const kept = p.read ?? (p.text ? (JSON.parse(new TextDecoder().decode(await readFile(p.text.uri))) as PageOcr) : null);
    let page = EMPTY(i + 1);
    if (kept) {
      if (kept.from !== "pdf" && kept.words.length > 0) exact = false;
      const seen = p.read ? kept : visibleText(kept, p.text?.turn, p.text?.hidden ?? [], p.width, p.height);
      const { layout } = withLayout(seen, p);
      if (layout) page = toComparePages({ version: 1, pages: [{ ...layout, page: i + 1 }], languages: layout.languages, confidence: layout.confidence })[0] ?? page;
    }
    out.push({ ...page, lines: [...page.lines, ...typedLines(p, page.lines)] });
    tell();
    await checkpoint(ctx);
  }
  return { pages: out, exact };
}

async function find({ a, b }: CompareParams, ctx: TaskContext): Promise<CompareResult> {
  const all = a.length + b.length + 1;
  let done = 0;
  const tell = () => ctx.progress(++done / all);
  const [first, second] = [await paper(a, ctx, tell), await paper(b, ctx, tell)];
  const { beside, ...found } = compareDocuments(first.pages, second.pages, { exact: { a: first.exact, b: second.exact } });
  const silent = (pages: readonly OcrPage[]) => pages.filter((p) => !p.lines.some((l) => l.text.trim())).map((p) => p.page);
  return { ...found, pages: { a: a.length, b: b.length }, blank: { a: silent(first.pages), b: silent(second.pages) }, read: { a: !first.exact, b: !second.exact }, beside: [...beside] };
}

export const compareTasks = { "differ.find": find };
