import { proofread, type TextEdit } from "@freedomscan/core";
import type { DocBlock, DocPage, TextLine } from "@freedomscan/ocr";
import { describe, expect, it } from "vitest";
import type { PageOcr } from "../src/lib/library/pages.ts";
import { blocksToDocx } from "../src/lib/office/blocks-docx.ts";
import { crc32 } from "../src/lib/office/zip.ts";
import { lineEdit, lineNow, replaceValue, toggled, wanted, withChange, type Change } from "../src/lib/words/changes.ts";
import { withLayout } from "../src/lib/words/layout.ts";
import { alignOf, layoutText, lineAt, placesOf, planWords, printedLines, rewritten, spotsOf, type LineDone } from "../src/lib/words/plan.ts";
import { findPrivate } from "../src/lib/words/private.ts";
import { accepted, addKnown, excerpts, nextOpen, placeKey, plausible, readKnown } from "../src/lib/words/proof.ts";
import { LOOKS, styledHtml } from "../src/lib/words/sheet-html.ts";
import { columnShares, styledBlocks, styledFromPages } from "../src/lib/words/styled.ts";
import { valuesOf } from "../src/lib/words/values.ts";

const W = 1000, H = 1400;

function line(text: string, x: number, y: number, size = 30, vertical = false): TextLine {
  const n = Array.from(text).length;
  const w = Array.from(text).reduce((s, ch) => s + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? size : size / 2), 0);
  return { text, quad: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + size }, { x, y: y + size }], bounds: [x, y, x + w, y + size], confidence: 1, vertical, spans: Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]).flat(), scores: Array(n).fill(1) };
}
const paragraph = (text: string, lines: number[], all: TextLine[]): DocBlock => ({
  id: `b${lines[0]}`, type: "text", role: "paragraph", text, lines, confidence: 1, align: "left", style: { size: 24, bold: false, family: "serif" }, indent: { left: 0, right: 0, first: 0 }, lineHeight: 40, place: { band: 0, column: 0, columns: 1 },
  box: [Math.min(...lines.map((i) => all[i]!.bounds[0])), all[lines[0]!]!.bounds[1], Math.max(...lines.map((i) => all[i]!.bounds[2])), all[lines[lines.length - 1]!]!.bounds[3]],
});
const page = (lines: TextLine[], blocks: DocBlock[]): DocPage => ({ page: 1, width: W, height: H, rotation: 0, vertical: false, blocks, lines, languages: ["zh-Hant"], confidence: 1 });
const edit = (text: string, before: string, after: string, id = before): TextEdit => {
  const start = text.indexOf(before);
  return { id, page: 1, start, end: start + before.length, before, after, source: "rules", confidence: 1 };
};
const read = (layout: DocPage): PageOcr => ({ from: "ocr", text: layoutText(layout), words: [], layout });

describe("which printed line an edit means", () => {
  const lines = [line("本合約自2026年1月1日起生效，雙方應於", 100, 200), line("期滿前三十日內通知對方。", 100, 240)];
  const p = page(lines, [paragraph("本合約自2026年1月1日起生效，雙方應於期滿前三十日內通知對方。", [0, 1], lines)]);
  const text = layoutText(p);

  it("finds the letters in the second line of a paragraph", () => {
    const { jobs, skipped } = planWords(p, [edit(text, "三十日", "六十日")]);
    expect(skipped).toEqual([]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ line: 1, edits: [{ from: 3, to: 6, after: "六十日" }], align: "left" });
  });

  it("shares a text that was wrapped between its two lines", () => {
    const { jobs } = planWords(p, [edit(text, "應於期滿", "應在期滿")]);
    expect(jobs.map((j) => [j.line, j.edits[0]!.after])).toEqual([[0, "應在"], [1, "期滿"]]);
  });

  it("leaves out what is written vertically or not there", () => {
    const v = [line("本合約自2026年", 100, 200, 30, true)];
    const vp = page(v, [paragraph("本合約自2026年", [0], v)]);
    expect(planWords(vp, [edit("本合約自2026年", "2026", "2027")]).skipped).toEqual(["2026"]);
    expect(planWords(p, [{ ...edit(text, "2026", "2027"), before: "2025" }]).skipped).toEqual(["2026"]);
  });

  it("keeps two edits of one line apart and in order", () => {
    const { jobs } = planWords(p, [edit(text, "生效", "終止"), edit(text, "2026", "2027")]);
    expect(jobs[0]!.edits.map((e) => e.after)).toEqual(["2027", "終止"]);
  });

  it("changes text, lines and words of what was read", () => {
    const e = edit(text, "2026年1月1日", "2027年11月5日");
    const old = lines[0]!;
    const done: LineDone = { line: 0, text: old.text.replace(e.before, e.after!), quad: [[0.1, 0.14], [0.8, 0.14], [0.8, 0.16], [0.1, 0.16]], spans: Array.from({ length: 21 }, (_, i) => [i / 21, (i + 1) / 21]).flat() };
    const next = rewritten(read(p), [e], [done])!;
    expect(next.text).toBe(text.replace(e.before, e.after!));
    expect(next.layout!.lines[0]!.text).toContain("2027年11月5日");
    expect(next.layout!.lines[1]).toBe(lines[1]);
    expect(next.words.map((w) => w.text).join("")).toContain("2027年11月5日");
  });
});

