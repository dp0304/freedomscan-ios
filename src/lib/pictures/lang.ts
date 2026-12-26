/** The templates speak three languages; other app languages get English. */
export type PageLang = "zh-Hant" | "zh-Hans" | "en";
export const pageLang = (locale: string): PageLang => (locale === "zh-Hans" ? "zh-Hans" : locale === "zh-Hant" ? "zh-Hant" : "en");
