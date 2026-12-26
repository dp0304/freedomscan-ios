/** A text or Markdown file as A4 pages, set with the phone's own fonts. The words go along for the text layer. */
import type { TextLayerWord } from "@freedomscan/pdf";
import { drawText, layoutText, type TextLayout, type TextLine, type TextSpec } from "@freedomscan/studio/paint";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import { saveWithThumb } from "../pictures.ts";
import { checkpoint, ctx2d, EngineFailure, makeCanvas, readBytes, type Ctx2d, type TaskContext } from "../runtime.ts";
import { markdownBlocks, plainBlocks, type TextBlock } from "./text-blocks.ts";
import { decodeText } from "./text-decode.ts";

const DPI = 200;
const mm = (v: number) => (v / 25.4) * DPI;
const PAGE = { width: Math.round(mm(210)), height: Math.round(mm(297)) };
const SIDE = mm(22);
const TOP = mm(22);
const BOTTOM = PAGE.height - mm(20);
const WIDTH = PAGE.width - 2 * SIDE;

/** Letter height of running text (11 pt). */
const EM = (11 / 72) * DPI;
const INK = "#1a1f2b";
const SOFT = "#5b6475";
const LINE = "#d4d9e2";
/** Text of a whole book would keep the phone busy for minutes. */
const MAX_PAGES = 200;

/** Font of `layoutText` runs is given at this size. */
const REF = 100;
/** Top of the letters above the baseline, in em, as `layoutText` places them. */
const ASCENT = 0.88;

const HAN = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** Piece of a block that stays together on one page. */
interface Row {
  height: number;
  /** Space above; dropped at the top of a page. */
  before: number;
  /** Not the last thing on a page (headings). */
  keep?: boolean;
  paint(g: Ctx2d, y: number, words: TextLayerWord[]): void;
  text: string;
  /** The next row goes on in the same paragraph. */
  open?: boolean;
}

/** Words of one line with their boxes; Chinese stays in runs, as the other text layers have it. */
function wordsOf(g: Ctx2d, line: TextLine, size: number, x: number, y: number): TextLayerWord[] {
  const k = size / REF;
  const out: (TextLayerWord & { glue: boolean })[] = [];
  for (const run of line.runs) {
    g.font = run.font;
    for (const m of run.text.matchAll(/\S+/g)) {
      const x0 = x + run.x + g.measureText(run.text.slice(0, m.index)).width * k;
      const x1 = x0 + g.measureText(m[0]).width * k;
      const base = y + run.y;
      const last = out[out.length - 1];
      const starts = m.index === 0;
      // Digits are set one by one: the parts of a number belong together again.
      if (last?.glue && starts && x0 - last.box[2] * PAGE.width < size * 0.08 && !HAN.test(last.text.slice(-1)) && !HAN.test(m[0].slice(0, 1))) {
        last.text += m[0];
        last.box = [last.box[0], last.box[1], x1 / PAGE.width, last.box[3]];
      } else out.push({ text: m[0], box: [x0 / PAGE.width, (base - ASCENT * size) / PAGE.height, x1 / PAGE.width, (base + (1 - ASCENT) * size) / PAGE.height], glue: true });
      out[out.length - 1]!.glue = m.index + m[0].length === run.text.length;
    }
  }
  return out.map(({ text, box }) => ({ text, box }));
}

interface Style extends TextSpec {
  color?: string;
  x: number;
  before: number;
}

/** A paragraph as one row per line. `deco` paints behind or beside each line. */
function paragraph(text: string, s: Style, deco?: (g: Ctx2d, y: number, h: number, first: boolean, last: boolean) => void): Row[] {
  const { color = INK, x, before, ...spec } = s;
  const l: TextLayout = layoutText(text, spec);
  return l.lines.map((line, i): Row => {
    const top = i * l.lineHeight;
    const one: TextLayout = { ...l, lines: [line] };
    const next = l.lines[i + 1];
    return {
      height: l.lineHeight,
      before: i === 0 ? before : 0,
      text: text.slice(line.start, line.end) + (next && /\n/.test(text.slice(line.end, next.start)) ? "\n" : next && next.start > line.end ? " " : ""),
      ...(next ? { open: true } : {}),
      paint(g, y, words) {
        deco?.(g, y, l.lineHeight, i === 0, !next);
        drawText(g, one, x, y - top, { color });
        words.push(...wordsOf(g, line, spec.size, x, y - top));
      },
    };
  });
}

