/**
 * Résumés and letters made from templates: what can be filled in, in which order, what is there
 * already, and which field a word on the finished page came from.
 */
import type { ResumeId, DocumentId, Slot } from "@freedomscan/studio/compose";
import { templateInfo } from "@freedomscan/studio/compose/registry";
import type { DefaultFolderKey, DocumentType } from "@freedomscan/schema";
import type { PageLang } from "../pictures/lang.ts";

export type Values = Record<string, unknown>;
export type TemplateId = ResumeId | DocumentId;
export type PaperKind = "resume" | "document";
export const kindOf = (template: string): PaperKind => (template.startsWith("resume-") ? "resume" : "document");

/** Fields that are filled in together. */
export interface Group {
  id: string;
  slots: readonly Slot[];
}

const PERSON: readonly string[] = ["name", "headline", "phone", "email", "city", "website", "facts"];

/** A résumé is written section by section, a letter in one go. */
export function groupsOf(template: string): Group[] {
  const slots = templateInfo(template).slots.filter((s) => s.kind !== "photo");
  if (kindOf(template) === "document") return [{ id: "all", slots }];
  return [{ id: "person", slots: slots.filter((s) => PERSON.includes(s.key)) }, ...slots.filter((s) => !PERSON.includes(s.key)).map((s) => ({ id: s.key, slots: [s] }))];
}
export const groupOf = (groups: readonly Group[], slot: string): number =>
  Math.max(
    0,
    groups.findIndex((g) => g.slots.some((s) => s.key === slot)),
  );

/** What an entry of a list consists of, the most telling first. Entries inside entries are left to `text`. */
export function fieldsOf(slot: Slot): readonly Slot[] {
  const order = ["title", "name", "item", "task", "org", "owner", "from", "to", "date", "due", "place", "level", "points", "text", "detail", "items"];
  const at = (k: string) => (order.indexOf(k) + order.length + 1) % (order.length + 1);
  return (slot.fields ?? []).filter((f) => f.key !== "entries").sort((a, b) => at(a.key) - at(b.key));
}

// Values ----------------------------------------------------------------------------------------------

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
export const isFilled = (v: unknown): boolean => (Array.isArray(v) ? v.some(isFilled) : typeof v === "object" && v !== null ? Object.values(v).some(isFilled) : text(v) !== "");

/** Without empty fields and entries: a heading with nothing under it is not printed. */
export function cleaned<T>(v: T): T {
  if (Array.isArray(v)) return v.filter(isFilled).map((x: unknown) => cleaned(x)) as T;
  if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (isFilled(x) ? [[k, cleaned(x)]] : []))) as T;
  return (typeof v === "string" ? v.trim() : v) as T;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** The first thing said in an entry: its name in a list. */
export function nameOf(slot: Slot, entry: unknown): string {
  if (typeof entry !== "object" || entry === null) return text(entry);
  const e = entry as Values;
  return (
    fieldsOf(slot)
      .map((f) => text(e[f.key]))
      .find(Boolean) ?? ""
  );
}

/** A value in one line, in the app's words. `date` writes an ISO date. */
export function summary(slot: Slot, value: unknown, lang: PageLang, date: (iso: string) => string): string {
  if (slot.choices) return slot.choices.find((c) => c.value === value)?.label[lang] ?? "";
  if (Array.isArray(value))
    return value
      .map((x) => nameOf(slot, x))
      .filter(Boolean)
      .join(lang === "en" ? ", " : "、");
  const s = text(value).replace(/\s+/g, " ");
  return ISO.test(s) ? date(s) : s;
}

export const missing = (template: string, values: Values): string[] =>
  templateInfo(template)
    .slots.filter((s) => s.required && !isFilled(values[s.key]))
    .map((s) => s.key);

/** "2021-07", "2021" or null for words of one's own. */
export function monthOf(v: unknown): { year: number; month: number | null } | null {
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-\d{1,2})?$/.exec(text(v));
  if (!m) return null;
  const month = m[2] ? Number(m[2]) : null;
  return month !== null && (month < 1 || month > 12) ? null : { year: Number(m[1]), month };
}
export const monthValue = (year: number, month: number | null): string => (month ? `${year}-${String(month).padStart(2, "0")}` : String(year));

