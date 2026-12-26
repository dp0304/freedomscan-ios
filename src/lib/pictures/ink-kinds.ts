/**
 * What is written on a printed page, by kind, so that people decide what goes: blue pen, red marks,
 * stamps, pencil. Works on the ink classes of @freedomscan/imaging (`classifyInk`).
 */
export type InkKind = "blue" | "other" | "red" | "stamp" | "pencil" | "marker" | "black";
export const INK_KINDS: readonly InkKind[] = ["blue", "red", "pencil", "other", "marker", "stamp", "black"];
/** True: it is taken off the page. */
export type InkChoice = Record<InkKind, boolean>;

/** A blank paper keeps official stamps; black pen is close to print, so it is only taken when asked. */
export const DEFAULT_CHOICE: InkChoice = { blue: true, other: true, red: true, stamp: false, pencil: true, marker: true, black: false };

/** Classes of `INK_CLASS` in @freedomscan/imaging. */
const PRINT = 1;
const PEN = 2;
const RED = 3;
const PENCIL = 4;
const MARKER = 5;
const BLACK_PEN = 6;

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How a red shape is built; `findStamps` decides with it. */
export interface Outline extends Region {
  /** Share of the directions, seen from the middle, in which there is an edge. */
  round: number;
  /** How far the edge strays from a perfect ring or frame: 0 = drawn by a machine. */
  stray: number;
  /** Share of the inner area that is inked. */
  inside: number;
  /** Separate marks inside the outline: two or three for a circled score, many for the words of a stamp. */
  parts: number;
}

