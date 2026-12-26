import type { DocBlock, DocPage, TableBlock, TextLine } from "@freedomscan/ocr";
import { describe, expect, it } from "vitest";
import type { PageOcr } from "../src/lib/library/pages.ts";
import { contactOf, vcardOf } from "../src/lib/read/contact.ts";
import { distinct, findEntities } from "../src/lib/read/entities.ts";
import { findIn } from "../src/lib/read/find.ts";
import { corrected, GAP, offsetAt, placesOf, plain, showText, unsure, wholeWords, wordAt, type Shown } from "../src/lib/read/page-text.ts";
import { sentences } from "../src/lib/read/sentences.ts";
import { voiceIn } from "../src/lib/read/voices.ts";

const W = 1000, H = 1400;
function line(text: string, x: number, y: number, size = 30): TextLine {
  const n = Array.from(text).length;
  const w = n * size;
  return { text, quad: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + size }, { x, y: y + size }], bounds: [x, y, x + w, y + size], confidence: 1, vertical: false, spans: Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]).flat(), scores: Array(n).fill(1) };
}
const block = (id: string, text: string, lines: number[], all: TextLine[], more: Partial<Extract<DocBlock, { type: "text" }>> = {}): DocBlock => ({
  id, type: "text", role: "paragraph", text, lines, confidence: 1, align: "left", style: { size: 30, bold: false, family: "sans" }, indent: { left: 0, right: 0, first: 0 }, lineHeight: lines.length > 1 ? 40 : 0, place: { band: 0, column: 0, columns: 1 },
  box: [Math.min(...lines.map((i) => all[i]!.bounds[0])), all[lines[0]!]!.bounds[1], Math.max(...lines.map((i) => all[i]!.bounds[2])), all[lines[lines.length - 1]!]!.bounds[3]], ...more,
});
const read = (lines: TextLine[], blocks: DocBlock[], rotation: DocPage["rotation"] = 0): PageOcr => {
  const layout: DocPage = { page: 1, width: W, height: H, rotation, vertical: false, blocks, lines, languages: ["zh-Hant"], confidence: 1 };
  return { from: "ocr", text: "", words: [], layout };
};
const show = (ocr: PageOcr, wrap: "flow" | "lines" = "flow"): Shown => showText(ocr, wrap)!;
const find = (s: Shown, what: string): [number, number] => [s.text.indexOf(what), s.text.indexOf(what) + what.length];
/** The page after somebody typed something else, as it is shown then. */
const typed = (ocr: PageOcr, from: string, to: string, wrap: "flow" | "lines" = "flow"): { ocr: PageOcr; text: string } => {
  const s = show(ocr, wrap);
  expect(s.text).toContain(from);
  const next = corrected(ocr, s, s.text.replace(from, to));
  return { ocr: next, text: show(next, wrap).text };
};

const lines = [line("租賃合約", 400, 100, 40), line("本合約自生效日起", 100, 240), line("為期一年。", 100, 280), line("The recog-", 100, 400), line("nition works", 100, 440), line("Tel 02-2345-6789", 100, 540)];
const doc = read(lines, [block("p1b0", "租賃合約", [0], lines, { role: "title" }), block("p1b1", "本合約自生效日起為期一年。", [1, 2], lines), block("p1b2", "The recognition works", [3, 4], lines), block("p1b3", "Tel 02-2345-6789", [5], lines)]);

