/** A styled document as pages to print, in one of six looks. No scripts, no files: one string. */
import type { StyledBlock, StyledDocument } from "@freedomscan/ai";
import { columnShares } from "./styled.ts";

export const LOOKS = ["clean", "classic", "band", "warm", "official", "compact"] as const;
export type SheetLook = (typeof LOOKS)[number];
export const isLook = (v: unknown): v is SheetLook => LOOKS.includes(v as SheetLook);
export type TextSize = "small" | "normal" | "large";
export const isTextSize = (v: unknown): v is TextSize => v === "small" || v === "normal" || v === "large";

export interface SheetOptions {
  look: SheetLook;
  size: TextSize;
  lang: string;
  paper: "a4" | "letter";
}

/** What Word takes over from a look. */
export const WORD_LOOK: Record<SheetLook, { accent: string; serif: boolean; size: number }> = {
  clean: { accent: "1D2433", serif: false, size: 11 },
  classic: { accent: "111111", serif: true, size: 11.5 },
  band: { accent: "1F47C6", serif: false, size: 11 },
  warm: { accent: "9A4B1F", serif: false, size: 11 },
  official: { accent: "000000", serif: true, size: 12 },
  compact: { accent: "0F766E", serif: false, size: 9.5 },
};
export const SIZES: Record<TextSize, number> = { small: 0.9, normal: 1, large: 1.28 };

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isCjk = (s: string): boolean => (s.match(/[\u2e80-\u9fff\uac00-\ud7af]/g)?.length ?? 0) > s.length * 0.2;

const SANS = `system-ui,-apple-system,Roboto,"PingFang TC","PingFang SC","Noto Sans CJK TC","Noto Sans CJK SC","Noto Sans",sans-serif`;
const SERIF = `"Noto Serif","Songti TC","Songti SC","Noto Serif CJK TC","Noto Serif CJK SC","Times New Roman",serif`;

const BASE = `
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-text-size-adjust:none;text-size-adjust:none}
body{margin:0;overflow-wrap:anywhere;line-break:strict}
h1,h2,h3{break-after:avoid;break-inside:avoid;line-height:1.36;margin:0;text-wrap:balance}
p{margin:0 0 .62em;orphans:2;widows:2}
p.i{text-indent:2em}p.c{text-align:center;text-indent:0}p.r{text-align:right;text-indent:0}
ul,ol{margin:.2em 0 .8em;padding-left:1.55em}li{margin:0 0 .3em;padding-left:.15em}
table{width:100%;border-collapse:collapse;margin:.5em 0 1.1em;font-size:.94em;line-height:1.5}
tr{break-inside:avoid}th,td{padding:.42em .6em;text-align:left;vertical-align:top}th{font-weight:700}.l{break-after:avoid}.w{white-space:nowrap}.t{break-inside:avoid}.n{white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums;padding-right:1.5em}
.f{display:grid;grid-template-columns:fit-content(34%) 1fr;gap:.4em 1.6em;margin:.3em 0 1em;break-inside:avoid}
hr{border:0;margin:1.3em 0}
.s{display:flex;flex-wrap:wrap;gap:4mm 14mm;margin-top:11mm;break-inside:avoid}.s>div{flex:1 1 60mm}.s i{display:block;height:11mm;border-bottom:.5pt solid currentColor;margin-bottom:1.6mm}.s small{font-size:.88em}
`;

