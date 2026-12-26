/**
 * Formulas in an answer. Models write LaTeX between `$…$`, `$$…$$`, `\(…\)` or `\[…\]`; the engine
 * sets it (`math.html`). `plainMath` is the same in ordinary characters: for the clipboard, screen
 * readers, and until the set version is there.
 */
export type MathPart = { kind: "text"; text: string } | { kind: "math"; tex: string; display: boolean };

/** A lone dollar sign is money: a formula starts and ends without a space and no digit follows it. */
const FORMULA = /(?<!\\)\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$(?=[^\s$,.;，。；])((?:\\.|[^$\\\n])*?)(?<=\S)\$(?!\d)/g;

export function mathParts(raw: string): MathPart[] {
  const text = unswallowed(raw);
  const out: MathPart[] = [];
  let last = 0;
  const say = (s: string) => {
    if (s) out.push({ kind: "text", text: s.replace(/\\\$/g, "$") });
  };
  for (const m of text.matchAll(FORMULA)) {
    const tex = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    if (!tex.trim()) continue;
    say(text.slice(last, m.index));
    out.push({ kind: "math", tex: mended(tex.trim()), display: m[1] !== undefined || m[2] !== undefined });
    last = m.index + m[0].length;
  }
  say(text.slice(last));
  return out;
}

export const hasMath = (text: string): boolean => mathParts(text).some((p) => p.kind === "math");

/** Backslashes that were doubled once too often. */
const mended = (tex: string): string => tex.replace(/(?<!\\)\\\\(?=[a-zA-Z]{2,})/g, "\\");

/** `\frac` whose backslash was read as part of a form feed, and its like. */
const unswallowed = (s: string): string =>
  s
    .replace(/\f(?=rac|orall)/g, "\\f")
    .replace(/\t(?=imes|ext\{|an\b|heta|riangle)/g, "\\t")
    .replace(/[\b](?=eta|ar\{|egin\{|inom|ecause)/g, "\\b")
    .replace(/\r(?=ight|ho\b)/g, "\\r");

const SIGNS: Record<string, string> = {
  times: "×", div: "÷", cdot: "·", ast: "∗", pm: "±", mp: "∓", le: "≤", leq: "≤", leqslant: "≤", ge: "≥", geq: "≥", geqslant: "≥", ne: "≠", neq: "≠", lt: "<", gt: ">",
  approx: "≈", equiv: "≡", sim: "∼", cong: "≅", propto: "∝", circ: "°", degree: "°", angle: "∠", triangle: "△", parallel: "∥", perp: "⊥", infty: "∞", in: "∈", notin: "∉",
  cup: "∪", cap: "∩", subset: "⊂", subseteq: "⊆", emptyset: "∅", varnothing: "∅", forall: "∀", exists: "∃", therefore: "∴", because: "∵",
  to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftrightarrow: "⇔", implies: "⇒", iff: "⇔", uparrow: "↑", downarrow: "↓", rightleftharpoons: "⇌",
  gets: "←", leftrightarrow: "↔", Leftarrow: "⇐", longrightarrow: "⟶", longleftrightarrow: "⟷", mapsto: "↦", oplus: "⊕", otimes: "⊗", setminus: "∖", neg: "¬", land: "∧", lor: "∨", hbar: "ℏ", ell: "ℓ",
  sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇", ldots: "…", dots: "…", cdots: "⋯", vdots: "⋮", quad: " ", qquad: "  ", prime: "′",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  log: "log", ln: "ln", lg: "lg", sin: "sin", cos: "cos", tan: "tan", cot: "cot", lim: "lim", max: "max", min: "min", gcd: "gcd", lcm: "lcm",
};
const UP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ" };
const DOWN: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", n: "ₙ", x: "ₓ", i: "ᵢ" };

const small = (s: string, map: Record<string, string>, mark: string): string => {
  const all = Array.from(s);
  if (all.length && all.every((ch) => map[ch] !== undefined)) return all.map((ch) => map[ch]).join("");
  return mark + (all.length > 1 ? `(${s})` : s);
};
/** `a+b` needs its brackets when it moves into a line, `12` and `ab` don't. */
const tight = (s: string): string => (/^[\p{L}\p{N}.°′²³√⁰-⁹₀-₉]*$/u.test(s) || /^\([^()]*\)$/.test(s) ? s : `(${s})`);

function plainTex(tex: string): string {
  let s = tex
    .replace(/\\(?:left|right|big|Big|bigg|Bigg|displaystyle|limits|nolimits)(?![a-zA-Z])\s*/g, "")
    .replace(/\\(?:begin|end)\{[^{}]*\}(?:\{[^{}]*\})?/g, "")
    .replace(/\\(?:,|;|:|!|>| )/g, " ")
    .replace(/\\\\(?:\[[^\]]*\])?/g, "\n")
    .replace(/\\([%$#&_{}])/g, (_, ch: string) => (ch === "{" ? "\uE010" : ch === "}" ? "\uE011" : ch === "&" ? "\uE012" : ch === "_" ? "\uE013" : ch))
    .replace(/&/g, "")
    .replace(/\^\s*(?:\\circ|\{\s*\\circ\s*\})/g, "°")
    .replace(/'/g, "′");
  // From the inside out: each round removes the innermost pairs of braces.
  for (let i = 0; i < 12 && /[{}]/.test(s); i++) {
    const before = s;
    s = s
      .replace(/\\(?:text|textbf|textit|mathrm|mathbf|mathit|mathsf|mathbb|mathcal|operatorname|boxed|underline|overline|bar|vec|hat|widehat|boldsymbol|bm|mbox)\s*\{([^{}]*)\}/g, "$1")
      .replace(/\\[dtc]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a: string, b: string) => `${tight(signs(a))}/${tight(signs(b))}`)
      .replace(/\\sqrt\s*(?:\[([^\][{}]*)\])?\s*\{([^{}]*)\}/g, (_, n: string | undefined, x: string) => `${n ? small(n, UP, "") : ""}√${tight(signs(x))}`)
      .replace(/\^\s*\{([^{}]*)\}/g, (_, x: string) => small(signs(x), UP, "^"))
      .replace(/_\s*\{([^{}]*)\}/g, (_, x: string) => small(signs(x), DOWN, "_"));
    if (s === before) s = s.replace(/\{([^{}]*)\}/g, "$1");
    if (s === before) s = s.replace(/[{}]/g, "");
  }
  s = s.replace(/\\[dtc]?frac\s*(\d)\s*(\d)/g, "$1/$2").replace(/\\sqrt\s*(\w)/g, "√$1");
  s = signs(s)
    .replace(/\^\s*(\S)/g, (_, x: string) => small(x, UP, "^"))
    .replace(/_\s*(\S)/g, (_, x: string) => small(x, DOWN, "_"));
  return s.replace(/\uE010/g, "{").replace(/\uE011/g, "}").replace(/\uE012/g, "&").replace(/\uE013/g, "_").replace(/[ \t]{2,}/g, " ").trim();
}

/** These belong to what follows them. */
const PREFIX = new Set(["angle", "triangle", "neg"]);

const signs = (s: string): string =>
  s
    .replace(/\\([a-zA-Z]+)([ \t]?)/g, (_, name: string, space: string) => {
      const sign = SIGNS[name] ?? name;
      return /^[a-z]{2,}$/.test(sign) ? `${sign} ` : PREFIX.has(name) ? sign : sign + space;
    })
    .trimEnd();

export const plainMath = (text: string): string => mathParts(text).map((p) => (p.kind === "text" ? p.text : plainTex(p.tex))).join("");