/** Red ink that lies close together, with the shape of its outline. */
export function redShapes(red: Uint8Array, w: number, h: number): Outline[] {
  // A coarse grid: one cell is about 1/160 of the page's width; ink in neighbouring cells belongs together.
  const cell = Math.max(2, Math.round(w / 160));
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const ink = new Uint16Array(gw * gh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (red[y * w + x]) {
    const k = Math.floor(y / cell) * gw + Math.floor(x / cell);
    ink[k] = (ink[k] as number) + 1;
  }
  const seen = new Uint8Array(gw * gh);
  const out: Outline[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (seen[start] || !ink[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let [cx0, cy0, cx1, cy1] = [gw, gh, 0, 0];
    while (stack.length > 0) {
      const k = stack.pop() as number;
      const cx = k % gw;
      const cy = (k - cx) / gw;
      cx0 = Math.min(cx0, cx);
      cy0 = Math.min(cy0, cy);
      cx1 = Math.max(cx1, cx);
      cy1 = Math.max(cy1, cy);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [cx + dx, cy + dy];
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const q = ny * gw + nx;
          if (!seen[q] && ink[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    const share = ((cx1 - cx0 + 1) * cell) / w;
    const ratio = (cx1 - cx0 + 1) / (cy1 - cy0 + 1);
    if (share < 0.05 || share > 0.42 || ratio < 0.4 || ratio > 2.6) continue;
    out.push(measure(red, w, h, { x: cx0 * cell, y: cy0 * cell, w: Math.min(w, (cx1 + 1) * cell) - cx0 * cell, h: Math.min(h, (cy1 + 1) * cell) - cy0 * cell }));
  }
  return out;
}

const SECTORS = 48;

function measure(red: Uint8Array, w: number, h: number, box: Region): Outline {
  let [x0, y0, x1, y1] = [w, h, 0, 0];
  const each = (fn: (x: number, y: number) => void) => {
    for (let y = box.y; y < Math.min(h, box.y + box.h); y++) for (let x = box.x; x < Math.min(w, box.x + box.w); x++) if (red[y * w + x]) fn(x, y);
  };
  each((x, y) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  });
  const [mx, my, rx, ry] = [(x0 + x1) / 2, (y0 + y1) / 2, Math.max(1, (x1 - x0) / 2), Math.max(1, (y1 - y0) / 2)];
  const ring = new Float64Array(SECTORS);
  const frame = new Float64Array(SECTORS);
  let inner = 0;
  const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
  const core = new Uint8Array(bw * bh);
  each((x, y) => {
    const [dx, dy] = [(x - mx) / rx, (y - my) / ry];
    const r = Math.hypot(dx, dy);
    const s = Math.min(SECTORS - 1, Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * SECTORS));
    ring[s] = Math.max(ring[s] as number, r);
    frame[s] = Math.max(frame[s] as number, Math.abs(dx), Math.abs(dy));
    if (r < 0.7) inner++;
    if (r < 0.84) core[(y - y0) * bw + x - x0] = 1;
  });
  // The outer edge in every direction: one distance for a ring or oval, one for a frame. The worst few
  // directions don't count: ink fails there, or a line runs through.
  const stray = (v: Float64Array) => {
    const off = [...v].map((r) => Math.abs(r - 1)).sort((a, b) => a - b);
    const most = off.slice(0, Math.round(SECTORS * 0.85));
    return most.reduce((a, b) => a + b, 0) / most.length;
  };
  return {
    x: x0,
    y: y0,
    w: x1 - x0 + 1,
    h: y1 - y0 + 1,
    round: [...frame].filter((r) => r > 0.62).length / SECTORS,
    stray: Math.min(stray(ring), stray(frame)),
    inside: inner / (Math.PI * 0.49 * rx * ry),
    parts: countParts(core, bw, Math.max(4, (bw * bh) / 4000)),
  };
}

function countParts(mask: Uint8Array, w: number, least: number): number {
  const seen = new Uint8Array(mask.length);
  let parts = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let size = 0;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      size++;
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < mask.length && mask[q] && !seen[q]) {
        seen[q] = 1;
        stack.push(q);
      }
    }
    if (size >= least) parts++;
  }
  return parts;
}

/**
 * Stamps among the red ink: a ring, oval or frame with an even edge and words inside. Ticks have no
 * outline; a score with a circle around it has two or three marks inside and much empty space.
 */
export const findStamps = (red: Uint8Array, w: number, h: number): Region[] => redShapes(red, w, h).filter((s) => s.round > 0.8 && s.stray < 0.09 && (s.parts >= 6 || s.inside > 0.32));

/** Marks print that was sorted with the ink over it: it stays on the page whatever is chosen. */
export const STAYS = 255;

export interface InkMap {
  /** Index into `INK_KINDS` plus one, 0 for paper and print, 255 for print among coloured ink. */
  kind: Uint8Array;
  found: Record<InkKind, boolean>;
}

/** Width of the edge where a strip of the table may still be seen: no ink is looked for there. */
const rim = (w: number, h: number): number => Math.max(2, Math.round(Math.max(w, h) * 0.004));

/**
 * Straight thin lines in red, all together, in widths and heights of the page. A line counts from a
 * third of the page on: circles, ticks and what a teacher underlines are shorter or bent.
 */
export function redLines(red: Uint8Array, w: number, h: number): number {
  return ruled(red, w, h, 1, w) + ruled(red, h, w, w, 1);
}

const STRIPS = 16;
/** Lines along the first direction; `along` and `down` are the steps between pixels. */
function ruled(red: Uint8Array, w: number, h: number, along: number, down: number): number {
  const wide = Math.floor(w / STRIPS);
  // Photographed lines are a little wavy: neighbouring rows help each other.
  const slack = Math.max(1, Math.round(Math.max(w, h) / 1100));
  const thick = Math.max(w, h) * 0.008 + 2 * slack;
  const edge = 2 * rim(w, h);
  let open: { y: number; pieces: number }[] = [];
  let total = 0;
  const close = (l: { pieces: number }) => {
    if (l.pieces >= STRIPS / 3) total += l.pieces / STRIPS;
  };
  for (let s = 0; s < STRIPS; s++) {
    const row = new Uint16Array(h);
    for (let x = s * wide; x < (s + 1) * wide; x++)
      for (let y = 0, last = -Infinity; y < h; y++) {
        if (red[y * down + x * along]) last = y;
        if (y - last <= 2 * slack) row[y]! += 1;
      }
    const here: { y: number; pieces: number }[] = [];
    for (let y = 0; y < h; y++) {
      if ((row[y] as number) < wide * 0.85) continue;
      const from = y;
      while (y < h && (row[y] as number) >= wide * 0.85) y++;
      if (y - from <= thick && from > edge && y < h - edge) here.push({ y: (from + y) / 2, pieces: 1 });
    }
    // Goes on where the strip before ended, at most a little higher or lower.
    for (const piece of here) {
      const before = open.find((l) => Math.abs(l.y - piece.y) <= wide * 0.06 + slack);
      if (!before) continue;
      piece.pieces += before.pieces;
      open = open.filter((l) => l !== before);
    }
    open.forEach(close);
    open = here;
  }
  open.forEach(close);
  return total;
}

/**
 * Forms, invoices and composition paper are printed in red. Taking "red marks" off would leave
 * nothing of them.
 */
export const printedInRed = (red: Uint8Array, w: number, h: number): boolean => redLines(red, w, h) >= 3;

interface Blob extends Region {
  pixels: number[];
}
function* blobsOf(classes: Uint8Array, cls: number, w: number, h: number): Generator<Blob> {
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || classes[start] !== cls) continue;
    const pixels = [start];
    seen[start] = 1;
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i] as number;
      const x = p % w;
      const y = (p - x) / w;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (!seen[q] && classes[q] === cls) {
            seen[q] = 1;
            pixels.push(q);
          }
        }
    }
    yield { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, pixels };
  }
}

