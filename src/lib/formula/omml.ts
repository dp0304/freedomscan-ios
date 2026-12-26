/**
 * MathML → the formulas of Word (OMML), which people can go on editing there. The MathML comes from
 * KaTeX (`math.ml` in the engine): presentation markup, well-formed, nothing to repair.
 *
 *   const omml = toOmml("<math …>…</math>");      // the inside of <m:oMath>
 */
export interface XmlNode {
  tag: string;
  at: Record<string, string>;
  kids: XmlNode[];
  text: string;
}

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0" };
const decoded = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => (e[0] === "#" ? String.fromCodePoint(/^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))) : (NAMED[e] ?? all)));

export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: "", at: {}, kids: [], text: "" };
  const open = [root];
  for (const m of xml.matchAll(/<(\/)?([\w:-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/)?>|([^<]+)/g)) {
    const top = open[open.length - 1]!;
    if (m[5] !== undefined) {
      top.text += decoded(m[5]);
      continue;
    }
    if (m[1]) {
      if (open.length > 1) open.pop();
      continue;
    }
    const node: XmlNode = { tag: m[2]!, at: Object.fromEntries([...m[3]!.matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1]!, decoded(a[2]!)])), kids: [], text: "" };
    top.kids.push(node);
    if (!m[4]) open.push(node);
  }
  return root;
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Signs that carry their limits. */
const LARGE = new Set("∑∏∐∫∬∭⨌∮∯∰⋀⋁⋂⋃⨀⨁⨂⨄⨆");
/** Function application and its invisible relatives. */
const UNSEEN = /[\u2061-\u2064]/g;
const RELATION = /^[=≠≈≡<>≤≥≪≫∼≃≅∝→←↔⇒⇐⇔∈∉⊂⊆⊃⊇∣∥⊥,;:]$/;
const ADDED = /^[+\-−±∓]$/;
const OPEN = new Set("([{⟨⌊⌈");
const CLOSE = new Set(")]}⟩⌋⌉");
/** What stands over a letter → the combining sign Word uses. */
const ACCENT: Record<string, string> = { "^": "\u0302", "ˆ": "\u0302", "~": "\u0303", "˜": "\u0303", "ˉ": "\u0305", "¯": "\u0305", "˙": "\u0307", "¨": "\u0308", "⃛": "\u20db", "⃗": "\u20d7", "→": "\u20d7", "←": "\u20d6", "↔": "\u20e1", "ˇ": "\u030c", "˘": "\u0306", "ˊ": "\u0301", "´": "\u0301", "ˋ": "\u0300", "`": "\u0300", "˚": "\u030a" };
const SCRIPT: Record<string, string> = { "double-struck": "double-struck", script: "script", "bold-script": "script", fraktur: "fraktur", "bold-fraktur": "fraktur", "sans-serif": "sans-serif", "bold-sans-serif": "sans-serif", "sans-serif-italic": "sans-serif", monospace: "monospace" };

const FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';
const run = (text: string, look: string): string => (text === "" ? "" : `<m:r>${look ? `<m:rPr>${look}</m:rPr>` : ""}${FONT}<m:t xml:space="preserve">${esc(text)}</m:t></m:r>`);
/** Word frames what is empty, and a sign at the beginning of a cell has to have something before it. */
const NOTHING = run("\u200b", "<m:nor/>");
const box = (tag: string, inner: string): string => (inner ? `<m:${tag}>${inner}</m:${tag}>` : `<m:${tag}/>`);

/** Groups that only change how something looks. */
const bare = (n: XmlNode): XmlNode => ((n.tag === "mrow" || n.tag === "mstyle" || n.tag === "mpadded") && n.kids.length === 1 ? bare(n.kids[0]!) : n);
const signOf = (n: XmlNode | undefined): string => {
  const b = n && bare(n);
  return b?.tag === "mo" ? b.text.replace(UNSEEN, "").trim() : "";
};
const isApplied = (n: XmlNode | undefined): boolean => n?.tag === "mo" && n.text.length > 0 && n.text.replace(UNSEEN, "").trim() === "";
/** `sin`, or `lim` and `sin²`, whose sign for "of" is inside. Where what they are applied to begins; -1: no function. */
function applies(kids: readonly XmlNode[], i: number): number {
  if (isApplied(kids[i + 1])) return i + 2;
  const base = /^m(sub|sup|subsup|under|over|underover)$/.test(kids[i]!.tag) ? kids[i]!.kids[0] : undefined;
  return base?.tag === "mrow" && isApplied(base.kids[base.kids.length - 1]) ? i + 1 : -1;
}

