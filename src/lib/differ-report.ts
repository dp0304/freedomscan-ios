/** The result of a comparison on paper: a page that is printed to PDF, with the places cut out of both papers. */
import type { Box } from "@freedomscan/schema";
import { semantic } from "@freedomscan/ui/tokens";
import { cropAround } from "./ai/crop.ts";
import type { Piece, Side } from "./differ.ts";

export interface ReportCut {
  /** Data URI. */
  src: string;
  marks: Box[];
}
export interface ReportRow {
  title: string;
  page: string;
  text: Piece[][];
  cuts?: Partial<Record<Side, ReportCut>>;
}
export interface ReportPart {
  title?: string;
  note?: string;
  rows: ReportRow[];
  /** Instead of rows: what fits in one paragraph. */
  text?: string;
}
export interface ReportHead {
  lang: string;
  title: string;
  papers: Record<Side, { label: string; title: string; when: string }>;
  verdict: string;
  kinds: string;
  foot: string[];
}

/** More pictures than this make a file nobody opens. */
export const REPORT_PICTURES = 60;

/** What is cut out of the page to show `boxes`, from the edge where its lines begin, and where they are on that piece. */
export function cutOf(boxes: readonly Box[], aspect: number, from: "left" | "right" = "left"): { box: Box; marks: Box[] } {
  const wide = 330;
  const v = cropAround(boxes, { aspect, width: wide, maxHeight: 150, minWide: 0.5, from });
  const box: Box = [v.x / v.w, v.y / v.h, (v.x + wide) / v.w, (v.y + v.height) / v.h];
  const within = (n: number) => Math.min(1, Math.max(0, n));
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  return { box, marks: boxes.map((b) => [within((b[0] - box[0]) / w), within((b[1] - box[1]) / h), within((b[2] - box[0]) / w), within((b[3] - box[1]) / h)]) };
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TAG = { around: "span", old: "del", new: "ins" } as const;
const C = semantic.light;

export function reportHtml(head: ReportHead, parts: readonly ReportPart[]): string {
  let n = 0;
  const words = (rows: Piece[][]): string => rows.map((r) => `<p>${r.map((p) => `<${TAG[p.role]}>${esc(p.text)}</${TAG[p.role]}>`).join("")}</p>`).join("");
  const cut = (side: Side, c: ReportCut | undefined): string =>
    c
      ? `<figure class="${side}"><div><img src="${c.src}" alt="">${c.marks
          .map(([x0, y0, x1, y1]) => `<i style="left:${(x0 * 100).toFixed(2)}%;top:${(y0 * 100).toFixed(2)}%;width:${((x1 - x0) * 100).toFixed(2)}%;height:${((y1 - y0) * 100).toFixed(2)}%"></i>`)
          .join("")}</div><figcaption>${esc(head.papers[side].label)}</figcaption></figure>`
      : "";
  const row = (r: ReportRow): string =>
    `<section><h3><b>${++n}</b>${esc(r.title)}<small>${esc(r.page)}</small></h3>${words(r.text)}${r.cuts?.a || r.cuts?.b ? `<div class="cuts">${cut("a", r.cuts.a)}${cut("b", r.cuts.b)}</div>` : ""}</section>`;
  const paper = (side: Side): string => {
    const p = head.papers[side];
    return `<tr class="${side}"><th>${esc(p.label)}</th><td>${esc(p.title)}<small>${esc(p.when)}</small></td></tr>`;
  };
  return `<!doctype html><html lang="${esc(head.lang)}"><head><meta charset="utf-8"><style>
@page{size:210mm 297mm;margin:15mm 14mm}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.6 "Noto Sans CJK TC","Noto Sans",sans-serif;color:${C.text};-webkit-print-color-adjust:exact;print-color-adjust:exact;overflow-wrap:anywhere}
h1{font-size:19pt;line-height:1.25;margin:0 0 4mm}
table{border-collapse:collapse;width:100%}
th{width:1%;white-space:nowrap;text-align:left;vertical-align:top;font-weight:600;padding:1.6mm 5mm 1.6mm 0}
th::before{content:"";display:inline-block;width:2.4mm;height:2.4mm;border-radius:50%;margin-right:2mm;background:${C.danger}}
tr.b th::before{background:${C.success}}
td{padding:1.6mm 0;border-bottom:.2mm solid ${C.border}}
small{color:${C.textSecondary};font-size:9pt;font-weight:400;margin-left:2.5mm}
.sum{font-size:14pt;font-weight:700;margin:6mm 0 0}
.sum small{font-size:10pt}
h2{font-size:12.5pt;margin:8mm 0 0}
h2+p{margin:.5mm 0 0;color:${C.textSecondary};font-size:9.5pt}
.text{margin:2mm 0 0}
section{break-inside:avoid;page-break-inside:avoid;padding:4.5mm 0;border-bottom:.2mm solid ${C.border}}
h3{font-size:10.5pt;margin:0 0 1.5mm;display:flex;align-items:center}
h3 b{min-width:6mm;height:6mm;line-height:6mm;padding:0 1.5mm;border-radius:3mm;background:${C.text};color:#fff;font-size:8.5pt;text-align:center;margin-right:2.5mm}
section p{margin:0 0 1mm}
span{color:${C.textSecondary}}
del{color:${C.danger};background:${C.dangerBg};padding:0 .8mm;border-radius:.8mm;text-decoration:none}
ins{color:${C.success};background:${C.successBg};padding:0 .8mm;border-radius:.8mm;text-decoration:none;font-weight:700}
.cuts{display:flex;gap:6mm;margin-top:2.5mm}
figure{flex:1;margin:0;min-width:0;max-width:88mm}
figure div{position:relative;border:.2mm solid ${C.border};border-left:1mm solid ${C.danger};border-radius:1mm;overflow:hidden}
figure.b div{border-left-color:${C.success}}
img{display:block;width:100%}
figure div::before{content:"";position:absolute;left:0;right:0;top:0;bottom:0;background:linear-gradient(to bottom,#fff .4mm,#fff0 3mm,#fff0 calc(100% - 3mm),#fff calc(100% - .4mm))}
figure i{position:absolute;background:${C.danger}26;border-bottom:.5mm solid ${C.danger}}
figure.b i{background:${C.success}26;border-color:${C.success}}
figcaption{font-size:8.5pt;color:${C.textSecondary};margin-top:.8mm}
footer{margin-top:7mm;color:${C.textSecondary};font-size:9pt}
footer p{margin:0 0 1mm}
</style></head><body><h1>${esc(head.title)}</h1><table>${paper("a")}${paper("b")}</table><p class="sum">${esc(head.verdict)}${head.kinds ? `<small>${esc(head.kinds)}</small>` : ""}</p>${parts
    .filter((p) => p.rows.length > 0 || p.text)
    .map((p) => `${p.title ? `<h2>${esc(p.title)}</h2>${p.note ? `<p>${esc(p.note)}</p>` : ""}` : ""}${p.text ? `<p class="text">${esc(p.text)}</p>` : ""}${p.rows.map(row).join("")}`)
    .join("")}<footer>${head.foot.map((f) => `<p>${esc(f)}</p>`).join("")}</footer></body></html>`;
}
