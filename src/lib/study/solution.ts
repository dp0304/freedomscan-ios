/** Showing a solution bit by bit: which steps are only hints, and what stays covered. */
import type { SolveResult } from "@freedomscan/ai";
import type { Locale } from "@freedomscan/schema";

export interface Parts {
  hints: SolveResult["steps"];
  steps: SolveResult["steps"];
}

const HINT = /^\s*(?:hint|tip|提示|線索|线索|ヒント|힌트)\s*[\d一二三四五]*\s*[:：.、]?\s*/i;

/** The AI is asked for hints first; they are recognised by their title. Without any, the first step takes that role. */
export function partsOf(steps: SolveResult["steps"], hintsFirst: boolean): Parts {
  let n = 0;
  while (n < steps.length && HINT.test(steps[n]!.title ?? "")) n++;
  // "Hint 1: look at the denominators" keeps what stands behind the number.
  const hints = steps.slice(0, n).map((s) => {
    const title = (s.title ?? "").replace(HINT, "").trim();
    return title ? { title, text: s.text } : { text: s.text };
  });
  const rest = steps.slice(n);
  if (!hintsFirst) return { hints: [], steps: rest.length ? rest : hints };
  return n > 0 || rest.length < 2 ? { hints, steps: rest } : { hints: rest.slice(0, 1), steps: rest.slice(1) };
}

export const LEVELS = ["", "primary", "junior", "senior", "college"] as const;
export type Level = (typeof LEVELS)[number];
const LEVEL_WORDS: Record<Exclude<Level, "">, Record<Locale, string>> = {
  primary: { en: "primary school", "zh-Hant": "國小", "zh-Hans": "小学" } as Record<Locale, string>,
  junior: { en: "middle school", "zh-Hant": "國中", "zh-Hans": "初中" } as Record<Locale, string>,
  senior: { en: "high school", "zh-Hant": "高中", "zh-Hans": "高中" } as Record<Locale, string>,
  college: { en: "university", "zh-Hant": "大學", "zh-Hans": "大学" } as Record<Locale, string>,
};
/** How the AI is told about the level. */
export const levelWord = (level: Level, locale: Locale): string | undefined => (level ? (LEVEL_WORDS[level][locale] ?? LEVEL_WORDS[level].en) : undefined);