describe("the text of a page", () => {
  it("joins wrapped lines, or keeps them as printed, and leaves room where the page does", () => {
    expect(show(doc).text).toBe("租賃合約\n\n本合約自生效日起為期一年。\n\nThe recognition works\n\nTel 02-2345-6789");
    expect(show(doc, "lines").text).toBe("租賃合約\n\n本合約自生效日起\n為期一年。\n\nThe recog-\nnition works\n\nTel 02-2345-6789");
  });

  it("keeps rows of a list together", () => {
    const rows = ["牛奶 65", "麵包 40", "雞蛋 90", "合計 195"].map((t, i) => line(t, 100, 100 + i * 60 + (i === 3 ? 60 : 0)));
    expect(show(read(rows, rows.map((r, i) => block(`p1b${i}`, r.text, [i], rows)))).text).toBe("牛奶 65\n麵包 40\n雞蛋 90\n\n合計 195");
  });

  it("parts long paragraphs that a book only indents", () => {
    const rows = ["一二三四", "五六。", "七八九十", "百千。"].map((t, i) => line(t, 100, 100 + i * 40));
    expect(show(read(rows, [block("p1b0", "一二三四五六。", [0, 1], rows), block("p1b1", "七八九十百千。", [2, 3], rows)])).text).toBe("一二三四五六。\n\n七八九十百千。");
  });

  it("knows where every letter is printed", () => {
    const s = show(doc);
    const places = placesOf(s, ...find(s, "日起為期"));
    expect(places).toHaveLength(2);
    expect(places[0]![0]).toEqual({ x: (100 + 6 * 30) / W, y: 240 / H });
    expect(places[1]![1]!.x).toBeCloseTo((100 + 2 * 30) / W);
    // A hyphen on the paper is not in the paragraph.
    expect(placesOf(s, ...find(s, "recognition"))).toHaveLength(2);
    expect(offsetAt(s, 191 / W, 255 / H, 0.03)!.offset).toBe(s.text.indexOf("本合約") + 3);
    expect(offsetAt(s, 0.9, 0.9, 0.03)).toBeNull();
  });

  it("finds places on a page that lies on its side", () => {
    const s = show({ ...doc, layout: { ...doc.layout!, rotation: 90 } });
    const [a] = placesOf(s, ...find(s, "Tel"));
    // Upright after a turn to the right: the left edge of the text is at the bottom of the picture.
    expect(a![0].x).toBeCloseTo(540 / H);
    expect(a![0].y).toBeCloseTo(1 - 100 / W);
    expect(offsetAt(s, 555 / H, 1 - 101 / W, 0.03)!.offset).toBe(s.text.indexOf("Tel"));
  });

  it("takes whole words, and single letters where there are no spaces", () => {
    expect(wordAt("The recognition 合約", 6)).toEqual({ start: 4, end: 15 });
    expect(wordAt("The 合約", 5)).toEqual({ start: 5, end: 6 });
    expect(wholeWords("one two three", 5, 9)).toEqual({ start: 4, end: 13 });
  });

  it("marks what the reader was not sure of", () => {
    const l = [line("Total 1,2O0 due", 100, 100)];
    l[0]!.scores[9] = 0.3;
    const s = show(read(l, [block("p1b0", l[0]!.text, [0], l)]));
    expect(unsure(s).map((u) => s.text.slice(u.start, u.end))).toEqual(["2O0"]);
  });
});

describe("a correction", () => {
  it("changes the paragraph, its printed line and the words, and nothing else", () => {
    const { ocr, text } = typed(doc, "一年", "十二個月");
    expect(text).toBe(show(doc).text.replace("一年", "十二個月"));
    expect(ocr.text).toContain("本合約自生效日起為期十二個月。");
    expect(ocr.layout!.lines[2]).toMatchObject({ text: "為期十二個月。", bounds: lines[2]!.bounds });
    expect(ocr.layout!.lines[2]!.spans).toHaveLength(14);
    expect(ocr.layout!.lines[1]).toBe(lines[1]);
    expect(ocr.layout!.blocks[2]).toBe(doc.layout!.blocks[2]);
    expect(ocr.words.map((w) => w.text).join("")).toContain("為期十二個月");
  });

  it("puts what is typed at the end of a line there, also an empty line, and joins paragraphs", () => {
    expect(typed(doc, "租賃合約", "租賃合約書").ocr.layout!.lines[0]!.text).toBe("租賃合約書");
    const more = typed(doc, "一年。", "一年。\n");
    expect(more.text).toContain("一年。\n\n\nThe");
    const joined = typed(doc, "一年。\n\nThe", "一年。The");
    expect(joined.text).toContain("為期一年。The recognition works\n\nTel");
    expect(joined.ocr.layout!.blocks).toHaveLength(3);
    expect((joined.ocr.layout!.blocks[1] as { lines: number[] }).lines).toEqual([1, 2, 3, 4]);
  });

  it("works line by line without breaking the paragraph", () => {
    const { ocr, text } = typed(doc, "生效日起\n為期", "簽約日起\n為期", "lines");
    expect(text).toContain("本合約自簽約日起\n為期一年。");
    expect(ocr.text).toContain("本合約自簽約日起為期一年。");
    expect(ocr.text).toContain("The recognition works");
  });

  it("takes text away and brings a new line in", () => {
    const { ocr, text } = typed(doc, "\n\nThe recognition works", "");
    expect(text).toBe("租賃合約\n\n本合約自生效日起為期一年。\n\nTel 02-2345-6789");
    expect(ocr.words.some((w) => w.text === "works")).toBe(false);
    expect(typed(doc, "Tel", "Name: A\nTel").text).toContain("works\n\nName: A\nTel 02");
  });

  it("changes one cell of a table and keeps the others", () => {
    const l = [line("品名", 100, 100), line("單價", 500, 100), line("牛奶", 100, 160), line("65", 500, 160)];
    const cell = (row: number, column: number, n: number): TableBlock["cells"][number] => ({ row, column, rowSpan: 1, columnSpan: 1, text: l[n]!.text, lines: [n], box: l[n]!.bounds, align: "left", valign: "middle", style: { size: 30, bold: false, family: "sans" }, borders: { top: true, right: true, bottom: true, left: true }, confidence: 1 });
    const table: TableBlock = { id: "p1b0", type: "table", box: [100, 100, 700, 200], confidence: 1, place: { band: 0, column: 0, columns: 1 }, rows: 2, columns: 2, cells: [cell(0, 0, 0), cell(0, 1, 1), cell(1, 0, 2), cell(1, 1, 3)], rowEdges: [90, 150, 210], columnEdges: [90, 480, 700], headerRows: 1, ruling: "full" };
    const ocr = read(l, [table]);
    expect(show(ocr).text).toBe(`品名${GAP}單價\n牛奶${GAP}65`);
    expect(plain(show(ocr).text)).toBe("品名\t單價\n牛奶\t65");
    const next = typed(ocr, "65", "68").ocr;
    expect(next.text).toBe("品名\t單價\n牛奶\t68");
    expect(next.layout!.lines.map((x) => x.text)).toEqual(["品名", "單價", "牛奶", "68"]);
  });

  it("turned pages keep their words where they are", () => {
    const { ocr } = typed({ ...doc, layout: { ...doc.layout!, rotation: 90 } }, "Tel", "Call");
    const w = ocr.words.find((x) => x.text === "Call")!;
    expect(w.box[0]).toBeCloseTo(540 / H);
    expect(w.box[3]).toBeCloseTo(1 - 100 / W);
  });
});

