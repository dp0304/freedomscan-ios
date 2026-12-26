/**
 * Other words on a scan (協改, 糾錯): the old ones are taken off the paper, the rest of the line moves
 * over as it is, and the new ones are set in the typeface, size, weight, colour and softness of the
 * print around them (`../words/look.ts`). `src/lib/words/plan.ts` says which letters of which line.
 */
import { blendText, clearText, type Quad, type RgbaImage, type TextStyle } from "@freedomscan/imaging";
import { across, along, at, finish, inkOf, isWide, keepOthers, styleOf, type Frame } from "@freedomscan/studio/words";
import type { EnginePicture } from "../../../src/lib/library/doc-engine.ts";
import type { Corner, LineDone, LineEdit, LineJob } from "../../../src/lib/words/plan.ts";
import { dropPixels, heldPixels, holdPixels } from "../held.ts";
import { saveWithThumb } from "../pictures.ts";
import { canvasOf, checkpoint, ctx2d, decodeBitmap, imageDataOf, makeCanvas, type Ctx2d, type Task, type TaskContext } from "../runtime.ts";
import { closest, companyOf, isBlank, type Face, type FaceLook, type Letter, type Match } from "../words/look.ts";

export interface WordsSet {
  picture: EnginePicture;
  /** The changed lines as they stand now. */
  lines: LineDone[];
  /** Ids of edits that could not be set on the paper. */
  failed: string[];
}

/** Parts of words, numbers, dates and codes. */
const JOINED = /[A-Za-z\u00c0-\u024f\u0370-\u04ff'’0-9.,:/_-]/;

/** Characters that stay are left on the paper; words and numbers are set as a whole, so that they look like one. */
function tighten(old: readonly string[], e: LineEdit): { from: number; to: number; after: string } {
  const next = Array.from(e.after);
  let a = 0;
  while (a < next.length && e.from + a < e.to && old[e.from + a] === next[a]) a++;
  let b = 0;
  while (b < next.length - a && e.to - b > e.from + a && old[e.to - 1 - b] === next[next.length - 1 - b]) b++;
  if (JOINED.test(old[e.from + a] ?? "") || JOINED.test(next[a] ?? "")) while (a > 0 && JOINED.test(next[a - 1]!)) a--;
  if (JOINED.test(old[e.to - 1 - b] ?? "") || JOINED.test(next[next.length - 1 - b] ?? "")) while (b > 0 && JOINED.test(next[next.length - b]!)) b--;
  return { from: e.from + a, to: e.to - b, after: next.slice(a, next.length - b).join("") };
}

/** Ink along the line: how much stands in each column, and over how many rows. */
interface Columns {
  sum(u: number): number;
  rows(u: number): number;
}
function columnsOf(px: RgbaImage, f: Frame, v0: number, v1: number, style: TextStyle): Columns {
  const ink = inkOf(style);
  const ends = [along(f, 0, 0), along(f, px.width, 0), along(f, 0, px.height), along(f, px.width, px.height)];
  const from = Math.floor(Math.min(...ends)), to = Math.ceil(Math.max(...ends));
  const sum = new Float32Array(to - from + 1), rows = new Uint16Array(to - from + 1);
  for (let i = 0; i < sum.length; i++) {
    for (let v = Math.ceil(v0); v <= v1; v++) {
      const p = at(f, from + i, v);
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= px.width || y >= px.height) continue;
      const s = ink(px.data, (y * px.width + x) * 4);
      if (s > 0) sum[i]! += s, rows[i]!++;
    }
  }
  return { sum: (u) => sum[Math.round(u) - from] ?? 0, rows: (u) => rows[Math.round(u) - from] ?? 0 };
}

/** Top and bottom of the print: up to the first row without ink, so that no stroke is cut in two. */
function band(px: RgbaImage, f: Frame, top: number, bottom: number, u0: number, u1: number, reach: number, style: TextStyle): [number, number] {
  const ink = inkOf(style);
  const row = (v: number): number => {
    let n = 0;
    for (let u = Math.round(u0); u <= u1; u += 2) {
      const p = at(f, u, v);
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x >= 0 && y >= 0 && x < px.width && y < px.height && ink(px.data, (y * px.width + x) * 4) > 0) n++;
    }
    return n;
  };
  const go = (from: number, step: number): number => {
    let best = from, low = Infinity;
    for (let d = 0; d <= reach; d++) {
      const n = row(from + d * step);
      if (n < low) [best, low] = [from + d * step, n];
      if (n === 0) break;
    }
    return best;
  };
  return [go(top, -1), go(bottom, 1)];
}

/** What stands between two places moves by whole pixels: only its ink, the paper stays where it is. */
function carry(out: RgbaImage, px: RgbaImage, bare: RgbaImage, f: Frame, from: number, to: number, v0: number, v1: number, by: number): void {
  const dx = Math.round(by * f.cos), dy = Math.round(by * f.sin);
  const { width: w, height: h } = px;
  const corners = [at(f, from, v0), at(f, to, v0), at(f, to, v1), at(f, from, v1)];
  const xs = corners.map((p) => p.x), ys = corners.map((p) => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const u = along(f, x, y);
      if (u < from || u > to) continue;
      const v = across(f, x, y);
      if (v < v0 || v > v1) continue;
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const p = (y * w + x) * 4, q = (Y * w + X) * 4;
      for (let k = 0; k < 3; k++) {
        const share = px.data[p + k]! / Math.max(1, bare.data[p + k]!);
        if (Math.abs(1 - share) > 0.03) out.data[q + k] = Math.min(255, out.data[q + k]! * share);
      }
    }
  }
}