interface Look {
  margin: string;
  pt: number;
  css: string;
}
const STYLES: Record<SheetLook, Look> = {
  clean: {
    margin: "19mm 19mm 20mm",
    pt: 11,
    css: `body{font-family:${SANS};color:#1d2433;line-height:1.78}
h1{font-size:1.95em;font-weight:700;letter-spacing:-.005em;padding-bottom:3.4mm;margin-bottom:6.5mm;background:linear-gradient(#2f5bea,#2f5bea) left bottom/15mm 1.1mm no-repeat}
h2{font-size:1.28em;margin:1.5em 0 .5em}h3{font-size:1.08em;margin:1.2em 0 .35em;color:#475067}
thead tr{background:#f2f5fb}th{color:#475067}td{border-bottom:.5pt solid #dde2ec}
.f b{font-weight:400;color:#6b7488}hr{border-top:.6pt solid #dde2ec}li::marker{color:#2f5bea;font-weight:600}`,
  },
  classic: {
    margin: "25mm 27mm 25mm",
    pt: 11.5,
    css: `body{font-family:${SERIF};color:#1a1a1a;line-height:1.86;text-align:justify}
h1{font-size:1.72em;font-weight:700;text-align:center;padding-bottom:4.6mm;margin-bottom:7mm;border-bottom:.4pt solid #1a1a1a;position:relative}
h1::after{content:"";position:absolute;left:0;right:0;bottom:.8mm;border-bottom:1.3pt solid #1a1a1a}
h1.z{letter-spacing:.14em;text-indent:.14em}
h2{font-size:1.2em;margin:1.5em 0 .5em;text-align:left}h3{font-size:1.05em;margin:1.2em 0 .35em;text-align:left}
p{text-indent:2em}p.k{text-indent:0}
table{border-top:1.1pt solid #1a1a1a;border-bottom:1.1pt solid #1a1a1a}thead tr{border-bottom:.6pt solid #1a1a1a}th,td{text-align:left}td.n,th.n{text-align:right}
.f b{font-weight:700}hr{border-top:.5pt solid #1a1a1a;width:30%}`,
  },
  band: {
    margin: "15mm 17mm 18mm",
    pt: 11,
    css: `body{font-family:${SANS};color:#1b2540;line-height:1.75}
h1{font-size:1.85em;font-weight:700;color:#fff;background:#17358f linear-gradient(118deg,#17358f 0%,#2f5bea 100%);border-radius:3.2mm;padding:8.4mm 9mm;margin-bottom:7.5mm}
h2{font-size:1.2em;color:#17358f;background:#edf2ff;border-left:1.5mm solid #2f5bea;border-radius:0 1.4mm 1.4mm 0;padding:1.3mm 3.4mm;margin:1.45em 0 .65em}
h3{font-size:1.06em;color:#2348bd;margin:1.2em 0 .35em}
thead tr{background:#2f5bea}th{color:#fff}tbody tr:nth-child(even){background:#f4f7ff}td{border-bottom:.5pt solid #dfe6fb}
.f{background:#f4f7ff;border-radius:2mm;padding:3.4mm 4.6mm}.f b{font-weight:600;color:#2348bd}hr{border-top:.8pt solid #c9d6fb}li::marker{color:#2f5bea;font-weight:700}`,
  },
  warm: {
    margin: "20mm 20mm 20mm",
    pt: 11,
    css: `body{font-family:${SANS};color:#3a2f28;line-height:1.82}
h1{font-size:1.95em;font-weight:700;color:#7d3410;margin-bottom:6.5mm}h1 span{background:linear-gradient(transparent 63%,#ffdcbc 63%,#ffdcbc 94%,transparent 94%);padding:0 1mm;margin-left:-1mm;-webkit-box-decoration-break:clone;box-decoration-break:clone}
h2{font-size:1.14em;margin:1.55em 0 .65em}h2 span{display:inline-block;background:#ffe9d6;color:#94451a;border-radius:4.5mm;padding:.75mm 4mm}
h3{font-size:1.06em;color:#94451a;margin:1.2em 0 .35em}
thead tr{background:#fff1e4}th{color:#7d3410}td{border-bottom:.5pt solid #f1d8c2}table{border-top:.9pt solid #f1c7a3}
.f b{font-weight:600;color:#a45a2c}hr{border-top:1pt dotted #e0a67e}li::marker{color:#e07a3f}`,
  },
  official: {
    margin: "25mm 24mm 24mm",
    pt: 12,
    css: `body{font-family:${SERIF};color:#000;line-height:1.95;text-align:justify}
h1{font-size:1.66em;font-weight:700;text-align:center;margin-bottom:8mm}h1.z{letter-spacing:.3em;text-indent:.3em}
h2{font-size:1.08em;margin:1.2em 0 .3em;text-align:left}h3{font-size:1em;margin:.9em 0 .25em;text-align:left}
p{margin-bottom:.4em;text-indent:2em}p.k{text-indent:0}
table{border:.7pt solid #000}th,td{border:.5pt solid #000;text-align:left}th{text-align:center}td.n{text-align:right}
.f b{font-weight:700}hr{border-top:.6pt solid #000}`,
  },
  compact: {
    margin: "12mm 12mm 13mm",
    pt: 9.2,
    css: `body{font-family:${SANS};color:#1f2933;line-height:1.6;columns:2;column-gap:8mm;column-rule:.4pt solid #d5dbe3}
h1{font-size:2em;font-weight:700;column-span:all;padding-bottom:2.4mm;margin-bottom:4mm;border-bottom:1.2pt solid #0f766e}
h2{font-size:1.16em;color:#0f766e;margin:1.1em 0 .35em}h3{font-size:1.02em;margin:.9em 0 .25em}
p{margin-bottom:.45em}table{break-inside:avoid;font-size:.92em}thead tr{background:#e8f5f3}th{color:#0b5a53}td{border-bottom:.4pt solid #d5dbe3}th,td{padding:.3em .4em}.n{padding-right:1.1em}
.f{gap:.25em 1em}.f b{font-weight:600;color:#0f766e}hr{border-top:.5pt solid #d5dbe3}.s{gap:3mm 6mm;margin-top:7mm}.s>div{flex-basis:32mm}li::marker{color:#0f766e}`,
  },
};

