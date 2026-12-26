import type { DocPage } from "@freedomscan/ocr";
import katex from "katex";
import { describe, expect, it } from "vitest";
import { cleanLatex } from "../freedomscan/packages/ocr/src/formula/latex.ts";
import { TOKENS } from "../freedomscan/packages/ocr/src/formula/tokens.ts";
import { chooseFormulaReader, registerFormulaReader, type FormulaReader } from "../src/lib/formula/engine.ts";
import { formulasToDocx } from "../src/lib/formula/docx.ts";
import { findFormulas, snapTo } from "../src/lib/formula/find.ts";
import { insertSign, nextGap, shownTex, SIGNS, tidyTex } from "../src/lib/formula/latex.ts";
import { parseXml, toOmml } from "../src/lib/formula/omml.ts";

const ml = (tex: string): string => /<math[\s\S]*<\/math>/.exec(katex.renderToString(tex, { output: "mathml", displayMode: true }))![0];
/** Tags with their texts, without the looks: "f(num(a)den(b))". */
const plain = (tex: string): string => {
  const say = (n: ReturnType<typeof parseXml>): string => (n.tag === "m:t" ? n.text : /Pr$/.test(n.tag) ? n.kids.map((k) => (k.tag === "m:chr" || k.tag === "m:begChr" || k.tag === "m:endChr" ? k.at["m:val"] : "")).join("") : n.tag === "m:r" || n.tag === "" ? n.kids.map(say).join("") : `${n.tag.slice(2)}[${n.kids.map(say).join("")}]`);
  return say(parseXml(toOmml(ml(tex)))).replaceAll("\u200b", "");
};

describe("formulas for Word", () => {
  it("keeps the structure", () => {
    expect(plain("\\frac{a}{b}")).toBe("f[num[a]den[b]]");
    expect(plain("x_i^2+\\sqrt[3]{x}")).toBe("sSubSup[e[x]sub[i]sup[2]]+rad[deg[3]e[x]]");
    // A sum takes along what is added up, and stops at the next sign.
    expect(plain("\\sum_{i=1}^n a_i b = \\int f(x)dx + C")).toBe("nary[∑sub[i=1]sup[n]e[sSub[e[a]sub[i]]b]]=nary[∫sub[]sup[]e[f(x)dx]]+C");
    expect(plain("\\left(\\frac{a}{b}\\right]")).toBe("d[(]e[f[num[a]den[b]]]]");
    expect(plain("\\begin{cases}x\\\\y\\end{cases}")).toBe("d[{e[m[mr[e[x]]mr[e[y]]]]]");
    expect(plain("\\sin 2x + \\lim_{x\\to0}y")).toBe("func[fName[sin]e[2x]]+func[fName[limLow[e[lim]lim[x→0]]]e[y]]");
    expect(plain("\\vec{v}\\overline{AB}")).toBe("acc[\u20d7e[v]]bar[e[AB]]");
    // Nothing that Word would show as an empty frame.
    expect(toOmml(ml("\\begin{aligned}x&=1\\\\&=2\\end{aligned}"))).not.toContain("<m:e/>");
    expect(toOmml(ml("a<b\\;\\text{if }c"))).toContain("&lt;");
  });
  it("is a Word file", () => {
    const bytes = formulasToDocx([ml("E=mc^2"), ml("a")]);
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith("PK")).toBe(true);
    expect(text.match(/<m:oMath>/g)).toHaveLength(2);
  });
});

/** A page whose letters are all as wide as each other. */
const page = (...rows: [text: string, x: number, y: number][]): DocPage => {
  const lines = rows.map(([text, x, y]) => {
    const own = Array.from(text);
    const w = own.length * 20;
    const quad = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + 30 }, { x, y: y + 30 }];
    return { text, quad, bounds: [x, y, x + w, y + 30], confidence: 1, vertical: false, spans: own.flatMap((_, i) => [i / own.length, (i + 1) / own.length]), scores: own.map(() => 1) };
  });
  return { page: 1, width: 1000, height: 1400, rotation: 0, vertical: false, blocks: [], lines, languages: [], confidence: 1 } as unknown as DocPage;
};
/** What stands in the frames, letter by letter. */
const framed = (...rows: Parameters<typeof page>): string[] =>
  findFormulas(page(...rows)).map((b) =>
    rows
      .map(([text, x, y]) => (y + 15 > b[1] * 1400 && y + 15 < b[3] * 1400 ? Array.from(text).filter((_, i) => x + i * 20 + 10 > b[0] * 1000 && x + i * 20 + 10 < b[2] * 1000).join("") : ""))
      .filter(Boolean)
      .join("|"),
  );