describe("things to do something with", () => {
  const of = (text: string, locale: "zh-Hant" | "zh-Hans" | "en" | "de" = "zh-Hant") => findEntities(text, { locale, now: new Date(2026, 11, 23) }).map((e) => `${e.kind}:${e.value}`);

  it("finds numbers to call, not dates, amounts or codes", () => {
    expect(of("電話：02-2345-6789 #123 手機 0912-345-678 或0987654321")).toEqual(["phone:0223456789,123", "phone:0912345678", "phone:0987654321"]);
    expect(of("Tel. (415) 555-0132, +49 30 901820", "en")).toEqual(["phone:4155550132", "phone:+4930901820"]);
    expect(of("手机 138 0013 8000 客服 400-000-0000", "zh-Hans")).toEqual(["phone:13800138000", "phone:4000000000"]);
    expect(of("發票 AB-12345678 日期 2020-01-15 金額 NT$1,234,567 統編 12345678 合計 0912345元")).toEqual([]);
  });

  it("finds addresses of every kind", () => {
    expect(of("service@example.com.tw 官網www.example.com/tw，")).toEqual(["email:service@example.com.tw", "link:https://www.example.com/tw"]);
    expect(of("地址：台北市信義區市府路45號3樓之1")).toEqual(["address:台北市信義區市府路45號3樓之1"]);
    expect(of("新北市板橋區文化路一段188巷5弄12號 謝謝")).toEqual(["address:新北市板橋區文化路一段188巷5弄12號"]);
    expect(of("广东省深圳市南山区科苑路15号", "zh-Hans")).toEqual(["address:广东省深圳市南山区科苑路15号"]);
    expect(of("Send to 1600 Pennsylvania Avenue NW, Washington, DC 20500 today", "en")).toEqual(["address:1600 Pennsylvania Avenue NW, Washington, DC 20500"]);
    expect(of("40 33rd St, 5 Main St.", "en")).toEqual(["address:40 33rd St", "address:5 Main St."]);
    expect(of("40 33 Stück\n6\nBeispiel Straße 33\nSt", "de")).toEqual([]);
  });

  it("finds parcels and days to come", () => {
    expect(of("包裹 RR473124829TW 與 1Z999AA10123456784，查詢代號 AB123456789CD")).toEqual(["parcel:RR473124829TW", "parcel:1Z999AA10123456784"]);
    expect(of("快遞單號：7712-3456-7890")).toEqual(["parcel:771234567890"]);
    expect(of("民國116年1月15日到期，2020年3月1日簽訂")).toEqual(["date:2027-01-15"]);
    expect(distinct(findEntities("a@b.co 02-2345-6789 a@b.co", { locale: "zh-Hant" })).map((e) => e.kind)).toEqual(["phone", "email"]);
  });
});

