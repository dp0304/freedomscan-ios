/**
 * Pages on sheets of paper: how many share a sheet, which way the paper lies, where each page goes,
 * and which side is printed when a person turns the stack by hand. Everything in points. The screen
 * draws its preview from this and the engine writes the PDF from it, so both show the same thing.
 */

export const PAPER_NAMES = ["a4", "letter", "a5", "b5", "4x6"] as const;
export type PaperName = (typeof PAPER_NAMES)[number];
const MM = 72 / 25.4;
/** B5 is the JIS size (182 × 257 mm): the one sold in Taiwan, China and Japan. */
const PAPERS: Record<PaperName, readonly [width: number, height: number]> = {
  a4: [210 * MM, 297 * MM],
  letter: [612, 792],
  a5: [148 * MM, 210 * MM],
  b5: [182 * MM, 257 * MM],
  "4x6": [288, 432],
};

export const PER_SHEET = [1, 2, 4, 6, 9] as const;
export type PerSheet = (typeof PER_SHEET)[number];
export const MARGINS = ["none", "narrow", "wide"] as const;
export type Margin = (typeof MARGINS)[number];
const MARGIN_PT: Record<Margin, number> = { none: 0, narrow: 5 * MM, wide: 12 * MM };
/** Between pages that share a sheet. */
const GAP = 4 * MM;
const GRIDS: Record<PerSheet, readonly (readonly [columns: number, rows: number])[]> = { 1: [[1, 1]], 2: [[2, 1], [1, 2]], 4: [[2, 2]], 6: [[3, 2], [2, 3]], 9: [[3, 3]] };

export interface SheetOptions {
  perSheet: PerSheet;
  paper: PaperName;
  margin: Margin;
}

export interface Placed {
  /** In the list of pages that was given. */
  index: number;
  /** The page as it lies on the sheet, from its top left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Clockwise. A page that lies the other way than the paper is turned so that it fills it. */
  turn: 0 | 90;
}

export interface SheetPlan {
  width: number;
  height: number;
  columns: number;
  rows: number;
  sheets: Placed[][];
}

interface Size {
  width: number;
  height: number;
}

const scaleIn = (p: Size, w: number, h: number): number => Math.min(w / p.width, h / p.height);

export function planSheets(pages: readonly Size[], o: SheetOptions): SheetPlan {
  const sizes = pages.map((p) => ({ width: Math.max(1, p.width), height: Math.max(1, p.height) }));
  const margin = MARGIN_PT[o.margin];
  const [short, long] = PAPERS[o.paper];
  const alone = o.perSheet === 1;
  const plans = ([[short, long], [long, short]] as const).flatMap(([width, height]) =>
    GRIDS[o.perSheet].map(([columns, rows]) => {
      const w = (width - 2 * margin - GAP * (columns - 1)) / columns;
      const h = (height - 2 * margin - GAP * (rows - 1)) / rows;
      const turned = sizes.map((p) => alone && scaleIn({ width: p.height, height: p.width }, w, h) > scaleIn(p, w, h) * 1.02);
      // The share of the paper that gets printed on. Turned pages count less: most should be upright.
      const used = sizes.reduce((sum, p, i) => sum + (turned[i] ? 0 : (scaleIn(p, w, h) * Math.sqrt(p.width * p.height)) ** 2), 0);
      return { width, height, columns, rows, w, h, turned, used };
    }),
  );
  // Portrait comes first and stays unless another way is really better.
  const best = plans.reduce((a, b) => (b.used > a.used * 1.02 ? b : a));
  const sheets: Placed[][] = [];
  sizes.forEach((p, index) => {
    const at = index % o.perSheet;
    if (at === 0) sheets.push([]);
    const turn = best.turned[index] ? 90 : 0;
    const shown = turn ? { width: p.height, height: p.width } : p;
    const k = scaleIn(shown, best.w, best.h);
    const [w, h] = [shown.width * k, shown.height * k];
    sheets[sheets.length - 1]!.push({
      index,
      x: margin + (at % best.columns) * (best.w + GAP) + (best.w - w) / 2,
      y: margin + Math.floor(at / best.columns) * (best.h + GAP) + (best.h - h) / 2,
      w,
      h,
      turn,
    });
  });
  return { width: best.width, height: best.height, columns: best.columns, rows: best.rows, sheets };
}

/** How the printer puts out its paper: the printed side up or down. */
export type PaperOut = "up" | "down";

/**
 * Both sides by hand: first the fronts, then the backs, as sheet numbers; null is an empty side.
 * Face up the whole stack is turned over and the first sheet is on top again. Face down it goes
 * back as it lies, with the last sheet on top, so the backs come in reverse.
 */
export function sidesByHand(sheets: number, out: PaperOut): { fronts: number[]; backs: (number | null)[] } {
  const all = Array.from({ length: sheets }, (_, i) => i);
  const fronts = all.filter((i) => i % 2 === 0);
  const backs: (number | null)[] = fronts.map((i) => (i + 1 < sheets ? i + 1 : null));
  if (out === "down") return { fronts, backs: backs.reverse() };
  // Nothing has to be printed on the last back.
  if (backs.at(-1) === null) backs.pop();
  return { fronts, backs };
}
