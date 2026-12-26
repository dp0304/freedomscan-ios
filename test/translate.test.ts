import type { DocPage, TableBlock, TextBlock } from "@freedomscan/ocr";
import { describe, expect, it } from "vitest";
import type { PageOcr } from "../src/lib/library/pages.ts";
import { chooseTranslator, registerTranslator, type Translator } from "../src/lib/translate/engine.ts";
import { likelyTarget, tongueOf } from "../src/lib/translate/languages.ts";
import { jobsOf, ocrIn, pageIn, pieceAt, piecesOf } from "../src/lib/translate/page.ts";

const line = (text: string, x0: number, y0: number, x1: number, y1: number) => ({ text, quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], confidence: 0.99, words: [] });
const style = { size: 30, bold: false, italic: false, color: [0, 0, 0] };
const block = (id: string, text: string, lines: number[], more: object = {}) => ({ id, type: "text", role: "paragraph", text, lines, box: [0, 0, 1, 1], align: "left", indent: { left: 0, first: 60 }, style, ...more }) as unknown as TextBlock;
const printed = { top: true, right: true, bottom: true, left: true };
const lines = [
  line("租賃契約書", 400, 40, 600, 70),
  line("本合約由甲方與乙方簽訂，", 100, 120, 900, 150),
  line("雙方同意遵守下列條款。", 60, 170, 700, 200),
  line("姓名：", 60, 260, 150, 290),
  line("日期：", 500, 260, 590, 290),
  // A cell with a label and its value, without a line break between them.
  line("航次", 70, 410, 130, 430),
  line("YB 001E", 70, 440, 230, 470),
  line("金額", 510, 410, 570, 430),
];
const page = {
  width: 1000,
  height: 1400,
  lines,
  blocks: [
    block("t", "租賃契約書", [0], { role: "title", align: "center" }),
    block("p", "本合約由甲方與乙方簽訂，雙方同意遵守下列條款。", [1, 2]),
    block("f", "姓名：\t日期：", [3, 4]),
    { id: "g", type: "table", box: [60, 400, 940, 480], rows: 1, columns: 2, rowEdges: [400, 480], columnEdges: [60, 500, 940], headerRows: 0, ruling: "full", cells: [
      { row: 0, column: 0, rowSpan: 1, columnSpan: 1, text: "航次 YB 001E", lines: [5, 6], align: "left", valign: "top", box: [60, 400, 500, 480], borders: printed },
      { row: 0, column: 1, rowSpan: 1, columnSpan: 1, text: "金額", lines: [7], align: "left", valign: "top", box: [500, 400, 940, 480], borders: printed },
    ] } as unknown as TableBlock,
  ],
} as unknown as DocPage;

describe("a page in another language", () => {
  const pieces = piecesOf(page);
  it("takes apart what is set apart on the paper", () => {
    expect(pieces.map((p) => p.text)).toEqual(["租賃契約書", "本合約由甲方與乙方簽訂，雙方同意遵守下列條款。", "姓名：", "日期：", "航次", "YB 001E", "金額"]);
    const [, body, name, date, label] = pieces;
    expect(body!.indent).toBe(2);
    // A label may grow up to the next one, a cell up to its border.
    expect(name!.field[2]).toBeLessThan(500);
    expect(date!.field[2]).toBeLessThanOrEqual(900);
    expect(label!.field[2]).toBeLessThan(500);
  });
  it("sets only what has other words", () => {
    const texts = { t: "Lease", p: "This contract is made between party A and party B.", [pieces[5]!.id]: "YB 001E" };
    const jobs = jobsOf(page, pieces, texts);
    expect(jobs.map((j) => j.text)).toEqual(["Lease", "This contract is made between party A and party B."]);
    expect(jobs[0]).toMatchObject({ title: true, align: "center" });
    expect(jobs[1]!.lines).toHaveLength(2);
    expect(jobs[1]!.lines[0]!.quad[0]).toEqual([0.1, 120 / 1400]);
  });
  it("puts the page together again and tells what can be read on it", () => {
    const texts = { t: "Lease", p: "Both parties agree.", [pieces[2]!.id]: "Name:", [pieces[4]!.id]: "Voyage" };
    const next = pageIn(page, pieces, texts);
    expect(next.blocks.map((b) => (b.type === "table" ? b.cells.map((c) => c.text) : (b as TextBlock).text))).toEqual(["Lease", "Both parties agree.", "Name:\t日期：", ["Voyage YB 001E", "金額"]]);
    const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const places = [{ id: "t", quad: box(0.45, 0.03, 0.55, 0.05), lines: [{ text: "Lease", quad: box(0.45, 0.03, 0.55, 0.05) }] }];
    const ocr = ocrIn({ from: "ocr", text: "", words: [] } as PageOcr, page, pieces, { t: "Lease" }, places, "en");
    expect(ocr.words[0]).toEqual({ text: "Lease", box: [0.45, 0.03, 0.55, 0.05] });
    expect(ocr.words.map((w) => w.text)).toContain("雙方同意遵守下列條款。");
    expect(ocr.words.map((w) => w.text)).not.toContain("租賃契約書");
    expect(ocr.text).toMatch(/^Lease\n/);
    expect(pieceAt(places, 0.5, 0.04, 1000 / 1400, 0.02)).toBe("t");
    expect(pieceAt(places, 0.56, 0.04, 1000 / 1400, 0.02)).toBe("t");
    expect(pieceAt(places, 0.7, 0.04, 1000 / 1400, 0.02)).toBeNull();
  });
});

