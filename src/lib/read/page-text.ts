/**
 * The text of a page as people read, select and correct it, and the way between that text and what is
 * printed: which letters stand where, which letter is under a finger, and what was read on the page
 * once somebody has corrected it.
 *
 *   const shown = showText(ocr, "flow");          // shown.text goes on the screen
 *   placesOf(shown, start, end)                   // corners on the page as it lies, fractions
 *   offsetAt(shown, x, y, reach)                  // the letter under a finger
 *   const next = corrected(ocr, shown, typed);    // for docs.setPageText
 */
import { diffText, type OcrPage } from "@freedomscan/core";
import { cellId, documentText, documentWords, toOcrPages, type Bounds, type DocBlock, type DocPage, type TextLine } from "@freedomscan/ocr/documents";
import { turnWords } from "../library/page-geometry.ts";
import type { PageOcr } from "../library/pages.ts";
import type { Rotation } from "../pipeline/plan.ts";

/** `flow`: wrapped lines joined to paragraphs. `lines`: broken where the paper breaks them. */
export type Wrap = "flow" | "lines";

/** A page in a script nobody on this phone can read yet, of which next to nothing was read: numbers, a web address. */
export const isUnread = (ocr: PageOcr | null | undefined): boolean => ocr?.layout?.wants !== undefined && (ocr.text.match(/\p{L}/gu)?.length ?? 0) < 40;

/** What was read on a page, in the shape `@freedomscan/core` works with. */
export function corePage(ocr: PageOcr | null, page: number): OcrPage {
  if (ocr?.layout) {
    const [p] = toOcrPages({ version: 1, pages: [{ ...ocr.layout, page }], languages: ocr.layout.languages, confidence: ocr.layout.confidence });
    if (p) return p;
  }
  const text = ocr?.text ?? "";
  return { page, text, lines: text.split("\n").filter((l) => l.trim()).map((l) => ({ text: l, box: [0, 0, 1, 1], words: [] })), ...(ocr?.languages?.length ? { languages: ocr.languages } : {}) };
}

/** Between the cells of a table and other pieces of one line: wide on the screen, a tab when copied. */
export const GAP = "\u2003";

/** Offsets in the shown text; `end` is exclusive. */
export interface Span {
  start: number;
  end: number;
}
/** What one block or cell of the page says. */
interface Unit extends Span {
  id: string;
}
/** What stands on one printed line. */
export interface Printed extends Span {
  /** Index in `layout.lines`. */
  line: number;
  unit: number;
  /** For every place from `start` to `end` the letter of the line (`Array.from`); -1 for blanks that aren't printed. */
  chars: number[];
  /** Shown line by line: what joins this line to the next one in the paragraph. */
  join?: string;
}
export interface Shown {
  text: string;
  wrap: Wrap;
  page: DocPage;
  units: Unit[];
  printed: Printed[];
}
export interface Spot {
  x: number;
  y: number;
}
/** Top left, top right, bottom right, bottom left of the letters, as fractions of the page as it lies. */
export type Corners = [Spot, Spot, Spot, Spot];

const blank = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);

// The text ----------------------------------------------------------------------------------------

/** Letters of printed lines in the text made from them. Hyphens that were taken out and other small differences are fine. */
function align(text: string, from: number, lines: readonly number[], page: DocPage): Omit<Printed, "unit">[] {
  const out: Omit<Printed, "unit">[] = [];
  let at = from;
  for (const line of lines) {
    const own = Array.from(page.lines[line]?.text ?? "");
    const found: [place: number, char: number, size: number][] = [];
    let p = at;
    let missed = 0;
    own.forEach((c, k) => {
      if (blank(c)) return;
      while (p < text.length && blank(text[p])) p++;
      if (text.startsWith(c, p)) {
        found.push([p, k, c.length]);
        p += c.length;
        return;
      }
      // One letter more or less in the text: go on behind it.
      for (let skip = 1; skip <= 2; skip++) {
        if (!text.startsWith(c, p + skip) || text.slice(p, p + skip).includes("\n")) continue;
        found.push([p + skip, k, c.length]);
        p += skip + c.length;
        return;
      }
      missed++;
    });
    if (found.length === 0 || missed > 0.4 * (missed + found.length)) continue;
    const start = found[0]![0];
    const end = p;
    const chars = new Array<number>(end - start).fill(-1);
    for (const [place, char, size] of found) for (let i = 0; i < size; i++) chars[place - start + i] = char;
    out.push({ line, start, end, chars });
    at = end;
  }
  return out;
}

