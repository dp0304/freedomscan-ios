/**
 * Pages that came with their words (a PDF, a text file) have no lines and paragraphs. This puts the
 * words together again, so that whatever works on a scanned page works on them.
 */
import type { Bounds, DocBlock, DocPage, TextLine } from "@freedomscan/ocr";
import type { PageOcr } from "../library/pages.ts";

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
const cjkAt = (s: string, i: number): boolean => CJK.test(s.at(i) ?? "");
const middle = (list: readonly number[]): number => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/** Letters are not equally wide; good enough to find the gap between two of them. */
const widthOf = (ch: string): number => (CJK.test(ch) ? 2 : /[ijl1.,:;'’|!()[\]\s]/.test(ch) ? 0.55 : /[ftrI-]/.test(ch) ? 0.75 : /[mwMW@%]/.test(ch) ? 1.6 : /[A-Z]/.test(ch) ? 1.3 : 1);

interface Draft {
  text: string;
  /** Start and end of each character, px. */
  at: number[];
  box: [number, number, number, number];
}

function linesOf(ocr: PageOcr, w: number, h: number): Draft[] {
  const out: Draft[] = [];
  let line: Draft | null = null;
  const words = ocr.words.flatMap((word) => {
    const text = word.text.replace(/\s+/g, " ").trim();
    return text ? [{ text, box: [word.box[0] * w, word.box[1] * h, word.box[2] * w, word.box[3] * h] as Draft["box"] }] : [];
  });
  /** Do two characters follow each other here? A PDF often has a piece for each font: 第 + 一條. */
  const isRun = (i: number): boolean => {
    const [a, b] = [words[i]!, words[i + 1]];
    return a.text.length > 1 || (b !== undefined && b.box[0] - a.box[2] < 0.2 * (a.box[3] - a.box[1]) && b.box[0] >= a.box[0] && b.box[1] < a.box[3] && a.box[1] < b.box[3]);
  };
  /** Characters since the last blank. */
  let run = 0;
  for (const [i, { text, box }] of words.entries()) {
    const [x0, y0, x1, y1] = box;
    const tall = y1 - y0;
    if (line) {
      const b: Draft["box"] = line.box;
      const gap = x0 - b[2];
      const overlap = Math.min(b[3], y1) - Math.max(b[1], y0);
      if (overlap < 0.5 * Math.min(tall, b[3] - b[1]) || gap < -0.4 * tall || gap > 1.6 * tall) line = null;
      else {
        const cjk = cjkAt(line.text, -1) && cjkAt(text, 0);
        // 第一條　房屋所在地: a blank as wide as a character was typed. 契 約 書 is one word, spaced out.
        const blank = !cjk ? (gap > 0.16 * tall ? " " : "") : gap > 0.5 * tall && run > 1 && isRun(i) ? "\u3000" : "";
        line.text += blank;
        if (blank) line.at.push(b[2], x0);
        if (gap > 0.16 * tall) run = 0;
      }
    }
    if (!line) {
      out.push((line = { text: "", at: [], box: [x0, y0, x1, y1] }));
      run = 0;
    }
    const chars = Array.from(text);
    const sum = chars.reduce((n, c) => n + widthOf(c), 0);
    let x = x0;
    for (const c of chars) {
      const to = x + ((x1 - x0) * widthOf(c)) / sum;
      line.at.push(x, to);
      x = to;
    }
    line.text += text;
    run += text.length;
    line.box = [Math.min(line.box[0], x0), Math.min(line.box[1], y0), Math.max(line.box[2], x1), Math.max(line.box[3], y1)];
  }
  return out;
}

/** Lines that a paragraph was wrapped into belong together. */
function paragraphs(lines: readonly Draft[]): number[][] {
  const out: number[][] = [];
  const high = (l: Draft): number => l.box[3] - l.box[1];
  const rightOf = (l: Draft): number => Math.max(...lines.filter((o) => Math.abs(o.box[0] - l.box[0]) < 3 * high(l) && o.box[0] < l.box[2]).map((o) => o.box[2]));
  lines.forEach((l, i) => {
    const part = out[out.length - 1];
    const last = lines[i - 1];
    if (part && last) {
      const tall = high(last);
      const gap = l.box[1] - last.box[3];
      const left = lines[part[part.length > 1 ? 1 : 0]!]!.box[0];
      const indent = left - l.box[0];
      const sameLeft = Math.abs(indent) < 0.9 * tall || (part.length === 1 && indent > 0 && indent < 2.8 * tall);
      const full = last.box[2] > rightOf(last) - 2.2 * tall;
      if (Math.abs(high(l) - tall) < 0.18 * tall && gap > -0.3 * tall && gap < 0.95 * tall && sameLeft && full) return void part.push(i);
    }
    out.push([i]);
  });
  return out;
}

/** The largest line of the upper half, one in the middle rather than the name beside a logo. */
function titleOf(lines: readonly Draft[], width: number, usual: number): Draft | null {
  const low = Math.max(...lines.map((l) => l.box[3])) / 2;
  let best: { line: Draft; size: number } | null = null;
  for (const line of lines) {
    const tall = line.box[3] - line.box[1];
    if (line.box[1] > low || tall < 1.3 * usual || line.text.length > 60 || (line.text.match(/[\p{L}\p{N}]/gu) ?? []).length < 2) continue;
    const centred = Math.abs((line.box[0] + line.box[2]) / 2 - width / 2) < 0.04 * width && line.box[0] > 0.12 * width;
    const size = tall * (centred ? 1.3 : 1);
    if (!best || size > best.size) best = { line, size };
  }
  return best?.line ?? null;
}

export function withLayout(ocr: PageOcr, size: { width: number; height: number }): PageOcr {
  if (ocr.layout || ocr.words.length === 0) return ocr;
  const { width: w, height: h } = size;
  const drafts = linesOf(ocr, w, h);
  const usual = middle(drafts.map((l) => l.box[3] - l.box[1]));
  const lines = drafts.map((l): TextLine => {
    const [x0, y0, x1, y1] = l.box;
    const wide = Math.max(1, x1 - x0);
    return {
      text: l.text,
      quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
      bounds: l.box,
      confidence: 1,
      vertical: false,
      spans: l.at.map((x) => Math.min(1, Math.max(0, (x - x0) / wide))),
      scores: Array.from(l.text, () => 1),
    };
  });
  const heading = titleOf(drafts, w, usual);
  const blocks = paragraphs(drafts).map((part, i): DocBlock => {
    const own = part.map((n) => drafts[n]!);
    const text = own.reduce((s, l) => (s === "" ? l.text : `${s}${cjkAt(s, -1) && cjkAt(l.text, 0) ? "" : " "}${l.text}`), "");
    const box: Bounds = [Math.min(...own.map((l) => l.box[0])), Math.min(...own.map((l) => l.box[1])), Math.max(...own.map((l) => l.box[2])), Math.max(...own.map((l) => l.box[3]))];
    const tall = own[0]!.box[3] - own[0]!.box[1];
    const title = own.length === 1 && own[0] === heading;
    const big = title || (tall > 1.22 * usual && text.length < 80 && !/[。；;，,、]$/.test(text));
    return {
      id: `w${i}`,
      type: "text",
      role: title ? "title" : big ? "heading" : "paragraph",
      ...(big && !title ? { level: tall > 1.5 * usual ? (1 as const) : (2 as const) } : {}),
      text,
      lines: part,
      box,
      confidence: 1,
      place: { band: 0, column: 0, columns: 1 },
      align: "left",
      style: { size: 0.8 * tall, bold: false, family: "sans" },
      indent: { left: 0, right: 0, first: 0 },
      lineHeight: own.length > 1 ? own[1]!.box[1] - own[0]!.box[1] : 0,
    };
  });
  const layout: DocPage = { page: 1, width: w, height: h, rotation: 0, vertical: false, blocks, lines, languages: ocr.languages ?? [], confidence: 1 };
  // Places in the text are counted in the text of the lines from here on.
  return { ...ocr, text: blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n"), layout };
}