/**
 * Pencil and print by the word they stand in. Alone, a thin printed sign (∠, 《) looks like pencil and a
 * strong pencil stroke (−, =) looks like print; the rest of the word tells which it is.
 */
function byWord(source: Uint8Array, rgb: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(source);
  const marks: (Blob & { cls: number; light: number; word: number })[] = [];
  for (const cls of [PRINT, PENCIL])
    for (const b of blobsOf(source, cls, w, h)) {
      if (b.h > w * 0.04 || b.w > w * 0.06 || b.pixels.length < 4) continue;
      // The darkest third: the edges of any stroke are pale.
      const tones = b.pixels.map((p) => rgb[p * 4 + 1] as number).sort((x, y) => x - y);
      marks.push({ ...b, cls, light: tones[Math.floor(tones.length / 6)] as number, word: marks.length });
    }
  const usual = (cls: number) => {
    const tones = marks.filter((m) => m.cls === cls && m.pixels.length > 12).map((m) => m.light).sort((x, y) => x - y);
    return tones.length ? (tones[Math.floor(tones.length / 2)] as number) : null;
  };
  const [dark, pale] = [usual(PRINT), usual(PENCIL)];
  if (dark === null || pale === null || pale - dark < 25) return out;
  const middle = (dark + pale) / 2;

  // Marks beside each other on one line make a word.
  const root = (i: number): number => {
    let k = i;
    while (marks[k]!.word !== k) k = marks[k]!.word;
    marks[i]!.word = k;
    return k;
  };
  const order = marks.map((_, i) => i).sort((p, q) => marks[p]!.x - marks[q]!.x);
  for (let i = 0; i < order.length; i++) {
    const m = marks[order[i]!]!;
    for (let j = i + 1; j < order.length; j++) {
      const o = marks[order[j]!]!;
      const size = Math.max(m.h, o.h, w * 0.007);
      if (o.x - (m.x + m.w) > w * 0.04) break;
      if (o.x - (m.x + m.w) > size * 0.6) continue;
      if (Math.min(m.y + m.h, o.y + o.h) + size * 0.25 < Math.max(m.y, o.y)) continue;
      marks[root(order[j]!)]!.word = root(order[i]!);
    }
  }
  const words = new Map<number, typeof marks>();
  marks.forEach((m, i) => {
    const r = root(i);
    words.set(r, [...(words.get(r) ?? []), m]);
  });
  for (const word of words.values()) {
    const all = word.reduce((n, m) => n + m.pixels.length, 0);
    const light = word.reduce((n, m) => n + (m.light > middle ? m.pixels.length : 0), 0) / all;
    if (light >= 0.6) {
      for (const m of word) if (m.cls === PRINT && m.light > middle) for (const p of m.pixels) out[p] = PENCIL;
    } else if (light < 0.35 && word.length >= 2) {
      for (const m of word) if (m.cls === PENCIL) for (const p of m.pixels) out[p] = PRINT_LIKE_PENCIL;
    }
  }
  return out;
}
const PRINT_LIKE_PENCIL = 200;

/**
 * Sorts the page's ink by kind. `rgb`: the page with its paper turned to white, 4 bytes a pixel.
 * `sure`: the classes come from the network, which has told writing from print already.
 */
