import { compareDocuments, type Change } from "@freedomscan/core/compare";
import type { OcrPage } from "@freedomscan/core";
import { describe, expect, it } from "vitest";
import { cutOf, reportHtml, type ReportHead } from "../src/lib/differ-report.ts";
import { changeAt, countKinds, countMarked, inOrder, lyingOn, marksOn, mirrored, namesakes, numberingOf, pairOf, paperKey, plainChange, sentenceOf, startOf, toldOf, verdictOf, type Differ } from "../src/lib/differ.ts";

const LINE = 0.03;
/** A page of lines below each other; every line starts at 0.1 and a letter is 0.02 wide. */
const page = (n: number, ...lines: string[]): OcrPage => ({
  page: n,
  text: lines.join("\n"),
  lines: lines.map((text, i) => ({ text, box: [0.1, 0.1 + i * 0.05, Math.min(0.98, 0.1 + text.length * 0.02), 0.1 + i * 0.05 + LINE] as const, words: [] })) as never,
});
const differ = (a: OcrPage[], b: OcrPage[]): Differ => {
  const { beside, ...r } = compareDocuments(a, b, { exact: { a: true, b: true } });
  const silent = (p: OcrPage[]) => p.filter((x) => x.lines.length === 0).map((x) => x.page);
  return { ...r, beside: [...beside], pages: { a: a.length, b: b.length }, blank: { a: silent(a), b: silent(b) }, read: { a: false, b: false } };
};
const text = (c: Change) => sentenceOf(c).map((row) => row.map((p) => (p.role === "old" ? `[-${p.text}-]` : p.role === "new" ? `[+${p.text}+]` : p.text)).join(""));

const LEASE = ["房屋租賃契約書", "租金每月新台幣 25,000 元，於每月 5 日前給付。", "租賃期間自 2026 年 1 月 1 日起至 2026 年 12 月 31 日止。", "承租人應維持房屋清潔，不得擅自轉租。", "本契約一式兩份，由雙方各執一份為憑。"];
const RAISED = LEASE.map((l) => l.replace("25,000", "26,500").replace("12 月 31 日止", "11 月 30 日止"));

describe("which two papers", () => {
  it("reads the address of the screen", () => {
    expect(pairOf({})).toEqual([null, null]);
    expect(pairOf({ id: "01A" })).toEqual([{ id: "01A" }, null]);
    expect(pairOf({ id: "01A", version: "3" })).toEqual([{ id: "01A", version: 3 }, { id: "01A" }]);
    expect(pairOf({ id: "01A", one: "", two: "01B" })).toEqual([null, { id: "01B" }]);
    expect(pairOf({ one: "01A@2", two: "01A" })).toEqual([{ id: "01A", version: 2 }, { id: "01A" }]);
    expect(pairOf({ id: "01A", version: "x" })).toEqual([{ id: "01A" }, null]);
    expect(paperKey({ id: "01A", version: 2 })).toBe("01A@2");
  });
  it("puts the older one first", () => {
    const now = { ref: { id: "a" }, at: "2026-12-01T08:00:00Z" };
    const earlier = { ref: { id: "a", version: 2 }, at: "2026-12-20T08:00:00Z" };
    const other = { ref: { id: "b" }, at: "2026-11-01T08:00:00+08:00" };
    expect(inOrder(now, earlier)).toEqual([earlier, now]);
    expect(inOrder(now, other)).toEqual([other, now]);
    expect(inOrder(other, now)).toEqual([other, now]);
  });
  it("finds the paper that is probably meant", () => {
    const doc = { id: "1", title: "2026-12-01 房屋租賃契約書 王小明", type: "contract" };
    const all = [
      doc,
      { id: "2", title: "2025-12-01 房屋租賃契約書 王小明", type: "contract" },
      { id: "3", title: "房屋租賃契約（草稿）", type: "contract" },
      { id: "4", title: "超市收據", type: "receipt" },
      { id: "5", title: "租賃車收據", type: "receipt" },
    ];
    expect(namesakes(doc, all).map((d) => d.id)).toEqual(["2", "3"]);
    // Every second document is called like this.
    expect(namesakes({ id: "1", title: "2026-12-01 文件", type: "other" }, [{ id: "2", title: "2026-12-02 文件", type: "other" }])).toEqual([]);
  });
});

