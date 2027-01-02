/** The small rules behind the screens: search, suggestions, what is listed first, storage bar, saved settings. */
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CaptureMode, DocumentType } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { createAppI18n } from "../src/lib/i18n/index.ts";
import { lastOnly } from "../src/lib/last-only.ts";
import { inPeriod, isBlank, markHits, parseLocalQuery, rememberSearch, snippetOf } from "../src/lib/search.ts";
import { DEFAULT_CAMERA_PREFS, parseSettings } from "../src/lib/settings.ts";
import { MAX_SUGGESTIONS, suggestTools } from "../src/lib/suggest.ts";
import { AI_TABS, ALL_TOOLS, commonTools, docRoute, TOOL_IDS, tool } from "../src/lib/tools.ts";
import { usageByGroup } from "../src/lib/usage.ts";

describe("search", () => {
  it("reads words and types from the query", () => {
    expect(parseLocalQuery(" 租約 type:Receipt  Café \"oak street\" ")).toMatchObject({ terms: ["租約", "Café", "oak street"], types: ["receipt"] });
    expect(["", " ? ", "\""].map((q) => isBlank(parseLocalQuery(q)))).toEqual([true, true, true]);
    expect(["租", "類型:收據", "#旅行", "-草稿", "金額>100"].map((q) => isBlank(parseLocalQuery(q)))).toEqual([false, false, false, false, false]);
  });
  it("runs one look at a time and only the last of those that wait", async () => {
    const look = lastOnly();
    const ran: string[] = [];
    const open: (() => void)[] = [];
    const ask = (q: string) => look(() => new Promise<string>((done) => (ran.push(q), open.push(() => done(q)))));
    const all = [ask("a"), ask("ab"), ask("abc")];
    await Promise.resolve().then(() => Promise.resolve());
    expect(ran).toEqual(["abc"]);
    all.push(ask("abcd"), ask("abcde"));
    open[0]!();
    await expect.poll(() => ran).toEqual(["abc", "abcde"]);
    open[1]!();
    expect(await Promise.all(all)).toEqual([null, null, "abc", null, "abcde"]);
    // One that fails does not hold up the next.
    await expect(look(() => Promise.reject(new Error("gone")))).rejects.toThrow("gone");
    expect(await look(async () => 7)).toBe(7);
  });
  it("marks every hit, whatever the case, and joins neighbours", () => {
    expect(markHits("Rent and RENT", ["rent"])).toEqual([
      { text: "Rent", hit: true },
      { text: " and ", hit: false },
      { text: "RENT", hit: true },
    ]);
    expect(markHits("租金每月", ["租", "金"])).toEqual([
      { text: "租金", hit: true },
      { text: "每月", hit: false },
    ]);
    expect(markHits("plain", [])).toEqual([{ text: "plain", hit: false }]);
  });
  it("shows the line a word stands on", () => {
    const text = "第一行沒有\n本合約租金為每月新台幣兩萬元整，於每月五日前支付\n最後";
    const s = snippetOf(text, ["租金"]);
    expect(s).toContain("租金");
    expect(s?.startsWith("第一行")).toBe(false);
    expect(snippetOf(text, ["保證金"])).toBeNull();
    expect(snippetOf(text, ["  "])).toBeNull();
  });
  it("knows how old a document is", () => {
    const now = new Date(2026, 11, 22);
    const doc = { capturedAt: "2026-11-01T10:00:00", documentDate: null };
    expect(inPeriod(doc, "any", now)).toBe(true);
    expect(inPeriod(doc, "month", now)).toBe(false);
    expect(inPeriod(doc, "year", now)).toBe(true);
    // A date in the future (an expiry read as the document's date) is not "recent".
    expect(inPeriod({ ...doc, documentDate: "2027-01-01" }, "week", now)).toBe(false);
  });
  it("remembers what was looked for", () => {
    expect(rememberSearch(["Lease", "costco"], " lease ")).toEqual(["lease", "costco"]);
    expect(rememberSearch(["a1"], "x")).toEqual(["a1"]);
    expect(rememberSearch(["1a", "2a", "3a", "4a", "5a", "6a", "7a", "8a"], "new")).toHaveLength(8);
  });
});

