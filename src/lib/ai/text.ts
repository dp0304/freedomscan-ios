/** Text that comes back from a model, and text of a document: cutting it up for the screen. */
import { sentences, tokenize } from "@freedomscan/ai";
import type { DocumentType } from "@freedomscan/schema";
import { fold, saysAbout, topicsOf, type Topic } from "./related.ts";

export { plainAnswer, richSpans, richText, type RichBlock, type RichSpan } from "./rich.ts";

// The document ------------------------------------------------------------------------------------

export interface Passage {
  page: number;
  /** The sentence, with its neighbours when it is short. */
  text: string;
  /** The sentence alone, for finding its place. */
  quote: string;
  /** Pieces of `text` that match the question, as they are written there. */
  marks: string[];
}

/** Room for a sentence and what explains it. */
const ENOUGH = 56;
const ROOM = 150;

/**
 * Where a document speaks about a question: the answer of a phone without AI. By the question's own
 * words, whichever Chinese script they are in, and by the words such papers use for the same thing.
 * Best first; sentences that share only one common word with a longer question are left out.
 */
export function passagesFor(question: string, pages: readonly { page: number; text: string }[], max = 4): Passage[] {
  const asked = fold(question);
  const want = new Set(tokenize(asked));
  const topics = topicsOf(asked);
  if (want.size === 0 && topics.length === 0) return [];
  // A word that is on every line says little.
  const seen = new Map<string, number>();
  const found: { page: number; line: number; parts: readonly string[]; quote: string; text: string; at: number; from: number; to: number; words: string[]; said: number }[] = [];
  const wordsIn = (folded: string) => {
    const terms = new Set(tokenize(folded));
    return [...want].filter((w) => terms.has(w));
  };
  let line = 0;
  for (const p of pages) {
    for (const paragraph of p.text.split(/\r?\n/)) {
      line++;
      const parts = sentences(paragraph);
      parts.forEach((quote, at) => {
        if (quote.length < 2) return;
        const own = wordsIn(fold(quote));
        for (const w of own) seen.set(w, (seen.get(w) ?? 0) + 1);
        if (own.length === 0 && saysAbout(fold(quote), topics) === 0) return;
        // "From 1 January to 31 December; renewal may be agreed.": the first half has the answer.
        const near = withNeighbours(parts, at);
        const text = fold(near.text);
        found.push({ page: p.page, line, parts, quote, at, ...near, words: wordsIn(text), said: saysAbout(text, topics) });
      });
    }
  }
  const weight = (w: string) => Math.log(1 + (found.length + 1) / (seen.get(w) ?? 1));
  // A heading alone names the matter and says nothing about it.
  const scored = found.map((f) => ({ ...f, score: f.words.reduce((n, w) => n + weight(w), f.said) * (f.text.length < 16 ? 0.5 : 1) }));
  const best = Math.max(0, ...scored.map((s) => s.score));
  const out: typeof scored = [];
  for (const s of scored.filter((x) => x.score >= best * 0.45).sort((a, b) => b.score - a.score || a.line - b.line)) {
    // Neighbours of one line are one place: said together, not the same words twice.
    const near = out.find((x) => x.line === s.line && s.from <= x.to && s.to >= x.from);
    if (near) {
      const from = Math.min(near.from, s.from), to = Math.max(near.to, s.to);
      const text = glued(near.parts, from, to);
      if (text.length <= ROOM) Object.assign(near, { from, to, text });
    } else if (out.length < max && !out.some((x) => x.text === s.text)) out.push(s);
  }
  return out.map((s) => ({ page: s.page, text: s.text, quote: s.quote, marks: marksIn(s.text, want, topics) }));
}

const glued = (parts: readonly string[], from: number, to: number): string => parts.slice(from, to + 1).reduce((a, b) => (/[\u2e80-\uffef]$/.test(a) ? a + b : `${a} ${b}`));