describe("what is said about the result", () => {
  it("counts what matters most first", () => {
    const r = differ([page(1, ...LEASE)], [page(1, ...RAISED)]);
    const told = toldOf(r.changes);
    expect(verdictOf(r, told)).toBe("differs");
    expect(countKinds(told.sure)).toEqual([{ of: "amount", count: 1 }, { of: "date", count: 1 }]);
    expect(told.sure.map(plainChange)[0]).toBe("25,000 元 → 26,500 元");
  });
  it("says so when nothing differs, or when the two have nothing in common", () => {
    const same = differ([page(1, ...LEASE)], [page(1, ...LEASE)]);
    expect(verdictOf(same, toldOf(same.changes))).toBe("same");
    const strangers = differ([page(1, ...LEASE)], [page(1, "Chocolate cake", "Beat four eggs with the sugar", "Bake for forty minutes at 180 degrees")]);
    expect(verdictOf(strangers, toldOf(strangers.changes))).toBe("strangers");
    const empty = differ([page(1, ...LEASE)], [page(1)]);
    expect(verdictOf(empty, toldOf(empty.changes))).toBe("noText");
    expect(empty.blank).toEqual({ a: [], b: [1] });
  });
  it("asks for less in common where a paper has only a few words: two receipts differ in all their prices", () => {
    const r = differ([page(1, ...LEASE)], [page(1, ...RAISED)]);
    const told = toldOf(r.changes);
    const verdict = (alike: number, a: number, b: number) => verdictOf({ ...r, alike, words: { a, b } }, told);
    expect([verdict(0.15, 12, 200), verdict(0.15, 60, 200), verdict(0.05, 12, 200)]).toEqual(["differs", "strangers", "strangers"]);
    // Two empty lists of differences are the same paper, however the share of common words was counted.
    expect(verdictOf({ ...r, alike: 0, changes: [] }, toldOf([]))).toBe("same");
  });
  it("lets somebody strike a difference that is none, also where the reader was sure of itself", () => {
    const r = differ([page(1, ...LEASE)], [page(1, ...RAISED)]);
    expect(r.changes.every((c) => !c.doubt)).toBe(true);
    const [first] = r.changes;
    const said = toldOf(r.changes, new Map([[first!.id, "same"]]));
    expect(said.sure.map((c) => c.id)).toEqual(r.changes.slice(1).map((c) => c.id));
  });
  it("leaves the last word about what may be misread to the user", () => {
    const r = differ([page(1, ...LEASE)], [page(1, ...RAISED)]);
    const [first, second] = r.changes;
    const doubtful: Differ = { ...r, changes: [{ ...first!, doubt: true }, { ...second!, doubt: true }] };
    const open = toldOf(doubtful.changes);
    expect([open.sure.length, open.doubt.length, verdictOf(doubtful, open)]).toEqual([0, 2, "maybe"]);
    const said = toldOf(doubtful.changes, new Map([[first!.id, "same"], [second!.id, "other"]]));
    expect([said.sure, said.doubt]).toEqual([[doubtful.changes[1]], []]);
    const none = toldOf(doubtful.changes, new Map([[first!.id, "same"], [second!.id, "same"]]));
    expect(verdictOf(doubtful, none)).toBe("same");
  });
});

describe("numbers of clauses", () => {
  const all = ["第一條　房屋供承租人居住使用。", "第二條　承租人得提前一個月終止租約。", "第三條　水電費由承租人負擔。", "第四條　修繕由出租人負責。"];
  const less = [all[0]!, "第二條　水電費由承租人負擔。", "第三條　修繕由出租人負責。"];
  it("are no difference of their own when a clause was taken out", () => {
    const r = differ([page(1, ...all)], [page(1, ...less)]);
    const told = toldOf(r.changes);
    expect(told.sure.map(plainChange)).toEqual(["− 第二條　承租人得提前一個月終止租約"]);
    expect(countKinds(told.sure)).toEqual([{ of: "text", count: 1 }]);
    expect(told.numbering.map(numberingOf)).toEqual([
      { old: "第三條", now: "第二條", text: "水電費由承租人負擔。" },
      { old: "第四條", now: "第三條", text: "修繕由出租人負責。" },
    ]);
  });
  it("say nothing against two papers that say the same", () => {
    const r = differ([page(1, "1. Rent is due monthly.", "2. Keys stay with the tenant.")], [page(1, "1. Rent is due monthly.", "3. Keys stay with the tenant.")]);
    const told = toldOf(r.changes);
    expect([verdictOf(r, told), told.numbering.map(numberingOf)]).toEqual(["same", [{ old: "2.", now: "3.", text: "Keys stay with the…" }]]);
  });
});

