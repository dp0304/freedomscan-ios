/**
 * Where copies of cards and booklets go on a page to print: at their real size, the two sides of a
 * document together, as often as asked and as fits. Millimetres throughout.
 */
export interface SizeMm {
  w: number;
  h: number;
}

/** `stack`: front above back; `row`: side by side; `top`: side by side at the top edge, the rest stays free. */
export type CopyArrange = "stack" | "row" | "top";

export interface CopyBox extends SizeMm {
  /** Index of the side. */
  side: number;
  /** Which of several copies it belongs to, 0-based. */
  copy: number;
  x: number;
  y: number;
}

export interface CopyLayout {
  pages: CopyBox[][];
  /** 1 = real size; smaller when a side is larger than the paper. */
  scale: number;
  /** How many copies fit on one page. */
  most: number;
  /** What was used: a row that is too wide becomes a stack. */
  arrange: CopyArrange;
}

export interface CopyLayoutInput {
  sides: readonly SizeMm[];
  paper: SizeMm;
  arrange?: CopyArrange;
  copies?: number;
  /** Free edge; printers need about 5 mm. */
  margin?: number;
  /** Between the sides of one document. */
  gap?: number;
}

/** Numbers of copies offered; those that do not fit are left out. */
export const COPY_COUNTS = [1, 2, 3, 4, 6, 8, 10] as const;
export const copyCounts = (most: number): number[] => COPY_COUNTS.filter((n) => n <= most);

const MIN_MARGIN = 5;
/** Between two copies of the document. */
const BETWEEN = 10;
const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);
const fits = (s: SizeMm, area: SizeMm) => s.w <= area.w + 0.01 && s.h <= area.h + 0.01;
const inset = (p: SizeMm, m: number): SizeMm => ({ w: p.w - 2 * m, h: p.h - 2 * m });

const groupSize = (sides: readonly SizeMm[], stack: boolean, gap: number): SizeMm =>
  stack
    ? { w: Math.max(...sides.map((s) => s.w)), h: sum(sides.map((s) => s.h)) + gap * (sides.length - 1) }
    : { w: sum(sides.map((s) => s.w)) + gap * (sides.length - 1), h: Math.max(...sides.map((s) => s.h)) };

export function layoutCopyPage(o: CopyLayoutInput): CopyLayout {
  const { sides, paper } = o;
  const gap = o.gap ?? 6;
  const wanted = o.arrange ?? "stack";
  if (sides.length === 0) return { pages: [[]], scale: 1, most: 1, arrange: wanted };
  const first = o.margin ?? 12;
  // The wanted arrangement, then the other one, before anything gets smaller or a page of its own.
  const tries: CopyArrange[] = wanted === "stack" ? ["stack", "row"] : [wanted, "stack"];
  for (const arrange of tries)
    for (const margin of first > MIN_MARGIN ? [first, MIN_MARGIN] : [first]) {
      const group = groupSize(sides, arrange === "stack", gap);
      if (fits(group, inset(paper, margin))) return grid(sides, paper, arrange, gap, margin, Math.max(1, o.copies ?? 1));
    }
  // Too much for one page (a passport's pages on A5, several cards): one below the other, with page breaks.
  const area = inset(paper, MIN_MARGIN);
  if (sides.length > 1) return flow(sides, paper, area, gap, wanted);
  const [only] = sides as [SizeMm];
  // A page as large as the paper goes to the edges; anything larger is made to fit.
  const scale = Math.min(1, fits(only, paper) ? 1 : Math.min(area.w / only.w, area.h / only.h));
  const w = only.w * scale;
  const h = only.h * scale;
  return { pages: [[{ side: 0, copy: 0, x: (paper.w - w) / 2, y: (paper.h - h) / 2, w, h }]], scale, most: 1, arrange: wanted };
}

function grid(sides: readonly SizeMm[], paper: SizeMm, arrange: CopyArrange, gap: number, margin: number, copies: number): CopyLayout {
  const stack = arrange === "stack";
  const g = groupSize(sides, stack, gap);
  const area = inset(paper, margin);
  const maxCols = Math.max(1, Math.floor((area.w + BETWEEN) / (g.w + BETWEEN)));
  const maxRows = Math.max(1, Math.floor((area.h + BETWEEN) / (g.h + BETWEEN)));
  const most = maxCols * maxRows;
  const n = Math.min(copies, most);
  const cols = Math.min(maxCols, n);
  const rows = Math.ceil(n / cols);
  const W = cols * g.w + (cols - 1) * BETWEEN;
  const H = rows * g.h + (rows - 1) * BETWEEN;
  const x0 = (paper.w - W) / 2;
  // A little above the middle looks centred; at the top the page stays free for writing.
  const y0 = arrange === "top" ? Math.max(margin, 15) : margin + (area.h - H) * (rows > 1 ? 0.5 : 0.42);
  const top = Math.min(y0, paper.h - margin - H);
  const boxes: CopyBox[] = [];
  for (let c = 0; c < n; c++) {
    let x = x0 + (c % cols) * (g.w + BETWEEN);
    let y = top + Math.floor(c / cols) * (g.h + BETWEEN);
    sides.forEach((s, side) => {
      boxes.push({ side, copy: c, x: stack ? x + (g.w - s.w) / 2 : x, y: stack ? y : y + (g.h - s.h) / 2, w: s.w, h: s.h });
      if (stack) y += s.h + gap;
      else x += s.w + gap;
    });
  }
  return { pages: [boxes], scale: 1, most, arrange };
}

function flow(sides: readonly SizeMm[], paper: SizeMm, area: SizeMm, gap: number, arrange: CopyArrange): CopyLayout {
  let scale = 1;
  for (const s of sides) if (!fits(s, paper)) scale = Math.min(scale, area.w / s.w, area.h / s.h);
  const pages: CopyBox[][] = [];
  let page: CopyBox[] = [];
  let y = 0;
  const close = () => {
    if (page.length === 0) return;
    const last = page[page.length - 1] as CopyBox;
    const shift = (paper.h - (last.y + last.h)) * (page.length > 1 ? 0.5 : 0.42);
    pages.push(page.map((b) => ({ ...b, y: b.y + shift })));
    page = [];
    y = 0;
  };
  sides.forEach((s, side) => {
    const w = s.w * scale;
    const h = s.h * scale;
    if (page.length > 0 && y + h > area.h) close();
    page.push({ side, copy: 0, x: (paper.w - w) / 2, y, w, h });
    y += h + gap;
  });
  close();
  return { pages, scale, most: 1, arrange };
}
