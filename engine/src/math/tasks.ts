/** Text with formulas → HTML, for the page `assets/engine/formulas.html` (its style and fonts) and for printing. */
import katex from "katex";
import { mathParts } from "../../../src/lib/ai/math.ts";
import { richText, type RichSpan } from "../../../src/lib/ai/rich.ts";
import type { Task } from "../runtime.ts";

const escaped = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Stands for formula number n while the text around it is read as Markdown. */
const HOLE = /\uE000(\d+)\uE001/g;

export function mathHtml(text: string): string {
  const set: string[] = [];
  const holes = mathParts(text)
    .map((p) => {
      if (p.kind === "text") return p.text;
      set.push(katex.renderToString(p.tex, { displayMode: p.display, throwOnError: false, errorColor: "currentColor", strict: "ignore", trust: false, output: "html", maxExpand: 300 }));
      return `\uE000${set.length - 1}\uE001`;
    })
    .join("");
  const spans = (list: readonly RichSpan[]) =>
    list
      .map((s) => {
        // Line breaks first: the drawn signs of a formula (a root) have some of their own.
        const inner = escaped(s.text).replace(/\n/g, "<br>").replace(HOLE, (_, n: string) => set[Number(n)] ?? "");
        return s.bold ? `<b>${inner}</b>` : inner;
      })
      .join("");
  return richText(holes)
    .map((b) => (b.kind === "item" ? `<div class="li" style="margin-left:${b.level * 16}px"><span class="mk">${escaped(b.mark)}</span><div>${spans(b.spans)}</div></div>` : `<p${b.kind === "heading" ? ' class="hd"' : ""}>${spans(b.spans)}</p>`))
    .join("");
}

/** A formula as MathML, or the place where its LaTeX stops making sense. */
export type MathMl = { ml: string } | { at: number };

function mathMl(tex: string): MathMl {
  try {
    const page = katex.renderToString(tex, { displayMode: true, throwOnError: true, strict: "ignore", trust: false, output: "mathml", maxExpand: 300 });
    // KaTeX keeps the LaTeX inside as a note; programs that don't know notes would show it.
    const ml = (/<math[\s\S]*<\/math>/.exec(page)?.[0] ?? "").replace(/<annotation[\s\S]*?<\/annotation>/g, "").replace(/<\/?semantics>/g, "");
    return { ml };
  } catch (e) {
    const at = (e as { position?: unknown }).position;
    return { at: typeof at === "number" ? at : tex.length };
  }
}

export const mathTasks = {
  "math.html": (p: { texts: string[] }): string[] => p.texts.map(mathHtml),
  "math.ml": (p: { tex: string[] }): MathMl[] => p.tex.map(mathMl),
} satisfies Record<string, Task<never, unknown>>;

export type MathTasks = typeof mathTasks;