describe("the sentence around a change", () => {
  it("shows what was there and what is there now", () => {
    const { changes } = differ([page(1, ...LEASE)], [page(1, ...RAISED)]);
    expect(text(changes[0]!)).toEqual(["租金每月新台幣 [-25,000 元-] → [+26,500 元+]，於每月 5 日前給付。"]);
  });
  it("sets Latin words apart and leaves Chinese ones together", () => {
    const side = (words: string, before = "", after = "") => ({ text: words, before, after, places: [] });
    const c = (a: string, b: string, before: string, after: string): Change => ({ id: "1", kind: !a ? "added" : !b ? "removed" : "changed", of: "text", a: side(a, before, after), b: side(b, before, after), doubt: false });
    expect(text(c("weekly", "monthly", "paid ", " in advance"))).toEqual(["paid [-weekly-] → [+monthly+] in advance"]);
    expect(text(c("weekly", "", "paid ", "in advance"))).toEqual(["paid [-weekly-] in advance"]);
    // Which one is old shows without colours, also where the line is read from the right.
    expect(text(c("二", "三", "第", "條"))).toEqual(["第[-二-] → [+三+]條"]);
    expect(text(c("شهري", "سنوي", "يدفع ", " مقدما"))).toEqual(["يدفع [-شهري-] ← [+سنوي+] مقدما"]);
    expect(text(c("", "不得", "承租人", "轉租。"))).toEqual(["承租人[+不得+]轉租。"]);
    expect(text(c("", "today", "now", "."))).toEqual(["now [+today+]."]);
  });
  it("keeps the cells of a table apart: 3 and 4,500 are not 34,500", () => {
    const cell = (a: string, b: string, before: string, after: string): Change => ({ id: "1", kind: "changed", of: "text", a: { text: a, before, after, places: [] }, b: { text: b, before, after, places: [] }, doubt: false });
    expect(text(cell("2", "3", "書桌　", "　4,500"))).toEqual(["書桌　[-2-] → [+3+]　4,500"]);
    // However much stands around it, and none where the line begins or ends.
    expect(text(cell("2", "3", "　\n書桌 　 ", " 　4,500 元  整　"))).toEqual(["書桌　[-2-] → [+3+]　4,500 元 整"]);
    expect(numberingOf(cell("2", "3", "", "．書桌　4,500　")).text).toBe("書桌　4,500");
  });
  it("gives paragraphs a row of their own", () => {
    const long = "這是一段很長的文字，".repeat(8);
    const c: Change = { id: "1", kind: "changed", of: "text", a: { text: long, before: "前", after: "後", places: [] }, b: { text: `${long}而且更長`, before: "前", after: "後", places: [] }, doubt: false };
    expect(sentenceOf(c).map((r) => r.map((p) => p.role))).toEqual([["old"], ["new"]]);
    expect(sentenceOf({ ...c, kind: "moved" })).toEqual([[{ text: `${long}而且更長`, role: "around" }]]);
  });
});

