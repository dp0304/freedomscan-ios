/** What the library is made of, for the bar on the storage screen. */
import type { DocumentType } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import type { TypeCount } from "./library/types.ts";

export type UsageGroup = "ids" | "money" | "work" | "study" | "other";

const GROUP: Partial<Record<DocumentType, UsageGroup>> = {
  id_card: "ids",
  passport: "ids",
  drivers_license: "ids",
  id_photo: "ids",
  insurance_card: "ids",
  receipt: "money",
  invoice: "money",
  bill: "money",
  bank_statement: "money",
  pay_stub: "money",
  tax_form: "money",
  contract: "work",
  lease: "work",
  insurance_policy: "work",
  form: "work",
  business_card: "work",
  exam_paper: "study",
  mistake: "study",
  notes: "study",
};
export const USAGE_HUE: Record<UsageGroup, HueName> = { ids: "teal", money: "emerald", work: "cobalt", study: "violet", other: "amber" };

/** Largest group first; groups without a file are left out. */
export function usageByGroup(types: readonly TypeCount[]): { group: UsageGroup; bytes: number; count: number }[] {
  const sum = new Map<UsageGroup, { bytes: number; count: number }>();
  for (const { type, count, bytes } of types) {
    const group = GROUP[type] ?? "other";
    const s = sum.get(group) ?? { bytes: 0, count: 0 };
    sum.set(group, { bytes: s.bytes + bytes, count: s.count + count });
  }
  return [...sum].map(([group, s]) => ({ group, ...s })).filter((x) => x.bytes > 0).sort((a, b) => b.bytes - a.bytes);
}