export function sortInk(classes: Uint8Array, rgb: Uint8ClampedArray, w: number, h: number, sure = false): InkMap {
  const n = w * h;
  const kind = new Uint8Array(n);
  const at = (k: InkKind) => INK_KINDS.indexOf(k) + 1;
  const red = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (classes[i] === RED) red[i] = 1;
  const redForm = !sure && printedInRed(red, w, h);
  const stamps = redForm ? [] : findStamps(red, w, h);
  const sorted = sure ? classes : byWord(classes, rgb, w, h);
  const count: Record<InkKind, number> = { blue: 0, other: 0, red: 0, stamp: 0, pencil: 0, marker: 0, black: 0 };
  const edge = rim(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = sorted[i] as number;
      if (c < PEN) continue;
      if (c === PRINT_LIKE_PENCIL) {
        kind[i] = STAYS;
        continue;
      }
      const [r, g, b] = [rgb[i * 4] as number, rgb[i * 4 + 1] as number, rgb[i * 4 + 2] as number];
      const stamped = stamps.some((s) => x >= s.x - 2 && x <= s.x + s.w + 2 && y >= s.y - 2 && y <= s.y + s.h + 2);
      let k: InkKind;
      if (c === PEN) {
        // Purple has red in it, green has little blue; the rest of the pens is blue or blue-black.
        k = r > g + 22 || (g > b + 12 && g > r + 12) ? "other" : "blue";
      } else if (c === RED) {
        // Print that a red line or a stamp runs across: dark, with next to no colour.
        const low = Math.min(r, g, b);
        if (redForm || (!sure && low < 175 && Math.max(r, g, b) - low < (255 - low) * 0.32)) {
          kind[i] = STAYS;
          continue;
        }
        k = stamped ? "stamp" : "red";
      } else if (c === PENCIL) k = "pencil";
      else if (c === MARKER) {
        if (redForm && r > b + 30) {
          kind[i] = STAYS;
          continue;
        }
        // Pale parts of a stamp pass for highlighter.
        k = stamped ? "stamp" : "marker";
      } else if (c === BLACK_PEN && sure) k = "black";
      else continue;
      kind[i] = at(k);
      if (x >= edge && y >= edge && x < w - edge && y < h - edge) count[k]++;
    }
  dropCrumbs(kind, classes, w, h);
  // A few stray pixels are the paper, not handwriting.
  const few = n * 0.00012;
  const found = Object.fromEntries(INK_KINDS.map((k) => [k, count[k] > (k === "marker" ? few * 6 : few)])) as Record<InkKind, boolean>;
  return { kind, found };
}

/** Single dark dots within a red stroke are not print. */
function dropCrumbs(kind: Uint8Array, classes: Uint8Array, w: number, h: number): void {
  const red = INK_KINDS.indexOf("red") + 1;
  const stays = new Uint8Array(kind.length);
  for (let i = 0; i < kind.length; i++) if (kind[i] === STAYS) stays[i] = 1;
  for (const b of blobsOf(stays, 1, w, h)) {
    if (b.pixels.length >= w * 0.012) continue;
    if (b.pixels.some((p) => [p - 1, p + 1, p - w, p + w].some((q) => classes[q] === PRINT))) continue;
    for (const p of b.pixels) if (classes[p] === RED) kind[p] = red;
  }
}

/** Pixels that go for certain: ink of a kind that is taken off, with its soft edge, never print. */
export function goneMask(map: InkMap, classes: Uint8Array, remove: InkChoice, w: number, h: number): Uint8Array {
  const goes = INK_KINDS.map((k) => remove[k]);
  let m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) {
    const k = map.kind[i] as number;
    if (k > 0 && k !== STAYS && goes[k - 1]) m[i] = 1;
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = m.slice();
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (m[i] || map.kind[i] || classes[i]) continue;
        if (m[i - 1] || m[i + 1] || m[i - w] || m[i + w]) next[i] = 1;
      }
    m = next;
  }
  return m;
}

/** Pixels that stay: ink of a kind that is kept, with its soft edge. */
export function keptMask(map: InkMap, remove: InkChoice, w: number, h: number): Uint8Array {
  const keep = INK_KINDS.map((k) => !remove[k]);
  const stays = (k: number) => k === STAYS || (k > 0 && keep[k - 1] === true);
  let m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) if (stays(map.kind[i] as number)) m[i] = 1;
  // The edge belongs to the stroke: grown by two pixels, but never into ink that goes.
  for (let pass = 0; pass < 2; pass++) {
    const next = m.slice();
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (m[i] || map.kind[i]) continue;
        if (m[i - 1] || m[i + 1] || m[i - w] || m[i + w]) next[i] = 1;
      }
    m = next;
  }
  return m;
}
