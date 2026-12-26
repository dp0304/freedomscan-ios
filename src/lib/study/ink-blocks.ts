/**
 * The questions of a page from its ink alone, for pages whose text has not been read: marks are
 * joined to lines and lines that stand together to blocks. It only has to be good enough to snap a
 * frame to; the frame can always be moved.
 */
import type { Box } from "@freedomscan/schema";
import { splitColumns } from "./questions.ts";

/** A connected piece of ink, in pixels. */
export interface Mark {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixels. */
  n: number;
}

/** Dark on its surroundings: works on a photo with shadows as well as on a clean scan. */
export function inkOf(luma: Uint8Array, width: number, height: number): Uint8Array {
  const sum = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += luma[y * width + x]!;
      sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1]! + row;
    }
  }
  const r = Math.max(8, Math.round(width / 45));
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width, x + r + 1);
      const mean = (sum[y1 * (width + 1) + x1]! - sum[y0 * (width + 1) + x1]! - sum[y1 * (width + 1) + x0]! + sum[y0 * (width + 1) + x0]!) / ((y1 - y0) * (x1 - x0));
      const v = luma[y * width + x]!;
      if (v < mean * 0.86 && mean - v > 16) out[y * width + x] = 1;
    }
  }
  return out;
}

/** Connected pieces (8 neighbours), found run by run. */
export function marksOf(ink: Uint8Array, width: number, height: number): Mark[] {
  const parent: number[] = [];
  const box: Mark[] = [];
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  let above: { a: number; b: number; id: number }[] = [];
  for (let y = 0; y < height; y++) {
    const runs: { a: number; b: number; id: number }[] = [];
    let k = 0;
    for (let x = 0; x < width; x++) {
      if (!ink[y * width + x]) continue;
      const a = x;
      while (x + 1 < width && ink[y * width + x + 1]) x++;
      let id = -1;
      while (k < above.length && above[k]!.b < a - 1) k++;
      for (let j = k; j < above.length && above[j]!.a <= x + 1; j++) {
        const other = find(above[j]!.id);
        if (id < 0) id = other;
        else if (other !== id) {
          const [keep, drop] = other < id ? [other, id] : [id, other];
          parent[drop] = keep;
          const p = box[keep]!, q = box[drop]!;
          const x1 = Math.max(p.x + p.w, q.x + q.w), y1 = Math.max(p.y + p.h, q.y + q.h);
          p.x = Math.min(p.x, q.x);
          p.y = Math.min(p.y, q.y);
          p.w = x1 - p.x;
          p.h = y1 - p.y;
          p.n += q.n;
          id = keep;
        }
      }
      if (id < 0) {
        id = parent.length;
        parent.push(id);
        box.push({ x: a, y, w: x - a + 1, h: 1, n: x - a + 1 });
      } else {
        const p = box[id]!;
        const x1 = Math.max(p.x + p.w, x + 1);
        p.x = Math.min(p.x, a);
        p.w = x1 - p.x;
        p.h = y + 1 - p.y;
        p.n += x - a + 1;
      }
      runs.push({ a, b: x, id });
    }
    above = runs;
  }
  return box.filter((_b, i) => parent[i] === i);
}

const median = (v: number[]): number => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1]! : 0);

/** How much the lines of text lean, in radians: the angle at which the marks fall into the clearest rows. */
export function leanOf(marks: readonly Mark[], tall: number): number {
  const bin = Math.max(2, tall / 3);
  let best = { a: 0, score: -1 };
  for (let i = -16; i <= 16; i++) {
    const a = (i * 0.5 * Math.PI) / 180;
    const rows = new Map<number, number>();
    for (const m of marks) {
      const k = Math.round((m.y + m.h - Math.tan(a) * (m.x + m.w / 2)) / bin);
      rows.set(k, (rows.get(k) ?? 0) + 1);
    }
    let score = 0;
    for (const n of rows.values()) score += n * n;
    // Level unless another angle is clearly better.
    score *= 1 - Math.abs(i) * 0.002;
    if (score > best.score) best = { a, score };
  }
  return best.a;
}

interface Row {
  box: Box;
  /** Number of marks. */
  n: number;
  /** Top and bottom after straightening. */
  a: number;
  b: number;
}

export function inkBlocks(all: readonly Mark[], width: number, height: number): Box[] {
  // Specks and long rules, frames and the edge of the table are not writing.
  const marks = all.filter((m) => m.n >= 6 && m.h >= 3 && m.h < height * 0.09 && m.w < width * 0.4 && !(m.w > 12 * m.h));
  if (marks.length < 8) return [];
  const tall = Math.max(6, median(marks.filter((m) => m.h >= 6).map((m) => m.h)));
  const lean = Math.tan(leanOf(marks, tall));
  const flat = (m: Mark) => m.y - lean * (m.x + m.w / 2);
  const boxed = marks.map((m) => ({ m, box: [m.x / width, m.y / height, (m.x + m.w) / width, (m.y + m.h) / height] as Box, top: flat(m) }));
  const rows = rowsOf(boxed, tall, width, height);
  // Only lines of text make a column; the letters of a drawing next to them do not.
  const columns = splitColumns(rows.filter((r) => r.n >= 5));
  if (columns.length === 1) columns[0] = rows;
  const boxes = columns.flatMap(groupsOf);
  if (columns.length > 1) return boxes;
  // Axes and other long strokes of a drawing belong to the question they stand beside.
  const strokes = all.filter((m) => m.n >= 24 && m.w < width * 0.45 && m.h < height * 0.3);
  return boxes.map((b, i) => {
    const near = strokes.filter((m) => (m.y + m.h / 2) / height > b[1] && (m.y + m.h / 2) / height < b[3]);
    const floor = i + 1 < boxes.length ? boxes[i + 1]![1] : 1;
    return [Math.min(b[0], ...near.map((m) => m.x / width - 0.008)), b[1], Math.max(b[2], ...near.map((m) => (m.x + m.w) / width + 0.008)), Math.max(b[3], Math.min(floor, ...[Math.max(...near.map((m) => (m.y + m.h) / height + 0.004), 0)]))].map((v) => Math.min(1, Math.max(0, v))) as unknown as Box;
  });
}

