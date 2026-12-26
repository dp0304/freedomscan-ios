/** Writing LaTeX with thumbs: signs that go in with the cursor in the right place, and the text as it is kept. */

/** One key. `put`: `#` is where the cursor goes, or what was selected; then `|` is where the cursor goes. */
export interface Sign {
  show: string;
  put: string;
}

/** What people need first comes first. */
export const SIGNS: readonly Sign[] = [
  { show: "x²", put: "^{#}|" },
  { show: "x₂", put: "_{#}|" },
  { show: "a⁄b", put: "\\frac{#}{|}" },
  { show: "√", put: "\\sqrt{#}|" },
  { show: "( )", put: "\\left(#\\right)|" },
  { show: "×", put: "\\times " },
  { show: "÷", put: "\\div " },
  { show: "·", put: "\\cdot " },
  { show: "±", put: "\\pm " },
  { show: "≤", put: "\\le " },
  { show: "≥", put: "\\ge " },
  { show: "≠", put: "\\ne " },
  { show: "≈", put: "\\approx " },
  { show: "∞", put: "\\infty " },
  { show: "π", put: "\\pi " },
  { show: "∑", put: "\\sum_{#}^{|}" },
  { show: "∫", put: "\\int_{#}^{|}" },
  { show: "lim", put: "\\lim_{#}|" },
  { show: "→", put: "\\to " },
  { show: "⇒", put: "\\Rightarrow " },
  { show: "∂", put: "\\partial " },
  { show: "°", put: "^{\\circ}" },
  { show: "α", put: "\\alpha " },
  { show: "β", put: "\\beta " },
  { show: "γ", put: "\\gamma " },
  { show: "θ", put: "\\theta " },
  { show: "λ", put: "\\lambda " },
  { show: "μ", put: "\\mu " },
  { show: "ρ", put: "\\rho " },
  { show: "σ", put: "\\sigma " },
  { show: "τ", put: "\\tau " },
  { show: "φ", put: "\\varphi " },
  { show: "ω", put: "\\omega " },
  { show: "Δ", put: "\\Delta " },
  { show: "Ω", put: "\\Omega " },
  { show: "∈", put: "\\in " },
  { show: "∠", put: "\\angle " },
  { show: "△", put: "\\triangle " },
  { show: "∥", put: "\\parallel " },
  { show: "⊥", put: "\\perp " },
  { show: "x̄", put: "\\overline{#}|" },
  { show: "x⃗", put: "\\vec{#}|" },
  { show: "|x|", put: "\\left|#\\right||" },
  { show: "{", put: "\\begin{cases} # \\\\ | \\end{cases}" },
  { show: "[ ]", put: "\\begin{bmatrix} # & | \\\\ & \\end{bmatrix}" },
];

export interface Typed {
  text: string;
  start: number;
  end: number;
}

export function insertSign(now: Typed, put: string): Typed {
  const chosen = now.text.slice(now.start, now.end);
  const hole = put.indexOf("#");
  // The last bar is the cursor's: `\left|` has one of its own.
  const bar = hole < 0 ? -1 : put.lastIndexOf("|");
  const plain = bar < 0 ? put : put.slice(0, bar) + put.slice(bar + 1);
  const made = plain.replace("#", () => chosen);
  const at = hole < 0 ? made.length : chosen === "" ? hole : bar < 0 ? made.length : bar - 1 + chosen.length;
  const text = now.text.slice(0, now.start) + made + now.text.slice(now.end);
  const caret = now.start + at;
  return { text, start: caret, end: caret };
}

/** The next empty pair of braces behind the cursor, from the start again after the last. */
export function nextGap(text: string, from: number): number | null {
  const at = text.indexOf("{}", from);
  const hit = at >= 0 ? at : text.indexOf("{}");
  return hit < 0 ? null : hit + 1;
}

/** Without the comma or full stop of the sentence it stood in. */
export const tidyTex = (tex: string): string =>
  tex
    .trim()
    .replace(/(?:(?<!\\)\\[,;:!\s]|[\s,;，。；、]|(?<!\\right|\\left)\.)+$/u, "")
    .trim();

/** As `MathText` takes it. A new line right before letters would be read as a doubled backslash. */
export const shownTex = (tex: string): string => `$$${tex.replace(/\\\\(?=[a-zA-Z])/g, "\\\\ ")}$$`;
