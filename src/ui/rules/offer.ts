/** "以後 Costco 的收據都自動放這裡？": asked in passing after a move, once the same has been done three times. */
import { router } from "expo-router";
import type { AppI18n } from "../../lib/i18n/index.ts";
import { offerText, ruleText } from "../../lib/rule-words.ts";
import type { KeptRule, Proposal } from "../../lib/rules.ts";
import { rules } from "../../native/rules.ts";
import { toastError } from "../errors.ts";
import { offer, toast } from "../toast.tsx";
import { lookAt } from "./draft.ts";

/** A rule was made or changed, or has a folder again: that it is kept, and whether it should file what is there already. */
export async function sayKept({ t }: Pick<AppI18n, "t">, kept: KeptRule): Promise<void> {
  const open = kept.rule.enabled ? (await rules.trial(kept)).filter((x) => !x.hand).length : 0;
  toast(t("ru.saved"), { tone: "success", ...(open > 0 ? { action: { label: t("ru.apply.n", { count: open }), onPress: () => lookAt(kept, "try") } } : {}) });
}

export function offerRule(i18n: AppI18n, p: Proposal): void {
  const { t } = i18n;
  const take = () =>
    rules
      .take(p, ruleText(i18n, p.rule))
      .then(() => toast(t("ru.offer.done"), { tone: "success", action: { label: t("ru.offer.show"), onPress: () => router.push("/me/rules" as never) } }))
      .catch((e: unknown) => toastError(t, e));
  offer(offerText(i18n, p.rule, p.folder), { label: t("ru.offer.yes"), onPress: () => void take() }, { label: t("ru.offer.no"), onPress: () => void rules.decline(p) });
}
