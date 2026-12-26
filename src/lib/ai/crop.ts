import type { Box } from "@freedomscan/schema";

export interface CropView {
  /** Height of the window. */
  height: number;
  /** Size of the whole page at this scale, and where the window starts on it. */
  w: number;
  h: number;
  x: number;
  y: number;
}

export function unionBox(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  return boxes.reduce<Box>((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [1, 1, 0, 0]);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(lo, v), Math.max(lo, hi));

export interface CropAsk {
  /** Width / height of the page. */
  aspect: number;
  /** Of the window, and the most it may be high. */
  width: number;
  maxHeight: number;
  /** At least this share of the page's width is shown. */
  minWide?: number;
  /** Lines are read from their start: the window stays at that edge of the page and moves inwards only as far as `boxes` need. */
  from?: "left" | "right";
}
/** Paper beside the lines, and beside what is shown, in shares of the page's width. */
const EDGE = 0.04;

/** The window that shows `boxes` with a little of the page around them. Without boxes: the top of the page. */
export function cropAround(boxes: readonly Box[], o: CropAsk): CropView {
  const u = unionBox(boxes) ?? [0, 0, 1, 0.2];
  const aspect = o.aspect > 0 ? o.aspect : Math.SQRT1_2;
  const wide = clamp(u[2] - u[0] + 0.08, o.minWide ?? 0.5, 1);
  const w = o.width / wide;
  const h = w / aspect;
  const height = Math.round(clamp((u[3] - u[1]) * h + Math.max(28, h * 0.03), 56, Math.min(o.maxHeight, h)));
  const middle = ((u[0] + u[2]) / 2) * w - o.width / 2;
  const [start, end] = [(u[0] - EDGE) * w, (u[2] + EDGE) * w - o.width];
  const x = clamp(o.from === "left" ? Math.min(Math.max(EDGE * w, end), start) : o.from === "right" ? Math.max(Math.min((1 - EDGE) * w - o.width, start), end) : middle, 0, w - o.width);
  // What doesn't fit is cut at the bottom: people read from the top.
  const tall = (u[3] - u[1]) * h > height;
  const y = clamp(tall ? u[1] * h - 10 : ((u[1] + u[3]) / 2) * h - height / 2, 0, h - height);
  return { height, w, h, x, y };
}