describe("pieces of forms and tables", () => {
  const pageOf = (own: ReturnType<typeof line>[], blocks: unknown[]) => ({ width: 1000, height: 1400, lines: own, blocks }) as unknown as DocPage;
  const everyText = (p: DocPage, to = "Other words") => jobsOf(p, piecesOf(p), Object.fromEntries(piecesOf(p).map((x) => [x.id, to])));
  it("reads the letters of a label that was spread as one word", () => {
    const own = [line("名", 60, 100, 90, 130), line("稱：範例有限公司", 200, 100, 480, 130), line("合", 60, 200, 90, 230), line("計", 300, 200, 330, 230), line("甲", 60, 300, 90, 330), line("乙", 300, 300, 330, 330)];
    const p = pageOf(own, [block("a", "名\t稱：範例有限公司", [0, 1]), block("b", "合\t計", [2, 3]), block("c", "甲\t乙", [4, 5])]);
    // Two signs that are no word stay two.
    expect(piecesOf(p).map((x) => x.text)).toEqual(["名稱：範例有限公司", "合計", "甲", "乙"]);
  });
  it("leaves a stamp over a line alone", () => {
    const own = [line("範例有限公司", 100, 100, 300, 130), line("日期", 100, 300, 160, 330)];
    const p = pageOf(own, [block("a", own[0]!.text, [0]), block("b", own[1]!.text, [1]), { id: "s", type: "stamp", box: [220, 60, 360, 190], text: "", lines: [] }]);
    expect(everyText(p).map((j) => j.still)).toEqual([true, undefined]);
  });
  /** One row of two cells on a page that leans by `lean`; the edges are those in the middle of the table. */
  const leaning = (lean: number, borders = printed) => {
    const tilted = (text: string, x0: number, x1: number) => {
      const y = (x: number) => 420 + lean * (x - 500);
      return { ...line(text, x0, 420, x1, 450), quad: [{ x: x0, y: y(x0) }, { x: x1, y: y(x1) }, { x: x1, y: y(x1) + 30 }, { x: x0, y: y(x0) + 30 }] };
    };
    const own = [tilted("品名及規格說明", 80, 290), tilted("備註事項說明", 720, 900)];
    const cell = (column: number) => ({ row: 0, column, rowSpan: 1, columnSpan: 1, text: own[column]!.text, lines: [column], align: "left", valign: "middle", box: [column ? 700 : 60, 410, column ? 940 : 700, 460], borders });
    return pageOf(own, [{ id: "g", type: "table", box: [60, 400, 940, 470], rows: 1, columns: 2, rowEdges: [410, 460], columnEdges: [60, 700, 940], headerRows: 0, cells: [cell(0), cell(1)] }]);
  };
  it("moves the borders of a cell with a page that lies crooked", () => {
    const [flat, crooked] = [0, 0.02].map((lean) => everyText(leaning(lean)).map((j) => j.clip![0]![1] * 1400)) as [number[], number[]];
    expect(flat[0]).toBeCloseTo(flat[1]!, 1);
    // The left cell lies higher than the middle of the table, the right one lower: by what the page leans.
    expect(crooked[1]! - crooked[0]!).toBeCloseTo(0.02 * (820 - 380), 0);
  });
  it("trusts the words more than an edge that isn't printed", () => {
    const at = (borders: typeof printed) => everyText(leaning(0.05, borders))[1]!;
    const none = { top: false, right: false, bottom: false, left: false };
    const low = (j: ReturnType<typeof at>) => j.clip![2]![1] * 1400;
    // The words end at 470, the edge was guessed at 460 plus the lean.
    expect(low(at(none))).toBeGreaterThanOrEqual(low(at(printed)));
    expect(at(none).lines[0]!.quad[2]![1] * 1400).toBeCloseTo(420 + 0.05 * 400 + 30, 0);
  });
  it("finds the cells of a table that is read from the right", () => {
    // Its columns are counted, and their edges measured, from the right side of the page.
    const own = [line("الوقت", 860, 420, 920, 450), line("الاثنين", 580, 420, 680, 450)];
    const cell = (column: number) => ({ row: 0, column, rowSpan: 1, columnSpan: 1, text: own[column]!.text, lines: [column], align: "right", valign: "middle", box: [column ? 60 : 700, 410, column ? 700 : 940, 460], borders: printed });
    const p = { ...pageOf(own, [{ id: "g", type: "table", box: [60, 410, 940, 460], rows: 1, columns: 2, rowEdges: [410, 460], columnEdges: [60, 300, 940], headerRows: 0, cells: [cell(0), cell(1)] }]), rtl: true } as DocPage;
    expect(everyText(p, "Word").map((j) => j.clip!.map(([x]) => Math.round(x * 1000)))).toEqual([[704, 936, 936, 704], [64, 696, 696, 64]]);
  });
  it("gives a word that runs downwards the width it has", () => {
    const own = [{ ...line("購買方", 70, 500, 100, 620), vertical: true }];
    const p = pageOf(own, [{ id: "g", type: "table", box: [60, 480, 110, 640], rows: 1, columns: 1, rowEdges: [480, 640], columnEdges: [60, 110], headerRows: 0, cells: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 1, text: "購買方", lines: [0], align: "center", valign: "middle", box: [60, 480, 110, 640], borders: printed }] }]);
    const [job] = everyText(p, "Buyer");
    expect(job!.vertical).toBe(true);
    // Four pixels of air to the border: not a tenth of the length of the word.
    expect(job!.clip!.map(([x]) => Math.round(x * 1000))).toEqual([64, 106, 106, 64]);
  });
});