describe("where a line is held", () => {
  it("amounts at the right, titles in the middle, text at the left", () => {
    const amounts = ["1,200.00", "350.00", "12,000.00"].map((s, i) => line(s, 900 - s.length * 15, 300 + 60 * i));
    const title = line("租賃合約", 440, 60);
    const body = ["甲方同意將房屋出租予乙方使用，租期一年", "自民國一一五年一月一日起至同年底止"].map((s, i) => line(s, 100, 600 + 50 * i));
    const all = [title, ...amounts, ...body];
    const p = page(all, []);
    expect(alignOf(p, amounts[1]!)).toBe("right");
    expect(alignOf(p, title)).toBe("center");
    expect(alignOf(p, body[1]!)).toBe("left");
  });
  it("a justified paragraph with an indent stays at the left", () => {
    const a = line("一二三四五六七八九十一二三四五六七八九十", 160, 200), b = line("一二三四五六七八九十一二三四五六七八九十一二", 100, 240), c = line("一二三四五六七八九十一二三四五六七八九十一二", 100, 280);
    expect(alignOf(page([a, b, c], []), a)).toBe("left");
  });
  it("amounts with as many figures as their neighbours still are a column", () => {
    const amounts = ["285.00", "429.00", "374.00", "1,088.00"].map((s, i) => line(s, 900 - s.length * 15, 300 + 60 * i));
    expect(amounts.map((l) => alignOf(page(amounts, []), l))).toEqual(["right", "right", "right", "right"]);
    // Dates under each other are none.
    const dates = ["2026-03-01", "2026-03-14", "2026-03-28"].map((s, i) => line(s, 100, 300 + 60 * i));
    expect(alignOf(page(dates, []), dates[1]!)).toBe("left");
  });
});

describe("how far a line may grow", () => {
  const job = (p: DocPage, before: string, after: string) => planWords(p, [edit(layoutText(p), before, after)]).jobs[0]!;
  it("up to its neighbour, and into the margin only when nothing else helps", () => {
    const lines = [line("甲方同意將房屋出租予乙方使用，租期一年", 100, 200), line("姓名：王小明", 100, 300), line("日期：", 600, 300)];
    const p = page(lines, lines.map((l, i) => paragraph(l.text, [i], lines)));
    const { room, edge } = job(p, "王小明", "歐陽大明");
    expect(room[1]).toBeCloseTo((600 - 15) / W, 3);
    expect(edge).toEqual([expect.closeTo(0.015, 3), room[1]]);
    // Where all lines are short, the right margin may become as narrow as the left one.
    expect(job(p, "租期一年", "租期兩年").room).toEqual([expect.closeTo((100 - 9) / W, 3), expect.closeTo(0.9, 3)]);
  });
  it("stops at a printed border, not at an edge that was only thought of", () => {
    const lines = [line("列印紙", 120, 310), line("120.00", 500, 310)];
    const cell = (column: number, printed: boolean) => ({ row: 0, column, rowSpan: 1, columnSpan: 1, text: lines[column]!.text, lines: [column], box: [100 + 200 * column, 300, 300 + 200 * column, 350], align: "left", valign: "middle", borders: { top: printed, right: printed, bottom: printed, left: printed }, confidence: 1 });
    const table = (printed: boolean) => page(lines, [{ id: "t", type: "table", box: [100, 300, 700, 350], rows: 1, columns: 2, cells: [cell(0, printed), cell(1, printed)], rowEdges: [300, 350], columnEdges: [100, 300, 500], headerRows: 0, ruling: printed ? "full" : "none", confidence: 1 } as unknown as DocBlock]);
    expect(job(table(true), "列印紙", "列印紙 A4").room[1]).toBeCloseTo((300 - 6) / W, 3);
    expect(job(table(false), "列印紙", "列印紙 A4").room[1]).toBeCloseTo((500 - 15) / W, 3);
  });
  it("a stamp over it keeps its letters where they are, and the reader knows their size", () => {
    const lines = [{ ...line("金額 1,200.00", 100, 200), style: { size: 28, bold: false, family: "serif" } } as TextLine];
    const stamp = { id: "s", type: "stamp", box: [180, 150, 320, 290], text: "", lines: [], confidence: 1 } as unknown as DocBlock;
    expect(job(page(lines, [paragraph(lines[0]!.text, [0], lines), stamp]), "1,200.00", "1,350.00")).toMatchObject({ align: "left", still: true, size: 28 / H });
    expect(job(page(lines, [paragraph(lines[0]!.text, [0], lines)]), "1,200.00", "1,350.00").still).toBeUndefined();
  });
});