/** Days from the first to the last, both counted. */
export function daysOf(start: unknown, end: unknown): number | null {
  if (!ISO.test(text(start)) || !ISO.test(text(end))) return null;
  const n = Math.round((Date.parse(`${text(end)}T00:00:00Z`) - Date.parse(`${text(start)}T00:00:00Z`)) / 86_400_000) + 1;
  return n >= 1 ? n : null;
}
/** Keeps a leave's number of days in step with its dates until someone writes their own. */
export function withDays(before: Values, after: Values): Values {
  const was = daysOf(before.start, before.end);
  const now = daysOf(after.start, after.end);
  if (now === was || (isFilled(after.days) && text(after.days) !== String(was))) return after;
  return { ...after, days: now ?? undefined };
}

// A new one ---------------------------------------------------------------------------------------------

/** What stays the same from one leave request or receipt to the next. */
const STAYS: Partial<Record<TemplateId, readonly string[]>> = {
  "doc-leave-request": ["applicant", "department", "position", "to", "contact"],
  "doc-handover": ["from", "department"],
  "doc-iou": ["lender", "place", "currency"],
  "doc-receipt": ["payee", "contact", "method", "currency"],
  "doc-minutes": ["place", "recorder"],
  "doc-statement": ["name", "idNumber", "contact"],
  "doc-power-of-attorney": ["principal", "principalId", "principalPhone"],
  "doc-employment": ["company", "companyId", "address", "contact"],
};
export const stays = (template: string): readonly string[] => STAYS[template as TemplateId] ?? [];

const MONEY: Record<string, string> = { TW: "TWD", CN: "CNY", HK: "HKD", US: "USD", GB: "GBP", JP: "JPY", SG: "SGD" };
const EURO = new Set(["DE", "FR", "IT", "ES", "PT", "AT", "BE", "NL", "IE", "FI", "GR", "LU", "SK", "SI", "EE", "LV", "LT", "HR", "CY", "MT"]);

/** Today, the money of the country, and who it was last time. */
export function firstValues(template: string, o: { today: string; country: string | null; last?: Values }): { values: Values; known: boolean } {
  const has = (key: string) => templateInfo(template).slots.some((s) => s.key === key);
  const last = o.last ?? {};
  const kept = Object.fromEntries(stays(template).flatMap((k) => (isFilled(last[k]) ? [[k, last[k]]] : [])));
  const currency = MONEY[o.country ?? ""] ?? (EURO.has(o.country ?? "") ? "EUR" : "USD");
  return { values: { ...(kindOf(template) === "document" && has("date") ? { date: o.today } : {}), ...(has("currency") ? { currency } : {}), ...kept }, known: Object.keys(kept).some((k) => k !== "currency") };
}

const RESUME: Record<PageLang, string> = { "zh-Hant": "履歷", "zh-Hans": "简历", en: "Résumé" };
/** Name of the file: what it is and whose. */
export function titleOf(template: string, values: Values, lang: PageLang): string {
  if (template === "doc-minutes" && isFilled(values.title)) return text(values.title);
  const who = templateInfo(template).slots.find((s) => s.required && s.kind === "text");
  return [kindOf(template) === "resume" ? RESUME[lang] : templateInfo(template).name[lang], who ? text(values[who.key]) : ""].filter(Boolean).join(" ");
}

/** What people put on it by hand: a signature, or the stamp of a company. */
export const inkOf = (template: string): "sign" | "seal" | null => (kindOf(template) === "resume" || template === "doc-minutes" ? null : template === "doc-employment" ? "seal" : "sign");

/** What it is in the library, and where it goes. */
export function placeOf(template: string): { type: DocumentType; folder: DefaultFolderKey } {
  const place: Partial<Record<TemplateId, { type: DocumentType; folder: DefaultFolderKey }>> = {
    "doc-iou": { type: "contract", folder: "finance" },
    "doc-receipt": { type: "receipt", folder: "finance_receipts" },
    "doc-minutes": { type: "notes", folder: "work" },
    "doc-employment": { type: "certificate", folder: "work" },
    "doc-leave-request": { type: "form", folder: "work" },
    "doc-handover": { type: "form", folder: "work" },
    "doc-statement": { type: "form", folder: "inbox" },
    "doc-power-of-attorney": { type: "form", folder: "inbox" },
  };
  return place[template as TemplateId] ?? { type: "other", folder: "work" };
}
/** The number of somebody's ID card is on it: it asks before it goes anywhere. */
export const isSensitive = (values: Values): boolean => Object.entries(values).some(([k, v]) => /^idNumber$|[a-z]Id$/.test(k) && k !== "companyId" && isFilled(v));