describe("tools", () => {
  it("suggests tools that open on a document, for every type", () => {
    for (const type of DocumentType.options) {
      const list = suggestTools({ id: "d1", type, mode: null });
      expect(list.length, type).toBeGreaterThan(1);
      expect(list.length, type).toBeLessThanOrEqual(MAX_SUGGESTIONS);
      expect(new Set(list).size, type).toBe(list.length);
      for (const id of list) expect(docRoute(id, "d1"), `${type} → ${id}`).not.toBeNull();
    }
    expect(suggestTools({ id: "d1", type: "other", mode: "whiteboard" })[0]).toBe("ppt");
    // A PDF with fields wants to be filled in, whatever it is about.
    expect(suggestTools({ id: "d1", type: "lease", mode: "form" }).slice(0, 2)).toEqual(["fill_form", "sign"]);
    const clinic = "姓名\n身分證字號\n出生日期\n民國　年　月　日\n性別\n□男　□女\n聯絡電話\n通訊地址\n病患簽名：\n日期：";
    expect(suggestTools({ id: "d1", type: "medical_record", mode: "document", text: clinic })[0]).toBe("fill_form");
    expect(suggestTools({ id: "d1", type: "medical_record", mode: "document", text: "姓名\n陳小華\n診斷\n感冒" })).not.toContain("fill_form");
    expect(suggestTools({ id: "d1", type: "tax_form", mode: "form" }).filter((t) => t === "fill_form")).toHaveLength(1);
  });
  it("keeps what the user chose, ignores names from other versions, never shows more than seven", () => {
    const none = { uses: [], shortcuts: [] };
    expect(commonTools(none, ["word", "gone", "all", "excel"])).toEqual(["word", "excel"]);
    expect(commonTools(none, ["gone"]).length).toBe(7);
    expect(commonTools({ uses: ["work"], shortcuts: ["sign", "scan"] }, null)[0]).toBe("sign");
    expect(commonTools(none, [...TOOL_IDS]).length).toBe(7);
  });
  it("every next step has a short name for its button", () => {
    const t = createAppI18n("en");
    for (const type of DocumentType.options)
      for (const mode of [...CaptureMode.options, null])
        for (const text of ["", "姓名\n身分證字號\n出生日期\n聯絡電話\n通訊地址\n病患簽名：\n日期："])
          for (const id of suggestTools({ id: "d1", type, mode, text })) expect(t.has(`do.${id}`), `${type}/${mode}: do.${id}`).toBe(true);
  });
  it("every tool is in the all-tools sheet once", () => {
    const listed = ALL_TOOLS.flatMap((g) => g.tools);
    expect(new Set(listed).size).toBe(listed.length);
    expect(TOOL_IDS.filter((id) => !listed.includes(id))).toEqual(["all"]);
  });
});

describe("no dead ends", () => {
  const app = join(__dirname, "..", "app");
  const page = (route: string): boolean => {
    const path = route.split("?")[0] as string;
    const file = path.replace(/^\/doc\/d1(?=\/|$)/, "/doc/[id]").replace(/^\/document\/d1$/, "/document/[id]");
    return existsSync(join(app, `${file}.tsx`)) || existsSync(join(app, file, "index.tsx"));
  };
  it("every tool opens a screen that exists", () => {
    const missing = TOOL_IDS.filter((x) => x !== "all").flatMap((id) => {
      const out: string[] = [];
      const open = tool(id).open;
      if (open.kind === "route" && !page(open.path)) out.push(`${id}: ${open.path}`);
      const r = docRoute(id, "d1");
      if (r && !page(r)) out.push(`${id}: ${r}`);
      if (open.kind === "source" && !r) out.push(`${id}: no document screen`);
      return out;
    });
    expect(missing).toEqual([]);
  });
  it("the AI page only shows known tools", () => {
    for (const tab of AI_TABS) for (const id of tab.tools) expect(TOOL_IDS).toContain(id);
  });
});

describe("storage bar", () => {
  it("groups by what documents are for, largest first, without empty groups", () => {
    const u = usageByGroup([
      { type: "receipt", count: 1, bytes: 10 },
      { type: "invoice", count: 2, bytes: 30 },
      { type: "id_card", count: 1, bytes: 100 },
      { type: "notes", count: 1, bytes: 0 },
    ]);
    expect(u).toEqual([
      { group: "ids", bytes: 100, count: 1 },
      { group: "money", bytes: 40, count: 3 },
    ]);
  });
});

