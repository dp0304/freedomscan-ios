/** A text in pieces that can be read aloud one after the other, each in its own language. */
import type { Locale } from "@freedomscan/schema";
import type { Span } from "./page-text.ts";

export interface Sentence extends Span {
  /** BCP-47. */
  language: string;
}

const STOP = /[。！？!?；;…\n]/;
const MOST = 220;

function pieces(text: string): Span[] {
  const out: Span[] = [];
  let start = 0;
  const cut = (end: number): void => {
    if (/[\p{L}\p{N}]/u.test(text.slice(start, end))) out.push({ start, end });
    start = end;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    if (STOP.test(c)) {
      // The closing quote belongs to the sentence.
      let end = i + 1;
      while (end < text.length && /[」』”"'’）)\]】。！？!?…]/.test(text[end]!)) end++;
      cut(end);
      i = end - 1;
    } else if (c === "." && (next === undefined || /\s/.test(next)) && !/(?:^|[\s(])(?:[A-Z]|Mr|Mrs|Ms|Dr|St|No|Nr|vs|etc|e\.g|i\.e|z\.B|Nos?|Art|Abs|Sr|Jr)$/.test(text.slice(Math.max(0, i - 6), i)) && !/(?:^|\n)\s*\d{1,2}$/.test(text.slice(Math.max(0, i - 4), i))) cut(i + 1);
    else if (i - start >= MOST && /[，,、\s]/.test(c)) cut(i + 1);
  }
  cut(text.length);
  return out.map(({ start: s, end: e }) => {
    const raw = text.slice(s, e);
    return { start: s + raw.length - raw.trimStart().length, end: e - (raw.length - raw.trimEnd().length) };
  });
}

const KANA = /[\u3040-\u30ff]/;
const HAN = /[\u3400-\u9fff]/;

/**
 * `latin`: the language of what is written in Latin letters (as the page was read, or the app's).
 * `chinese`: which voice reads Chinese.
 */
export function sentences(text: string, o: { chinese: "zh-TW" | "zh-CN" | "zh-HK"; latin: string }): Sentence[] {
  const japanese = KANA.test(text);
  return pieces(text).map((p) => {
    const s = text.slice(p.start, p.end);
    const han = (s.match(/[\u3400-\u9fff]/g) ?? []).length;
    const letters = (s.match(/[A-Za-zÀ-ɏ]/g) ?? []).length;
    // A Japanese page has lines without any kana.
    const language = KANA.test(s) || (japanese && HAN.test(s)) ? "ja-JP" : han > 0 && han * 4 >= letters ? o.chinese : letters > 0 ? o.latin : japanese ? "ja-JP" : o.chinese;
    return { ...p, language };
  });
}

const LATIN: Partial<Record<Locale, string>> = { en: "en-US", es: "es-ES", pt: "pt-BR", fr: "fr-FR", de: "de-DE", it: "it-IT" };

/** What Latin letters on a page are read as: the language it was found to be in, else the app's, else English. */
export function latinVoice(languages: readonly string[], locale: Locale): string {
  const found = languages.find((l) => !/^(?:zh|ja|ko)/.test(l));
  if (found) return LATIN[found as Locale] ?? found;
  return LATIN[locale] ?? "en-US";
}
