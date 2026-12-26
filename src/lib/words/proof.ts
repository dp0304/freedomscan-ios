/** What the proofreading screen shows: pieces of the text around each finding, and what was decided. */
import { proofread, type ProofEdit, type ProofKind, type TextEdit } from "@freedomscan/core";

export interface Decision {
  /** The new words; null: this is no mistake. */
  after: string | null;
}
export type Decisions = ReadonlyMap<string, Decision>;

/** The same place in the same text, whoever found it and in whichever run. */
export const placeKey = (e: Pick<TextEdit, "page" | "start" | "before">): string => `${e.page}:${e.start}:${e.before}`;

/** Findings about a word, which can be right in every document of this person. */
const WORDS: ReadonlySet<ProofKind> = new Set(["typo", "wrong_char", "script", "inconsistent", "repeated"]);
export const isWordFinding = (e: Pick<ProofEdit, "kind">): boolean => WORDS.has(e.kind);
export const withoutKnown = (edits: readonly ProofEdit[], known: ReadonlySet<string>): ProofEdit[] => edits.filter((e) => !(isWordFinding(e) && known.has(e.before.trim())));

/** A page to judge findings by. Text that came with a file was typed that way; anything else was read from a picture. */
type ReadPage = { page: number; text: string; ocr?: { from: string } | null };
const sameSign = (a: string, b: string | null): boolean => b !== null && a.normalize("NFKC") === b.normalize("NFKC");
/** Wide or narrow signs in a scan are the reader's choice, unless the page does it again and again. */
const OFTEN = 3;