describe("languages and translators", () => {
  it("goes to the language somebody reads", () => {
    expect(likelyTarget("en", "zh-Hant")).toBe("zh-Hant");
    expect(likelyTarget("zh-Hans", "zh-Hant")).toBe("en");
    expect(likelyTarget("en", "en")).toBe("zh-Hant");
    expect(tongueOf(["xx", "zh-TW"])).toBe("zh-Hant");
    expect(tongueOf([])).toBeUndefined();
  });
  it("keeps private pages on the phone when it can translate there", () => {
    const of = (id: string, offline: boolean): Translator => ({ id, offline, can: (from, to) => !offline || (from === "en" && to === "zh-Hant"), translate: async () => null });
    const account = of("account", false);
    registerTranslator(of("mt-en-zh", true));
    const pick = (o: Partial<Parameters<typeof chooseTranslator>[0]>) => chooseTranslator({ from: "en", to: "zh-Hant", account, ready: () => true, isPrivate: false, ...o })?.id;
    expect(pick({})).toBe("account");
    expect(pick({ isPrivate: true })).toBe("mt-en-zh");
    expect(pick({ account: null })).toBe("mt-en-zh");
    expect(pick({ account: null, to: "fr" })).toBeUndefined();
    expect(pick({ account: null, ready: () => false })).toBeUndefined();
  });
});
