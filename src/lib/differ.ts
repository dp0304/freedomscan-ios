/**
 * Two papers side by side (比對文件): which of them is the older one, what is said about the result, and the sentence
 * around a change. Platform-free; the comparison itself is `@freedomscan/core/compare`.
 */
import { searchFold } from "@freedomscan/core";
import type { Change, Fit } from "@freedomscan/core/compare";
import { runsFromTheRight } from "@freedomscan/ocr/documents";
import type { CompareResult } from "../../engine/src/ocr/compare.ts";

/** A document of the library: as it is now, or as it was in an older version. */
export interface PaperRef {
  id: string;
  version?: number;
}
export const paperKey = (p: PaperRef): string => (p.version === undefined ? p.id : `${p.id}@${p.version}`);

/** What the address of the screen says: `one` and `two` are papers (empty: taken away), `id` the document it was opened from, `version` an older state of it. */
export interface PairParams {
  id?: string;
  version?: string;
  one?: string;
  two?: string;
}
export function pairOf(p: PairParams): [PaperRef | null, PaperRef | null] {
  const paper = (key: string): PaperRef | null => {
    const [id = "", version] = key.split("@");
    return id ? { id, ...(Number(version) > 0 ? { version: Number(version) } : {}) } : null;
  };
  const older = p.id && Number(p.version) > 0 ? `${p.id}@${p.version}` : undefined;
  return [paper(p.one ?? older ?? p.id ?? ""), paper(p.two ?? (older ? p.id! : ""))];
}

/** `a` is the paper as it was, `b` as it is now. */
export type Side = "a" | "b";
export const OTHER: Record<Side, Side> = { a: "b", b: "a" };

export type Differ = CompareResult;

/** The older one first: an earlier version, or what came into the library before. */
export function inOrder<T extends { ref: PaperRef; at: string }>(one: T, two: T): [T, T] {
  const age = one.ref.id === two.ref.id ? (one.ref.version ?? Infinity) - (two.ref.version ?? Infinity) : Date.parse(one.at) - Date.parse(two.at);
  return age > 0 ? [two, one] : [one, two];
}

/** The name without its day, its numbers and its signs. */
const plainName = (title: string): string => searchFold(title).replace(/[^\p{L}]/gu, "");

/** Documents this one is probably meant to be compared with: nearly the same name, best the same kind of paper. */
export function namesakes<T extends { id: string; title: string; type: string }>(doc: { id: string; title: string; type: string }, all: readonly T[], most = 3): T[] {
  const pairs = (s: string): string[] => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
  const name = plainName(doc.title);
  const mine = pairs(name);
  // 掃描, 文件, "Scan": every second document is called like this.
  if (name.length < 3) return [];
  return all
    .flatMap((d) => {
      if (d.id === doc.id) return [];
      const left = [...mine];
      const theirs = pairs(plainName(d.title));
      const both = theirs.filter((p) => left.includes(p) && left.splice(left.indexOf(p), 1)).length;
      const score = (2 * both) / Math.max(1, mine.length + theirs.length) + (d.type === doc.type ? 0.1 : 0);
      return score >= 0.6 ? [{ d, score }] : [];
    })
    .sort((x, y) => y.score - x.score)
    .slice(0, most)
    .map((x) => x.d);
}

// What was found -----------------------------------------------------------------------------------------

/** What somebody said about a place: a word may have been misread, whether the reader noticed or not. */
export type Answers = ReadonlyMap<string, "same" | "other">;

export interface Told {
  /** Different, from the first page of the new paper to the last. */
  sure: Change[];
  /** May only have been misread. */
  doubt: Change[];
  /** The same words at another place. */
  moved: Change[];
  /** 第七條 → 第六條: nobody wrote anything else, a clause before it came or went. */
  numbering: Change[];
}
export const GROUPS = ["sure", "doubt", "moved", "numbering"] as const satisfies readonly (keyof Told)[];

const pageOf = (c: Change): number => c.b.places[0]?.page ?? c.a.places[0]?.page ?? 1;

