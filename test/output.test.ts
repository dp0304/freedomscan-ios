/** Planning of the output tools: sheets for the printer, sizes, passwords, the spreadsheet preview. */
import type { DocPage } from "@freedomscan/ocr";
import { documentToXlsx } from "@freedomscan/pdf/office";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { firstGoal, GOALS, KB, MB, sizeName, sizeParts, typedSize } from "../src/lib/file-size.ts";
import { createAppI18n } from "../src/lib/i18n/index.ts";
import { columnName, readWorkbook } from "../src/lib/office/read-xlsx.ts";
import { strengthOf } from "../src/lib/password.ts";
import { MARGINS, PAPER_NAMES, PER_SHEET, planSheets, sidesByHand } from "../src/lib/print.ts";

const A4 = { width: 1654, height: 2339 };
const WIDE = { width: 2339, height: 1654 };

describe("sheets", () => {
  it("every page lies on the paper, whole, in order and not over another", () => {
    const pages = [A4, WIDE, A4, { width: 600, height: 3000 }, A4, A4, WIDE];
    for (const paper of PAPER_NAMES)
      for (const perSheet of PER_SHEET)
        for (const margin of MARGINS) {
          const plan = planSheets(pages, { perSheet, paper, margin });
          expect(plan.sheets.flat().map((p) => p.index)).toEqual(pages.map((_, i) => i));
          for (const sheet of plan.sheets)
            for (const [i, p] of sheet.entries()) {
              expect(p.x).toBeGreaterThanOrEqual(-0.01);
              expect(p.y).toBeGreaterThanOrEqual(-0.01);
              expect(p.x + p.w).toBeLessThanOrEqual(plan.width + 0.01);
              expect(p.y + p.h).toBeLessThanOrEqual(plan.height + 0.01);
              const page = pages[p.index]!;
              expect(p.turn ? p.h / p.w : p.w / p.h).toBeCloseTo(page.width / page.height, 3);
              for (const q of sheet.slice(i + 1)) expect(p.x + p.w <= q.x + 0.01 || q.x + q.w <= p.x + 0.01 || p.y + p.h <= q.y + 0.01 || q.y + q.h <= p.y + 0.01).toBe(true);
            }
        }
  });
  it("two pages stand side by side on a sheet that lies", () => {
    const plan = planSheets([A4, A4, A4], { perSheet: 2, paper: "a4", margin: "narrow" });
    expect([plan.width > plan.height, plan.columns, plan.rows, plan.sheets.length]).toEqual([true, 2, 1, 2]);
  });
  it("by hand, every back lands on its front", () => {
    for (const out of ["up", "down"] as const)
      for (let n = 1; n <= 6; n++) {
        const { fronts, backs } = sidesByHand(n, out);
        // The pile from top to bottom once the fronts are printed; a sheet that comes out later lies higher.
        const pile = [...fronts].reverse();
        // Face up it is turned over as a whole. The printer takes the top sheet first.
        const feed = out === "up" ? pile.reverse() : pile;
        backs.forEach((back, i) => expect(back ?? feed[i]! + 1).toBe(feed[i]! + 1));
        expect(backs.filter((b) => b !== null).sort((a, b) => a - b)).toEqual(Array.from({ length: Math.floor(n / 2) }, (_, i) => i * 2 + 1));
      }
  });
});

describe("sizes", () => {
  it("reads what people type and starts with a goal that helps", () => {
    expect([typedSize("1,5", "MB"), typedSize("８００", "KB"), typedSize("0", "MB"), typedSize("abc", "KB"), typedSize("5", "KB")]).toEqual([1.5 * MB, 800 * KB, null, null, null]);
    // Written like the size of the file beside it, which has a gap in English and none in Chinese.
    const [en, zh] = [createAppI18n("en"), createAppI18n("zh-Hant")];
    expect(GOALS.map((g) => sizeName(g, en))).toEqual(["10\u00a0MB", "5\u00a0MB", "2\u00a0MB", "1\u00a0MB", "500\u00a0KB"]);
    expect([sizeName(500 * KB, zh), zh.bytes(500 * 1024), sizeName(2.5 * MB, zh)]).toEqual(["500KB", "500KB", "2.5MB"]);
    expect(sizeParts(1.5 * MB, createAppI18n("fr"))).toEqual({ n: "1,5", gap: "\u00a0", unit: "Mo" });
    expect([firstGoal(8.4 * MB, null), firstGoal(8.4 * MB, 2 * MB), firstGoal(1.2 * MB, 2 * MB), firstGoal(300 * KB, null)]).toEqual([5 * MB, 2 * MB, 1 * MB, null]);
  });
});

describe("passwords", () => {
  it("says what is easy to guess", () => {
    for (const p of ["1234", "12345678", "19900101", "password1", "aaaaaaaa", "qwerty12", "abcdefgh"]) expect([p, strengthOf(p)]).toEqual([p, "weak"]);
    for (const p of ["Kf7#mQ2x!vLp", "correct horse battery staple"]) expect([p, strengthOf(p)]).toEqual([p, "strong"]);
    expect(strengthOf("83920174650912837465")).toBe("fair");
  });
});

describe("spreadsheet preview", () => {
  const cell = (row: number, column: number, text: string, more: Record<string, unknown> = {}) => ({
    row, column, rowSpan: 1, columnSpan: 1, text, lines: [], box: { x: column * 200, y: row * 40, width: 200, height: 40 }, align: "left", valign: "middle",
    style: { size: 20, bold: row === 0, italic: false }, borders: { top: true, right: true, bottom: true, left: true }, confidence: 1, ...more,
  });
  const page = {
    page: 1, width: 600, height: 800, rotation: 0, vertical: false, lines: [], languages: ["en"], confidence: 1,
    blocks: [{ id: "t", type: "table", box: { x: 0, y: 0, width: 600, height: 120 }, order: 0, confidence: 1, rows: 3, columns: 3, headerRows: 1, ruling: "full", rowEdges: [0, 40, 80, 120], columnEdges: [0, 200, 400, 600],
      cells: [cell(0, 0, "Item"), cell(0, 1, "Pieces"), cell(0, 2, "Price"), cell(1, 0, "Paper & <pens>"), cell(1, 1, "12"), cell(1, 2, "1,250.50"), cell(2, 0, "Total", { columnSpan: 2 }), cell(2, 2, "1,250.50")] }],
  } as unknown as DocPage;
  it("shows what stands in the file", async () => {
    const files = unzipSync(await documentToXlsx({ pages: [page], languages: ["en"] } as never, { title: "List", sheets: "tables" }));
    const [sheet] = readWorkbook(files, { rows: 50, columns: 20 });
    const texts = sheet!.rows.map((r) => r.map((c) => c?.text ?? null));
    expect(texts.flat()).toEqual(expect.arrayContaining(["Item", "Paper & <pens>", "12", "1,250.50", "Total"]));
    expect(sheet!.rows.flat().find((c) => c?.text === "Total")?.across).toBe(2);
    expect(sheet!.rows.flat().find((c) => c?.text === "Item")?.bold).toBe(true);
    expect([columnName(0), columnName(25), columnName(26), columnName(701), columnName(702)]).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
  });
});
