/** Lists of documents: what a row says, the order it follows, and counts that agree with the lists behind them. */
import type { FieldValue } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { docLineText, splitName } from "../src/lib/doc-line.ts";
import { byPhrase, bySentence, evenLines, keepArrow, keepName, keepWhole, wordScale } from "../src/lib/even-lines.ts";
import { keyFacts } from "../src/lib/key-facts.ts";
import { MemoryLibraryRepository } from "../src/lib/library/memory.ts";
import type { ReminderRecord, TypeCount } from "../src/lib/library/types.ts";
import { typesInOrder } from "../src/lib/search.ts";
import { dueDays, smartCounts, smartFolder, SMART_IDS } from "../src/lib/smart.ts";
import { toastTime } from "../src/lib/toast-time.ts";
import { record } from "./helpers/fixtures.ts";

describe("the line of a document", () => {
  const lease = { title: "2026-01-01 Lease Example Ltd", documentDate: "2026-01-01", capturedAt: "2026-12-24T13:51:00+08:00" };

  it("takes the day at the start of a name apart, and nothing else", () => {
    expect(splitName("2026-01-01 合約 樣本有限公司")).toEqual({ day: "2026-01-01", name: "合約 樣本有限公司" });
    expect(splitName("租賃契約書")).toEqual({ day: "", name: "租賃契約書" });
    expect(splitName("2026-01-01")).toEqual({ day: "", name: "2026-01-01" });
    expect(splitName("2026-01-011 x")).toEqual({ day: "", name: "2026-01-011 x" });
    expect(splitName("合約 2026-01-01")).toEqual({ day: "", name: "合約 2026-01-01" });
  });

  it("shows the day the list is sorted by: a list in the order of adding looked shuffled with the days of the documents", () => {
    expect(docLineText(lease, "captured_at")).toEqual({ lead: "2026-01-01", name: "Lease Example Ltd", day: "2026-12-24", added: true });
    expect(docLineText(lease, "document_date")).toMatchObject({ day: "2026-01-01", added: false });
    // Without a day of its own a document has the one it came in.
    expect(docLineText({ ...lease, documentDate: null }, "document_date").day).toBe("2026-12-24");
  });

  it("says a day once", () => {
    expect(docLineText(lease, "document_date").lead).toBe("");
    expect(docLineText({ ...lease, title: "2026-12-24 Scan" }, "captured_at")).toMatchObject({ lead: "", name: "Scan" });
    // In a list by name the names stand as they are sorted.
    expect(docLineText({ ...lease, title: "2026-12-24 Scan" }, "title").lead).toBe("2026-12-24");
  });
});

describe("lists the app keeps by itself", () => {
  const now = new Date(2026, 11, 24, 12);
  const reminder = (id: string, documentId: string | null, dueDate: string, over: Partial<ReminderRecord> = {}): ReminderRecord => ({ id, documentId, kind: "contract_expiry", title: id, fieldKey: null, dueDate, leadTimes: [{ days: 7 }], enabled: true, nextFireAt: null, ...over });

  it("expiring: the next day of each document, the soonest first; homework does not expire", async () => {
    expect([
      ...dueDays([
        reminder("r1", "b", "2027-02-01"),
        reminder("r2", "a", "2027-01-10"),
        reminder("r3", "b", "2027-01-05"),
        reminder("r4", null, "2027-01-01"),
        reminder("r5", "q", "2026-12-25", { kind: "mistake_review" }),
      ]),
    ]).toEqual([
      ["b", "2027-01-05"],
      ["a", "2027-01-10"],
    ]);
  });

  it("every count is the length of the list it stands for", async () => {
    const repo = new MemoryLibraryRepository();
    const add = async (id: string, over: Parameters<typeof record>[0] | object = {}, ...due: ReminderRecord[]) => {
      await repo.upsertDocument(record({ id, needsReview: false, sensitivity: "normal", type: "other", capturedAt: "2026-06-01T10:00:00+08:00", ...over }));
      await repo.replaceReminders(id, due);
    };
    await add("sort1", { needsReview: true, capturedAt: "2026-12-20T10:00:00+08:00" });
    await add("sort2", { needsReview: true, capturedAt: "2026-12-23T10:00:00+08:00" });
    await add("lease", { type: "contract" }, reminder("r1", "lease", "2027-01-10"), reminder("r2", "lease", "2027-02-10"));
    await add("far", { type: "contract" }, reminder("r3", "far", "2028-01-10"));
    await add("off", { type: "contract" }, reminder("r4", "off", "2027-01-02", { enabled: false }));
    await add("receipt", { type: "receipt", documentDate: "2026-03-03" });
    await add("old", { type: "receipt", documentDate: "2024-03-03" });
    await add("id", { type: "id_card", sensitivity: "sensitive" });

    const counts = await smartCounts(repo, now);
    for (const id of SMART_IDS) expect(counts[id], id).toBe((await smartFolder(repo, id, { now })).docs.length);
    expect(counts).toEqual({ toSort: 2, expiring: 1, receiptsThisYear: 1, sensitive: 1, recent: 2 });
    // What came in last is sorted first, and what expires says when.
    expect((await smartFolder(repo, "toSort", { now })).docs.map((d) => d.id)).toEqual(["sort2", "sort1"]);
    expect((await smartFolder(repo, "expiring", { now })).due?.get("lease")).toBe("2027-01-10");
  });
});

