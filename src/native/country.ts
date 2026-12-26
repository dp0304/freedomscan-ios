/** Where the phone is at home: which paper it prints on, which papers its owner carries. */
import { getCountryDefaults } from "@freedomscan/regions";
import type { PaperSize } from "@freedomscan/schema";
import { getLocales } from "expo-localization";

/** ISO 3166-1 alpha-2, from the system's region setting. */
export function deviceCountry(): string | undefined {
  return getLocales()[0]?.regionCode?.toUpperCase() ?? undefined;
}

export const defaultPaper = (): PaperSize => getCountryDefaults(deviceCountry() ?? "").paper;

/** The same, as the templates name it. */
export const homePaper = (): "a4" | "letter" => (defaultPaper() === "Letter" ? "letter" : "a4");
