/**
 * Geometry of the corner editor. Corners are flat: x0, y0 … x3, y3 in photo pixels, in the order
 * top left, top right, bottom right, bottom left. Everything here also runs on the UI thread.
 */
import type { Point, Quad } from "@freedomscan/imaging";

export type Corners = readonly number[];

export const toCorners = (q: Quad): number[] => q.flatMap((p) => [p.x, p.y]);

export function toQuad(c: Corners): Quad {
  const at = (i: number): Point => ({ x: c[i * 2]!, y: c[i * 2 + 1]! });
  return [at(0), at(1), at(2), at(3)];
}

export const sameCorners = (a: Corners, b: Corners, tolerance = 0.5): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance);

/** Photo pixel → editor: the photo turned by `deg` (clockwise), scaled, its middle at `cx, cy`. */
export function place(x: number, y: number, w: number, h: number, deg: number, scale: number, cx: number, cy: number): Point {
  "worklet";
  const a = (deg * Math.PI) / 180;
  const dx = (x - w / 2) * scale;
  const dy = (y - h / 2) * scale;
  return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
}

/** A finger's way in the editor → the same way in photo pixels. */
export function unturn(dx: number, dy: number, deg: number, scale: number): Point {
  "worklet";
  const a = (-deg * Math.PI) / 180;
  return { x: (dx * Math.cos(a) - dy * Math.sin(a)) / scale, y: (dx * Math.sin(a) + dy * Math.cos(a)) / scale };
}

/** The outline doesn't fold over and no side is shorter than `min`. */
export function isPage(c: Corners, min: number): boolean {
  "worklet";
  for (let i = 0; i < 4; i++) {
    const ax = c[i * 2]!;
    const ay = c[i * 2 + 1]!;
    const bx = c[((i + 1) % 4) * 2]!;
    const by = c[((i + 1) % 4) * 2 + 1]!;
    const nx = c[((i + 2) % 4) * 2]!;
    const ny = c[((i + 2) % 4) * 2 + 1]!;
    if (Math.hypot(bx - ax, by - ay) < min) return false;
    // Clockwise on a screen (y down): every turn has the same positive sign.
    if ((bx - ax) * (ny - by) - (by - ay) * (nx - bx) <= 0) return false;
  }
  return true;
}

/** Corner `i` goes to `x, y`, kept inside the photo. Null when that is no page any more. */
export function moveCorner(c: Corners, i: number, x: number, y: number, w: number, h: number, min: number): number[] | null {
  "worklet";
  const next = c.slice();
  next[i * 2] = Math.min(w - 1, Math.max(0, x));
  next[i * 2 + 1] = Math.min(h - 1, Math.max(0, y));
  return isPage(next, min) ? next : null;
}

/** How far a point may go along `s` (per unit of the way) before it leaves `0…max`. */
function room(at: number, s: number, way: number, max: number): number {
  "worklet";
  const v = s * way;
  if (v > 1e-9) return (max - at) / v;
  if (v < -1e-9) return at / -v;
  return Infinity;
}

/**
 * Edge `i` (from corner `i` to the next) pushed by `dx, dy`: it stays parallel to itself and its
 * ends slide along the edges next to it, so the other three sides keep their direction.
 */
export function moveEdge(c: Corners, i: number, dx: number, dy: number, w: number, h: number, min: number): number[] | null {
  "worklet";
  const a = i * 2;
  const b = ((i + 1) % 4) * 2;
  const before = ((i + 3) % 4) * 2;
  const after = ((i + 2) % 4) * 2;
  const len = Math.hypot(c[b]! - c[a]!, c[b + 1]! - c[a + 1]!) || 1;
  const nx = -(c[b + 1]! - c[a + 1]!) / len;
  const ny = (c[b]! - c[a]!) / len;
  let d = dx * nx + dy * ny;
  const slide = (from: number, corner: number) => {
    const sx = c[corner]! - c[from]!;
    const sy = c[corner + 1]! - c[from + 1]!;
    const l = Math.hypot(sx, sy) || 1;
    const along = (sx * nx + sy * ny) / l;
    // Next to a parallel edge there is nothing to slide on: the corner goes straight.
    return Math.abs(along) < 0.25 ? { x: nx, y: ny } : { x: sx / l / along, y: sy / l / along };
  };
  const sa = slide(before, a);
  const sb = slide(after, b);
  const sign = d < 0 ? -1 : 1;
  const most = Math.min(room(c[a]!, sa.x, sign, w - 1), room(c[a + 1]!, sa.y, sign, h - 1), room(c[b]!, sb.x, sign, w - 1), room(c[b + 1]!, sb.y, sign, h - 1));
  d = sign * Math.min(Math.abs(d), Math.max(0, most));
  const next = c.slice();
  next[a] = c[a]! + sa.x * d;
  next[a + 1] = c[a + 1]! + sa.y * d;
  next[b] = c[b]! + sb.x * d;
  next[b + 1] = c[b + 1]! + sb.y * d;
  return isPage(next, min) ? next : null;
}

/** Shortest way to turn from one angle to another that shows the same: −90, 0, 90 or 180. */
export const turnBy = (from: number, to: number): number => {
  const d = (((to - from) % 360) + 540) % 360 - 180;
  return d === -180 ? 180 : d;
};