export function toldOf(changes: readonly Change[], answers: Answers = new Map()): Told {
  // Within a page they stay in the order they are read in; seals come at its end.
  const list = changes.map((c, i) => ({ c, i })).sort((x, y) => pageOf(x.c) - pageOf(y.c) || x.i - y.i).map((x) => x.c);
  const out: Told = { sure: [], doubt: [], moved: [], numbering: [] };
  for (const c of list) {
    if (c.numbering) {
      out.numbering.push(c);
      continue;
    }
    const said = answers.get(c.id);
    if (said === "same") continue;
    out[c.kind === "moved" ? "moved" : c.doubt && !said ? "doubt" : "sure"].push(c);
  }
  return out;
}

export type Kind = Change["of"];
/** What matters most comes first. */
export const KINDS: readonly Kind[] = ["amount", "date", "number", "tick", "stamp", "text"];
export const countKinds = (list: readonly Change[]): { of: Kind; count: number }[] => KINDS.map((of) => ({ of, count: list.filter((c) => c.of === of).length })).filter((k) => k.count > 0);

export type Verdict = "same" | "maybe" | "differs" | "strangers" | "noText";
/** Of 695 pairs of papers that have nothing to do with each other none had more than 0.14 of its words in common. */
const STRANGERS = 0.2;
/** A receipt with ten words differs in most of them when its prices are others, and its list is short in any case. */
const FEW = { words: 40, strangers: 0.1 };

export function verdictOf(r: Differ, told: Told): Verdict {
  const least = Math.min(r.words.a, r.words.b);
  if (least === 0) return "noText";
  if (r.changes.length > 0 && r.alike < (least < FEW.words ? FEW.strangers : STRANGERS)) return "strangers";
  if (told.sure.length + told.moved.length > 0) return "differs";
  return told.doubt.length > 0 ? "maybe" : "same";
}

/** The same result seen from the other paper: what was new is what is gone. */
export function mirrored(r: Differ): Differ {
  const back = ([k, d]: [number, number]): [number, number] => [1 / k, -d / k];
  const kind = { added: "removed", removed: "added", changed: "changed", moved: "moved" } as const;
  const beside = new Map<number, number>();
  for (const [a, b] of r.beside) if (!beside.has(b)) beside.set(b, a);
  return {
    ...r,
    changes: r.changes.map((c) => ({ ...c, kind: kind[c.kind], a: c.b, b: c.a })),
    words: { a: r.words.b, b: r.words.a },
    pages: { a: r.pages.b, b: r.pages.a },
    blank: { a: r.blank.b, b: r.blank.a },
    read: { a: r.read.b, b: r.read.a },
    beside: [...beside].sort((x, y) => x[0] - y[0]),
    over: r.over.map((f): Fit => ({ a: f.b, b: f.a, x: back(f.x), y: back(f.y) })),
  };
}

// The words of a change ----------------------------------------------------------------------------------

export interface Piece {
  text: string;
  role: "around" | "old" | "new";
}

/** More than this is a paragraph: it stands alone, without the words around it. */
const LONG = 60;
/** Letters and figures that are set apart by a space. */
const APART = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hangul}\p{N}$€£]/u;
const WORD_END = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hangul}\p{N}.,;:)%]/u;

/** A wide blank stands where a cell of a table ends: 「書桌　3　4,500」 would read like 34,500 without it. */
const blanksAsOne = (s: string): string => s.replace(/\s+/g, (m) => (m.includes("\u3000") ? "\u3000" : " "));

/**
 * The sentence with what was there and what is there now, ready to be drawn; two rows when both are paragraphs.
 * Around the words stands what the new paper says.
 */
export function sentenceOf(c: Change): Piece[][] {
  const [old, now] = [c.a.text.trim(), c.b.text.trim()];
  if (c.kind === "moved") return [[{ text: now || old, role: "around" }]];
  const words: Piece[] = [...(old ? [{ text: old, role: "old" as const }] : []), ...(now ? [{ text: now, role: "new" as const }] : [])];
  if (Math.max(old.length, now.length) > LONG) return words.map((w) => [w]);
  const row: Piece[] = [];
  const add = (p: Piece): void => {
    const last = row[row.length - 1];
    const [end, start] = [last?.text.slice(-1) ?? "", p.text.slice(0, 1)];
    // Old and new: the arrow says which is which, also to those who don't see the colours.
    if (last && last.role !== "around" && p.role !== "around") row.push({ text: runsFromTheRight(`${last.text} ${p.text}`) ? " ← " : " → ", role: "around" });
    else if (last && WORD_END.test(end) && APART.test(start)) row.push({ text: " ", role: "around" });
    if (p.text) row.push(p);
  };
  add({ text: blanksAsOne(c.b.before).trimStart(), role: "around" });
  words.forEach(add);
  add({ text: blanksAsOne(c.b.after).trimEnd(), role: "around" });
  return [row];
}