/** Letters a reader takes for each other, as one. */
const blurred = (s: string): string =>
  s.normalize("NFKC").toLowerCase().replace(/\s|[.,'’·-]/g, "").replace(/rn/g, "m").replace(/[e]/g, "c").replace(/[li1|!j]/g, "l").replace(/[0odq]/g, "o").replace(/[5s]/g, "s").replace(/[8b]/g, "b").replace(/[2z]/g, "z").replace(/[uv]/g, "u").replace(/[hn]/g, "n");

/**
 * The rules' findings without what is the reading's fault: a bracket at the edge of a few words is a
 * stroke of a stamp or a frame, whether a sign is wide or narrow cannot be seen on paper, of two
 * quotation marks one is often read as a straight one, and a ruled line can cut an amount in two.
 */
export function plausible(edits: readonly ProofEdit[], pages: readonly ReadPage[]): ProofEdit[] {
  const by = new Map(pages.map((p) => [p.page, p]));
  const widths = new Map<string, number>();
  for (const e of edits) if (e.kind === "width") widths.set(e.before, (widths.get(e.before) ?? 0) + 1);
  return edits.filter((e) => {
    const page = by.get(e.page);
    if (e.source !== "rules" || !page) return true;
    const { text } = page;
    const from = text.lastIndexOf("\n", e.start - 1) + 1;
    const end = text.indexOf("\n", e.end);
    const line = text.slice(from, end < 0 ? text.length : end);
    if (e.kind === "bracket" && /["“”„]/.test(e.before)) return (line.match(/["“”„]/g) ?? []).length % 2 === 1;
    if (page.ocr && page.ocr.from !== "ocr") return true;
    if (e.kind === "width") return widths.get(e.before)! >= OFTEN;
    if (e.kind === "inconsistent") return ![e.after, ...(e.options ?? [])].some((o) => o && o !== e.before && blurred(o) === blurred(e.before));
    if (e.kind === "bracket") {
      if (sameSign(e.before, e.after)) return false;
      if ((line.match(/\p{L}/gu) ?? []).length < 8) return false;
      const opens = /\p{Ps}|\p{Pi}/u.test(e.before);
      return /\S/.test((opens ? line[e.end - from] : line[e.start - from - 1]) ?? "");
    }
    if (e.kind === "amount") {
      const whole = line.replace(/(\d)[\t ]+(?=[.,]?\d)/g, "$1");
      return whole === line || proofread([{ page: 1, text: whole }], { kinds: ["amount"] }).edits.length > 0;
    }
    return true;
  });
}

/** Kept as one line, newest last, so that it fits the settings. */
export const readKnown = (saved: string): string[] => saved.split("\n").filter(Boolean);
export const addKnown = (saved: string, word: string, most = 400): string => [...readKnown(saved).filter((w) => w !== word), word.trim().replace(/\s+/g, " ")].slice(-most).join("\n");

/** What is changed when the decisions are carried out. */
export const accepted = (edits: readonly ProofEdit[], decisions: Decisions): TextEdit[] =>
  edits.flatMap((e) => {
    const d = decisions.get(placeKey(e));
    return d && d.after !== null && d.after !== e.before ? [{ ...e, after: d.after }] : [];
  });
export const openOnes = (edits: readonly ProofEdit[], decisions: Decisions): ProofEdit[] => edits.filter((e) => !decisions.has(placeKey(e)));

/** From `at` on, the next one that needs a decision, going round. -1: all are decided. */
export function nextOpen(edits: readonly ProofEdit[], decisions: Decisions, at: number): number {
  for (let i = 0; i < edits.length; i++) {
    const n = (at + i) % edits.length;
    if (!decisions.has(placeKey(edits[n]!))) return n;
  }
  return -1;
}

export interface Excerpt {
  page: number;
  start: number;
  end: number;
  /** Text before or after it was left out. */
  cut: [before: boolean, after: boolean];
  parts: ({ text: string } | { edit: ProofEdit; index: number })[];
}

const AROUND = 56;
const APART = 170;
const EDGE = /[\s。！？!?；;，,、]/;

/** To the nearest place where a sentence or a word ends, so that no word is cut in two. */
function edge(text: string, at: number, step: 1 | -1, limit: number): number {
  for (let i = 0; i < 24; i++) {
    const p = at + step * i;
    if (step < 0 ? p <= limit : p >= limit) return limit;
    if (EDGE.test(text[p - 1] ?? "")) return p;
  }
  return at;
}

/** Pieces of the paragraphs that have findings in them, in reading order. */
export function excerpts(pages: readonly { page: number; text: string }[], edits: readonly ProofEdit[]): Excerpt[] {
  const out: Excerpt[] = [];
  for (const { page, text } of pages) {
    const mine = edits.map((edit, index) => ({ edit, index })).filter((x) => x.edit.page === page);
    if (mine.length === 0) continue;
    // Paragraphs a finding lies in; one that reaches over a break takes both.
    let group: typeof mine = [];
    let from = 0, to = 0;
    const flush = () => {
      if (group.length === 0) return;
      const a0 = group[0]!.edit.start, b0 = Math.max(...group.map((g) => g.edit.end));
      const whole = to - from <= 200;
      const start = whole ? from : a0 - from <= AROUND * 1.5 ? from : edge(text, a0 - AROUND, -1, from);
      const end = whole ? to : to - b0 <= AROUND * 1.5 ? to : edge(text, b0 + AROUND, 1, to);
      const parts: Excerpt["parts"] = [];
      let at = start;
      for (const g of group) {
        if (g.edit.start > at) parts.push({ text: text.slice(at, g.edit.start) });
        parts.push(g);
        at = Math.max(at, g.edit.end);
      }
      if (at < end) parts.push({ text: text.slice(at, end) });
      out.push({ page, start, end, cut: [start > from, end < to], parts });
      group = [];
    };
    for (const x of mine) {
      const a = text.lastIndexOf("\n", x.edit.start - 1) + 1;
      const next = text.indexOf("\n", Math.max(x.edit.end, x.edit.start));
      const b = next < 0 ? text.length : next;
      const last = group[group.length - 1];
      if (last && a < to && (to - from <= 200 || x.edit.start - last.edit.end < APART)) to = Math.max(to, b);
      else {
        flush();
        from = a, to = b;
      }
      group.push(x);
    }
    flush();
  }
  return out;
}

/** How often each kind occurs, most frequent first. */
export function kindsOf(edits: readonly ProofEdit[]): { kind: ProofKind; count: number }[] {
  const n = new Map<ProofKind, number>();
  for (const e of edits) n.set(e.kind, (n.get(e.kind) ?? 0) + 1);
  return [...n].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count);
}