describe("reading aloud and looking for words", () => {
  it("goes sentence by sentence, each in its language", () => {
    const text = "第一條 甲方應於三日內付款。逾期者，加計利息！\nPlease call Mr. Lin at 5.30 p.m. today. Thank you.\n— —\n";
    const list = sentences(text, { chinese: "zh-TW", latin: "en-US" });
    expect(list.map((s) => text.slice(s.start, s.end))).toEqual(["第一條 甲方應於三日內付款。", "逾期者，加計利息！", "Please call Mr. Lin at 5.30 p.m.", "today.", "Thank you."]);
    expect(list.map((s) => s.language)).toEqual(["zh-TW", "zh-TW", "en-US", "en-US", "en-US"]);
    expect(sentences("東京都渋谷区\nひらがな", { chinese: "zh-TW", latin: "en-US" }).map((s) => s.language)).toEqual(["ja-JP", "ja-JP"]);
  });

  it("reads with a voice of the phone, never with one that sends the text away", () => {
    // As Android names them.
    const voice = (identifier: string, language: string, quality = "Default") => ({ identifier, language, quality });
    const phone = [voice("cmn-cn-x-ccc-network", "zh-CN", "Enhanced"), voice("cmn-tw-x-ctc-network", "zh-TW", "Enhanced"), voice("cmn-tw-x-ctc-local", "zh-TW"), voice("cmn-cn-x-ccc-local", "cmn_CN"), voice("en-US-language", "en-US"), voice("en-gb-x-gba-local", "en-GB", "Enhanced"), voice("ja-jp-x-htm-network", "ja-JP", "Enhanced")];
    expect(voiceIn(phone, "zh-TW")?.identifier).toBe("cmn-tw-x-ctc-local");
    expect(voiceIn(phone, "zh-CN")?.identifier).toBe("cmn-cn-x-ccc-local");
    expect(voiceIn(phone, "en-US")?.identifier).toBe("en-US-language");
    // Another country rather than none, and none rather than the network.
    expect(voiceIn(phone, "en-AU")?.identifier).toBe("en-gb-x-gba-local");
    expect(voiceIn(phone, "ja-JP")).toBeUndefined();
    expect(voiceIn(phone, "fr-FR")).toBeUndefined();
  });

  it("finds words across line breaks, in any case and either script", () => {
    expect(findIn(["總 金\n額 NT$", "总金额 Total"], "總金額").map((h) => [h.at, h.start, h.end])).toEqual([[0, 0, 5], [1, 0, 3]]);
    expect(findIn(["Total TOTAL"], "total")).toHaveLength(2);
    expect(findIn(["abc"], " ")).toEqual([]);
  });
});

describe("a business card as a contact", () => {
  const page = (n: number, text: string) => ({ page: n, text, lines: text.split("\n").map((l, i) => ({ text: l, box: [0.1, 0.1 + i * 0.1, 0.9, 0.16 + i * 0.1] as [number, number, number, number], words: [] })) });
  const o = { locale: "zh-Hant" as const, region: "intl-us" as const, fax: "傳真" };
  const front = page(1, "範例科技股份有限公司\n歐陽小明\n業務經理\n電話 02-2345-6789 #123\n傳真 02-2345-6780\n手機 0912-345-678\nsample@example.com\n台北市範例區測試路 1 號 2 樓\nwww.example.com");
  it("takes numbers for what they are", () => {
    const c = contactOf([front], [], o)!;
    expect(c).toMatchObject({ name: "歐陽小明", company: "範例科技股份有限公司", emails: ["sample@example.com"], note: "傳真 02-2345-6780", mobiles: ["0912345678"] });
    expect(c.printed["0223456789,123"]).toBe("02-2345-6789 #123");
    expect(c.phones).toEqual(["0223456789,123", "0912345678"]);
    const v = vcardOf(c);
    expect(v).toContain("N:歐陽;小明;;;\r\nFN:歐陽小明");
    expect(v).toContain("TEL;TYPE=CELL:0912345678");
    expect(v).toMatch(/^BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
  });
  it("tells the person from the company, also when the name is the largest line", () => {
    const en = contactOf([page(1, "Alex Specimen\nSenior Sales Manager\nExample Trading Ltd.\nMobile +1 (202) 555-0143\nOffice +1 (202) 555-0100\nalex.specimen@example.com")], [], o)!;
    expect(en).toMatchObject({ name: "Alex Specimen", company: "Example Trading Ltd.", mobiles: ["+12025550143"] });
    expect(vcardOf(en)).toContain("TEL;TYPE=CELL:+12025550143\r\nTEL;TYPE=WORK:+12025550100");
    // Two languages on one side.
    const zh = "樣本科技股份有限公司\nSPECIMEN TECHNOLOGY CO., LTD.\n林範例\n產品經理\n手機0900-000-123\nsample.lin@example.com";
    expect(contactOf([page(1, zh)], [], o)).toMatchObject({ name: "林範例", company: "樣本科技股份有限公司", title: "產品經理" });
  });
  it("fills in from the back, not from somebody else's card", () => {
    const back = page(2, "Example Technology Inc.\nXiaoming Ouyang\nSales Manager\nsample@example.com\n+886 912 345 679");
    expect(contactOf([front, back], [], o)!.phones).toContain("+886912345679");
    const other = page(2, "測試商行\n王大明\n0922-333-444\nother@example.org");
    expect(contactOf([front, other], [], o)!.phones).not.toContain("0922333444");
    expect(contactOf([page(1, "週年慶")], [], o)).toBeNull();
  });
});