describe("words of a PDF", () => {
  const word = (text: string, x: number, y: number, w: number, h = 24) => ({ text, box: [x / W, y / H, (x + w) / W, (y + h) / H] as [number, number, number, number] });
  const ocr: PageOcr = {
    from: "pdf",
    text: "",
    words: [word("Terms", 100, 60, 130, 40), word("The", 100, 200, 50), word("rent", 160, 200, 60), word("is", 230, 200, 24), word("due", 264, 200, 50), word("on", 324, 200, 600), word("the", 100, 232, 48), word("first.", 158, 232, 70), word("Rent", 100, 320, 60), word("1,200.00", 700, 320, 110)],
  };
  const { layout, text: whole } = withLayout(ocr, { width: W, height: H });
  it("become lines and paragraphs", () => {
    expect(layout!.lines.map((l) => l.text)).toEqual(["Terms", "The rent is due on", "the first.", "Rent", "1,200.00"]);
    expect(layout!.blocks.map((b) => (b.type === "text" ? [b.role, b.text] : []))).toEqual([["title", "Terms"], ["paragraph", "The rent is due on the first."], ["paragraph", "Rent"], ["paragraph", "1,200.00"]]);
  });
  it("can be changed like a scan", () => {
    const text = layoutText(layout!);
    expect(whole).toBe(text);
    const { jobs } = planWords(layout!, [edit(text, "first", "second"), edit(text, "1,200.00", "1,350.00")]);
    expect(jobs.map((j) => [j.text, j.edits[0]!.from, j.edits[0]!.to])).toEqual([["the first.", 4, 9], ["1,200.00", 0, 8]]);
    expect(jobs[0]!.spans).toHaveLength(20);
  });
});

describe("places on the page", () => {
  const lines = [line("承租人：王小明，租期自2026年1月1日起，至", 100, 200), line("2026年12月31日止。", 100, 240)];
  const p = page(lines, [paragraph("承租人：王小明，租期自2026年1月1日起，至2026年12月31日止。", [0, 1], lines)]);
  const text = layoutText(p);
  const at = (s: string) => ({ id: s, start: text.indexOf(s), end: text.indexOf(s) + s.length });

  it("marks words in their line, and both lines of words over a break", () => {
    const [name] = spotsOf(p, [at("王小明")]);
    expect(name!.box[0]).toBeGreaterThan(0.1);
    expect(name!.box[1]).toBeCloseTo(200 / H, 3);
    expect(spotsOf(p, [at("至2026年12月31日")]).map((s) => Math.round(s.box[1] * H))).toEqual([200, 240]);
  });
  it("finds the line under a finger, and nothing beside the text", () => {
    expect(lineAt(p, 0.15, 255 / H)?.text).toBe("2026年12月31日止。");
    expect(lineAt(p, 0.15, 0.9)).toBeNull();
  });
  it("tells where new words stand", () => {
    const { jobs } = planWords(p, [edit(text, "王小明", "歐陽大明")]);
    const next = lines[0]!.text.replace("王小明", "歐陽大明");
    const n = Array.from(next).length;
    const quad: LineDone["quad"] = [[0.1, 0.14], [0.9, 0.14], [0.9, 0.16], [0.1, 0.16]];
    const [place] = placesOf(jobs, [{ line: 0, text: next, quad, spans: Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]).flat() }]);
    expect(place!.box[0]).toBeCloseTo(0.1 + (0.8 * 4) / n, 3);
    expect(place!.box[2]).toBeCloseTo(0.1 + (0.8 * 8) / n, 3);
  });
});