const isHead = (b: DocBlock): boolean => b.type === "text" && (b.role === "title" || b.role === "heading");
const sizeOf = (b: DocBlock): number => ("style" in b ? b.style.size : 0);

/**
 * What goes between two blocks. An empty line where the page leaves room as well: around titles and
 * tables, between paragraphs, and between rows that are set further apart than the others.
 */
function breaks(blocks: readonly DocBlock[], page: DocPage): string[] {
  const gaps = blocks.map((b, i) => (i > 0 ? b.box[1] - blocks[i - 1]!.box[3] : 0));
  const single = (b: DocBlock): boolean => b.type === "text" && b.lines.length < 2 && !isHead(b);
  // Books only indent the first line of a paragraph: without room between them they still are two.
  const long = (b: DocBlock): boolean => b.type === "text" && b.lines.length > 1 && b.role === "paragraph";
  const rows = gaps.filter((g, i) => i > 0 && g > 0 && single(blocks[i]!) && single(blocks[i - 1]!)).sort((x, y) => x - y);
  const usual = rows[rows.length >> 1] ?? 0;
  return blocks.map((b, i) => {
    const a = blocks[i - 1];
    if (!a) return "";
    const line = Math.min(...[sizeOf(a), sizeOf(b)].filter((v) => v > 0), 0.02 * page.height);
    const gap = gaps[i]!;
    // Columns side by side, and vertical writing.
    if (page.vertical || gap < -line || (long(a) && long(b))) return "\n\n";
    if (single(a) && single(b)) return gap > Math.max(0.8 * line, 1.6 * usual) ? "\n\n" : "\n";
    const inner = Math.max(...[a, b].map((x) => (x.type === "text" && x.lineHeight > 0 ? x.lineHeight - x.style.size : 0)));
    return gap > Math.max(0.4 * line, 1.25 * inner) ? "\n\n" : "\n";
  });
}

/** The cells of a form say what they are for in their first line. They don't belong together like a row of numbers: one below the other. */
const LABELLED = /^[^\n]{1,28}\n/;

export function showText(ocr: PageOcr, wrap: Wrap): Shown | null {
  const page = ocr.layout;
  if (!page) return null;
  let text = "";
  const units: Unit[] = [];
  const printed: Printed[] = [];
  const add = (id: string, own: string, lines: readonly number[]): void => {
    const said = own.replaceAll("\t", GAP);
    const parts = align(said, 0, lines, page);
    const start = text.length;
    const unit = units.length;
    let done = 0;
    parts.forEach((p, i) => {
      text += said.slice(done, p.start);
      printed.push({ ...p, unit, start: text.length, end: text.length + p.end - p.start });
      text += said.slice(p.start, p.end);
      done = p.end;
      const next = parts[i + 1];
      if (wrap === "flow" || !next) return;
      // The paper breaks the line here; the paragraph has a blank or nothing in this place.
      const join = said.slice(p.end, next.start);
      if (join.includes("\n") || join.trim()) return;
      printed[printed.length - 1]!.join = join;
      text += join === "" && /-$/.test(page.lines[p.line]!.text) ? "-\n" : "\n";
      done = next.start;
    });
    text += said.slice(done);
    units.push({ id, start, end: text.length });
  };
  const blocks = page.blocks.filter((b) => (b.type === "table" ? b.cells.some((c) => c.text) : b.text));
  const between = breaks(blocks, page);
  blocks.forEach((b, n) => {
    text += between[n]!;
    if (b.type !== "table") return add(b.id, b.text, b.lines);
    const rows = [...new Set(b.cells.filter((c) => c.text).map((c) => c.row))].sort((x, y) => x - y);
    rows.forEach((row, i) => {
      if (i > 0) text += "\n";
      let column = 0;
      const cells = b.cells.filter((c) => c.row === row && c.text).sort((x, y) => x.column - y.column);
      const form = 2 * cells.filter((c) => c.lines.length > 1 && LABELLED.test(c.text)).length > cells.length;
      cells.forEach((cell, k) => {
        text += form ? (k > 0 ? "\n" : "") : GAP.repeat(Math.max(0, cell.column - column));
        // A cell across two columns is one step.
        column = cell.column + cell.columnSpan - 1;
        add(cellId(b, cell), (form && LABELLED.test(cell.text) ? cell.text.replace(/\s*\n\s*/, GAP) : cell.text).replace(/\s*\n\s*/g, " "), cell.lines);
      });
    });
  });
  return { text, wrap, page, units, printed };
}

