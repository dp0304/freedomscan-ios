/** A filing rule in words, the same ones as in the browser (`filing-words.ts` of core), and the examples for an empty library. */
import { NOTHING_ASKED, offerText as offered, proposalKey, ruleConditions, type RuleAsks, type RuleWords } from "@freedomscan/core";
import type { FilingRule } from "@freedomscan/schema";
import type { AppI18n } from "./i18n/index.ts";
import { joinPath } from "./library/files.ts";
import type { FolderRecord } from "./library/types.ts";
import type { Proposal } from "./rules.ts";

export { amountText, asksText, isShopRule, ruleText } from "@freedomscan/core";

export const pathText = (path: string): string => path.split("/").join(" › ");

/** What is offered after a move into `folder`: "以後 Costco 的收據都自動放這裡？" */
export const offerText = (i18n: RuleWords, rule: Pick<FilingRule, "conditions" | "match">, folder: string): string => offered(i18n, rule, folder.split("/").pop() ?? folder);

/** Two rules anybody understands, for a library that has nothing to show yet (`exampleRules`). */
export function sampleRules(i18n: Pick<AppI18n, "t" | "folder">, folders: readonly FolderRecord[]): Proposal[] {
  const { t, folder } = i18n;
  const sample = (asks: Partial<RuleAsks>, path: string, tags: string[]): Proposal => {
    const rule: FilingRule = { id: "sample", name: "", order: 0, enabled: true, match: "all", conditions: ruleConditions({ ...NOTHING_ASKED, ...asks }), action: tags.length > 0 ? { addTags: tags } : {} };
    return { key: proposalKey(rule), rule, folder: path, papers: 0, ...(folders.some((f) => f.path === path) ? {} : { fresh: true as const }) };
  };
  return [
    sample({ kinds: ["receipt"], senders: [t("ru.e.sender")] }, joinPath(folder("work"), folder("work_expense_receipts")), [t("ru.e.tag")]),
    sample({ kinds: ["bill"], words: [t("ru.e.word")] }, folder("home"), []),
  ];
}
