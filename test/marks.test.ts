import { gradeArithmetic, type GradeItem, type OcrPage } from "@freedomscan/core";
import { describe, expect, it } from "vitest";
import { answerBeside, countable, markAt, markByHand, markLayers, marksOf, nextVerdict, settle, tally } from "../src/lib/study/marks.ts";

const A4 = Math.SQRT1_2;
const line = (text: string, box: [number, number, number, number]) => ({ text, box, words: [] });
const sheet: OcrPage = {
  page: 1,
  text: "36 ÷ 4 = 8\n12 × 3 = 36\n40 - 13 = 27",
  lines: [line("36 ÷ 4 = 8", [0.1, 0.2, 0.4, 0.23]), line("12 × 3 = 36", [0.55, 0.2, 0.85, 0.23]), line("40 - 13 = 27", [0.1, 0.3, 0.4, 0.33])],
};

describe("marks on a page", () => {
  const marks = settle(marksOf(gradeArithmetic([sheet], { locale: "zh-Hant" }).items, "p", A4, "rule"), []);
  it("judges sums and puts the signs beside the answers", () => {
    expect(marks.map((m) => m.verdict)).toEqual(["wrong", "right", "right"]);
    for (const m of marks) {
      expect(m.at![0]).toBeGreaterThan(0.2);
      expect(m.at![0]).toBeLessThan(1);
      expect(m.at![1]).toBeGreaterThan(m.box![1] - 0.01);
    }
    expect(tally(marks)).toMatchObject({ right: 2, wrong: 1, judged: 3 });
  });
  it("leaves out what only looks like a sum", () => {
    const text = "2. 下列運算正確的是 A. a² × a³ = a⁶\n若 x + 3 = 7，則 x 的平方是多少\n第 1 - 6讲 = 12月\n9 × 7 =\n小明有 12 - 5 = 7個\n25元 + 5元 = 35元\nx + 5 = 12, x = 7";
    const all = gradeArithmetic(text, { locale: "zh-Hant" }).items;
    expect(all.length).toBeGreaterThan(5);
    expect(countable(all).map((i) => [i.question.replace(/\s/g, ""), i.verdict])).toEqual([["9×7=", "unsure"], ["12-5=", "right"], ["25元+5元=", "wrong"], ["x+5=12", "right"]]);
  });
  it("shows the right answer only beside what is wrong, and never over the next question", () => {
    const [wrong, right] = marks;
    const beside = answerBeside(wrong!, marks, A4)!;
    expect(beside.text.length).toBeGreaterThan(0);
    const clear = beside.left + beside.width <= right!.box![0] || beside.top >= wrong!.box![3];
    expect(clear).toBe(true);
    expect(answerBeside(right!, marks, A4)).toBeNull();
  });
  it("lets the user decide", () => {
    const wrong = marks[0]!;
    const hand = [{ ...wrong, verdict: "right" as const, by: "hand" as const }];
    expect(tally(settle(marks, hand)).right).toBe(3);
    expect(settle(marks, [{ ...wrong, verdict: "none", by: "hand" }])).toHaveLength(2);
  });
  it("a mark by hand on the same question replaces the machine's", () => {
    const own = markByHand("hand-1", "p", [0.3, 0.215], [0.09, 0.19, 0.42, 0.235], A4);
    const all = settle(marks, [own]);
    expect(all).toHaveLength(3);
    expect(all.filter((m) => m.by === "hand")).toHaveLength(1);
  });
  it("cycles tick, cross, nothing", () => {
    expect([nextVerdict("none"), nextVerdict("right"), nextVerdict("wrong")]).toEqual(["right", "wrong", "none"]);
  });
  it("finds the mark under a finger", () => {
    expect(markAt(marks, marks[1]!.at![0] + 0.01, marks[1]!.at![1], A4)?.id).toBe(marks[1]!.id);
    expect(markAt(marks, 0.15, 0.315, A4)?.id).toBe(marks[2]!.id);
    expect(markAt(marks, 0.5, 0.8, A4)).toBeNull();
  });
  it("counts blanks against the score, and unsure ones not at all", () => {
    const item = (id: string, verdict: GradeItem["verdict"], answer: string | null): GradeItem => ({ id, page: 1, question: id, answer, verdict, source: "ai", confidence: 0.9, correct: "B" });
    const said = settle(marksOf([item("a", "right", "B"), item("b", "unsure", null), item("c", "unsure", "?")], "p", A4, "ai"), []);
    expect(tally(said)).toEqual({ right: 1, wrong: 0, unsure: 1, blank: 1, judged: 2 });
    // No place on the page: listed, not drawn.
    expect(markLayers(said, A4, { maru: false })).toHaveLength(0);
  });
  it("makes layers inside the page, a circle for right in Japan", () => {
    const layers = markLayers(marks, A4, { maru: true, score: "2/3" });
    expect(layers.filter((l) => l.kind === "shape").map((l) => l.kind === "shape" && l.shape)).toEqual(["cross", "oval", "oval"]);
    for (const l of layers) if ("cx" in l) expect(l.cx - l.w / 2 >= -20 && l.cx + l.w / 2 <= 1020 && l.cy > 0 && l.cy < 1000 / A4).toBe(true);
    expect(layers.some((l) => l.kind === "text" && l.text === "2/3")).toBe(true);
  });
});
