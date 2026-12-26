/**
 * App i18n: the app's own catalog, then the shared one of @freedomscan/i18n (10 locales). Locales
 * other than en / zh-Hant / zh-Hans use English for the app's own texts.
 */
import {
  createTranslator,
  formatBytes,
  formatDate,
  formatMoney,
  formatNumber,
  formatRelativeDays,
  localeName,
  negotiateLocale,
} from "@freedomscan/i18n";
import type { CaptureMode, DefaultFolderKey, DocumentType, Locale, Shortcut, StorageKind, UseCase } from "@freedomscan/schema";
import { daysBetween, isoDateTimeLocal, parseIsoDate } from "../time.ts";
import { APP_CATALOG, type AppKey } from "./app-catalog.ts";
import { formatMessage, formatMonth, type Params, type Row } from "./format.ts";

export type { AppKey, Params };

export const UI_LOCALES: readonly Locale[] = ["en", "zh-Hant", "zh-Hans", "ja", "ko", "es", "pt", "fr", "de", "it"];

const COLUMN: Partial<Record<Locale, 0 | 1 | 2>> = { en: 0, "zh-Hant": 1, "zh-Hans": 2 };
const rowText = (row: Row, locale: Locale): string => row[COLUMN[locale] ?? 0];

function humanize(key: string): string {
  const last = key.split(".").pop() ?? key;
  const words = last.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function isAppKey(key: string): key is AppKey {
  return Object.hasOwn(APP_CATALOG, key);
}

export interface AppI18n {
  readonly locale: Locale;
  t(key: AppKey | (string & {}), params?: Params): string;
  has(key: string): boolean;
  docType(type: DocumentType): string;
  field(key: string, type?: DocumentType): string;
  folder(key: DefaultFolderKey, year?: number): string;
  mode(mode: CaptureMode): string;
  use(use: UseCase): string;
  shortcut(s: Shortcut): string;
  storage(kind: StorageKind): string;
  date(d: string | Date, style?: "short" | "medium" | "long"): string;
  /** A day of this year or of the next months without its year: "12月24日", "Dec 24". */
  day(d: string | Date, now?: Date): string;
  month(d: string | Date): string;
  money(amount: number, currency: string): string;
  bytes(n: number): string;
  number(n: number, opts?: Intl.NumberFormatOptions): string;
  /** "in 25 days" / "還有 25 天" / "3 days ago"; years when it is far away. */
  relativeDays(target: string | Date, now?: Date): string;
  /** When something happened: "今天 16:55", "昨天 21:03", "2026年12月3日 21:03". */
  moment(at: string | Date, now?: Date): string;
  /** The same for what is kept or sent, where "today" is wrong tomorrow: "2026年12月24日 16:55". */
  stamp(at: string | Date): string;
  localeName(locale: Locale): string;
}

export function createAppI18n(locale: Locale): AppI18n {
  const shared = createTranslator(locale);

  const t = (key: string, params?: Params): string => {
    if (isAppKey(key)) return formatMessage(rowText(APP_CATALOG[key], locale), params, locale);
    return shared.has(key) ? shared.t(key, params) : humanize(key);
  };

  const has = (key: string): boolean => isAppKey(key) || shared.has(key);

  const toDate = (d: string | Date): Date => (d instanceof Date ? d : (parseIsoDate(d) ?? new Date(d)));

  const i18n: AppI18n = {
    locale,
    t,
    has,
    docType: (type) => t(`docType.${type}`),
    field: (key, type) => (type && has(`field.${type}.${key}`) ? t(`field.${type}.${key}`) : t(`field.${key}`)),
    folder: (key, year) => (key === "tax_year" ? String(year ?? new Date().getFullYear()) : t(`folder.${key}`, { year: year ?? "" })),
    mode: (mode) => t(`mode.${mode}`),
    use: (use) => t(`use.${use}`),
    shortcut: (s) => t(`shortcut.${s}`),
    // The shared text says "this device"; the app's own texts call it a phone. Other languages have no texts of the app and keep theirs.
    storage: (kind) => t(kind === "device" && COLUMN[locale] !== undefined ? "m.storage.thisPhone" : `storage.${kind}`),
    date: (d, style = "medium") => formatDate(d, locale, { style }),
    day: (d, now = new Date()) => {
      const at = toDate(d);
      const near = at.getFullYear() === now.getFullYear() || Math.abs(daysBetween(now, at)) < 183;
      return near ? at.toLocaleDateString(locale, { month: "short", day: "numeric" }) : i18n.date(at);
    },
    month: (d) => formatMonth(d, locale),
    money: (amount, currency) => formatMoney(amount, currency, locale),
    bytes: (n) => formatBytes(n, locale),
    number: (n, opts) => formatNumber(n, locale, opts),
    relativeDays: (target, now = new Date()) => formatRelativeDays(target, locale, now),
    moment: (at, now = new Date()) => {
      const then = new Date(at);
      const day = Math.abs(daysBetween(then, now)) <= 1 ? i18n.relativeDays(then, now) : i18n.date(then);
      return `${day} ${isoDateTimeLocal(then).slice(11, 16)}`;
    },
    stamp: (at) => `${i18n.date(new Date(at))} ${isoDateTimeLocal(new Date(at)).slice(11, 16)}`,
    localeName: (l) => localeName(l),
  };
  return i18n;
}

/** Where a line begins with it: "Today 17:28", but "Last changed today 17:28". Chinese has no capitals. */
export const atStart = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Device locale tags (expo-localization) → best UI locale. zh-TW / zh-HK / zh-Hant → zh-Hant. */
export const negotiateAppLocale = (requested: readonly string[], available: readonly Locale[] = UI_LOCALES): Locale => negotiateLocale(requested, available);