/**
 * Letters of the lines above and below that reach into this one, where lines stand close or the box of the line
 * is generous: they stay on the paper, and nothing about this line is measured on them. Null: there are none.
 */
function apart(px: RgbaImage, f: Frame, style: TextStyle, area: Quad): { own: RgbaImage; back: (out: RgbaImage) => void } | null {
  const ink = inkOf(style);
  const { width: w, height: h } = px;
  const em = style.size;
  const vs = area.map((p) => across(f, p.x, p.y));
  const v0 = Math.min(...vs, -0.96 * em) - 0.16 * em, v1 = Math.max(...vs, 0.22 * em) + 0.16 * em;
  /** 1: ink that nobody looked at yet, 2: of this line, 3: of another one. */
  const whose = new Uint8Array(w * h);
  for (let i = 0; i < whose.length; i++) if (ink(px.data, 4 * i) > 0) whose[i] = 1;
  const others: number[] = [];
  let near = false;
  for (let i = 0; i < whose.length; i++) {
    if (whose[i] !== 1) continue;
    const part = [i];
    whose[i] = 2;
    let top = Infinity, bottom = -Infinity;
    for (let n = 0; n < part.length; n++) {
      const j = part[n]!, x = j % w, y = (j - x) / w;
      const v = across(f, x, y);
      top = Math.min(top, v), bottom = Math.max(bottom, v);
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) {
        for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) if (whose[Y * w + X] === 1) (whose[Y * w + X] = 2), part.push(Y * w + X);
      }
    }
    const mid = (top + bottom) / 2;
    if (mid > -0.97 * em && mid < 0.3 * em) continue;
    for (const j of part) (whose[j] = 3), others.push(j);
    near ||= bottom > v0 && top < v1;
  }
  if (!near) return null;
  // With the soft edge of the letters, as far as it isn't one of this line.
  for (let n = 0, step = others.length; n < step; n++) {
    const x = others[n]! % w, y = (others[n]! - x) / w;
    for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) if (whose[Y * w + X] === 0) (whose[Y * w + X] = 3), others.push(Y * w + X);
  }
  const own: RgbaImage = { width: w, height: h, data: px.data.slice() };
  for (const i of others) own.data.set(style.paper, 4 * i);
  return {
    own,
    back(out) {
      // A letter that moved to such a place lies on top of what is there.
      for (const i of others) for (let k = 4 * i; k < 4 * i + 3; k++) out.data[k] = out.data[k]! > own.data[k]! - 12 ? px.data[k]! : Math.min(px.data[k]!, out.data[k]!);
    },
  };
}

/** Pages that were made black and white have no grey at their edges: new letters must not have any either. */
function hardEdged(px: RgbaImage, area: Quad, style: TextStyle): boolean {
  const ink = inkOf(style);
  const xs = area.map((p) => p.x), ys = area.map((p) => p.y);
  let jumps = 0, grey = 0;
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(px.height, Math.max(...ys)); y++) {
    let before = 0;
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(px.width, Math.max(...xs)); x++) {
      const v = ink(px.data, 4 * (y * px.width + x));
      if (v > 0 && v < 0.8) grey++;
      if (Math.abs(v - before) >= 0.6) jumps++;
      before = v;
    }
  }
  return jumps > 20 && grey < 0.3 * jumps;
}

const frameOf = ({ baseline, angle }: TextStyle): Frame => ({ x: baseline.x, y: baseline.y, cos: Math.cos((angle * Math.PI) / 180), sin: Math.sin((angle * Math.PI) / 180) });

interface Piece {
  px: RgbaImage;
  letters: Letter[];
  /** Looks that were found in this line, so that its new words match each other. */
  looks: { wide: string; style: TextStyle; look: FaceLook }[];
}

/** A blank between two letters of the line that may become narrower, and by how much it does. */
interface Cut {
  u: number;
  take: number;
}

/**
 * Makes room in a full line the way a typesetter does: a little from every blank, most from the wide
 * ones (after a full-width comma, between words). Letters of one word keep their distance.
 */