/** Marks → rows, each a stretch of writing without a wide gap (so that columns stay apart). */
function rowsOf(marks: { m: Mark; box: Box; top: number }[], tall: number, width: number, height: number): Row[] {
  const sorted = [...marks].sort((p, q) => p.top + p.m.h / 2 - (q.top + q.m.h / 2));
  const lines: { items: typeof sorted; mid: number }[] = [];
  for (const it of sorted) {
    const mid = it.top + it.m.h / 2;
    const last = lines[lines.length - 1];
    if (last && mid - last.mid < tall * 0.7) {
      last.items.push(it);
      last.mid += (mid - last.mid) / last.items.length;
    } else lines.push({ items: [it], mid });
  }
  const rows: Row[] = [];
  for (const line of lines) {
    line.items.sort((p, q) => p.m.x - q.m.x);
    let part: typeof sorted = [];
    const close = () => {
      if (part.length >= 2 || (part[0] && part[0].m.w > tall * 2)) {
        const box: Box = [Math.min(...part.map((i) => i.box[0])), Math.min(...part.map((i) => i.box[1])), Math.max(...part.map((i) => i.box[2])), Math.max(...part.map((i) => i.box[3]))];
        rows.push({ box, n: part.length, a: Math.min(...part.map((i) => i.top)) / height, b: Math.max(...part.map((i) => i.top + i.m.h)) / height });
      }
      part = [];
    };
    let end = -Infinity;
    for (const it of line.items) {
      if (it.m.x - end > Math.max(tall * 3.2, width * 0.04)) close();
      part.push(it);
      end = Math.max(end, it.m.x + it.m.w);
    }
    close();
  }
  return rows;
}

function groupsOf(rows: Row[]): Box[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((p, q) => p.a - q.a);
  // Stretches of the same height belong together before gaps are measured.
  const lines: Row[] = [];
  for (const r of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.min(last.b, r.b) - Math.max(last.a, r.a) > 0.3 * Math.min(last.b - last.a, r.b - r.a)) {
      last.a = Math.min(last.a, r.a);
      last.b = Math.max(last.b, r.b);
      last.box = join([last.box, r.box]);
    } else lines.push({ ...r });
  }
  const gaps = lines.slice(1).map((l, i) => l.a - lines[i]!.b);
  const usual = median(gaps.filter((g) => g > 0));
  const high = median(lines.map((l) => l.b - l.a));
  const groups: Row[][] = [];
  lines.forEach((l, i) => {
    if (i === 0 || gaps[i - 1]! > Math.max(usual * 1.55, usual + high * 0.35)) groups.push([]);
    groups[groups.length - 1]!.push(l);
  });
  // Numbers stand out to the left of the text that goes with them; where that shows, each starts a question.
  const edge = leftEdge(lines);
  const parts = groups.flatMap((g) => {
    const out = g.map((l) => l.box[0] <= edge(l.a) + 0.012);
    const indented = out.filter((o) => !o).length;
    if (g.length < 3 || indented < g.length * 0.25) return [g];
    const split: Row[][] = [];
    g.forEach((l, i) => {
      if (i === 0 || out[i]) split.push([]);
      split[split.length - 1]!.push(l);
    });
    return split;
  });
  const boxes = parts.map((g) => join(g.map((l) => l.box))).filter((b) => b[2] - b[0] > 0.12);
  return boxes.map((b, i) => {
    // Room around the writing, without reaching into the neighbour's.
    const over = i > 0 ? Math.max(0, b[1] - boxes[i - 1]![3]) / 2 : 1;
    const under = i + 1 < boxes.length ? Math.max(0, boxes[i + 1]![1] - b[3]) / 2 : 1;
    const pad = high * 0.45;
    return [Math.max(0, b[0] - 0.015), Math.max(0, b[1] - Math.min(pad, over)), Math.min(1, b[2] + 0.015), Math.min(1, b[3] + Math.min(pad, under))] as Box;
  });
}

/** Where the lines begin, as a function of the height: the edge leans when the page was photographed at an angle. */
function leftEdge(lines: readonly Row[]): (y: number) => number {
  const lowest = (v: readonly Row[]) => v.reduce((a, l) => (l.box[0] < a.box[0] ? l : a));
  if (lines.length < 8) {
    const x = lowest(lines).box[0];
    return () => x;
  }
  const half = lines.length >> 1;
  const [p, q] = [lowest(lines.slice(0, half)), lowest(lines.slice(half))];
  const k = (q.box[0] - p.box[0]) / Math.max(0.05, q.a - p.a);
  return (y) => p.box[0] + k * (y - p.a);
}

const join = (v: readonly Box[]): Box => [Math.min(...v.map((b) => b[0])), Math.min(...v.map((b) => b[1])), Math.max(...v.map((b) => b[2])), Math.max(...v.map((b) => b[3]))];
