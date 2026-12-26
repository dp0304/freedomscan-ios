/** What the editor for filing rules opens with. A route can't carry a rule, and one that is only proposed is kept nowhere. */
import { NOTHING_ASKED, ruleConditions } from "@freedomscan/core";
import type { FilingRule } from "@freedomscan/schema";
import { router } from "expo-router";
import { newId } from "../../lib/ids.ts";
import type { KeptRule } from "../../lib/rules.ts";

export interface RuleDraft {
  rule: FilingRule;
  folder: string | null;
  lost?: true;
  /** Not one of the list yet. */
  fresh: boolean;
}

export const emptyRule = (): FilingRule => ({ id: newId(), name: "", order: 0, enabled: true, match: "all", conditions: ruleConditions(NOTHING_ASKED), action: {} });

let next: RuleDraft | null = null;
/** Taken once: a second editor starts empty. */
export function takeDraft(): RuleDraft {
  const d = next ?? { rule: emptyRule(), folder: null, fresh: true };
  next = null;
  return d;
}

/** A new rule, filled in with what is known already. */
export function newRule(from?: { rule: FilingRule; folder: string | null }): void {
  next = { rule: from ? { ...from.rule, id: newId() } : emptyRule(), folder: from?.folder ?? null, fresh: true };
  router.push("/me/rules-edit" as never);
}

export function editRule(k: KeptRule): void {
  next = { rule: k.rule, folder: k.folder, fresh: false, ...(k.lost ? { lost: true as const } : {}) };
  router.push("/me/rules-edit" as never);
}

/** The rule whose papers are looked at (`rules-try`): a draft has them, too. */
let looked: KeptRule | null = null;
export const lookedAt = (): KeptRule | null => looked;
export function lookAt(k: KeptRule, how: "look" | "try"): void {
  looked = k;
  router.push({ pathname: "/me/rules-try", params: { how } } as never);
}