describe("the card above a document's pages", () => {
  const row = (key: string, value: FieldValue, display = String(value)) => ({ key, value, display });

  it("tells who and how much, and nothing twice", () => {
    const receipt = [row("vendor", "Specimen Mart"), row("date", "2026-12-01"), row("total", 449.1, "NT$449"), row("currency", "TWD"), row("paymentMethod", "WeChat Pay")];
    expect(keyFacts("receipt", receipt).map((r) => r.key)).toEqual(["vendor", "total"]);
    // The day it ends stands in the line of the reminder already.
    const contract = [row("parties", ["A Ltd", "B Ltd"], "A Ltd, B Ltd"), row("title", "Service agreement"), row("effectiveDate", "2026-01-01"), row("expiryDate", "2026-12-31")];
    expect(keyFacts("contract", contract).map((r) => r.key)).toEqual(["parties", "expiryDate"]);
    expect(keyFacts("contract", contract, ["2026-12-31"]).map((r) => r.key)).toEqual(["parties", "effectiveDate"]);
    expect(keyFacts("contract", contract, ["2026-12-31", "2026-01-01"]).map((r) => r.key)).toEqual(["parties"]);
  });

  it("leaves out what was not read", () => {
    expect(keyFacts("receipt", [row("vendor", null, "—"), row("total", "", "")])).toEqual([]);
    expect(keyFacts("other", [])).toEqual([]);
  });
});

describe("search", () => {
  it("shows the kinds by how many there are, and what has no kind last", () => {
    const counts: TypeCount[] = [
      { type: "other", count: 46, bytes: 0 },
      { type: "receipt", count: 3, bytes: 0 },
      { type: "contract", count: 13, bytes: 0 },
    ];
    expect(typesInOrder(counts).map((x) => x.type)).toEqual(["contract", "receipt", "other"]);
  });
});

describe("a message at the bottom", () => {
  it("stays until it can have been read: every one was gone after four seconds", () => {
    expect(toastTime("已移到回收桶")).toBe(4000);
    expect(toastTime("Copied")).toBe(4000);
    expect(toastTime("這個位址找不到資料夾，請檢查伺服器名稱後面的路徑")).toBeGreaterThan(5000);
    expect(toastTime("This address does not answer. Check it, and whether the phone is online")).toBeGreaterThan(4500);
    expect(toastTime("Moved to the trash", true)).toBeGreaterThan(toastTime("Moved to the trash") - 1);
    expect(toastTime("長".repeat(400))).toBe(10_000);
  });
});

