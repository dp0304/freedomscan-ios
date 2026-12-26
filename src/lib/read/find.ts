/** Looking for words in the pages: case, width and the Chinese script don't matter. */
import { fold1to1, hanFold } from "@freedomscan/core";
import type { Span } from "./page-text.ts";

export interface Hit extends Span {
  /** Index in the list of texts. */
  at: number;
}

/** The same length as `s`, so that places stay places. */
function folded(s: string): string {
  const f = hanFold(fold1to1(s));
  return f.length === s.length ? f : s.toLowerCase();
}

/** Every place with `query`, page by page. Blanks between Chinese characters and line breaks are looked over. */
export function findIn(texts: readonly string[], query: string, most = 500): Hit[] {
  const wanted = folded(query.trim()).replace(/\s+/g, "");
  if (!wanted) return [];
  const out: Hit[] = [];
  texts.forEach((text, at) => {
    const f = folded(text);
    let s = "";
    const back: number[] = [];
    for (let i = 0; i < f.length; i++) {
      if (/\s/.test(f[i]!)) continue;
      s += f[i];
      back.push(i);
    }
    for (let i = s.indexOf(wanted); i >= 0 && out.length < most; i = s.indexOf(wanted, i + wanted.length)) out.push({ at, start: back[i]!, end: back[i + wanted.length - 1]! + 1 });
  });
  return out;
}