function table(rows: readonly string[][]): Row[] {
  const columns = Math.max(...rows.map((r) => r.length));
  const pad = EM * 0.45;
  const size = EM * 0.92;
  const spec = (header: boolean): TextSpec => ({ font: "sans", size, lineHeight: 1.45, weight: header ? 600 : 400 });
  // As wide as their text asks for, within what there is.
  const want = Array.from({ length: columns }, (_, c) => Math.min(WIDTH * 0.6, Math.max(EM * 2, ...rows.map((r, i) => layoutText(r[c] ?? "", spec(i === 0)).natural + 2 * pad))));
  const sum = want.reduce((a, b) => a + b, 0);
  const widths = want.map((w) => (w * WIDTH) / Math.max(sum, WIDTH * 0.6));
  return rows.map((r, i): Row => {
    const set = widths.map((w, c) => layoutText(r[c] ?? "", { ...spec(i === 0), maxWidth: Math.max(EM, w - 2 * pad) }));
    const height = Math.max(...set.map((l) => l.height)) + pad * 1.2;
    return {
      height,
      before: i === 0 ? EM * 0.8 : 0,
      ...(i === 0 ? { keep: true } : {}),
      text: r.join("\t"),
      paint(g, y, words) {
        const total = widths.reduce((a, b) => a + b, 0);
        if (i === 0) {
          g.fillStyle = "#f1f4f9";
          g.fillRect(SIDE, y, total, height);
        }
        g.fillStyle = LINE;
        if (i === 0) g.fillRect(SIDE, y, total, 2);
        g.fillRect(SIDE, y + height - 2, total, 2);
        let x = SIDE;
        for (const [c, l] of set.entries()) {
          drawText(g, l, x + pad, y + pad * 0.6, { color: INK });
          for (const line of l.lines) words.push(...wordsOf(g, line, size, x + pad, y + pad * 0.6));
          x += widths[c]!;
        }
      },
    };
  });
}

const HEADING = [1.75, 1.42, 1.2, 1.08, 1, 1];

function rowsOf(b: TextBlock): Row[] {
  switch (b.kind) {
    case "heading": {
      const size = EM * HEADING[b.level - 1]!;
      return paragraph(b.text, { font: "sans", size, weight: 700, lineHeight: 1.4, maxWidth: WIDTH, x: SIDE, before: size * 0.9 }).map((r) => ({ ...r, keep: true }));
    }
    case "text":
      return paragraph(b.text, { font: "sans", size: EM, lineHeight: 1.65, maxWidth: WIDTH, x: SIDE, before: EM * 0.75 });
    case "item": {
      const x = SIDE + EM * (1.5 + b.depth * 1.5);
      const rows = paragraph(b.text, { font: "sans", size: EM, lineHeight: 1.6, maxWidth: PAGE.width - SIDE - x, x, before: EM * 0.3 });
      const mark = layoutText(b.marker, { font: "sans", size: EM, lineHeight: 1.6 });
      const first = rows[0]!;
      const { paint } = first;
      rows[0] = {
        ...first,
        text: `${b.marker} ${first.text}`,
        paint(g, y, words) {
          drawText(g, mark, x - EM * 0.5 - mark.natural, y, { color: SOFT });
          paint.call(first, g, y, words);
        },
      };
      return rows;
    }
    case "quote":
      return paragraph(b.text, { font: "sans", size: EM, lineHeight: 1.65, maxWidth: WIDTH - EM * 1.2, x: SIDE + EM * 1.2, before: EM * 0.75, color: SOFT }, (g, y, h) => {
        g.fillStyle = LINE;
        g.fillRect(SIDE, y, EM * 0.22, h + 1);
      });
    case "code":
      return paragraph(b.text || " ", { font: "mono", size: EM * 0.82, lineHeight: 1.5, maxWidth: WIDTH - EM * 1.6, x: SIDE + EM * 0.8, before: EM * 1.2 }, (g, y, h, first, last) => {
        const pad = EM * 0.5;
        g.fillStyle = "#f4f6fa";
        g.fillRect(SIDE, y - (first ? pad : 0), WIDTH, h + (first ? pad : 0) + (last ? pad : 0) + 1);
      });
    case "table":
      return table(b.rows);
    case "rule":
      return [
        {
          height: 3,
          before: EM * 1.1,
          text: "",
          paint(g, y) {
            g.fillStyle = LINE;
            g.fillRect(SIDE, y, WIDTH, 3);
          },
        },
      ];
  }
}

export interface TextPage extends EnginePicture {
  dpi: number;
  words: TextLayerWord[];
  text: string;
}

export async function textPages(p: { uri: string; title: string; markdown: boolean }, ctx: TaskContext): Promise<TextPage[]> {
  const source = decodeText(await readBytes(p.uri)).replace(/^\ufeff/, "").replaceAll("\0", "");
  const blocks = p.markdown ? markdownBlocks(source) : plainBlocks(source);
  if (blocks.length === 0) throw new EngineFailure("damaged", "the file has no text");
  const rows = blocks.flatMap(rowsOf);

  const pages: { row: Row; y: number }[][] = [[]];
  let y = TOP;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    let page = pages[pages.length - 1]!;
    let top = page.length === 0 ? y : y + row.before;
    // A heading takes the first lines after it along.
    let need = row.height;
    for (let j = i; rows[j]?.keep && rows[j + 1]; j++) need += rows[j + 1]!.before + rows[j + 1]!.height;
    if (top + need > BOTTOM && page.length > 0) {
      if (pages.length === MAX_PAGES) break;
      pages.push((page = []));
      top = TOP;
    }
    page.push({ row, y: top });
    y = top + row.height;
  }

  const out: TextPage[] = [];
  for (const [i, page] of pages.entries()) {
    await checkpoint(ctx);
    const canvas = makeCanvas(PAGE.width, PAGE.height);
    const g = ctx2d(canvas);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    const words: TextLayerWord[] = [];
    let text = "";
    for (const { row, y: at } of page) {
      row.paint(g, at, words);
      text += row.text + (row.open ? "" : "\n");
    }
    out.push({ ...(await saveWithThumb(canvas, "text", 0.92)), dpi: DPI, words, text: text.trim() });
    ctx.progress((i + 1) / pages.length);
  }
  return out;
}
