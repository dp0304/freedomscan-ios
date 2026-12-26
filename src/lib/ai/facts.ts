/** What a phone can tell about a document by itself: its dates and amounts, with their places. */
import { findAll, type FoundText, type TextPage } from "@freedomscan/core";

export interface QuickFacts {
  dates: FoundText[];
  amounts: FoundText[];
}

const once = (found: readonly FoundText[]): FoundText[] => {
  const seen = new Set<string>();
  return found.filter((f) => !seen.has(`${f.value}|${f.currency ?? ""}`) && seen.add(`${f.value}|${f.currency ?? ""}`));
};

/** Dates in the order of the text, the largest amounts first; each value once. */
export function quickFacts(pages: readonly TextPage[], max = 4): QuickFacts {
  const list = pages.filter((p) => p.text.trim()) as TextPage[];
  if (list.length === 0) return { dates: [], amounts: [] };
  return {
    dates: once(findAll(list, { kind: "date" })).slice(0, max),
    amounts: once(findAll(list, { kind: "amount" }))
      .sort((a, b) => Number(b.value) - Number(a.value))
      .slice(0, max),
  };
}