/** Titles, which look like titles on the screen as well. */
export function headings({ page, units }: Shown): Span[] {
  const heads = new Set(page.blocks.filter((b) => isHead(b) && b.type === "text" && Array.from(b.text.trim()).length > 1).map((b) => b.id));
  return units.filter((u) => heads.has(u.id)).map(({ start, end }) => ({ start, end }));
}

/** For the clipboard and for files: columns become tabs again. */
export const plain = (text: string): string => text.replaceAll(GAP, "\t").replace(/[ \t]+$/gm, "");

// On the page --------------------------------------------------------------------------------------

/** The page's lines are counted upright; the picture may lie on its side. */
export function lay(p: Spot, page: DocPage): Spot {
  const x = p.x / page.width;
  const y = p.y / page.height;
  return page.rotation === 90 ? { x: y, y: 1 - x } : page.rotation === 180 ? { x: 1 - x, y: 1 - y } : page.rotation === 270 ? { x: 1 - y, y: x } : { x, y };
}
function upright(x: number, y: number, page: DocPage): Spot {
  const [u, v] = page.rotation === 90 ? [1 - y, x] : page.rotation === 180 ? [1 - x, 1 - y] : page.rotation === 270 ? [y, 1 - x] : [x, y];
  return { x: u * page.width, y: v * page.height };
}

const between = (a: Spot, b: Spot, k: number): Spot => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** Letters `from` to `to` (inclusive) of a printed line. */
export function corners(line: TextLine, from: number, to: number, page: DocPage): Corners {
  const [a, b, c, d] = line.quad;
  const k0 = line.spans[2 * from] ?? 0;
  const k1 = Math.max(k0, line.spans[2 * to + 1] ?? 1);
  const cut: Corners = line.vertical ? [between(a, d, k0), between(b, c, k0), between(b, c, k1), between(a, d, k1)] : [between(a, b, k0), between(a, b, k1), between(d, c, k1), between(d, c, k0)];
  return cut.map((p) => lay(p, page)) as Corners;
}

/** Where a piece of the text stands, one shape per printed line. */
export function placesOf(shown: Shown, start: number, end: number): Corners[] {
  return shown.printed.flatMap((p) => {
    if (p.end <= start || p.start >= end) return [];
    let from = Infinity;
    let to = -1;
    for (let i = Math.max(start, p.start); i < Math.min(end, p.end); i++) {
      const k = p.chars[i - p.start]!;
      if (k < 0) continue;
      from = Math.min(from, k);
      to = Math.max(to, k);
    }
    const line = shown.page.lines[p.line];
    return to >= 0 && line ? [corners(line, from, to, shown.page)] : [];
  });
}