const isNumber = (s: string): boolean => /^[^\p{L}]*\d[\d.,]*[^\p{L}]*$/u.test(s.trim());

function block(b: StyledBlock): string {
  switch (b.type) {
    case "heading":
      return `<h${b.level === 1 ? 2 : Math.min(3, b.level)}><span>${esc(b.text)}</span></h${b.level === 1 ? 2 : Math.min(3, b.level)}>`;
    case "paragraph": {
      // A line that is a label or a greeting takes no indent.
      const short = b.text.length < 26 && /[:：]$/.test(b.text.trim());
      const kind = b.align === "center" ? "c" : b.align === "right" ? "r" : b.indent ? "i" : short ? "k" : "";
      // What ends with a colon stays with what it announces.
      const names = [kind, /[:：]$/.test(b.text.trim()) ? "l" : ""].filter(Boolean).join(" ");
      return `<p${names ? ` class="${names}"` : ""}>${esc(b.text).replace(/\n/g, "<br>")}</p>`;
    }
    case "list":
      return `<${b.ordered ? "ol" : "ul"}>${b.items.map((x) => `<li>${esc(x)}</li>`).join("")}</${b.ordered ? "ol" : "ul"}>`;
    case "table": {
      const columns = Math.max(1, b.header?.length ?? 0, ...b.rows.map((r) => r.length));
      const right = Array.from({ length: columns }, (_, i) => b.rows.some((r) => r[i]) && b.rows.every((r) => !r[i] || isNumber(r[i])));
      const cell = (tag: "td" | "th", s: string, i: number): string => `<${tag}${right[i] ? ' class="n"' : s.length <= 8 ? ' class="w"' : ""}>${esc(s)}</${tag}>`;
      const row = (tag: "td" | "th", r: readonly string[]): string => `<tr>${Array.from({ length: columns }, (_, i) => cell(tag, r[i] ?? "", i)).join("")}</tr>`;
      const shares = columnShares([...(b.header ? [b.header] : []), ...b.rows], columns);
      // A short table stays on one page.
      return `<table${b.rows.length <= 12 ? ' class="t"' : ""}><colgroup>${shares.map((s) => `<col style="width:${(s * 100).toFixed(1)}%">`).join("")}</colgroup>${b.header ? `<thead>${row("th", b.header)}</thead>` : ""}<tbody>${b.rows.map((r) => row("td", r)).join("")}</tbody></table>`;
    }
    case "fields":
      return `<div class="f">${b.items.map((x) => `<b>${esc(x.label)}</b><span>${esc(x.value)}</span>`).join("")}</div>`;
    case "signature":
      return `<div class="s">${b.parties.map((p) => `<div>${p.role ? `<b>${esc(p.role)}</b>` : ""}<i></i>${p.name ? `<div>${esc(p.name)}</div>` : ""}${p.date !== undefined ? `<small>${esc(p.date)}</small>` : ""}</div>`).join("")}</div>`;
    case "divider":
      return "<hr>";
  }
}

export function styledHtml(d: StyledDocument, o: SheetOptions): string {
  const s = STYLES[o.look];
  const title = d.title.trim();
  // Spaced-out letters are for short Chinese titles.
  const spaced = isCjk(title) && title.length <= 9;
  const body = `${title ? `<h1${spaced ? ' class="z"' : ""}><span>${esc(title)}</span></h1>` : ""}${d.blocks.map(block).join("")}`;
  return `<!DOCTYPE html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${o.paper === "letter" ? "Letter" : "A4"};margin:${s.margin}}${BASE}${s.css}body{font-size:${(s.pt * SIZES[o.size]).toFixed(2)}pt}</style></head><body>${body}</body></html>`;
}
