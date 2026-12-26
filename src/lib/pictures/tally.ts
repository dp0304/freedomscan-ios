/**
 * What is counted in one photo: kinds of things with what was found, what was added and what was
 * taken away by hand, and the area that counts. All places are in widths of the photo, so that a
 * distance is the same in both directions.
 */
export interface Place {
  x: number;
  y: number;
}
export interface Mark extends Place {
  r: number;
}
export interface Find extends Mark {
  score: number;
}
export interface Kind {
  id: number;
  /** Empty: "Kind 1", "Kind 2". */
  name: string;
  /** Place in `KIND_COLORS` and `KIND_SHAPES`. */
  look: number;
  /** The one that was tapped, with the size it has. */
  example: Mark | null;
  found: readonly Find[];
  /** Finds count from this score up. */
  cut: number;
  added: readonly Mark[];
  removed: readonly Place[];
}
export interface Tally {
  kinds: readonly Kind[];
  /** Id of the kind that is being counted. */
  active: number;
  /** Corners of the area that counts; null: all of the photo. */
  area: readonly Place[] | null;
}

export const KIND_COLORS = ["#2F6BFF", "#F07A00", "#0E9F6E", "#D6336C", "#B08900", "#0C8CA8"] as const;
/** So that kinds can be told apart without their colours. */
export const KIND_SHAPES = ["circle", "square", "diamond", "triangle", "hexagon", "octagon"] as const;
export type KindShape = (typeof KIND_SHAPES)[number];
export const MOST_KINDS = KIND_COLORS.length;

export const newKind = (id: number, look: number): Kind => ({ id, name: "", look, example: null, found: [], cut: 0.5, added: [], removed: [] });
export const newTally = (): Tally => ({ kinds: [newKind(1, 0)], active: 1, area: null });

export const far = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Whether a place is inside a closed line. */
export function inside(p: Place, line: readonly Place[]): boolean {
  let is = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [a, b] = [line[i] as Place, line[j] as Place];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) is = !is;
  }
  return is;
}

/** From the top row to the bottom row, each from left to right, the way people check. */
export function inRows<T extends Mark>(marks: readonly T[]): T[] {
  const rows: { y: number; n: number; r: number; marks: T[] }[] = [];
  for (const m of [...marks].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && m.y - row.y < Math.min(row.r, m.r) * 0.9) {
      row.marks.push(m);
      row.y += (m.y - row.y) / ++row.n;
    } else rows.push({ y: m.y, n: 1, r: m.r, marks: [m] });
  }
  return rows.flatMap((row) => row.marks.sort((a, b) => a.x - b.x));
}

/** The dots of one kind, in the order of their numbers. What another kind has already is not counted twice. */
export function marksOf(t: Tally, id: number): Mark[] {
  const kind = t.kinds.find((k) => k.id === id);
  if (!kind) return [];
  const counts = (m: Mark) => !t.area || inside(m, t.area);
  const earlier: Mark[] = [];
  for (const k of t.kinds) {
    if (k.id === id) break;
    earlier.push(...marksOf(t, k.id));
  }
  const found = kind.found.filter((f) => f.score >= kind.cut && counts(f) && !kind.removed.some((p) => far(p, f) < f.r) && !earlier.some((m) => far(m, f) < Math.min(m.r, f.r)));
  // What was added by hand keeps its place at the end: the numbers before it stay as they are.
  return [...inRows(found), ...kind.added.filter(counts)].map(({ x, y, r }) => ({ x, y, r }));
}

export const countOf = (t: Tally, id: number): number => marksOf(t, id).length;
export const totalOf = (t: Tally): number => t.kinds.reduce((n, k) => n + countOf(t, k.id), 0);

const changed = (t: Tally, id: number, how: (k: Kind) => Kind): Tally => ({ ...t, kinds: t.kinds.map((k) => (k.id === id ? how(k) : k)) });

/** A tap takes the dot there away or puts one there. `reach`: how far off a finger may be. */
export function tapped(t: Tally, at: Place, reach: number): Tally {
  const kind = t.kinds.find((k) => k.id === t.active);
  if (!kind?.example) return t;
  const near = <T extends Place>(list: readonly T[], within: (m: T) => number): T | undefined => list.filter((m) => far(m, at) <= within(m)).sort((a, b) => far(a, at) - far(b, at))[0];
  const hit = near(marksOf(t, kind.id), (m) => Math.max(m.r, reach));
  if (hit) {
    const own = kind.added.some((m) => far(m, hit) < 1e-6);
    return changed(t, kind.id, (k) => (own ? { ...k, added: k.added.filter((m) => far(m, hit) >= 1e-6) } : { ...k, removed: [...k.removed, { x: hit.x, y: hit.y }] }));
  }
  // Taken away before: it comes back.
  const gone = near(kind.removed, () => Math.max(kind.example?.r ?? 0, reach));
  if (gone) return changed(t, kind.id, (k) => ({ ...k, removed: k.removed.filter((p) => p !== gone) }));
  // Something that was not sure enough gives the exact place and size.
  const maybe = near(kind.found, (m) => m.r);
  return changed(t, kind.id, (k) => ({ ...k, added: [...k.added, maybe && maybe.score < k.cut ? { x: maybe.x, y: maybe.y, r: maybe.r } : { ...at, r: kind.example?.r ?? reach }] }));
}

