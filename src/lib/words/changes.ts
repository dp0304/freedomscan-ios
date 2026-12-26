/** 協改: the changes a person has collected, before they go onto the pages together. */
import { planReplace, type FoundText, type OcrPage, type TextEdit } from "@freedomscan/core";
import type { DocValue, ValueKind } from "./values.ts";

export interface Change {
  id: string;
  /** A value everywhere, one printed line, or a wish in words. */
  kind: ValueKind | "line" | "wish";
  /** What it was, or the wish itself. */
  from: string;
  /** What it becomes; null for a wish. */
  to: string | null;
  /** As it was typed or picked: "2027-01-15". */
  raw?: string;
  edits: TextEdit[];
  /** Places that stay as they are. */
  off: ReadonlySet<string>;
  note?: string;
  /** Made by a model. */
  ai?: boolean;
}

const meet = (a: TextEdit, b: TextEdit): boolean => a.page === b.page && (a.start < b.end && b.start < a.end || (a.start === b.start && a.end === b.end));
const own = (id: string, edits: readonly TextEdit[]): TextEdit[] => edits.map((e, i) => ({ ...e, id: `${id}:${i + 1}` }));

/** Adds a change. What an older one wanted at the same places is given up: the last word counts. */
export function withChange(list: readonly Change[], c: Omit<Change, "off">): Change[] {
  const next: Change = { ...c, edits: own(c.id, c.edits), off: new Set() };
  return [...list.filter((x) => x.id !== c.id).map((x) => ({ ...x, edits: x.edits.filter((e) => !next.edits.some((n) => meet(e, n))) })), next].filter((x) => x.edits.length > 0);
}
export const without = (list: readonly Change[], id: string): Change[] => list.filter((c) => c.id !== id);
export const toggled = (list: readonly Change[], id: string, edit: string): Change[] =>
  list.map((c) => {
    if (c.id !== id) return c;
    const off = new Set(c.off);
    if (!off.delete(edit)) off.add(edit);
    return { ...c, off };
  });
/** Other words for one place of a change. */
export const reworded = (list: readonly Change[], id: string, edit: string, after: string): Change[] => list.map((c) => (c.id === id ? { ...c, off: new Set([...c.off].filter((x) => x !== edit)), edits: c.edits.map((e) => (e.id === edit ? { ...e, after } : e)) } : c));

/** What a printed line says with everything that is wanted so far. */
export function lineNow(list: readonly Change[], page: number, line: { start: number; end: number; text: string }): string {
  let out = "";
  let at = line.start;
  for (const e of wanted(list).filter((x) => x.page === page && x.start < line.end && x.end > line.start)) {
    if (e.start < at || e.end > line.end) continue;
    out += line.text.slice(at - line.start, e.start - line.start) + (e.after ?? "");
    at = e.end;
  }
  return out + line.text.slice(at - line.start);
}

/** Everything that will be done, in reading order. */
export const wanted = (list: readonly Change[]): TextEdit[] => list.flatMap((c) => c.edits.filter((e) => !c.off.has(e.id) && e.after !== null && e.after !== e.before)).sort((a, b) => a.page - b.page || a.start - b.start);

export const valueId = (v: Pick<DocValue, "kind" | "value">): string => `${v.kind}|${v.value}`;
/** A value replaced at all its places or at one of them, each in its own notation. */
export const replaceValue = (v: DocValue, to: string, pages: readonly OcrPage[], only?: FoundText): TextEdit[] => planReplace(only ? [only] : v.found, to, pages as OcrPage[]);

const word = /[A-Za-zÀ-ɏ0-9.,]/;
/** A line that was typed anew: only the part that differs is changed, whole words of it. */
export function lineEdit(page: number, line: { start: number; text: string }, next: string): TextEdit | null {
  const old = line.text;
  const to = next.replace(/\s*\n\s*/g, " ").trimEnd();
  if (to === old.trimEnd()) return null;
  let a = 0;
  while (a < old.length && a < to.length && old[a] === to[a]) a++;
  let b = 0;
  while (b < old.length - a && b < to.length - a && old[old.length - 1 - b] === to[to.length - 1 - b]) b++;
  while (a > 0 && word.test(old[a - 1]!) && (word.test(old[a] ?? "") || word.test(to[a] ?? ""))) a--;
  while (b > 0 && word.test(old[old.length - b]!) && (word.test(old[old.length - b - 1] ?? "") || word.test(to[to.length - b - 1] ?? ""))) b--;
  let before = old.slice(a, old.length - b);
  let after = to.slice(a, to.length - b);
  if (before === "" && after !== "") {
    // Letters that only come in: they are set together with a neighbour, whose look they take.
    const k = a > 0 ? 1 : 0;
    if (k) before = old[a - 1]! + before, after = old[a - 1]! + after, a -= 1;
    else if (b > 0) before += old[a]!, after += old[a]!;
  }
  return { id: "line", page, start: line.start + a, end: line.start + a + before.length, before, after, source: "rules", confidence: 1 };
}
