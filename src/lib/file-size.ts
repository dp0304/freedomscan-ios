import type { AppI18n } from "./i18n/index.ts";

/** Sizes as upload forms mean them: 1 MB = 1 000 000 bytes, the smaller reading, so a file always fits. */
export const KB = 1000;
export const MB = 1000 * KB;

/** The goals offered, largest first. */
export const GOALS = [10 * MB, 5 * MB, 2 * MB, 1 * MB, 500 * KB] as const;
/** Below this no page stays readable. */
export const LEAST = 30 * KB;

/** Its number and its unit ("MB", in French "Mo"): whole numbers as people type them, at most one decimal. `i18n` writes all other sizes. */
export function sizeParts(bytes: number, i18n: Pick<AppI18n, "bytes" | "number">): { n: string; gap: string; unit: string } {
  const mb = bytes >= MB;
  const [, gap = "", unit = ""] = /^\S*?\d(\s*)(\D+)$/.exec(i18n.bytes(mb ? 1024 ** 2 : 1024)) ?? [];
  return { n: i18n.number(Math.round((bytes / (mb ? MB : KB)) * 10) / 10), gap, unit };
}
/** "2 MB", "500KB": with the gap that the language has everywhere else. */
export function sizeName(bytes: number, i18n: Pick<AppI18n, "bytes" | "number">): string {
  const { n, gap, unit } = sizeParts(bytes, i18n);
  return `${n}${gap}${unit}`;
}

/** What somebody typed as a number of `unit`; null when it is no size. A comma is a decimal point. */
export function typedSize(text: string, unit: "KB" | "MB"): number | null {
  const n = Number(text.trim().replace(/[０-９．]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  const bytes = Math.round(n * (unit === "MB" ? MB : KB));
  return bytes < LEAST ? null : bytes;
}

/** The goal to begin with: the one used last if it makes the file smaller, otherwise the largest that does. */
export function firstGoal(bytes: number, last: number | null): number | null {
  if (last !== null && last < bytes) return last;
  return GOALS.find((g) => g < bytes) ?? null;
}
