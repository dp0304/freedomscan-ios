/**
 * Changing words on a scan. Here: which letters of which printed line an edit of the text means, how
 * far that line may grow, and what was read on the page afterwards. The pixels are the engine's work
 * (`words.set`).
 *
 *   const { jobs, skipped } = planWords(ocr.layout, edits);
 *   const { picture, lines } = await engine.call("words.set", { uri, jobs });
 *   const text = rewritten(ocr, edits, lines);
 */
import type { TextEdit } from "@freedomscan/core";
import { blockText, documentText, documentWords, type DocBlock, type DocPage, type TextLine } from "@freedomscan/ocr/documents";
import type { Box } from "@freedomscan/schema";
import type { PageOcr } from "../library/pages.ts";

export type LineAlign = "left" | "center" | "right";
/** A corner as fractions of the page. */
export type Corner = [x: number, y: number];

export interface LineEdit {
  id: string;
  /** Characters of the line (`Array.from`), end exclusive. */
  from: number;
  to: number;
  after: string;
}
export interface LineJob {
  /** Index in `layout.lines`. */
  line: number;
  /** Top left, top right, bottom right, bottom left of the text. */
  quad: [Corner, Corner, Corner, Corner];
  text: string;
  /** Start and end of every character along the line, 0..1. */
  spans: number[];
  /** From left to right, without overlaps. */
  edits: LineEdit[];
  align: LineAlign;
  /** A stamp lies over the line: letters that need not move stay under it. */
  still?: boolean;
  /** Height of the letters (one em) as a fraction of the page's height, where the reader knows it. */
  size?: number;
  /** The line may reach from … to, as fractions of the page's width. */
  room: [number, number];
  /** Into the margin of the page, rather than letters nobody can read. */
  edge?: [number, number];
}
export interface LineDone {
  line: number;
  text: string;
  quad: LineJob["quad"];
  spans: number[];
}
export interface WordPlan {
  jobs: LineJob[];
  /** Ids of edits that have no printed line of their own (vertical writing, text from elsewhere). */
  skipped: string[];
}

/** Text of a page as the edits count it. */
export const layoutText = (page: DocPage): string => page.blocks.map(blockText).filter(Boolean).join("\n");

/** Where each printed line starts in the text of its page; -1: not there as a whole. */
function lineOffsets(page: DocPage, text: string): number[] {
  let cursor = 0;
  return page.lines.map((l) => {
    let at = text.indexOf(l.text, cursor);
    if (at < 0) at = text.indexOf(l.text);
    if (at >= 0) cursor = at + l.text.length;
    return at;
  });
}

const chars = (s: string): number => Array.from(s).length;
const middle = (l: TextLine): number => (l.bounds[1] + l.bounds[3]) / 2;
const high = (l: TextLine): number => l.bounds[3] - l.bounds[1];
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

/** What stands in columns of amounts; dates and times do not. */
const amount = (s: string): boolean => /^[\s\d.,:%()+\-−$€£¥￥元圆NTRMBUSDHKJPYEUR]+$/.test(s) && !/\d[-:]\d|\d\.\d+\.\d/.test(s);

/** Amounts stand under each other at the right, titles in the middle; everything else starts at the left. */
export function alignOf(page: DocPage, line: TextLine): LineAlign {
  const [x0, , x1] = line.bounds;
  const h = high(line);
  const mid = (x0 + x1) / 2;
  const others = page.lines.filter((o) => o !== line && !o.vertical && Math.abs(middle(o) - middle(line)) > 0.6 * h && Math.abs(middle(o) - middle(line)) < 14 * h);
  let [left, right, both, centred] = [0, 0, 0, 0];
  for (const { bounds: [a, , b] } of others) {
    const dl = Math.abs(a - x0), dr = Math.abs(b - x1), dc = Math.abs((a + b) / 2 - mid);
    // Lines of about the same length nearly share their left edge as well: the middle has to fit much better.
    if (dc < 0.4 * h && dl > 0.2 * h && dc < 0.35 * dl) centred++;
    else if (dl <= 0.35 * h) dr <= 0.3 * h ? both++ : left++;
    else if (dr <= 0.3 * h) right++;
  }
  const narrow = x1 - x0 < 0.4 * page.width;
  // Amounts with as many figures as their neighbours share both edges: they still are a column of amounts.
  if (narrow && amount(line.text) && right + both >= 2 && right >= left) return "right";
  if (narrow && left === 0 && right > 0 && right + both >= 2) return "right";
  if (centred >= 2 && centred > left + both) return "center";
  if (left + both > 0) return "left";
  return near(mid, page.width / 2, 0.02 * page.width) && x0 > 0.2 * page.width && x1 - x0 < 0.6 * page.width ? "center" : "left";
}

