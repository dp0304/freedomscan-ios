/**
 * Marks on a page: what the rules, an AI or the user decided about each question, and where the sign
 * and the right answer stand. The screen and the saved copy use the same places.
 *
 * What the user decides wins: a mark by hand covers the machine's mark of the same question.
 */
import type { GradeItem, GradeVerdict } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { defaultLayer } from "@freedomscan/studio/create";
import type { Layer } from "@freedomscan/studio/types";
import { plainMath } from "../ai/math.ts";
import { area, overlap } from "./frames.ts";

export type Point = readonly [number, number];

export interface Mark {
  id: string;
  /** Page key. */
  key: string;
  /** The question on the page; null: a model named it without a place. */
  box: Box | null;
  /** Centre of the sign, as fractions of the page. */
  at: Point | null;
  /** Side of the sign as a share of the page's width. */
  size: number;
  /** `none`: the user took the machine's mark away. */
  verdict: GradeVerdict | "none";
  by: "rule" | "ai" | "hand";
  number?: string;
  question: string;
  /** What the pupil wrote; null: nothing, undefined: not known (marked by hand). */
  answer?: string | null;
  correct?: string;
  explanation?: string;
  subject?: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const SIGN = { min: 0.027, max: 0.056 };

/** Behind the words, about as high as they are; at the edge of the page over their end. `aspect`: width / height of the page. */
export function signAt(r: Box, aspect: number, tight: boolean): { at: Point; size: number } {
  const high = (r[3] - r[1]) / Math.max(0.05, aspect);
  const size = clamp(high * 1.3, SIGN.min, SIGN.max);
  const x = r[2] + size * (tight ? 0.62 : 0.55);
  // A question of several lines gets its sign at the first ones, where people look for it.
  const y = high > size * 2.2 ? r[1] + size * aspect * 0.8 : (r[1] + r[3]) / 2;
  return { at: [clamp(x, size / 2, 1 - size / 2 - 0.004), clamp(y, (size * aspect) / 2, 1 - (size * aspect) / 2)], size };
}

export function marksOf(items: readonly GradeItem[], key: string, aspect: number, by: "rule" | "ai"): Mark[] {
  return items.map((i) => {
    const place = i.answerBox ?? i.box;
    const sign = place ? signAt(place, aspect, i.answerBox !== undefined) : { at: null, size: SIGN.min };
    return {
      id: `${by}-${key}-${i.id}`,
      key,
      box: i.box ?? i.answerBox ?? null,
      ...sign,
      verdict: i.answer === null ? "unsure" : i.verdict,
      by: i.source === "rules" ? "rule" : by,
      question: i.question,
      answer: i.answer,
      ...(i.number ? { number: i.number } : {}),
      ...(i.correct ? { correct: i.correct } : {}),
      ...(i.explanation ? { explanation: i.explanation } : {}),
      ...(i.subject ? { subject: i.subject } : {}),
    };
  });
}

const letters = (s: string): string[] => Array.from(plainMath(s).matchAll(/\p{L}+/gu), (m) => m[0]);

/**
 * What the phone's rules may say by themselves. They find sums in any text; "a² · a³ = a⁵" in a printed
 * question is no sum somebody left open, and "1 – 6 講" beside a "12 月" is none that somebody did.
 */
export function countable(items: readonly GradeItem[]): GradeItem[] {
  return items.filter((i) => {
    const words = letters(i.question);
    if (i.answer === null) return i.correct !== undefined && words.length === 0;
    // A unit nobody asked for ("12 - 5 = 7 個") is fine as long as the question has none of its own.
    if (i.verdict === "right" || words.length === 0 || i.kind === "conversion" || i.kind === "equation") return true;
    return letters(i.answer).every((w) => words.includes(w));
  });
}

const wording = (s: string) => plainMath(s).replace(/[\s=＝_□?？()（）]/g, "").toLowerCase();

/** Whether both are about the same question. */
export function sameQuestion(a: Mark, b: Mark): boolean {
  if (a.key !== b.key) return false;
  if (a.id === b.id) return true;
  if (a.box && b.box) {
    const small = Math.min(area(a.box), area(b.box));
    return small > 0 && overlap(a.box, b.box) / small > 0.6;
  }
  return a.question !== "" && wording(a.question) === wording(b.question);
}

/** The marks that count: the user's own, and the machine's where the user said nothing. */
export function settle(machine: readonly Mark[], hand: readonly Mark[]): Mark[] {
  const open = machine.filter((m) => !hand.some((h) => sameQuestion(h, m)));
  return [...open, ...hand].filter((m) => m.verdict !== "none").sort(inOrder);
}

function inOrder(a: Mark, b: Mark): number {
  if (!a.box || !b.box) return Number(!a.box) - Number(!b.box);
  const mid = Math.abs(a.box[1] + a.box[3] - b.box[1] - b.box[3]) / 2;
  return mid < 0.4 * Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1]) ? a.box[0] - b.box[0] : a.box[1] - b.box[1];
}

export interface Tally {
  right: number;
  wrong: number;
  /** Nobody is sure; nothing was written there. */
  unsure: number;
  blank: number;
  /** Questions that count for the score. */
  judged: number;
}
export function tally(marks: readonly Mark[]): Tally {
  const n = { right: 0, wrong: 0, unsure: 0, blank: 0 };
  for (const m of marks) {
    if (m.answer === null && m.by !== "hand") n.blank++;
    else if (m.verdict !== "none") n[m.verdict]++;
  }
  return { ...n, judged: n.right + n.wrong + n.blank };
}

