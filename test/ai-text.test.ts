import { describe, expect, it } from "vitest";
import { mathHtml } from "../engine/src/math/tasks.ts";
import { cropAround, unionBox } from "../src/lib/ai/crop.ts";
import { quickFacts } from "../src/lib/ai/facts.ts";
import { hasMath, mathParts, plainMath } from "../src/lib/ai/math.ts";
import { linesOfQuote, passagesFor, plainAnswer, richText } from "../src/lib/ai/text.ts";

describe("formulas in answers", () => {
  it("tells a formula from money", () => {
    expect(hasMath("It costs $5 and $6.")).toBe(false);
    expect(hasMath("price: 5$, 6$")).toBe(false);
    expect(mathParts("設 $x=2$，則 $$x^2=4$$")).toEqual([
      { kind: "text", text: "設 " },
      { kind: "math", tex: "x=2", display: false },
      { kind: "text", text: "，則 " },
      { kind: "math", tex: "x^2=4", display: true },
    ]);
    expect(mathParts("\\(a\\) \\[b\\]").filter((p) => p.kind === "math")).toHaveLength(2);
    expect(mathParts("cost \\$3")).toEqual([{ kind: "text", text: "cost $3" }]);
  });

  it("mends backslashes that JSON doubled or swallowed", () => {
    expect(mathParts("$\\\\frac{1}{2}$")[0]).toMatchObject({ tex: "\\frac{1}{2}" });
    expect(mathParts("$\frac{1}{2} \times 3$")[0]).toMatchObject({ tex: "\\frac{1}{2} \\times 3" });
    // A real line break followed by a command stays one.
    expect(mathParts("$$a \\\\ \\text{b}$$")[0]).toMatchObject({ tex: "a \\\\ \\text{b}" });
  });

  it("says a formula in ordinary characters", () => {
    expect(plainMath("$\\frac{1}{2} \\times 3 = \\frac{3}{2}$")).toBe("1/2 × 3 = 3/2");
    expect(plainMath("$\\frac{x+1}{2}$")).toBe("(x+1)/2");
    expect(plainMath("$x^2 + x^{10} - a_1$")).toBe("x² + x¹⁰ - a₁");
    expect(plainMath("$\\sqrt{b^2-4ac}$")).toBe("√(b²-4ac)");
    expect(plainMath("$90^\\circ$，$\\angle A$")).toBe("90°，∠A");
    expect(plainMath("$12\\,\\text{公分}$")).toBe("12 公分");
    expect(plainMath("$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$")).toBe("x = (-b ± √(b²-4ac))/2a");
  });

  it("sets it, and lets nothing else through", () => {
    const html = mathHtml("**解** $\\frac{1}{2}$\n<img src=x onerror=alert(1)>");
    expect(html).toContain("mfrac");
    expect(html).toContain("<b>解</b>");
    expect(html).not.toContain("<img");
    // Broken LaTeX is shown as it was written.
    expect(mathHtml("$\\frac{1}{$ 之後")).toContain("之後");
    expect(mathHtml("$\\href{javascript:alert(1)}{x}$")).not.toContain("href=");
    expect(mathHtml("1. 一\n2. 二")).toContain('<span class="mk">2.</span>');
    // The drawing of a root is written over several lines.
    const root = mathHtml("第一行\n$\\sqrt{169}$");
    expect(root).toContain("<br>");
    expect(/ d="([^"]*)"/.exec(root)?.[1]).not.toContain("<");
  });
});