/** All printed lines at once, for the marks on the picture. */
export const allPlaces = (shown: Shown): Corners[] => shown.printed.map((p) => corners(shown.page.lines[p.line]!, 0, Array.from(shown.page.lines[p.line]!.text).length - 1, shown.page));

/** The box around some places. */
export function around(places: readonly Corners[]): [number, number, number, number] | null {
  if (places.length === 0) return null;
  const xs = places.flat().map((p) => p.x);
  const ys = places.flat().map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * The letter under a finger; `reach`: how far beside a line still counts, as a fraction of the
 * page's width. The place before the letter, or behind it when the finger is on its second half.
 */
export function offsetAt(shown: Shown, x: number, y: number, reach: number): { printed: Printed; offset: number } | null {
  const { page } = shown;
  const p = upright(x, y, page);
  const far = reach * (page.rotation % 180 === 0 ? page.width : page.height);
  let best: { printed: Printed; d: number } | null = null;
  for (const o of shown.printed) {
    const [x0, y0, x1, y1] = page.lines[o.line]!.bounds;
    const d = Math.hypot(Math.max(0, x0 - p.x, p.x - x1), Math.max(0, y0 - p.y, p.y - y1));
    if (d <= far && (!best || d < best.d)) best = { printed: o, d };
  }
  if (!best) return null;
  const line = page.lines[best.printed.line]!;
  const [a, b, , d] = line.quad;
  const e = line.vertical ? d : b;
  const [dx, dy] = [e.x - a.x, e.y - a.y];
  const k = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const { printed } = best;
  let offset = printed.end;
  for (let i = 0; i < printed.chars.length; i++) {
    const n = printed.chars[i]!;
    if (n >= 0 && k < ((line.spans[2 * n] ?? 0) + (line.spans[2 * n + 1] ?? 1)) / 2) {
      offset = printed.start + i;
      break;
    }
  }
  return { printed, offset };
}

const LETTER = /[\p{L}\p{N}]/u;
const WIDE = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u30ff\uff00-\uffef]/;
const inWord = (c: string | undefined): boolean => c !== undefined && LETTER.test(c) && !WIDE.test(c);

/** The word at a place; Chinese and Japanese have no spaces: the letter itself. */
export function wordAt(text: string, offset: number): Span {
  const at = blank(text[offset]) || offset >= text.length ? Math.max(0, offset - 1) : offset;
  if (!inWord(text[at])) return { start: at, end: Math.min(text.length, at + 1) };
  let start = at;
  let end = at + 1;
  while (inWord(text[start - 1])) start--;
  while (inWord(text[end])) end++;
  return { start, end };
}

/** Whole words at both ends, so that a quick finger doesn't cut one. */
export function wholeWords(text: string, a: number, b: number): Span {
  let start = Math.min(a, b);
  let end = Math.max(a, b);
  while (start > 0 && inWord(text[start - 1]) && inWord(text[start])) start--;
  while (end < text.length && inWord(text[end - 1]) && inWord(text[end])) end++;
  return { start, end };
}

/** Words the reader was not sure of. */
export function unsure(shown: Shown, below = 0.62): Span[] {
  const out: Span[] = [];
  for (const p of shown.printed) {
    const line = shown.page.lines[p.line]!;
    const weak = (i: number): boolean => {
      const k = p.chars[i];
      return k !== undefined && k >= 0 && (line.scores[k] ?? 1) < below && LETTER.test(shown.text[p.start + i]!);
    };
    for (let i = 0; i < p.chars.length; i++) {
      if (!weak(i)) continue;
      const word = wordAt(shown.text, p.start + i);
      const last = out[out.length - 1];
      // Letters side by side are one place to look at.
      if (last && word.start <= last.end) last.end = Math.max(last.end, word.end);
      else out.push(word);
      i = Math.max(i, word.end - p.start - 1);
    }
  }
  return out;
}

// After a correction --------------------------------------------------------------------------------