/** A tap: ✓, then ✗, then nothing. */
export const nextVerdict = (v: Mark["verdict"]): Mark["verdict"] => (v === "right" ? "wrong" : v === "none" ? "right" : "none");

/** The mark for a tap on a question, or on a free place of the page. */
export function markByHand(id: string, key: string, tap: Point, block: Box | null, aspect: number): Mark {
  const box: Box = block ?? [0.03, clamp(tap[1] - 0.05 * aspect, 0, 1), 0.97, clamp(tap[1] + 0.05 * aspect, 0, 1)];
  const size = clamp(((box[3] - box[1]) / Math.max(0.05, aspect)) * 1.1, 0.04, SIGN.max);
  return { id, key, box, at: [clamp(tap[0], size / 2, 1 - size / 2), clamp(tap[1], (size * aspect) / 2, 1 - (size * aspect) / 2)], size, verdict: "right", by: "hand", question: "" };
}

/** The mark under a finger: its sign first, then its question. */
export function markAt(marks: readonly Mark[], x: number, y: number, aspect: number): Mark | null {
  let best: Mark | null = null;
  let near = Infinity;
  for (const m of marks) {
    if (!m.at) continue;
    const d = Math.hypot(x - m.at[0], (y - m.at[1]) / aspect);
    if (d < Math.max(m.size * 0.8, 0.045) && d < near) {
      best = m;
      near = d;
    }
  }
  if (best) return best;
  const inside = marks.filter((m) => m.box && x >= m.box[0] && x <= m.box[2] && y >= m.box[1] && y <= m.box[3]);
  return inside.reduce<Mark | null>((a, m) => (!a?.box || area(m.box!) < area(a.box) ? m : a), null);
}

// The right answer beside the sign -----------------------------------------------------------------

const LONGEST = 18;
const wide = (s: string): number => Array.from(s).reduce((n, ch) => n + (/[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-｠…]/.test(ch) ? 1 : /[A-Z@%mw÷×+=]/.test(ch) ? 0.68 : 0.55), 0);

export interface Beside {
  text: string;
  /** Left, top, width and height as fractions of the page. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Letter height as a share of the page's width. */
  size: number;
}

/** Next to the sign when nothing stands there, otherwise under the answer. */
export function answerBeside(m: Mark, others: readonly Mark[], aspect: number): Beside | null {
  if (!m.at || !m.correct || m.verdict === "right" || m.verdict === "none") return null;
  const whole = plainMath(m.correct).replace(/\s+/g, " ").trim();
  if (!whole) return null;
  const chars = Array.from(whole);
  const text = chars.length > LONGEST ? `${chars.slice(0, LONGEST - 1).join("")}…` : whole;
  const size = clamp(m.size * 0.72, 0.021, 0.034);
  const width = (wide(text) + 0.7) * size;
  const height = size * 1.45 * aspect;
  const left = m.at[0] + m.size * 0.62;
  const row = others.filter((o) => o !== m && o.key === m.key && o.box && o.box[0] > m.at![0] && Math.abs((o.box[1] + o.box[3]) / 2 - m.at![1]) < height);
  const free = Math.min(0.995, ...row.map((o) => o.box![0]));
  if (left + width <= free) return { text, left, top: m.at[1] - height / 2, width, height, size };
  const under = (m.box ? Math.max(m.box[3], m.at[1] + (m.size * aspect) / 2) : m.at[1] + (m.size * aspect) / 2) + 0.002;
  return { text, left: clamp(m.at[0] + m.size / 2 - width, 0.005, Math.max(0.005, 0.995 - width)), top: Math.min(under, 1 - height), width, height, size };
}

// The saved copy -----------------------------------------------------------------------------------

/** Colours on paper, the same in the light and the dark app. */
export const INK = { right: "#12805C", wrong: "#D92D20", unsure: "#B25E09" } as const;

/** Everything of one page as layers of the editor, so that a mark can still be moved or taken away. */
export function markLayers(marks: readonly Mark[], aspect: number, o: { maru: boolean; score?: string }): Layer[] {
  const out: Layer[] = [];
  const y = (f: number) => (f * 1000) / aspect;
  for (const m of marks) {
    if (!m.at || m.verdict === "none") continue;
    const color = INK[m.verdict];
    const side = m.size * 1000;
    const at = { cx: m.at[0] * 1000, cy: y(m.at[1]) };
    if (m.verdict === "unsure") out.push(defaultLayer("text", { ...at, text: "?", size: side, weight: 700, color, align: "center" }));
    else {
      const shape = m.verdict === "wrong" ? "cross" : o.maru ? "oval" : "check";
      out.push(defaultLayer(shape, { ...at, w: side, h: side, stroke: color, strokeWidth: side * 0.14, fill: null }));
    }
    const a = answerBeside(m, marks, aspect);
    if (a) out.push(defaultLayer("text", { text: a.text, size: a.size * 1000, weight: 700, color: INK.wrong, align: "left", background: "#FFFFFF", cx: (a.left + a.width / 2) * 1000, cy: y(a.top + a.height / 2) }));
  }
  if (o.score) out.push(defaultLayer("text", { text: o.score, size: 52, weight: 700, color: INK.wrong, align: "right", cx: 1000 - 40 - wide(o.score) * 26, cy: 56 }));
  return out;
}