describe("lines of text", () => {
  it("are even for short texts, so that no character is left over; what may be cut off fills its lines", () => {
    expect(evenLines("首頁和相機會照你選的準備好，可以多選。")).toBe(true);
    expect(evenLines("存到相簿", 2)).toBe(true);
    // A name of a document, cut off after two lines: even lines would show less of it.
    expect(evenLines("2026-01-01 Service agreement Example Information Technology", 2)).toBe(false);
    expect(evenLines("長".repeat(400))).toBe(false);
    expect(evenLines(["a", 1])).toBe(false);
  });

  /** The pieces of a text between which a line may end: at a blank, or between two characters that nothing holds together. */
  const pieces = (text: string): string[] => text.split(/ |(?<=[、，。；：？！」』）】”])(?!\u2060|$)/u).map((x) => x.replaceAll("\u2060", "").replaceAll("\u00a0", " "));

  it("a name goes on to its second line with a whole word, and never with one character alone", () => {
    expect(pieces(keepName("2026-01-01 合約 晴天文化有限公司"))).toEqual(["2026-01-01", "合約", "晴天文化有限公司"]);
    expect(keepName("比對結果 二月版")).toBe("比\u2060對\u2060結\u2060果 二\u2060月\u2060版");
    // Too long for a line in the narrowest card: broken anywhere, but not before the last character.
    expect(keepName("合約 样本测试有限公司上海")).toBe("合\u2060約 样本测试有限公司上\u2060海");
    expect(keepName("出口货物报关单总表(样本)")).toBe("出口货物报关单总表(样\u2060本)");
    // Latin words are not cut anyway.
    for (const name of ["Lease Example Ltd", "scan 99940.80", "書", ""]) expect(keepName(name)).toBe(name);
  });

  it("the name of a file goes on after a hyphen, an underline or a dot, not before its last letter", () => {
    const parts = (name: string): string[] => keepName(name).split("\u200b");
    expect(parts("tw-contract-service-print")).toEqual(["tw-", "contract-", "service-", "print"]);
    expect(parts("scan_2026-12-25_final.v2.pdf")).toEqual(["scan_", "2026-12-25_", "final.", "v2.", "pdf"]);
    expect(parts("收據_2026-12-25_Costco_30.14")).toEqual(["收據_", "2026-12-25_", "Costco_", "30.14"]);
    // A date, a sum, a number and a short word stay whole; a dot in front and a hyphen at the end part nothing.
    for (const name of ["2026-12-25", "0912-345-678-9012", "1.234.567.890,50", "e-mail", "pre-print", ".configuration", "configuration-"]) expect(parts(name)).toEqual([name]);
    // Nothing but the marks is added.
    expect(keepName("scan_2026-12-25_final.v2.pdf").replaceAll("\u200b", "")).toBe("scan_2026-12-25_final.v2.pdf");
  });

  it("a sentence is broken after a comma and not inside a word", () => {
    expect(pieces(byPhrase("掃描文件、證件、取字、掃碼，一按就開"))).toEqual(["掃描文件、", "證件、", "取字、", "掃碼，", "一按就開"]);
    // What is longer than a line surely holds may be broken anywhere, or its last character would stand alone.
    expect(byPhrase("電腦的檔案也能拖進網頁，直接傳到手機。")).toBe(`電腦的檔案也能拖進網頁，${keepWhole("直接傳到手機。")}`);
    expect(byPhrase("電腦的檔案也能拖進網頁，直接傳到手機。", 12)).toBe(["電腦的檔案也能拖進網頁，", "直接傳到手機。"].map(keepWhole).join(""));
    expect(byPhrase("按「其實一樣」，那一處就不算。", 12)).toBe(["按「其實一樣」，", "那一處就不算。"].map(keepWhole).join(""));
    // Larger type: less fits on the same line.
    const key = "金鑰只留在這支手機，內容直接送到服務商，不經過我們。";
    expect(pieces(byPhrase(key))).toEqual(["金鑰只留在這支手機，", "內容直接送到服務商，", "不經過我們。"]);
    expect(byPhrase(key, undefined, 1.3)).toBe(`金鑰只留在這支手機，內容直接送到服務商，${keepWhole("不經過我們。")}`);
    // Nothing to choose between, a break of its own, other languages: left alone.
    for (const text of ["存到相簿", "一共 3 頁。", "Free, open source, no ads", "1,234.50", ""]) expect(byPhrase(text)).toBe(text);
    expect(byPhrase("一句。\n兩句。").split("\n")).toHaveLength(2);
    // Nothing but the marks is added.
    const long = "寄信、填網頁要附文件時直接選，不用先匯出。其他 App 只拿得到你點的那一份。";
    expect(byPhrase(long, 12).replaceAll("\u2060", "").replaceAll("\u00a0", " ")).toBe(long);
  });
  it("doesn't end a line with the arrow between old and new", () => {
    expect(keepArrow("第七條 → 第六條")).toBe("第七條\u00a0→\u00a0第六條");
    expect(keepArrow(" ← ")).toBe("\u00a0←\u00a0");
    expect(keepArrow("a line without one")).toBe("a line without one");
  });

  it("a label grows no further than its longest word", () => {
    // 74 wide, as a tile on a narrow phone: "handwriting" would be broken before its last letters.
    expect(wordScale("Remove handwriting", 12.5, 74)).toBeLessThan(1.05);
    expect(wordScale("ID card", 12.5, 74)).toBeGreaterThan(1.9);
    for (const label of ["去除手寫", "轉 Word", ""]) expect(wordScale(label, 12.5, 74)).toBe(2);
    // Never smaller than usual.
    expect(wordScale("Handwritingrecognition", 12.5, 74)).toBe(1);
  });

  it("breaks a row of counts between two of them only", () => {
    const row = ["金額 1", "數字 13"].map(keepWhole).join(" · ");
    // Where a line may end: at a blank, or between two characters that nothing holds together.
    expect(row.split(/ /)).toEqual([keepWhole("金額 1"), "·", keepWhole("數字 13")]);
    expect(keepWhole("數字 13")).toBe("數\u2060字\u2060\u00a0\u20601\u20603");
  });

  it("put a question and what follows from it one below the other", () => {
    expect(bySentence("要永久刪除 41 份文件嗎？刪除後無法復原。")).toBe("要永久刪除 41 份文件嗎？\n刪除後無法復原。");
    expect(bySentence("Delete 41 documents for good? This cannot be undone.")).toBe("Delete 41 documents for good?\nThis cannot be undone.");
    // One sentence, a paragraph, a mark that belongs to a name or a number, lines that are already set.
    for (const text of ["文件會留在這台裝置，不會刪除任何東西。", "第一句。第二句。第三句。", "要刪除「在嗎？」嗎", "Version 1.2 is ready.", "一句。\n兩句。", ""]) expect(bySentence(text)).toBe(text);
  });
});