function closer(pos: readonly Letter[], e: { from: number; to: number }, ink: Columns, em: number, need: number): Cut[] {
  const cuts: (Cut & { spare: number })[] = [];
  let before = -1;
  pos.forEach((l, i) => {
    if (isBlank(l.text)) return;
    const a = pos[before];
    const same = before < e.from ? i < e.from : before >= e.to;
    if (a && same) {
      const wide = isWide(a.text) || isWide(l.text);
      const mid = Math.round((a.u1 + l.u0) / 2);
      const reach = Math.round(0.3 * em);
      // The blank column nearest to the border, and how far the blank goes from there.
      let u: number | null = null;
      for (let d = 0; d <= reach && u === null; d++) u = ink.rows(mid - d) === 0 ? mid - d : ink.rows(mid + d) === 0 ? mid + d : null;
      if (u !== null && (wide || i - before > 1)) {
        let from = u, to = u;
        while (u - from < em && ink.rows(from - 1) === 0) from--;
        while (to - u < em && ink.rows(to + 1) === 0) to++;
        // Words that stand closer than this read as one.
        const least = wide ? 0.08 * em : 0.27 * em;
        const spare = Math.min(0.42 * em, to - from + 1 - least);
        if (spare > 0) cuts.push({ u: (from + to) / 2, take: 0, spare });
      }
    }
    before = i;
  });
  const all = cuts.reduce((n, c) => n + c.spare, 0);
  const share = all > 0 ? Math.min(1, need / all) : 0;
  return cuts.map(({ u, spare }) => ({ u, take: spare * share }));
}

/**
 * A printed or dotted line close to the words makes them look taller than they are. The reader knows the size
 * from the whole page: where the two are far apart, the words are measured again in the rows with the most ink.
 */
function fitted(px: RgbaImage, f: Frame, tall: number, [u0, u1]: [number, number], size: number, text: string, seen: TextStyle | null): TextStyle | null {
  const far = (s: TextStyle): number => Math.abs(Math.log(s.size / size));
  if (!seen || !(size > 4) || far(seen) < 0.18) return seen;
  const ink = inkOf(seen);
  const half = Math.ceil(tall / 2 + 0.1 * size), high = Math.round(1.12 * size);
  const rows = Array.from({ length: 2 * half + 1 }, (_, i) => {
    let sum = 0;
    for (let u = Math.round(u0); u <= u1; u++) {
      const p = at(f, u, i - half);
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x >= 0 && y >= 0 && x < px.width && y < px.height) sum += ink(px.data, 4 * (y * px.width + x));
    }
    return sum;
  });
  let best = 0, most = -1;
  for (let i = 0; i + high <= rows.length; i++) {
    const sum = rows.slice(i, i + high).reduce((a, b) => a + b, 0);
    if (sum > most) [best, most] = [i, sum];
  }
  const [top, bottom] = [best - half - 0.04 * size, best - half + high + 0.04 * size];
  const again = styleOf(px, [at(f, u0 - 0.06 * size, top), at(f, u1 + 0.06 * size, top), at(f, u1 + 0.06 * size, bottom), at(f, u0 - 0.06 * size, bottom)], text);
  return again && far(again) < 0.6 * far(seen) ? again : seen;
}

/**
 * The face with ink as dark as the letters beside it. On a soft scan thin strokes are paler than what they were
 * printed with, and paler again once new ones are made as soft: the same letters are set anew and held against the paper.
 */
function inked(face: Face, px: RgbaImage, f: Frame, style: TextStyle, pens: Match["pens"], letters: readonly Letter[], beside: readonly number[]): Face {
  if (style.bilevel) return face;
  const em = style.size;
  const full = [0, 1, 2].map((k) => style.paper[k]! - style.color[k]!);
  /** Whether a letter has the ink of the words around the place: a red label tells nothing about its black value. */
  const same = (l: { pen: number; go: number }): boolean => {
    const ink = inkOf({ paper: style.paper, color: [0, 0, 0] });
    const sum = [0, 0, 0];
    for (let u = Math.round(l.pen); u < l.pen + l.go; u++) {
      for (let v = Math.round(-0.9 * em); v < 0.2 * em; v++) {
        const p = at(f, u, v), x = Math.round(p.x), y = Math.round(p.y);
        if (x < 0 || y < 0 || x >= px.width || y >= px.height) continue;
        const q = 4 * (y * px.width + x);
        if (ink(px.data, q) > 0) for (let k = 0; k < 3; k++) sum[k]! += style.paper[k]! - px.data[q + k]!;
      }
    }
    const size = Math.hypot(...sum) * Math.hypot(...full);
    return size > 0 && sum.reduce((n, v, k) => n + v * full[k]!, 0) > 0.993 * size;
  };
  let list = [...pens].map(([i, p]) => ({ text: letters[i]!.text, ...p })).filter(same);
  if (list.length === 0) {
    // None of its kind in this ink: the letters beside the place, whatever they are.
    list = beside.filter((i) => !isBlank(letters[i]!.text)).map((i) => {
      const l = letters[i]!, go = face.measure(l.text).go;
      return { text: l.text, pen: (l.u0 + l.u1 - go) / 2, go };
    }).filter(same);
  }
  if (list.length === 0) return face;
  const [u0, u1, v0, v1] = [Math.min(...list.map((l) => l.pen)), Math.max(...list.map((l) => l.pen + l.go)), -0.95 * em, 0.25 * em];
  const corners = [at(f, u0, v0), at(f, u1, v0), at(f, u1, v1), at(f, u0, v1)];
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x)))), x1 = Math.min(px.width, Math.ceil(Math.max(...corners.map((p) => p.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y)))), y1 = Math.min(px.height, Math.ceil(Math.max(...corners.map((p) => p.y))));
  const w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4) return face;
  const spots: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = along(f, x + x0, y + y0), v = across(f, x + x0, y + y0);
      if (v > v0 && v < v1 && list.some((l) => u >= l.pen && u < l.pen + l.go)) spots.push(y * w + x);
    }
  }
  /** Light that the letters take away, by colour. */
  const taken = (ink: ReturnType<typeof inkOf>, data: ArrayLike<number>, at: (spot: number) => number): number[] => {
    const sum = [0, 0, 0];
    for (const s of spots) if (ink(data, at(s)) > 0) for (let k = 0; k < 3; k++) sum[k]! += style.paper[k]! - data[at(s) + k]!;
    return sum;
  };
  const there = taken(inkOf(style), px.data, (s) => 4 * ((((s - (s % w)) / w) + y0) * px.width + (s % w) + x0));
  const flat: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(4 * w * h) };
  for (let i = 0; i < flat.data.length; i += 4) flat.data.set([...style.paper, 255], i);
  const g = ctx2d(makeCanvas(w, h));
  let own = face;
  for (let turn = 0; turn < 2; turn++) {
    g.clearRect(0, 0, w, h);
    for (const l of list) own.draw(g, { ...f, x: f.x - x0, y: f.y - y0 }, l.pen, l.text);
    const layer = g.getImageData(0, 0, w, h);
    const set = taken(inkOf(style), blendText(flat, { width: w, height: h, data: layer.data }, style).data, (s) => 4 * s);
    const whole = (there[0]! + there[1]! + there[2]!) / Math.max(1, set[0]! + set[1]! + set[2]!);
    if (!(whole > 0.4 && whole < 2.5)) break;
    const share = (k: number): number => Math.min(1.25 * whole, Math.max(0.8 * whole, there[k]! / Math.max(1, set[k]!)));
    const next = own.look.color.map((c, k) => (style.paper[k]! - c) * share(k));
    // Nothing is darker than black: the others stay behind with the colour that is there first, or blue turns violet.
    const most = Math.min(1, ...next.map((v, k) => (v > 0 ? style.paper[k]! / v : 1)));
    const color = next.map((v, k) => Math.round(Math.min(255, style.paper[k]! - v * most))) as [number, number, number];
    own = own.with({ color });
  }
  return own;
}

