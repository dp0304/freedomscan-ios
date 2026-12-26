import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_CATALOG } from "../src/lib/i18n/app-catalog.ts";
import { formatMessage, messageArgs, pluralCategory } from "../src/lib/i18n/format.ts";
import { atStart, createAppI18n, negotiateAppLocale } from "../src/lib/i18n/index.ts";

describe("ICU-lite formatting", () => {
  it("interpolates, pluralizes and selects", () => {
    expect(formatMessage("Hi {name}", { name: "Anna" }, "en")).toBe("Hi Anna");
    const msg = "{count, plural, =0 {none} one {# page} other {# pages}}";
    expect(formatMessage(msg, { count: 0 }, "en")).toBe("none");
    expect(formatMessage(msg, { count: 1 }, "en")).toBe("1 page");
    expect(formatMessage(msg, { count: 3 }, "en")).toBe("3 pages");
    expect(formatMessage("{count, plural, one {# day} other {# days}}", { count: 1 }, "zh-Hant")).toBe("1 days");
    expect(formatMessage("{k, select, a {A {n}} other {O}}", { k: "a", n: 2 }, "en")).toBe("A 2");
    expect(pluralCategory(0, "fr")).toBe("one");
  });
});

describe("app i18n", () => {
  it("says when something happened with the time of day", () => {
    const now = new Date(2026, 11, 23, 17, 0);
    const zh = createAppI18n("zh-Hant");
    expect(zh.moment(new Date(2026, 11, 23, 9, 5), now)).toBe("今天 09:05");
    expect(zh.moment("2026-12-22T21:03:00", now)).toBe("昨天 21:03");
    expect(zh.moment(new Date(2026, 11, 3, 0, 0), now)).toMatch(/12月3日 00:00$/);
  });

  it("begins a line with a capital and goes on in a sentence without one", () => {
    const now = new Date(2026, 11, 23, 16, 55);
    const en = createAppI18n("en");
    expect(atStart(en.moment(now, now))).toBe("Today 16:55");
    expect(en.t("el.at", { when: en.moment(now, now) })).toContain("today 16:55");
    expect(atStart(createAppI18n("zh-Hant").moment(now, now))).toBe("今天 16:55");
  });
  it("writes a day that is still true tomorrow into what is kept", () => {
    const now = new Date();
    for (const locale of ["zh-Hant", "zh-Hans", "en"] as const) {
      const { stamp, date } = createAppI18n(locale);
      expect(stamp(now)).toBe(`${date(now)} ${`${now.getHours()}`.padStart(2, "0")}:${`${now.getMinutes()}`.padStart(2, "0")}`);
      expect(stamp(now)).toContain(String(now.getFullYear()));
    }
  });

  it("app strings exist in en, zh-Hant and zh-Hans with the same placeholders", () => {
    const placeholders = (s: string) => messageArgs(s).join(",");
    for (const [key, row] of Object.entries(APP_CATALOG)) {
      expect(row.every((s) => s.length > 0), key).toBe(true);
      expect(placeholders(row[1]), key).toBe(placeholders(row[0]));
      expect(placeholders(row[2]), key).toBe(placeholders(row[0]));
    }
  });

  it("Chinese has no form of its own for one: it is asked for with =1", () => {
    const never = Object.entries(APP_CATALOG).filter(([, row]) => /plural,[^]*?\bone \{/.test(row[1]) || /plural,[^]*?\bone \{/.test(row[2]));
    expect(never.map(([key]) => key)).toEqual([]);
    expect(createAppI18n("zh-Hant").t("pi.gr.days", { count: 1 })).toBe("明天");
    expect(createAppI18n("zh-Hans").t("pi.gr.days", { count: 8 })).toBe("8 天后");
  });

  it("calls the phone a phone in the message after every scan, like everywhere else", () => {
    expect((["en", "zh-Hant", "zh-Hans"] as const).map((l) => createAppI18n(l).storage("device"))).toEqual(["This phone", "這支手機", "这部手机"]);
    // No English in the middle of a German sentence.
    expect(createAppI18n("de").storage("device")).toBe("Dieses Gerät");
  });

  it("translates with the app's own texts and the shared ones (English for other locales)", () => {
    const zh = createAppI18n("zh-Hant");
    expect(zh.t("uf.discard")).toBe("丟掉");
    expect(zh.t("status.willSaveTo", { path: "這台設備 › 自由掃描 › 財務" })).toContain("財務");
    expect(zh.folder("finance_receipts")).toBe("收據");
    expect(zh.folder("tax_year", 2026)).toBe("2026");
    expect(createAppI18n("de").t("m.lock.unlock")).toBe("Unlock");
    expect(createAppI18n("en").t("no.such.key_here")).toBe("Key here");
    expect(createAppI18n("en").relativeDays("2026-12-31", new Date(2026, 11, 21))).toMatch(/10/);
  });

  it("negotiates device locales", () => {
    expect(negotiateAppLocale(["zh-TW"])).toBe("zh-Hant");
    expect(negotiateAppLocale(["zh-Hant-HK"])).toBe("zh-Hant");
    expect(negotiateAppLocale(["zh-CN"])).toBe("zh-Hans");
    expect(negotiateAppLocale(["sv-SE", "de-DE"])).toBe("de");
    expect(negotiateAppLocale(["sv-SE"])).toBe("en");
    expect(negotiateAppLocale(["en-US"], ["zh-Hans", "en"])).toBe("en");
  });

  it("every literal t(\"…\") key used by the app exists", () => {
    const root = join(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name)) files.push(p);
      }
    };
    walk(join(root, "app"));
    walk(join(root, "src"));
    const missing: string[] = [];
    const { has } = createAppI18n("zh-Hant");
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([a-zA-Z][\w.]*)"/g)) {
        const key = m[1] as string;
        if (!has(key)) missing.push(`${key} (${f.slice(root.length + 1)})`);
      }
    }
    expect(missing).toEqual([]);
  });
});