/**
 * Where places of the old text are in the new one. A piece that starts at a place takes along what
 * was typed right before its first letter, a piece that ends there what was typed right behind it.
 */
function mover(before: string, after: string): { start: (at: number) => number; end: (at: number) => number } {
  const parts = diffText(before, after);
  const find = (at: number, last: boolean): number => {
    let o = 0;
    let n = 0;
    let hit = 0;
    for (const p of parts) {
      if (o === at) {
        if (!last) return n;
        hit = n;
      }
      const size = p.text.length;
      if (p.op !== "ins" && o < at && at < o + size) return p.op === "same" ? n + at - o : n;
      if (p.op !== "ins") o += size;
      if (p.op !== "del") n += size;
    }
    return o === at ? n : hit;
  };
  return { start: (at) => find(at, false), end: (at) => find(at, true) };
}

type Mover = ReturnType<typeof mover>;

/** The same pieces in the new text, one after the other, from `lo` to `hi` without anything left over at the ends. */
function carry(pieces: readonly Span[], move: Mover, lo: number, hi: number): Span[] {
  let at = lo;
  return pieces.map((p, i) => {
    const start = i === 0 ? lo : Math.min(hi, Math.max(at, move.start(p.start)));
    const end = i === pieces.length - 1 ? hi : Math.min(hi, Math.max(start, move.end(p.end)));
    at = end;
    return { start, end };
  });
}

/** A printed line with other letters in the place of `from`…`to`: those that stay keep their place, new ones share the room. */
function relined(line: TextLine, from: number, to: number, text: string): TextLine {
  const old = Array.from(line.text);
  const now = [...old.slice(0, from), ...Array.from(text), ...old.slice(to)];
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  // Typed between two letters that touch: a neighbour makes room.
  if (now.length > head + tail && old.length === head + tail) {
    if (tail > 0) tail--;
    else if (head > 0) head--;
  }
  const fresh = now.length - head - tail;
  const k0 = head > 0 ? (line.spans[2 * head - 1] ?? 0) : 0;
  const k1 = Math.max(k0, tail > 0 ? (line.spans[2 * (old.length - tail)] ?? 1) : 1);
  const spans = line.spans.slice(0, 2 * head);
  for (let i = 0; i < fresh; i++) spans.push(k0 + ((k1 - k0) * i) / fresh, k0 + ((k1 - k0) * (i + 1)) / fresh);
  if (tail > 0) spans.push(...line.spans.slice(2 * (old.length - tail)));
  const scores = [...line.scores.slice(0, head), ...new Array<number>(fresh).fill(1), ...(tail > 0 ? line.scores.slice(old.length - tail) : [])];
  return { ...line, text: now.join(""), spans, scores, confidence: scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length) };
}

/**
 * What was read on the page with somebody's corrections in it, for `docs.setPageText`. `shown` is
 * what they started from, `typed` what is there now.
 */