/** Up to the next text on the same row, a printed border, or the margin of the page (`edge`: into the margin). */
function roomOf(page: DocPage, line: TextLine): { room: [number, number]; edge: [number, number] } {
  const [x0, y0, x1, y1] = line.bounds;
  const h = y1 - y0;
  const row = page.lines.filter((o) => o !== line && Math.min(o.bounds[3], y1) - Math.max(o.bounds[1], y0) > 0.4 * Math.min(h, high(o)));
  const right = Math.min(...row.filter((o) => o.bounds[0] >= x1 - 0.3 * h).map((o) => o.bounds[0] - 0.5 * h), Infinity);
  const left = Math.max(...row.filter((o) => o.bounds[2] <= x0 + 0.3 * h).map((o) => o.bounds[2] + 0.5 * h), -Infinity);
  const flat = page.lines.filter((o) => !o.vertical);
  const text = { x0: Math.min(...flat.map((o) => o.bounds[0])), x1: Math.max(...flat.map((o) => o.bounds[2])) };
  // Printed lines are borders. A table without them has blank columns that a long entry may use.
  const upright = (page.rules ?? []).filter((r) => Math.abs(r.x1 - r.x0) < 0.2 * h && Math.min(r.y0, r.y1) < y1 && Math.max(r.y0, r.y1) > y0).map((r) => (r.x0 + r.x1) / 2);
  const cells = page.blocks.flatMap((b) => (b.type === "table" ? b.cells.filter((c) => c.box[1] <= middle(line) && c.box[3] >= middle(line)) : []));
  const walls = [...upright, ...cells.flatMap((c) => [...(c.borders.left ? [c.box[0]] : []), ...(c.borders.right ? [c.box[2]] : [])])];
  const wallRight = Math.min(...walls.filter((x) => x > x1 - 0.2 * h), Infinity) - 0.2 * h;
  const wallLeft = Math.max(...walls.filter((x) => x < x0 + 0.2 * h), -Infinity) + 0.2 * h;
  const most = [Math.max(left, wallLeft, page.width * 0.015), Math.min(right, wallRight, page.width * 0.985)] as const;
  // The margins of a page are alike: where its lines are short, there is more room than the longest of them takes.
  const to = Math.min(most[1], Math.max(text.x1 + 0.3 * h, x1, page.width - text.x0));
  const from = Math.max(most[0], Math.min(text.x0 - 0.3 * h, x0, page.width - text.x1));
  const share = (a: number, b: number): [number, number] => [Math.min(a, x0) / page.width, Math.max(b, x1) / page.width];
  return { room: share(from, to), edge: share(...most) };
}

/** Splits a new text over two printed lines in proportion to what was there, between words if it can. */
function shareOut(after: string, parts: readonly number[]): string[] {
  const all = Array.from(after);
  const sum = parts.reduce((a, b) => a + b, 0) || 1;
  const out: string[] = [];
  let at = 0;
  let done = 0;
  parts.forEach((n, i) => {
    done += n;
    let to = i === parts.length - 1 ? all.length : Math.round((all.length * done) / sum);
    if (i < parts.length - 1) {
      for (let d = 0; d < 9; d++) {
        const cut = [to + d, to - d].find((k) => k > at && k < all.length && all[k - 1] === " ");
        if (cut !== undefined) {
          to = cut;
          break;
        }
      }
    }
    out.push(all.slice(at, to).join("").trimEnd());
    at = to;
  });
  return out;
}

export const stamped = (page: DocPage, l: Pick<TextLine, "bounds">): boolean => page.blocks.some((b) => b.type === "stamp" && b.box[0] < l.bounds[2] && b.box[2] > l.bounds[0] && b.box[1] < l.bounds[3] && b.box[3] > l.bounds[1]);

