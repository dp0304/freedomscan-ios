/**
 * Messages of the app's own catalog. Same ICU-lite dialect as the shared library:
 * `{name}`, `{count, plural, =0 {…} one {# page} other {# pages}}`, `{x, select, a {…} other {…}}`.
 */
import type { Locale } from "@freedomscan/schema";
import { parseIsoDate } from "../time.ts";

/** One text of the app. Locales other than Chinese read the English one. */
export type Row = readonly [en: string, zhHant: string, zhHans: string];

export type Params = Record<string, string | number>;

export type PluralCategory = "one" | "other";

/** Cardinal plural category for the 10 UI locales (CJK have no plural forms). */
export function pluralCategory(n: number, locale: Locale): PluralCategory {
  if (locale === "zh-Hans" || locale === "zh-Hant" || locale === "ja" || locale === "ko") return "other";
  const i = Math.floor(Math.abs(n));
  if (locale === "fr" || locale === "pt") return i === 0 || i === 1 ? "one" : "other";
  return n === 1 ? "one" : "other";
}

function matchBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseOptions(s: string): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i] as string)) i++;
    let sel = "";
    while (i < s.length && s[i] !== "{" && !/\s/.test(s[i] as string)) sel += s[i++];
    while (i < s.length && /\s/.test(s[i] as string)) i++;
    if (s[i] !== "{") break;
    const end = matchBrace(s, i);
    if (end < 0) break;
    if (sel) out.set(sel, s.slice(i + 1, end));
    i = end + 1;
  }
  return out;
}

/** Replace `#` at nesting depth 0 with the number. */
function replaceHash(text: string, n: number): string {
  let depth = 0;
  let out = "";
  for (const ch of text) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    out += ch === "#" && depth === 0 ? String(n) : ch;
  }
  return out;
}

function renderArg(body: string, params: Params | undefined, locale: Locale): string {
  const c1 = body.indexOf(",");
  if (c1 < 0) {
    const name = body.trim();
    const v = params?.[name];
    return v === undefined ? `{${name}}` : String(v);
  }
  const name = body.slice(0, c1).trim();
  const rest = body.slice(c1 + 1);
  const c2 = rest.indexOf(",");
  if (c2 < 0) return String(params?.[name] ?? "");
  const type = rest.slice(0, c2).trim();
  const options = parseOptions(rest.slice(c2 + 1));
  const v = params?.[name];
  if (type === "plural") {
    const n = typeof v === "number" ? v : Number(v ?? 0);
    const text = options.get(`=${n}`) ?? options.get(pluralCategory(n, locale)) ?? options.get("other") ?? "";
    return formatMessage(replaceHash(text, n), params, locale);
  }
  if (type === "select") {
    const text = options.get(String(v)) ?? options.get("other") ?? "";
    return formatMessage(text, params, locale);
  }
  return v === undefined ? "" : String(v);
}

export function formatMessage(template: string, params: Params | undefined, locale: Locale): string {
  if (!template.includes("{")) return template;
  let out = "";
  let i = 0;
  while (i < template.length) {
    const ch = template[i] as string;
    if (ch === "{") {
      const end = matchBrace(template, i);
      if (end < 0) {
        out += template.slice(i);
        break;
      }
      out += renderArg(template.slice(i + 1, end), params, locale);
      i = end + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

/** BCP-47 tag for Intl (zh-Hant → zh-Hant-TW keeps traditional numerals/months). */
function intlTag(locale: Locale): string {
  if (locale === "zh-Hant") return "zh-Hant-TW";
  if (locale === "zh-Hans") return "zh-Hans-CN";
  return locale;
}

function toDate(date: string | Date): Date | null {
  if (date instanceof Date) return Number.isNaN(date.getTime()) ? null : date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return parseIsoDate(date);
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "March 2026" / "2026年3月" — list group headers (§8.8.1 grouped by month). */
export function formatMonth(date: string | Date, locale: Locale): string {
  const d = toDate(date);
  if (!d) return String(date);
  try {
    return new Intl.DateTimeFormat(intlTag(locale), { year: "numeric", month: "long" }).format(d);
  } catch {
    if (locale.startsWith("zh") || locale === "ja") return `${d.getFullYear()}年${d.getMonth() + 1}月`;
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }
}

/** Argument names used by a message (including those nested in plural/select branches). */
export function messageArgs(template: string): string[] {
  const out = new Set<string>();
  const visit = (s: string): void => {
    let i = 0;
    while (i < s.length) {
      if (s[i] !== "{") {
        i++;
        continue;
      }
      const end = matchBrace(s, i);
      if (end < 0) return;
      const body = s.slice(i + 1, end);
      const c1 = body.indexOf(",");
      if (c1 < 0) out.add(body.trim());
      else {
        out.add(body.slice(0, c1).trim());
        const rest = body.slice(c1 + 1);
        const c2 = rest.indexOf(",");
        if (c2 >= 0) for (const text of parseOptions(rest.slice(c2 + 1)).values()) visit(text);
      }
      i = end + 1;
    }
  };
  visit(template);
  return [...out].sort();
}
