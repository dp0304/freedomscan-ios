/** Moving a frame over a page. Boxes are fractions of the picture; `held` says which part of the frame is dragged. */
import type { Box } from "@freedomscan/schema";

/** 0–3: corners from the top left, clockwise. 4–7: top, right, bottom, left edge. 8: the whole frame. 9: a new one is drawn. -1: nothing. */
export type Held = number;
export const MOVE = 8;
export const DRAW = 9;

/** What a finger at (x, y) takes hold of. All in points, the frame too. */
export function grab(f: { x0: number; y0: number; x1: number; y1: number } | null, x: number, y: number, reach: number): Held {
  "worklet";
  if (!f) return DRAW;
  const w = f.x1 - f.x0;
  const h = f.y1 - f.y0;
  // Inside a small frame there has to be room left to take the frame itself.
  const inX = Math.min(reach, w * 0.3);
  const inY = Math.min(reach, h * 0.3);
  const left = x >= f.x0 - reach && x <= f.x0 + inX;
  const right = x <= f.x1 + reach && x >= f.x1 - inX;
  const top = y >= f.y0 - reach && y <= f.y0 + inY;
  const bottom = y <= f.y1 + reach && y >= f.y1 - inY;
  if (top && left) return 0;
  if (top && right) return 1;
  if (bottom && right) return 2;
  if (bottom && left) return 3;
  const across = x > f.x0 && x < f.x1;
  const down = y > f.y0 && y < f.y1;
  if (top && across) return 4;
  if (right && down) return 5;
  if (bottom && across) return 6;
  if (left && down) return 7;
  return across && down ? MOVE : DRAW;
}

const clamp = (v: number, lo: number, hi: number): number => {
  "worklet";
  return Math.min(Math.max(lo, v), Math.max(lo, hi));
};

/** The frame after dragging by (dx, dy), as fractions; never outside the page, never smaller than `min`. */
export function dragged(held: Held, from: readonly number[], dx: number, dy: number, min: { x: number; y: number }): number[] {
  "worklet";
  let [x0, y0, x1, y1] = from as [number, number, number, number];
  if (held === MOVE) {
    const mx = clamp(dx, -x0, 1 - x1);
    const my = clamp(dy, -y0, 1 - y1);
    return [x0 + mx, y0 + my, x1 + mx, y1 + my];
  }
  if (held === DRAW) {
    const x = clamp(x0 + dx, 0, 1);
    const y = clamp(y0 + dy, 0, 1);
    return [Math.min(x0, x), Math.min(y0, y), Math.max(x0, x), Math.max(y0, y)];
  }
  if (held === 0 || held === 3 || held === 7) x0 = clamp(x0 + dx, 0, x1 - min.x);
  if (held === 1 || held === 2 || held === 5) x1 = clamp(x1 + dx, x0 + min.x, 1);
  if (held === 0 || held === 1 || held === 4) y0 = clamp(y0 + dy, 0, y1 - min.y);
  if (held === 2 || held === 3 || held === 6) y1 = clamp(y1 + dy, y0 + min.y, 1);
  return [x0, y0, x1, y1];
}

export const area = (b: Box): number => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
export function overlap(a: Box, b: Box): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
}
/** The frame under a point; of several the smallest. */
export function frameAt<F extends { box: Box }>(frames: readonly F[], x: number, y: number, slack: { x: number; y: number }): F | null {
  const hit = frames.filter(({ box: b }) => x > b[0] - slack.x && x < b[2] + slack.x && y > b[1] - slack.y && y < b[3] + slack.y);
  return hit.reduce<F | null>((best, f) => (!best || area(f.box) < area(best.box) ? f : best), null);
}
/** The question a picture is most likely about: large and near the middle. */
export function likeliest(boxes: readonly Box[]): number {
  let best = -1;
  let score = 0;
  boxes.forEach((b, i) => {
    const off = Math.hypot((b[0] + b[2]) / 2 - 0.5, (b[1] + b[3]) / 2 - 0.45);
    const s = Math.sqrt(area(b)) * Math.max(0.1, 1 - off * 1.4);
    if (s > score) {
      score = s;
      best = i;
    }
  });
  return best;
}