// Ready words ---------------------------------------------------------------------------------------------

/** Quick answers for "field" or "template.field", in the language of the page. */
export const READY: Record<string, Record<PageLang, readonly string[]>> = {
  "languages.level": {
    "zh-Hant": ["母語", "精通", "流利", "日常會話", "基礎"],
    "zh-Hans": ["母语", "精通", "流利", "日常会话", "基础"],
    en: ["Native", "Fluent", "Professional", "Conversational", "Basic"],
  },
  "facts.label": {
    "zh-Hant": ["出生", "年資", "可到職", "役別", "駕照", "LINE ID"],
    "zh-Hans": ["出生年月", "籍贯", "民族", "政治面貌", "工作年限", "微信"],
    en: ["Date of birth", "Nationality", "Driving licence", "Available from"],
  },
  "doc-receipt.method": {
    "zh-Hant": ["現金", "銀行轉帳", "信用卡", "行動支付"],
    "zh-Hans": ["现金", "微信支付", "支付宝", "银行转账"],
    en: ["Cash", "Bank transfer", "Card"],
  },
  "doc-iou.interest": { "zh-Hant": ["無息", "年利率 3%"], "zh-Hans": ["无息", "年利率 3%"], en: ["No interest", "3% per year"] },
};

// From the page to the field ------------------------------------------------------------------------------

export interface PageWord {
  text: string;
  /** [x0, y0, x1, y1] as fractions of the page. */
  box: readonly number[];
}
export interface Spot {
  slot: string;
  /** Entry of a list. */
  index: number | null;
  field: string | null;
}
interface Leaf extends Spot {
  plain: string;
  digits: string;
}

const plain = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Digits of a date without leading zeros: "2021-07" and "2021 年 7 月" are the same. */
const digits = (s: string): string => (/\d{4}/.test(s) ? (s.match(/\d+/g) ?? []).map((n) => String(Number(n))).join("") : "");

function leaves(slots: readonly Slot[], values: Values, lang: PageLang): Leaf[] {
  const out: Leaf[] = [];
  const add = (spot: Spot, s: string) => {
    if (plain(s)) out.push({ ...spot, plain: plain(s), digits: digits(s) });
  };
  for (const slot of slots) {
    const v = values[slot.key];
    if (slot.choices) add({ slot: slot.key, index: null, field: null }, slot.choices.find((c) => c.value === v)?.label[lang] ?? "");
    else if (!Array.isArray(v)) for (const line of text(v).split("\n")) add({ slot: slot.key, index: null, field: null }, line);
    else
      v.forEach((entry: unknown, index) => {
        if (typeof entry !== "object" || entry === null) return add({ slot: slot.key, index, field: null }, text(entry));
        for (const f of fieldsOf(slot)) {
          const x = (entry as Values)[f.key];
          for (const s of Array.isArray(x) ? x.map(text) : text(x).split("\n")) add({ slot: slot.key, index, field: f.key }, s);
        }
      });
  }
  return out;
}

/** The word under a finger, or the closest one in the same line. */
export function wordAt(words: readonly PageWord[], x: number, y: number, aspect: number): number {
  let best = -1;
  let least = Infinity;
  words.forEach((w, i) => {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = w.box;
    const dx = Math.max(x0 - x, 0, x - x1);
    const dy = Math.max(y0 - y, 0, y - y1) / aspect;
    if (dy > 0.024 || dx > 0.3) return;
    const cost = dy * 4 + dx;
    if (cost < least) {
      least = cost;
      best = i;
    }
  });
  return best;
}

/** Parts of a date that stand on their own: 2027 · 年 · 3 · 月. */
const DATE_PART = /^(?:[\d.\-/]+|[年月]|日.*)$/;

/**
 * Tells for a word of the page which field it is from. The same word in two fields: the page and the
 * form have the same order, so the second one is the second.
 */