describe("values that can be changed everywhere", () => {
  const text = "租賃契約書\n出租人（房東）：陳大文　電話：0912-345-678\n承租人：王小明\n由示範不動產有限公司管理，匯入樣本銀行帳戶。\n租賃期間自民國115年10月1日起。\n租金每月新台幣25,000元（貳萬伍仟元整）。\n王小明應於每月五日前繳納。\nTenant: Wang Xiaoming of Example Trading Co., Ltd.";
  const pages = [{ page: 1, text, lines: [] }];
  const groups = valuesOf(pages, [{ key: "landlord", value: "陳大文" }], { locale: "zh-Hant", region: "intl-us" });
  const of = (kind: string) => groups.find((g) => g.kind === kind)?.values.map((v) => `${v.text}×${v.found.length}`);

  it("finds names, companies, dates, amounts and numbers", () => {
    expect(of("name")).toEqual(["王小明×2", "陳大文×1", "Wang Xiaoming×1"]);
    expect(of("company")).toEqual(["示範不動產有限公司×1", "樣本銀行×1", "Example Trading Co., Ltd.×1"]);
    expect(of("date")).toEqual(["民國115年10月1日×1"]);
    expect(of("amount")).toEqual(["25,000元×2"]);
    expect(of("phone")).toEqual(["0912-345-678×1"]);
  });
  it("writes a new amount at every place the way it stands there", () => {
    const rent = groups.find((g) => g.kind === "amount")!.values[0]!;
    expect(replaceValue(rent, "26000", pages).map((e) => e.after)).toEqual(["26,000元", "貳萬陸仟元整"]);
    expect(replaceValue(rent, "26000", pages, rent.found[1])).toHaveLength(1);
  });
  it("collects changes; the last word about a place counts", () => {
    const name = groups.find((g) => g.kind === "name")!.values[0]!;
    let list: Change[] = withChange([], { id: "name", kind: "name", from: "王小明", to: "李四", edits: replaceValue(name, "李四", pages) });
    expect(wanted(list)).toHaveLength(2);
    const start = text.indexOf("承租人：王小明");
    const own = { start, end: start + 7, text: "承租人：王小明" };
    expect(lineNow(list, 1, own)).toBe("承租人：李四");
    list = withChange(list, { id: "line", kind: "line", from: "", to: "", edits: [lineEdit(1, own, "承租人：張三")!] });
    expect(wanted(list).map((e) => [e.before, e.after])).toEqual([["王小明", "張三"], ["王小明", "李四"]]);
    list = toggled(list, "name", list[0]!.edits[0]!.id);
    expect(wanted(list).map((e) => e.after)).toEqual(["張三"]);
  });
  it("changes only what differs in a line, whole words of it", () => {
    const l = (t: string) => ({ start: 10, text: t });
    expect(lineEdit(1, l("Total due 1,250.00 EUR"), "Total due 1,350.00 EUR")).toMatchObject({ start: 20, before: "1,250.00", after: "1,350.00" });
    expect(lineEdit(1, l("租期一年"), "租期共一年")).toMatchObject({ before: "期", after: "期共" });
    expect(lineEdit(1, l("租期一年"), "租期一年")).toBeNull();
    expect(lineEdit(1, l("租期一年"), "")).toMatchObject({ before: "租期一年", after: "" });
  });
});