/** One replacement in a line. Null: there is no print to go by. */
function replace(piece: Piece, job: LineJob, quad: Quad, edit: LineEdit, room: [number, number], edge: [number, number], size: number, g: Ctx2d): Piece | null {
  const { letters } = piece;
  let { px } = piece;
  const e = tighten(letters.map((l) => l.text), edit);
  const old = letters.slice(e.from, e.to).map((l) => l.text).join("");
  if (old === e.after) return piece;
  // Along the quad, before the baseline is known.
  const q0 = { x: (quad[0].x + quad[3].x) / 2, y: (quad[0].y + quad[3].y) / 2 };
  const q1 = { x: (quad[1].x + quad[2].x) / 2, y: (quad[1].y + quad[2].y) / 2 };
  const len = Math.hypot(q1.x - q0.x, q1.y - q0.y) || 1;
  const rough: Frame = { ...q0, cos: (q1.x - q0.x) / len, sin: (q1.y - q0.y) / len };
  const tall = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
  const area = (a: number, b: number): Quad => [at(rough, a, -tall / 2), at(rough, b, -tall / 2), at(rough, b, tall / 2), at(rough, a, tall / 2)];

  // The look comes from the words around the place: a label may be bold where its value is not.
  let a = e.from, b = Math.max(e.to, Math.min(letters.length, e.from + 1));
  // Words added at the end of a line have nothing behind them: their place is its last letter.
  const placed = { from: letters[Math.min(e.from, letters.length - 1)]?.u0 ?? 0, to: letters[Math.min(Math.max(e.from, e.to - 1), letters.length - 1)]?.u1 ?? 0 };
  while (letters.slice(a, b).filter((l) => !isBlank(l.text)).length < 10 && (a > 0 || b < letters.length)) {
    const right = b < letters.length && letters[b]!.u0 - letters[b - 1]!.u1 < 1.2 * tall ? letters[b]!.u0 : Infinity;
    const left = a > 0 && (letters[a]?.u0 ?? 0) - letters[a - 1]!.u1 < 1.2 * tall ? letters[a - 1]!.u1 : -Infinity;
    if (right === Infinity && left === -Infinity) break;
    if (right - placed.to <= placed.from - left) b++;
    else a--;
  }
  const look = letters.slice(a, b);
  if (look.length === 0) return null;
  const words = look.map((l) => l.text).join("");
  const around = area(look[0]!.u0 - 0.06 * tall, look[look.length - 1]!.u1 + 0.06 * tall);
  const measured = (): TextStyle | null => fitted(px, rough, tall, [look[0]!.u0, look[look.length - 1]!.u1], size, words.trim(), styleOf(px, around, words.trim()) ?? styleOf(px, quad, job.text));
  let seen = measured();
  if (!seen || !(seen.size > 4)) return null;
  const others = apart(px, frameOf(seen), seen, quad);
  if (others) {
    px = others.own;
    seen = measured() ?? seen;
  }
  // A slash leans by nature, a 7 and a 4 do too: a few figures alone never make a line italic.
  const leans = seen.italic && !/[/\\]/.test(words) && ((words.match(/\p{L}/gu) ?? []).length >= 3 || (words.match(/\p{N}/gu) ?? []).length >= 9);
  const style: TextStyle = { ...seen, italic: leans, blur: Math.min(seen.blur, 0.05 * seen.size), bilevel: seen.bilevel || hardEdged(px, area(letters[Math.max(0, e.from - 2)]!.u0, letters[Math.min(letters.length, e.to + 2) - 1]!.u1), seen) };
  const f = frameOf(style);
  const shift = along(f, q0.x, q0.y);
  const pos = letters.map((l) => ({ ...l, u0: l.u0 + shift, u1: l.u1 + shift }));
  const em = style.size;
  const [v0, v1] = band(px, f, Math.min(across(f, quad[0].x, quad[0].y), across(f, quad[1].x, quad[1].y), -0.96 * em), Math.max(across(f, quad[2].x, quad[2].y), across(f, quad[3].x, quad[3].y), 0.22 * em), pos[0]!.u0, pos[pos.length - 1]!.u1, 0.16 * em, style);
  const ink = columnsOf(px, f, v0, v1, style);
  /** The outer end of the line: to the first empty columns, never into the border of a table cell. */
  const end = (from: number, step: 1 | -1): number => {
    const wall = (u: number): boolean => ink.rows(u) > 0.86 * (v1 - v0);
    let u = from;
    for (let d = Math.round(0.35 * em); d >= 0; d--) {
      if (!wall(from - step * d)) continue;
      u = from - step * (d + 1);
      while (ink.rows(u) > 0 && Math.abs(u - from) < 0.6 * em) u -= step;
      return u;
    }
    let out = u;
    for (let d = 1, blank = 0; d <= 0.45 * em && blank <= 0.1 * em; d++) {
      if (wall(u + step * d)) break;
      if (ink.rows(u + step * d) > 0) (out = u + step * d), (blank = 0);
      else blank++;
    }
    return out;
  };
  const first = end(pos[0]!.u0, -1), last = end(pos[pos.length - 1]!.u1, 1);
  const inkAfter = (u: number, limit = last): number | null => {
    for (let i = Math.round(u); i <= limit; i++) if (ink.rows(i) > 0) return i;
    return null;
  };
  const inkBefore = (u: number, limit = first): number | null => {
    for (let i = Math.round(u); i >= limit; i--) if (ink.rows(i) > 0) return i;
    return null;
  };
  const low = columnsOf(px, f, -0.36 * em, v1, style);
  /** The two marks of a quotation mark have a blank between them, too: to the side where the mark begins. */
  const past = (u: number, step: 1 | -1): number => {
    let x = u + step;
    while (ink.rows(x) === 0 && Math.abs(x - u) < 0.12 * em) x += step;
    const mark = x;
    for (; ink.rows(x) > 0; x += step) {
      if (Math.abs(x - u) > 0.4 * em) return u;
      // The next letter begins right beside the mark.
      if (low.rows(x) > 0) return Math.abs(x - mark) > 0.08 * em ? x - step : u;
    }
    return x === mark ? u : x;
  };
  /** The blank between two words, where the letters around it were read: the widest one there. */
  const between = (i: number): { u: number; wide: number } | null => {
    let p = i - 1, n = i;
    while (p >= 0 && isBlank(pos[p]!.text)) p--;
    while (n < pos.length && isBlank(pos[n]!.text)) n++;
    if (p < 0 || n >= pos.length) return null;
    const from = Math.round((pos[p]!.u0 + pos[p]!.u1) / 2), to = (pos[n]!.u0 + pos[n]!.u1) / 2;
    let best: { u: number; wide: number } | null = null;
    for (let u = from, blank = 0; u <= to; u++) {
      blank = ink.rows(u) === 0 ? blank + 1 : 0;
      if (blank > (best?.wide ?? 0.08 * em)) best = { u: u - blank / 2, wide: blank };
    }
    return best;
  };
  /** The emptiest column near the border between two letters. */
  const border = (i: number): number => {
    const l = pos[i - 1], r = pos[i];
    if (!l) return first;
    if (!r) return last;
    const gap = isBlank(l.text) || isBlank(r.text) ? between(i) : null;
    if (gap) return gap.u;
    const mid = (l.u1 + r.u0) / 2;
    const reach = Math.max(1, Math.min(0.3 * em, 0.2 * (l.u1 - l.u0 + r.u1 - r.u0)) + Math.max(0, r.u0 - l.u1) / 2);
    let best = mid, least = Infinity;
    for (let u = Math.round(mid - reach); u <= mid + reach; u++) {
      const v = (ink.sum(u - 1) + 2 * ink.sum(u) + ink.sum(u + 1)) / 4 + (0.02 * em * Math.abs(u - mid)) / reach;
      if (v < least) [least, best] = [v, u];
    }
    if (/["“”]/.test(r.text)) return past(best, -1);
    return /["“”]/.test(l.text) ? past(best, 1) : best;
  };
  const cutA = border(e.from), cutB = e.to > e.from ? border(e.to) : cutA;
  const lineStart = inkAfter(first) ?? pos[0]!.u0, lineEnd = inkBefore(last) ?? pos[pos.length - 1]!.u1;
  const prevEnd = e.from > 0 ? inkBefore(cutA) : null;
  const nextStart = e.to < pos.length ? inkAfter(cutB) : null;
  const inkA = inkAfter(cutA, cutB) ?? cutA, inkB = inkBefore(cutB, cutA) ?? cutB;

  // The typeface: held against letters of the same script close by.
  const telling = (l: Letter): boolean => /[\p{L}\p{N}]/u.test(l.text);
  const kinds = new Set(Array.from(`${old}${e.after}`).filter((ch) => /[\p{L}\p{N}]/u.test(ch)).map(isWide));
  const spots = pos.flatMap((l, i) => (telling(l) ? [i] : [])).sort((x, y) => Math.abs(x - (e.from + e.to - 1) / 2) - Math.abs(y - (e.from + e.to - 1) / 2));
  const alike = spots.filter((i) => kinds.has(isWide(pos[i]!.text)));
  const near = (alike.length >= 3 ? alike : spots).slice(0, 12).sort((x, y) => x - y);
  const wideness = [...kinds].sort().join();
  const known = piece.looks.find((l) => l.wide === wideness && Math.abs(l.style.weight - style.weight) < 250 && Math.abs(Math.log(l.style.size / em)) < 0.15);
  const refA = inkAfter(a === 0 ? first : border(a)), refB = inkBefore(b >= pos.length ? last : border(b));
  const run = look.length >= 3 && !/\s{2,}/.test(words) && !Array.from(words).some(isWide) && refA !== null && refB !== null && refB > refA ? { text: words.trim(), width: refB - refA + 1 } : null;
  const sample = `${job.text}${e.after}`;
  const chinese = kinds.has(true) || known ? [] : spots.filter((i) => isWide(pos[i]!.text)).slice(0, 8);
  const match = closest(px, f, style, pos, near, sample, g, { run, beside: companyOf(px, f, style, pos, chinese, sample, g), ...(known ? { known: known.look } : {}) });
  let face = match.face;
  const base: Frame = { ...f, x: f.x - match.drop * f.sin, y: f.y + match.drop * f.cos };
  if (run) {
    // What the letters leave of the width is the space between them.
    const m = face.measure(run.text);
    const rest = (run.width - (m.right - m.left)) / Math.max(1, Array.from(run.text).length - 1);
    face = face.with({ gap: Math.abs(rest) < 0.004 * em ? 0 : Math.min(0.4 * em, Math.max(-0.06 * em, rest)) });
  }

  face = inked(face, px, base, style, match.pens, pos, Array.from({ length: b - a }, (_, i) => a + i));
  const text = e.after.trim();
  // The blanks between its words are this line's own, wider than the typeface's or narrower.
  const usual = face.measure("n n").go - face.measure("nn").go;
  const blanks = pos.flatMap((l, i) => {
    const p = pos[i - 1], n = pos[i + 1];
    const gap = isBlank(l.text) && p && n && !isBlank(p.text) && !isBlank(n.text) && !isWide(p.text) && !isWide(n.text) ? between(i) : null;
    if (!gap) return [];
    const m = face.measure(p!.text);
    return [gap.wide - (m.go - m.right) - face.measure(n!.text).left];
  }).sort((x, y) => x - y);
  const space = blanks.length > 0 ? Math.min(1.7 * usual, Math.max(0.8 * usual, blanks[blanks.length >> 1]!)) : usual;
  const lead = (/^\s*/.exec(e.after)![0].length ? 1 : 0) * space, trail = text && /\s$/.test(e.after) ? space : 0;
  /** Chinese letters fill their square each in its own way: where one was found tells more than where its ink ends. */
  const stood = (i: number) => (isWide(pos[i]!.text) ? match.pens.get(i) : undefined);
  /** The pen's place for words that only come in: where the next letter's was, or behind the one before. */
  const pen0 = (): number => {
    const p = pos[e.from - 1], n = pos[e.from];
    if (!p) return stood(e.from)?.pen ?? lineStart - face.measure(n!.text).left;
    const behind = (): number => {
      let i = e.from - 1;
      while (i > 0 && isBlank(pos[i]!.text)) i--;
      const m = face.measure(pos[i]!.text), was = stood(i);
      return (was ? was.pen + was.go : (prevEnd ?? cutA) + Math.min(0.3 * em, Math.max(0, m.go - m.right))) + face.look.gap + (isBlank(p.text) ? space : 0);
    };
    if (nextStart === null || !n || isBlank(n.text)) return behind();
    return !telling(n) && telling(p) ? behind() : (stood(e.from)?.pen ?? nextStart - Math.min(0.3 * em, face.measure(n.text).left));
  };
  const start = e.to === e.from ? pen0() : e.from === 0 ? lineStart : /^\s/.test(old) && !/^\s/.test(e.after) ? (prevEnd ?? inkA) + 0.08 * em : inkA;
  /** Where the new text ends and how far the rest of the line goes over. */
  const layout = (fc: typeof face): { pen: number; end: number; by: number } => {
    if (!text) return { pen: start, end: start, by: nextStart === null ? 0 : start - nextStart };
    const m = fc.measure(text);
    if (e.to === e.from) {
      const pen = start + lead;
      const till = pen + m.go + (nextStart === null ? 0 : fc.look.gap);
      return { pen, end: till, by: till + trail - start };
    }
    const pen = start + lead - m.left;
    const till = pen + m.right;
    const oldEnd = /\s$/.test(old) && nextStart !== null ? nextStart : inkB;
    return { pen, end: till, by: till + trail + (/\s$/.test(old) && !trail ? 0.08 * em : 0) - oldEnd };
  };
  let set = layout(face);
  const grow = nextStart === null ? set.end - lineEnd : set.by;
  const freeIn = (to: [number, number]): number => {
    const right = Math.max(0, along(f, to[1], q1.y) - lineEnd), left = Math.max(0, lineStart - along(f, to[0], q0.y));
    return job.align === "left" ? right : job.align === "right" ? left : 2 * Math.min(left, right);
  };
  const free = freeIn(room);
  const cuts = text && grow > free && !job.still ? closer(pos, e, ink, em, grow - free) : [];
  /** What the blanks in front of a place gave, in whole pixels: letters stay as sharp as they are. */
  const gave = (u: number): number => Math.round(cuts.reduce((n, c) => (c.u < u ? n + c.take : n), 0));
  const short = grow - free - gave(Infinity);
  if (text && short > 0.5) {
    // Still no room: narrower letters first, then into the margin of the page, then smaller ones.
    const wide = Math.max(1, set.end - set.pen);
    const margin = freeIn(edge) - free;
    const k = Math.max(0.45, Math.min(Math.max(0.82, (wide - short) / wide), (wide - short + margin) / wide));
    const narrow = Math.max(0.82, k);
    face = face.with({ wide: face.look.wide * narrow, gap: face.look.gap * narrow, mix: face.look.mix * narrow, size: face.look.size * (k < narrow ? k / narrow : 1) });
    set = layout(face);
  }
  const by = (nextStart === null ? set.end - (text ? Math.max(lineEnd, inkB) : lineEnd) : set.by) - gave(Infinity);
  const before = Math.round(job.align === "right" ? -by : job.align === "center" ? -by / 2 : 0);
  const behind = Math.round(nextStart === null ? before : before + set.by);
  const start0 = set.pen + before - gave(cutA);

  // Off with the old words and everything that moves; then on again.
  const parts = (a: number, b: number, move: number): { a: number; b: number; by: number }[] => {
    const marks = [a, ...cuts.map((c) => c.u).filter((u) => u > a && u < b), b];
    return marks.slice(1).map((end, i) => ({ a: marks[i]!, b: end, by: move - gave(end) }));
  };
  const front = e.from > 0 ? parts(first, cutA, before) : [], rear = nextStart !== null ? parts(cutB, last, behind) : [];
  const from = front.find((p) => p.by !== 0)?.a ?? cutA, to = [...rear].reverse().find((p) => p.by !== 0)?.b ?? cutB;
  const quadOf = (u0: number, u1: number): Quad => [at(f, u0, v0), at(f, u1, v0), at(f, u1, v1), at(f, u0, v1)];
  const bare = to - from >= 2 ? clearText(px, [quadOf(from, to)]) : { width: px.width, height: px.height, data: px.data.slice() };
  finish(bare, px, f, from, to, v0, v1, style);
  // The eraser takes whole letters, also one that only touches the place: what stands beside it stays.
  const [low0, high0] = [from - (from <= first + 0.5 ? 0.15 * em : 0.5), to + (to >= last - 0.5 ? 0.15 * em : 0.5)];
  for (let y = 0, q = 0; y < px.height; y++) {
    for (let x = 0; x < px.width; x++, q += 4) {
      if (bare.data[q] === px.data[q] && bare.data[q + 1] === px.data[q + 1] && bare.data[q + 2] === px.data[q + 2]) continue;
      const u = along(f, x, y);
      if (u < low0 || u > high0) for (let k = q; k < q + 3; k++) bare.data[k] = px.data[k]!;
    }
  }
  // What stands in the line and does not reach out of it is print, whatever its colour, unless there is a stamp.
  keepOthers(bare, px, style, job.still ? undefined : (part) => part.every((i) => {
    const v = across(f, i % px.width, (i - (i % px.width)) / px.width);
    return v >= v0 - 1 && v <= v1 + 1;
  }));
  let out: RgbaImage = { width: px.width, height: px.height, data: bare.data.slice() };
  for (const p of [...front.filter((x) => x.a >= from), ...rear.filter((x) => x.b <= to)]) carry(out, px, bare, f, p.a, p.b, v0, v1, p.by);
  if (text) {
    const c = makeCanvas(px.width, px.height);
    const l = ctx2d(c);
    face.draw(l, base, start0, text);
    const layer = l.getImageData(0, 0, c.width, c.height);
    out = blendText(out, { width: layer.width, height: layer.height, data: layer.data }, style);
  }
  others?.back(out);

  // Where the letters are now, along the quad again.
  const pens = face.pens(text);
  const put: Letter[] = Array.from(text, (ch, i) => ({ text: ch, u0: start0 + pens[i]! - shift, u1: start0 + pens[i + 1]! - shift }));
  if (lead > 0) put.unshift({ text: " ", u0: start0 - lead - shift, u1: start0 - shift });
  const till = start0 + set.end - set.pen - shift;
  if (trail > 0) put.push({ text: " ", u0: till, u1: till + trail });
  const moved = (l: Letter, d: number): Letter => {
    const by = d - gave((l.u0 + l.u1) / 2 + shift);
    return { ...l, u0: l.u0 + by, u1: l.u1 + by };
  };
  return { px: out, looks: known ? piece.looks : [...piece.looks, { wide: wideness, style, look: match.face.look }], letters: [...letters.slice(0, e.from).map((l) => moved(l, before)), ...put, ...letters.slice(e.to).map((l) => moved(l, behind))] };
}

async function set(p: { uri: string; jobs: LineJob[]; quality?: number }, ctx: TaskContext): Promise<WordsSet> {
  const page = await pageOf(p.uri);
  const g = ctx2d(page);
  const { width: W, height: H } = page;
  const ruler = ctx2d(makeCanvas(8, 8));
  const lines: LineDone[] = [];
  const failed: string[] = [];
  for (const [n, job] of p.jobs.entries()) {
    const corners = job.quad.map(([x, y]) => ({ x: x * W, y: y * H }));
    const ys = corners.map((c) => c.y), xs = corners.map((c) => c.x);
    const tall = Math.max(...ys) - Math.min(...ys);
    const reach = job.edge ?? job.room;
    const x0 = Math.max(0, Math.floor(Math.min(...xs, reach[0] * W) - tall)), x1 = Math.min(W, Math.ceil(Math.max(...xs, reach[1] * W) + tall));
    const y0 = Math.max(0, Math.floor(Math.min(...ys) - tall)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + tall));
    const quad = corners.map((c) => ({ x: c.x - x0, y: c.y - y0 })) as unknown as Quad;
    const data = g.getImageData(x0, y0, x1 - x0, y1 - y0);
    const len = Math.hypot((quad[1].x + quad[2].x - quad[0].x - quad[3].x) / 2, (quad[1].y + quad[2].y - quad[0].y - quad[3].y) / 2);
    let piece: Piece = { px: { width: data.width, height: data.height, data: data.data }, letters: Array.from(job.text, (text, i) => ({ text, u0: (job.spans[2 * i] ?? 0) * len, u1: (job.spans[2 * i + 1] ?? 1) * len })), looks: [] };
    // From the end of the line, so that the places in front of an edit stay valid.
    for (const e of [...job.edits].reverse()) {
      const next = replace(piece, job, quad, e, [job.room[0] * W - x0, job.room[1] * W - x0], [(job.edge ?? job.room)[0] * W - x0, (job.edge ?? job.room)[1] * W - x0], (job.size ?? 0) * H, ruler);
      if (next) piece = next;
      else failed.push(e.id);
    }
    g.putImageData(new ImageData(piece.px.data as Uint8ClampedArray<ArrayBuffer>, piece.px.width, piece.px.height), x0, y0);
    lines.push(describe(job, piece.letters, quad, len, { x0, y0, W, H }));
    ctx.progress((0.9 * (n + 1)) / p.jobs.length);
    await checkpoint(ctx);
  }
  const image = imageDataOf(page);
  const picture = await saveWithThumb(page, "words", p.quality ?? 0.93);
  holdPixels(picture.uri, image);
  return { picture, lines, failed };
}

async function pageOf(uri: string): Promise<OffscreenCanvas> {
  const held = heldPixels(uri);
  dropPixels();
  if (held) return canvasOf(held);
  const bmp = await decodeBitmap(uri);
  const page = makeCanvas(bmp.width, bmp.height);
  ctx2d(page).drawImage(bmp, 0, 0);
  bmp.close();
  return page;
}

function describe(job: LineJob, letters: readonly Letter[], quad: Quad, len: number, o: { x0: number; y0: number; W: number; H: number }): LineDone {
  if (letters.length === 0) return { line: job.line, text: "", quad: job.quad, spans: [] };
  const a = Math.min(...letters.map((l) => l.u0)), b = Math.max(...letters.map((l) => l.u1), a + 1);
  const cos = (quad[1].x + quad[2].x - quad[0].x - quad[3].x) / 2 / len, sin = (quad[1].y + quad[2].y - quad[0].y - quad[3].y) / 2 / len;
  const slide = (c: { x: number; y: number }, by: number): Corner => [(c.x + by * cos + o.x0) / o.W, (c.y + by * sin + o.y0) / o.H];
  return {
    line: job.line,
    text: letters.map((l) => l.text).join(""),
    quad: [slide(quad[0], a), slide(quad[1], b - len), slide(quad[2], b - len), slide(quad[3], a)],
    spans: letters.flatMap((l) => [(l.u0 - a) / (b - a), (l.u1 - a) / (b - a)]),
  };
}

export const wordTasks = { "words.set": set } satisfies Record<string, Task<never, unknown>>;