export function corrected(ocr: PageOcr, shown: Shown, typed: string): PageOcr {
  if (typed === shown.text) return ocr;
  const { page } = shown;
  const move = mover(shown.text, typed);
  const cuts = carry(shown.units, move, 0, typed.length);
  const isBlock = (id: string): boolean => page.blocks.some((b) => b.id === id && b.type === "text");
  /** New texts by unit; a paragraph that was joined to the one above is in `into`. */
  const texts = new Map<string, string>();
  const into = new Map<string, string>();
  const changes = new Map<number, { from: number; to: number; text: string }[]>();
  let above: { id: string; end: number; to: number } | null = null;
  shown.units.forEach((u, n) => {
    const cut = cuts[n]!;
    const own = shown.printed.filter((p) => p.unit === n);
    const parts = carry(own, move, cut.start, cut.end);
    let text = own.length === 0 ? typed.slice(cut.start, cut.end) : "";
    own.forEach((p, i) => {
      const { start, end } = parts[i]!;
      const said = typed.slice(start, end);
      text += said;
      const next = own[i + 1];
      if (next) {
        const gap = typed.slice(end, parts[i + 1]!.start);
        text += p.join !== undefined && gap === shown.text.slice(p.end, next.start) ? p.join : gap;
      }
      if (said === shown.text.slice(p.start, p.end)) return;
      const known = p.chars.filter((k) => k >= 0);
      const list = changes.get(p.line) ?? [];
      list.push({ from: Math.min(...known), to: Math.max(...known) + 1, text: said.replace(/\s+/g, " ").trim() });
      changes.set(p.line, list);
    });
    // Between two paragraphs: empty lines somebody added stay with the upper one, and without any line break they are one.
    if (above) {
      const was = shown.text.slice(above.end, u.start);
      const now = typed.slice(above.to, cut.start);
      if (now !== was) {
        if (now.endsWith(was)) texts.set(above.id, texts.get(above.id)! + now.slice(0, now.length - was.length));
        else if (now.startsWith(was)) text = now.slice(was.length) + text;
        else if (!now.includes("\n") && was.includes("\n") && text && texts.get(above.id) && isBlock(u.id) && isBlock(above.id)) {
          texts.set(above.id, texts.get(above.id)! + now + text);
          into.set(u.id, above.id);
          above = { id: above.id, end: u.end, to: cut.end };
          return;
        } else if (now.trim()) texts.set(above.id, `${texts.get(above.id)!} ${now.trim()}`);
      }
    }
    texts.set(u.id, text);
    above = { id: u.id, end: u.end, to: cut.end };
  });

  const lines = page.lines.map((l, i) => (changes.get(i) ?? []).sort((a, b) => b.from - a.from).reduce((line, c) => relined(line, c.from, c.to, c.text), l));
  const tabs = (s: string): string => s.replaceAll(GAP, "\t");
  const unitOf = (id: string): Unit | undefined => shown.units.find((u) => u.id === id);
  const blocks = page.blocks.flatMap((b): DocBlock[] => {
    if (into.has(b.id)) return [];
    if (b.type === "table") {
      const cells = b.cells.map((c) => {
        const id = cellId(b, c);
        const u = unitOf(id);
        const text = tabs(texts.get(id) ?? "").trim();
        return u && text !== tabs(shown.text.slice(u.start, u.end)) ? { ...c, text } : c;
      });
      return [{ ...b, cells }];
    }
    const said = texts.get(b.id);
    if (said === undefined || tabs(said) === b.text) return [b];
    const more = page.blocks.filter((o) => into.get(o.id) === b.id && o.type !== "table") as Exclude<DocBlock, { type: "table" }>[];
    const joined = [b, ...more];
    const box: Bounds = [Math.min(...joined.map((o) => o.box[0])), Math.min(...joined.map((o) => o.box[1])), Math.max(...joined.map((o) => o.box[2])), Math.max(...joined.map((o) => o.box[3]))];
    const next = { ...b, box, text: said.trim() ? tabs(said) : "", lines: joined.flatMap((o) => o.lines) };
    if (next.type === "text" && next.runs) {
      const { start } = unitOf(b.id)!;
      const base = cuts[shown.units.findIndex((u) => u.id === b.id)]!.start;
      const runs = next.runs.map((r) => ({ ...r, start: move.start(start + r.start) - base, end: move.end(start + r.end) - base })).filter((r) => r.start >= 0 && r.end > r.start && r.end <= next.text.length);
      // Line by line the places count differently; the paragraph keeps its main look.
      if (shown.wrap === "flow") next.runs = runs;
      else delete next.runs;
    }
    return [next];
  });
  // (Somebody looked after this page: it waits for no other reader.)
  const { wants: _done, ...rest } = page;
  const layout: DocPage = { ...rest, lines, blocks };
  const turn = ((360 - page.rotation) % 360) as Rotation;
  return { ...ocr, layout, text: documentText([layout]), words: turnWords(documentWords([layout])[0] ?? [], turn) };
}
