/** Codes scanned before: newest first, each once, only on this phone. */
import { readCode, type CodeType } from "./content.ts";

export interface CodeRecord {
  id: string;
  /** ISO, when it was seen last. */
  at: string;
  type: CodeType;
  text: string;
  /** The other half of a code that is spread over two. */
  more?: string;
}

export const MOST_CODES = 1000;

/** A secret for signing in is worth as much as a password: it is not kept. */
export const keeps = (text: string): boolean => readCode(text).kind !== "otp";

/** Seen again: to the top, not twice. */
export function withCode(list: readonly CodeRecord[], code: Omit<CodeRecord, "id">, id: string): CodeRecord[] {
  if (!keeps(code.text)) return [...list];
  const old = list.find((r) => r.type === code.type && r.text === code.text);
  return [{ id: old?.id ?? id, ...code, ...(code.more || !old?.more ? {} : { more: old.more }) }, ...list.filter((r) => r !== old)].slice(0, MOST_CODES);
}

const isRecord = (x: unknown): x is CodeRecord => {
  const r = x as CodeRecord;
  return typeof r === "object" && r !== null && typeof r.id === "string" && typeof r.at === "string" && typeof r.type === "string" && typeof r.text === "string";
};
export function readRecords(json: string): CodeRecord[] {
  try {
    const list = JSON.parse(json) as unknown;
    return Array.isArray(list) ? list.filter(isRecord).slice(0, MOST_CODES) : [];
  } catch {
    return [];
  }
}