describe("proofreading decisions", () => {
  it("remembers words, goes to the next open place and cuts the text around it", () => {
    expect(readKnown(addKnown(addKnown("", "臺鐵"), "臺鐵"))).toEqual(["臺鐵"]);
    const text = `${"前文很長。".repeat(60)}這裡有錯字。${"後文也很長。".repeat(60)}`;
    const e = { ...edit(text, "錯字", "對字"), kind: "wrong_char" as const, severity: "error" as const, reason: "" };
    const [x] = excerpts([{ page: 1, text }], [e]);
    expect(x!.cut).toEqual([true, true]);
    expect(x!.end - x!.start).toBeLessThan(180);
    expect(nextOpen([e], new Map([[placeKey(e), { after: null }]]), 0)).toBe(-1);
    expect(accepted([e], new Map([[placeKey(e), { after: "對字" }]]))).toHaveLength(1);
    expect(accepted([e], new Map([[placeKey(e), { after: null }]]))).toEqual([]);
  });

  it("does not ask about marks that were only read wrongly", () => {
    const text = 'Contract\n)\nthe “Services") of Party B\nthe “Goods of Party A\n( see 3\nas agreed (see page 3 of the annex';
    const bracket = (before: string, from = 0) => ({ ...edit(text, before, ""), start: text.indexOf(before, from), end: text.indexOf(before, from) + 1, kind: "bracket" as const, severity: "warning" as const, reason: "" });
    const [alone, quote, open, edge, round] = [bracket(")"), bracket("“"), bracket("“", text.indexOf("Goods") - 1), bracket("("), bracket("(", text.indexOf("agreed"))];
    expect(plausible([alone, quote, open, edge, round], [{ page: 1, text }])).toEqual([open, round]);
    // Typed text is what somebody wrote.
    expect(plausible([alone, edge], [{ page: 1, text, ocr: { from: "pdf" } }])).toEqual([alone, edge]);
  });
  it("trusts neither the width of a sign nor an amount cut by a ruled line", () => {
    const found = (text: string, from: "ocr" | "pdf") => plausible(proofread([{ page: 1, text }], { locale: "zh-Hant" }).edits, [{ page: 1, text, ocr: { from } }]).map((e) => e.kind);
    const party = "甲方 (委托方）：樣本測試有限公司，以下簡稱甲方。";
    expect([found(party, "ocr"), found(party, "pdf")]).toEqual([[], ["bracket"]]);
    expect(found("價稅合計（大寫）玖萬玖仟玖佰肆拾元捌角整 （小寫）¥9994\t\t0.80", "ocr")).toEqual([]);
    expect(found("價稅合計（大寫）玖萬玖仟玖佰肆拾元捌角整 （小寫）¥99930.80", "ocr")).toEqual(["amount"]);
    // A name that was read with one letter wrong is written right on the paper.
    const names = (a: string, b: string) => plausible([{ ...edit(`${a} and ${b}`, b, ""), after: null, options: [a], kind: "inconsistent", severity: "warning", reason: "" }], [{ page: 1, text: `${a} and ${b}` }]).length;
    expect([names("Spccimen Testing Co", "Specimen Testing Co"), names("Anna Schmidt", "Anna Schmitt")]).toEqual([0, 1]);
  });
});

