/**
 * What the app remembers about the user's own AI accounts and models. Everything here is part of the
 * settings file; keys are not: they live in the phone's secure store under `keyName(id)`.
 */
import type { AiConnection, AiPresetId, LearnedFacts, ModelChoice } from "@freedomscan/ai";

export interface AiAccount {
  id: string;
  preset: AiPresetId;
  /** The user's own name for it; without one the provider's name is shown. */
  name?: string;
  baseUrl?: string;
  models?: ModelChoice;
  /** What the test found out; goes back into every call. */
  learned?: LearnedFacts;
  /** The last four characters of the key: tells two keys of one provider apart. */
  keyEnd?: string;
  addedAt: string;
  /** The user has read once what goes there. */
  told?: boolean;
}

export interface AiUsage {
  /** "2026-12" */
  month: string;
  calls: number;
  tokens: number;
}

export interface AiSettings {
  accounts: AiAccount[];
  active: string | null;
  /** `never`: documents marked sensitive don't go anywhere, whatever the user taps. */
  sensitive: "ask" | "never";
  usage: AiUsage;
}

export const AI_PREF = "ai";
export const keyName = (id: string): string => `fs.ai.key.${id}`;

const PRESETS: ReadonlySet<string> = new Set<AiPresetId>(["anthropic", "openai", "gemini", "deepseek", "qwen", "zhipu", "kimi", "doubao", "siliconflow", "openrouter", "ollama", "lmstudio", "custom"]);
/** Models on the user's own computer: no key, no account. */
export const OWN_COMPUTER: ReadonlySet<AiPresetId> = new Set<AiPresetId>(["ollama", "lmstudio"]);

const monthOf = (now: Date): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
export const emptyAi = (now = new Date()): AiSettings => ({ accounts: [], active: null, sensitive: "ask", usage: { month: monthOf(now), calls: 0, tokens: 0 } });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

function models(v: unknown): ModelChoice | undefined {
  if (!isObj(v)) return undefined;
  const out: ModelChoice = {};
  for (const k of ["small", "large", "vision"] as const) {
    const m = text(v[k]);
    if (m) out[k] = m;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function account(v: unknown): AiAccount | null {
  if (!isObj(v) || !text(v.id) || typeof v.preset !== "string" || !PRESETS.has(v.preset)) return null;
  const chosen = models(v.models);
  return {
    id: v.id as string,
    preset: v.preset as AiPresetId,
    addedAt: text(v.addedAt) ?? new Date(0).toISOString(),
    ...(text(v.name) ? { name: v.name as string } : {}),
    ...(text(v.baseUrl) ? { baseUrl: v.baseUrl as string } : {}),
    ...(chosen ? { models: chosen } : {}),
    ...(isObj(v.learned) ? { learned: v.learned as LearnedFacts } : {}),
    ...(text(v.keyEnd) ? { keyEnd: v.keyEnd as string } : {}),
    ...(v.told === true ? { told: true } : {}),
  };
}

/** Reads the saved settings; anything it does not understand is left out. */
export function parseAi(raw: unknown, now = new Date()): AiSettings {
  const d = emptyAi(now);
  if (!isObj(raw)) return d;
  const accounts = Array.isArray(raw.accounts) ? raw.accounts.map(account).filter((a): a is AiAccount => a !== null) : [];
  const active = accounts.some((a) => a.id === raw.active) ? (raw.active as string) : (accounts[0]?.id ?? null);
  const u = isObj(raw.usage) ? raw.usage : {};
  const usage = u.month === d.usage.month ? { month: d.usage.month, calls: count(u.calls), tokens: count(u.tokens) } : d.usage;
  return { accounts, active, sensitive: raw.sensitive === "never" ? "never" : "ask", usage };
}

export const activeAccount = (s: AiSettings): AiAccount | null => s.accounts.find((a) => a.id === s.active) ?? null;

/** Adds an account or replaces the one with its id, and uses it from now on. */
export function putAccount(s: AiSettings, a: AiAccount): AiSettings {
  const known = s.accounts.some((x) => x.id === a.id);
  return { ...s, accounts: known ? s.accounts.map((x) => (x.id === a.id ? a : x)) : [...s.accounts, a], active: a.id };
}

export function changeAccount(s: AiSettings, id: string, patch: Partial<Omit<AiAccount, "id">>): AiSettings {
  return { ...s, accounts: s.accounts.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
}

export function dropAccount(s: AiSettings, id: string): AiSettings {
  const accounts = s.accounts.filter((a) => a.id !== id);
  return { ...s, accounts, active: s.active === id ? (accounts[0]?.id ?? null) : s.active };
}

/** The connection `@freedomscan/ai` works with. */
export function connectionOf(a: Pick<AiAccount, "preset" | "baseUrl" | "models" | "learned">, key: string | null): AiConnection {
  return {
    preset: a.preset,
    ...(key ? { apiKey: key } : {}),
    ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}),
    ...(a.models ? { models: a.models } : {}),
    ...(a.learned ? { learned: a.learned } : {}),
  };
}

export function countUse(s: AiSettings, used: { calls: number; inputTokens?: number; outputTokens?: number }, now = new Date()): AiSettings {
  const month = monthOf(now);
  const before = s.usage.month === month ? s.usage : { month, calls: 0, tokens: 0 };
  return { ...s, usage: { month, calls: before.calls + Math.max(0, used.calls), tokens: before.tokens + count(used.inputTokens) + count(used.outputTokens) } };
}

/**
 * Keys are pasted from web pages: with spaces and line breaks around them, inside quotes, or as the
 * line of an example (`DEEPSEEK_API_KEY="sk-…"`).
 */
export function cleanKey(pasted: string): string {
  let k = pasted.trim();
  const assigned = /^(?:export\s+)?[A-Z][A-Z0-9_]*\s*[=:]\s*(.+)$/s.exec(k);
  if (assigned) k = (assigned[1] as string).trim();
  k = k.replace(/^Bearer\s+/i, "").replace(/^["'`“”‘’「」]+|["'`“”‘’「」,;]+$/g, "");
  return k.replace(/\s+/g, "");
}

/** Something that could be a key: worth a test as soon as it is pasted. */
export const looksLikeKey = (k: string): boolean => k.length >= 16 && k.length <= 400 && /^[\w\-.:/+=~]+$/.test(k) && !/^https?:/i.test(k);

export const keyEnd = (key: string): string => key.slice(-4);
