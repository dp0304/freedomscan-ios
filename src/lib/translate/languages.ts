/** Languages to translate into: code, own name, then the names in English, Traditional and Simplified Chinese. */
const ROWS = [
  ["zh-Hant", "繁體中文", "Chinese (Traditional)", "繁體中文", "繁体中文"],
  ["zh-Hans", "简体中文", "Chinese (Simplified)", "簡體中文", "简体中文"],
  ["en", "English", "English", "英文", "英文"],
  ["ja", "日本語", "Japanese", "日文", "日文"],
  ["ko", "한국어", "Korean", "韓文", "韩文"],
  ["vi", "Tiếng Việt", "Vietnamese", "越南文", "越南文"],
  ["th", "ไทย", "Thai", "泰文", "泰文"],
  ["id", "Bahasa Indonesia", "Indonesian", "印尼文", "印尼文"],
  ["ms", "Bahasa Melayu", "Malay", "馬來文", "马来文"],
  ["fil", "Filipino", "Filipino", "菲律賓文", "菲律宾文"],
  ["fr", "Français", "French", "法文", "法文"],
  ["de", "Deutsch", "German", "德文", "德文"],
  ["es", "Español", "Spanish", "西班牙文", "西班牙文"],
  ["pt", "Português", "Portuguese", "葡萄牙文", "葡萄牙文"],
  ["it", "Italiano", "Italian", "義大利文", "意大利文"],
  ["nl", "Nederlands", "Dutch", "荷蘭文", "荷兰文"],
  ["pl", "Polski", "Polish", "波蘭文", "波兰文"],
  ["ru", "Русский", "Russian", "俄文", "俄文"],
  ["uk", "Українська", "Ukrainian", "烏克蘭文", "乌克兰文"],
  ["tr", "Türkçe", "Turkish", "土耳其文", "土耳其文"],
  ["ar", "العربية", "Arabic", "阿拉伯文", "阿拉伯文"],
  ["hi", "हिन्दी", "Hindi", "印地文", "印地文"],
] as const;

export interface Tongue {
  code: string;
  own: string;
  /** In the language of the app. */
  name: string;
}

export const tongues = (locale: string): Tongue[] => ROWS.map(([code, own, en, hant, hans]) => ({ code, own, name: locale === "zh-Hant" ? hant : locale === "zh-Hans" ? hans : en }));

export function tongueName(code: string, locale: string): string {
  return tongues(locale).find((l) => l.code === code)?.name ?? code;
}

/** What a translator is told: codes it may not know are spelled out. */
export const spelled = (code: string): string => ROWS.find((r) => r[0] === code)?.[2] ?? code;

/** For voices. */
export const spokenAs = (code: string): string => (code === "zh-Hant" ? "zh-TW" : code === "zh-Hans" ? "zh-CN" : code);

/** Another language than the one on the page: the app's own, or English for people who read that already. */
export function likelyTarget(from: string | undefined, locale: string): string {
  const own = ROWS.some((r) => r[0] === locale) ? locale : "en";
  if (from !== own && !(from?.startsWith("zh") && own.startsWith("zh"))) return own;
  return own === "en" ? "zh-Hant" : "en";
}

/** The language of a page as one of ours; undefined when it has no words or an unknown one. */
export function tongueOf(languages: readonly string[]): string | undefined {
  for (const l of languages) {
    const code = l === "zh" || l === "zh-CN" ? "zh-Hans" : l === "zh-TW" || l === "zh-HK" ? "zh-Hant" : l;
    const row = ROWS.find((r) => r[0] === code || r[0] === code.split("-")[0]);
    if (row) return row[0];
  }
  return undefined;
}

/** What the phone can read on paper: other languages can only be the target. */
const READABLE = new Set(["zh-Hant", "zh-Hans", "en", "ja", "vi", "id", "ms", "fil", "fr", "de", "es", "pt", "it", "nl", "pl", "tr"]);
export const isReadable = (code: string): boolean => READABLE.has(code);