describe("a text set anew", () => {
  const all = [line("會議紀錄", 400, 80, 50), line("時間：10月8日", 100, 200), line("地點：三樓", 100, 240), line("第一條 服務內容", 100, 300), line("本次會議討論第三季的預算，並決定網站改版。", 100, 340), line("簽字：王小明", 100, 500, 60)];
  const role = (i: number, r: "title" | "heading" | "paragraph") => ({ ...paragraph(all[i]!.text, [i], all), role: r }) as DocBlock;
  const doc = styledFromPages([page(all, [role(0, "title"), role(1, "paragraph"), role(2, "paragraph"), role(3, "paragraph"), role(4, "paragraph"), role(5, "heading")])], "檔名");

  it("knows titles, label lines and articles, and takes large handwriting for no heading", () => {
    expect(doc.title).toBe("會議紀錄");
    expect(doc.blocks.map((b) => b.type)).toEqual(["fields", "heading", "paragraph", "paragraph"]);
  });
  it("prints in every look without leaving its paper or letting markup through", () => {
    for (const look of LOOKS) {
      const html = styledHtml({ ...doc, title: "<script>x</script>" }, { look, size: "normal", lang: "zh-Hant", paper: "a4" });
      expect(html).toContain("@page{size:A4");
      expect(html).not.toContain("<script>");
      expect(html).not.toMatch(/https?:/);
    }
  });
  it("becomes a Word file whose parts can be read", () => {
    const file = blocksToDocx(styledBlocks(doc), { title: doc.title, lang: "zh-Hant" });
    const names = new TextDecoder("latin1").decode(file);
    expect(names.startsWith("PK")).toBe(true);
    for (const part of ["[Content_Types].xml", "word/document.xml", "word/styles.xml"]) expect(names).toContain(part);
    expect(new TextDecoder().decode(file)).toContain("會議紀錄");
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("shares the width of a table by what stands in it", () => {
    const s = columnShares([["項目", "說明"], ["A", "很長的一段說明文字放在這裡"]], 2);
    expect(s[1]).toBeGreaterThan(s[0]!);
    expect(s[0]! + s[1]!).toBeCloseTo(1);
  });
});

describe("lines that can be tapped", () => {
  const lines = [line("租賃契約書", 400, 100), line("直排", 50, 100, 30, true), line("租金每月", 100, 200)];
  const p = page(lines, [paragraph("租賃契約書", [0], lines), paragraph("租金每月", [2], lines)]);

  it("are the printed ones, with their corners as fractions", () => {
    const all = printedLines(p);
    expect(all.map((l) => [l.line, l.text])).toEqual([[0, "租賃契約書"], [2, "租金每月"]]);
    expect(all[0]!.quad[0]).toEqual([0.4, 100 / H]);
    expect(layoutText(p).slice(all[1]!.start, all[1]!.end)).toBe("租金每月");
  });

  it("are none while the page lies on its side", () => {
    expect(printedLines({ ...p, rotation: 90 })).toEqual([]);
  });
});

describe("names in contracts", () => {
  const names = (text: string) => valuesOf([{ page: 1, text, lines: text.split("\n").map((t) => ({ text: t, box: [0, 0, 1, 1], words: [] })) } as never], [], { region: "intl-us", locale: "zh-Hant" }).find((g) => g.kind === "name")?.values.map((v) => v.text) ?? [];
  it("takes the person behind a label, not the next label", () => {
    expect(names("出租人：王小明\n承租人：李大華 電話：0912-345-678")).toEqual(["王小明", "李大華"]);
    expect(names("甲方代表簽名：\n日期：2026年12月1日")).toEqual([]);
    expect(names("乙方（簽章）：　　日期　2026-12-01")).toEqual([]);
  });
});

describe("personal data on the pages", () => {
  const pageOf = (key: string, n: number, rows: string[]) => {
    const lines = rows.map((r, i) => line(r, 100, 100 + 60 * i));
    const layout = { ...page(lines, rows.map((r, i) => paragraph(r, [i], lines))), page: n };
    const text = layoutText(layout);
    return { key, ocr: read(layout), core: { page: n, text, lines: lines.map((l) => ({ text: l.text, box: [l.bounds[0] / W, l.bounds[1] / H, l.bounds[2] / W, l.bounds[3] / H] as [number, number, number, number], words: [] })) } };
  };
  const pages = [pageOf("a", 1, ["承租人：王小明", "電話：0912-345-678"]), pageOf("b", 2, ["身分證字號：A123456789", "Email: ming@example.com", "租金每月 25,000 元"])];

  it("is found on every page, sorted by how delicate it is", () => {
    const groups = findPrivate(pages, [], { region: "intl-us" });
    expect(groups.map((g) => [g.kind, g.texts, g.spots.map((s) => s.page)])).toEqual([
      ["tw_national_id", ["A123456789"], ["b"]],
      ["name", ["王小明"], ["a"]],
      ["phone", ["0912-345-678"], ["a"]],
      ["email", ["ming@example.com"], ["b"]],
    ]);
  });

  it("covers a birth date, an address over two lines and the people known from the fields", () => {
    const card = [pageOf("a", 1, ["姓名　王小明", "出生日期：1990年5月17日", "地址：臺北市信義區範例路 123 號", "4 樓之 2", "緊急聯絡　陳語彤"])];
    const groups = findPrivate(card, [{ key: "holder", value: "陳語彤" }, { key: "company", value: "範例股份有限公司" }], { region: "intl-us" });
    expect(groups.map((g) => [g.kind, g.texts])).toEqual([
      ["birth_date", ["1990年5月17日"]],
      ["name", ["王小明", "陳語彤"]],
      ["address", ["臺北市信義區範例路 123 號", "4 樓之 2"]],
    ]);
  });

  it("is framed without the label before it", () => {
    const phone = findPrivate(pages, []).find((g) => g.kind === "phone")!;
    const [x0, y0, x1, y1] = phone.spots[0]!.boxes[0]!;
    const own = pages[0]!.ocr.layout!.lines[1]!.bounds;
    expect(x0 * W).toBeGreaterThan(own[0] + 0.15 * (own[2] - own[0]));
    expect(x1 * W).toBeCloseTo(own[2], 0);
    expect([y0 * H, y1 * H]).toEqual([expect.closeTo(160, 0), expect.closeTo(190, 0)]);
  });

  it("is nothing on a page without text", () => {
    expect(findPrivate([{ key: "a", ocr: null, core: { page: 1, text: "", lines: [] } }], [])).toEqual([]);
  });
});
