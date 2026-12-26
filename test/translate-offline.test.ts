import { packs, route } from "@freedomscan/translate/models";
import { describe, expect, it } from "vitest";
import { chooseTranslator, modelsFor, registerTranslator, type Translator } from "../src/lib/translate/engine.ts";
import { READ_CATALOG } from "../src/lib/i18n/read-catalog.ts";

const account: Translator = { id: "account", offline: false, can: () => true, translate: async () => [] };
// As in src/native/translate-models.ts.
registerTranslator({ id: "phone", offline: true, can: (from, to) => from !== undefined && route(from, to) !== null, needs: (from, to) => (route(from, to) ?? []).map((p) => `mt-${p}`), translate: async () => [] });
const has = (...ids: string[]) => (id: string) => ids.includes(id);

describe("packs of the translator on the phone", () => {
  it("are offered as long as one is missing", () => {
    expect(modelsFor({ from: "ja", to: "zh-Hant", ready: has() })).toEqual(["mt-ja-en", "mt-en-zh"]);
    expect(modelsFor({ from: "ja", to: "zh-Hant", ready: has("mt-ja-en", "mt-en-zh") })).toEqual([]);
    expect(modelsFor({ from: "th", to: "zh-Hant", ready: has() })).toEqual([]);
    expect(modelsFor({ to: "zh-Hant", ready: has() })).toEqual([]);
  });
  it("are used when all of them are there", () => {
    const ask = (ready: (id: string) => boolean, isPrivate: boolean, who: Translator | null = account) => chooseTranslator({ from: "ja", to: "zh-Hant", account: who, ready, isPrivate })?.id;
    expect(ask(has("mt-ja-en"), false, null)).toBeUndefined();
    expect(ask(has("mt-ja-en", "mt-en-zh"), false, null)).toBe("phone");
    // What is private stays on the phone when it can.
    expect(ask(has("mt-ja-en", "mt-en-zh"), true)).toBe("phone");
    expect(ask(has("mt-ja-en", "mt-en-zh"), false)).toBe("account");
    expect(ask(has("mt-ja-en"), true)).toBe("account");
  });
  it("aren't needed from one Chinese script to the other", () => {
    expect(chooseTranslator({ from: "zh-Hant", to: "zh-Hans", account, ready: has(), isPrivate: false })?.id).toBe("phone");
  });
  it("have a name in every language of the app", () => {
    for (const p of packs) expect(Object.keys(READ_CATALOG), p).toContain(`tl.pack.${p}`);
  });
});