describe("text of answers and documents", () => {
  it("reads the Markdown models write", () => {
    const blocks = richText("## 重點\n- **租金** 25,000 元 [1]\n- 押金 [2]\n\n結尾");
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "item", "item", "paragraph"]);
    expect(blocks[1]!.spans.find((s) => s.cite)).toMatchObject({ cite: 1 });
    expect(plainAnswer("## 重點\n- **租金** 25,000 元 [1]")).toBe("重點\n• 租金 25,000 元");
  });

  it("finds the sentence a question is about", () => {
    const pages = [
      { page: 1, text: "本契約自簽訂日起生效。每月租金為新臺幣二萬五千元整。" },
      { page: 2, text: "押金為兩個月租金，於簽約時付清。寵物不得飼養。" },
    ];
    const hits = passagesFor("可以養寵物嗎", pages);
    expect(hits[0]).toMatchObject({ page: 2 });
    expect(hits[0]!.text).toContain("寵物");
    expect(hits[0]!.quote).toBe("寵物不得飼養。");
    expect(hits[0]!.marks).toContain("寵物");
    expect(passagesFor("天氣如何", pages)).toEqual([]);
  });

  it("knows the words a contract uses for a question, in the other script and in English, too", () => {
    const pages = [
      { page: 1, text: "技术服务合同\n本合同服务期限届满前十日内，双方可就续签事宜另行协商。\nArticle 2 Term. From January 1, 2026 to December 31, 2026; renewal may be agreed in writing.\n本合同总金额为人民币 120,000.00 元，甲方按下表分期支付至乙方账户。\n任何一方违反本合同约定的，应支付违约金；给对方造成损失的，还应赔偿。" },
      { page: 2, text: "第1页/共1页" },
    ];
    const end = passagesFor("什麼時候到期？會自動續約嗎？", pages);
    expect(end.map((p) => p.text).join()).toMatch(/续签.*December 31, 2026|December 31, 2026.*续签/);
    expect(passagesFor("要付多少錢？什麼時候付？", pages)[0]!.text).toContain("120,000.00");
    const risk = passagesFor("哪些條款對我不利？", pages);
    expect(risk[0]!.marks).toEqual(expect.arrayContaining(["违约金", "赔偿"]));
    // Suggested questions that only a reader can answer.
    expect(passagesFor("哪一題最難？", pages)).toEqual([]);
    // One line that answers twice is one place, not two that begin alike.
    const term = end.filter((p) => p.text.includes("December 31, 2026"));
    expect(term.map((p) => p.text)).toEqual(["Article 2 Term. From January 1, 2026 to December 31, 2026; renewal may be agreed in writing."]);
    expect(term[0]!.marks).toEqual(expect.arrayContaining(["Term", "renewal"]));
  });

  it("finds the lines of a quote, across a line break", () => {
    const lines = [
      { text: "每月租金為新臺幣二萬", box: [0.1, 0.1, 0.9, 0.13], confidence: 1 },
      { text: "五千元整，於每月五日前付清。", box: [0.1, 0.14, 0.9, 0.17], confidence: 1 },
      { text: "寵物不得飼養。", box: [0.1, 0.2, 0.5, 0.23], confidence: 1 },
    ];
    expect(linesOfQuote("新臺幣二萬五千元整", lines)).toHaveLength(2);
    expect(linesOfQuote("寵物不得飼養", lines)).toHaveLength(1);
  });

  it("lists the dates and amounts of a document", () => {
    const text = "租期自2027年1月1日起，每月租金 NT$25,000，押金 NT$50,000。";
    const f = quickFacts([{ page: 1, text, lines: [{ text, box: [0.1, 0.1, 0.9, 0.2], words: [] }] }], 5);
    expect(f.dates.length).toBeGreaterThan(0);
    expect(f.amounts.map((a) => a.text).join()).toContain("25,000");
  });
});

describe("crops", () => {
  it("shows the lines around a place without leaving the page", () => {
    expect(unionBox([[0.1, 0.2, 0.3, 0.4], [0.2, 0.1, 0.5, 0.3]])).toEqual([0.1, 0.1, 0.5, 0.4]);
    const r = cropAround([[0.05, 0.9, 0.95, 0.95]], { aspect: 1.414, width: 300, maxHeight: 200, minWide: 0.6 });
    expect(r.height).toBeLessThanOrEqual(200);
    // The visible window stays on the page.
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + 300).toBeLessThanOrEqual(r.w + 0.5);
    expect(r.y + r.height).toBeLessThanOrEqual(r.h + 0.5);
  });

  it("stays where the lines begin, unless what is shown lies further in", () => {
    // From where to where the window reaches, in shares of the page's width.
    const seen = (x0: number, x1: number, from?: "left" | "right") => {
      const v = cropAround([[x0, 0.5, x1, 0.52]], { aspect: Math.SQRT1_2, width: 300, maxHeight: 120, minWide: 0.6, ...(from ? { from } : {}) });
      return [v.x / v.w, (v.x + 300) / v.w].map((n) => Math.round(n * 1000) / 1000);
    };
    expect(seen(0.4, 0.5)).toEqual([0.15, 0.75]);
    expect(seen(0.4, 0.5, "left")).toEqual([0.04, 0.64]);
    expect(seen(0.8, 0.9, "left")).toEqual([0.34, 0.94]);
    expect(seen(0, 0.2, "left")).toEqual([0, 0.6]);
    expect(seen(0.4, 0.5, "right")).toEqual([0.36, 0.96]);
    expect(seen(0.1, 0.2, "right")).toEqual([0.06, 0.66]);
    // A whole line fills the window either way.
    expect(seen(0.1, 0.9, "left")).toEqual(seen(0.1, 0.9, "right"));
  });
});