export function planWords(page: DocPage, edits: readonly TextEdit[]): WordPlan {
  const text = layoutText(page);
  const offsets = lineOffsets(page, text);
  const byLine = new Map<number, LineEdit[]>();
  const skipped: string[] = [];
  for (const e of edits) {
    if (e.after === null) continue;
    if (text.slice(e.start, e.end) !== e.before) {
      skipped.push(e.id);
      continue;
    }
    const parts = page.lines.flatMap((l, line) => {
      const at = offsets[line]!;
      if (at < 0) return [];
      const inside = e.start === e.end ? e.start >= at && e.start <= at + l.text.length : e.start < at + l.text.length && e.end > at;
      return inside ? [{ line, l, from: Math.max(0, e.start - at), to: Math.min(l.text.length, e.end - at) }] : [];
    });
    const here = e.start === e.end ? parts.slice(0, 1) : parts;
    // A place that no line covers completely (a word cut by a hyphen) can't be found on the paper.
    const covered = here.reduce((n, p) => n + p.to - p.from, 0);
    if (page.rotation !== 0 || here.length === 0 || here.some((p) => p.l.vertical) || covered < e.before.replace(/\s/g, "").length * 0.98) {
      skipped.push(e.id);
      continue;
    }
    const words = here.length > 1 ? shareOut(e.after, here.map((p) => p.to - p.from)) : [e.after.replace(/\s*\n\s*/g, " ")];
    here.forEach((p, i) => {
      const list = byLine.get(p.line) ?? [];
      list.push({ id: e.id, from: chars(p.l.text.slice(0, p.from)), to: chars(p.l.text.slice(0, p.to)), after: words[i]! });
      byLine.set(p.line, list);
    });
  }
  const jobs = [...byLine].map(([line, list]): LineJob => {
    const l = page.lines[line]!;
    const sorted = list.sort((a, b) => a.from - b.from || a.to - b.to).filter((e, i, all) => i === 0 || e.from >= all[i - 1]!.to);
    return {
      line,
      quad: l.quad.map((p): Corner => [p.x / page.width, p.y / page.height]) as LineJob["quad"],
      text: l.text,
      spans: l.spans,
      edits: sorted,
      ...(stamped(page, l) ? { align: "left", still: true } : { align: alignOf(page, l) }),
      ...(l.style ? { size: l.style.size / page.height } : {}),
      ...roomOf(page, l),
    };
  });
  return { jobs, skipped };
}

// What stands there afterwards -------------------------------------------------------------------

