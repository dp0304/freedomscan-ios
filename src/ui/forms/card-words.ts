/** How the values of a data card are called and shown. */
import { countryOf, type CardKey } from "@freedomscan/core";
import type { AppI18n, AppKey } from "../../lib/i18n/index.ts";
import { displayValue, maskedValue } from "@freedomscan/core/cards";

export const cardKeyName = (k: CardKey): AppKey => `dc.k.${k === "previousAddresses" ? "address" : k}` as AppKey;

/** A value for people: a day written out, 「男」 for "M", the name of a country; numbers masked unless `reveal`. */
export function cardValueText(i18n: AppI18n, key: CardKey, value: string, reveal = true): string {
  const text = displayValue(key, value, { date: i18n.date, sex: (s) => i18n.t(`dc.sex.${s}`), country: (iso2) => countryOf(iso2)?.names[i18n.locale]?.[0] ?? null });
  return reveal ? text : maskedValue(key, text);
}
