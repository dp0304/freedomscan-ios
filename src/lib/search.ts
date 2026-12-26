/** Search: what was asked for, the documents that have it, the line a word was found on, and marking the words in it. */
import { matchesFilters, parseSearchQuery, readSentence, searchFold, searchVariants, type ParsedQuery, type Sentence } from "@freedomscan/core";
import type { DocumentType, Locale } from "@freedomscan/schema";
import type { DocumentRecord, LibraryRepository, ListedDocument, TypeCount } from "./library/types.ts";
import { addDays, dayOf, isoDate } from "./time.ts";

export interface LocalQuery {
  /** Words and phrases, as they were typed. */
  terms: string[];
  /** 類型:收據 */
  types: DocumentType[];
  /** All of it, as the web app and a server understand it: #旅行, 資料夾:財務, 金額>100, -草稿 … */
  parsed: ParsedQuery;
}

/** `locale`: the reader's, who writes 12,50 or 12.50. */
export function parseLocalQuery(q: string, locale?: Locale): LocalQuery {
  const parsed = parseSearchQuery(q, locale);
  // The words as they were typed: they are looked for in either script anyway, and shown as they are.
  const typed = new Map(parsed.text.split(/\s+/).map((w) => [searchFold(w), w]));
  return { terms: [...parsed.terms.map((w) => typed.get(w) ?? w), ...parsed.phrases], types: parsed.types, parsed };
}

/** Nothing to look for yet. */
export const isBlank = ({ terms, types, parsed: p }: LocalQuery): boolean => terms.length + types.length + p.filters.length + p.tags.length + p.folders.length + (p.exclude?.length ?? 0) === 0;

/** The text comes along when words were looked for. */
export type Hit = ListedDocument & { text?: string };

export interface Found {
  docs: Hit[];
  /** Words to mark in them. */
  marks: string[];
  /** How the question was understood, when that is what found them and not each of its words. */
  meant: Sentence | null;
  /** It names a time, and nothing is from then. */
  late: boolean;
}

export interface Asked {
  now: Date;
  locale?: Locale;
  types?: readonly DocumentType[];
  period?: Period;
  limit?: number;
}

/**
 * What the library has for a query: the documents with every word of it, and if there are none, or if it names a
 * time, those that answer it as a sentence ("上個月麵包店的收據").
 */
export async function findDocuments(repo: Pick<LibraryRepository, "listDocuments" | "searchDocuments" | "answerDocuments">, query: string, { now, locale, types = [], period = "any", limit = 200 }: Asked): Promise<Found> {
  const { terms, types: named, parsed } = parseLocalQuery(query, locale);
  const wanted = types.length > 0 ? [...types] : named;
  const asks = parsed.filters.length + parsed.tags.length + parsed.folders.length > 0;
  const only = (d: ListedDocument) =>
    inPeriod(d, period, now) &&
    (!asks || matchesFilters({ id: d.id, title: d.title, type: d.type, folder: d.folderPath, tags: d.tags, documentDate: d.documentDate, fields: d.meta.fields, pages: [] }, { ...parsed, types: [] }));
  const scope = { limit, ...(wanted.length ? { types: wanted } : {}), ...(parsed.exclude?.length ? { without: parsed.exclude } : {}), ...(asks || period !== "any" ? { only } : {}) };
  if (terms.length === 0) {
    const docs = scope.without ? await repo.searchDocuments({ ...scope, terms }) : (await repo.listDocuments()).filter((d) => (wanted.length === 0 || wanted.includes(d.type)) && only(d));
    return { docs, marks: [], meant: null, late: false };
  }
  const exact = await repo.searchDocuments({ ...scope, terms });
  const meant = readSentence(parsed, isoDate(now));
  // One word that is nowhere has nothing more to say.
  const plain = terms.length === 1 && meant.words.length === 1 && meant.types.length === 0;
  if (!meant.dates && (exact.length > 0 || plain)) return { docs: exact, marks: terms, meant: null, late: false };
  const answers = await repo.answerDocuments(meant, { ...scope, limit: Math.min(limit, 60) });
  const late = !!meant.dates && !answers.some((x) => x.timely);
  if (answers.length === 0 || (exact.length > 0 && late)) return { docs: exact, marks: terms, meant: null, late: false };
  const first = new Set(exact.map((d) => d.id));
  return { docs: [...exact, ...answers.filter((x) => !first.has(x.doc.id)).map((x) => x.doc)], marks: [...terms, ...meant.words], meant, late };
}

