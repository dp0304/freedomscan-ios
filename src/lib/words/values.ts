/**
 * What can be changed everywhere in a document (協改): its dates, amounts, names, companies and
 * numbers, each once, with every place it stands at.
 */
import { detectPii, findAll, personNames, type FindQuery, type FoundText, type OcrPage } from "@freedomscan/core";
import type { Field } from "@freedomscan/schema";

export const VALUE_KINDS = ["name", "company", "date", "amount", "phone", "email"] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];

export interface DocValue {
  kind: ValueKind;
  /** As it is written most often. */
  text: string;
  /** What it means: "2026-10-01", "25000", the name itself. */
  value: string;
  found: FoundText[];
}
export interface ValueGroup {
  kind: ValueKind;
  values: DocValue[];
  /** Values that were left out. */
  more: number;
}

type Page = Pick<OcrPage, "page" | "text" | "lines">;
type Opts = NonNullable<Parameters<typeof findAll>[2]>;

/** Fields of a document that hold a person or a company. */
const NAME_FIELDS = new Set(["name", "holder", "landlord", "tenant", "parties", "recipient", "sender", "payer", "vendor", "company", "employer", "insurer", "insured", "bank", "institution", "physician", "issuer"]);

const HAN = "\\u3400-\\u9fff";
const COMPANY_CJK = new RegExp(`(?:^|[\\s:：，,。；;、（(「“"】\\]])([${HAN}A-Za-z0-9&·]{2,20}(?:[（(][${HAN}]{2,4}[)）])?[${HAN}]{0,10}?(?:股份有限公司|有限責任公司|有限责任公司|有限公司|事務所|事务所|基金會|基金会|協會|协会|出版社|銀行|银行|醫院|医院|大學|大学))`, "gm");
const COMPANY_LATIN = /\b((?:[A-Z][\w&'’.-]*,? ){1,6}?(?:Co\.?,? ?Ltd\.?|Pty\.? Ltd\.?|Ltd\.?|Limited|Inc\.?|LLC|LLP|PLC|Corp\.?|Corporation|Company|GmbH|AG|S\.A\.|B\.V\.))(?![\w])/g;
const SUFFIX_CJK = /(?:股份有限公司|有限責任公司|有限责任公司|有限公司|事務所|事务所|基金會|基金会|協會|协会|出版社|銀行|银行|醫院|医院|大學|大学)$/;
/** 「由…公司管理」, 「匯入…銀行」: words that come before a name in a sentence are no part of it. */
const BEFORE_NAME = /[的應应於于每了入是在將将須须或並并與与由向及對对給给]/g;
function nameOnly(s: string): string {
  const end = SUFFIX_CJK.exec(s)?.index ?? s.length;
  let from = 0;
  for (const m of s.slice(0, end).matchAll(BEFORE_NAME)) if (end - m.index - 1 >= 2) from = m.index + 1;
  return s.slice(from);
}

const every = (re: RegExp, text: string): string[] => [...text.matchAll(re)].map((m) => (m[1] ?? "").trim()).filter(Boolean);
const isCompany = (s: string): boolean => /(?:公司|事務所|事务所|基金會|基金会|協會|协会|出版社|銀行|银行|醫院|医院|大學|大学|分局|公安局|警察局|派出所|委員會|委员会|政府|法院|[管辦办][理事][處处])(?:[（(][^（）()]*[)）])?$/.test(s) || /(?:Ltd|Limited|Inc|LLC|LLP|PLC|Corp|Corporation|Company|GmbH|AG|S\.A|B\.V|Co)\.?$/.test(s);

const textOf = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(textOf) : v && typeof v === "object" && "name" in v ? textOf((v as { name: unknown }).name) : []);

const namesIn = (fields: readonly Pick<Field, "key" | "value">[]): string[] => fields.flatMap((f) => (NAME_FIELDS.has(f.key) ? textOf(f.value) : [])).map((s) => s.trim()).filter((s) => s.length > 1 && s.length <= 60);
const PERSON_FIELDS = new Set(["name", "holder", "landlord", "tenant", "parties", "recipient", "sender", "payer", "insured", "physician"]);
/** The people in the fields of a document. */
export const peopleIn = (fields: readonly Pick<Field, "key" | "value">[]): string[] => namesIn(fields.filter((f) => PERSON_FIELDS.has(f.key))).filter((s) => !isCompany(s));

/** The way most of the places write it. */
function usual(found: readonly FoundText[]): string {
  const n = new Map<string, number>();
  for (const f of found) n.set(f.text, (n.get(f.text) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** Every place that means the same as `v`, in digits, in words, in any notation. */
export function placesOfValue(pages: readonly Page[], v: Pick<DocValue, "kind" | "value">, o: Opts = {}): FoundText[] {
  const q: FindQuery = v.kind === "date" ? { kind: "date", value: v.value } : v.kind === "amount" ? { kind: "amount", value: Number(v.value) } : v.kind === "name" || v.kind === "company" ? { kind: "name", value: v.value } : { kind: "text", value: v.value };
  return findAll(pages as OcrPage[], q, o);
}

/** Groups in the order people look for them; `most` values of each, the ones that stand there most often first. */
export function valuesOf(pages: readonly Page[], fields: readonly Pick<Field, "key" | "value">[], o: Opts & { most?: number } = {}): ValueGroup[] {
  const written = pages.filter((p) => p.text.trim());
  if (written.length === 0) return [];
  const most = o.most ?? 6;
  const seen = new Set<string>();
  const candidates: Record<ValueKind, string[]> = { name: [], company: [], date: [], amount: [], phone: [], email: [] };
  const take = (kind: ValueKind, value: string): void => {
    const v = value.trim().replace(/\s+/g, " ");
    const key = `${kind}|${v.replace(/\s+/g, "").toLowerCase()}`;
    if (v.length < 2 || seen.has(key)) return;
    seen.add(key);
    candidates[kind].push(v);
  };
  for (const name of namesIn(fields)) take(isCompany(name) ? "company" : "name", name);
  for (const { text } of written) {
    for (const s of [...every(COMPANY_CJK, text).map(nameOnly), ...every(COMPANY_LATIN, text)]) take("company", s);
    for (const s of personNames(text)) take("name", s);
  }
  for (const f of findAll(written as OcrPage[], { kind: "date" }, o)) take("date", f.value);
  for (const f of findAll(written as OcrPage[], { kind: "amount" }, o)) take("amount", f.value);
  for (const m of detectPii(written as OcrPage[], o)) if (m.kind === "phone" || m.kind === "email") take(m.kind, m.text);

  // A person's name inside the name of a company belongs to the company.
  const companies = candidates.company.flatMap((value) => placesOfValue(written, { kind: "company", value }, o));
  const inside = (f: FoundText): boolean => companies.some((c) => c.page === f.page && c.start <= f.start && c.end >= f.end);

  return VALUE_KINDS.flatMap((kind) => {
    const list = candidates[kind];
    // The exact places are looked up for what is shown; a long statement has hundreds of amounts.
    const values = (list.length > most * 4 ? list.slice(0, most * 4) : list)
      .map((value): DocValue => {
        const all = placesOfValue(written, { kind, value }, o);
        const found = kind === "name" ? all.filter((f) => !inside(f)) : all;
        return { kind, value, text: usual(found), found };
      })
      .filter((v) => v.found.length > 0);
    const shown = kind === "date" ? values.slice(0, most) : [...values].sort((a, b) => b.found.length - a.found.length).slice(0, most);
    return shown.length > 0 ? [{ kind, values: shown, more: list.length > most * 4 ? list.length - shown.length : values.length - shown.length }] : [];
  });
}