function withNeighbours(parts: readonly string[], at: number): { text: string; from: number; to: number } {
  let from = at, to = at;
  let text = parts[at]!;
  while (text.length < ENOUGH) {
    const before = parts[from - 1], after = parts[to + 1];
    if (before !== undefined && text.length + before.length <= ROOM) from--;
    else if (after !== undefined && text.length + after.length <= ROOM) to++;
    else break;
    text = glued(parts, from, to);
  }
  return { text, from, to };
}

function marksIn(text: string, words: ReadonlySet<string>, topics: readonly Topic[]): string[] {
  const folded = fold(text);
  if (folded.length !== text.length) return [];
  const out = new Set<string>();
  for (const t of topics) for (const m of folded.matchAll(t.says)) out.add(text.slice(m.index, m.index + m[0].length));
  for (const w of words) {
    for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + 1)) {
      const part = /^[a-z0-9]/.test(w) && (/[a-z0-9]/.test(folded[i - 1] ?? "") || /[a-z0-9]/.test(folded[i + w.length] ?? ""));
      if (!part) out.add(text.slice(i, i + w.length));
    }
  }
  return [...out];
}

const squeeze = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The lines of a page that make up a quoted sentence, in order. Empty when it can't be found. */
export function linesOfQuote<L extends { text: string }>(quote: string | undefined, lines: readonly L[]): L[] {
  const q = squeeze((quote ?? "").replace(/…$/, ""));
  if (q.length < 2) return [];
  const parts = lines.map((l) => squeeze(l.text));
  const all = parts.join("");
  const at = all.indexOf(q);
  if (at >= 0) {
    let pos = 0;
    return lines.filter((_l, i) => {
      const from = pos;
      pos += (parts[i] as string).length;
      return pos > at && from < at + q.length;
    });
  }
  // Recognised a little differently: the lines that share most of their letters with the quote.
  return lines.filter((_l, i) => {
    const p = parts[i] as string;
    return p.length >= 4 && (q.includes(p) || p.includes(q));
  });
}

// Questions people ask about a kind of document -------------------------------------------------

const BY_TYPE: Partial<Record<DocumentType, readonly string[]>> = {
  contract: ["aix.q.contract.end", "aix.q.contract.pay", "aix.q.contract.cancel", "aix.q.contract.risk"],
  lease: ["aix.q.lease.deposit", "aix.q.lease.repair", "aix.q.contract.end", "aix.q.contract.cancel"],
  bill: ["aix.q.bill.due", "aix.q.bill.why", "aix.q.bill.how"],
  invoice: ["aix.q.bill.due", "aix.q.invoice.items", "aix.q.invoice.tax"],
  receipt: ["aix.q.receipt.items", "aix.q.receipt.return"],
  bank_statement: ["aix.q.bank.out", "aix.q.bank.fees"],
  pay_stub: ["aix.q.pay.net", "aix.q.pay.deductions"],
  tax_form: ["aix.q.bill.due", "aix.q.tax.owed"],
  insurance_policy: ["aix.q.insurance.covers", "aix.q.insurance.not", "aix.q.insurance.claim"],
  insurance_card: ["aix.q.insurance.claim"],
  warranty: ["aix.q.warranty.until", "aix.q.warranty.how"],
  medical_record: ["aix.q.medical.plain", "aix.q.medical.next", "aix.q.medical.odd"],
  exam_paper: ["aix.q.exam.topics", "aix.q.exam.hard"],
  notes: ["aix.q.notes.test", "aix.q.notes.explain"],
  form: ["aix.q.form.need", "aix.q.form.due"],
};
const GENERAL = ["aix.q.what", "aix.q.todo", "aix.q.numbers"];

/** Catalogue keys, the most useful first. */
export function questionsFor(type: DocumentType): string[] {
  return [...(BY_TYPE[type] ?? []), ...GENERAL].slice(0, 4);
}

/** A sentence with a name in it: no space between Chinese characters, one before Latin letters. */
export const closeUp = (s: string): string => s.replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g, "$1");
