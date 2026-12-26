import type { Box } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { inkBlocks, inkOf, marksOf, type Mark } from "../src/lib/study/ink-blocks.ts";
import { questionBlocks, startOf, type TextLine } from "../src/lib/study/questions.ts";

const line = (text: string, x: number, y: number, w = 0.8, h = 0.016): TextLine => ({ text, box: [x, y, Math.min(1, x + w), y + h] });

describe("where a question starts", () => {
  it("knows the ways questions are numbered", () => {
    expect(startOf("3. 下列何者正確？")).toMatchObject({ level: "main", n: 3 });
    expect(startOf("（　）12．下列何者正確？")).toMatchObject({ level: "main", n: 12 });
    expect(startOf("( B ) 4. 選出")).toMatchObject({ level: "main", n: 4 });
    expect(startOf("第5題")).toMatchObject({ level: "main", n: 5 });
    expect(startOf("第十二题")).toMatchObject({ level: "main", n: 12 });
    expect(startOf("Question 7")).toMatchObject({ level: "main", n: 7 });
    expect(startOf("(2) 求 x")).toMatchObject({ level: "sub", n: 2 });
    expect(startOf("二、填充題")).toMatchObject({ level: "section", n: 2 });
    expect(startOf("③ 圖")).toMatchObject({ level: "part", n: 3 });
  });

  it("does not take numbers for questions", () => {
    for (const s of ["1.5 + 2 = 3.5", "2026 年", "36 ÷ 5 =", "A. 3.14", "x = 3", "12 公分"]) expect(startOf(s)).toBeNull();
  });
});

describe("questions from text", () => {
  it("cuts a page at its numbers and leaves headings out", () => {
    const b = questionBlocks([
      line("八年級 數學", 0.3, 0.05, 0.4),
      line("一、選擇題（每題 4 分）", 0.08, 0.1, 0.4),
      line("1. 下列何者為無理數？", 0.08, 0.14, 0.5),
      line("A. 3.14  B. 22/7  C. √2", 0.11, 0.17, 0.6),
      line("2. 下列運算何者正確？", 0.08, 0.21, 0.5),
      line("A. a² + a³", 0.11, 0.24, 0.6),
      line("二、計算題", 0.08, 0.3, 0.3),
      line("3. 解方程式", 0.08, 0.34, 0.5),
      line("(1) x + 3 = 7", 0.11, 0.37, 0.3),
      line("12. 這是算式裡的數字 12", 0.2, 0.4, 0.3),
    ]);
    expect(b.map((q) => q.number)).toEqual(["1", "2", "3"]);
    expect(b[0]!.text).toContain("22/7");
    // The heading in between belongs to no question.
    expect(b[1]!.box[3]).toBeLessThan(0.3);
    expect(b[2]!.text).toContain("(1)");
    // All of them reach as far as the text does: drawings stand on the right.
    for (const q of b) expect(q.box[2]).toBeGreaterThan(0.7);
  });

  it("keeps two columns apart", () => {
    const left = [1, 2, 3].flatMap((n, i) => [line(`${n}. 左邊的題目`, 0.05, 0.1 + i * 0.2, 0.38), line("接著寫", 0.08, 0.13 + i * 0.2, 0.35)]);
    const right = [4, 5, 6].flatMap((n, i) => [line(`${n}. 右邊的題目`, 0.55, 0.12 + i * 0.2, 0.38), line("接著寫", 0.58, 0.15 + i * 0.2, 0.35)]);
    const b = questionBlocks([...left, ...right]);
    expect(b.map((q) => q.number)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(b[0]!.box[2]).toBeLessThan(0.5);
    expect(b[3]!.box[0]).toBeGreaterThan(0.5);
  });

  it("splits a sheet of sums with several in a row", () => {
    const b = questionBlocks([0, 1].flatMap((r) => [0, 1, 2].map((c) => line(`${r * 3 + c + 1}. ${r + 2} × ${c + 3} =`, 0.05 + c * 0.32, 0.1 + r * 0.1, 0.2))));
    expect(b.map((q) => q.number)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(b[0]!.box[2]).toBeLessThan(b[1]!.box[0] + 0.02);
    expect(b[0]!.box[3]).toBeLessThan(0.2);
  });

  it("takes paragraphs when nothing is numbered, and nothing from an empty page", () => {
    const b = questionBlocks([line("小明有三個蘋果，", 0.1, 0.1), line("吃了一個，剩幾個？", 0.1, 0.122), line("另一題的文字。", 0.1, 0.25)]);
    expect(b).toHaveLength(2);
    expect(questionBlocks([])).toEqual([]);
  });

  it("starts every question with its own part when one number holds several", () => {
    const b = questionBlocks([line("(1) 3 + 4 =", 0.1, 0.1, 0.3), line("(2) 5 + 6 =", 0.1, 0.15, 0.3), line("(3) 7 + 8 =", 0.1, 0.2, 0.3)]);
    expect(b.map((q) => q.number)).toEqual(["(1)", "(2)", "(3)"]);
  });
});

describe("questions from ink", () => {
  /** Lines of little squares: x, y in lines of the page. */
  function page(lines: { x: number; y: number; n: number }[], slope = 0): { luma: Uint8Array; w: number; h: number } {
    const w = 800, h = 1000;
    const luma = new Uint8Array(w * h).fill(230);
    // A soft shadow over the lower half: the threshold has to follow it.
    for (let y = 300; y < h; y++) for (let x = 0; x < w; x++) luma[y * w + x] = Math.max(140, 230 - (y - 300) * 0.3);
    for (const l of lines)
      for (let k = 0; k < l.n; k++)
        for (let dy = 0; dy < 14; dy++)
          for (let dx = 0; dx < 10; dx++) {
            const x = l.x + k * 16 + dx;
            const y = Math.round(l.y + dy + slope * x);
            if (x < w && y < h) luma[y * w + x] = 40;
          }
    return { luma, w, h };
  }
  const found = (p: { luma: Uint8Array; w: number; h: number }): Box[] => inkBlocks(marksOf(inkOf(p.luma, p.w, p.h), p.w, p.h), p.w, p.h);

  it("joins lines and splits at wider gaps, also when the page leans", () => {
    const lines = [0, 1, 2].flatMap((q) => [0, 1, 2].map((l) => ({ x: 80, y: 100 + q * 180 + l * 28, n: 34 })));
    expect(found(page(lines))).toHaveLength(3);
    const leaning = found(page(lines, 0.05));
    expect(leaning).toHaveLength(3);
    expect(leaning[1]![1]).toBeGreaterThan(leaning[0]![1]);
  });

  it("uses numbers that stand out when the lines are evenly spaced", () => {
    const lines = Array.from({ length: 9 }, (_, i) => ({ x: i % 3 === 0 ? 80 : 120, y: 100 + i * 30, n: 30 }));
    expect(found(page(lines))).toHaveLength(3);
  });

  it("finds nothing on an empty page and ignores frames", () => {
    expect(found(page([]))).toEqual([]);
    const frame: Mark[] = [{ x: 10, y: 10, w: 780, h: 980, n: 5000 }];
    expect(inkBlocks(frame, 800, 1000)).toEqual([]);
  });
});