/** Characters `from`…`from + n` of a printed line, as fractions of the page. */
function boxOn(line: Pick<LineDone, "quad" | "spans">, from: number, n: number): Box {
  const [a, b, c, d] = line.quad;
  const along = (p: Corner, q: Corner, k: number): Corner => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  const k0 = line.spans[2 * from] ?? 1, k1 = n > 0 ? (line.spans[2 * (from + n) - 1] ?? 1) : k0;
  const corners = [along(a, b, k0), along(a, b, k1), along(d, c, k1), along(d, c, k0)];
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Where the new words stand on the page (a point where words were taken away). */
export function placesOf(jobs: readonly LineJob[], done: readonly LineDone[]): { id: string; box: Box }[] {
  return jobs.flatMap((job) => {
    const line = done.find((d) => d.line === job.line);
    if (!line) return [];
    let shift = 0;
    return job.edits.map((e) => {
      const n = chars(e.after);
      const from = e.from + shift;
      shift += n - (e.to - e.from);
      return { id: e.id, box: boxOn(line, from, n) };
    });
  });
}

/** Where pieces of the text stand on the page now, one box per printed line. */
export function spotsOf(page: DocPage, pieces: readonly { id: string; start: number; end: number }[]): { id: string; box: Box }[] {
  const text = layoutText(page);
  const offsets = lineOffsets(page, text);
  return pieces.flatMap(({ id, start, end }) =>
    page.lines.flatMap((l, i) => {
      const at = offsets[i]!;
      if (at < 0 || start >= at + l.text.length || end <= at) return [];
      const from = chars(l.text.slice(0, Math.max(0, start - at))), to = chars(l.text.slice(0, Math.min(l.text.length, end - at)));
      const quad = l.quad.map((p): Corner => [p.x / page.width, p.y / page.height]) as LineJob["quad"];
      return to > from ? [{ id, box: l.vertical ? ([l.bounds[0] / page.width, l.bounds[1] / page.height, l.bounds[2] / page.width, l.bounds[3] / page.height] as Box) : boxOn({ quad, spans: l.spans }, from, to - from) }] : [];
    }),
  );
}

export interface PrintedLine {
  /** Offsets in the text of the page. */
  start: number;
  end: number;
  text: string;
  box: Box;
}

/** The printed lines of a page that can be written anew, in reading order, with the corners of each. */
export function printedLines(page: DocPage): (PrintedLine & { line: number; quad: LineJob["quad"] })[] {
  if (page.rotation !== 0) return [];
  const offsets = lineOffsets(page, layoutText(page));
  return page.lines.flatMap((l, line) => {
    const start = offsets[line]!;
    if (start < 0 || l.vertical || !l.text.trim()) return [];
    const part = (p: { x: number; y: number }): Corner => [p.x / page.width, p.y / page.height];
    return [{ line, start, end: start + l.text.length, text: l.text, box: boxOf(page, l), quad: l.quad.map(part) as LineJob["quad"] }];
  });
}

const boxOf = (page: DocPage, l: TextLine): Box => [l.bounds[0] / page.width, l.bounds[1] / page.height, l.bounds[2] / page.width, l.bounds[3] / page.height];

/** The printed line under a finger, with a little room around it. */
export function lineAt(page: DocPage, x: number, y: number): PrintedLine | null {
  const offsets = lineOffsets(page, layoutText(page));
  const [px, py] = [x * page.width, y * page.height];
  let best: { i: number; far: number } | null = null;
  page.lines.forEach((l, i) => {
    if (offsets[i]! < 0 || l.vertical || !l.text.trim()) return;
    const [x0, y0, x1, y1] = l.bounds;
    const room = 0.45 * (y1 - y0);
    const far = Math.max(0, x0 - px, px - x1) + Math.max(0, y0 - py, py - y1);
    if (far <= room && (!best || far < best.far)) best = { i, far };
  });
  const hit = best as { i: number } | null;
  if (!hit) return null;
  const l = page.lines[hit.i]!;
  const start = offsets[hit.i]!;
  return { start, end: start + l.text.length, text: l.text, box: boxOf(page, l) };
}

function applyTo(text: string, at: number, edits: readonly TextEdit[]): string {
  let out = "";
  let from = 0;
  for (const e of edits.filter((x) => x.after !== null && x.start >= at && x.end <= at + text.length).sort((a, b) => a.start - b.start)) {
    if (e.start - at < from) continue;
    out += text.slice(from, e.start - at) + e.after;
    from = e.end - at;
  }
  return out + text.slice(from);
}

/** What was read on the page with the edits in it, so that it need not be read again. */
export function rewritten(ocr: PageOcr, edits: readonly TextEdit[], done: readonly LineDone[]): PageOcr | null {
  const page = ocr.layout;
  if (!page) return null;
  const changed = new Map(done.map((d) => [d.line, d]));
  const lines = page.lines.map((l, i): TextLine => {
    const d = changed.get(i);
    if (!d) return l;
    const quad = d.quad.map(([x, y]) => ({ x: x * page.width, y: y * page.height })) as TextLine["quad"];
    const xs = quad.map((p) => p.x), ys = quad.map((p) => p.y);
    return { ...l, text: d.text, spans: d.spans, scores: Array.from(d.text, () => 1), quad, bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  let at = 0;
  const blocks = page.blocks.map((b): DocBlock => {
    const text = blockText(b);
    if (!text) return b;
    const start = at;
    at += text.length + 1;
    if (b.type !== "table") return { ...b, text: applyTo(b.text, start, edits) };
    // Cells follow each other as they do in `blockText`: tabs between them, a line per row.
    const rows = text.split("\n");
    let row = start;
    const cells = b.cells.map((c) => ({ ...c }));
    rows.forEach((r, y) => {
      let x = row;
      r.split("\t").forEach((_, col) => {
        const cell = cells.find((c) => c.row === y && c.column === col);
        const flat = r.split("\t")[col]!;
        if (cell && flat) {
          const next = applyTo(flat, x, edits);
          if (next !== flat) cell.text = next;
        }
        x += flat.length + 1;
      });
      row += r.length + 1;
    });
    return { ...b, cells };
  });
  const layout: DocPage = { ...page, lines, blocks };
  return { ...ocr, layout, text: documentText([layout]), words: documentWords([layout])[0] ?? [] };
}
