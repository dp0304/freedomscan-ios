import { describe, expect, it } from "vitest";
import { activeAccount, cleanKey, connectionOf, countUse, dropAccount, emptyAi, looksLikeKey, parseAi, putAccount, type AiAccount } from "../src/lib/ai/accounts.ts";

const now = new Date(2026, 11, 22);
const acc = (id: string, more: Partial<AiAccount> = {}): AiAccount => ({ id, preset: "gemini", addedAt: now.toISOString(), ...more });

describe("AI accounts", () => {
  it("uses the account added last, and another one when it is removed", () => {
    let s = putAccount(putAccount(emptyAi(now), acc("a")), acc("b", { preset: "openai" }));
    expect(activeAccount(s)?.id).toBe("b");
    s = dropAccount(s, "b");
    expect(activeAccount(s)?.id).toBe("a");
    expect(activeAccount(dropAccount(s, "a"))).toBeNull();
  });

  it("survives broken settings and never keeps a key in them", () => {
    const s = parseAi({ accounts: [{ id: "a", preset: "gemini", apiKey: "secret", keyEnd: "cret" }, { id: "b", preset: "nobody" }, 7, null], active: "gone", sensitive: "maybe", usage: { month: "2026-12", calls: "x", tokens: -3 } }, now);
    expect(s.accounts.map((a) => a.id)).toEqual(["a"]);
    expect(JSON.stringify(s)).not.toContain("secret");
    expect(s).toMatchObject({ active: "a", sensitive: "ask", usage: { month: "2026-12", calls: 0, tokens: 0 } });
    expect(parseAi("nonsense", now)).toEqual(emptyAi(now));
  });

  it("counts by month", () => {
    const s = countUse(countUse(emptyAi(now), { calls: 2, inputTokens: 100, outputTokens: 20 }, now), { calls: 1 }, now);
    expect(s.usage).toEqual({ month: "2026-12", calls: 3, tokens: 120 });
    expect(countUse(s, { calls: 1, inputTokens: 5 }, new Date(2027, 0, 1)).usage).toEqual({ month: "2027-01", calls: 1, tokens: 5 });
    expect(parseAi(s, new Date(2027, 0, 2)).usage.calls).toBe(0);
  });

  it("takes keys as people paste them", () => {
    const key = "sk-proj-Ab12_cd34EF56gh78";
    for (const pasted of [key, ` ${key}\n`, `"${key}"`, `OPENAI_API_KEY=${key}`, `export OPENAI_API_KEY="${key}"`, `Bearer ${key}`, `「${key}」`, `${key.slice(0, 10)}\n${key.slice(10)}`]) expect(cleanKey(pasted)).toBe(key);
    expect(looksLikeKey(key)).toBe(true);
    for (const no of ["", "hello", "https://platform.example.com/keys/abc", "把金鑰貼到這裡把金鑰貼到這裡把金鑰"]) expect(looksLikeKey(cleanKey(no))).toBe(false);
  });

  it("hands the connection over without empty parts", () => {
    expect(connectionOf(acc("a"), null)).toEqual({ preset: "gemini" });
    expect(connectionOf(acc("a", { baseUrl: "192.168.1.20", models: { large: "m" }, learned: { json: "none" } }), "k")).toEqual({ preset: "gemini", apiKey: "k", baseUrl: "192.168.1.20", models: { large: "m" }, learned: { json: "none" } });
  });
});