/** What was found from an example; dots added by hand that were found as well are not kept twice. */
export const withFinds = (t: Tally, id: number, example: Mark, found: readonly Find[], cut: number): Tally =>
  changed(t, id, (k) => ({ ...k, example, found, cut, added: k.added.filter((m) => !found.some((f) => f.score >= cut && far(f, m) < Math.max(f.r, m.r))) }));
export const withCut = (t: Tally, id: number, cut: number): Tally => changed(t, id, (k) => ({ ...k, cut }));
export const named = (t: Tally, id: number, name: string): Tally => changed(t, id, (k) => ({ ...k, name: name.trim() }));
export const startedOver = (t: Tally, id: number): Tally => changed(t, id, (k) => ({ ...newKind(k.id, k.look), name: k.name }));
export function withKind(t: Tally): Tally {
  const look = KIND_COLORS.findIndex((_, i) => !t.kinds.some((k) => k.look === i));
  if (look < 0) return t;
  const id = Math.max(0, ...t.kinds.map((k) => k.id)) + 1;
  return { ...t, kinds: [...t.kinds, newKind(id, look)], active: id };
}
export function withoutKind(t: Tally, id: number): Tally {
  const kinds = t.kinds.filter((k) => k.id !== id);
  if (kinds.length === 0) return { ...newTally(), area: t.area };
  return { ...t, kinds, active: t.active === id ? (kinds[0] as Kind).id : t.active };
}

/** A line drawn with a finger, with fewer points; null when it is only a dot or a stroke. */
export function areaFrom(line: readonly Place[]): Place[] | null {
  const out: Place[] = [];
  for (const p of line) if (!out.length || far(p, out.at(-1) as Place) > 0.008) out.push(p);
  if (out.length < 6) return null;
  const size = Math.abs(out.reduce((a, p, i) => a + p.x * (out[(i + 1) % out.length] as Place).y - (out[(i + 1) % out.length] as Place).x * p.y, 0)) / 2;
  return size > 0.004 ? out : null;
}

// Drawing -----------------------------------------------------------------------------------------

/** Outline of a mark as SVG path data; the same in the app and on the finished picture. */
export function shapePath(shape: KindShape, x: number, y: number, r: number): string {
  const n = (v: number) => v.toFixed(1);
  if (shape === "circle") return `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;
  const [corners, turn, k] = ({ square: [4, Math.PI / 4, 1.2], diamond: [4, 0, 1.22], triangle: [3, -Math.PI / 2, 1.32], hexagon: [6, 0, 1.1], octagon: [8, Math.PI / 8, 1.06] } as const)[shape];
  return `${Array.from({ length: corners }, (_, i) => `${i ? "L" : "M"}${n(x + r * k * Math.cos(turn + (i * 2 * Math.PI) / corners))} ${n(y + r * k * Math.sin(turn + (i * 2 * Math.PI) / corners))}`).join("")}z`;
}

// List --------------------------------------------------------------------------------------------

/** One photo that was counted and noted down. */
export interface CountEntry {
  id: string;
  /** ISO, with the offset of the place. */
  at: string;
  note: string;
  kinds: { name: string; look: number; count: number }[];
  /** File name of the picture with its dots. */
  picture: string;
  width: number;
  height: number;
}

export const entryTotal = (e: Pick<CountEntry, "kinds">): number => e.kinds.reduce((n, k) => n + k.count, 0);
export const listTotal = (list: readonly CountEntry[]): number => list.reduce((n, e) => n + entryTotal(e), 0);

/** Counts of the same name together, in the order they first came up; nothing when only one name is used. */
export function byName(list: readonly CountEntry[]): { name: string; count: number }[] {
  const sum = new Map<string, number>();
  for (const e of list) for (const k of e.kinds) sum.set(k.name, (sum.get(k.name) ?? 0) + k.count);
  return sum.size > 1 ? [...sum].map(([name, count]) => ({ name, count })) : [];
}

export function readEntries(text: string): CountEntry[] {
  try {
    const v = JSON.parse(text) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((e): e is CountEntry => typeof e?.id === "string" && typeof e.at === "string" && typeof e.note === "string" && typeof e.picture === "string" && Array.isArray(e.kinds) && e.kinds.every((k: { name?: unknown; count?: unknown; look?: unknown }) => typeof k?.name === "string" && Number.isFinite(k.count) && Number.isInteger(k.look)));
  } catch {
    return [];
  }
}