describe("formulas on a page", () => {
  it("are told from the words around them", () => {
    expect(framed(["1. 定义：F(x) =∫f(t) dt", 50, 100])).toEqual(["F(x) =∫f(t) dt"]);
    expect(framed(["B. (a²)³ = a⁵", 50, 100], ["2. so y = 3x + 1 holds", 50, 200])).toEqual(["(a²)³ = a⁵", "y = 3x + 1"]);
    expect(framed(["f*g → F·G (very important!)", 50, 100])).toEqual(["f*g → F·G"]);
    expect(framed(["若∠ACB=90°，则 AB =", 50, 100])).toEqual(["∠ACB=90°"]);
    expect(framed(["2026-11-20 10:30", 50, 100], ["80 g/m² A4", 50, 200], ["3, 5, 7", 50, 300], ["N/A  AB-12-34", 50, 400], ["第1-6讲", 50, 500])).toEqual([]);
  });
  it("are put together from numerator and denominator", () => {
    expect(framed(["x =", 50, 118], ["a + b", 130, 100], ["2c", 160, 138])).toEqual(["x =|a + b|2c"]);
    // Two equations below each other stay two.
    expect(framed(["y = 2x", 50, 100], ["z = 3x", 50, 138])).toEqual(["y = 2x", "z = 3x"]);
  });
  it("standing alone are complete, even where nothing was read", () => {
    /** Frames in px, for lines as above and pieces of ink. */
    const find = (rows: Parameters<typeof page>, ink: readonly [number, number, number, number][]) => findFormulas(page(...rows), ink.map(([x0, y0, x1, y1]) => [x0 / 1000, y0 / 1400, x1 / 1000, y1 / 1400])).map(([x0, y0, x1, y1]) => [x0 * 1000, y0 * 1400, x1 * 1000, y1 * 1400]);
    // The ∑ and its limits were not read: one frame from the sign to the end of the fraction.
    const sum = find([["k² =", 140, 205], ["n(n+1)", 240, 185], ["6", 290, 225]], [[90, 195, 128, 245], [102, 172, 114, 184], [92, 250, 126, 266], [236, 219, 364, 222]]);
    expect(sum).toHaveLength(1);
    const [x0, y0, x1, y1] = sum[0]!;
    expect([x0! < 90 && x0! > 70, y0! < 172 && y0! > 160, x1! > 364 && x1! < 385, y1! > 266 && y1! < 280]).toEqual([true, true, true, true]);
    // Numbers between tall brackets are a matrix; between the lines of a table with words they are not.
    const brackets: [number, number, number, number][] = [[180, 295, 188, 375], [290, 295, 298, 375]];
    expect(find([["1", 200, 300], ["0", 260, 300], ["0", 200, 340], ["1", 260, 340]], brackets)).toHaveLength(1);
    expect(find([["Amount due", 200, 300], ["Rate", 420, 300], ["Paid", 200, 340], ["30%", 420, 340], ["70%", 420, 380]], [[180, 295, 184, 415], [510, 295, 514, 415]])).toEqual([]);
    // Two sums below each other are two.
    expect(find([["7-2=5", 200, 500], ["3×3=9", 200, 536]], [[202, 504, 216, 526], [202, 540, 216, 562]])).toHaveLength(2);
  });
  it("take a frame drawn by hand to the ink", () => {
    const [x0, y0, x1, y1] = snapTo([0.1, 0.1, 0.5, 0.2], [[0.2, 0.12, 0.25, 0.16], [0.4, 0.13, 0.52, 0.16], [0.05, 0.1, 0.11, 0.2]], 1.4);
    expect([x0 > 0.19 && x0 < 0.2, y0 > 0.11 && y0 < 0.12, x1 > 0.52 && x1 < 0.54, y1 > 0.16 && y1 < 0.17]).toEqual([true, true, true, true]);
    expect(snapTo([0.1, 0.1, 0.2, 0.2], [], 1.4)).toEqual([0.1, 0.1, 0.2, 0.2]);
    // A stroke through the line takes the exponent along, not the line above.
    const struck = snapTo([0.15, 0.139, 0.55, 0.142], [[0.2, 0.12, 0.25, 0.16], [0.26, 0.112, 0.27, 0.13], [0.3, 0.125, 0.5, 0.155], [0.2, 0.06, 0.5, 0.09]], 1.4);
    expect(struck.map((v) => Math.round(v * 100))).toEqual([19, 11, 51, 16]);
    // The feet of the line above stay out of the picture; an index that fits in stays in it.
    const close = snapTo([0.15, 0.198, 0.55, 0.245], [[0.2, 0.2, 0.5, 0.24], [0.2, 0.17, 0.3, 0.199], [0.4, 0.2405, 0.41, 0.2425]], 1.4);
    expect(close[1] > 0.199 && close[1] <= 0.2 && close[3] > 0.2425).toBe(true);
  });
});