describe("saved settings", () => {
  it("reads new fields tolerantly", () => {
    const old = parseSettings({ version: 1 }, false);
    expect(old.camera).toEqual(DEFAULT_CAMERA_PREFS);
    expect(old).toMatchObject({ saveFolder: null, homeTools: null, walletLock: false, recentSearches: [] });
    const s = parseSettings({ camera: { flash: "torch", hd: false, look: 3 }, homeTools: ["word", 5], recentSearches: ["a", null, "b"], saveFolder: { uri: "content://x" }, walletLock: true }, false);
    expect(s.camera).toMatchObject({ flash: "torch", hd: false, look: null, auto: true });
    expect(s.homeTools).toEqual(["word"]);
    expect(s.recentSearches).toEqual(["a", "b"]);
    expect(s.saveFolder).toEqual({ uri: "content://x", name: "" });
    expect(s.walletLock).toBe(true);
  });
});

describe("what Android does with views and texts", () => {
  /** The opening tags of `name` in a file. */
  const tags = (code: string, name: string): string[] => {
    const found: string[] = [];
    for (let at = code.indexOf(`<${name}`); at >= 0; at = code.indexOf(`<${name}`, at + 1)) {
      let depth = 0;
      let end = at;
      while (end < code.length && !(code[end] === ">" && depth === 0 && code[end - 1] !== "=")) {
        if (code[end] === "{") depth++;
        else if (code[end] === "}") depth--;
        end++;
      }
      found.push(code.slice(at, end));
    }
    return found;
  };
  const root = join(__dirname, "..");
  it("round views stay when their colour goes: one that Android leaves out comes back with square corners", () => {
    const lost = globSync("{app,src}/**/*.tsx", { cwd: root }).flatMap((file) =>
      tags(readFileSync(join(root, file), "utf8"), "View")
        // A frame, even one that can't be seen, keeps the view.
        .filter((tag) => /borderRadius/.test(tag) && /backgroundColor: [^,}]*\? [^,}]*("transparent"|undefined)/.test(tag) && !/borderWidth|collapsable=\{false\}/.test(tag))
        .map((tag) => `${file}: ${tag.slice(0, 80)}`),
    );
    expect(lost).toEqual([]);
  });
  it("a text that shrinks has no padding of its own: Android takes it for room when it draws, and the last word is gone", () => {
    const cut = globSync("{app,src}/**/*.tsx", { cwd: root }).flatMap((file) => {
      const code = readFileSync(join(root, file), "utf8");
      return [...tags(code, "Txt"), ...tags(code, "Text")].filter((tag) => /\sfit(\s|$)|adjustsFontSizeToFit/.test(tag) && /padding/.test(tag)).map((tag) => `${file}: ${tag.slice(0, 80)}`);
    });
    expect(cut).toEqual([]);
  });
  it("a list lets taps through while the keyboard is open: the first tap on 新增 in a sheet above it only closed the keyboard", () => {
    // A sheet belongs to the list it is written in, although it is drawn over it.
    const typed = /TextField|SearchField|TextInput|TextSheet|<Sheet|NewFolderSheet|FolderPicker/;
    const deaf = globSync("{app,src}/**/*.tsx", { cwd: root })
      .filter((file) => !/^app.dev/.test(file))
      .flatMap((file) => {
        const code = readFileSync(join(root, file), "utf8");
        if (!typed.test(code)) return [];
        return ["ScrollView", "Animated.ScrollView", "FlatList", "SectionList"].flatMap((name) => tags(code, name).filter((tag) => new RegExp(`^<${name}\\s`).test(tag) && !tag.includes("keyboardShouldPersistTaps")).map((tag) => `${file}: ${tag.slice(0, 80)}`));
      });
    expect(deaf).toEqual([]);
  });
  it("one function copies and says so: on a new Android the system's picture of it lay over our own message", () => {
    const twice = globSync("{app,src}/**/*.tsx", { cwd: root }).filter((file) => /Clipboard\.setStringAsync\([^;]*;?\s*(?:\.then\(\(\) =>\s*)?toast\(/.test(readFileSync(join(root, file), "utf8")));
    expect(twice).toEqual([]);
  });
});
