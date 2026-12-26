/** What a copy of an ID is for, written across it so that it cannot be used for anything else. */
import { pageLang } from "./lang.ts";

export const COPY_REASONS = ["rent", "job", "bank", "phone", "visa", "tax", "school", "travel", "insurance"] as const;
export type CopyReason = (typeof COPY_REASONS)[number];

const WORDS: Record<CopyReason, readonly [en: string, hant: string, hans: string]> = {
  rent: ["For renting only", "僅供租屋使用", "仅供租房使用"],
  job: ["For employment only", "僅供辦理入職使用", "仅供办理入职使用"],
  bank: ["For opening a bank account only", "僅供銀行開戶使用", "仅供银行开户使用"],
  phone: ["For a phone contract only", "僅供申辦電信使用", "仅供办理电信业务使用"],
  visa: ["For the visa application only", "僅供辦理簽證使用", "仅供办理签证使用"],
  tax: ["For tax matters only", "僅供報稅使用", "仅供报税使用"],
  school: ["For school enrolment only", "僅供入學報名使用", "仅供入学报名使用"],
  travel: ["For travel booking only", "僅供訂購旅遊行程使用", "仅供预订旅行使用"],
  insurance: ["For the insurance claim only", "僅供申請保險理賠使用", "仅供办理保险理赔使用"],
};

/** `reason` is one of the ready ones or the user's own words. Empty: no mark. */
export function copyMark(reason: string, date: string | null, locale: string): string {
  const lang = pageLang(locale);
  const ready = WORDS[reason as CopyReason];
  const text = ready ? ready[lang === "en" ? 0 : lang === "zh-Hant" ? 1 : 2] : reason.trim();
  return text && date ? `${text} ${date}` : text;
}