describe("typing LaTeX", () => {
  it("puts signs in with the cursor in the right place", () => {
    const type = (text: string, start: number, end: number, sign: string) => {
      const r = insertSign({ text, start, end }, sign);
      return `${r.text.slice(0, r.start)}|${r.text.slice(r.start)}`;
    };
    expect(type("x", 1, 1, "^{#}|")).toBe("x^{|}");
    expect(type("a+b", 0, 3, "\\frac{#}{|}")).toBe("\\frac{a+b}{|}");
    expect(type("ab", 1, 1, "\\pi ")).toBe("a\\pi |b");
    expect(type("x", 0, 1, "\\left|#\\right||")).toBe("\\left|x\\right||");
    expect(nextGap("\\frac{a}{}", 0)).toBe(9);
    expect(nextGap("a", 0)).toBe(null);
  });
  it("knows how each sign is set", () => {
    for (const s of SIGNS) expect(() => katex.renderToString(insertSign({ text: "", start: 0, end: 0 }, s.put).text.replaceAll("{}", "{a}").replace(/^(?=[_^])/, "x"))).not.toThrow();
  });
  it("leaves out the end of the sentence", () => {
    expect(tidyTex(" x=2 ,\\; ")).toBe("x=2");
    expect(tidyTex("\\left\\{x\\right.")).toBe("\\left\\{x\\right.");
    // No half of a space, no half of a line break.
    expect(tidyTex("x=2\\ .")).toBe("x=2");
    expect(tidyTex("x\\\\ ,")).toBe("x\\\\");
    expect(shownTex("a\\\\bc")).toBe("$$a\\\\ bc$$");
  });
});

describe("formulas read on the phone", () => {
  /** What the screen, MathML and Word need. */
  const drawn = (tex: string): boolean => {
    try {
      katex.renderToString(tex, { displayMode: true, throwOnError: true, strict: false });
      return true;
    } catch {
      return false;
    }
  };
  it("can always be drawn, whatever the network says", () => {
    // Tokens in any order, more often those that need a partner.
    let seed = 7;
    const next = (n: number): number => Math.floor(((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * n);
    const hard = ["{", "}", "^", "_", "&", "\\\\ ", "\\left(", "\\right)", "\\left\\{", "\\right.", "\\begin{array}{ll}", "\\end{array}", "\\begin{matrix}", "\\end{matrix}", "\\frac", "\\sqrt", "[", "]", "'", "\\hat", "\\mathrm", "\\text", "\\over", "\\not", "\\big", "\\root", "\\of", "\\substack", "\\prime", "x", "2", "=", "+"];
    const bad: string[] = [];
    for (let i = 0; i < 6000; i++) {
      const raw = Array.from({ length: 3 + next(24) }, () => (next(3) > 0 ? hard[next(hard.length)]! : TOKENS[next(TOKENS.length)]!)).join(next(2) ? " " : "");
      const tex = cleanLatex(raw);
      if (!drawn(tex) || /\n/.test(tex)) bad.push(`${raw}  →  ${tex}`);
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });
  it("are used without an account, and for private documents before it", () => {
    const reader = (id: string, offline: boolean): FormulaReader => ({ id, offline, read: async () => [] });
    const [phone, account] = [reader("formula", true), reader("account", false)];
    registerFormulaReader(phone);
    const choose = (o: { account?: FormulaReader; there: boolean; isPrivate?: boolean }) => chooseFormulaReader({ account: o.account ?? null, ready: () => o.there, isPrivate: o.isPrivate ?? false })?.id ?? null;
    expect([choose({ there: false }), choose({ there: true }), choose({ there: true, account }), choose({ there: true, account, isPrivate: true })]).toEqual([null, "formula", "account", "formula"]);
  });
});