function matcher(slots: readonly Slot[], values: Values, words: readonly PageWord[], lang: PageLang): (i: number) => Spot | null {
  const all = leaves(slots, values, lang);
  const text = (from: number, to: number) => words.slice(from, to + 1).map((w) => w.text).join("");
  /** Next to each other in one line. */
  const joined = (a: number, b: number): boolean => {
    const [p, q] = [words[a]?.box, words[b]?.box];
    return Boolean(p && q && Math.abs((p[3] ?? 0) - (q[3] ?? 0)) < 0.004 && (q[0] ?? 0) - (p[2] ?? 0) < 0.03);
  };
  const reach = (i: number, step: 1 | -1, most: number, ok: (w: PageWord) => boolean = () => true): number => {
    let k = i;
    for (let n = 0; n < most; n++) {
      const w = words[k + step];
      if (!w || !(step > 0 ? joined(k, k + 1) : joined(k - 1, k)) || !ok(w)) break;
      k += step;
    }
    return k;
  };
  const spot = ({ slot, index, field }: Leaf): Spot => ({ slot, index, field });
  return (i) => {
    const w = words[i];
    const p = w ? plain(w.text) : "";
    if (!w || !p) return null;
    // A date, in whatever way it is written there.
    if (DATE_PART.test(w.text)) {
      const part = (x: PageWord) => DATE_PART.test(x.text);
      const d = digits(/\d{4}[^\d]*(?:\d+[^\d]*){0,2}/.exec(text(reach(i, -1, 5, part), reach(i, 1, 5, part)))?.[0] ?? "");
      const found = d.length > 3 ? all.find((l) => l.digits === d) : undefined;
      if (found) return spot(found);
    }
    const exact = all.filter((l) => l.plain === p);
    if (exact.length > 0) {
      const before = words.slice(0, i).filter((o) => plain(o.text) === p).length;
      return spot(exact[Math.min(before, exact.length - 1)] as Leaf);
    }
    const line = plain(text(reach(i, -1, 40), reach(i, 1, 40)));
    const title = slots.find((s) => plain(s.label[lang]) === line || plain(s.label[lang]) === p);
    if (title) return { slot: title.key, index: null, field: null };
    // A word in a sentence: with its neighbours it is told from the same word elsewhere.
    for (const [l, r] of [[2, 2], [1, 1], [2, 0], [0, 2], [1, 0], [0, 1], [0, 0]] as const) {
      const phrase = plain(text(reach(i, -1, l), reach(i, 1, r)));
      const found = phrase.length < 2 ? undefined : all.find((x) => x.plain.includes(phrase) || (x.plain.length > 1 && phrase === x.plain));
      if (found) return spot(found);
    }
    const inside = p.length < 2 ? undefined : all.find((l) => (l.plain.length > 1 && p.includes(l.plain)) || (digits(w.text).length > 3 && l.digits.length > 3 && digits(w.text).includes(l.digits)));
    return inside ? spot(inside) : null;
  };
}

/** The field a place on the page is about: by its words, else by the words around it. */
export function spotAt(slots: readonly Slot[], values: Values, words: readonly PageWord[], at: { x: number; y: number; aspect: number }, lang: PageLang): Spot | null {
  const hit = wordAt(words, at.x, at.y, at.aspect);
  if (hit < 0) return null;
  const match = matcher(slots, values, words, lang);
  for (const step of [0, -1, 1, -2, 2, -3, 3, -4, -5, -6, -7, -8]) {
    const found = match(hit + step);
    if (found) return found;
  }
  return null;
}

/** What the two-column design sets beside the work. */
const BESIDE: ReadonlySet<string> = new Set(["skills", "languages", "certificates", "interests", "awards"]);

/** Sections by the column they stand in, the work first: that is how a design with one column and the Word file read on. */
export function byColumn(template: string, ids: readonly string[]): string[][] {
  if (template !== "resume-two-column") return [[...ids]];
  return [ids.filter((k) => !BESIDE.has(k)), ids.filter((k) => BESIDE.has(k))].filter((c) => c.length > 0);
}

/** The sections of a résumé as they stand on its pages: every design has an order of its own. */
export function orderOnPage(slots: readonly Slot[], values: Values, pages: readonly (readonly PageWord[])[], lang: PageLang): string[] {
  const seen = new Map<string, number[]>();
  let before = 0;
  for (const words of pages) {
    const match = matcher(slots, values, words, lang);
    words.forEach((_, i) => {
      const slot = match(i)?.slot;
      if (slot && !PERSON.includes(slot)) seen.set(slot, [...(seen.get(slot) ?? []), before + i]);
    });
    before += words.length;
  }
  const middle = (n: readonly number[]): number => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0;
  const found = [...seen].sort((a, b) => middle(a[1]) - middle(b[1])).map(([k]) => k);
  // Filled in, but its words were not found again: at the end.
  return [...found, ...slots.map((s) => s.key).filter((k) => !PERSON.includes(k) && isFilled(values[k]) && !found.includes(k))];
}