const finders = new Map<string, RegExp>();
/** Finds a word however it is written: 確認 in 确认, café in CAFE. Looks at the text as it is, so long ones cost nothing extra. */
function finder(term: string): RegExp {
  let r = finders.get(term);
  if (!r) {
    if (finders.size > 60) finders.clear();
    r = new RegExp([...searchFold(term)].map((c) => (c.length > 1 ? c : `[${searchVariants(c).replace(/[\\\]^-]/g, "\\$&")}]`)).join(""), "g");
    finders.set(term, r);
  }
  r.lastIndex = 0;
  return r;
}

/** Whether all words of `query` appear in `text`, in either Chinese script, any case, with or without accents. */
export function hasWords(text: string, query: string): boolean {
  return query.split(/\s+/).every((w) => !w || finder(w).test(text));
}

export interface Piece {
  text: string;
  hit: boolean;
}

/** Cuts `text` at every place one of `terms` appears, however it is written there. */
export function markHits(text: string, terms: readonly string[]): Piece[] {
  const marks = new Uint8Array(text.length);
  for (const raw of terms) {
    const term = raw.trim();
    if (term) for (const m of text.matchAll(finder(term))) marks.fill(1, m.index, m.index + m[0].length);
  }
  const out: Piece[] = [];
  for (let i = 0; i < text.length; ) {
    let j = i + 1;
    while (j < text.length && marks[j] === marks[i]) j++;
    out.push({ text: text.slice(i, j), hit: marks[i] === 1 });
    i = j;
  }
  return out;
}

/** The piece of a document's text around the first word that was found, or null when only its name matched. */
export function snippetOf(text: string, terms: readonly string[], before = 14, length = 90): string | null {
  let at = -1;
  for (const raw of terms) {
    const i = raw.trim() ? (finder(raw.trim()).exec(text)?.index ?? -1) : -1;
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return null;
  const lineStart = text.lastIndexOf("\n", at) + 1;
  const start = Math.max(lineStart, at - before);
  const piece = text.slice(start, start + length).replace(/\s+/g, " ").trim();
  return `${start > lineStart ? "…" : ""}${piece}${start + length < text.length ? "…" : ""}`;
}

export type Period = "any" | "week" | "month" | "year";
export const PERIODS: readonly Period[] = ["any", "week", "month", "year"];

/** Documents scanned (or dated) within the last days. */
export function inPeriod(doc: Pick<DocumentRecord, "capturedAt" | "documentDate">, period: Period, now: Date): boolean {
  if (period === "any") return true;
  const from = isoDate(addDays(now, period === "week" ? -7 : period === "month" ? -30 : -365));
  return dayOf(doc.capturedAt) >= from || (doc.documentDate !== null && doc.documentDate >= from && doc.documentDate <= isoDate(now));
}

/** The kinds of documents there are, the most frequent first; what has no kind of its own closes the list. */
export const typesInOrder = (counts: readonly TypeCount[]): TypeCount[] => [...counts].sort((a, b) => Number(a.type === "other") - Number(b.type === "other") || b.count - a.count);

const MAX_RECENT = 8;
export function rememberSearch(list: readonly string[], q: string): string[] {
  const s = q.trim();
  if (s.length < 2) return [...list];
  return [s, ...list.filter((x) => x.toLowerCase() !== s.toLowerCase())].slice(0, MAX_RECENT);
}
