/** How each kind of code looks: its glyph, its colour, its name. */
import type { HueName } from "@freedomscan/ui/tokens";
import type { CodeContent, CodeKind, PaySystem } from "../../lib/codes/content.ts";
import type { AppContextValue } from "../../state/app.tsx";
import type { IconName } from "../icons.tsx";

export const KINDS: Record<CodeKind, { icon: IconName; hue: HueName }> = {
  url: { icon: "link", hue: "cobalt" },
  wifi: { icon: "wifi", hue: "teal" },
  contact: { icon: "user", hue: "violet" },
  email: { icon: "mail", hue: "sky" },
  phone: { icon: "phone", hue: "emerald" },
  sms: { icon: "sms", hue: "emerald" },
  event: { icon: "calendar", hue: "coral" },
  place: { icon: "location", hue: "coral" },
  product: { icon: "barcode", hue: "ink" },
  book: { icon: "book", hue: "amber" },
  invoice: { icon: "receipt", hue: "amber" },
  pay: { icon: "money", hue: "emerald" },
  boarding: { icon: "passport", hue: "sky" },
  otp: { icon: "key", hue: "amber" },
  app: { icon: "apps", hue: "violet" },
  text: { icon: "note", hue: "ink" },
};

export const kindName = (t: AppContextValue["t"], kind: CodeKind): string => t(`cd.k.${kind}`);

export const PAY_NAME: Partial<Record<PaySystem, string>> = { pix: "Pix", upi: "UPI", sepa: "SEPA", swiss: "QR-bill" };
/** Which app or bank can pay this. */
export const payName = (t: AppContextValue["t"], c: Extract<CodeContent, { kind: "pay" }>): string => PAY_NAME[c.system] ?? (c.system === "emv" ? t("cd.pay.any") : t(`cd.pay.${c.system}`));
