/**
 * What somebody wants to do something with: phone numbers, e-mail and web addresses, places, parcel
 * numbers, days to come. Only what is certain: a button on a wrong number is worse than none.
 */
import { dateOrderFor, findDates, toHalfWidth } from "@freedomscan/core";
import type { Locale, RegionCode } from "@freedomscan/schema";

export type EntityKind = "phone" | "email" | "link" | "address" | "parcel" | "date";

export interface Entity {
  kind: EntityKind;
  /** Offsets in the text; `end` is exclusive. */
  start: number;
  end: number;
  text: string;
  /** What the phone gets: digits, a full link, an ISO date. */
  value: string;
}

const EMAIL = /[A-Za-z0-9](?:[A-Za-z0-9._%+-]*[A-Za-z0-9])?@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9-]*[A-Za-z0-9])*\.[A-Za-z]{2,}/g;
const LINK = /(?:https?:\/\/[^\s<>"'，。；、）】」』\u2003\u4e00-\u9fff]+|(?<![A-Za-z0-9@._-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:com|net|org|gov|edu|io|co|dev|app|ai|me|info|biz|shop|store|tv|cc|tw|cn|hk|jp|sg|my|us|uk|eu|de|fr|es|it|pt|br|ca|au|nl|ch|at|be)(?![A-Za-z0-9@-])(?:\/[^\s<>"'，。；、）】」』\u2003\u4e00-\u9fff]*)?)/gi;

/** A label right before a number says it is one to call. */
const CALL = /(?:電話|电话|手機|手机|行動|行动|專線|专线|熱線|热线|客服|傳真|传真|聯絡|联络|联系|分機|携帯|連絡先|tel|phone|mobile|cell|fax|hotline|call|telefon|téléphone|teléfono|telefone|telefono|mob|t|m|p|f)[\s.:：()（）\/]*$/i;
const NUMBER = /(?:\+\s?\d{1,3}[\s.\-]?)?(?:[(（]\s?\d{1,4}\s?[)）][\s.\-]?)?\d{1,15}(?:[\s.\-–]\d{2,8}){0,4}(?:\s?(?:#|轉|转|分機|分机|ext\.?)\s?\d{1,6})?/gi;

function callable(raw: string, before: string, after: string): string | null {
  const [main = "", ext] = raw.split(/\s?(?:#|轉|转|分機|分机|ext\.?)\s?/i);
  const digits = main.replace(/\D/g, "");
  const plus = main.trim().startsWith("+");
  if (digits.length < 7 || digits.length > 15) return null;
  // Money, amounts, longer codes and dates.
  if (/[\dA-Za-z$¥￥€£.,\-\/#]$/.test(before) && !/[\s.:：]$/.test(before)) return null;
  if (/^[\dA-Za-z\-\/%]/.test(after) || /^\s?(?:元|圓|円|€|¥|USD|TWD)/.test(after) || /^[.,]\d/.test(after)) return null;
  if (/^(?:19|20)\d{2}[\s.\-–]\d{1,2}[\s.\-–]\d{1,2}$/.test(main.trim())) return null;
  const called = CALL.test(before);
  const grouped = /[\s\-–()（）.]/.test(main.trim());
  const known =
    (plus && digits.length >= 9) ||
    // Taiwan
    /^09\d{8}$/.test(digits) || (/^0[2-8]\d{7,8}$/.test(digits) && grouped) || (/^0800\d{6}$/.test(digits)) ||
    // Mainland
    /^1[3-9]\d{9}$/.test(digits) || (/^0\d{2,3}\d{7,8}$/.test(digits) && grouped) || (/^400\d{7}$/.test(digits) && grouped) ||
    // Japan
    /^0[5789]0\d{8}$/.test(digits) || /^0120\d{6}$/.test(digits) ||
    // North America
    (/^1?[2-9]\d{2}[2-9]\d{6}$/.test(digits) && /^(?:\+?1[\s.\-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.\-])\d{3}[\s.\-]\d{4}$/.test(main.trim()));
  if (!known && !called) return null;
  return `${plus ? "+" : ""}${digits}${ext ? `,${ext}` : ""}`;
}

/** Two letters, nine digits, two letters, with the check digit of the postal union. */
function isPostal(s: string): boolean {
  if (!/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(s)) return false;
  const sum = [8, 6, 4, 2, 3, 5, 9, 7].reduce((n, w, i) => n + w * +s[i + 2]!, 0);
  const check = 11 - (sum % 11);
  return +s[10]! === (check === 10 ? 0 : check === 11 ? 5 : check);
}
const PARCEL = /(?<![A-Za-z0-9])(?:1Z[0-9A-Z]{16}|SF\d{12,13}|[A-Z]{2}\d{9}[A-Z]{2})(?![A-Za-z0-9])/g;
const PARCEL_LABEL = /(?:運單|运单|託運單|托运单|快遞單|快递单|物流單|物流单|貨運單|货运单|宅配單|配送編號|配送编号|追蹤|追踪|包裹(?:編號|查詢|编号|查询)|tracking)(?:號碼|号码|編號|编号|號|号)?(?:\s?(?:number|no\.?|#|id))?\s?[:：#]?\s?([A-Z0-9][A-Z0-9\- ]{8,28}[A-Z0-9])(?![A-Za-z0-9])/gi;

const D = "[0-9０-９一二三四五六七八九十百]";
const HAN = "[\\u4e00-\\u9fff]";
const ADDRESS: readonly RegExp[] = [
  // 臺北市信義區市府路45號3樓之1, 广东省深圳市南山区科技园科苑路15号
  new RegExp(`(?:\\d{3,6}\\s?)?(?:${HAN}{2,8}?(?:省|自治區|自治区)\\s?)?(?:${HAN}{1,7}?(?:縣|市|州)\\s?)(?:${HAN}{1,6}?(?:區|区|鄉|乡|鎮|镇|市|縣|县)\\s?)?(?:[${HAN.slice(1, -1)}0-9０-９\\-]{0,24}?(?:路|街|大道|道|巷|弄|村|里)\\s?)(?:${D}+\\s?段\\s?)?(?:${D}+\\s?(?:巷|弄)\\s?){0,2}(?:${D}+(?:\\s?[-－之]\\s?${D}+)?\\s?[號号])(?:\\s?[${HAN.slice(1, -1)}A-Za-z0-9０-９\\-－]{0,14}?${D}+\\s?(?:樓|楼|層|层|室|F)(?:\\s?之\\s?${D}+)?)?`, "g"),
  // 〒150-0002 東京都渋谷区渋谷2-21-1
  new RegExp(`(?:〒?\\s?\\d{3}-\\d{4}\\s*)?(?:東京都|北海道|大阪府|京都府|${HAN}{2,3}県)${HAN}{1,6}[市区町村郡][\\u3040-\\u30ff\\u4e00-\\u9fff]{0,12}[0-9０-９]+(?:(?:丁目|番地?|号|[-－−ー‐])[0-9０-９]*){0,4}`, "g"),
  // 1600 Pennsylvania Avenue NW, Washington, DC 20500
  // The street stands on one line and has a name with letters: "40 33 Stück" are cells of a table.
  /(?<![A-Za-z0-9])\d{1,5}[A-Za-z]? (?:[NSEW]\.? )?(?:[A-Z0-9][A-Za-z0-9.'’-]* ){0,3}(?=[\d.'’-]*[A-Za-z])[A-Z0-9][A-Za-z0-9.'’-]* (?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way|Court|Ct|Place|Pl|Square|Sq|Highway|Hwy|Parkway|Pkwy|Terrace)(?![A-Za-zÀ-ÿ])\.?(?:\s(?:NW|NE|SW|SE|N|S|E|W)\b)?(?:,?\s(?:Suite|Ste|Apt|Floor|Fl|Unit|Room|Rm)\.?\s?[\w-]+|,?\s#\s?[\w-]+)?(?:,?\s(?:[A-Z][A-Za-z.'’-]+\s?){1,3},?\s[A-Z]{2}\s\d{5}(?:-\d{4})?)?/g,
  // Friedrichstraße 43, 10117 Berlin · 12 rue de Rivoli, 75001 Paris
  /(?<![A-Za-zÀ-ÿ])[A-ZÄÖÜ][a-zäöüß.-]+(?:straße|strasse|str\.|platz|allee|weg|gasse)\s\d{1,4}\s?[a-z]?(?:,?\s\d{4,5}\s[A-ZÄÖÜ][A-Za-zäöüß-]+)?/g,
  /(?<![A-Za-z0-9])\d{1,4}(?:\s?(?:bis|ter))?,?\s(?:rue|avenue|boulevard|place|quai|chemin|impasse|allée)\s[A-Za-zÀ-ÿ'’ -]{2,40}?(?:,\s?|\s)\d{5}\s[A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+/g,
];
const ADDRESS_LABEL = /^(?:.{0,6}?(?:地址|住址|住所|所在地)\s?)/;

export interface EntityOptions {
  locale?: Locale;
  region?: RegionCode;
  now?: Date;
}

/** In the order of the text; what overlaps something more certain is left out. */
export function findEntities(text: string, o: EntityOptions = {}): Entity[] {
  const half = toHalfWidth(text);
  const out: Entity[] = [];
  const free = (start: number, end: number): boolean => out.every((e) => end <= e.start || start >= e.end);
  const add = (kind: EntityKind, start: number, end: number, value: string): void => {
    if (end > start && free(start, end)) out.push({ kind, start, end, text: text.slice(start, end), value });
  };
  for (const m of half.matchAll(EMAIL)) add("email", m.index, m.index + m[0].length, m[0]);
  for (const m of half.matchAll(LINK)) {
    const link = m[0].replace(/[.,;:!?)\]}'"]+$/, "");
    add("link", m.index, m.index + link.length, /^https?:/i.test(link) ? link : `https://${link}`);
  }
  for (const m of half.matchAll(PARCEL)) if (!/^[A-Z]{2}\d/.test(m[0]) || m[0].startsWith("SF") || isPostal(m[0])) add("parcel", m.index, m.index + m[0].length, m[0]);
  for (const m of half.matchAll(PARCEL_LABEL)) {
    const code = m[1]!.trim();
    if (code.replace(/\D/g, "").length >= 6) add("parcel", m.index + m[0].lastIndexOf(m[1]!), m.index + m[0].lastIndexOf(m[1]!) + code.length, code.replace(/[\s-]/g, ""));
  }
  for (const re of ADDRESS) {
    for (const m of half.matchAll(re)) {
      const label = ADDRESS_LABEL.exec(m[0])?.[0].length ?? 0;
      const raw = m[0].slice(label).trimEnd();
      add("address", m.index + label, m.index + label + raw.length, raw.replace(/\s+/g, " "));
    }
  }
  const now = o.now ?? new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const dates = findDates(text, { order: dateOrderFor(o.region, o.locale), roc: o.locale === undefined || o.locale === "zh-Hant", now });
  // A day that is over is nothing for a calendar, but it is no phone number either.
  const past = dates.filter((d) => d.precision !== "day" || d.iso < today);
  for (const d of dates) if (d.precision === "day" && d.iso >= today) add("date", d.start, d.end, d.iso);
  for (const m of half.matchAll(NUMBER)) {
    const lead = m[0].length - m[0].trimStart().length;
    const start = m.index + lead;
    const raw = m[0].trim();
    const end = start + raw.length;
    if (past.some((d) => start < d.end && end > d.start)) continue;
    const value = callable(raw, half.slice(Math.max(0, start - 16), start), half.slice(end, end + 6));
    if (value) add("phone", start, end, value);
  }
  return out.sort((a, b) => a.start - b.start);
}

const RANK: Record<EntityKind, number> = { phone: 0, email: 1, parcel: 2, link: 3, address: 4, date: 5 };

/** For the row of buttons: each thing once, what is used most first. */
export function distinct(list: readonly Entity[], most = 12): Entity[] {
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.start - b.start)
    .filter((e) => {
      const key = `${e.kind}:${e.value.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, most);
}