function lettersOf(n: XmlNode): string {
  const text = n.text.replace(UNSEEN, "").replace(/\s+/g, (s) => (n.tag === "mtext" ? s : ""));
  if (n.tag === "mtext") return run(text, "<m:nor/>");
  const v = n.at["mathvariant"] ?? "";
  const script = SCRIPT[v] ? `<m:scr m:val="${SCRIPT[v]}"/>` : "";
  const bold = v.startsWith("bold");
  const upright = n.tag !== "mi" || v === "normal" || v === "bold" || (v === "" && Array.from(text).length > 1) || (script !== "" && !v.includes("italic"));
  return run(text, `${script}<m:sty m:val="${bold ? (upright ? "b" : "bi") : upright ? "p" : "i"}"/>`);
}

/** ∑ with what stands under and over it. */
function largeOf(n: XmlNode): { sign: string; below?: XmlNode; above?: XmlNode; beside: boolean } | null {
  const b = bare(n);
  if (LARGE.has(signOf(b))) return { sign: signOf(b), beside: true };
  if (!/^m(sub|sup|subsup|under|over|underover)$/.test(b.tag) || !LARGE.has(signOf(b.kids[0]))) return null;
  const beside = b.tag.startsWith("msu");
  const [, x, y] = b.kids;
  if (b.tag === "msup" || b.tag === "mover") return { sign: signOf(b.kids[0]), above: x!, beside };
  return { sign: signOf(b.kids[0]), below: x!, ...(y ? { above: y } : {}), beside };
}

/** The first of `kids` from `at` on that is not part of a term any more. */
function endOfTerm(kids: readonly XmlNode[], at: number, stop: (sign: string, n: XmlNode, first: boolean) => boolean): number {
  let deep = 0;
  for (let i = at; i < kids.length; i++) {
    const s = signOf(kids[i]);
    if (OPEN.has(s)) deep++;
    else if (CLOSE.has(s)) {
      if (deep === 0) return i;
      deep--;
    } else if (deep === 0 && stop(s, kids[i]!, i === at)) return i;
  }
  return kids.length;
}

function row(kids: readonly XmlNode[]): string {
  let out = "";
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i]!;
    const large = largeOf(n);
    if (large) {
      // What is added up reaches to the next relation or sign of the same rank. Word shows an empty frame where nothing is.
      const end = endOfTerm(kids, i + 1, (s, _n, first) => RELATION.test(s) || (!first && ADDED.test(s)));
      const { sign, below, above, beside } = large;
      out += `<m:nary><m:naryPr><m:chr m:val="${sign}"/><m:limLoc m:val="${beside ? "subSup" : "undOvr"}"/>${below ? "" : '<m:subHide m:val="1"/>'}${above ? "" : '<m:supHide m:val="1"/>'}</m:naryPr>${box("sub", below ? one(below) : "")}${box("sup", above ? one(above) : "")}${box("e", row(kids.slice(i + 1, end)))}</m:nary>`;
      i = end - 1;
      continue;
    }
    if (isApplied(n)) continue;
    let from = applies(kids, i);
    if (from >= 0 && from < kids.length) {
      // A thin blank after the name is Word's own business.
      while (kids[from]?.tag === "mspace") from++;
      const end = endOfTerm(kids, from, (s, k, first) => k.tag === "mspace" || (s !== "" && !(first && ADDED.test(s))) || (!first && applies(kids, kids.indexOf(k)) >= 0));
      out += `<m:func><m:fName>${one(n)}</m:fName>${box("e", row(kids.slice(from, end)))}</m:func>`;
      i = end - 1;
      continue;
    }
    out += one(n);
  }
  return out;
}

const fenced = (n: XmlNode | undefined): boolean => n?.tag === "mo" && n.at["fence"] === "true";
const fraction = (n: XmlNode): string => `<m:f>${/^0/.test(n.at["linethickness"] ?? "") ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ""}<m:num>${one(n.kids[0])}</m:num><m:den>${one(n.kids[1])}</m:den></m:f>`;