describe("the pages", () => {
  const added = [LEASE[0]!, "第一條之一：押金為兩個月租金。", ...LEASE.slice(1)];
  const r = differ([page(1, ...LEASE)], [page(1, ...added)]);

  it("shows where something is missing", () => {
    const [c] = r.changes;
    expect(c).toMatchObject({ kind: "added" });
    const [old] = marksOn(r.changes, "a", 1);
    const [now] = marksOn(r.changes, "b", 1);
    expect([old?.empty, now?.empty]).toEqual([true, false]);
    expect(marksOn(r.changes, "b", 2)).toEqual([]);
    expect(changeAt([now!], (now!.box[0] + now!.box[2]) / 2, (now!.box[1] + now!.box[3]) / 2, 0.7)?.id).toBe(c!.id);
    expect(changeAt([now!], 0.9, 0.9, 0.7)).toBeNull();
  });
  it("counts a difference on two lines once, and the number of a clause not at all", () => {
    const [c] = r.changes;
    const box: [number, number, number, number] = [0.1, 0.1, 0.5, 0.13];
    const two = { ...c!, b: { ...c!.b, places: [{ page: 1, box }, { page: 1, box }] } };
    const number = { ...c!, id: "n", numbering: true };
    expect(countMarked(marksOn([two, number], "b", 1))).toBe(1);
    expect(marksOn([two, number], "b", 1)).toHaveLength(3);
  });
  it("lays the other page over it and back", () => {
    const over: Differ = { ...r, over: [{ a: 1, b: 2, x: [1.1, -0.04], y: [0.9, 0.02] }], beside: [[1, 2], [2, 3]] };
    const b = lyingOn(over, "b", 2)!;
    expect(b).toEqual({ page: 1, left: -0.04, top: 0.02, width: 1.1, height: 0.9 });
    // A point of the first page, seen on the second and from there back on the first.
    const a = lyingOn(over, "a", 1)!;
    const [x, y] = [b.left + 0.3 * b.width, b.top + 0.7 * b.height];
    expect(a.page).toBe(2);
    expect([a.left + x * a.width, a.top + y * a.height].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.3, 0.7]);
    expect(lyingOn(over, "a", 2)).toEqual({ page: 3, left: 0, top: 0, width: 1, height: 1 });
    expect(lyingOn(over, "a", 9)).toBeNull();
  });
  it("can be looked at from the other side", () => {
    const back = mirrored({ ...r, read: { a: true, b: false } });
    expect(back.read).toEqual({ a: false, b: true });
    expect(back.changes[0]).toMatchObject({ kind: "removed", a: r.changes[0]!.b, b: r.changes[0]!.a });
    expect(mirrored(back).changes).toEqual(r.changes);
    const over: Differ = { ...r, over: [{ a: 1, b: 2, x: [1.1, -0.04], y: [0.9, 0.02] }] };
    expect(lyingOn(mirrored(over), "a", 2)).toEqual({ page: 1, left: expect.closeTo(-0.04, 9), top: expect.closeTo(0.02, 9), width: expect.closeTo(1.1, 9), height: expect.closeTo(0.9, 9) });
  });
});

describe("the result on paper", () => {
  it("cuts a readable piece out of the page and knows where the words are on it", () => {
    const { box, marks } = cutOf([[0.4, 0.5, 0.5, 0.52]], Math.SQRT1_2);
    expect(box[0]).toBeLessThan(0.4);
    expect(box[2]).toBeGreaterThan(0.5);
    // From the margin on, like the piece of the other paper beside it.
    expect(box[0]).toBeCloseTo(0.04, 6);
    expect(cutOf([[0.6, 0.5, 0.7, 0.52]], Math.SQRT1_2, "right").box[2]).toBeCloseTo(0.96, 6);
    const nothing = { text: "", before: "", after: "", places: [] };
    expect(startOf({ a: { ...nothing, text: "25,000", before: "租金每月新台幣 ", after: " 元" }, b: nothing }, "a")).toBe("left");
    const rent = { ...nothing, text: "25,000", before: "الإيجار الشهري ", after: " درهم" };
    expect([startOf({ a: rent, b: nothing }, "a"), startOf({ a: rent, b: nothing }, "b")]).toEqual(["right", "right"]);
    const [m] = marks;
    expect(box[0] + m![0] * (box[2] - box[0])).toBeCloseTo(0.4, 6);
    expect(box[1] + m![3] * (box[3] - box[1])).toBeCloseTo(0.52, 6);
  });
  it("prints what the papers say, not what they could make a browser do", () => {
    const head: ReportHead = { lang: "zh-Hant", title: "比對結果", papers: { a: { label: "原來的", title: "A <b>&", when: "昨天" }, b: { label: "新的", title: "B", when: "今天" } }, verdict: "有 1 處不同", kinds: "", foot: ["完"] };
    const html = reportHtml(head, [{ rows: [{ title: "文字改了", page: "第 1 頁", text: [[{ text: "<script>x</script>", role: "new" }]], cuts: { a: { src: "data:x", marks: [[0, 0, 0.5, 1]] } } }] }, { title: "空的", rows: [] }]);
    expect(html).not.toContain("<script>");
    expect(html).toContain("<ins>&lt;script&gt;x&lt;/script&gt;</ins>");
    expect(html).toContain("A &lt;b&gt;&amp;");
    expect(html).toContain("left:0.00%;top:0.00%;width:50.00%;height:100.00%");
    expect(html).not.toContain("空的");
  });
});