/** The edge of the page where the lines around a change begin; what is missing there is written like the other paper. */
export function startOf(c: Pick<Change, Side>, side: Side): "left" | "right" {
  const words = (s: Change["a"]): string => `${s.before} ${s.text} ${s.after}`.trim();
  return runsFromTheRight(words(c[side]) || words(c[OTHER[side]])) ? "right" : "left";
}

/** 第七條, 第六條 and what the clause says. */
export function numberingOf(c: Change): { old: string; now: string; text: string } {
  const sign = /^\s*(?:[條条章节節款項项目編编]|[.)）、．:：])/;
  const whole = (s: Change["a"]): string => `${s.before.trimStart()}${s.text}${sign.exec(s.after)?.[0] ?? ""}`;
  return { old: whole(c.a), now: whole(c.b), text: blanksAsOne(c.b.after.replace(sign, "")).trim() };
}

/** The same in one line of plain text. */
export function plainChange(c: Change): string {
  const [old, now] = [c.a.text.trim(), c.b.text.trim()];
  if (c.kind === "moved") return now || old;
  return old && now ? `${old} → ${now}` : now ? `+ ${now}` : `− ${old}`;
}

// Pages --------------------------------------------------------------------------------------------------

export interface Lying {
  /** 1-based page of the other paper. */
  page: number;
  /** Where its picture lies on this page, in shares of this page. */
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The page of the other paper that belongs to this one, laid over it so that the same words lie on each other. */
export function lyingOn(r: Pick<Differ, "over" | "beside">, side: Side, page: number): Lying | null {
  const fit = r.over.find((f) => f[side] === page);
  if (fit && side === "b") return { page: fit.a, left: fit.x[1], top: fit.y[1], width: fit.x[0], height: fit.y[0] };
  if (fit) return { page: fit.b, left: -fit.x[1] / fit.x[0], top: -fit.y[1] / fit.y[0], width: 1 / fit.x[0], height: 1 / fit.y[0] };
  const pair = r.beside.find(([a, b]) => (side === "a" ? a : b) === page);
  return pair ? { page: pair[side === "a" ? 1 : 0], left: 0, top: 0, width: 1, height: 1 } : null;
}

export interface Marked {
  change: Change;
  /** Which of its places. */
  n: number;
  box: [number, number, number, number];
  /** Nothing stands here: the other paper has words at this place. */
  empty: boolean;
}

/** Everything to be marked on a page. */
export const marksOn = (list: readonly Change[], side: Side, page: number): Marked[] =>
  list.flatMap((change) => change[side].places.flatMap((p, n) => (p.page === page ? [{ change, n, box: p.box, empty: change[side].text === "" }] : [])));

/** How many differences there are among the marks: one of them may stand on two lines, and a clause that only got another number is none. */
export const countMarked = (marks: readonly Marked[]): number => new Set(marks.filter((m) => !m.change.numbering).map((m) => m.change.id)).size;

/** The change whose mark is under a finger, or nearest to it. `aspect`: width / height of the page, `reach` in shares of its width. */
export function changeAt(marks: readonly Marked[], x: number, y: number, aspect: number, reach = 0.05): Change | null {
  let best: { d: number; size: number; change: Change } | null = null;
  for (const m of marks) {
    const dx = Math.max(m.box[0] - x, 0, x - m.box[2]);
    const dy = Math.max(m.box[1] - y, 0, y - m.box[3]) / Math.max(0.01, aspect);
    const d = Math.hypot(dx, dy);
    const size = (m.box[2] - m.box[0]) * (m.box[3] - m.box[1]);
    if (d <= reach && (!best || d < best.d - 1e-6 || (d < best.d + 1e-6 && size < best.size))) best = { d, size, change: m.change };
  }
  return best?.change ?? null;
}