function table(n: XmlNode): string {
  const rows = n.kids.filter((r) => r.tag === "mtr" || r.tag === "mlabeledtr").map((r) => r.kids.filter((c) => c.tag === "mtd"));
  const wide = Math.max(1, ...rows.map((r) => r.length));
  const sides = (n.at["columnalign"] ?? "").split(/\s+/).filter(Boolean);
  // Equations below each other are a table without room between its columns.
  const close = /^0(\.0+)?em/.test(n.at["columnspacing"] ?? "");
  const columns = Array.from({ length: wide }, (_, i) => `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${sides[i] ?? sides[sides.length - 1] ?? "center"}"/></m:mcPr></m:mc>`).join("");
  return `<m:m><m:mPr><m:plcHide m:val="1"/>${close ? '<m:cGpRule m:val="3"/><m:cGp m:val="60"/>' : ""}<m:mcs>${columns}</m:mcs></m:mPr>${rows.map((r) => `<m:mr>${Array.from({ length: wide }, (_, i) => box("e", (r[i] && row(r[i]!.kids)) || NOTHING)).join("")}</m:mr>`).join("")}</m:m>`;
}

function one(n: XmlNode | undefined): string {
  if (!n) return "";
  const [a, b, c] = n.kids;
  switch (n.tag) {
    case "mi":
    case "mn":
    case "mo":
    case "mtext":
      return lettersOf(n);
    case "mspace": {
      const em = Number.parseFloat(n.at["width"] ?? "0") || 0;
      return em >= 1.5 ? run("\u2003\u2003", "<m:nor/>") : em >= 0.7 ? run("\u2003", "<m:nor/>") : em > 0.2 ? run("\u2005", "<m:nor/>") : em > 0 ? run("\u2009", "<m:nor/>") : "";
    }
    case "mfrac":
      return fraction(n);
    case "msqrt":
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${box("e", row(n.kids))}</m:rad>`;
    case "mroot":
      return `<m:rad>${box("deg", one(b))}${box("e", one(a))}</m:rad>`;
    case "msup":
      return `<m:sSup>${box("e", one(a))}${box("sup", one(b))}</m:sSup>`;
    case "msub":
      return `<m:sSub>${box("e", one(a))}${box("sub", one(b))}</m:sSub>`;
    case "msubsup":
      return `<m:sSubSup>${box("e", one(a))}${box("sub", one(b))}${box("sup", one(c))}</m:sSubSup>`;
    case "mover":
    case "munder": {
      const over = n.tag === "mover";
      const sign = signOf(b);
      if (/^[‾_¯]$/.test(sign) && (n.at["accent"] === "true" || n.at["accentunder"] === "true")) return `<m:bar><m:barPr><m:pos m:val="${over ? "top" : "bot"}"/></m:barPr>${box("e", one(a))}</m:bar>`;
      if (/^[⏞⏟⎴⎵]$/.test(sign)) return `<m:groupChr><m:groupChrPr><m:chr m:val="${sign}"/><m:pos m:val="${over ? "top" : "bot"}"/><m:vertJc m:val="${over ? "bot" : "top"}"/></m:groupChrPr>${box("e", one(a))}</m:groupChr>`;
      if (over && n.at["accent"] === "true" && ACCENT[sign]) return `<m:acc><m:accPr><m:chr m:val="${ACCENT[sign]}"/></m:accPr>${box("e", one(a))}</m:acc>`;
      return over ? `<m:limUpp>${box("e", one(a))}${box("lim", one(b))}</m:limUpp>` : `<m:limLow>${box("e", one(a))}${box("lim", one(b))}</m:limLow>`;
    }
    case "munderover":
      return `<m:limUpp><m:e><m:limLow>${box("e", one(a))}${box("lim", one(b))}</m:limLow></m:e>${box("lim", one(c))}</m:limUpp>`;
    case "mtable":
      return table(n);
    case "menclose":
      return /box/.test(n.at["notation"] ?? "") ? `<m:borderBox>${box("e", row(n.kids))}</m:borderBox>` : row(n.kids);
    case "mphantom":
      return `<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr>${box("e", row(n.kids))}</m:phant>`;
    case "annotation":
    case "annotation-xml":
      return "";
    default: {
      if (n.tag === "mrow" && !a) return NOTHING;
      if (n.tag !== "mrow" || !fenced(a)) return row(n.kids);
      const last = n.kids[n.kids.length - 1];
      const closed = n.kids.length > 1 && fenced(last);
      return `<m:d><m:dPr><m:begChr m:val="${esc(signOf(a))}"/><m:endChr m:val="${closed ? esc(signOf(last)) : ""}"/></m:dPr>${box("e", row(n.kids.slice(1, closed ? -1 : undefined)))}</m:d>`;
    }
  }
}

export const toOmml = (mathml: string): string => row(parseXml(mathml).kids);
